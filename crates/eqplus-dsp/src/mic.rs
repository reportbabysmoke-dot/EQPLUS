use crate::BiquadCoeffs;
use eqplus_core::ipc::LiveMicDspConfig;
use eqplus_core::MicSettings;
use std::f32::consts::PI;

#[derive(Default, Clone, Copy)]
struct BiquadState {
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl BiquadState {
    #[inline]
    fn process(&mut self, c: BiquadCoeffs, x: f32) -> f32 {
        let y = c.b0 * x + c.b1 * self.x1 + c.b2 * self.x2 - c.a1 * self.y1 - c.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = if y.is_finite() { y } else { 0.0 };
        self.y1
    }
}

fn high_pass_coeffs(sr: f32, freq: f32, q: f32) -> BiquadCoeffs {
    if freq <= 1.0 || freq >= sr * 0.48 {
        return BiquadCoeffs::IDENTITY;
    }
    let w0 = 2.0 * PI * freq / sr;
    let cos_w0 = w0.cos();
    let alpha = w0.sin() / (2.0 * q);
    let a0 = 1.0 + alpha;
    BiquadCoeffs {
        b0: ((1.0 + cos_w0) * 0.5) / a0,
        b1: -(1.0 + cos_w0) / a0,
        b2: ((1.0 + cos_w0) * 0.5) / a0,
        a1: (-2.0 * cos_w0) / a0,
        a2: (1.0 - alpha) / a0,
    }
}

fn low_pass_coeffs(sr: f32, freq: f32, q: f32) -> BiquadCoeffs {
    if freq <= 1.0 || freq >= sr * 0.48 {
        return BiquadCoeffs::IDENTITY;
    }
    let w0 = 2.0 * PI * freq / sr;
    let cos_w0 = w0.cos();
    let alpha = w0.sin() / (2.0 * q);
    let a0 = 1.0 + alpha;
    BiquadCoeffs {
        b0: ((1.0 - cos_w0) * 0.5) / a0,
        b1: (1.0 - cos_w0) / a0,
        b2: ((1.0 - cos_w0) * 0.5) / a0,
        a1: (-2.0 * cos_w0) / a0,
        a2: (1.0 - alpha) / a0,
    }
}

fn band_pass_coeffs(sr: f32, freq: f32, q: f32) -> BiquadCoeffs {
    if freq <= 1.0 || freq >= sr * 0.48 {
        return BiquadCoeffs::IDENTITY;
    }
    let w0 = 2.0 * PI * freq / sr;
    let cos_w0 = w0.cos();
    let alpha = w0.sin() / (2.0 * q);
    let a0 = 1.0 + alpha;
    BiquadCoeffs {
        b0: alpha / a0,
        b1: 0.0,
        b2: -alpha / a0,
        a1: (-2.0 * cos_w0) / a0,
        a2: (1.0 - alpha) / a0,
    }
}

#[derive(Default, Clone, Copy)]
struct MicChannelFilters {
    hpf: BiquadState,
    warmth: BiquadState,
    presence: BiquadState,
    air: BiquadState,
    deess_sc: BiquadState,
    fx_hp: BiquadState,
    fx_lp: BiquadState,
    fx_mid: BiquadState,
}

/// Студийный DSP-процессор микрофона в реальном времени (без аллокаций в `process_interleaved`).
/// Используется одновременно в системном Windows APO (`eqplus_apo.dll`) и в 5-сек предпрослушке голоса.
pub struct MicVoiceDsp {
    sample_rate: f32,
    enabled: bool,
    noise_suppression: bool,
    input_gain_lin: f32,
    gate_thresh_lin: f32,
    comp_amount: f32,
    deess_amount: f32,
    voice_fx_mode: u32,
    hpf_active: bool,

    c_hpf: BiquadCoeffs,
    c_warmth: BiquadCoeffs,
    c_presence: BiquadCoeffs,
    c_air: BiquadCoeffs,
    c_deess_sc: BiquadCoeffs,
    c_radio_hp: BiquadCoeffs,
    c_radio_lp: BiquadCoeffs,
    c_radio_mid: BiquadCoeffs,
    c_mega_low: BiquadCoeffs,
    c_mega_mid: BiquadCoeffs,

    ch_filters: Vec<MicChannelFilters>,

    // Детекторы огибающих
    gate_env: f32,
    gate_gain: f32,
    deess_env: f32,
    comp_env: f32,
    comp_gain: f32,

    // Константы сглаживания
    gate_atk: f32,
    gate_rel: f32,
    gate_open: f32,
    gate_close: f32,
    deess_atk: f32,
    deess_rel: f32,
    comp_atk: f32,
    comp_rel: f32,
}

impl MicVoiceDsp {
    pub fn new(sample_rate: f32, channels: usize) -> Self {
        let sr = sample_rate.max(8000.0);
        Self {
            sample_rate: sr,
            enabled: true,
            noise_suppression: true,
            input_gain_lin: 1.0,
            gate_thresh_lin: 10.0_f32.powf(-46.0 / 20.0),
            comp_amount: 0.0,
            deess_amount: 0.0,
            voice_fx_mode: 0,
            hpf_active: true,

            c_hpf: high_pass_coeffs(sr, 85.0, 0.7071),
            c_warmth: BiquadCoeffs::IDENTITY,
            c_presence: BiquadCoeffs::IDENTITY,
            c_air: BiquadCoeffs::IDENTITY,
            c_deess_sc: band_pass_coeffs(sr, 6800.0, 2.0),
            c_radio_hp: high_pass_coeffs(sr, 340.0, 0.9),
            c_radio_lp: low_pass_coeffs(sr, 2850.0, 0.9),
            c_radio_mid: BiquadCoeffs::peaking(sr, 1450.0, 6.0, 1.2),
            c_mega_low: BiquadCoeffs::low_shelf(sr, 130.0, 10.5),
            c_mega_mid: BiquadCoeffs::peaking(sr, 1750.0, 7.5, 1.1),

            ch_filters: vec![MicChannelFilters::default(); channels.clamp(1, 8)],

            gate_env: 0.0,
            gate_gain: 1.0,
            deess_env: 0.0,
            comp_env: 0.0,
            comp_gain: 1.0,

            gate_atk: (-1.0 / (sr * 0.003)).exp(),
            gate_rel: (-1.0 / (sr * 0.080)).exp(),
            gate_open: (-1.0 / (sr * 0.004)).exp(),
            gate_close: (-1.0 / (sr * 0.140)).exp(),
            deess_atk: (-1.0 / (sr * 0.002)).exp(),
            deess_rel: (-1.0 / (sr * 0.045)).exp(),
            comp_atk: (-1.0 / (sr * 0.006)).exp(),
            comp_rel: (-1.0 / (sr * 0.095)).exp(),
        }
    }

    pub fn update_from_settings(&mut self, mic: &MicSettings, enabled: bool) {
        let cfg = LiveMicDspConfig::from_settings(mic, enabled);
        self.update(&cfg);
    }

    pub fn update(&mut self, cfg: &LiveMicDspConfig) {
        let sr = self.sample_rate;
        self.enabled = cfg.enabled != 0;
        self.noise_suppression = cfg.noise_suppression != 0;
        self.input_gain_lin = 10.0_f32.powf(cfg.input_gain_db.clamp(-24.0, 24.0) / 20.0);
        self.comp_amount = (cfg.compressor.clamp(0.0, 100.0)) / 100.0;
        self.deess_amount = (cfg.deesser.clamp(0.0, 100.0)) / 100.0;
        self.voice_fx_mode = cfg.voice_fx_mode;

        let gate_thresh_db = if cfg.gate_threshold_db <= -23.0 {
            -96.0
        } else {
            (-46.0 + cfg.gate_threshold_db * 1.15).clamp(-72.0, -14.0)
        };
        let ns_floor_db = if self.noise_suppression { -38.0 } else { -96.0 };
        let eff_db = gate_thresh_db.max(ns_floor_db);
        self.gate_thresh_lin = 10.0_f32.powf(eff_db / 20.0);

        let eff_hpf = if cfg.hpf_hz >= 20.0 {
            cfg.hpf_hz.clamp(40.0, 220.0)
        } else if self.noise_suppression {
            85.0
        } else {
            0.0
        };
        self.hpf_active = eff_hpf >= 20.0;
        self.c_hpf = if self.hpf_active {
            high_pass_coeffs(sr, eff_hpf, 0.7071)
        } else {
            BiquadCoeffs::IDENTITY
        };

        self.c_warmth = BiquadCoeffs::low_shelf(sr, 130.0, cfg.warmth_db.clamp(-12.0, 12.0));
        self.c_presence = BiquadCoeffs::peaking(sr, 2500.0, cfg.presence_db.clamp(-12.0, 12.0), 1.1);
        self.c_air = BiquadCoeffs::high_shelf(sr, 8000.0, cfg.air_db.clamp(-12.0, 12.0));
    }

    pub fn process_interleaved(&mut self, buf: &mut [f32], frames: usize, channels: usize) {
        if !self.enabled || channels == 0 || frames == 0 {
            return;
        }
        if self.ch_filters.len() < channels {
            self.ch_filters.resize(channels, MicChannelFilters::default());
        }

        let floor_gain = if self.noise_suppression { 0.04_f32 } else { 0.015_f32 };
        let gate_active = self.gate_thresh_lin > 0.00003;

        // Параметры оптического компрессора по ручке 0..100%
        let comp_on = self.comp_amount > 0.01;
        let comp_thresh_db = -10.0 - self.comp_amount * 22.0; // от -10 до -32 dBFS
        let comp_ratio = 1.4 + self.comp_amount * 4.6; // от 1.4:1 до 6:1
        let comp_makeup_lin = 10.0_f32.powf((self.comp_amount * 6.5) / 20.0);

        let deess_on = self.deess_amount > 0.01;
        // Порог срабатывания де-эссера: чем больше %, тем чувствительнее к «с/ш/ц»
        let deess_thresh = 0.09 - self.deess_amount * 0.075; // 0.09 -> 0.015

        for f in 0..frames {
            let base = f * channels;
            let mut frame_peak = 0.0_f32;
            let mut sib_peak = 0.0_f32;

            // 1. HPF + 3-полосный EQ голоса + сайдчейн де-эссера
            for ch in 0..channels {
                let mut x = buf[base + ch];
                if !x.is_finite() {
                    x = 0.0;
                }
                let flt = &mut self.ch_filters[ch];
                if self.hpf_active {
                    x = flt.hpf.process(self.c_hpf, x);
                }
                x = flt.warmth.process(self.c_warmth, x);
                x = flt.presence.process(self.c_presence, x);
                x = flt.air.process(self.c_air, x);

                if deess_on {
                    let sib = flt.deess_sc.process(self.c_deess_sc, x);
                    sib_peak = sib_peak.max(sib.abs());
                    // Мягко вычитаем только часть шипящего диапазона, когда огибающая превышает порог
                    let dc = if sib_peak > self.deess_env {
                        self.deess_atk
                    } else {
                        self.deess_rel
                    };
                    self.deess_env = dc * self.deess_env + (1.0 - dc) * sib_peak;
                    if self.deess_env > deess_thresh {
                        let excess = ((self.deess_env - deess_thresh) / (deess_thresh + 0.04)).clamp(0.0, 1.0);
                        let duck = (excess * self.deess_amount * 0.78).clamp(0.0, 0.78);
                        x -= sib * duck;
                    }
                }

                // 2. Голосовые эффекты (Рация / Мегафон)
                match self.voice_fx_mode {
                    1 => {
                        // Рация (Walkie-Talkie): полосовой 340–2850 Гц + середина + лёгкий хруст
                        x = flt.fx_hp.process(self.c_radio_hp, x);
                        x = flt.fx_lp.process(self.c_radio_lp, x);
                        x = flt.fx_mid.process(self.c_radio_mid, x);
                        x = (x * 2.4).tanh() * 0.65;
                    }
                    2 => {
                        // Мегафон / Басс-буст (мем-режим под безопасным лимитером)
                        x = flt.fx_hp.process(self.c_mega_low, x);
                        x = flt.fx_mid.process(self.c_mega_mid, x);
                        x = (x * 4.5).tanh() * 0.85;
                    }
                    _ => {}
                }

                buf[base + ch] = x;
                frame_peak = frame_peak.max(x.abs());
            }

            // 3. Плавный Noise Gate / Noise Suppression
            let gc = if frame_peak > self.gate_env {
                self.gate_atk
            } else {
                self.gate_rel
            };
            self.gate_env = gc * self.gate_env + (1.0 - gc) * frame_peak;

            let target_gate = if !gate_active || self.gate_env >= self.gate_thresh_lin {
                1.0
            } else if self.gate_env >= self.gate_thresh_lin * 0.55 {
                let ratio = (self.gate_env - self.gate_thresh_lin * 0.55) / (self.gate_thresh_lin * 0.45);
                floor_gain + (1.0 - floor_gain) * ratio.clamp(0.0, 1.0)
            } else {
                floor_gain
            };
            let g_smooth = if target_gate > self.gate_gain {
                self.gate_open
            } else {
                self.gate_close
            };
            self.gate_gain = g_smooth * self.gate_gain + (1.0 - g_smooth) * target_gate;

            // 4. Оптический компрессор с авто-мейкапом
            let mut comp_total = 1.0_f32;
            if comp_on {
                let post_gate_peak = frame_peak * self.gate_gain;
                let cc = if post_gate_peak > self.comp_env {
                    self.comp_atk
                } else {
                    self.comp_rel
                };
                self.comp_env = cc * self.comp_env + (1.0 - cc) * post_gate_peak;

                let env_db = 20.0 * self.comp_env.max(1e-6).log10();
                let target_comp = if env_db > comp_thresh_db {
                    let over = env_db - comp_thresh_db;
                    let gr_db = over * (1.0 - 1.0 / comp_ratio);
                    10.0_f32.powf(-gr_db / 20.0)
                } else {
                    1.0
                };
                self.comp_gain = 0.92 * self.comp_gain + 0.08 * target_comp;
                comp_total = self.comp_gain * comp_makeup_lin;
            }

            // 5. Итоговое усиление + мягкий защитный лимитер (-0.8 dBFS ceiling)
            let total_gain = self.input_gain_lin * self.gate_gain * comp_total;
            for ch in 0..channels {
                let mut s = buf[base + ch] * total_gain;
                let a = s.abs();
                if a > 0.85 {
                    let excess = (a - 0.85) / 0.11;
                    let limited = 0.85 + 0.11 * excess.tanh();
                    s = s.signum() * limited;
                }
                buf[base + ch] = s.clamp(-0.98, 0.98);
            }
        }
    }
}
