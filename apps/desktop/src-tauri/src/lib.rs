use eqplus_audio::apo_installer::NativeApoStatus;
use eqplus_audio::AudioEngine;
use eqplus_core::{
    load_persisted_state, save_persisted_state, AppPreferences, AudioDeviceInfo, EqSettings,
    InputDeviceInfo, MicSettings, MixerChannelInfo, PersistedState, TelemetrySnapshot,
};
use serde::Serialize;
use std::sync::Mutex;
use tauri::State;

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
        guard.preset_id = preset_id;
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
    app.engine.install_native_apo()
}

#[tauri::command]
fn uninstall_eqplus_apo(app: State<'_, AppState>) -> Result<String, String> {
    app.engine.uninstall_native_apo()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let persisted = load_persisted_state();
    let engine = AudioEngine::start(
        persisted.eq.clone(),
        persisted.selected_device_id.clone(),
        persisted.mic.clone(),
    );

    tauri::Builder::default()
        .manage(AppState {
            engine,
            persisted: Mutex::new(persisted),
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
