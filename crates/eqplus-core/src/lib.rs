pub mod ipc;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

pub const BAND_FREQS: [f32; 10] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];

pub const SPECTRUM_BANDS: usize = 48;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EqSettings {
    pub enabled: bool,
    pub bands: [f32; 10],
    pub bass: f32,
    pub clarity: f32,
    pub treble: f32,
    pub output_gain_db: f32,
    pub limiter_enabled: bool,
    #[serde(default)]
    pub ear_protection: bool,
    #[serde(default)]
    pub mono: bool,
    #[serde(default)]
    pub balance: f32,
}

impl Default for EqSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            bands: [2.5, 2.0, 1.0, 0.0, -0.5, 0.0, 0.5, 1.0, 1.5, 1.0],
            bass: 1.0,
            clarity: 0.5,
            treble: 0.0,
            output_gain_db: 0.0,
            limiter_enabled: true,
            ear_protection: false,
            mono: false,
            balance: 0.0,
        }
    }
}

impl EqSettings {
    pub fn clamped(&self) -> Self {
        let mut bands = self.bands;
        for b in &mut bands {
            *b = b.clamp(-12.0, 12.0);
        }
        Self {
            enabled: self.enabled,
            bands,
            bass: self.bass.clamp(-12.0, 12.0),
            clarity: self.clarity.clamp(-6.0, 6.0),
            treble: self.treble.clamp(-6.0, 6.0),
            output_gain_db: self.output_gain_db.clamp(-18.0, 18.0),
            limiter_enabled: self.limiter_enabled,
            ear_protection: self.ear_protection,
            mono: self.mono,
            balance: self.balance.clamp(-100.0, 100.0),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DeviceKind {
    Speakers,
    Headphones,
    Display,
    Bluetooth,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub driver: String,
    pub format: String,
    pub kind: DeviceKind,
    pub is_default: bool,
    pub sample_rate: u32,
    pub channels: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputDeviceInfo {
    pub id: String,
    pub name: String,
    pub format: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MixerChannelInfo {
    pub id: String,
    pub pid: u32,
    pub name: String,
    pub icon_hint: String,
    pub icon_data_url: Option<String>,
    pub volume: u8,
    pub muted: bool,
    pub peak_left_db: f32,
    pub peak_right_db: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MicSettings {
    pub device_id: String,
    pub input_gain_db: f32,
    pub gate_threshold_db: f32,
    pub noise_suppression: bool,
    pub echo_cancellation: bool,
    pub listen_to_device: bool,
}

impl Default for MicSettings {
    fn default() -> Self {
        Self {
            device_id: String::new(),
            input_gain_db: 0.0,
            gate_threshold_db: 0.0,
            noise_suppression: true,
            echo_cancellation: false,
            listen_to_device: false,
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPreferences {
    pub startup: bool,
    pub tray: bool,
    #[serde(default = "default_true")]
    pub tray_mixer: bool,
    #[serde(default = "default_true")]
    pub auto_switch_device: bool,
    pub limiter: bool,
    #[serde(default)]
    pub ear_protection: bool,
    pub per_device: bool,
    pub sample_rate: u32,
    pub buffer_size: u32,
}

impl Default for AppPreferences {
    fn default() -> Self {
        Self {
            startup: false,
            tray: true,
            tray_mixer: true,
            auto_switch_device: true,
            limiter: true,
            ear_protection: false,
            per_device: false,
            sample_rate: 48000,
            buffer_size: 256,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetrySnapshot {
    pub left_db: f32,
    pub right_db: f32,
    pub peak_left_db: f32,
    pub peak_right_db: f32,
    pub clipping: bool,
    pub mic_left_db: f32,
    pub mic_right_db: f32,
    pub spectrum: Vec<f32>,
    pub latency_ms: f32,
    pub cpu_percent: f32,
    pub engine_mode: String,
    pub apo_active: bool,
    pub live_audio_active: bool,
}

impl Default for TelemetrySnapshot {
    fn default() -> Self {
        Self {
            left_db: -60.0,
            right_db: -60.0,
            peak_left_db: -60.0,
            peak_right_db: -60.0,
            clipping: false,
            mic_left_db: -60.0,
            mic_right_db: -60.0,
            spectrum: vec![-72.0; SPECTRUM_BANDS],
            latency_ms: 5.3,
            cpu_percent: 0.4,
            engine_mode: "Initializing".to_string(),
            apo_active: false,
            live_audio_active: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedState {
    pub eq: EqSettings,
    pub preset_id: String,
    pub selected_device_id: String,
    pub preferences: AppPreferences,
    pub mic: MicSettings,
    #[serde(default)]
    pub device_presets: HashMap<String, String>,
}

impl Default for PersistedState {
    fn default() -> Self {
        Self {
            eq: EqSettings::default(),
            preset_id: "studio".to_string(),
            selected_device_id: String::new(),
            preferences: AppPreferences::default(),
            mic: MicSettings::default(),
            device_presets: HashMap::new(),
        }
    }
}

pub fn config_path() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("EQPLUS").join("state.json"))
}

pub fn load_persisted_state() -> PersistedState {
    let Some(path) = config_path() else {
        return PersistedState::default();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return PersistedState::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_persisted_state(state: &PersistedState) -> Result<(), std::io::Error> {
    let Some(path) = config_path() else {
        return Ok(());
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
    std::fs::write(path, json)
}
