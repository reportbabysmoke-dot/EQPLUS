use eqplus_core::ipc::{LiveDspConfig, LiveMicDspConfig, LIVE_DSP_MAGIC, LIVE_MIC_MAGIC};
use eqplus_core::EqSettings;
use eqplus_dsp::MultiChannelEqDsp;
use std::f32::consts::PI;
use std::panic::{catch_unwind, AssertUnwindSafe};

pub struct EqPlusApoHandle {
    dsp: MultiChannelEqDsp,
}

#[no_mangle]
pub extern "C" fn eqplus_dsp_create(sample_rate: f32, channels: u32) -> *mut EqPlusApoHandle {
    let res = catch_unwind(|| {
        let mut defaults = EqSettings::default();
        defaults.bands = [0.0; 10];
        defaults.bass = 0.0;
        defaults.clarity = 0.0;
        defaults.treble = 0.0;
        defaults.output_gain_db = 0.0;
        defaults.enabled = true;
        defaults.limiter_enabled = true;
        defaults.ear_protection = false;
        let dsp = MultiChannelEqDsp::new(sample_rate.max(8000.0), channels.clamp(1, 8) as usize, &defaults);
        Box::into_raw(Box::new(EqPlusApoHandle { dsp }))
    });
    res.unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_dsp_destroy(handle: *mut EqPlusApoHandle) {
    if handle.is_null() {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        drop(Box::from_raw(handle));
    }));
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_dsp_update(
    handle: *mut EqPlusApoHandle,
    cfg_ptr: *const LiveDspConfig,
) {
    if handle.is_null() || cfg_ptr.is_null() {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let cfg = *cfg_ptr;
        if cfg.magic == LIVE_DSP_MAGIC {
            let settings = cfg.to_settings();
            (*handle).dsp.update_settings(&settings);
        }
    }));
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_dsp_process(
    handle: *mut EqPlusApoHandle,
    samples: *mut f32,
    frames: u32,
    channels: u32,
) {
    if handle.is_null() || samples.is_null() || frames == 0 || channels == 0 {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let total = (frames as usize).saturating_mul(channels as usize);
        let slice = std::slice::from_raw_parts_mut(samples, total);
        (*handle)
            .dsp
            .process_interleaved(slice, frames as usize, channels as usize);
    }));
}

// ============================================================================
// Системная обработка микрофона (Capture APO: HPF + Noise Gate/NS + Gain + Limiter)
// ============================================================================

#[derive(Clone, Copy, Default)]
struct HpfState {
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

pub struct EqPlusMicApoHandle {
    sample_rate: f32,
    enabled: bool,
    noise_suppression: bool,
    input_gain_lin: f32,
    gate_thresh_lin: f32,
    // Коэффициенты 2-го порядка High-Pass фильтра (85 Гц, Q=0.707) для среза гула кулеров/стола
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    hpf: Vec<HpfState>,
    env: f32,
    gate_gain: f32,
    attack_coeff: f32,
    release_coeff: f32,
    gate_open_coeff: f32,
    gate_close_coeff: f32,
}

impl EqPlusMicApoHandle {
    fn new(sample_rate: f32, channels: usize) -> Self {
        let sr = sample_rate.max(8000.0);
        // RBJ 2nd-order High-Pass @ 85 Hz, Q = 0.7071
        let w0 = 2.0 * PI * 85.0 / sr;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * 0.7071_f32);
        let a0 = 1.0 + alpha;
        let b0 = ((1.0 + cos_w0) * 0.5) / a0;
        let b1 = -(1.0 + cos_w0) / a0;
        let b2 = ((1.0 + cos_w0) * 0.5) / a0;
        let a1 = (-2.0 * cos_w0) / a0;
        let a2 = (1.0 - alpha) / a0;

        Self {
            sample_rate: sr,
            enabled: true,
            noise_suppression: true,
            input_gain_lin: 1.0,
            gate_thresh_lin: 10.0_f32.powf(-46.0 / 20.0),
            b0,
            b1,
            b2,
            a1,
            a2,
            hpf: vec![HpfState::default(); channels.clamp(1, 8)],
            env: 0.0,
            gate_gain: 1.0,
            attack_coeff: (-1.0 / (sr * 0.003)).exp(),
            release_coeff: (-1.0 / (sr * 0.080)).exp(),
            gate_open_coeff: (-1.0 / (sr * 0.004)).exp(),
            gate_close_coeff: (-1.0 / (sr * 0.140)).exp(),
        }
    }

    fn update(&mut self, cfg: &LiveMicDspConfig) {
        self.enabled = cfg.enabled != 0;
        self.noise_suppression = cfg.noise_suppression != 0;
        self.input_gain_lin = 10.0_f32.powf(cfg.input_gain_db.clamp(-24.0, 24.0) / 20.0);

        let gate_thresh_db = if cfg.gate_threshold_db <= -23.0 {
            -96.0
        } else {
            (-46.0 + cfg.gate_threshold_db * 1.15).clamp(-72.0, -14.0)
        };
        let ns_floor_db = if self.noise_suppression { -38.0 } else { -96.0 };
        let eff_db = gate_thresh_db.max(ns_floor_db);
        self.gate_thresh_lin = 10.0_f32.powf(eff_db / 20.0);
        let _ = self.sample_rate;
    }

    fn process_interleaved(&mut self, buf: &mut [f32], frames: usize, channels: usize) {
        if !self.enabled || channels == 0 || frames == 0 {
            return;
        }
        if self.hpf.len() < channels {
            self.hpf.resize(channels, HpfState::default());
        }

        let floor_gain = if self.noise_suppression { 0.04_f32 } else { 0.015_f32 };
        let gate_active = self.gate_thresh_lin > 0.00003;

        for f in 0..frames {
            let base = f * channels;
            let mut frame_peak = 0.0_f32;

            // 1. High-Pass 85 Hz (при шумоподавлении) + детектор огибающей
            for ch in 0..channels {
                let mut x = buf[base + ch];
                if !x.is_finite() {
                    x = 0.0;
                }
                if self.noise_suppression {
                    let st = &mut self.hpf[ch];
                    let y = self.b0 * x + self.b1 * st.x1 + self.b2 * st.x2
                        - self.a1 * st.y1
                        - self.a2 * st.y2;
                    st.x2 = st.x1;
                    st.x1 = x;
                    st.y2 = st.y1;
                    st.y1 = if y.is_finite() { y } else { 0.0 };
                    x = st.y1;
                    buf[base + ch] = x;
                }
                frame_peak = frame_peak.max(x.abs());
            }

            // 2. Плавный Noise Gate / Noise Suppression
            let coeff = if frame_peak > self.env {
                self.attack_coeff
            } else {
                self.release_coeff
            };
            self.env = coeff * self.env + (1.0 - coeff) * frame_peak;

            let target_gate = if !gate_active || self.env >= self.gate_thresh_lin {
                1.0
            } else if self.env >= self.gate_thresh_lin * 0.55 {
                let ratio = (self.env - self.gate_thresh_lin * 0.55) / (self.gate_thresh_lin * 0.45);
                floor_gain + (1.0 - floor_gain) * ratio.clamp(0.0, 1.0)
            } else {
                floor_gain
            };

            let g_coeff = if target_gate > self.gate_gain {
                self.gate_open_coeff
            } else {
                self.gate_close_coeff
            };
            self.gate_gain = g_coeff * self.gate_gain + (1.0 - g_coeff) * target_gate;

            // 3. Усиление входа + мягкий защитный лимитер (-0.8 dBFS ceiling)
            let total_gain = self.input_gain_lin * self.gate_gain;
            for ch in 0..channels {
                let mut s = buf[base + ch] * total_gain;
                let a = s.abs();
                if a > 0.85 {
                    // Мягкое насыщение в диапазон [-0.96, +0.96] без жёсткого хрипа
                    let excess = (a - 0.85) / 0.11;
                    let limited = 0.85 + 0.11 * excess.tanh();
                    s = s.signum() * limited;
                }
                buf[base + ch] = s.clamp(-0.98, 0.98);
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn eqplus_mic_dsp_create(sample_rate: f32, channels: u32) -> *mut EqPlusMicApoHandle {
    let res = catch_unwind(|| {
        let dsp = EqPlusMicApoHandle::new(sample_rate, channels.clamp(1, 8) as usize);
        Box::into_raw(Box::new(dsp))
    });
    res.unwrap_or(std::ptr::null_mut())
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_mic_dsp_destroy(handle: *mut EqPlusMicApoHandle) {
    if handle.is_null() {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        drop(Box::from_raw(handle));
    }));
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_mic_dsp_update(
    handle: *mut EqPlusMicApoHandle,
    cfg_ptr: *const LiveMicDspConfig,
) {
    if handle.is_null() || cfg_ptr.is_null() {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let cfg = *cfg_ptr;
        if cfg.magic == LIVE_MIC_MAGIC {
            (*handle).update(&cfg);
        }
    }));
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_mic_dsp_process(
    handle: *mut EqPlusMicApoHandle,
    samples: *mut f32,
    frames: u32,
    channels: u32,
) {
    if handle.is_null() || samples.is_null() || frames == 0 || channels == 0 {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let total = (frames as usize).saturating_mul(channels as usize);
        let slice = std::slice::from_raw_parts_mut(samples, total);
        (*handle).process_interleaved(slice, frames as usize, channels as usize);
    }));
}
