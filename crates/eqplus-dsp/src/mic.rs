use crate::BiquadCoeffs;
use eqplus_core::ipc::LiveMicDspConfig;
use eqplus_core::MicSettings;
use nnnoiseless::DenoiseState;
use std::f32::consts::PI;

const RNN_FRAME: usize = DenoiseState::FRAME_SIZE; // 480 сэмплов (10 мс при 48 кГц)
const RNN_RATE: f64 = 48_000.0;
const RNN_RING_SIZE: usize = 4096;
const RNN_RING_MASK: usize = RNN_RING_SIZE - 1;
const RNN_SCALE: f32 = 32768.0;
const RNN_INV_SCALE: f32 = 1.0 / 32768.0;

/// Канальное состояние нейросетевого шумоподавления RNNoise (`nnnoiseless`) без аллокаций в аудио-потоке.
/// Поддерживает любую частоту дискретизации (включая 44.1 кГц через встроенный ресемплер в 48 кГц и обратно)
/// и любой размер буфера WASAPI (128/441/480/512...).
struct RnnChannelState {
    state: Box<DenoiseState<'static>>,
    in_buf: [f32; RNN_FRAME],
    out_tmp: [f32; RNN_FRAME],
    in_len: usize,
    out_ring: Box<[f32; RNN_RING_SIZE]>,
    out_r: usize,
    out_w: usize,
    out_count: usize,
    vad_hold_frames: u32,
    vad_gain: f32,
    sample_rate: f64,
    needs_resample: bool,
    prev_in: f32,
    up_phase: f64,
    down_phase: f64,
    prev_out48: f32,
}

impl RnnChannelState {
    fn new(sample_rate: f32) -> Self {
        let sr = (sample_rate as f64).clamp(8_000.0, 192_000.0);
        let needs_resample = (sr - RNN_RATE).abs() > 10.0;
        let init_latency = if needs_resample {
            ((RNN_FRAME as f64) * (sr / RNN_RATE)).ceil() as usize + 8
        } else {
            RNN_FRAME
        };
        Self {
            state: DenoiseState::new(),
            in_buf: [0.0; RNN_FRAME],
            out_tmp: [0.0; RNN_FRAME],
            in_len: 0,
            out_ring: Box::new([0.0; RNN_RING_SIZE]),
            out_r: 0,
            out_w: init_latency & RNN_RING_MASK,
            out_count: init_latency,
            vad_hold_frames: 0,
            vad_gain: 1.0,
            sample_rate: sr,
            needs_resample,
            prev_in: 0.0,
            up_phase: 0.0,
            down_phase: 0.0,
            prev_out48: 0.0,
        }
    }

    fn reset(&mut self) {
        let init_latency = if self.needs_resample {
            ((RNN_FRAME as f64) * (self.sample_rate / RNN_RATE)).ceil() as usize + 8
        } else {
            RNN_FRAME
        };
        self.in_len = 0;
        self.in_buf.fill(0.0);
        self.out_ring[..init_latency.min(RNN_RING_SIZE)].fill(0.0);
        self.out_r = 0;
        self.out_w = init_latency & RNN_RING_MASK;
        self.out_count = init_latency;
        self.vad_hold_frames = 0;
        self.vad_gain = 1.0;
        self.prev_in = 0.0;
        self.up_phase = 0.0;
        self.down_phase = 0.0;
        self.prev_out48 = 0.0;
    }

    #[inline]
    fn push_out(&mut self, sample: f32) {
        if self.out_count < RNN_RING_SIZE - 1 {
            self.out_ring[self.out_w] = if sample.is_finite() { sample } else { 0.0 };
            self.out_w = (self.out_w + 1) & RNN_RING_MASK;
            self.out_count += 1;
        }
    }

    fn process_48k_frame(&mut self) {
        let vad = self.state.process_frame(&mut self.out_tmp, &self.in_buf);
        // Мягкий VAD-хвост (280 мс удержания речи, порог 0.15, мягкий пол 0.30):
        // сама нейросеть RNNoise уже вычищает фон, а мягкий хвост не режет тихие согласные и окончания слов.
        if vad >= 0.15 {
            self.vad_hold_frames = 28;
        } else if self.vad_hold_frames > 0 {
            self.vad_hold_frames -= 1;
        }
        let target_gain = if self.vad_hold_frames > 0 { 1.0_f32 } else { 0.30_f32 };
        let prev_gain = self.vad_gain;
        let next_gain = if target_gain > prev_gain {
            prev_gain + (target_gain - prev_gain) * 0.88
        } else {
            prev_gain + (target_gain - prev_gain) * 0.20
        };
        self.vad_gain = next_gain;
        let gain_step = (next_gain - prev_gain) / (RNN_FRAME as f32);

        for (idx, s) in self.out_tmp.iter_mut().enumerate() {
            let g = prev_gain + gain_step * (idx as f32);
            *s = if s.is_finite() { *s * RNN_INV_SCALE * g } else { 0.0 };
        }

        if !self.needs_resample {
            for idx in 0..RNN_FRAME {
                self.push_out(self.out_tmp[idx]);
            }
        } else {
            let down_step = RNN_RATE / self.sample_rate;
            while self.down_phase < RNN_FRAME as f64 {
                let idx = self.down_phase.floor() as usize;
                let frac = (self.down_phase - (idx as f64)) as f32;
                let s0 = if idx == 0 { self.prev_out48 } else { self.out_tmp[idx - 1] };
                let s1 = self.out_tmp[idx.min(RNN_FRAME - 1)];
                self.push_out(s0 + (s1 - s0) * frac);
                self.down_phase += down_step;
            }
            self.down_phase -= RNN_FRAME as f64;
            self.prev_out48 = self.out_tmp[RNN_FRAME - 1];
        }
        self.in_len = 0;
    }

    #[inline]
    fn process_sample(&mut self, x: f32) -> f32 {
        if !self.needs_resample {
            self.in_buf[self.in_len] = (x * RNN_SCALE).clamp(-32768.0, 32767.0);
            self.in_len += 1;
            if self.in_len == RNN_FRAME {
                self.process_48k_frame();
            }
        } else {
            let up_step = self.sample_rate / RNN_RATE;
            while self.up_phase < 1.0 {
                let frac = self.up_phase as f32;
                let s48 = self.prev_in + (x - self.prev_in) * frac;
                self.in_buf[self.in_len] = (s48 * RNN_SCALE).clamp(-32768.0, 32767.0);
                self.in_len += 1;
                if self.in_len == RNN_FRAME {
                    self.process_48k_frame();
                }
                self.up_phase += up_step;
            }
            self.up_phase -= 1.0;
            self.prev_in = x;
        }

        if self.out_count > 0 {
            let y = self.out_ring[self.out_r];
            self.out_r = (self.out_r + 1) & RNN_RING_MASK;
            self.out_count -= 1;
            y
        } else {
            x
        }
    }
}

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

const PITCH_BUF_SIZE: usize = 8192;
const PITCH_BUF_MASK: usize = PITCH_BUF_SIZE - 1;

/// Фазово-синхронизированный WSOLA pitch-shifter в реальном времени (без аллокаций и эффекта «вентилятора»).
struct PitchChannelState {
    buf: Box<[f32; PITCH_BUF_SIZE]>,
    write_pos: usize,
    delay_a: f32,
    delay_b: f32,
    xfade_pos: usize,
    xfade_len: usize,
    xfading: bool,
    corr_len: usize,
    search_range: usize,
    min_delay: f32,
    max_delay: f32,
}

impl PitchChannelState {
    fn new(sample_rate: f32) -> Self {
        let sr = sample_rate.clamp(8000.0, 192_000.0);
        let min_delay = (sr * 0.0025).clamp(48.0, 480.0);
        let max_delay = (sr * 0.044).clamp(768.0, 4200.0);
        let xfade_len = ((sr * 0.011) as usize).clamp(128, 1200);
        let corr_len = ((sr * 0.008) as usize).clamp(96, 800);
        let search_range = ((sr * 0.014) as usize).clamp(160, 1400);
        let mid_delay = 0.5 * (min_delay + max_delay);
        Self {
            buf: Box::new([0.0; PITCH_BUF_SIZE]),
            write_pos: 0,
            delay_a: mid_delay,
            delay_b: mid_delay,
            xfade_pos: 0,
            xfade_len,
            xfading: false,
            corr_len,
            search_range,
            min_delay,
            max_delay,
        }
    }

    fn reset(&mut self) {
        self.buf.fill(0.0);
        let mid = 0.5 * (self.min_delay + self.max_delay);
        self.delay_a = mid;
        self.delay_b = mid;
        self.xfade_pos = 0;
        self.xfading = false;
    }

    #[inline]
    fn sample_at(&self, idx: isize) -> f32 {
        self.buf[(idx.rem_euclid(PITCH_BUF_SIZE as isize)) as usize]
    }

    /// 4-точечная интерполяция Catmull-Rom для чистого тембра без мыла на высоких частотах.
    #[inline]
    fn read_cubic(&self, delay: f32) -> f32 {
        let d = delay.clamp(2.0, (PITCH_BUF_SIZE - 8) as f32);
        let pos = (self.write_pos as f32) - d;
        let i0_f = pos.floor();
        let i1 = i0_f as isize;
        let t = pos - i0_f;

        let y0 = self.sample_at(i1 - 1);
        let y1 = self.sample_at(i1);
        let y2 = self.sample_at(i1 + 1);
        let y3 = self.sample_at(i1 + 2);

        let a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
        let a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
        let a2 = -0.5 * y0 + 0.5 * y2;
        let a3 = y1;
        ((a0 * t + a1) * t + a2) * t + a3
    }

    /// Находит сдвиг фазы (в сэмплах от `base_b`), при котором форма волны нового окна
    /// максимально совпадает с текущим окном `delay_a` — убирает гребёнку и биения «вентилятора».
    fn find_phase_aligned_delay(&self, delay_a: f32, base_b: f32) -> f32 {
        let a_idx = (self.write_pos as isize) - (delay_a.round() as isize);
        let b_base_idx = (self.write_pos as isize) - (base_b.round() as isize);
        let corr_len = self.corr_len as isize;

        let mut energy_a = 0.0_f32;
        let mut k = 0isize;
        while k < corr_len {
            let va = self.sample_at(a_idx - k);
            energy_a += va * va;
            k += 2;
        }
        if energy_a < 1e-7 {
            return base_b;
        }

        let mut best_off = 0isize;
        let mut best_score = f32::NEG_INFINITY;
        let max_off = self.search_range as isize;

        // Грубый поиск с шагом 4 сэмпла
        let mut off = 0isize;
        while off <= max_off {
            let mut dot = 0.0_f32;
            let mut energy_b = 0.0_f32;
            let mut kc = 0isize;
            while kc < corr_len {
                let va = self.sample_at(a_idx - kc);
                let vb = self.sample_at(b_base_idx - off - kc);
                dot += va * vb;
                energy_b += vb * vb;
                kc += 2;
            }
            let score = if dot > 0.0 {
                (dot * dot) / (energy_b + 1e-9)
            } else {
                -((dot * dot) / (energy_b + 1e-9))
            };
            if score > best_score {
                best_score = score;
                best_off = off;
            }
            off += 4;
        }

        // Точный добор ±4 сэмпла вокруг максимума
        let lo = (best_off - 4).max(0);
        let hi = (best_off + 4).min(max_off);
        let mut fine_off = best_off;
        let mut fine_best = f32::NEG_INFINITY;
        for cand in lo..=hi {
            let mut dot = 0.0_f32;
            let mut energy_b = 0.0_f32;
            for kc in 0..corr_len {
                let va = self.sample_at(a_idx - kc);
                let vb = self.sample_at(b_base_idx - cand - kc);
                dot += va * vb;
                energy_b += vb * vb;
            }
            let score = if dot > 0.0 {
                (dot * dot) / (energy_b + 1e-9)
            } else {
                -((dot * dot) / (energy_b + 1e-9))
            };
            if score > fine_best {
                fine_best = score;
                fine_off = cand;
            }
        }

        base_b + (fine_off as f32)
    }

    #[inline]
    fn process(&mut self, x: f32, semitones: f32) -> f32 {
        self.buf[self.write_pos] = x;

        let ratio = 2.0_f32.powf(semitones / 12.0);
        let drift = 1.0 - ratio;

        if drift.abs() < 1e-5 {
            let y = self.read_cubic(self.delay_a);
            self.write_pos = (self.write_pos + 1) & PITCH_BUF_MASK;
            return if y.is_finite() { y } else { x };
        }

        self.delay_a += drift;
        if self.xfading {
            self.delay_b += drift;
        }

        if !self.xfading {
            if drift > 0.0 {
                // Понижение тона: задержка растёт к max_delay -> перепрыгиваем назад к min_delay + phase_offset
                let travel = (self.xfade_len as f32) * drift;
                let trigger = (self.max_delay - travel - 16.0)
                    .max(self.min_delay + (self.search_range as f32) + 64.0);
                if self.delay_a >= trigger {
                    self.delay_b = self.find_phase_aligned_delay(self.delay_a, self.min_delay);
                    self.xfade_pos = 0;
                    self.xfading = true;
                }
            } else {
                // Повышение тона: задержка падает к min_delay -> перепрыгиваем назад к (max_delay - search) + phase_offset
                let travel = (self.xfade_len as f32) * (-drift);
                let trigger = self.min_delay + travel + 16.0;
                if self.delay_a <= trigger {
                    let base_b = (self.max_delay - (self.search_range as f32)).max(trigger + 64.0);
                    self.delay_b = self.find_phase_aligned_delay(self.delay_a, base_b);
                    self.xfade_pos = 0;
                    self.xfading = true;
                }
            }
        }

        let y = if self.xfading {
            let t = (self.xfade_pos as f32) / (self.xfade_len as f32);
            let w_b = 0.5 - 0.5 * (PI * t).cos();
            let w_a = 1.0 - w_b;
            let ya = self.read_cubic(self.delay_a);
            let yb = self.read_cubic(self.delay_b);
            self.xfade_pos += 1;
            if self.xfade_pos >= self.xfade_len {
                self.delay_a = self.delay_b;
                self.xfading = false;
                self.xfade_pos = 0;
            }
            ya * w_a + yb * w_b
        } else {
            self.read_cubic(self.delay_a)
        };

        self.delay_a = self.delay_a.clamp(2.0, (PITCH_BUF_SIZE - 16) as f32);
        self.write_pos = (self.write_pos + 1) & PITCH_BUF_MASK;
        if y.is_finite() { y } else { x }
    }
}

const DELAY_BUF_SIZE: usize = 32768;
const DELAY_BUF_MASK: usize = DELAY_BUF_SIZE - 1;

/// Студийный делей / эхо (~280 мс) с тёплым LPF-смягчением хвоста.
struct DelayChannelState {
    buf: Box<[f32; DELAY_BUF_SIZE]>,
    pos: usize,
    delay_samples: usize,
    lp_state: f32,
}

impl DelayChannelState {
    fn new(sample_rate: f32, extra_samples: usize) -> Self {
        let base = ((sample_rate * 0.275) as usize).clamp(1024, DELAY_BUF_SIZE - 512);
        Self {
            buf: Box::new([0.0; DELAY_BUF_SIZE]),
            pos: 0,
            delay_samples: (base + extra_samples).min(DELAY_BUF_SIZE - 1),
            lp_state: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32, mix: f32) -> f32 {
        let read_idx = (self.pos + DELAY_BUF_SIZE - self.delay_samples) & DELAY_BUF_MASK;
        let delayed = self.buf[read_idx];
        // Тёплое затухание высоких в повторах
        self.lp_state = self.lp_state * 0.45 + delayed * 0.55;
        let fb = x + self.lp_state * 0.38;
        self.buf[self.pos] = if fb.is_finite() { fb.clamp(-1.5, 1.5) } else { 0.0 };
        self.pos = (self.pos + 1) & DELAY_BUF_MASK;
        x + delayed * (mix * 0.65)
    }
}

struct CombFilter {
    buf: Vec<f32>,
    idx: usize,
    filter_store: f32,
}

impl CombFilter {
    fn new(len: usize) -> Self {
        Self {
            buf: vec![0.0; len.max(8)],
            idx: 0,
            filter_store: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, input: f32, feedback: f32, damp: f32) -> f32 {
        let out = self.buf[self.idx];
        self.filter_store = out * (1.0 - damp) + self.filter_store * damp;
        let next = input + self.filter_store * feedback;
        self.buf[self.idx] = if next.is_finite() { next } else { 0.0 };
        self.idx += 1;
        if self.idx >= self.buf.len() {
            self.idx = 0;
        }
        out
    }
}

struct AllpassFilter {
    buf: Vec<f32>,
    idx: usize,
}

impl AllpassFilter {
    fn new(len: usize) -> Self {
        Self {
            buf: vec![0.0; len.max(4)],
            idx: 0,
        }
    }

    #[inline]
    fn process(&mut self, input: f32) -> f32 {
        let bufout = self.buf[self.idx];
        let out = -input + bufout;
        let next = input + bufout * 0.5;
        self.buf[self.idx] = if next.is_finite() { next } else { 0.0 };
        self.idx += 1;
        if self.idx >= self.buf.len() {
            self.idx = 0;
        }
        out
    }
}

/// Шрёдер-Freeverb реверберация (4 comb + 2 allpass) с лёгким стерео-разнесением.
struct ReverbChannelState {
    combs: [CombFilter; 4],
    allpasses: [AllpassFilter; 2],
}

impl ReverbChannelState {
    fn new(sample_rate: f32, stereo_offset: usize) -> Self {
        let scale = sample_rate / 44_100.0;
        let c_lens = [1116, 1277, 1422, 1617];
        let a_lens = [556, 225];
        Self {
            combs: [
                CombFilter::new((c_lens[0] as f32 * scale) as usize + stereo_offset),
                CombFilter::new((c_lens[1] as f32 * scale) as usize + stereo_offset),
                CombFilter::new((c_lens[2] as f32 * scale) as usize + stereo_offset),
                CombFilter::new((c_lens[3] as f32 * scale) as usize + stereo_offset),
            ],
            allpasses: [
                AllpassFilter::new((a_lens[0] as f32 * scale) as usize + stereo_offset),
                AllpassFilter::new((a_lens[1] as f32 * scale) as usize + stereo_offset),
            ],
        }
    }

    #[inline]
    fn process(&mut self, x: f32, mix: f32) -> f32 {
        let scaled_in = x * 0.25;
        let mut wet = 0.0_f32;
        for c in &mut self.combs {
            wet += c.process(scaled_in, 0.81, 0.34);
        }
        for a in &mut self.allpasses {
            wet = a.process(wet);
        }
        x + wet * (mix * 0.72)
    }
}

/// Плеер саундборда в реальном времени (линейный ресемплер 44.1/48/96 кГц без аллокаций в аудио-потоке).
#[derive(Default)]
struct SoundboardPlayer {
    samples: Vec<f32>,
    src_rate: f64,
    src_channels: usize,
    frame_count: usize,
    pos: f64,
    gain: f32,
    playing: bool,
}

impl SoundboardPlayer {
    fn load_clip(&mut self, data: &[f32], frame_count: usize, src_rate: u32, src_channels: usize, gain: f32) {
        let ch = src_channels.clamp(1, 2);
        let max_avail = data.len() / ch;
        let frames = frame_count.min(max_avail);
        if frames == 0 {
            self.playing = false;
            return;
        }
        self.samples.clear();
        self.samples.extend_from_slice(&data[..frames * ch]);
        self.src_rate = (src_rate.max(8000)) as f64;
        self.src_channels = ch;
        self.frame_count = frames;
        self.pos = 0.0;
        self.gain = gain.clamp(0.0, 2.5);
        self.playing = true;
    }

    fn stop(&mut self) {
        self.playing = false;
        self.pos = 0.0;
    }

    #[inline]
    fn next_frame(&mut self, dst_rate: f64) -> Option<(f32, f32)> {
        if !self.playing || self.frame_count == 0 {
            return None;
        }
        let idx = self.pos as usize;
        if idx >= self.frame_count {
            self.playing = false;
            return None;
        }
        let frac = (self.pos - (idx as f64)) as f32;
        let next_idx = (idx + 1).min(self.frame_count - 1);
        let ch = self.src_channels;

        let (l, r) = if ch == 1 {
            let s0 = self.samples[idx];
            let s1 = self.samples[next_idx];
            let v = (s0 + (s1 - s0) * frac) * self.gain;
            (v, v)
        } else {
            let b0 = idx * 2;
            let b1 = next_idx * 2;
            let l0 = self.samples[b0];
            let r0 = self.samples[b0 + 1];
            let l1 = self.samples[b1];
            let r1 = self.samples[b1 + 1];
            (
                (l0 + (l1 - l0) * frac) * self.gain,
                (r0 + (r1 - r0) * frac) * self.gain,
            )
        };

        self.pos += self.src_rate / dst_rate.max(8000.0);
        Some((if l.is_finite() { l } else { 0.0 }, if r.is_finite() { r } else { 0.0 }))
    }
}

/// Студийный DSP-процессор микрофона в реальном времени (без аллокаций в `process_interleaved`).
/// Используется одновременно в системном Windows APO (`eqplus_apo.dll`) и в 5-сек предпрослушке голоса.
pub struct MicVoiceDsp {
    sample_rate: f32,
    enabled: bool,
    noise_suppression: bool,
    input_gain_lin: f32,
    smooth_input_gain: f32,
    gain_smooth_coeff: f32,
    gate_thresh_lin: f32,
    comp_amount: f32,
    deess_amount: f32,
    voice_fx_mode: u32,
    /// 0 = Авто (Auto Dual-Mono), 1 = Принудительно Моно (L+R в оба уха), 2 = Стерео (как есть)
    channel_mode: u32,
    pitch_semitones: f32,
    delay_mix: f32,
    reverb_mix: f32,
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
    rnn: Vec<RnnChannelState>,
    pitch: Vec<PitchChannelState>,
    delay: Vec<DelayChannelState>,
    reverb: Vec<ReverbChannelState>,
    soundboard: SoundboardPlayer,

    // Детекторы огибающих
    gate_env: f32,
    gate_gain: f32,
    deess_env: f32,
    comp_env: f32,
    comp_gain: f32,

    // Авто-моно для 2-входовых аудиоинтерфейсов (Focusrite Analogue 1+2, Steinberg, Behringer и т.п.):
    // если микрофон подключён только в один вход (L или R), а второй пустой — плавно дублируем голос в оба уха.
    in_env_l: f32,
    in_env_r: f32,
    mono_mode: u8,
    mono_l2r: f32,
    mono_r2l: f32,
    mono_atk: f32,
    mono_rel: f32,
    mono_blend: f32,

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
            smooth_input_gain: 1.0,
            gain_smooth_coeff: 1.0 - (-1.0 / (sr * 0.006)).exp(),
            gate_thresh_lin: 10.0_f32.powf(-46.0 / 20.0),
            comp_amount: 0.0,
            deess_amount: 0.0,
            voice_fx_mode: 0,
            channel_mode: 0,
            pitch_semitones: 0.0,
            delay_mix: 0.0,
            reverb_mix: 0.0,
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
            rnn: (0..channels.clamp(1, 2)).map(|_| RnnChannelState::new(sr)).collect(),
            pitch: (0..channels.clamp(1, 8)).map(|_| PitchChannelState::new(sr)).collect(),
            delay: (0..channels.clamp(1, 8))
                .map(|i| DelayChannelState::new(sr, if i % 2 == 1 { 640 } else { 0 }))
                .collect(),
            reverb: (0..channels.clamp(1, 8))
                .map(|i| ReverbChannelState::new(sr, if i % 2 == 1 { 23 } else { 0 }))
                .collect(),
            soundboard: SoundboardPlayer::default(),

            gate_env: 0.0,
            gate_gain: 1.0,
            deess_env: 0.0,
            comp_env: 0.0,
            comp_gain: 1.0,

            in_env_l: 0.0,
            in_env_r: 0.0,
            mono_mode: 0,
            mono_l2r: 0.0,
            mono_r2l: 0.0,
            mono_atk: (-1.0 / (sr * 0.008)).exp(),
            mono_rel: (-1.0 / (sr * 1.500)).exp(),
            mono_blend: (-1.0 / (sr * 0.012)).exp(),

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

    pub fn play_soundboard(&mut self, data: &[f32], frame_count: usize, src_rate: u32, src_channels: usize, gain: f32) {
        self.soundboard.load_clip(data, frame_count, src_rate, src_channels, gain);
    }

    pub fn stop_soundboard(&mut self) {
        self.soundboard.stop();
    }

    pub fn is_soundboard_playing(&self) -> bool {
        self.soundboard.playing
    }

    pub fn update(&mut self, cfg: &LiveMicDspConfig) {
        let sr = self.sample_rate;
        let was_ns = self.noise_suppression;
        self.enabled = cfg.enabled != 0;
        self.noise_suppression = cfg.noise_suppression != 0;
        if self.noise_suppression && !was_ns {
            for r in &mut self.rnn {
                r.reset();
            }
        }
        self.input_gain_lin = 10.0_f32.powf(cfg.input_gain_db.clamp(-24.0, 24.0) / 20.0);
        self.comp_amount = (cfg.compressor.clamp(0.0, 100.0)) / 100.0;
        self.deess_amount = (cfg.deesser.clamp(0.0, 100.0)) / 100.0;
        self.voice_fx_mode = cfg.voice_fx_mode;
        self.channel_mode = cfg.channel_mode;
        let next_pitch = cfg.pitch_semitones.clamp(-12.0, 12.0);
        if next_pitch.abs() >= 0.05 && self.pitch_semitones.abs() < 0.05 {
            for p in &mut self.pitch {
                p.reset();
            }
        }
        self.pitch_semitones = next_pitch;
        self.delay_mix = (cfg.delay_mix.clamp(0.0, 100.0)) / 100.0;
        self.reverb_mix = (cfg.reverb_mix.clamp(0.0, 100.0)) / 100.0;

        // Порог гейта теперь работает независимо: за очистку фона во время речи отвечает нейросеть RNNoise.
        let gate_thresh_db = if cfg.gate_threshold_db <= -23.0 {
            -96.0
        } else {
            (-46.0 + cfg.gate_threshold_db * 1.15).clamp(-72.0, -14.0)
        };
        self.gate_thresh_lin = 10.0_f32.powf(gate_thresh_db / 20.0);

        let eff_hpf = if cfg.hpf_hz >= 20.0 {
            cfg.hpf_hz.clamp(40.0, 220.0)
        } else if self.noise_suppression {
            80.0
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
        let rnn_channels = channels.min(2);
        while self.rnn.len() < rnn_channels {
            self.rnn.push(RnnChannelState::new(self.sample_rate));
        }
        while self.pitch.len() < channels {
            self.pitch.push(PitchChannelState::new(self.sample_rate));
        }
        while self.delay.len() < channels {
            let idx = self.delay.len();
            self.delay.push(DelayChannelState::new(self.sample_rate, if idx % 2 == 1 { 640 } else { 0 }));
        }
        while self.reverb.len() < channels {
            let idx = self.reverb.len();
            self.reverb.push(ReverbChannelState::new(self.sample_rate, if idx % 2 == 1 { 23 } else { 0 }));
        }
        let rnn_active = self.noise_suppression && self.sample_rate >= 32000.0 && self.sample_rate <= 96000.0;
        let pitch_active = self.pitch_semitones.abs() >= 0.05;
        let delay_active = self.delay_mix >= 0.005;
        let reverb_active = self.reverb_mix >= 0.005;

        let floor_gain = 0.015_f32;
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

            // 0. Управление каналами входа (Авто / Моно / Стерео) для 2-входовых аудиоинтерфейсов (Focusrite 1+2 и др.)
            if channels == 2 {
                let raw_l = if buf[base].is_finite() { buf[base] } else { 0.0 };
                let raw_r = if buf[base + 1].is_finite() { buf[base + 1] } else { 0.0 };
                let al = raw_l.abs();
                let ar = raw_r.abs();
                let cl = if al > self.in_env_l { self.mono_atk } else { self.mono_rel };
                let cr = if ar > self.in_env_r { self.mono_atk } else { self.mono_rel };
                self.in_env_l = cl * self.in_env_l + (1.0 - cl) * al;
                self.in_env_r = cr * self.in_env_r + (1.0 - cr) * ar;

                match self.channel_mode {
                    2 => {
                        // Принудительное Стерео (как есть)
                        buf[base] = raw_l;
                        buf[base + 1] = raw_r;
                    }
                    1 => {
                        // Принудительное Моно (в оба уха):
                        // если активен только один вход — дублируем его без потери -6 дБ; если оба — усредняем (L+R)*0.5.
                        let mono = if self.in_env_l > self.in_env_r * 3.0 {
                            raw_l
                        } else if self.in_env_r > self.in_env_l * 3.0 {
                            raw_r
                        } else {
                            (raw_l + raw_r) * 0.5
                        };
                        buf[base] = mono;
                        buf[base + 1] = mono;
                    }
                    _ => {
                        // Авто-моно: порог реальной речи (~ -52 dBFS), чтобы собственный шум пустого преампа Focusrite
                        // не воспринимался как второй активный канал стерео-микрофона.
                        let voice_thresh = 0.0025_f32;
                        if self.in_env_l > voice_thresh && self.in_env_r < self.in_env_l * 0.28 {
                            self.mono_mode = 1;
                        } else if self.in_env_r > voice_thresh && self.in_env_l < self.in_env_r * 0.28 {
                            self.mono_mode = 2;
                        } else if self.in_env_l > voice_thresh
                            && self.in_env_r > voice_thresh
                            && self.in_env_l.min(self.in_env_r) > self.in_env_l.max(self.in_env_r) * 0.45
                        {
                            self.mono_mode = 0;
                        }

                        let target_l2r = if self.mono_mode == 1 { 1.0_f32 } else { 0.0_f32 };
                        let target_r2l = if self.mono_mode == 2 { 1.0_f32 } else { 0.0_f32 };
                        self.mono_l2r = self.mono_blend * self.mono_l2r + (1.0 - self.mono_blend) * target_l2r;
                        self.mono_r2l = self.mono_blend * self.mono_r2l + (1.0 - self.mono_blend) * target_r2l;

                        buf[base] = raw_l * (1.0 - self.mono_r2l) + raw_r * self.mono_r2l;
                        buf[base + 1] = raw_r * (1.0 - self.mono_l2r) + raw_l * self.mono_l2r;
                    }
                }
            }

            // 1. HPF -> AI-шумоподавление (RNNoise) -> 3-полосный EQ голоса + сайдчейн де-эссера
            for ch in 0..channels {
                let mut x = buf[base + ch];
                if !x.is_finite() {
                    x = 0.0;
                }
                let flt = &mut self.ch_filters[ch];
                if self.hpf_active {
                    x = flt.hpf.process(self.c_hpf, x);
                }
                if rnn_active && ch < rnn_channels {
                    x = self.rnn[ch].process_sample(x);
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

            if pitch_active {
                for ch in 0..channels {
                    buf[base + ch] = self.pitch[ch].process(buf[base + ch], self.pitch_semitones);
                }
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

            // 5. Итоговое усиление + Делей + Реверб + Саундборд + мягкий защитный лимитер (-0.8 dBFS ceiling)
            self.smooth_input_gain += (self.input_gain_lin - self.smooth_input_gain) * self.gain_smooth_coeff;
            let total_gain = self.smooth_input_gain * self.gate_gain * comp_total;
            let sb_sample = self.soundboard.next_frame(self.sample_rate as f64);
            for ch in 0..channels {
                let mut s = buf[base + ch] * total_gain;
                if delay_active {
                    s = self.delay[ch].process(s, self.delay_mix);
                }
                if reverb_active {
                    s = self.reverb[ch].process(s, self.reverb_mix);
                }
                if let Some((sb_l, sb_r)) = sb_sample {
                    s += if ch % 2 == 0 { sb_l } else { sb_r };
                }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rnnoise_suppresses_steady_noise_and_handles_arbitrary_buffers() {
        let mut dsp = MicVoiceDsp::new(48_000.0, 2);
        let mut mic = MicSettings::default();
        mic.noise_suppression = true;
        mic.gate_threshold_db = -24.0; // отключаем гейт, чтобы проверить именно нейросеть
        mic.compressor = 0.0;
        mic.deesser = 0.0;
        mic.input_gain_db = 0.0;
        dsp.update_from_settings(&mic, true);

        // Генерируем 60 блоков по 441 фрейм (~550 мс, не кратно 480) со стабильным фоновым шумом
        let mut seed: u32 = 0x1234_5678;
        let mut input_rms_acc = 0.0_f64;
        let mut output_rms_acc = 0.0_f64;
        let mut measured_samples = 0usize;

        for block in 0..60 {
            let mut buf = vec![0.0_f32; 441 * 2];
            for s in &mut buf {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                let rnd = ((seed >> 9) as f32 / (1u32 << 23) as f32) * 2.0 - 1.0;
                *s = rnd * 0.02;
            }
            if block >= 30 {
                for &s in &buf {
                    input_rms_acc += (s as f64) * (s as f64);
                }
            }
            dsp.process_interleaved(&mut buf, 441, 2);
            assert!(buf.iter().all(|s| s.is_finite()));
            if block >= 30 {
                for &s in &buf {
                    output_rms_acc += (s as f64) * (s as f64);
                }
                measured_samples += buf.len();
            }
        }

        let in_rms = (input_rms_acc / measured_samples as f64).sqrt();
        let out_rms = (output_rms_acc / measured_samples as f64).sqrt();
        eprintln!("RNNoise test: in_rms={in_rms:.5}, out_rms={out_rms:.5}, ratio={:.3}", out_rms / in_rms);
        assert!(
            out_rms < in_rms * 0.85,
            "RNNoise должен подавлять стационарный шум: in={in_rms:.5}, out={out_rms:.5}"
        );
    }

    #[test]
    fn auto_dual_mono_centers_single_channel_interface_mic() {
        let mut dsp = MicVoiceDsp::new(44_100.0, 2);
        let mut mic = MicSettings::default();
        mic.noise_suppression = false;
        mic.gate_threshold_db = -24.0;
        mic.compressor = 0.0;
        mic.deesser = 0.0;
        mic.input_gain_db = 0.0;
        dsp.update_from_settings(&mic, true);

        // Имитируем Focusrite Analogue 1+2: голос только в левом канале (L), правый (R) пустой (0.0)
        let frames = 4410; // 100 мс
        let mut buf = vec![0.0_f32; frames * 2];
        for i in 0..frames {
            let s = (2.0 * PI * 300.0 * (i as f32) / 44_100.0).sin() * 0.25;
            buf[i * 2] = s;
            buf[i * 2 + 1] = 0.0;
        }
        dsp.process_interleaved(&mut buf, frames, 2);

        // В конце буфера оба канала (L и R) должны иметь почти одинаковый уровень
        let tail = &buf[(frames - 441) * 2..];
        let mut sum_l = 0.0_f64;
        let mut sum_r = 0.0_f64;
        for ch in tail.chunks_exact(2) {
            sum_l += (ch[0] as f64) * (ch[0] as f64);
            sum_r += (ch[1] as f64) * (ch[1] as f64);
        }
        let rms_l = (sum_l / 441.0).sqrt();
        let rms_r = (sum_r / 441.0).sqrt();
        assert!(rms_l > 0.1, "Левый канал должен содержать сигнал: {rms_l:.4}");
        assert!(
            (rms_r / rms_l) > 0.85,
            "Правый канал должен автоматически дублировать левый (L={rms_l:.4}, R={rms_r:.4})"
        );
    }

    #[test]
    fn pitch_delay_reverb_generate_clean_finite_tails() {
        let mut dsp = MicVoiceDsp::new(48_000.0, 2);
        let mut mic = MicSettings::default();
        mic.noise_suppression = false;
        mic.gate_threshold_db = -24.0;
        mic.pitch_semitones = 5.0;
        mic.delay_mix = 60.0;
        mic.reverb_mix = 65.0;
        dsp.update_from_settings(&mic, true);

        // Короткий импульс речи 100 мс, затем 400 мс тишины на входе — должны остаться хвосты делея и реверба
        let total_frames = 24_000;
        let mut buf = vec![0.0_f32; total_frames * 2];
        for i in 0..4800 {
            let s = (2.0 * PI * 220.0 * (i as f32) / 48_000.0).sin() * 0.35;
            buf[i * 2] = s;
            buf[i * 2 + 1] = s;
        }
        dsp.process_interleaved(&mut buf, total_frames, 2);

        assert!(buf.iter().all(|s| s.is_finite() && s.abs() <= 0.99));
        let tail_energy: f64 = buf[14_400 * 2..]
            .iter()
            .map(|&s| (s as f64) * (s as f64))
            .sum();
        assert!(tail_energy > 0.01, "Ожидался ненулевой хвост делея/реверба, energy={tail_energy}");
    }

    #[test]
    fn wsola_pitch_keeps_steady_voice_envelope_without_fan_wobble() {
        for semitones in [-6.0_f32, 6.0_f32] {
            let mut sh = PitchChannelState::new(48_000.0);
            let mut out = Vec::with_capacity(24_000);
            for i in 0..24_000 {
                let t = (i as f32) / 48_000.0;
                // Гармонический голосовой сигнал ~150 Гц
                let v = (2.0 * PI * 150.0 * t).sin() * 0.4
                    + (2.0 * PI * 300.0 * t).sin() * 0.25
                    + (2.0 * PI * 450.0 * t).sin() * 0.12;
                out.push(sh.process(v, semitones));
            }
            // Считаем RMS по окнам 10 мс после прогрева (0.1с..0.5с) — не должно быть провалов > 25%
            let mut rms_vals = Vec::new();
            for chunk in out[4800..].chunks_exact(480) {
                let rms = (chunk.iter().map(|s| s * s).sum::<f32>() / chunk.len() as f32).sqrt();
                rms_vals.push(rms);
            }
            let min_rms = rms_vals.iter().copied().fold(f32::INFINITY, f32::min);
            let max_rms = rms_vals.iter().copied().fold(0.0_f32, f32::max);
            assert!(
                min_rms > max_rms * 0.75,
                "Обнаружена просадка/биения при pitch={semitones}: min_rms={min_rms:.4}, max_rms={max_rms:.4}"
            );
        }
    }

    #[test]
    fn soundboard_mixes_into_silent_mic_buffer() {
        let mut dsp = MicVoiceDsp::new(48_000.0, 2);
        let mic = MicSettings::default();
        dsp.update_from_settings(&mic, true);
        let clip: Vec<f32> = (0..4800).map(|i| (i as f32 * 0.1).sin() * 0.5).collect();
        dsp.play_soundboard(&clip, clip.len(), 48_000, 1, 1.0);
        assert!(dsp.is_soundboard_playing());

        let mut buf = vec![0.0_f32; 480 * 2];
        dsp.process_interleaved(&mut buf, 480, 2);
        let peak = buf.iter().map(|s| s.abs()).fold(0.0_f32, f32::max);
        assert!(peak > 0.2, "expected soundboard signal in mic buffer, got peak={peak}");
    }

    #[test]
    fn rnnoise_works_cleanly_at_44100hz() {
        let mut rnn = RnnChannelState::new(44_100.0);
        let mut seed: u32 = 0x9E37_79B9;
        let mut in_sq = 0.0_f64;
        let mut out_sq = 0.0_f64;
        for i in 0..44_100 {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let n = ((seed >> 8) as f32 / (1u32 << 24) as f32) * 2.0 - 1.0;
            let x = n * 0.04;
            let y = rnn.process_sample(x);
            assert!(y.is_finite());
            if i >= 11_025 {
                in_sq += (x as f64) * (x as f64);
                out_sq += (y as f64) * (y as f64);
            }
        }
        assert!(
            out_sq < in_sq * 0.15,
            "Ожидалось сильное подавление шума RNNoise при 44.1 кГц (in={in_sq:.4}, out={out_sq:.4})"
        );
    }
}
