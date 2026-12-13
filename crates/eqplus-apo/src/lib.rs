use eqplus_core::ipc::{LiveDspConfig, LiveMicDspConfig, LIVE_DSP_MAGIC, LIVE_MIC_MAGIC};
use eqplus_core::EqSettings;
use eqplus_dsp::{MicVoiceDsp, MultiChannelEqDsp};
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
// Системная обработка микрофона (Capture APO: HPF + 3-Band EQ + De-Esser + FX + Gate + Comp + Limiter)
// ============================================================================

pub struct EqPlusMicApoHandle {
    dsp: MicVoiceDsp,
}

#[no_mangle]
pub extern "C" fn eqplus_mic_dsp_create(sample_rate: f32, channels: u32) -> *mut EqPlusMicApoHandle {
    let res = catch_unwind(|| {
        let dsp = MicVoiceDsp::new(sample_rate, channels.clamp(1, 8) as usize);
        Box::into_raw(Box::new(EqPlusMicApoHandle { dsp }))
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
            (*handle).dsp.update(&cfg);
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
        (*handle).dsp.process_interleaved(slice, frames as usize, channels as usize);
    }));
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_mic_sb_play(
    handle: *mut EqPlusMicApoHandle,
    samples: *const f32,
    frame_count: u32,
    sample_rate: u32,
    channels: u32,
    gain: f32,
) {
    if handle.is_null() || samples.is_null() || frame_count == 0 || channels == 0 {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let ch = (channels as usize).clamp(1, 2);
        let total = (frame_count as usize).saturating_mul(ch);
        let slice = std::slice::from_raw_parts(samples, total);
        (*handle)
            .dsp
            .play_soundboard(slice, frame_count as usize, sample_rate, ch, gain);
    }));
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_mic_sb_stop(handle: *mut EqPlusMicApoHandle) {
    if handle.is_null() {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| {
        (*handle).dsp.stop_soundboard();
    }));
}

#[no_mangle]
pub unsafe extern "C" fn eqplus_mic_sb_is_playing(handle: *mut EqPlusMicApoHandle) -> u32 {
    if handle.is_null() {
        return 0;
    }
    catch_unwind(AssertUnwindSafe(|| u32::from((*handle).dsp.is_soundboard_playing()))).unwrap_or(0)
}
