mod debug_log;

use eqplus_audio::apo_installer::NativeApoStatus;
use eqplus_audio::soundboard;
use eqplus_audio::AudioEngine;
use eqplus_core::ipc::shared_data_dir;
use eqplus_core::{
    app_data_root, app_temp_dir, effective_mic_settings, ensure_app_directories,
    load_persisted_state, logs_dir, presets_dir, save_persisted_state, settings_dir,
    AppPreferences, AudioDeviceInfo, EqSettings, InputDeviceInfo, MicSettings, MixerChannelInfo,
    PersistedState, SoundboardState, TelemetrySnapshot, MIC_PRO_PAYWALL_ENABLED,
};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_updater::UpdaterExt;

struct AppState {
    engine: AudioEngine,
    persisted: Mutex<PersistedState>,
    soundboard: Mutex<SoundboardState>,
    sb_hotkeys: Mutex<Vec<String>>,
    tray_mixer_shown_at: Mutex<Option<std::time::Instant>>,
    tray_mixer_hidden_at: Mutex<Option<std::time::Instant>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InitialPayload {
    state: PersistedState,
    output_devices: Vec<AudioDeviceInfo>,
    input_devices: Vec<InputDeviceInfo>,
    backend: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AboutInfo {
    version: &'static str,
    commit: &'static str,
    os_info: String,
    arch: &'static str,
    config_dir: String,
    apo_data_dir: String,
    debug_log_path: String,
}

#[cfg(windows)]
fn set_windows_autostart(enabled: bool) {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    if enabled {
        if let Ok(exe) = std::env::current_exe() {
            let cmd_val = format!("\"{}\" --minimized", exe.display());
            let _ = Command::new("reg")
                .creation_flags(CREATE_NO_WINDOW)
                .args(["add", key, "/v", "EQPLUS", "/t", "REG_SZ", "/d", &cmd_val, "/f"])
                .status();
        }
    } else {
        let _ = Command::new("reg")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["delete", key, "/v", "EQPLUS", "/f"])
            .status();
    }
}

#[cfg(not(windows))]
fn set_windows_autostart(enabled: bool) {
    let Some(autostart_dir) = dirs::config_dir().map(|d| d.join("autostart")) else {
        return;
    };
    let desktop_file = autostart_dir.join("eqplus.desktop");
    if enabled {
        let exec_path = std::env::var("APPIMAGE")
            .ok()
            .filter(|s| !s.is_empty())
            .or_else(|| std::env::current_exe().ok().map(|p| p.display().to_string()));
        if let Some(exec) = exec_path {
            let _ = std::fs::create_dir_all(&autostart_dir);
            let content = format!(
                "[Desktop Entry]\nType=Application\nName=EQPlus by RBS\nExec=\"{exec}\" --minimized\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"
            );
            let _ = std::fs::write(&desktop_file, content);
        }
    } else {
        let _ = std::fs::remove_file(&desktop_file);
    }
}

#[tauri::command]
fn get_initial_state(app: State<'_, AppState>) -> InitialPayload {
    let output_devices = app.engine.list_output_devices();
    let input_devices = app.engine.list_input_devices();
    let state = app
        .persisted
        .lock()
        .map(|s| s.clone())
        .unwrap_or_default();

    InitialPayload {
        state,
        output_devices,
        input_devices,
        backend: eqplus_audio::backend_name(),
    }
}

#[tauri::command]
fn set_eq_settings(
    app_handle: tauri::AppHandle,
    app: State<'_, AppState>,
    settings: EqSettings,
    preset_id: String,
) -> EqSettings {
    let applied = app.engine.update_eq(settings);
    if let Err(err) = app.engine.set_master_balance(applied.balance) {
        debug_log::log_line("WARN", "balance", &format!("set_master_balance({}) failed: {err}", applied.balance));
    }
    if let Ok(mut guard) = app.persisted.lock() {
        let prev = guard.eq.clone();
        let prev_preset = guard.preset_id.clone();
        guard.eq = applied.clone();
        guard.preset_id = preset_id.clone();
        if guard.preferences.per_device && !guard.selected_device_id.is_empty() {
            let dev_id = guard.selected_device_id.clone();
            guard.device_presets.insert(dev_id, preset_id.clone());
        }
        if let Err(err) = save_persisted_state(&guard) {
            debug_log::log_line("ERROR", "config", &format!("save_persisted_state failed: {err}"));
        }
        if prev.enabled != applied.enabled
            || prev.mono != applied.mono
            || (prev.balance - applied.balance).abs() >= 1.0
            || (prev.output_gain_db - applied.output_gain_db).abs() >= 0.5
            || (prev.bass - applied.bass).abs() >= 0.5
            || prev_preset != preset_id
        {
            debug_log::log_line(
                "INFO",
                "eq",
                &format!(
                    "eq updated | preset={} enabled={} gain={:+.1}dB bass={:+.1} mono={} balance={:+.0}%",
                    preset_id, applied.enabled, applied.output_gain_db, applied.bass, applied.mono, applied.balance
                ),
            );
        }
    }
    let _ = app_handle.emit("eq-settings-updated", &applied);
    applied
}

#[tauri::command]
fn set_output_device(app_handle: tauri::AppHandle, app: State<'_, AppState>, device_id: String) {
    debug_log::log_line("INFO", "device", &format!("manual switch output device -> {device_id}"));
    app.engine.set_output_device(device_id.clone());
    if let Ok(mut guard) = app.persisted.lock() {
        guard.selected_device_id = device_id.clone();
        let _ = save_persisted_state(&guard);
    }
    let _ = app_handle.emit("output-device-updated", &device_id);
}

#[tauri::command]
fn get_output_devices(app: State<'_, AppState>) -> Vec<AudioDeviceInfo> {
    app.engine.list_output_devices()
}

#[tauri::command]
fn get_input_devices(app: State<'_, AppState>) -> Vec<InputDeviceInfo> {
    app.engine.list_input_devices()
}

#[tauri::command]
fn get_mixer_channels(app: State<'_, AppState>) -> Vec<MixerChannelInfo> {
    app.engine.list_mixer_channels()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MasterVolumeInfo {
    volume: u8,
    muted: bool,
}

#[tauri::command]
fn get_master_volume(app: State<'_, AppState>) -> MasterVolumeInfo {
    let (volume, muted) = app.engine.get_master_volume();
    MasterVolumeInfo { volume, muted }
}

#[tauri::command]
fn set_master_volume(
    app_handle: tauri::AppHandle,
    app: State<'_, AppState>,
    volume: u8,
    muted: bool,
) -> Result<(), String> {
    let res = app.engine.set_master_volume(volume, muted);
    match &res {
        Ok(()) => {
            sync_tray_volume_icon(&app_handle, volume, muted);
            debug_log::log_line("INFO", "mixer", &format!("master volume={volume}% muted={muted}"));
        }
        Err(err) => {
            debug_log::log_line("ERROR", "mixer", &format!("set_master_volume({volume}%, muted={muted}) failed: {err}"));
        }
    }
    res
}

#[tauri::command]
fn set_mixer_channel(
    app: State<'_, AppState>,
    channel_id: String,
    volume: u8,
    muted: bool,
) -> Result<(), String> {
    let t0 = std::time::Instant::now();
    let res = app.engine.set_mixer_channel(&channel_id, volume, muted);
    let ms = t0.elapsed().as_millis();
    match &res {
        Ok(()) => debug_log::log_line(
            "INFO",
            "mixer",
            &format!("channel={channel_id} volume={volume}% muted={muted} ({ms}ms)"),
        ),
        Err(err) => debug_log::log_line(
            "ERROR",
            "mixer",
            &format!("channel={channel_id} volume={volume}% muted={muted} failed ({ms}ms): {err}"),
        ),
    }
    res
}

#[tauri::command]
fn get_telemetry(app: State<'_, AppState>) -> TelemetrySnapshot {
    app.engine.telemetry()
}

#[tauri::command]
fn set_mic_capture_active(app: State<'_, AppState>, active: bool) {
    app.engine.set_mic_capture_active(active);
}

#[tauri::command]
fn detect_streaming_software(app: State<'_, AppState>) -> Option<String> {
    app.engine.detect_streaming_software()
}

#[tauri::command]
fn get_mic_mute(app: State<'_, AppState>) -> bool {
    app.engine.get_mic_mute()
}

#[tauri::command]
fn set_mic_mute(app: State<'_, AppState>, muted: bool) -> Result<(), String> {
    let res = app.engine.set_mic_mute(muted);
    match &res {
        Ok(()) => debug_log::log_line("INFO", "mic", &format!("mic OS mute -> {muted}")),
        Err(err) => debug_log::log_line("ERROR", "mic", &format!("set_mic_mute({muted}) failed: {err}")),
    }
    res
}

#[tauri::command]
fn set_mic_settings(app: State<'_, AppState>, mic: MicSettings) {
    debug_log::log_line(
        "INFO",
        "mic",
        &format!(
            "mic settings | dev={:?} gain={:+.1}dB gate={:.0}dB ns={} ec={} listen={}",
            mic.device_id, mic.input_gain_db, mic.gate_threshold_db, mic.noise_suppression, mic.echo_cancellation, mic.listen_to_device
        ),
    );
    let mic_pro = app.persisted.lock().map(|g| g.mic_pro).unwrap_or(false);
    let applied = effective_mic_settings(&mic, mic_pro);
    app.engine.update_mic_settings(applied.clone());
    if let Ok(mut guard) = app.persisted.lock() {
        guard.mic = applied;
        let _ = save_persisted_state(&guard);
    }
}

#[tauri::command]
fn set_mic_pro(app: tauri::AppHandle, state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    let mut updated_mic: Option<MicSettings> = None;
    if let Ok(mut guard) = state.persisted.lock() {
        guard.mic_pro = enabled;
        let eff = effective_mic_settings(&guard.mic, enabled);
        updated_mic = Some(eff.clone());
        let _ = save_persisted_state(&guard);
    }
    if let Some(m) = updated_mic {
        state.engine.update_mic_settings(m);
    }
    if let Ok(mut sb) = state.soundboard.lock() {
        sb.pro_unlocked = enabled;
        let _ = soundboard::save_soundboard_state(&sb);
    }
    let _ = app.emit("mic-pro-updated", enabled);
    Ok(enabled)
}

#[tauri::command]
fn set_preferences(app_handle: tauri::AppHandle, app: State<'_, AppState>, prefs: AppPreferences) {
    debug_log::log_line(
        "INFO",
        "prefs",
        &format!(
            "preferences updated | startup={} tray={} tray_mixer={} auto_switch={} limiter={} ear_prot={} per_device={}",
            prefs.startup, prefs.tray, prefs.tray_mixer, prefs.auto_switch_device, prefs.limiter, prefs.ear_protection, prefs.per_device
        ),
    );
    if let Ok(mut guard) = app.persisted.lock() {
        if guard.preferences.startup != prefs.startup {
            set_windows_autostart(prefs.startup);
        }
        guard.preferences = prefs.clone();
        guard.eq.limiter_enabled = prefs.limiter;
        guard.eq.ear_protection = prefs.ear_protection;
        app.engine.update_eq(guard.eq.clone());
        let _ = save_persisted_state(&guard);
    }
    let _ = app_handle.emit("preferences-updated", &prefs);
}

#[tauri::command]
fn toggle_test_sound(app: State<'_, AppState>) -> bool {
    app.engine.toggle_test_sound()
}

#[tauri::command]
fn get_apo_status(app: State<'_, AppState>) -> NativeApoStatus {
    app.engine.native_apo_status()
}

#[tauri::command]
fn get_mic_apo_status(app: State<'_, AppState>) -> NativeApoStatus {
    app.engine.mic_apo_status()
}

#[tauri::command]
fn install_eqplus_mic_apo(app: State<'_, AppState>) -> Result<String, String> {
    let res = app.engine.install_mic_apo();
    match &res {
        Ok(msg) => debug_log::log_line("INFO", "mic-apo", &format!("install_mic_apo OK: {msg}")),
        Err(err) => debug_log::log_line("ERROR", "mic-apo", &format!("install_mic_apo ERR: {err}")),
    }
    res
}

#[tauri::command]
fn uninstall_eqplus_mic_apo(app: State<'_, AppState>) -> Result<String, String> {
    let res = app.engine.uninstall_mic_apo();
    match &res {
        Ok(msg) => debug_log::log_line("INFO", "mic-apo", &format!("uninstall_mic_apo OK: {msg}")),
        Err(err) => debug_log::log_line("ERROR", "mic-apo", &format!("uninstall_mic_apo ERR: {err}")),
    }
    res
}

#[tauri::command]
fn get_running_processes(app: State<'_, AppState>) -> Vec<String> {
    app.engine.list_running_processes()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserPresetFile {
    id: String,
    name: String,
    bands: [f32; 10],
    bass: f32,
    clarity: f32,
    treble: f32,
    #[serde(default)]
    output_gain_db: Option<f32>,
}

fn sanitize_preset_filename(id: &str) -> String {
    let cleaned: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "preset".into()
    } else {
        cleaned
    }
}

#[tauri::command]
fn list_user_preset_files() -> Vec<UserPresetFile> {
    let Some(dir) = presets_dir() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(preset) = serde_json::from_str::<UserPresetFile>(&raw) {
                out.push(preset);
            }
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

#[tauri::command]
fn save_user_preset_file(preset: UserPresetFile) -> Result<String, String> {
    let dir = presets_dir().ok_or_else(|| "Не найдена папка пресетов".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file_path = dir.join(format!("{}.json", sanitize_preset_filename(&preset.id)));
    let json = serde_json::to_string_pretty(&preset).map_err(|e| e.to_string())?;
    std::fs::write(&file_path, json).map_err(|e| e.to_string())?;
    Ok(file_path.display().to_string())
}

#[tauri::command]
fn delete_user_preset_file(id: String) -> Result<(), String> {
    let Some(dir) = presets_dir() else {
        return Ok(());
    };
    let file_path = dir.join(format!("{}.json", sanitize_preset_filename(&id)));
    if file_path.is_file() {
        std::fs::remove_file(file_path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn export_preset_to_downloads(
    app_handle: tauri::AppHandle,
    filename: String,
    content: String,
) -> Result<String, String> {
    let base_dir = app_handle
        .path()
        .download_dir()
        .ok()
        .or_else(presets_dir)
        .ok_or_else(|| "Не удалось определить папку Загрузки".to_string())?;
    std::fs::create_dir_all(&base_dir).map_err(|e| e.to_string())?;
    let safe_name: String = filename
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let final_name = if safe_name.trim_matches('.').is_empty() {
        "eqplus-preset.json".to_string()
    } else {
        safe_name
    };
    let file_path = base_dir.join(final_name);
    std::fs::write(&file_path, content).map_err(|e| e.to_string())?;
    Ok(file_path.display().to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserMicPresetFile {
    id: String,
    name: String,
    input_gain_db: f32,
    gate_threshold_db: f32,
    noise_suppression: bool,
    echo_cancellation: bool,
    #[serde(default)]
    compressor: f32,
    #[serde(default)]
    deesser: f32,
    #[serde(default)]
    warmth_db: f32,
    #[serde(default)]
    presence_db: f32,
    #[serde(default)]
    air_db: f32,
    #[serde(default)]
    hpf_hz: u16,
    #[serde(default)]
    voice_fx: String,
    #[serde(default)]
    pitch_semitones: f32,
    #[serde(default)]
    delay_mix: f32,
    #[serde(default)]
    reverb_mix: f32,
}

fn mic_presets_dir() -> Option<std::path::PathBuf> {
    eqplus_core::settings_dir().map(|d| d.join("mic-presets"))
}

#[tauri::command]
fn list_mic_preset_files() -> Vec<UserMicPresetFile> {
    let Some(dir) = mic_presets_dir() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(preset) = serde_json::from_str::<UserMicPresetFile>(&raw) {
                out.push(preset);
            }
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

#[tauri::command]
fn save_mic_preset_file(preset: UserMicPresetFile) -> Result<String, String> {
    let dir = mic_presets_dir().ok_or_else(|| "Не найдена папка пресетов микрофона".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file_path = dir.join(format!("{}.json", sanitize_preset_filename(&preset.id)));
    let json = serde_json::to_string_pretty(&preset).map_err(|e| e.to_string())?;
    std::fs::write(&file_path, json).map_err(|e| e.to_string())?;
    Ok(file_path.display().to_string())
}

#[tauri::command]
fn delete_mic_preset_file(id: String) -> Result<(), String> {
    let Some(dir) = mic_presets_dir() else {
        return Ok(());
    };
    let file_path = dir.join(format!("{}.json", sanitize_preset_filename(&id)));
    if file_path.is_file() {
        std::fs::remove_file(file_path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn start_mic_voice_test(app: State<'_, AppState>) -> Result<(), String> {
    app.engine.start_mic_voice_test()
}

#[tauri::command]
fn stop_mic_voice_test(app: State<'_, AppState>) {
    app.engine.stop_mic_voice_test();
}

#[tauri::command]
fn play_mic_voice_test(app: State<'_, AppState>) -> Result<(), String> {
    app.engine.play_mic_voice_test()
}

#[tauri::command]
fn get_mic_voice_test_status(app: State<'_, AppState>) -> eqplus_audio::MicVoiceTestStatus {
    app.engine.mic_voice_test_status()
}

#[tauri::command]
fn install_eqplus_apo(app: State<'_, AppState>, mode: Option<String>) -> Result<String, String> {
    let mode_str = mode.as_deref().unwrap_or("auto");
    let res = app.engine.install_native_apo(mode_str);
    match &res {
        Ok(msg) => debug_log::log_line("INFO", "apo", &format!("install_native_apo ({mode_str}) ok: {msg}")),
        Err(err) => debug_log::log_line("ERROR", "apo", &format!("install_native_apo ({mode_str}) failed: {err}")),
    }
    res
}

#[tauri::command]
fn uninstall_eqplus_apo(app: State<'_, AppState>) -> Result<String, String> {
    let res = app.engine.uninstall_native_apo();
    match &res {
        Ok(msg) => debug_log::log_line("INFO", "apo", &format!("uninstall_native_apo ok: {msg}")),
        Err(err) => debug_log::log_line("ERROR", "apo", &format!("uninstall_native_apo failed: {err}")),
    }
    res
}

#[tauri::command]
fn get_about_info() -> AboutInfo {
    let config_dir = app_data_root()
        .map(|d| d.display().to_string())
        .unwrap_or_else(|| app_temp_dir().display().to_string());
    let apo_data_dir = shared_data_dir().display().to_string();
    let debug_log_path = debug_log::debug_log_path().display().to_string();

    #[cfg(windows)]
    let os_info = "Windows (x64 Core Audio / WASAPI)".to_string();
    #[cfg(target_os = "linux")]
    let os_info = "Linux (PipeWire / PulseAudio)".to_string();
    #[cfg(not(any(windows, target_os = "linux")))]
    let os_info = std::env::consts::OS.to_string();

    AboutInfo {
        version: env!("CARGO_PKG_VERSION"),
        commit: option_env!("EQPLUS_GIT_COMMIT").unwrap_or("dev"),
        os_info,
        arch: std::env::consts::ARCH,
        config_dir,
        apo_data_dir,
        debug_log_path,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageEntry {
    id: &'static str,
    label: &'static str,
    description: &'static str,
    path: String,
    size_bytes: u64,
    exists: bool,
    clearable: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageInfo {
    entries: Vec<StorageEntry>,
    total_bytes: u64,
}

fn path_size_bytes(path: &std::path::Path) -> u64 {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return 0;
    };
    if meta.is_file() {
        return meta.len();
    }
    if meta.is_dir() {
        let mut total = 0u64;
        if let Ok(entries) = std::fs::read_dir(path) {
            for entry in entries.flatten() {
                total = total.saturating_add(path_size_bytes(&entry.path()));
            }
        }
        return total;
    }
    0
}

fn webview_cache_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| {
            std::env::var_os("LOCALAPPDATA")
                .map(|p| std::path::PathBuf::from(p).join("com.eqplus.desktop"))
                .unwrap_or_else(app_temp_dir)
        })
}

fn temp_dir_path() -> std::path::PathBuf {
    app_temp_dir()
}

#[tauri::command]
fn get_storage_info(app: tauri::AppHandle) -> StorageInfo {
    let settings_path = settings_dir().unwrap_or_else(|| app_temp_dir().join("settings"));
    let presets_path = presets_dir().unwrap_or_else(|| app_temp_dir().join("presets"));
    let log_dir = logs_dir().unwrap_or_else(|| app_temp_dir().join("logs"));
    let apo_dir = shared_data_dir();
    let cache_dir = webview_cache_dir(&app);
    let temp_dir = temp_dir_path();

    let raw = [
        (
            "config",
            "Настройки и конфигурация",
            "Параметры эквалайзера, устройства, микрофон и привязка профилей (state.json)",
            settings_path,
            false,
        ),
        (
            "presets",
            "Пользовательские пресеты",
            "Сохранённые пользовательские профили и резервные копии эквалайзера",
            presets_path,
            false,
        ),
        (
            "logs",
            "Журнал отладки",
            "Логи запуска, работы аудиодвижка, APO и ошибок приложения",
            log_dir,
            true,
        ),
        (
            "apo",
            "Данные системного модуля APO",
            "Бинарная конфигурация DSP и бэкапы для системного драйвера Windows APO",
            apo_dir,
            false,
        ),
        (
            "cache",
            "Кэш интерфейса (WebView2)",
            "Локальный кэш и ресурсы встроенного движка отображения",
            cache_dir,
            true,
        ),
        (
            "temp",
            "Временные файлы",
            "Временные рабочие файлы приложения и установки драйвера",
            temp_dir,
            true,
        ),
    ];

    let mut entries = Vec::with_capacity(raw.len());
    let mut total_bytes = 0u64;
    for (id, label, description, path, clearable) in raw {
        let exists = path.exists();
        let size_bytes = if exists { path_size_bytes(&path) } else { 0 };
        total_bytes = total_bytes.saturating_add(size_bytes);
        entries.push(StorageEntry {
            id,
            label,
            description,
            path: path.display().to_string(),
            size_bytes,
            exists,
            clearable,
        });
    }

    StorageInfo { entries, total_bytes }
}

fn clear_dir_contents(path: &std::path::Path) -> u64 {
    let mut freed = 0u64;
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let sz = path_size_bytes(&p);
        let removed = if p.is_dir() {
            std::fs::remove_dir_all(&p).is_ok()
        } else {
            std::fs::remove_file(&p).is_ok()
        };
        if removed {
            freed = freed.saturating_add(sz);
        }
    }
    freed
}

#[tauri::command]
fn clear_app_cache(app: tauri::AppHandle, target: String) -> Result<u64, String> {
    match target.as_str() {
        "logs" => {
            let sz = path_size_bytes(&debug_log::debug_log_path());
            debug_log::clear_debug_log()?;
            Ok(sz)
        }
        "temp" => {
            let dir = temp_dir_path();
            Ok(if dir.exists() { clear_dir_contents(&dir) } else { 0 })
        }
        "cache" => {
            let base = webview_cache_dir(&app);
            let mut freed = 0u64;
            for sub in [
                "EBWebView\\Default\\Cache",
                "EBWebView\\Default\\Code Cache",
                "EBWebView\\Default\\GPUCache",
            ] {
                let p = base.join(sub);
                if p.exists() {
                    freed = freed.saturating_add(clear_dir_contents(&p));
                }
            }
            debug_log::log_line("INFO", "system", &format!("cleared webview cache: {freed} bytes"));
            Ok(freed)
        }
        _ => Err("Неизвестная цель очистки".to_string()),
    }
}

fn position_settings_over_main(app: &tauri::AppHandle, settings_win: &tauri::WebviewWindow) {
    let Some(main_win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(main_pos) = main_win.outer_position() else {
        return;
    };
    let Ok(main_size) = main_win.outer_size() else {
        return;
    };
    let scale = main_win.scale_factor().unwrap_or(1.0);
    let (target_w, target_h) = match settings_win.outer_size() {
        Ok(sz) if sz.width > 100 && sz.height > 100 => {
            let win_scale = settings_win.scale_factor().unwrap_or(scale);
            if (win_scale - scale).abs() > 0.01 {
                (
                    (sz.width as f64 / win_scale * scale).round() as i32,
                    (sz.height as f64 / win_scale * scale).round() as i32,
                )
            } else {
                (sz.width as i32, sz.height as i32)
            }
        }
        _ => ((1020.0 * scale).round() as i32, (740.0 * scale).round() as i32),
    };

    let mut x = main_pos.x + (main_size.width as i32 - target_w) / 2;
    let mut y = main_pos.y + (main_size.height as i32 - target_h) / 2;

    if let Ok(Some(mon)) = main_win.current_monitor() {
        let area = mon.work_area();
        let min_x = area.position.x;
        let min_y = area.position.y;
        let max_x = area.position.x + area.size.width as i32 - target_w;
        let max_y = area.position.y + area.size.height as i32 - target_h;
        if max_x >= min_x {
            x = x.clamp(min_x, max_x);
        } else {
            x = min_x;
        }
        if max_y >= min_y {
            y = y.clamp(min_y, max_y);
        } else {
            y = min_y;
        }
    }

    let _ = settings_win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(x, y)));
}

#[tauri::command]
async fn open_settings_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("settings") {
        position_settings_over_main(&app, &win);
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        return Ok(());
    }

    let mut builder = WebviewWindowBuilder::new(
        &app,
        "settings",
        WebviewUrl::App("index.html".into()),
    )
    .title("Настройки EQPlus")
    .initialization_script("window.__EQPLUS_WINDOW__ = 'settings';")
    .background_color(tauri::window::Color(9, 9, 13, 255))
    .inner_size(1020.0, 740.0)
    .min_inner_size(620.0, 440.0)
    .decorations(false)
    .resizable(true)
    .skip_taskbar(true)
    .visible(false);

    if let Some(main_win) = app.get_webview_window("main") {
        builder = builder.parent(&main_win).map_err(|e| e.to_string())?;
    }

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon).map_err(|e| e.to_string())?;
    }

    let settings_win = builder.build().map_err(|e| e.to_string())?;
    position_settings_over_main(&app, &settings_win);

    Ok(())
}

/// Определяет уровень отображения волн на иконке трея: 0 (выкл/0%), 1 (1–33%), 2 (34–66%), 3 (67–100%).
fn volume_bucket(volume: u8, muted: bool) -> usize {
    if muted || volume == 0 {
        0
    } else if volume <= 33 {
        1
    } else if volume <= 66 {
        2
    } else {
        3
    }
}

/// Генерирует крупную сглаженную иконку динамика (64×64 RGBA) для системного трея Windows:
/// waves = 0 -> значок без звука с крестиком ×; 1..3 -> от 1 до 3 звуковых волн как в Windows.
fn build_tray_speaker_icon(waves: usize) -> tauri::image::Image<'static> {
    const SIZE: usize = 64;
    const SS: usize = 4; // 4×4 суперсэмплинг для идеально гладких краёв
    let mut rgba = vec![0u8; SIZE * SIZE * 4];

    for py in 0..SIZE {
        for px in 0..SIZE {
            let mut body_hits = 0.0f32;
            let mut wave_hits = 0.0f32;
            let mut mute_hits = 0.0f32;

            for sy in 0..SS {
                for sx in 0..SS {
                    let x = (px as f32 + (sx as f32 + 0.5) / SS as f32) / SIZE as f32;
                    let y = (py as f32 + (sy as f32 + 0.5) / SS as f32) / SIZE as f32;

                    // Крупный корпус динамика
                    let in_base = x >= 0.03 && x <= 0.24 && y >= 0.31 && y <= 0.69;
                    let in_cone = if x >= 0.21 && x <= 0.46 {
                        let t = (x - 0.21) / (0.46 - 0.21);
                        let half_h = 0.19 + t * 0.23; // от 0.19 до 0.42 (высота 0.08..0.92)
                        (y - 0.5).abs() <= half_h
                    } else {
                        false
                    };
                    if in_base || in_cone {
                        body_hits += 1.0;
                    }

                    if waves == 0 {
                        // Чёткий крестик × справа для беззвучного режима
                        let mx = x - 0.72;
                        let my = y - 0.50;
                        if mx.abs() <= 0.17 && my.abs() <= 0.17 {
                            let d1 = (mx - my).abs() / std::f32::consts::SQRT_2;
                            let d2 = (mx + my).abs() / std::f32::consts::SQRT_2;
                            if d1 <= 0.044 || d2 <= 0.044 {
                                mute_hits += 1.0;
                            }
                        }
                    } else {
                        // От 1 до 3 длинных звуковых волн справа от динамика (пропорции как в Windows)
                        let dx = x - 0.40;
                        let dy = y - 0.50;
                        let r = (dx * dx + dy * dy).sqrt();
                        let angle = dy.atan2(dx).abs();

                        let in_arc1 = waves >= 1 && angle <= 0.78 && (r - 0.19).abs() <= 0.044;
                        let in_arc2 = waves >= 2 && angle <= 0.88 && (r - 0.34).abs() <= 0.044;
                        let in_arc3 = waves >= 3 && angle <= 0.96 && (r - 0.49).abs() <= 0.044;
                        if in_arc1 || in_arc2 || in_arc3 {
                            wave_hits += 1.0;
                        }
                    }
                }
            }

            let samples = (SS * SS) as f32;
            let body_a = body_hits / samples;
            let wave_a = wave_hits / samples;
            let mute_a = mute_hits / samples;
            let sum_parts = body_a + wave_a + mute_a;
            let total_a = sum_parts.min(1.0);
            if total_a > 0.0 {
                // Корпус динамика: #f2f1fa, волны: лаванда #a99bff, крестик мута: #fb7185
                let w_body = body_a / sum_parts;
                let w_wave = wave_a / sum_parts;
                let w_mute = mute_a / sum_parts;
                let r = (242.0 * w_body + 169.0 * w_wave + 251.0 * w_mute).round() as u8;
                let g = (241.0 * w_body + 155.0 * w_wave + 113.0 * w_mute).round() as u8;
                let b = (250.0 * w_body + 255.0 * w_wave + 133.0 * w_mute).round() as u8;
                let a = (total_a * 255.0).round() as u8;

                let idx = (py * SIZE + px) * 4;
                rgba[idx] = r;
                rgba[idx + 1] = g;
                rgba[idx + 2] = b;
                rgba[idx + 3] = a;
            }
        }
    }

    tauri::image::Image::new_owned(rgba, SIZE as u32, SIZE as u32)
}

fn cached_tray_icon(bucket: usize) -> &'static tauri::image::Image<'static> {
    static ICONS: std::sync::OnceLock<[tauri::image::Image<'static>; 4]> = std::sync::OnceLock::new();
    let icons = ICONS.get_or_init(|| [
        build_tray_speaker_icon(0),
        build_tray_speaker_icon(1),
        build_tray_speaker_icon(2),
        build_tray_speaker_icon(3),
    ]);
    &icons[bucket.min(3)]
}

static LAST_TRAY_BUCKET: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(usize::MAX);

fn sync_tray_volume_icon(app: &tauri::AppHandle, volume: u8, muted: bool) {
    let bucket = volume_bucket(volume, muted);
    let prev = LAST_TRAY_BUCKET.swap(bucket, std::sync::atomic::Ordering::Relaxed);
    if prev != bucket {
        if let Some(tray) = app.tray_by_id("eqplus-tray") {
            let _ = tray.set_icon(Some(cached_tray_icon(bucket).clone()));
        }
    }
}

#[tauri::command]
fn show_main_window(app: tauri::AppHandle) {
    if let Some(mixer) = app.get_webview_window("tray-mixer") {
        let _ = mixer.hide();
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.state::<AppState>().engine.shutdown();
    app.exit(0);
}

fn find_monitor_for_point(win: &tauri::WebviewWindow, click_pos: Option<(f64, f64)>) -> Option<tauri::Monitor> {
    if let Some((cx, cy)) = click_pos {
        let px = cx.round() as i32;
        let py = cy.round() as i32;
        if let Ok(monitors) = win.available_monitors() {
            for mon in monitors {
                let pos = mon.position();
                let size = mon.size();
                if px >= pos.x
                    && px < pos.x + size.width as i32
                    && py >= pos.y
                    && py < pos.y + size.height as i32
                {
                    return Some(mon);
                }
            }
        }
    }
    win.primary_monitor()
        .ok()
        .flatten()
        .or_else(|| win.current_monitor().ok().flatten())
}

fn position_tray_mixer(win: &tauri::WebviewWindow, click_pos: Option<(f64, f64)>) {
    if let Some(mon) = find_monitor_for_point(win, click_pos) {
        let scale = mon.scale_factor();
        let work = mon.work_area();
        let (win_w, win_h) = match win.outer_size() {
            Ok(sz) if sz.width >= 100 && sz.height >= 100 => (sz.width as i32, sz.height as i32),
            _ => ((364.0 * scale).round() as i32, (460.0 * scale).round() as i32),
        };
        let margin = (8.0 * scale).round() as i32;

        let min_x = work.position.x + margin;
        let max_x = work.position.x + work.size.width as i32 - win_w - margin;
        let target_x = match click_pos {
            Some((cx, _)) => ((cx.round() as i32) - win_w / 2).clamp(min_x, max_x.max(min_x)),
            None => max_x.max(min_x),
        };
        let target_y = (work.position.y + work.size.height as i32 - win_h - margin)
            .max(work.position.y + margin);

        let _ = win.set_position(tauri::PhysicalPosition::new(target_x, target_y));
    }
}

fn build_tray_mixer_window(app: &tauri::AppHandle) -> Result<tauri::WebviewWindow, String> {
    if let Some(win) = app.get_webview_window("tray-mixer") {
        return Ok(win);
    }

    let mut builder = WebviewWindowBuilder::new(
        app,
        "tray-mixer",
        WebviewUrl::App("index.html".into()),
    )
    .title("EQPlus Микшер")
    .initialization_script("window.__EQPLUS_WINDOW__ = 'tray-mixer';")
    .background_color(tauri::window::Color(9, 9, 13, 255))
    .inner_size(364.0, 460.0)
    .decorations(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false);

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon).map_err(|e| e.to_string())?;
    }

    builder.build().map_err(|e| e.to_string())
}

fn show_tray_mixer_now(app: &tauri::AppHandle, win: &tauri::WebviewWindow, click_pos: Option<(f64, f64)>) {
    if let Ok(mut ts) = app.state::<AppState>().tray_mixer_shown_at.lock() {
        *ts = Some(std::time::Instant::now());
    }
    position_tray_mixer(win, click_pos);
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();
    let _ = app.emit("tray-mixer-visibility", true);

    // Повторно выравниваем позицию и фокус через 60мс (после применения DPI-размера окна в Windows)
    let win_clone = win.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(60));
        if win_clone.is_visible().unwrap_or(false) {
            position_tray_mixer(&win_clone, click_pos);
            let _ = win_clone.set_focus();
        }
    });
}

fn toggle_tray_mixer_window(app: &tauri::AppHandle, click_pos: Option<(f64, f64)>, from_menu: bool) {
    if let Some(win) = app.get_webview_window("tray-mixer") {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
            let _ = app.emit("tray-mixer-visibility", false);
            return;
        }
        // Если окно только что скрылось из-за потери фокуса при повторном клике на иконку трея — не открываем его снова
        if !from_menu {
            let recently_hidden = app
                .state::<AppState>()
                .tray_mixer_hidden_at
                .lock()
                .ok()
                .and_then(|g| *g)
                .map(|t| t.elapsed() < std::time::Duration::from_millis(250))
                .unwrap_or(false);
            if recently_hidden {
                return;
            }
        }
        if from_menu {
            // Даём Windows закрыть контекстное меню до показа микшера, чтобы меню не перехватило фокус
            let app_handle = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(80));
                if let Some(w) = app_handle.get_webview_window("tray-mixer") {
                    show_tray_mixer_now(&app_handle, &w, click_pos);
                }
            });
        } else {
            show_tray_mixer_now(app, &win, click_pos);
        }
        return;
    }

    // Создаём окно WebView2 в фоновом потоке, чтобы не блокировать цикл событий трея Windows
    let app_handle = app.clone();
    std::thread::spawn(move || {
        if from_menu {
            std::thread::sleep(std::time::Duration::from_millis(80));
        }
        match build_tray_mixer_window(&app_handle) {
            Ok(win) => {
                show_tray_mixer_now(&app_handle, &win, click_pos);
            }
            Err(err) => {
                debug_log::log_line("ERROR", "tray", &format!("failed to build tray-mixer window: {err}"));
            }
        }
    });
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    version: String,
    date: Option<String>,
    body: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    downloaded: usize,
    total: Option<u64>,
}

fn format_updater_error(err: &str) -> String {
    let lower = err.to_lowercase();
    if lower.contains("sending request") || lower.contains("timed out") || lower.contains("connect") || lower.contains("dns") {
        "Не удалось связаться с GitHub Releases (проверьте интернет или VPN).".to_string()
    } else if lower.contains("decoding response") || lower.contains("json") {
        "Сервер обновлений вернул некорректный формат данных.".to_string()
    } else if lower.contains("signature") {
        "Проверка цифровой подписи обновления не пройдена.".to_string()
    } else {
        format!("Ошибка обновления: {err}")
    }
}

#[tauri::command]
async fn check_for_update(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = app
        .updater_builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| {
            debug_log::log_line("ERROR", "updater", &format!("updater init failed: {e}"));
            format_updater_error(&e.to_string())
        })?;

    let mut last_err = String::new();
    for attempt in 1..=2 {
        match updater.check().await {
            Ok(Some(u)) => {
                let info = UpdateInfo {
                    version: u.version.clone(),
                    date: u.date.map(|d| d.to_string()),
                    body: u.body.clone(),
                };
                debug_log::log_line(
                    "INFO",
                    "updater",
                    &format!("update available: {} -> {}", u.current_version, u.version),
                );
                return Ok(Some(info));
            }
            Ok(None) => {
                debug_log::log_line("INFO", "updater", "no updates available (already latest)");
                return Ok(None);
            }
            Err(e) => {
                last_err = e.to_string();
                debug_log::log_line(
                    "WARN",
                    "updater",
                    &format!("update check attempt {attempt} failed: {last_err}"),
                );
            }
        }
    }
    Err(format_updater_error(&last_err))
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    let updater = app
        .updater_builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format_updater_error(&e.to_string()))?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format_updater_error(&e.to_string()))?
    else {
        return Err("Обновление не найдено (установлена последняя версия).".to_string());
    };
    debug_log::log_line(
        "INFO",
        "updater",
        &format!("downloading update {}...", update.version),
    );
    let mut downloaded: usize = 0;
    let progress_app = app.clone();
    update
        .download_and_install(
            move |chunk_len, total| {
                downloaded = downloaded.saturating_add(chunk_len);
                let _ = progress_app.emit(
                    "update-download-progress",
                    UpdateProgress { downloaded, total },
                );
            },
            || {
                debug_log::log_line("INFO", "updater", "update downloaded, launching installer...");
            },
        )
        .await
        .map_err(|e| {
            debug_log::log_line("ERROR", "updater", &format!("download_and_install failed: {e}"));
            format_updater_error(&e.to_string())
        })?;
    app.restart();
}

#[tauri::command]
fn open_path(target: String) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("cmd")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["/C", "start", "", &target])
            .spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = std::process::Command::new("xdg-open")
            .arg(&target)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
}

#[cfg(windows)]
mod single_instance {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use tauri::{AppHandle, Manager};

    const ERROR_ALREADY_EXISTS: u32 = 183;
    const INFINITE: u32 = 0xFFFF_FFFF;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(attrs: *mut std::ffi::c_void, initial_owner: i32, name: *const u16) -> *mut std::ffi::c_void;
        fn CreateEventW(attrs: *mut std::ffi::c_void, manual_reset: i32, initial_state: i32, name: *const u16) -> *mut std::ffi::c_void;
        fn GetLastError() -> u32;
        fn SetEvent(handle: *mut std::ffi::c_void) -> i32;
        fn WaitForSingleObject(handle: *mut std::ffi::c_void, millis: u32) -> u32;
    }

    fn wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    /// Захватывает мьютекс приложения. Если другой экземпляр уже запущен,
    /// подаёт ему сигнал показать главное окно и завершает дублирующий процесс.
    pub fn acquire_or_exit() -> usize {
        unsafe {
            let mutex_name = wide("Local\\EQPlus_SingleInstance_Mutex_v1");
            let event_name = wide("Local\\EQPlus_ShowMain_Event_v1");
            let _mutex = CreateMutexW(std::ptr::null_mut(), 1, mutex_name.as_ptr());
            let already_exists = GetLastError() == ERROR_ALREADY_EXISTS;
            let event = CreateEventW(std::ptr::null_mut(), 0, 0, event_name.as_ptr());
            if already_exists {
                if !event.is_null() {
                    let _ = SetEvent(event);
                }
                std::process::exit(0);
            }
            event as usize
        }
    }

    pub fn spawn_wakeup_listener(app: AppHandle, event_raw: usize) {
        if event_raw == 0 {
            return;
        }
        std::thread::spawn(move || {
            let handle = event_raw as *mut std::ffi::c_void;
            loop {
                unsafe {
                    WaitForSingleObject(handle, INFINITE);
                }
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        });
    }
}

#[cfg(windows)]
fn is_webview2_installed() -> bool {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let keys = [
        r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        r"HKLM\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        r"HKCU\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    ];
    for key in keys {
        if let Ok(out) = Command::new("reg")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["query", key, "/v", "pv"])
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                if text.lines().any(|l| {
                    let t = l.trim();
                    t.starts_with("pv") && !t.ends_with("0.0.0.0") && t.contains('.')
                }) {
                    return true;
                }
            }
        }
    }
    false
}

#[cfg(windows)]
fn prompt_install_webview2() {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::process::CommandExt;

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hwnd: *mut std::ffi::c_void,
            text: *const u16,
            caption: *const u16,
            utype: u32,
        ) -> i32;
    }

    const MB_YESNO: u32 = 0x04;
    const MB_ICONWARNING: u32 = 0x30;
    const IDYES: i32 = 6;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let msg = "На этом компьютере не установлен компонент Microsoft Edge WebView2 Runtime, который нужен для запуска интерфейса EQPlus.\n\n\
               Открыть официальную загрузку WebView2 Runtime от Microsoft сейчас? (После установки запустите EQPlus снова.)";
    let text_w: Vec<u16> = OsStr::new(msg).encode_wide().chain(std::iter::once(0)).collect();
    let title_w: Vec<u16> = OsStr::new("Требуется WebView2 Runtime — EQPlus")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let choice = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text_w.as_ptr(),
            title_w.as_ptr(),
            MB_YESNO | MB_ICONWARNING,
        )
    };
    if choice == IDYES {
        let _ = std::process::Command::new("cmd")
            .creation_flags(CREATE_NO_WINDOW)
            .args([
                "/C",
                "start",
                "",
                "https://go.microsoft.com/fwlink/p/?LinkId=2124703",
            ])
            .spawn();
    }
}

#[cfg(windows)]
fn show_startup_error_box(err_text: &str) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hwnd: *mut std::ffi::c_void,
            text: *const u16,
            caption: *const u16,
            utype: u32,
        ) -> i32;
    }

    let lower = err_text.to_lowercase();
    let msg = if lower.contains("webview") || lower.contains("edge") {
        format!(
            "Не удалось запустить EQPlus: в системе отсутствует Microsoft Edge WebView2 Runtime.\n\n\
            Скачайте и установите WebView2 Runtime (Evergreen Bootstrapper) с сайта Microsoft:\n\
            https://developer.microsoft.com/microsoft-edge/webview2/\n\n\
            Техническая ошибка: {err_text}"
        )
    } else {
        format!(
            "Не удалось запустить EQPlus.\n\n\
            Ошибка: {err_text}\n\n\
            Подробности записаны в журнал:\n{}",
            debug_log::debug_log_path().display()
        )
    };

    let text_w: Vec<u16> = OsStr::new(&msg).encode_wide().chain(std::iter::once(0)).collect();
    let title_w: Vec<u16> = OsStr::new("Ошибка запуска EQPlus")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        // MB_OK (0x0) | MB_ICONERROR (0x10)
        MessageBoxW(std::ptr::null_mut(), text_w.as_ptr(), title_w.as_ptr(), 0x10);
    }
}

#[cfg(not(windows))]
fn show_startup_error_box(err_text: &str) {
    eprintln!("EQPlus startup error: {err_text}");
}

fn is_reserved_global_hotkey(combo: &str) -> bool {
    matches!(
        combo.trim().to_ascii_lowercase().as_str(),
        "ctrl+shift+m" | "ctrl+shift+s" | "ctrl+shift+e"
    )
}

fn trigger_soundboard_pad_inner(app: &tauri::AppHandle, pad_id: &str) -> Result<u32, String> {
    let st = app.state::<AppState>();
    let (pad, master_volume, play_locally, max_clip_seconds) = {
        let guard = st
            .soundboard
            .lock()
            .map_err(|_| "Не удалось получить доступ к саундборду".to_string())?;
        let pad = guard
            .pads
            .iter()
            .find(|p| p.id == pad_id)
            .cloned()
            .ok_or_else(|| "Звук не найден".to_string())?;
        (pad, guard.master_volume, guard.play_locally, guard.max_clip_seconds())
    };
    let out_dev = st
        .persisted
        .lock()
        .ok()
        .map(|g| g.selected_device_id.clone())
        .filter(|s| !s.is_empty());

    let duration_ms = soundboard::play_soundboard_pad(&pad, master_volume, play_locally, out_dev, max_clip_seconds)?;
    let _ = app.emit(
        "soundboard-triggered",
        serde_json::json!({ "padId": pad.id, "durationMs": duration_ms, "stopped": false }),
    );
    Ok(duration_ms)
}

#[cfg(desktop)]
fn sync_soundboard_hotkeys(app: &tauri::AppHandle) {
    let st = app.state::<AppState>();
    // Сначала снимаем все ранее зарегистрированные хоткеи саундборда
    let prev_keys: Vec<String> = st
        .sb_hotkeys
        .lock()
        .map(|mut g| std::mem::take(&mut *g))
        .unwrap_or_default();
    for combo in prev_keys {
        if let Ok(sc) = combo.parse::<Shortcut>() {
            let _ = app.global_shortcut().unregister(sc);
        }
    }

    let snapshot = match st.soundboard.lock() {
        Ok(g) => g.clone(),
        Err(_) => return,
    };

    let mut registered: Vec<String> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    // Глобальный хоткей остановки саундборда
    let stop_combo = snapshot.stop_hotkey.trim().to_ascii_lowercase();
    if !stop_combo.is_empty() && !is_reserved_global_hotkey(&stop_combo) {
        if let Ok(sc) = stop_combo.parse::<Shortcut>() {
            let res = app.global_shortcut().on_shortcut(sc, move |app_handle, _s, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                soundboard::stop_soundboard();
                let _ = app_handle.emit(
                    "soundboard-triggered",
                    serde_json::json!({ "padId": serde_json::Value::Null, "durationMs": 0, "stopped": true }),
                );
            });
            if res.is_ok() {
                seen.insert(stop_combo.clone());
                registered.push(stop_combo);
            }
        }
    }

    // Глобальные хоткеи для каждого пада
    for pad in &snapshot.pads {
        let combo = pad.hotkey.trim().to_ascii_lowercase();
        if combo.is_empty() || is_reserved_global_hotkey(&combo) || seen.contains(&combo) {
            continue;
        }
        if let Ok(sc) = combo.parse::<Shortcut>() {
            let pid = pad.id.clone();
            let key_down = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            let res = app.global_shortcut().on_shortcut(sc, move |app_handle, _s, event| {
                if event.state == ShortcutState::Released {
                    key_down.store(false, std::sync::atomic::Ordering::Release);
                    return;
                }
                if event.state != ShortcutState::Pressed {
                    return;
                }
                // Игнорируем автоповтор Windows при долгом удержании клавиши — триггер один раз за нажатие
                if key_down.swap(true, std::sync::atomic::Ordering::AcqRel) {
                    return;
                }
                let _ = trigger_soundboard_pad_inner(app_handle, &pid);
            });
            if res.is_ok() {
                seen.insert(combo.clone());
                registered.push(combo);
            } else {
                debug_log::log_line(
                    "WARN",
                    "soundboard",
                    &format!("hotkey {combo} unavailable for pad {}", pad.name),
                );
            }
        }
    }

    if let Ok(mut guard) = st.sb_hotkeys.lock() {
        *guard = registered;
    };
}

#[cfg(not(desktop))]
fn sync_soundboard_hotkeys(_app: &tauri::AppHandle) {}

#[tauri::command]
fn get_soundboard_state(state: State<'_, AppState>) -> SoundboardState {
    state
        .soundboard
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn save_soundboard_state(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    next: SoundboardState,
) -> Result<SoundboardState, String> {
    let mic_pro = state.persisted.lock().map(|g| g.mic_pro).unwrap_or(false);
    let mut sanitized = next;
    sanitized.pro_unlocked = mic_pro;
    sanitized.master_volume = sanitized.master_volume.clamp(0.0, 150.0);
    for pad in &mut sanitized.pads {
        pad.volume = pad.volume.clamp(0.0, 150.0);
    }
    soundboard::save_soundboard_state(&sanitized)?;
    if let Ok(mut guard) = state.soundboard.lock() {
        *guard = sanitized.clone();
    }
    sync_soundboard_hotkeys(&app);
    Ok(sanitized)
}

#[tauri::command]
async fn pick_and_add_soundboard_pads(
    app: tauri::AppHandle,
) -> Result<SoundboardState, String> {
    let (slots_left, is_pro) = {
        let st = app.state::<AppState>();
        let guard = st
            .soundboard
            .lock()
            .map_err(|_| "Не удалось получить доступ к саундборду".to_string())?;
        let used = guard.custom_pad_count();
        let limit = guard.max_custom_pads();
        (limit.saturating_sub(used), guard.pro_unlocked)
    };
    if slots_left == 0 {
        return Err(if !MIC_PRO_PAYWALL_ENABLED {
            "Достигнут лимит: 20 своих звуков.".to_string()
        } else if is_pro {
            "Достигнут лимит MicPro: 20 своих звуков.".to_string()
        } else {
            "Достигнут лимит (5 своих звуков). С подпиской MicPro — до 20 звуков и до 60 сек!".to_string()
        });
    }

    #[cfg(windows)]
    let picked_paths: Vec<String> = tauri::async_runtime::spawn_blocking(|| {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let ps_script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Выберите аудиофайлы для саундборда'
$dlg.Filter = 'Аудиофайлы (*.mp3;*.wav;*.ogg;*.flac;*.m4a)|*.mp3;*.wav;*.ogg;*.flac;*.m4a|Все файлы (*.*)|*.*'
$dlg.Multiselect = $true
$top = New-Object System.Windows.Forms.Form
$top.TopMost = $true
$top.WindowState = 'Minimized'
$top.ShowInTaskbar = $false
if ($dlg.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) {
    $dlg.FileNames | ForEach-Object { Write-Output $_ }
}
$top.Dispose()
"#;
        let output = Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["-NoProfile", "-STA", "-Command", ps_script])
            .output()
            .map_err(|e| format!("Не удалось открыть диалог выбора файлов: {e}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let paths: Vec<String> = stdout
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        Ok::<Vec<String>, String>(paths)
    })
    .await
    .map_err(|e| format!("Ошибка потока диалога: {e}"))??;

    #[cfg(not(windows))]
    let picked_paths: Vec<String> = Vec::new();

    if picked_paths.is_empty() {
        let st = app.state::<AppState>();
        return Ok(st.soundboard.lock().map(|g| g.clone()).unwrap_or_default());
    }

    let added_pads = tauri::async_runtime::spawn_blocking(move || {
        let mut added = Vec::new();
        let mut first_err: Option<String> = None;
        for p in picked_paths.into_iter().take(slots_left) {
            match soundboard::add_soundboard_pad_from_file(&p) {
                Ok(pad) => added.push(pad),
                Err(err) => {
                    if first_err.is_none() {
                        first_err = Some(err);
                    }
                }
            }
        }
        if added.is_empty() {
            if let Some(err) = first_err {
                return Err(err);
            }
        }
        Ok::<Vec<eqplus_core::SoundboardPad>, String>(added)
    })
    .await
    .map_err(|e| format!("Ошибка декодирования файла: {e}"))??;

    let st = app.state::<AppState>();
    let updated = {
        let mut guard = st
            .soundboard
            .lock()
            .map_err(|_| "Не удалось заблокировать саундборд".to_string())?;
        guard.pads.extend(added_pads);
        soundboard::save_soundboard_state(&guard)?;
        guard.clone()
    };
    sync_soundboard_hotkeys(&app);
    Ok(updated)
}

#[tauri::command]
fn delete_soundboard_pad(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    pad_id: String,
) -> Result<SoundboardState, String> {
    let mut removed_path: Option<String> = None;
    let updated = {
        let mut guard = state
            .soundboard
            .lock()
            .map_err(|_| "Не удалось заблокировать саундборд".to_string())?;
        if let Some(pos) = guard.pads.iter().position(|p| p.id == pad_id) {
            removed_path = Some(guard.pads[pos].file_path.clone());
            guard.pads.remove(pos);
        }
        soundboard::save_soundboard_state(&guard)?;
        guard.clone()
    };
    if let Some(path) = removed_path {
        soundboard::remove_soundboard_pad_file(&path);
    }
    sync_soundboard_hotkeys(&app);
    Ok(updated)
}

#[tauri::command]
fn play_soundboard_pad(app: tauri::AppHandle, pad_id: String) -> Result<u32, String> {
    trigger_soundboard_pad_inner(&app, &pad_id)
}

#[tauri::command]
fn stop_soundboard(app: tauri::AppHandle) {
    soundboard::stop_soundboard();
    let _ = app.emit(
        "soundboard-triggered",
        serde_json::json!({ "padId": serde_json::Value::Null, "durationMs": 0, "stopped": true }),
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // На Arch/Wayland/NVIDIA WebKitGTK часто показывает пустое окно при включённом DMABUF —
    // отключаем DMABUF-рендерер, если пользователь сам не задал переменную окружения.
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
            && (std::path::Path::new("/proc/driver/nvidia/version").exists()
                || std::env::var_os("WAYLAND_DISPLAY").is_some())
        {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }

    // Вспомогательные тихие WASAPI-пробники для автопроверки режимов APO (вызываются из установщика APO)
    let raw_args: Vec<String> = std::env::args().collect();
    if let Some(pos) = raw_args.iter().position(|a| a == "--probe-audio") {
        let dev_id = raw_args.get(pos + 1).map(|s| s.as_str()).unwrap_or("");
        eqplus_audio::probe_silent_stream(dev_id);
        return;
    }
    if let Some(pos) = raw_args.iter().position(|a| a == "--probe-mic") {
        let dev_id = raw_args.get(pos + 1).map(|s| s.as_str()).unwrap_or("");
        eqplus_audio::probe_silent_mic_stream(dev_id);
        return;
    }

    #[cfg(windows)]
    let wakeup_event = single_instance::acquire_or_exit();

    let _ = ensure_app_directories();

    let version = env!("CARGO_PKG_VERSION");
    let commit = option_env!("EQPLUS_GIT_COMMIT").unwrap_or("dev");
    debug_log::init_debug_log(version, commit);

    #[cfg(windows)]
    if !is_webview2_installed() {
        debug_log::log_line(
            "ERROR",
            "startup",
            "Microsoft Edge WebView2 Runtime is not installed on this machine",
        );
        prompt_install_webview2();
        return;
    }

    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let _ = std::fs::create_dir_all(std::path::PathBuf::from(local).join("com.eqplus.desktop"));
    }

    let mut persisted = load_persisted_state();
    let mut initial_soundboard = soundboard::load_soundboard_state();
    let unified_pro = persisted.mic_pro || initial_soundboard.pro_unlocked;
    if persisted.mic_pro != unified_pro {
        persisted.mic_pro = unified_pro;
        let _ = save_persisted_state(&persisted);
    }
    if initial_soundboard.pro_unlocked != unified_pro {
        initial_soundboard.pro_unlocked = unified_pro;
        let _ = soundboard::save_soundboard_state(&initial_soundboard);
    }

    if persisted.preferences.startup {
        set_windows_autostart(true);
    }
    let start_minimized = std::env::args().any(|a| a == "--minimized");
    debug_log::log_line(
        "INFO",
        "config",
        &format!(
            "loaded state: eq_enabled={} device={:?} minimized={} mic_pro={}",
            persisted.eq.enabled,
            persisted.selected_device_id,
            start_minimized,
            persisted.mic_pro
        ),
    );
    let startup_mic = effective_mic_settings(&persisted.mic, persisted.mic_pro);
    let engine = AudioEngine::start(
        persisted.eq.clone(),
        persisted.selected_device_id.clone(),
        startup_mic,
    );

    let run_result = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState {
            engine,
            persisted: Mutex::new(persisted),
            soundboard: Mutex::new(initial_soundboard),
            sb_hotkeys: Mutex::new(Vec::new()),
            tray_mixer_shown_at: Mutex::new(None),
            tray_mixer_hidden_at: Mutex::new(None),
        })
        .setup(move |app| {
            // Глобальные горячие клавиши (работают поверх игр и при свёрнутом окне в трее)
            #[cfg(desktop)]
            {
                let register_hotkey = |combo: &str, action: &'static str| {
                    if let Ok(shortcut) = combo.parse::<Shortcut>() {
                        let res = app.global_shortcut().on_shortcut(shortcut, move |app_handle, _sc, event| {
                            if event.state != ShortcutState::Pressed {
                                return;
                            }
                            match action {
                                "mic-mute" => {
                                    let st = app_handle.state::<AppState>();
                                    let next = !st.engine.get_mic_mute();
                                    let _ = st.engine.set_mic_mute(next);
                                    let _ = app_handle.emit(
                                        "global-hotkey",
                                        serde_json::json!({ "action": "mic-mute", "muted": next }),
                                    );
                                }
                                "toggle-streamer" => {
                                    let _ = app_handle.emit(
                                        "global-hotkey",
                                        serde_json::json!({ "action": "toggle-streamer" }),
                                    );
                                }
                                "toggle-eq" => {
                                    let st = app_handle.state::<AppState>();
                                    let updated = if let Ok(mut guard) = st.persisted.lock() {
                                        guard.eq.enabled = !guard.eq.enabled;
                                        let applied = st.engine.update_eq(guard.eq.clone());
                                        guard.eq = applied.clone();
                                        let _ = save_persisted_state(&guard);
                                        Some(applied)
                                    } else {
                                        None
                                    };
                                    if let Some(eq) = updated {
                                        let _ = app_handle.emit("eq-settings-updated", &eq);
                                    }
                                }
                                _ => {}
                            }
                        });
                        if let Err(err) = res {
                            debug_log::log_line(
                                "WARN",
                                "hotkeys",
                                &format!("global shortcut {combo} unavailable: {err}"),
                            );
                        } else {
                            debug_log::log_line("INFO", "hotkeys", &format!("registered global shortcut: {combo}"));
                        }
                    }
                };
                register_hotkey("ctrl+shift+m", "mic-mute");
                register_hotkey("ctrl+shift+s", "toggle-streamer");
                register_hotkey("ctrl+shift+e", "toggle-eq");
                sync_soundboard_hotkeys(app.handle());
            }

            let st_ref = app.state::<AppState>();
            let exe_str = std::env::current_exe()
                .map(|p| p.display().to_string())
                .unwrap_or_else(|_| "unknown".to_string());
            debug_log::log_line(
                "INFO",
                "env",
                &format!(
                    "exe={} | config_dir={} | apo_dir={}",
                    exe_str,
                    app_data_root().map(|p| p.display().to_string()).unwrap_or_default(),
                    shared_data_dir().display()
                ),
            );
            let out_devs = st_ref.engine.list_output_devices();
            debug_log::log_line("INFO", "devices", &format!("detected {} output device(s):", out_devs.len()));
            for d in &out_devs {
                debug_log::log_line(
                    "INFO",
                    "devices",
                    &format!(
                        "  [OUT{}] {} | driver={} | kind={:?} | fmt={} | id={}",
                        if d.is_default { " DEFAULT" } else { "" },
                        d.name, d.driver, d.kind, d.format, d.id
                    ),
                );
            }
            let in_devs = st_ref.engine.list_input_devices();
            debug_log::log_line("INFO", "devices", &format!("detected {} input device(s):", in_devs.len()));
            for d in &in_devs {
                debug_log::log_line(
                    "INFO",
                    "devices",
                    &format!(
                        "  [IN{}] {} | fmt={} | id={}",
                        if d.is_default { " DEFAULT" } else { "" },
                        d.name, d.format, d.id
                    ),
                );
            }
            let apo = st_ref.engine.native_apo_status();
            debug_log::log_line(
                "INFO",
                "audio",
                &format!(
                    "engine started | dll_bundled={} dll_installed={} attached={} mode={} processing_live={} sr={} ch={} guid={}",
                    apo.dll_bundled, apo.dll_installed, apo.attached_to_device, apo.attached_mode, apo.processing_live, apo.active_sample_rate, apo.active_channels, apo.device_guid
                ),
            );
            let (init_vol, init_muted) = st_ref.engine.get_master_volume();
            if st_ref
                .persisted
                .lock()
                .map(|g| g.preferences.startup)
                .unwrap_or(false)
            {
                set_windows_autostart(true);
            }
            debug_log::log_line("INFO", "audio", &format!("initial master volume={init_vol}% muted={init_muted}"));
            let init_bucket = volume_bucket(init_vol, init_muted);
            LAST_TRAY_BUCKET.store(init_bucket, std::sync::atomic::Ordering::Relaxed);

            let mut tray_builder = TrayIconBuilder::with_id("eqplus-tray")
                .show_menu_on_left_click(false)
                .show_menu_on_right_click(false)
                .tooltip("EQPlus — Клик: мини-микшер")
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left | MouseButton::Right,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } => {
                        let app = tray.app_handle();
                        let use_tray_mixer = app
                            .state::<AppState>()
                            .persisted
                            .lock()
                            .map(|g| g.preferences.tray_mixer)
                            .unwrap_or(true);
                        if use_tray_mixer {
                            toggle_tray_mixer_window(app, Some((position.x, position.y)), false);
                        } else if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                    _ => {}
                });

            tray_builder = tray_builder.icon(cached_tray_icon(init_bucket).clone());
            let tray = tray_builder.build(app)?;
            let _ = tray.set_show_menu_on_left_click(false);
            let _ = tray.set_show_menu_on_right_click(false);

            // Лёгкое отслеживание громкости Windows и подключения/отключения наушников:
            // обновляем волны на иконке трея при смене уровня и автоматически переключаем звук на новые наушники
            let tray_watch_handle = app.handle().clone();
            std::thread::spawn(move || {
                use std::collections::HashSet;

                let initial_devices = tray_watch_handle.state::<AppState>().engine.list_output_devices();
                let mut known_ids: HashSet<String> =
                    initial_devices.iter().map(|d| d.id.clone()).collect();
                let mut last_default_id: String = initial_devices
                    .iter()
                    .find(|d| d.is_default)
                    .map(|d| d.id.clone())
                    .unwrap_or_default();
                let mut tick: u32 = 0;

                loop {
                    std::thread::sleep(std::time::Duration::from_millis(350));
                    let st = tray_watch_handle.state::<AppState>();
                    let (v, m) = st.engine.get_master_volume();
                    sync_tray_volume_icon(&tray_watch_handle, v, m);

                    tick = tick.wrapping_add(1);
                    if tick % 2 != 0 {
                        continue; // проверяем устройства примерно раз в 700 мс
                    }

                    let devices = st.engine.list_output_devices();
                    if devices.is_empty() {
                        continue;
                    }

                    let (auto_switch, cur_balance) = st
                        .persisted
                        .lock()
                        .map(|g| (g.preferences.auto_switch_device, g.eq.balance))
                        .unwrap_or((true, 0.0));

                    // Поддерживаем программный стерео-баланс для новых открытых аудиосессий (браузер/игры/ГС)
                    if cur_balance.abs() >= 1.0 {
                        let _ = st.engine.set_master_balance(cur_balance);
                    }

                    // 1. Проверяем, не подключилось ли новое устройство (например, наушники или Bluetooth)
                    let newly_added = devices
                        .iter()
                        .find(|d| !known_ids.contains(&d.id));

                    let current_default_id = devices
                        .iter()
                        .find(|d| d.is_default)
                        .map(|d| d.id.clone())
                        .unwrap_or_default();

                    if let Some(new_dev) = newly_added {
                        if auto_switch {
                            let new_id = new_dev.id.clone();
                            debug_log::log_line(
                                "INFO",
                                "audio",
                                &format!("auto-switching to newly connected device: {} ({})", new_dev.name, new_id),
                            );
                            st.engine.set_output_device(new_id.clone());
                            if let Ok(mut guard) = st.persisted.lock() {
                                guard.selected_device_id = new_id.clone();
                                let _ = save_persisted_state(&guard);
                            }
                            last_default_id = new_id.clone();
                            let _ = tray_watch_handle.emit("output-device-updated", &new_id);
                        }
                    } else if !current_default_id.is_empty() && current_default_id != last_default_id {
                        // 2. Если устройство отключили (вытащили наушники) или переключили в самой Windows — синхронизируем EQPlus
                        let dev_name = devices
                            .iter()
                            .find(|d| d.id == current_default_id)
                            .map(|d| d.name.as_str())
                            .unwrap_or("unknown");
                        debug_log::log_line(
                            "INFO",
                            "device",
                            &format!("windows default output changed -> {dev_name} ({current_default_id})"),
                        );
                        last_default_id = current_default_id.clone();
                        if let Ok(mut guard) = st.persisted.lock() {
                            if guard.selected_device_id != current_default_id {
                                guard.selected_device_id = current_default_id.clone();
                                let _ = save_persisted_state(&guard);
                            }
                        }
                        let _ = tray_watch_handle.emit("output-device-updated", &current_default_id);
                    }

                    known_ids = devices.into_iter().map(|d| d.id).collect();
                }
            });

            // Предзагружаем скрытое окно мини-микшера в фоне через 500мс — открывается мгновенно с первого клика
            let prewarm_handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(500));
                let _ = build_tray_mixer_window(&prewarm_handle);
            });

            // Тихая проверка обновлений на GitHub Releases через 4 секунды после старта
            let update_handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                if let Ok(Some(info)) = tauri::async_runtime::block_on(check_for_update(update_handle.clone())) {
                    let _ = update_handle.emit("update-available", info);
                }
            });

            if let Some(win) = app.get_webview_window("main") {
                if start_minimized {
                    let _ = win.hide();
                } else {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            debug_log::log_line("INFO", "startup", "tauri setup completed successfully");

            #[cfg(windows)]
            single_instance::spawn_wakeup_listener(app.handle().clone(), wakeup_event);

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "tray-mixer" {
                match event {
                    WindowEvent::Focused(false) => {
                        // Игнорируем потерю фокуса в первые 600мс после показа (передача фокуса от панели задач/меню)
                        let just_shown = window
                            .app_handle()
                            .state::<AppState>()
                            .tray_mixer_shown_at
                            .lock()
                            .ok()
                            .and_then(|g| *g)
                            .map(|t| t.elapsed() < std::time::Duration::from_millis(600))
                            .unwrap_or(false);
                        if just_shown {
                            return;
                        }
                        if let Ok(mut ts) = window.app_handle().state::<AppState>().tray_mixer_hidden_at.lock() {
                            *ts = Some(std::time::Instant::now());
                        }
                        let _ = window.hide();
                        let _ = window.app_handle().emit("tray-mixer-visibility", false);
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.hide();
                        let _ = window.app_handle().emit("tray-mixer-visibility", false);
                    }
                    _ => {}
                }
                return;
            }
            if window.label() == "settings" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" {
                    return;
                }
                let st = window.app_handle().state::<AppState>();
                let minimize_to_tray = st
                    .persisted
                    .lock()
                    .map(|g| g.preferences.tray)
                    .unwrap_or(true);
                if minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    st.engine.shutdown();
                    if let Some(settings_win) = window.app_handle().get_webview_window("settings") {
                        let _ = settings_win.destroy();
                    }
                    if let Some(mixer_win) = window.app_handle().get_webview_window("tray-mixer") {
                        let _ = mixer_win.destroy();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_initial_state,
            set_eq_settings,
            set_output_device,
            get_output_devices,
            get_input_devices,
            get_mixer_channels,
            set_mixer_channel,
            get_master_volume,
            set_master_volume,
            get_telemetry,
            set_mic_capture_active,
            detect_streaming_software,
            get_mic_mute,
            set_mic_mute,
            set_mic_settings,
            set_mic_pro,
            set_preferences,
            toggle_test_sound,
            get_apo_status,
            install_eqplus_apo,
            uninstall_eqplus_apo,
            get_mic_apo_status,
            install_eqplus_mic_apo,
            uninstall_eqplus_mic_apo,
            get_running_processes,
            list_user_preset_files,
            save_user_preset_file,
            delete_user_preset_file,
            export_preset_to_downloads,
            list_mic_preset_files,
            save_mic_preset_file,
            delete_mic_preset_file,
            start_mic_voice_test,
            stop_mic_voice_test,
            play_mic_voice_test,
            get_mic_voice_test_status,
            get_soundboard_state,
            save_soundboard_state,
            pick_and_add_soundboard_pads,
            delete_soundboard_pad,
            play_soundboard_pad,
            stop_soundboard,
            get_about_info,
            check_for_update,
            install_update,
            get_storage_info,
            clear_app_cache,
            open_settings_window,
            show_main_window,
            quit_app,
            open_path,
        ])
        .run(tauri::generate_context!());

    if let Err(err) = run_result {
        let err_str = err.to_string();
        debug_log::log_line("ERROR", "startup", &format!("tauri run failed: {err_str}"));
        show_startup_error_box(&err_str);
    }
}
