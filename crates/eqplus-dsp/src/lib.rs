pub mod mic;
pub use mic::MicVoiceDsp;

use eqplus_core::{EqSettings, BAND_FREQS, SPECTRUM_BANDS};
use rustfft::{num_complex::Complex, Fft, FftPlanner};
use std::f32::consts::{PI, SQRT_2};
use std::sync::Arc;

/// Нормализованные коэффициенты биквадратного фильтра RBJ (`a0` уже приведён к `1.0`).
#[derive(Debug, Clone, Copy)]
pub struct BiquadCoeffs {
    pub b0: f32,
    pub b1: f32,
    pub b2: f32,
    pub a1: f32,
    pub a2: f32,
}

impl BiquadCoeffs {
    pub const IDENTITY: Self = Self {
        b0: 1.0,
        b1: 0.0,
        b2: 0.0,
        a1: 0.0,
        a2: 0.0,
    };

    pub fn peaking(sample_rate: f32, freq: f32, gain_db: f32, q: f32) -> Self {
        if gain_db.abs() < 0.01 || freq <= 1.0 || freq >= sample_rate * 0.49 {
            return Self::IDENTITY;
        }
        let a = 10.0_f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * freq / sample_rate;
        let alpha = w0.sin() / (2.0 * q);
        let cos_w0 = w0.cos();

        let b0 = 1.0 + alpha * a;
        let b1 = -2.0 * cos_w0;
        let b2 = 1.0 - alpha * a;
        let a0 = 1.0 + alpha / a;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha / a;

        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
        }
    }

    pub fn low_shelf(sample_rate: f32, freq: f32, gain_db: f32) -> Self {
        if gain_db.abs() < 0.01 || freq <= 1.0 || freq >= sample_rate * 0.49 {
            return Self::IDENTITY;
        }
        let a = 10.0_f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * freq / sample_rate;
        let cos_w0 = w0.cos();
        let alpha = (w0.sin() / 2.0) * SQRT_2;
        let k = 2.0 * a.sqrt() * alpha;

        let b0 = a * ((a + 1.0) - (a - 1.0) * cos_w0 + k);
        let b1 = 2.0 * a * ((a - 1.0) - (a + 1.0) * cos_w0);
        let b2 = a * ((a + 1.0) - (a - 1.0) * cos_w0 - k);
        let a0 = (a + 1.0) + (a - 1.0) * cos_w0 + k;
        let a1 = -2.0 * ((a - 1.0) + (a + 1.0) * cos_w0);
        let a2 = (a + 1.0) + (a - 1.0) * cos_w0 - k;

        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
        }
    }

    pub fn high_shelf(sample_rate: f32, freq: f32, gain_db: f32) -> Self {
        if gain_db.abs() < 0.01 || freq <= 1.0 || freq >= sample_rate * 0.49 {
            return Self::IDENTITY;
        }
        let a = 10.0_f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * freq / sample_rate;
        let cos_w0 = w0.cos();
        let alpha = (w0.sin() / 2.0) * SQRT_2;
        let k = 2.0 * a.sqrt() * alpha;

        let b0 = a * ((a + 1.0) + (a - 1.0) * cos_w0 + k);
        let b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0);
        let b2 = a * ((a + 1.0) + (a - 1.0) * cos_w0 - k);
        let a0 = (a + 1.0) - (a - 1.0) * cos_w0 + k;
        let a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cos_w0);
        let a2 = (a + 1.0) - (a - 1.0) * cos_w0 - k;

        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
        }
    }

    /// Амплитудно-частотная характеристика (дБ) на частоте `freq` Гц.
    pub fn magnitude_db(&self, sample_rate: f32, freq: f32) -> f32 {
        let w = 2.0 * PI * freq / sample_rate;
        let cos1 = w.cos();
        let cos2 = (2.0 * w).cos();
        let sin1 = w.sin();
        let sin2 = (2.0 * w).sin();

        let nr = self.b0 + self.b1 * cos1 + self.b2 * cos2;
        let ni = -(self.b1 * sin1 + self.b2 * sin2);
        let dr = 1.0 + self.a1 * cos1 + self.a2 * cos2;
        let di = -(self.a1 * sin1 + self.a2 * sin2);

        10.0 * ((nr * nr + ni * ni) / (dr * dr + di * di).max(1e-20)).log10()
    }
}

/// Стерео биквадратный фильтр Direct Form II Transposed (численно устойчив на низких частотах).
#[derive(Debug, Clone, Copy)]
struct StereoBiquad {
    coeffs: BiquadCoeffs,
    z1_l: f32,
    z2_l: f32,
    z1_r: f32,
    z2_r: f32,
}

impl StereoBiquad {
    fn new(coeffs: BiquadCoeffs) -> Self {
        Self {
            coeffs,
            z1_l: 0.0,
            z2_l: 0.0,
            z1_r: 0.0,
            z2_r: 0.0,
        }
    }

    #[inline]
    fn process_stereo(&mut self, left: f32, right: f32) -> (f32, f32) {
        let c = self.coeffs;
        let out_l = c.b0 * left + self.z1_l;
        self.z1_l = c.b1 * left - c.a1 * out_l + self.z2_l;
        self.z2_l = c.b2 * left - c.a2 * out_l;

        let out_r = c.b0 * right + self.z1_r;
        self.z1_r = c.b1 * right - c.a1 * out_r + self.z2_r;
        self.z2_r = c.b2 * right - c.a2 * out_r;

        // Обнуляем денормализованные числа, чтобы не грузить ЦП на тишине.
        if self.z1_l.abs() < 1e-25 {
            self.z1_l = 0.0;
        }
        if self.z2_l.abs() < 1e-25 {
            self.z2_l = 0.0;
        }
        if self.z1_r.abs() < 1e-25 {
            self.z1_r = 0.0;
        }
        if self.z2_r.abs() < 1e-25 {
            self.z2_r = 0.0;
        }

        (out_l, out_r)
    }
}

/// Мягкий защитный лимитер, удерживающий разогнанный сигнал (>100% громкости) ниже 0 dBFS.
#[inline]
pub fn soft_limit(sample: f32) -> f32 {
    const KNEE: f32 = 0.78;
    const CEILING: f32 = 0.985;
    let abs = sample.abs();
    if abs <= KNEE {
        sample
    } else {
        let excess = abs - KNEE;
        let headroom = CEILING - KNEE;
        let shaped = KNEE + headroom * (excess / headroom).tanh();
        shaped.copysign(sample)
    }
}

/// Переводит линейную амплитуду в dBFS с нижним порогом `floor_db`.
#[inline]
pub fn linear_to_dbfs(linear: f32, floor_db: f32) -> f32 {
    if linear <= 1e-6 {
        floor_db
    } else {
        (20.0 * linear.log10()).clamp(floor_db, 0.0)
    }
}

#[inline]
fn ear_protection_gain(peak: f32, env: &mut f32, gain: &mut f32, sample_rate: f32) -> f32 {
    let sr = sample_rate.max(8000.0);
    let atk = 1.0 - (-1.0 / (0.004 * sr)).exp();
    let rel = 1.0 - (-1.0 / (0.240 * sr)).exp();
    let coeff = if peak > *env { atk } else { rel };
    *env += coeff * (peak - *env);

    const THRESH: f32 = 0.22; // ~ -13.1 dBFS
    const INV_RATIO: f32 = 0.125; // 8:1 compression
    let target_gain = if *env > THRESH {
        let compressed = THRESH + (*env - THRESH) * INV_RATIO;
        (compressed / (*env).max(1e-6)).clamp(0.08, 1.0)
    } else {
        1.0
    };
    let g_coeff = if target_gain < *gain { atk } else { rel };
    *gain += g_coeff * (target_gain - *gain);
    *gain
}

/// Полноценный стерео DSP-процессор EQPLUS в реальном времени без аллокаций.
/// Использует 10-полосный каскад EQ (быстрые регуляторы связаны с полосами в UI).
pub struct EqDspProcessor {
    sample_rate: f32,
    enabled: bool,
    limiter_enabled: bool,
    ear_protection: bool,
    mono: bool,
    balance: f32,
    smooth_balance: f32,
    output_gain_linear: f32,
    smooth_gain: f32,
    smooth_coeff: f32,
    comp_env: f32,
    comp_gain: f32,
    stages: [StereoBiquad; 10],
}

impl EqDspProcessor {
    pub fn new(sample_rate: f32, settings: &EqSettings) -> Self {
        let sr = sample_rate.max(8000.0);
        let init_gain = if settings.enabled {
            10.0_f32.powf(settings.clamped().output_gain_db / 20.0)
        } else {
            1.0
        };
        let mut proc = Self {
            sample_rate: sr,
            enabled: settings.enabled,
            limiter_enabled: settings.limiter_enabled,
            ear_protection: settings.ear_protection,
            mono: settings.mono,
            balance: settings.balance,
            smooth_balance: settings.balance,
            output_gain_linear: 10.0_f32.powf(settings.clamped().output_gain_db / 20.0),
            smooth_gain: init_gain,
            smooth_coeff: 1.0 - (-1.0 / (sr * 0.006)).exp(),
            comp_env: 0.0,
            comp_gain: 1.0,
            stages: [StereoBiquad::new(BiquadCoeffs::IDENTITY); 10],
        };
        proc.update_settings(settings);
        proc
    }

    pub fn set_sample_rate(&mut self, sample_rate: f32, settings: &EqSettings) {
        let sr = sample_rate.max(8000.0);
        self.sample_rate = sr;
        self.smooth_coeff = 1.0 - (-1.0 / (sr * 0.006)).exp();
        self.update_settings(settings);
    }

    /// Обновляет коэффициенты фильтров на лету без сброса линий задержки (без щелчков).
    pub fn update_settings(&mut self, settings: &EqSettings) {
        let s = settings.clamped();
        self.enabled = s.enabled;
        self.limiter_enabled = s.limiter_enabled;
        self.ear_protection = s.ear_protection;
        self.mono = s.mono;
        self.balance = s.balance;
        self.output_gain_linear = 10.0_f32.powf(s.output_gain_db / 20.0);

        for (i, &freq) in BAND_FREQS.iter().enumerate() {
            self.stages[i].coeffs = BiquadCoeffs::peaking(self.sample_rate, freq, s.bands[i], 1.41);
        }
    }

    pub fn response_db(&self, freq: f32) -> f32 {
        if !self.enabled {
            return 0.0;
        }
        self.stages
            .iter()
            .map(|st| st.coeffs.magnitude_db(self.sample_rate, freq))
            .sum()
    }

    #[inline]
    pub fn process_frame(&mut self, mut left: f32, mut right: f32) -> (f32, f32, bool) {
        let target_gain = if self.enabled { self.output_gain_linear } else { 1.0 };
        self.smooth_gain += (target_gain - self.smooth_gain) * self.smooth_coeff;
        self.smooth_balance += (self.balance - self.smooth_balance) * self.smooth_coeff;

        if self.enabled {
            for stage in &mut self.stages {
                (left, right) = stage.process_stereo(left, right);
            }
        }
        left *= self.smooth_gain;
        right *= self.smooth_gain;

        // Моно и стерео-баланс Л/П работают всегда, даже если полосы EQ временно в обходе
        if self.mono {
            let mid = 0.5 * (left + right);
            left = mid;
            right = mid;
        }
        let bal = self.smooth_balance / 100.0;
        if bal < 0.0 {
            right *= 1.0 + bal;
        } else if bal > 0.0 {
            left *= 1.0 - bal;
        }

        if self.ear_protection {
            let g = ear_protection_gain(
                left.abs().max(right.abs()),
                &mut self.comp_env,
                &mut self.comp_gain,
                self.sample_rate,
            );
            left *= g;
            right *= g;
        }

        let clipped = left.abs() > 0.985 || right.abs() > 0.985;

        if self.limiter_enabled {
            left = soft_limit(left);
            right = soft_limit(right);
        } else {
            left = left.clamp(-1.0, 1.0);
            right = right.clamp(-1.0, 1.0);
        }

        (left, right, clipped)
    }

    /// Обрабатывает чередующийся стереобуфер `f32` на месте.
    /// Возвращает `(пик_левый_лин, пик_правый_лин, клиппинг)`.
    pub fn process_interleaved_stereo(&mut self, samples: &mut [f32]) -> (f32, f32, bool) {
        let mut peak_l = 0.0_f32;
        let mut peak_r = 0.0_f32;
        let mut any_clip = false;

        for frame in samples.chunks_exact_mut(2) {
            let (l, r, clipped) = self.process_frame(frame[0], frame[1]);
            frame[0] = l;
            frame[1] = r;
            peak_l = peak_l.max(l.abs());
            peak_r = peak_r.max(r.abs());
            any_clip |= clipped;
        }

        (peak_l, peak_r, any_clip)
    }
}

/// Многоканальный (1..=8 каналов) DSP-процессор EQPLUS без аллокаций для Windows APO (`eqplus_apo.dll`).
pub struct MultiChannelEqDsp {
    sample_rate: f32,
    channels: usize,
    enabled: bool,
    limiter_enabled: bool,
    ear_protection: bool,
    mono: bool,
    balance: f32,
    smooth_balance: f32,
    output_gain_linear: f32,
    smooth_gain: f32,
    smooth_coeff: f32,
    comp_env: f32,
    comp_gain: f32,
    coeffs: [BiquadCoeffs; 10],
    // Состояния DF2T по каналам и каскадам: [канал][каскад]
    z1: [[f32; 10]; 8],
    z2: [[f32; 10]; 8],
}

impl MultiChannelEqDsp {
    pub fn new(sample_rate: f32, channels: usize, settings: &EqSettings) -> Self {
        let sr = sample_rate.max(8000.0);
        let init_gain = if settings.enabled {
            10.0_f32.powf(settings.clamped().output_gain_db / 20.0)
        } else {
            1.0
        };
        let mut proc = Self {
            sample_rate: sr,
            channels: channels.clamp(1, 8),
            enabled: settings.enabled,
            limiter_enabled: settings.limiter_enabled,
            ear_protection: settings.ear_protection,
            mono: settings.mono,
            balance: settings.balance,
            smooth_balance: settings.balance,
            output_gain_linear: 10.0_f32.powf(settings.clamped().output_gain_db / 20.0),
            smooth_gain: init_gain,
            smooth_coeff: 1.0 - (-1.0 / (sr * 0.006)).exp(),
            comp_env: 0.0,
            comp_gain: 1.0,
            coeffs: [BiquadCoeffs::IDENTITY; 10],
            z1: [[0.0; 10]; 8],
            z2: [[0.0; 10]; 8],
        };
        proc.update_settings(settings);
        proc
    }

    pub fn update_settings(&mut self, settings: &EqSettings) {
        let s = settings.clamped();
        self.enabled = s.enabled;
        self.limiter_enabled = s.limiter_enabled;
        self.ear_protection = s.ear_protection;
        self.mono = s.mono;
        self.balance = s.balance;
        self.output_gain_linear = if s.output_gain_db.is_finite() {
            10.0_f32.powf(s.output_gain_db / 20.0)
        } else {
            1.0
        };

        for (i, &freq) in BAND_FREQS.iter().enumerate() {
            self.coeffs[i] = BiquadCoeffs::peaking(self.sample_rate, freq, s.bands[i], 1.41);
        }
    }

    /// Обрабатывает чередующийся `f32`-буфер на месте (`frames * stride` сэмплов).
    pub fn process_interleaved(&mut self, samples: &mut [f32], frames: usize, stride: usize) {
        let bypass_settled = !self.enabled
            && !self.ear_protection
            && !self.mono
            && self.balance.abs() < 0.5
            && (self.smooth_gain - 1.0).abs() < 1e-4
            && self.smooth_balance.abs() < 0.5;
        if bypass_settled || stride == 0 || frames == 0 {
            return;
        }
        let ch_count = stride.min(self.channels).min(8);
        let target_gain = if self.enabled { self.output_gain_linear } else { 1.0 };
        let limiter = self.limiter_enabled;
        let ear_prot = self.ear_protection;
        let mono = self.mono;
        let target_bal = self.balance;
        let coeff = self.smooth_coeff;

        for f in 0..frames {
            self.smooth_gain += (target_gain - self.smooth_gain) * coeff;
            self.smooth_balance += (target_bal - self.smooth_balance) * coeff;
            let gain = self.smooth_gain;
            let bal = self.smooth_balance / 100.0;

            let base = f * stride;
            if base + ch_count > samples.len() {
                break;
            }
            if self.enabled {
                for ch in 0..ch_count {
                    let mut x = samples[base + ch];
                    if !x.is_finite() {
                        x = 0.0;
                    }
                    for st in 0..10 {
                        let c = self.coeffs[st];
                        let y = c.b0 * x + self.z1[ch][st];
                        let mut next_z1 = c.b1 * x - c.a1 * y + self.z2[ch][st];
                        let mut next_z2 = c.b2 * x - c.a2 * y;
                        if !y.is_finite() || !next_z1.is_finite() || !next_z2.is_finite() {
                            self.z1[ch][st] = 0.0;
                            self.z2[ch][st] = 0.0;
                            continue;
                        }
                        if next_z1.abs() < 1e-25 {
                            next_z1 = 0.0;
                        }
                        if next_z2.abs() < 1e-25 {
                            next_z2 = 0.0;
                        }
                        self.z1[ch][st] = next_z1;
                        self.z2[ch][st] = next_z2;
                        x = y;
                    }
                    samples[base + ch] = x;
                }
            }

            if mono && ch_count >= 2 {
                let mid = 0.5 * (samples[base] + samples[base + 1]);
                samples[base] = mid;
                samples[base + 1] = mid;
            }
            if ch_count >= 2 {
                if bal < 0.0 {
                    samples[base + 1] *= 1.0 + bal;
                } else if bal > 0.0 {
                    samples[base] *= 1.0 - bal;
                }
            }

            let mut frame_peak = 0.0_f32;
            for ch in 0..ch_count {
                let x = samples[base + ch] * gain;
                samples[base + ch] = x;
                frame_peak = frame_peak.max(x.abs());
            }

            let comp_g = if ear_prot {
                ear_protection_gain(
                    frame_peak,
                    &mut self.comp_env,
                    &mut self.comp_gain,
                    self.sample_rate,
                )
            } else {
                1.0
            };

            for ch in 0..ch_count {
                let x = samples[base + ch] * comp_g;
                samples[base + ch] = if !x.is_finite() {
                    0.0
                } else if limiter {
                    soft_limit(x)
                } else {
                    x.clamp(-1.0, 1.0)
                };
            }
        }
    }
}

/// Логарифмический 48-полосный БПФ-анализатор спектра в реальном времени (от 30 Гц до 18 кГц).
pub struct SpectrumAnalyzerDsp {
    fft_size: usize,
    fft: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    ring: Vec<f32>,
    ring_pos: usize,
    scratch: Vec<Complex<f32>>,
    band_edges: Vec<(usize, usize)>,
}

impl SpectrumAnalyzerDsp {
    pub fn new(sample_rate: f32) -> Self {
        let fft_size = 2048;
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(fft_size);

        let window = (0..fft_size)
            .map(|i| 0.5 * (1.0 - (2.0 * PI * i as f32 / (fft_size - 1) as f32).cos()))
            .collect();

        let bin_hz = sample_rate / fft_size as f32;
        let max_bin = fft_size / 2 - 1;
        let mut band_edges = Vec::with_capacity(SPECTRUM_BANDS);
        for i in 0..SPECTRUM_BANDS {
            let f0 = 30.0 * (18000.0_f32 / 30.0).powf(i as f32 / SPECTRUM_BANDS as f32);
            let f1 = 30.0 * (18000.0_f32 / 30.0).powf((i + 1) as f32 / SPECTRUM_BANDS as f32);
            let b0 = ((f0 / bin_hz).floor() as usize).clamp(1, max_bin);
            let b1 = ((f1 / bin_hz).ceil() as usize).clamp(b0 + 1, max_bin + 1);
            band_edges.push((b0, b1));
        }

        Self {
            fft_size,
            fft,
            window,
            ring: vec![0.0; fft_size],
            ring_pos: 0,
            scratch: vec![Complex::new(0.0, 0.0); fft_size],
            band_edges,
        }
    }

    pub fn push_mono(&mut self, sample: f32) {
        self.ring[self.ring_pos] = sample;
        self.ring_pos = (self.ring_pos + 1) % self.fft_size;
    }

    pub fn push_interleaved_stereo(&mut self, samples: &[f32]) {
        for frame in samples.chunks_exact(2) {
            self.push_mono(0.5 * (frame[0] + frame[1]));
        }
    }

    /// Вычисляет 48 логарифмических полос спектра в dBFS (`-72.0..=0.0`).
    pub fn compute_bands_db(&mut self) -> Vec<f32> {
        for i in 0..self.fft_size {
            let idx = (self.ring_pos + i) % self.fft_size;
            self.scratch[i] = Complex::new(self.ring[idx] * self.window[i], 0.0);
        }
        self.fft.process(&mut self.scratch);

        // Компенсируем когерентное усиление окна Ханна (0.5) и длину БПФ.
        let norm = 2.0 / (self.fft_size as f32 * 0.5);
        let mut out = Vec::with_capacity(SPECTRUM_BANDS);

        for &(b0, b1) in &self.band_edges {
            let mut sum_sq = 0.0_f32;
            let count = (b1 - b0).max(1) as f32;
            for bin in b0..b1 {
                let mag = self.scratch[bin].norm() * norm;
                sum_sq += mag * mag;
            }
            let rms = (sum_sq / count).sqrt();
            out.push(linear_to_dbfs(rms, -72.0));
        }

        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bypass_passes_audio_unchanged() {
        let mut settings = EqSettings::default();
        settings.enabled = false;
        settings.limiter_enabled = false;
        settings.output_gain_db = 12.0;

        let mut dsp = EqDspProcessor::new(48000.0, &settings);
        let mut buf = [0.25_f32, -0.5, 0.1, -0.2];
        let orig = buf;
        dsp.process_interleaved_stereo(&mut buf);
        assert_eq!(buf, orig);
    }

    #[test]
    fn bass_boost_amplifies_low_frequencies_more_than_highs() {
        let mut settings = EqSettings {
            enabled: true,
            bands: [0.0; 10],
            bass: 9.0,
            clarity: 0.0,
            treble: 0.0,
            output_gain_db: 0.0,
            limiter_enabled: true,
            ear_protection: false,
            mono: false,
            balance: 0.0,
        };
        settings.bands[0] = 9.0; // 31 Hz
        settings.bands[1] = 9.0; // 62 Hz
        let dsp = EqDspProcessor::new(48000.0, &settings);
        let low_db = dsp.response_db(62.0);
        let high_db = dsp.response_db(8000.0);
        assert!(low_db > 8.0, "expected strong bass boost, got {low_db} dB");
        assert!(high_db.abs() < 0.5, "expected flat highs, got {high_db} dB");
    }

    #[test]
    fn preamp_over_100_percent_is_protected_by_soft_limiter() {
        let settings = EqSettings {
            enabled: true,
            bands: [0.0; 10],
            bass: 0.0,
            clarity: 0.0,
            treble: 0.0,
            output_gain_db: 18.0, // ~8x linear boost
            limiter_enabled: true,
            ear_protection: false,
            mono: false,
            balance: 0.0,
        };
        let mut dsp = EqDspProcessor::new(48000.0, &settings);
        let mut buf = [0.5_f32, -0.5, 0.8, -0.8];
        let (peak_l, peak_r, clipped) = dsp.process_interleaved_stereo(&mut buf);
        assert!(clipped, "expected limiter engagement / clip flag on hot signal");
        assert!(peak_l <= 0.99 && peak_r <= 0.99, "soft limiter must keep output <= 0.99");
        assert!(peak_l > 0.90, "loudness should be strongly boosted");
    }

    #[test]
    fn fft_detects_1khz_sine_peak() {
        let sr = 48000.0_f32;
        let mut analyzer = SpectrumAnalyzerDsp::new(sr);
        for i in 0..4096 {
            let s = (2.0 * PI * 1000.0 * i as f32 / sr).sin() * 0.5;
            analyzer.push_mono(s);
        }
        let bands = analyzer.compute_bands_db();
        assert_eq!(bands.len(), SPECTRUM_BANDS);
        let (peak_idx, &peak_db) = bands
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap();
        // Частота 1 кГц приходится примерно на индексы 26..28 из 48 логарифмических полос (30 Гц..18 кГц)
        assert!(
            (24..=30).contains(&peak_idx),
            "expected 1 kHz peak around band 26, got band {peak_idx} ({peak_db} dB)"
        );
        assert!(peak_db > -20.0, "expected strong 1 kHz tone, got {peak_db} dB");
    }
}
