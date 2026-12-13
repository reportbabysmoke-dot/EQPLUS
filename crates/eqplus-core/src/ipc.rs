use crate::{EqSettings, MicSettings};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

pub const LIVE_DSP_MAGIC: u32 = 0x4551_5031; // "EQP1"
pub const LIVE_MIC_MAGIC: u32 = 0x4551_4D31; // "EQM1"
pub const APO_STATUS_MAGIC: u32 = 0x4551_5331; // "EQS1"
pub const SOUNDBOARD_MAGIC: u32 = 0x4551_5342; // "EQSB"
pub const EQPLUS_APO_CLSID: &str = "{E9A15C10-4D2B-4E8A-9F71-52B8E0742026}";
pub const EQPLUS_MIC_APO_CLSID: &str = "{E9A15C11-4D2B-4E8A-9F71-52B8E0742026}";

static CONFIG_VERSION: AtomicU32 = AtomicU32::new(1);
static MIC_CONFIG_VERSION: AtomicU32 = AtomicU32::new(1);
static SOUNDBOARD_TRIGGER_ID: AtomicU32 = AtomicU32::new(1);

/// Фиксированная C-совместимая бинарная структура, записываемая `eqplus by rbs.exe`
/// и считываемая в реальном времени модулем `eqplus_apo.dll` внутри Windows `audiodg.exe`.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct LiveDspConfig {
    pub magic: u32,
    pub version: u32,
    pub enabled: u32,
    pub limiter_enabled: u32,
    pub bands: [f32; 10],
    pub bass: f32,
    pub clarity: f32,
    pub treble: f32,
    pub output_gain_db: f32,
    pub mono: u32,
    pub balance: f32,
}

impl LiveDspConfig {
    pub fn from_settings(settings: &EqSettings) -> Self {
        let s = settings.clamped();
        let version = CONFIG_VERSION.fetch_add(1, Ordering::SeqCst);
        Self {
            magic: LIVE_DSP_MAGIC,
            version,
            enabled: u32::from(s.enabled),
            limiter_enabled: u32::from(s.limiter_enabled) | (u32::from(s.ear_protection) << 1),
            bands: s.bands,
            bass: s.bass,
            clarity: s.clarity,
            treble: s.treble,
            output_gain_db: s.output_gain_db,
            mono: u32::from(s.mono),
            balance: s.balance,
        }
    }

    pub fn to_settings(&self) -> EqSettings {
        EqSettings {
            enabled: self.enabled != 0,
            bands: self.bands,
            bass: self.bass,
            clarity: self.clarity,
            treble: self.treble,
            output_gain_db: self.output_gain_db,
            limiter_enabled: (self.limiter_enabled & 1) != 0,
            ear_protection: (self.limiter_enabled & 2) != 0,
            mono: self.mono != 0,
            balance: self.balance,
        }
        .clamped()
    }

    pub fn to_bytes(&self) -> [u8; std::mem::size_of::<Self>()] {
        unsafe { std::mem::transmute_copy(self) }
    }

    pub fn from_bytes(bytes: &[u8]) -> Option<Self> {
        if bytes.len() < std::mem::size_of::<Self>() {
            return None;
        }
        let mut arr = [0u8; std::mem::size_of::<Self>()];
        arr.copy_from_slice(&bytes[..std::mem::size_of::<Self>()]);
        let cfg: Self = unsafe { std::mem::transmute(arr) };
        if cfg.magic == LIVE_DSP_MAGIC {
            Some(cfg)
        } else {
            None
        }
    }
}

/// Сигнал активности (heartbeat), периодически записываемый `eqplus_apo.dll` внутри `audiodg.exe`,
/// чтобы интерфейс мог подтвердить активную системную обработку звука.
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct ApoHeartbeat {
    pub magic: u32,
    pub sample_rate: u32,
    pub channels: u32,
    pub _pad: u32,
    pub frames_processed: u64,
    pub last_tick_ms: u64,
}

impl ApoHeartbeat {
    pub fn from_bytes(bytes: &[u8]) -> Option<Self> {
        if bytes.len() < std::mem::size_of::<Self>() {
            return None;
        }
        let mut arr = [0u8; std::mem::size_of::<Self>()];
        arr.copy_from_slice(&bytes[..std::mem::size_of::<Self>()]);
        let hb: Self = unsafe { std::mem::transmute(arr) };
        if hb.magic == APO_STATUS_MAGIC {
            Some(hb)
        } else {
            None
        }
    }
}

pub fn shared_data_dir() -> PathBuf {
    #[cfg(windows)]
    {
        std::env::var_os("ProgramData")
            .map(|p| PathBuf::from(p).join("EQPLUS"))
            .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData\EQPLUS"))
    }
    #[cfg(not(windows))]
    {
        dirs::config_dir()
            .unwrap_or_else(|| PathBuf::from("/tmp"))
            .join("EQPLUS")
    }
}

pub fn live_dsp_config_path() -> PathBuf {
    shared_data_dir().join("live_dsp.bin")
}

pub fn live_mic_dsp_config_path() -> PathBuf {
    shared_data_dir().join("live_mic_dsp.bin")
}

pub fn apo_heartbeat_path() -> PathBuf {
    shared_data_dir().join("apo_status.bin")
}

pub fn mic_apo_heartbeat_path() -> PathBuf {
    shared_data_dir().join("mic_apo_status.bin")
}

pub fn soundboard_clip_path() -> PathBuf {
    shared_data_dir().join("soundboard_clip.bin")
}

/// Заголовок бинарного IPC-файла саундборда (`C:\ProgramData\EQPLUS\soundboard_clip.bin`).
/// Размер ровно 32 байта — должен совпадать с `SoundboardClipHeader` в `eqplus_apo.cpp`.
/// Сразу после заголовка идут `frame_count * channels` сэмплов в формате `f32` (little-endian).
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct SoundboardClipHeader {
    pub magic: u32,
    pub trigger_id: u32,
    pub sample_rate: u32,
    pub channels: u32,
    pub frame_count: u32,
    pub gain: f32,
    pub stop_flag: u32,
    pub _pad: u32,
}

impl SoundboardClipHeader {
    pub fn to_bytes(&self) -> [u8; std::mem::size_of::<Self>()] {
        unsafe { std::mem::transmute_copy(self) }
    }
}

fn next_soundboard_trigger_id() -> u32 {
    let seq = SOUNDBOARD_TRIGGER_ID.fetch_add(1, Ordering::SeqCst);
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| (d.as_millis() & 0x00FF_FFFF) as u32)
        .unwrap_or(0);
    let id = (ms << 8) ^ seq;
    if id == 0 { 1 } else { id }
}

/// Записывает PCM-клип саундборда в `C:\ProgramData\EQPLUS\soundboard_clip.bin` для подмешивания в микрофон через `eqplus_apo.dll`.
pub fn write_soundboard_clip(samples: &[f32], sample_rate: u32, channels: u32, gain: f32) -> u32 {
    let dir = shared_data_dir();
    let _ = fs::create_dir_all(&dir);
    let path = soundboard_clip_path();
    let tmp_path = dir.join("soundboard_clip.tmp");
    let ch = channels.clamp(1, 2);
    let max_frames = (sample_rate.max(8000) as usize).saturating_mul(60); // до 60 сек
    let frames = (samples.len() / ch as usize).min(max_frames);
    let usable_samples = frames * ch as usize;

    let trigger_id = next_soundboard_trigger_id();
    let hdr = SoundboardClipHeader {
        magic: SOUNDBOARD_MAGIC,
        trigger_id,
        sample_rate: sample_rate.max(8000),
        channels: ch,
        frame_count: frames as u32,
        gain: gain.clamp(0.0, 2.5),
        stop_flag: 0,
        _pad: 0,
    };

    let mut raw = Vec::with_capacity(32 + usable_samples * 4);
    raw.extend_from_slice(&hdr.to_bytes());
    for &s in &samples[..usable_samples] {
        raw.extend_from_slice(&s.to_le_bytes());
    }
    if fs::write(&tmp_path, &raw).is_ok() && fs::rename(&tmp_path, &path).is_ok() {
        return trigger_id;
    }
    let _ = fs::write(&path, &raw);
    trigger_id
}

/// Останавливает воспроизведение саундборда в `eqplus_apo.dll`.
pub fn write_soundboard_stop() -> u32 {
    let dir = shared_data_dir();
    let _ = fs::create_dir_all(&dir);
    let path = soundboard_clip_path();
    let trigger_id = next_soundboard_trigger_id();
    let hdr = SoundboardClipHeader {
        magic: SOUNDBOARD_MAGIC,
        trigger_id,
        sample_rate: 48_000,
        channels: 1,
        frame_count: 0,
        gain: 0.0,
        stop_flag: 1,
        _pad: 0,
    };
    let _ = fs::write(&path, hdr.to_bytes());
    trigger_id
}

/// C-совместимая структура живой конфигурации обработки микрофона для `eqplus_apo.dll` (`CLSID_EQPlusMicAPO`).
/// Размер ровно 80 байт — должен совпадать с `LiveMicDspConfig` в `eqplus_apo.cpp`.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct LiveMicDspConfig {
    pub magic: u32,
    pub version: u32,
    pub enabled: u32,
    pub noise_suppression: u32,
    pub echo_cancellation: u32,
    pub input_gain_db: f32,
    pub gate_threshold_db: f32,
    pub compressor: f32,
    pub deesser: f32,
    pub warmth_db: f32,
    pub presence_db: f32,
    pub air_db: f32,
    pub hpf_hz: f32,
    /// 0 = Чистый, 1 = Рация (Walkie-Talkie), 2 = Мегафон / Басс-буст
    pub voice_fx_mode: u32,
    /// 0 = Авто (Auto Dual-Mono), 1 = Принудительно Моно (L+R), 2 = Стерео (как есть)
    pub channel_mode: u32,
    pub pitch_semitones: f32,
    pub delay_mix: f32,
    pub reverb_mix: f32,
    pub _pad1: u32,
    pub _pad2: u32,
}

impl LiveMicDspConfig {
    pub fn from_settings(mic: &MicSettings, enabled: bool) -> Self {
        let version = MIC_CONFIG_VERSION.fetch_add(1, Ordering::SeqCst);
        let voice_fx_mode = match mic.voice_fx.as_str() {
            "radio" => 1,
            "megaphone" => 2,
            _ => 0,
        };
        let channel_mode = match mic.channel_mode.as_str() {
            "mono" => 1,
            "stereo" => 2,
            _ => 0,
        };
        Self {
            magic: LIVE_MIC_MAGIC,
            version,
            enabled: u32::from(enabled),
            noise_suppression: u32::from(mic.noise_suppression),
            echo_cancellation: u32::from(mic.echo_cancellation),
            input_gain_db: mic.input_gain_db.clamp(-24.0, 24.0),
            gate_threshold_db: mic.gate_threshold_db.clamp(-24.0, 24.0),
            compressor: mic.compressor.clamp(0.0, 100.0),
            deesser: mic.deesser.clamp(0.0, 100.0),
            warmth_db: mic.warmth_db.clamp(-12.0, 12.0),
            presence_db: mic.presence_db.clamp(-12.0, 12.0),
            air_db: mic.air_db.clamp(-12.0, 12.0),
            hpf_hz: f32::from(mic.hpf_hz.min(250)),
            voice_fx_mode,
            channel_mode,
            pitch_semitones: mic.pitch_semitones.clamp(-12.0, 12.0),
            delay_mix: mic.delay_mix.clamp(0.0, 100.0),
            reverb_mix: mic.reverb_mix.clamp(0.0, 100.0),
            _pad1: 0,
            _pad2: 0,
        }
    }

    pub fn to_bytes(&self) -> [u8; std::mem::size_of::<Self>()] {
        unsafe { std::mem::transmute_copy(self) }
    }
}

/// Записывает бинарную конфигурацию DSP микрофона в `C:\ProgramData\EQPLUS\live_mic_dsp.bin`.
pub fn write_live_mic_dsp_config(mic: &MicSettings, enabled: bool) -> bool {
    let dir = shared_data_dir();
    let _ = fs::create_dir_all(&dir);
    let path = live_mic_dsp_config_path();
    let cfg = LiveMicDspConfig::from_settings(mic, enabled);
    fs::write(&path, cfg.to_bytes()).is_ok()
}

/// Читает сигнал активности Capture APO микрофона и проверяет, обновлялся ли он недавно (< 4 с).
pub fn read_mic_apo_heartbeat() -> Option<(ApoHeartbeat, bool)> {
    let path = mic_apo_heartbeat_path();
    let meta = fs::metadata(&path).ok()?;
    let modified = meta.modified().ok()?;
    let fresh = modified
        .elapsed()
        .map(|d| d.as_secs() <= 4)
        .unwrap_or(false);
    let bytes = fs::read(&path).ok()?;
    let hb = ApoHeartbeat::from_bytes(&bytes)?;
    Some((hb, fresh))
}

/// Записывает бинарную конфигурацию DSP в `C:\ProgramData\EQPLUS\live_dsp.bin`, чтобы `eqplus_apo.dll`
/// подхватывал изменения за миллисекунды (права администратора не требуются после создания папки).
pub fn write_live_dsp_config(settings: &EqSettings) -> bool {
    let dir = shared_data_dir();
    let _ = fs::create_dir_all(&dir);
    let path = live_dsp_config_path();
    let cfg = LiveDspConfig::from_settings(settings);
    let bytes = cfg.to_bytes();

    // Пишем напрямую (короткая атомарная запись на NTFS), чтобы читатели с FILE_SHARE_WRITE не падали.
    fs::write(&path, bytes).is_ok()
}

/// Читает сигнал активности от `eqplus_apo.dll` и проверяет, обновлялся ли он недавно (< 4 с).
pub fn read_apo_heartbeat() -> Option<(ApoHeartbeat, bool)> {
    let path = apo_heartbeat_path();
    let meta = fs::metadata(&path).ok()?;
    let modified = meta.modified().ok()?;
    let fresh = modified
        .elapsed()
        .map(|d| d.as_secs() <= 4)
        .unwrap_or(false);
    let bytes = fs::read(&path).ok()?;
    let hb = ApoHeartbeat::from_bytes(&bytes)?;
    Some((hb, fresh))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binary_ipc_abi_matches_cpp_apo() {
        assert_eq!(std::mem::size_of::<LiveDspConfig>(), 80);
        assert_eq!(std::mem::size_of::<LiveMicDspConfig>(), 80);
        assert_eq!(std::mem::size_of::<ApoHeartbeat>(), 32);
        assert_eq!(std::mem::size_of::<SoundboardClipHeader>(), 32);
    }

    #[test]
    fn live_dsp_config_roundtrip() {
        let mut s = EqSettings::default();
        s.bass = 9.5;
        s.output_gain_db = 14.0;
        let cfg = LiveDspConfig::from_settings(&s);
        let bytes = cfg.to_bytes();
        let decoded = LiveDspConfig::from_bytes(&bytes).expect("valid magic");
        assert_eq!(decoded.bass, 9.5);
        assert_eq!(decoded.output_gain_db, 14.0);
    }
}
