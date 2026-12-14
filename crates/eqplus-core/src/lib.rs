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
    /// Компрессор голоса (0..=100%)
    #[serde(default)]
    pub compressor: f32,
    /// Де-эссер / смягчение шипящих «с/ш/ц» (0..=100%)
    #[serde(default)]
    pub deesser: f32,
    /// Низ / теплота голоса (130 Гц, -12..=+12 дБ)
    #[serde(default)]
    pub warmth_db: f32,
    /// Середина / чёткость речи (2.5 кГц, -12..=+12 дБ)
    #[serde(default)]
    pub presence_db: f32,
    /// Верх / воздух (8 кГц, -12..=+12 дБ)
    #[serde(default)]
    pub air_db: f32,
    /// Фильтр среза гула (0 = выкл, 80 Гц, 120 Гц)
    #[serde(default)]
    pub hpf_hz: u16,
    /// Голосовой эффект: "none" | "radio" | "megaphone"
    #[serde(default = "default_voice_fx")]
    pub voice_fx: String,
    /// Режим каналов входа: "auto" | "mono" | "stereo"
    #[serde(default = "default_channel_mode")]
    pub channel_mode: String,
    /// Питч голоса в полутонах (-12.0..=+12.0)
    #[serde(default)]
    pub pitch_semitones: f32,
    /// Делей / эхо (0..=100%)
    #[serde(default)]
    pub delay_mix: f32,
    /// Реверберация / объём помещения (0..=100%)
    #[serde(default)]
    pub reverb_mix: f32,
}

fn default_voice_fx() -> String {
    "none".to_string()
}

fn default_channel_mode() -> String {
    "auto".to_string()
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
            compressor: 0.0,
            deesser: 0.0,
            warmth_db: 0.0,
            presence_db: 0.0,
            air_db: 0.0,
            hpf_hz: 0,
            voice_fx: default_voice_fx(),
            channel_mode: default_channel_mode(),
            pitch_semitones: 0.0,
            delay_mix: 0.0,
            reverb_mix: 0.0,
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
    #[serde(default)]
    pub mic_pro: bool,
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
            mic_pro: false,
        }
    }
}

/// Глобальный рубильник подписки `MicPro` (при `false` весь функционал открыт бесплатно).
pub const MIC_PRO_PAYWALL_ENABLED: bool = false;

/// Возвращает настройки микрофона с учётом подписки `MicPro`:
/// базовый студийный каскад (AI-шумодав, гейт, HPF, компрессор, де-эссер, тон, Рация/Мегафон) бесплатен;
/// Питч, Делей и Реверб открываются с `MicPro`.
pub fn effective_mic_settings(mic: &MicSettings, mic_pro: bool) -> MicSettings {
    if !MIC_PRO_PAYWALL_ENABLED || mic_pro {
        return mic.clone();
    }
    let mut out = mic.clone();
    out.pitch_semitones = 0.0;
    out.delay_mix = 0.0;
    out.reverb_mix = 0.0;
    out
}

/// Корневая папка пользовательских данных (`%APPDATA%\EQPlus`).
pub fn app_data_root() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("EQPlus"))
}

/// Папка настроек приложения (`%APPDATA%\EQPlus\settings`).
pub fn settings_dir() -> Option<PathBuf> {
    app_data_root().map(|d| d.join("settings"))
}

/// Папка пользовательских пресетов (`%APPDATA%\EQPlus\presets`).
pub fn presets_dir() -> Option<PathBuf> {
    app_data_root().map(|d| d.join("presets"))
}

/// Папка журналов работы и отладки (`%APPDATA%\EQPlus\logs`).
pub fn logs_dir() -> Option<PathBuf> {
    app_data_root().map(|d| d.join("logs"))
}

/// Папка резервных копий настроек (`%APPDATA%\EQPlus\backups`).
pub fn backups_dir() -> Option<PathBuf> {
    app_data_root().map(|d| d.join("backups"))
}

/// Папка сохранённых звуков саундборда (`%APPDATA%\EQPlus\soundboard`).
pub fn soundboard_dir() -> Option<PathBuf> {
    app_data_root().map(|d| d.join("soundboard"))
}

/// Путь к конфигурации пэдов саундборда (`%APPDATA%\EQPlus\settings\soundboard.json`).
pub fn soundboard_config_path() -> Option<PathBuf> {
    settings_dir().map(|d| d.join("soundboard.json"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundboardPad {
    pub id: String,
    pub name: String,
    /// Путь к аудиофайлу или встроенный ID вида "builtin:beep"
    pub file_path: String,
    /// Громкость конкретного звука (0..=150%)
    pub volume: f32,
    /// Глобальная горячая клавиша (например "Ctrl+Shift+1" или "")
    #[serde(default)]
    pub hotkey: String,
    /// Длительность клипа в миллисекундах
    #[serde(default)]
    pub duration_ms: u32,
    #[serde(default)]
    pub builtin: bool,
}

pub const FREE_MAX_SOUNDBOARD_PADS: usize = 5;
pub const PRO_MAX_SOUNDBOARD_PADS: usize = 20;
pub const FREE_MAX_CLIP_SECONDS: u32 = 10;
pub const PRO_MAX_CLIP_SECONDS: u32 = 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundboardState {
    pub master_volume: f32,
    pub play_locally: bool,
    pub stop_hotkey: String,
    #[serde(default)]
    pub pro_unlocked: bool,
    pub pads: Vec<SoundboardPad>,
}

impl SoundboardState {
    pub fn max_custom_pads(&self) -> usize {
        if !MIC_PRO_PAYWALL_ENABLED || self.pro_unlocked {
            PRO_MAX_SOUNDBOARD_PADS
        } else {
            FREE_MAX_SOUNDBOARD_PADS
        }
    }

    pub fn max_clip_seconds(&self) -> u32 {
        if !MIC_PRO_PAYWALL_ENABLED || self.pro_unlocked {
            PRO_MAX_CLIP_SECONDS
        } else {
            FREE_MAX_CLIP_SECONDS
        }
    }

    pub fn custom_pad_count(&self) -> usize {
        self.pads.iter().filter(|p| !p.builtin).count()
    }
}

impl Default for SoundboardState {
    fn default() -> Self {
        Self {
            master_volume: 100.0,
            play_locally: true,
            stop_hotkey: "Ctrl+Shift+0".to_string(),
            pro_unlocked: false,
            pads: vec![
                SoundboardPad {
                    id: "builtin-beep".to_string(),
                    name: "Цензура (Бип)".to_string(),
                    file_path: "builtin:beep".to_string(),
                    volume: 85.0,
                    hotkey: String::new(),
                    duration_ms: 650,
                    builtin: true,
                },
                SoundboardPad {
                    id: "builtin-ding".to_string(),
                    name: "Звонок (Динь)".to_string(),
                    file_path: "builtin:ding".to_string(),
                    volume: 95.0,
                    hotkey: String::new(),
                    duration_ms: 900,
                    builtin: true,
                },
                SoundboardPad {
                    id: "builtin-horn".to_string(),
                    name: "Горн (Airhorn)".to_string(),
                    file_path: "builtin:horn".to_string(),
                    volume: 80.0,
                    hotkey: String::new(),
                    duration_ms: 1100,
                    builtin: true,
                },
                SoundboardPad {
                    id: "builtin-boom".to_string(),
                    name: "Эпик (Буум)".to_string(),
                    file_path: "builtin:boom".to_string(),
                    volume: 95.0,
                    hotkey: String::new(),
                    duration_ms: 1300,
                    builtin: true,
                },
            ],
        }
    }
}

/// Корневая папка локальных данных (`%LOCALAPPDATA%\EQPlus`).
pub fn local_data_root() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("EQPlus"))
}

/// Папка временных рабочих файлов (`%LOCALAPPDATA%\EQPlus\temp`).
pub fn app_temp_dir() -> PathBuf {
    local_data_root()
        .map(|d| d.join("temp"))
        .unwrap_or_else(|| std::env::temp_dir().join("EQPlus"))
}

/// Путь к основному файлу состояния (`%APPDATA%\EQPlus\settings\state.json`).
pub fn config_path() -> Option<PathBuf> {
    settings_dir().map(|d| d.join("state.json"))
}

fn migrate_file_if_needed(legacy: &std::path::Path, target: &std::path::Path) {
    if !legacy.is_file() || target.exists() {
        return;
    }
    if let Some(parent) = target.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if std::fs::rename(legacy, target).is_err() && std::fs::copy(legacy, target).is_ok() {
        let _ = std::fs::remove_file(legacy);
    }
}

/// Создаёт стандартную структуру папок EQPlus (`settings`, `presets`, `logs`, `backups`, `temp`)
/// и автоматически переносит файлы из старой плоской структуры без потери данных.
pub fn ensure_app_directories() -> Result<(), std::io::Error> {
    if let Some(root) = app_data_root() {
        let settings = root.join("settings");
        let presets = root.join("presets");
        let logs = root.join("logs");
        let backups = root.join("backups");

        std::fs::create_dir_all(&settings)?;
        std::fs::create_dir_all(&presets)?;
        std::fs::create_dir_all(&logs)?;
        std::fs::create_dir_all(&backups)?;

        // Автоматическая миграция файлов из старого корневого расположения
        migrate_file_if_needed(&root.join("state.json"), &settings.join("state.json"));
        migrate_file_if_needed(&root.join("eqplus-debug.log"), &logs.join("eqplus-debug.log"));
        migrate_file_if_needed(
            &root.join("eqplus-debug.log.old"),
            &logs.join("eqplus-debug.log.old"),
        );
    }

    let _ = std::fs::create_dir_all(app_temp_dir());
    let _ = std::fs::create_dir_all(ipc::shared_data_dir().join("backups"));
    Ok(())
}

pub fn load_persisted_state() -> PersistedState {
    let _ = ensure_app_directories();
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

#[cfg(test)]
mod path_tests {
    use super::*;

    #[test]
    fn config_path_uses_settings_subdir() {
        if let Some(cfg) = config_path() {
            assert_eq!(cfg.file_name().and_then(|n| n.to_str()), Some("state.json"));
            assert_eq!(
                cfg.parent().and_then(|p| p.file_name()).and_then(|n| n.to_str()),
                Some("settings")
            );
        }
    }

    #[test]
    fn migrate_file_moves_legacy_into_subdir() {
        let base = std::env::temp_dir().join(format!("eqplus_mig_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let legacy = base.join("state.json");
        let target = base.join("settings").join("state.json");
        std::fs::write(&legacy, r#"{"presetId":"studio"}"#).unwrap();

        migrate_file_if_needed(&legacy, &target);

        assert!(!legacy.exists());
        assert!(target.is_file());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), r#"{"presetId":"studio"}"#);
        let _ = std::fs::remove_dir_all(&base);
    }
}
