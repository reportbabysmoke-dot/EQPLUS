use eqplus_core::{
    AudioDeviceInfo, DeviceKind, EqSettings, InputDeviceInfo, MicSettings, MixerChannelInfo,
    TelemetrySnapshot,
};

pub fn list_output_devices() -> Vec<AudioDeviceInfo> {
    vec![AudioDeviceInfo {
        id: "pipewire-default".into(),
        name: "Default Output".into(),
        driver: "PipeWire Audio".into(),
        format: "48 kHz · 32-bit".into(),
        kind: DeviceKind::Speakers,
        is_default: true,
        sample_rate: 48000,
        channels: 2,
    }]
}

pub fn list_input_devices() -> Vec<InputDeviceInfo> {
    vec![InputDeviceInfo {
        id: "pipewire-mic".into(),
        name: "Default Microphone".into(),
        format: "48 kHz · 24-bit".into(),
        is_default: true,
    }]
}

pub fn list_mixer_channels(_device_id: Option<&str>) -> Vec<MixerChannelInfo> {
    Vec::new()
}

pub fn get_master_volume(_device_id: Option<&str>) -> (u8, bool) {
    (100, false)
}

pub fn set_master_volume(_device_id: Option<&str>, _volume: u8, _muted: bool) -> Result<(), String> {
    Ok(())
}

pub fn set_master_balance(_device_id: Option<&str>, _balance: f32) -> Result<(), String> {
    Ok(())
}

pub fn set_mixer_channel(_device_id: Option<&str>, _channel_id: &str, _volume: u8, _muted: bool) -> Result<(), String> {
    Ok(())
}

pub fn spawn_engine_thread(
    _settings: std::sync::Arc<std::sync::Mutex<EqSettings>>,
    _selected_device: std::sync::Arc<std::sync::Mutex<String>>,
    _mic_settings: std::sync::Arc<std::sync::Mutex<MicSettings>>,
    _mic_capture_active: std::sync::Arc<std::sync::atomic::AtomicBool>,
    telemetry: std::sync::Arc<std::sync::Mutex<TelemetrySnapshot>>,
) {
    if let Ok(mut t) = telemetry.lock() {
        t.engine_mode = "PipeWire Ready".into();
    }
}
