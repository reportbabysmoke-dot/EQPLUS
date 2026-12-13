use eqplus_core::ipc::{write_soundboard_clip, write_soundboard_stop};
use eqplus_core::{soundboard_config_path, soundboard_dir, SoundboardPad, SoundboardState};
use std::collections::HashMap;
use std::f32::consts::PI;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

#[derive(Clone)]
struct DecodedClip {
    samples: Arc<Vec<f32>>,
    sample_rate: u32,
    channels: u32,
    duration_ms: u32,
}

static CLIP_CACHE: OnceLock<Mutex<HashMap<String, DecodedClip>>> = OnceLock::new();
static PLAY_GENERATION: AtomicU64 = AtomicU64::new(1);
static PAD_SEQ: AtomicU64 = AtomicU64::new(1);

fn clip_cache() -> &'static Mutex<HashMap<String, DecodedClip>> {
    CLIP_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn load_soundboard_state() -> SoundboardState {
    let Some(path) = soundboard_config_path() else {
        return SoundboardState::default();
    };
    let Ok(raw) = fs::read_to_string(&path) else {
        return SoundboardState::default();
    };
    serde_json::from_str::<SoundboardState>(&raw).unwrap_or_default()
}

pub fn save_soundboard_state(state: &SoundboardState) -> Result<(), String> {
    let Some(path) = soundboard_config_path() else {
        return Err("Не удалось определить папку настроек".to_string());
    };
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Ошибка создания папки: {e}"))?;
    }
    let json = serde_json::to_string_pretty(state).map_err(|e| format!("Ошибка сериализации: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Ошибка сохранения soundboard.json: {e}"))
}

fn synth_builtin_clip(kind: &str) -> DecodedClip {
    let sr = 48_000u32;
    let sr_f = sr as f32;
    let samples: Vec<f32> = match kind {
        "beep" => {
            // Классический 1 кГц цензурный бип с мягким fade-in/fade-out (650 мс)
            let n = (sr_f * 0.65) as usize;
            let mut out = Vec::with_capacity(n);
            for i in 0..n {
                let t = i as f32 / sr_f;
                let env = (i as f32 / 240.0).min(1.0) * (((n - i) as f32) / 360.0).min(1.0);
                out.push((2.0 * PI * 1000.0 * t).sin() * 0.45 * env);
            }
            out
        }
        "ding" => {
            // Чистый звонкий динь-колокольчик (900 мс)
            let n = (sr_f * 0.90) as usize;
            let mut out = Vec::with_capacity(n);
            for i in 0..n {
                let t = i as f32 / sr_f;
                let atk = (i as f32 / 120.0).min(1.0);
                let env = atk * (-t * 5.2).exp();
                let s = (2.0 * PI * 1046.5 * t).sin() * 0.50
                    + (2.0 * PI * 2093.0 * t).sin() * 0.28 * (-t * 7.5).exp()
                    + (2.0 * PI * 3136.0 * t).sin() * 0.14 * (-t * 11.0).exp();
                out.push(s * env * 0.75);
            }
            out
        }
        "horn" => {
            // Бодрый многоголосный Airhorn (1100 мс)
            let n = (sr_f * 1.10) as usize;
            let mut out = Vec::with_capacity(n);
            let freqs = [440.0_f32, 444.5, 554.37, 659.25];
            for i in 0..n {
                let t = i as f32 / sr_f;
                let pitch_env = if t < 0.06 { 0.88 + 0.12 * (t / 0.06) } else { 1.0 };
                let amp_env = (i as f32 / 300.0).min(1.0)
                    * if t > 0.82 { ((1.10 - t) / 0.28).clamp(0.0, 1.0) } else { 1.0 };
                let mut acc = 0.0_f32;
                for &f in &freqs {
                    let ph = (t * f * pitch_env) % 1.0;
                    // Пилообразный + синус для плотного духового тембра
                    let saw = ph * 2.0 - 1.0;
                    acc += saw * 0.16 + (2.0 * PI * f * pitch_env * t).sin() * 0.12;
                }
                out.push((acc * 1.4).tanh() * 0.55 * amp_env);
            }
            out
        }
        _ => {
            // Эпический кинематографичный саб-буум (1300 мс)
            let n = (sr_f * 1.30) as usize;
            let mut out = Vec::with_capacity(n);
            let mut phase = 0.0_f32;
            for i in 0..n {
                let t = i as f32 / sr_f;
                let freq = 145.0 * (-t * 4.5).exp() + 42.0;
                phase += 2.0 * PI * freq / sr_f;
                let env = (i as f32 / 180.0).min(1.0) * (-t * 2.6).exp();
                let punch = (phase.sin() * 1.6).tanh();
                out.push(punch * 0.70 * env);
            }
            out
        }
    };
    let duration_ms = ((samples.len() as u64 * 1000) / sr as u64) as u32;
    DecodedClip {
        samples: Arc::new(samples),
        sample_rate: sr,
        channels: 1,
        duration_ms,
    }
}

fn decode_audio_file(path: &Path) -> Result<DecodedClip, String> {
    let file = fs::File::open(path).map_err(|e| format!("Не удалось открыть аудиофайл: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("Неподдерживаемый формат аудио: {e}"))?;

    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| "В файле не найдена аудиодорожка".to_string())?;
    let track_id = track.id;
    let codec_params = track.codec_params.clone();
    let sample_rate = codec_params.sample_rate.unwrap_or(48_000).max(8000);
    let src_channels = codec_params.channels.map(|c| c.count()).unwrap_or(1).max(1);
    let out_channels: u32 = if src_channels >= 2 { 2 } else { 1 };

    let mut decoder = symphonia::default::get_codecs()
        .make(&codec_params, &DecoderOptions::default())
        .map_err(|e| format!("Не удалось создать декодер аудио: {e}"))?;

    let max_frames = (sample_rate as usize).saturating_mul(60); // ограничение 60 секунд
    let mut out_samples: Vec<f32> = Vec::with_capacity((sample_rate as usize) * (out_channels as usize) * 3);
    let mut sample_buf: Option<SampleBuffer<f32>> = None;

    loop {
        if out_samples.len() / (out_channels as usize) >= max_frames {
            break;
        }
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(ref e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(_) => break,
        };
        if packet.track_id() != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let ch = spec.channels.count().max(1);
                let frames = decoded.frames();
                if frames == 0 {
                    continue;
                }
                let sb = sample_buf.get_or_insert_with(|| SampleBuffer::<f32>::new(decoded.capacity() as u64, spec));
                if sb.capacity() < frames * ch {
                    *sb = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
                }
                sb.copy_interleaved_ref(decoded);
                let slice = sb.samples();
                for f in 0..frames {
                    if out_samples.len() / (out_channels as usize) >= max_frames {
                        break;
                    }
                    let base = f * ch;
                    if out_channels == 1 {
                        out_samples.push(slice.get(base).copied().unwrap_or(0.0).clamp(-1.0, 1.0));
                    } else {
                        let l = slice.get(base).copied().unwrap_or(0.0).clamp(-1.0, 1.0);
                        let r = slice.get(base + 1).copied().unwrap_or(l).clamp(-1.0, 1.0);
                        out_samples.push(l);
                        out_samples.push(r);
                    }
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) => break,
        }
    }

    let frames = out_samples.len() / (out_channels as usize);
    if frames == 0 {
        return Err("Аудиофайл пустой или не содержит PCM-данных".to_string());
    }
    let duration_ms = ((frames as u64 * 1000) / sample_rate as u64) as u32;
    Ok(DecodedClip {
        samples: Arc::new(out_samples),
        sample_rate,
        channels: out_channels,
        duration_ms,
    })
}

fn load_or_decode_clip(file_path: &str) -> Result<DecodedClip, String> {
    if let Ok(cache) = clip_cache().lock() {
        if let Some(hit) = cache.get(file_path) {
            return Ok(hit.clone());
        }
    }
    let clip = if let Some(kind) = file_path.strip_prefix("builtin:") {
        synth_builtin_clip(kind)
    } else {
        decode_audio_file(Path::new(file_path))?
    };
    if let Ok(mut cache) = clip_cache().lock() {
        if cache.len() > 32 {
            cache.clear();
        }
        cache.insert(file_path.to_string(), clip.clone());
    }
    Ok(clip)
}

pub fn add_soundboard_pad_from_file(src_path: &str) -> Result<SoundboardPad, String> {
    let src = PathBuf::from(src_path);
    if !src.is_file() {
        return Err("Выбранный файл не найден".to_string());
    }
    // Проверяем, что файл реально декодируется, и узнаём его длительность (до 60 сек)
    let clip = decode_audio_file(&src)?;

    let sb_dir = soundboard_dir().ok_or_else(|| "Не удалось определить папку саундборда".to_string())?;
    fs::create_dir_all(&sb_dir).map_err(|e| format!("Не удалось создать папку саундборда: {e}"))?;

    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Звук")
        .trim()
        .to_string();
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("wav")
        .to_ascii_lowercase();
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = PAD_SEQ.fetch_add(1, Ordering::Relaxed);
    let id = format!("pad-{ts}-{seq}");
    let dst = sb_dir.join(format!("{id}.{ext}"));
    fs::copy(&src, &dst).map_err(|e| format!("Не удалось скопировать аудиофайл: {e}"))?;

    let dst_str = dst.to_string_lossy().to_string();
    if let Ok(mut cache) = clip_cache().lock() {
        cache.insert(dst_str.clone(), clip.clone());
    }

    Ok(SoundboardPad {
        id,
        name: if stem.is_empty() { "Звук".to_string() } else { stem },
        file_path: dst_str,
        volume: 100.0,
        hotkey: String::new(),
        duration_ms: clip.duration_ms,
        builtin: false,
    })
}

pub fn remove_soundboard_pad_file(file_path: &str) {
    if file_path.starts_with("builtin:") {
        return;
    }
    if let Ok(mut cache) = clip_cache().lock() {
        cache.remove(file_path);
    }
    if let Some(sb_dir) = soundboard_dir() {
        let p = Path::new(file_path);
        if p.starts_with(&sb_dir) {
            let _ = fs::remove_file(p);
        }
    }
}

pub fn play_soundboard_pad(
    pad: &SoundboardPad,
    master_volume: f32,
    play_locally: bool,
    output_device_id: Option<String>,
    max_clip_seconds: u32,
) -> Result<u32, String> {
    let clip = load_or_decode_clip(&pad.file_path)?;
    let gain = ((pad.volume.clamp(0.0, 150.0) / 100.0) * (master_volume.clamp(0.0, 150.0) / 100.0)).clamp(0.0, 2.25);

    let max_frames = (clip.sample_rate.max(8000) as usize).saturating_mul(max_clip_seconds.clamp(1, 60) as usize);
    let ch = clip.channels.max(1) as usize;
    let total_frames = clip.samples.len() / ch;
    let usable_frames = total_frames.min(max_frames);
    let usable_samples = usable_frames * ch;
    let duration_ms = ((usable_frames as u64 * 1000) / clip.sample_rate.max(8000) as u64) as u32;

    // 1. Отправляем клип прямо в системный микрофон (eqplus_apo.dll)
    let _ = write_soundboard_clip(&clip.samples[..usable_samples], clip.sample_rate, clip.channels, gain);

    // 2. Опционально проигрываем локально в наушники пользователя
    let my_gen = PLAY_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if play_locally {
        #[cfg(windows)]
        {
            let samples = Arc::clone(&clip.samples);
            let src_sr = clip.sample_rate;
            let src_ch = clip.channels;
            std::thread::spawn(move || {
                play_pcm_locally_windows(
                    &samples[..usable_samples],
                    src_sr,
                    src_ch,
                    gain,
                    output_device_id.as_deref(),
                    my_gen,
                );
            });
        }
    }
    Ok(duration_ms)
}

pub fn stop_soundboard() {
    PLAY_GENERATION.fetch_add(1, Ordering::SeqCst);
    let _ = write_soundboard_stop();
}

#[cfg(windows)]
fn play_pcm_locally_windows(
    samples: &[f32],
    src_sr: u32,
    src_ch: u32,
    gain: f32,
    device_id: Option<&str>,
    my_gen: u64,
) {
    use windows::core::PCWSTR;
    use windows::Win32::Media::Audio::{
        eMultimedia, eRender, IAudioClient, IAudioRenderClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_SHAREMODE_SHARED, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED,
    };

    const WAVE_FORMAT_IEEE_FLOAT_TAG: u16 = 3;
    const WAVE_FORMAT_EXTENSIBLE_TAG: u16 = 0xFFFE;
    const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT: windows::core::GUID =
        windows::core::GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);

    unsafe {
        let com_ok = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let res: Result<(), String> = (|| {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("MMDeviceEnumerator: {e:?}"))?;
            let dev = if let Some(id) = device_id.filter(|s| !s.is_empty()) {
                let wide: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
                enumerator
                    .GetDevice(PCWSTR(wide.as_ptr()))
                    .or_else(|_| enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia))
                    .map_err(|e| format!("GetDevice: {e:?}"))?
            } else {
                enumerator
                    .GetDefaultAudioEndpoint(eRender, eMultimedia)
                    .map_err(|e| format!("GetDefaultAudioEndpoint: {e:?}"))?
            };

            let client: IAudioClient = dev.Activate(CLSCTX_ALL, None).map_err(|e| format!("Activate: {e:?}"))?;
            let fmt_ptr = client.GetMixFormat().map_err(|e| format!("GetMixFormat: {e:?}"))?;
            if fmt_ptr.is_null() {
                return Err("GetMixFormat returned null".to_string());
            }
            let dst_sr = (*fmt_ptr).nSamplesPerSec.max(8000);
            let dst_ch = (*fmt_ptr).nChannels as usize;
            let dst_bits = (*fmt_ptr).wBitsPerSample;
            let is_float = if (*fmt_ptr).wFormatTag == WAVE_FORMAT_IEEE_FLOAT_TAG {
                true
            } else if (*fmt_ptr).wFormatTag == WAVE_FORMAT_EXTENSIBLE_TAG {
                let ext = &*(fmt_ptr as *const WAVEFORMATEXTENSIBLE);
                let sub = std::ptr::addr_of!(ext.SubFormat).read_unaligned();
                sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT
            } else {
                false
            };

            let init = client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 500_000, 0, fmt_ptr as *const WAVEFORMATEX, None);
            CoTaskMemFree(Some(fmt_ptr as _));
            init.map_err(|e| format!("Initialize(sr={dst_sr}, ch={dst_ch}, bits={dst_bits}, float={is_float}): {e:?}"))?;

            let buf_frames = client.GetBufferSize().map_err(|e| format!("GetBufferSize: {e:?}"))? as usize;
            let render: IAudioRenderClient = client.GetService().map_err(|e| format!("GetService: {e:?}"))?;
            client.Start().map_err(|e| format!("Start: {e:?}"))?;

            let src_frames = samples.len() / (src_ch.max(1) as usize);
            let step = (src_sr.max(8000) as f64) / (dst_sr as f64);
            let mut pos = 0.0_f64;

            while (pos as usize) < src_frames {
                if PLAY_GENERATION.load(Ordering::SeqCst) != my_gen {
                    break;
                }
                let padding = client.GetCurrentPadding().unwrap_or(0) as usize;
                let avail = buf_frames.saturating_sub(padding);
                if avail == 0 {
                    std::thread::sleep(std::time::Duration::from_millis(8));
                    continue;
                }
                let remaining_dst = (((src_frames as f64 - pos) / step).ceil() as usize).max(1);
                let to_write = avail.min(remaining_dst);
                let Ok(ptr) = render.GetBuffer(to_write as u32) else {
                    break;
                };

                for f in 0..to_write {
                    let idx = pos as usize;
                    let (l, r) = if idx < src_frames {
                        let frac = (pos - idx as f64) as f32;
                        let next = (idx + 1).min(src_frames - 1);
                        if src_ch <= 1 {
                            let v = (samples[idx] + (samples[next] - samples[idx]) * frac) * gain;
                            (v.clamp(-0.98, 0.98), v.clamp(-0.98, 0.98))
                        } else {
                            let l0 = samples[idx * 2];
                            let r0 = samples[idx * 2 + 1];
                            let l1 = samples[next * 2];
                            let r1 = samples[next * 2 + 1];
                            (
                                ((l0 + (l1 - l0) * frac) * gain).clamp(-0.98, 0.98),
                                ((r0 + (r1 - r0) * frac) * gain).clamp(-0.98, 0.98),
                            )
                        }
                    } else {
                        (0.0, 0.0)
                    };
                    pos += step;

                    if is_float && dst_bits == 32 {
                        let out = std::slice::from_raw_parts_mut(ptr as *mut f32, to_write * dst_ch);
                        for ch in 0..dst_ch {
                            out[f * dst_ch + ch] = if ch == 0 { l } else if ch == 1 { r } else { 0.0 };
                        }
                    } else if dst_bits == 16 {
                        let out = std::slice::from_raw_parts_mut(ptr as *mut i16, to_write * dst_ch);
                        for ch in 0..dst_ch {
                            let v = if ch == 0 { l } else if ch == 1 { r } else { 0.0 };
                            out[f * dst_ch + ch] = (v * 32767.0) as i16;
                        }
                    }
                }
                let _ = render.ReleaseBuffer(to_write as u32, 0);
                std::thread::sleep(std::time::Duration::from_millis(8));
            }

            // Даём доиграть остатку в буфере, если не было остановки
            let mut wait_ms = 0;
            while PLAY_GENERATION.load(Ordering::SeqCst) == my_gen && wait_ms < 220 {
                if client.GetCurrentPadding().unwrap_or(0) == 0 {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(12));
                wait_ms += 12;
            }
            let _ = client.Stop();
            Ok(())
        })();
        if let Err(err) = res {
            eprintln!("[soundboard] local render failed: {err}");
        }
        if com_ok {
            CoUninitialize();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn soundboard_synth_and_state_work() {
        let clip = synth_builtin_clip("beep");
        assert!(clip.samples.len() > 10_000);
        assert_eq!(clip.sample_rate, 48_000);
        assert_eq!(clip.channels, 1);
    }
}
