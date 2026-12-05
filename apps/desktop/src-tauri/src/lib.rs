mod debug_log;

use eqplus_audio::apo_installer::NativeApoStatus;
use eqplus_audio::AudioEngine;
use eqplus_core::ipc::shared_data_dir;
use eqplus_core::{
    config_path, load_persisted_state, save_persisted_state, AppPreferences, AudioDeviceInfo,
    EqSettings, InputDeviceInfo, MicSettings, MixerChannelInfo, PersistedState, TelemetrySnapshot,
};
use serde::Serialize;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, State, WindowEvent};

struct AppState {
    engine: AudioEngine,
    persisted: Mutex<PersistedState>,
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
fn set_windows_autostart(_enabled: bool) {}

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
    app: State<'_, AppState>,
    settings: EqSettings,
    preset_id: String,
) -> EqSettings {
    let applied = app.engine.update_eq(settings);
    if let Ok(mut guard) = app.persisted.lock() {
        guard.eq = applied.clone();
        guard.preset_id = preset_id.clone();
        if guard.preferences.per_device && !guard.selected_device_id.is_empty() {
            let dev_id = guard.selected_device_id.clone();
            guard.device_presets.insert(dev_id, preset_id);
        }
        let _ = save_persisted_state(&guard);
    }
    applied
}

#[tauri::command]
fn set_output_device(app: State<'_, AppState>, device_id: String) {
    app.engine.set_output_device(device_id.clone());
    if let Ok(mut guard) = app.persisted.lock() {
        guard.selected_device_id = device_id;
        let _ = save_persisted_state(&guard);
    }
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

#[tauri::command]
fn set_mixer_channel(
    app: State<'_, AppState>,
    channel_id: String,
    volume: u8,
    muted: bool,
) -> Result<(), String> {
    app.engine.set_mixer_channel(&channel_id, volume, muted)
}

#[tauri::command]
fn get_telemetry(app: State<'_, AppState>) -> TelemetrySnapshot {
    app.engine.telemetry()
}

#[tauri::command]
fn set_mic_settings(app: State<'_, AppState>, mic: MicSettings) {
    app.engine.update_mic_settings(mic.clone());
    if let Ok(mut guard) = app.persisted.lock() {
        guard.mic = mic;
        let _ = save_persisted_state(&guard);
    }
}

#[tauri::command]
fn set_preferences(app: State<'_, AppState>, prefs: AppPreferences) {
    if let Ok(mut guard) = app.persisted.lock() {
        if guard.preferences.startup != prefs.startup {
            set_windows_autostart(prefs.startup);
        }
        guard.preferences = prefs.clone();
        guard.eq.limiter_enabled = prefs.limiter;
        app.engine.update_eq(guard.eq.clone());
        let _ = save_persisted_state(&guard);
    }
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
fn install_eqplus_apo(app: State<'_, AppState>) -> Result<String, String> {
    let res = app.engine.install_native_apo();
    match &res {
        Ok(msg) => debug_log::log_line("INFO", "apo", &format!("install_native_apo ok: {msg}")),
        Err(err) => debug_log::log_line("ERROR", "apo", &format!("install_native_apo failed: {err}")),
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
    let config_dir = config_path()
        .and_then(|p| p.parent().map(|d| d.display().to_string()))
        .unwrap_or_else(|| "C:\\Users\\Admin\\AppData\\Roaming\\EQPLUS".to_string());
    let apo_data_dir = shared_data_dir().display().to_string();
    let debug_log_path = debug_log::debug_log_path().display().to_string();

    #[cfg(windows)]
    let os_info = "Windows (x64 Core Audio / WASAPI)".to_string();
    #[cfg(not(windows))]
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
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let version = env!("CARGO_PKG_VERSION");
    let commit = option_env!("EQPLUS_GIT_COMMIT").unwrap_or("dev");
    debug_log::init_debug_log(version, commit);

    let persisted = load_persisted_state();
    let start_minimized = std::env::args().any(|a| a == "--minimized");
    debug_log::log_line(
        "INFO",
        "config",
        &format!(
            "loaded state: eq_enabled={} device={:?} minimized={}",
            persisted.eq.enabled,
            persisted.selected_device_id,
            start_minimized
        ),
    );
    let engine = AudioEngine::start(
        persisted.eq.clone(),
        persisted.selected_device_id.clone(),
        persisted.mic.clone(),
    );
    let apo = engine.native_apo_status();
    debug_log::log_line(
        "INFO",
        "audio",
        &format!(
            "engine started | dll_bundled={} dll_installed={} attached={} processing_live={}",
            apo.dll_bundled, apo.dll_installed, apo.attached_to_device, apo.processing_live
        ),
    );

    tauri::Builder::default()
        .manage(AppState {
            engine,
            persisted: Mutex::new(persisted),
        })
        .setup(move |app| {
            let show_i = MenuItem::with_id(app, "show", "Открыть EQPLUS", true, None::<&str>)?;
            let toggle_i = MenuItem::with_id(app, "toggle_eq", "Вкл / Выкл EQ", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &toggle_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("EQPLUS — Системный эквалайзер")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                    "toggle_eq" => {
                        let st = app.state::<AppState>();
                        if let Ok(mut guard) = st.persisted.lock() {
                            guard.eq.enabled = !guard.eq.enabled;
                            st.engine.update_eq(guard.eq.clone());
                            let _ = save_persisted_state(&guard);
                        };
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            if start_minimized {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let st = window.app_handle().state::<AppState>();
                let minimize_to_tray = st
                    .persisted
                    .lock()
                    .map(|g| g.preferences.tray)
                    .unwrap_or(true);
                if minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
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
            get_telemetry,
            set_mic_settings,
            set_preferences,
            toggle_test_sound,
            get_apo_status,
            install_eqplus_apo,
            uninstall_eqplus_apo,
            get_about_info,
            open_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
