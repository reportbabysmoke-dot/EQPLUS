pub mod apo_bridge;
pub mod apo_installer;
pub mod soundboard;

#[cfg(windows)]
mod windows_backend;
#[cfg(windows)]
use windows_backend as platform;

#[cfg(not(windows))]
mod unix_backend;
#[cfg(not(windows))]
use unix_backend as platform;

use eqplus_core::ipc::{write_live_dsp_config, write_live_mic_dsp_config};
use eqplus_core::{
    AudioDeviceInfo, EqSettings, InputDeviceInfo, MicSettings, MixerChannelInfo, TelemetrySnapshot,
};
use eqplus_dsp::MicVoiceDsp;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MicVoiceTestStatus {
    /// "idle" | "recording" | "playing"
    pub state: String,
    pub has_recording: bool,
    pub progress: f32,
    pub duration_sec: f32,
    pub error: Option<String>,
}

#[derive(Default)]
struct VoiceTestClip {
    samples: Vec<f32>,
    sample_rate: u32,
    processed_by_apo: bool,
}

struct VoiceTestState {
    mode: String,
    clip: VoiceTestClip,
    error: Option<String>,
}

impl Default for VoiceTestState {
    fn default() -> Self {
        Self {
            mode: "idle".to_string(),
            clip: VoiceTestClip::default(),
            error: None,
        }
    }
}

pub fn backend_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows-wasapi"
    }
    #[cfg(target_os = "linux")]
    {
        "linux-pipewire"
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        "unsupported"
    }
}

pub fn probe_silent_stream(device_id: &str) {
    #[cfg(windows)]
    windows_backend::probe_silent_stream(device_id);
    #[cfg(not(windows))]
    let _ = device_id;
}

pub fn probe_silent_mic_stream(device_id: &str) {
    #[cfg(windows)]
    windows_backend::probe_silent_mic_stream(device_id);
    #[cfg(not(windows))]
    let _ = device_id;
}

/// Потокобезопасный дескриптор живого аудиодвижка EQPLUS, разделяемый с командами Tauri.
pub struct AudioEngine {
    settings: Arc<Mutex<EqSettings>>,
    selected_device: Arc<Mutex<String>>,
    mic_settings: Arc<Mutex<MicSettings>>,
    mic_capture_active: Arc<AtomicBool>,
    telemetry: Arc<Mutex<TelemetrySnapshot>>,
    test_sound_running: Arc<AtomicBool>,
    voice_test: Arc<Mutex<VoiceTestState>>,
    voice_test_progress: Arc<Mutex<f32>>,
    voice_test_cancel: Arc<AtomicBool>,
}

impl AudioEngine {
    pub fn start(
        initial_settings: EqSettings,
        initial_device_id: String,
        initial_mic: MicSettings,
    ) -> Self {
        let _ = write_live_mic_dsp_config(&initial_mic, true);
        let settings = Arc::new(Mutex::new(initial_settings.clamped()));
        let selected_device = Arc::new(Mutex::new(initial_device_id));
        let mic_settings = Arc::new(Mutex::new(initial_mic));
        let mic_capture_active = Arc::new(AtomicBool::new(false));
        let telemetry = Arc::new(Mutex::new(TelemetrySnapshot::default()));
        let test_sound_running = Arc::new(AtomicBool::new(false));
        let voice_test = Arc::new(Mutex::new(VoiceTestState::default()));
        let voice_test_progress = Arc::new(Mutex::new(0.0));
        let voice_test_cancel = Arc::new(AtomicBool::new(false));

        platform::spawn_engine_thread(
            Arc::clone(&settings),
            Arc::clone(&selected_device),
            Arc::clone(&mic_settings),
            Arc::clone(&mic_capture_active),
            Arc::clone(&telemetry),
        );

        Self {
            settings,
            selected_device,
            mic_settings,
            mic_capture_active,
            telemetry,
            test_sound_running,
            voice_test,
            voice_test_progress,
            voice_test_cancel,
        }
    }

    pub fn set_mic_capture_active(&self, active: bool) {
        self.mic_capture_active.store(active, Ordering::Relaxed);
    }

    pub fn detect_streaming_software(&self) -> Option<String> {
        #[cfg(windows)]
        {
            windows_backend::detect_streaming_software()
        }
        #[cfg(not(windows))]
        {
            unix_backend::detect_streaming_software()
        }
    }

    pub fn get_mic_mute(&self) -> bool {
        let dev_id = self
            .mic_settings
            .lock()
            .map(|g| g.device_id.clone())
            .unwrap_or_default();
        #[cfg(windows)]
        {
            windows_backend::get_mic_mute(&dev_id)
        }
        #[cfg(not(windows))]
        {
            unix_backend::get_mic_mute(&dev_id)
        }
    }

    pub fn set_mic_mute(&self, muted: bool) -> Result<(), String> {
        let dev_id = self
            .mic_settings
            .lock()
            .map(|g| g.device_id.clone())
            .unwrap_or_default();
        #[cfg(windows)]
        {
            windows_backend::set_mic_mute(&dev_id, muted)
        }
        #[cfg(not(windows))]
        {
            unix_backend::set_mic_mute(&dev_id, muted)
        }
    }

    pub fn update_eq(&self, next: EqSettings) -> EqSettings {
        let clamped = next.clamped();
        if let Ok(mut guard) = self.settings.lock() {
            *guard = clamped.clone();
        }
        let _ = write_live_dsp_config(&clamped);
        apo_bridge::sync_apo_config(&clamped);
        #[cfg(not(windows))]
        unix_backend::update_live_eq(&clamped);
        clamped
    }

    pub fn shutdown(&self) {
        #[cfg(not(windows))]
        unix_backend::shutdown_pipewire_eq();
    }

    fn effective_device_id(&self) -> String {
        let dev = self
            .selected_device
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        let devices = platform::list_output_devices();
        if !dev.is_empty() && devices.iter().any(|d| d.id == dev) {
            return dev;
        }
        if let Some(default_dev) = devices.iter().find(|d| d.is_default) {
            return default_dev.id.clone();
        }
        devices
            .into_iter()
            .next()
            .map(|d| d.id)
            .unwrap_or(dev)
    }

    pub fn native_apo_status(&self) -> apo_installer::NativeApoStatus {
        let dev = self.effective_device_id();
        apo_installer::get_native_apo_status(&dev)
    }

    pub fn install_native_apo(&self, mode: &str) -> Result<String, String> {
        let dev = self.effective_device_id();
        let settings = self
            .settings
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        apo_installer::install_native_apo(&dev, &settings, mode)
    }

    pub fn uninstall_native_apo(&self) -> Result<String, String> {
        apo_installer::uninstall_native_apo()
    }

    pub fn set_output_device(&self, device_id: String) {
        #[cfg(windows)]
        {
            let _ = windows_backend::set_default_output_device(&device_id);
        }
        #[cfg(not(windows))]
        {
            let _ = unix_backend::set_default_output_device(&device_id);
        }
        if let Ok(mut guard) = self.selected_device.lock() {
            *guard = device_id;
        }
    }

    pub fn list_running_processes(&self) -> Vec<String> {
        platform::list_running_processes()
    }

    pub fn get_device_battery(&self, device_name: &str, device_driver: &str) -> Option<u8> {
        #[cfg(windows)]
        {
            windows_backend::get_bluetooth_battery(device_name, device_driver)
        }
        #[cfg(not(windows))]
        {
            let _ = (device_name, device_driver);
            None
        }
    }

    pub fn mic_apo_status(&self) -> apo_installer::NativeApoStatus {
        let dev = self.effective_mic_device_id();
        apo_installer::get_mic_apo_status(&dev)
    }

    pub fn install_mic_apo(&self) -> Result<String, String> {
        let dev = self.effective_mic_device_id();
        let mic = self
            .mic_settings
            .lock()
            .map(|m| m.clone())
            .unwrap_or_default();
        apo_installer::install_mic_apo(&dev, &mic)
    }

    pub fn uninstall_mic_apo(&self) -> Result<String, String> {
        apo_installer::uninstall_mic_apo()
    }

    fn effective_mic_device_id(&self) -> String {
        let dev = self
            .mic_settings
            .lock()
            .map(|m| m.device_id.clone())
            .unwrap_or_default();
        let devices = platform::list_input_devices();
        if !dev.is_empty() && devices.iter().any(|d| d.id == dev) {
            return dev;
        }
        if let Some(default_dev) = devices.iter().find(|d| d.is_default) {
            return default_dev.id.clone();
        }
        devices
            .into_iter()
            .next()
            .map(|d| d.id)
            .unwrap_or(dev)
    }

    pub fn update_mic_settings(&self, next: MicSettings) {
        if let Ok(mut guard) = self.mic_settings.lock() {
            *guard = next.clone();
        }
        let _ = write_live_mic_dsp_config(&next, true);
        #[cfg(not(windows))]
        unix_backend::update_live_mic(&next);
    }

    pub fn toggle_test_sound(&self) -> bool {
        let currently = self.test_sound_running.load(Ordering::SeqCst);
        if currently {
            self.test_sound_running.store(false, Ordering::SeqCst);
            false
        } else {
            self.test_sound_running.store(true, Ordering::SeqCst);
            platform::spawn_test_sound_thread(
                Arc::clone(&self.settings),
                Arc::clone(&self.selected_device),
                Arc::clone(&self.test_sound_running),
            );
            true
        }
    }

    pub fn telemetry(&self) -> TelemetrySnapshot {
        self.telemetry
            .lock()
            .map(|t| t.clone())
            .unwrap_or_default()
    }

    pub fn list_output_devices(&self) -> Vec<AudioDeviceInfo> {
        platform::list_output_devices()
    }

    pub fn list_input_devices(&self) -> Vec<InputDeviceInfo> {
        platform::list_input_devices()
    }

    pub fn list_mixer_channels(&self) -> Vec<MixerChannelInfo> {
        let dev = self.selected_device.lock().ok().map(|s| s.clone());
        platform::list_mixer_channels(dev.as_deref())
    }

    pub fn set_mixer_channel(&self, channel_id: &str, volume: u8, muted: bool) -> Result<(), String> {
        let dev = self.selected_device.lock().ok().map(|s| s.clone());
        platform::set_mixer_channel(dev.as_deref(), channel_id, volume, muted)
    }

    pub fn get_master_volume(&self) -> (u8, bool) {
        let dev = self.selected_device.lock().ok().map(|s| s.clone());
        platform::get_master_volume(dev.as_deref())
    }

    pub fn set_master_volume(&self, volume: u8, muted: bool) -> Result<(), String> {
        let dev = self.selected_device.lock().ok().map(|s| s.clone());
        platform::set_master_volume(dev.as_deref(), volume, muted)
    }

    pub fn set_master_balance(&self, balance: f32) -> Result<(), String> {
        let dev = self.selected_device.lock().ok().map(|s| s.clone());
        platform::set_master_balance(dev.as_deref(), balance)
    }

    pub fn mic_voice_test_status(&self) -> MicVoiceTestStatus {
        let progress = self.voice_test_progress.lock().map(|p| *p).unwrap_or(0.0);
        if let Ok(st) = self.voice_test.lock() {
            let frames = st.clip.samples.len() / 2;
            let dur = if st.clip.sample_rate > 0 {
                frames as f32 / st.clip.sample_rate as f32
            } else {
                0.0
            };
            MicVoiceTestStatus {
                state: st.mode.clone(),
                has_recording: frames > 1000,
                progress,
                duration_sec: dur,
                error: st.error.clone(),
            }
        } else {
            MicVoiceTestStatus {
                state: "idle".into(),
                has_recording: false,
                progress: 0.0,
                duration_sec: 0.0,
                error: None,
            }
        }
    }

    pub fn stop_mic_voice_test(&self) {
        self.voice_test_cancel.store(true, Ordering::SeqCst);
        if let Ok(mut st) = self.voice_test.lock() {
            st.mode = "idle".into();
        }
        if let Ok(mut p) = self.voice_test_progress.lock() {
            *p = 0.0;
        }
    }

    pub fn start_mic_voice_test(&self) -> Result<(), String> {
        self.stop_mic_voice_test();
        std::thread::sleep(std::time::Duration::from_millis(30));

        let cancel = Arc::clone(&self.voice_test_cancel);
        cancel.store(false, Ordering::SeqCst);
        let progress = Arc::clone(&self.voice_test_progress);
        if let Ok(mut p) = progress.lock() {
            *p = 0.0;
        }
        if let Ok(mut st) = self.voice_test.lock() {
            st.mode = "recording".into();
            st.error = None;
        }

        let mic_id = self.effective_mic_device_id();
        let out_id = self.selected_device.lock().map(|s| s.clone()).unwrap_or_default();
        let mic_settings = Arc::clone(&self.mic_settings);
        let voice_test = Arc::clone(&self.voice_test);
        let apo_live = apo_installer::get_mic_apo_status(&mic_id).processing_live;

        std::thread::Builder::new()
            .name("eqplus-mic-voice-test".into())
            .spawn(move || {
                match platform::capture_mic_voice_clip(&mic_id, 5.0, &cancel, &progress) {
                    Ok((samples, sr)) => {
                        let has_audio = samples.len() >= 2000;
                        if let Ok(mut st) = voice_test.lock() {
                            if has_audio {
                                st.clip = VoiceTestClip {
                                    samples: samples.clone(),
                                    sample_rate: sr,
                                    processed_by_apo: apo_live,
                                };
                            }
                            st.mode = if has_audio && !cancel.load(Ordering::Relaxed) {
                                "playing".into()
                            } else {
                                "idle".into()
                            };
                        }
                        if has_audio && !cancel.load(Ordering::Relaxed) {
                            if let Ok(mut p) = progress.lock() {
                                *p = 0.0;
                            }
                            let mut play_buf = samples;
                            if !apo_live {
                                let cur_mic = mic_settings.lock().map(|m| m.clone()).unwrap_or_default();
                                let mut dsp = MicVoiceDsp::new(sr as f32, 2);
                                dsp.update_from_settings(&cur_mic, true);
                                let frames = play_buf.len() / 2;
                                dsp.process_interleaved(&mut play_buf, frames, 2);
                            }
                            let _ = platform::play_stereo_clip(&out_id, &play_buf, sr, &cancel, &progress);
                        }
                        if let Ok(mut st) = voice_test.lock() {
                            st.mode = "idle".into();
                        }
                        if let Ok(mut p) = progress.lock() {
                            *p = 0.0;
                        }
                    }
                    Err(err) => {
                        if let Ok(mut st) = voice_test.lock() {
                            st.mode = "idle".into();
                            st.error = Some(err);
                        }
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn play_mic_voice_test(&self) -> Result<(), String> {
        self.stop_mic_voice_test();
        std::thread::sleep(std::time::Duration::from_millis(30));

        let (mut samples, sr, processed_by_apo) = {
            let st = self.voice_test.lock().map_err(|e| e.to_string())?;
            if st.clip.samples.len() < 2000 {
                return Err("Сначала запишите короткую пробу голоса.".into());
            }
            (
                st.clip.samples.clone(),
                st.clip.sample_rate,
                st.clip.processed_by_apo,
            )
        };

        let cancel = Arc::clone(&self.voice_test_cancel);
        cancel.store(false, Ordering::SeqCst);
        let progress = Arc::clone(&self.voice_test_progress);
        if let Ok(mut p) = progress.lock() {
            *p = 0.0;
        }
        if let Ok(mut st) = self.voice_test.lock() {
            st.mode = "playing".into();
            st.error = None;
        }

        let out_id = self.selected_device.lock().map(|s| s.clone()).unwrap_or_default();
        let cur_mic = self.mic_settings.lock().map(|m| m.clone()).unwrap_or_default();
        let voice_test = Arc::clone(&self.voice_test);

        std::thread::Builder::new()
            .name("eqplus-mic-voice-replay".into())
            .spawn(move || {
                if !processed_by_apo {
                    let mut dsp = MicVoiceDsp::new(sr as f32, 2);
                    dsp.update_from_settings(&cur_mic, true);
                    let frames = samples.len() / 2;
                    dsp.process_interleaved(&mut samples, frames, 2);
                }
                if let Err(err) = platform::play_stereo_clip(&out_id, &samples, sr, &cancel, &progress) {
                    if let Ok(mut st) = voice_test.lock() {
                        st.error = Some(err);
                    }
                }
                if let Ok(mut st) = voice_test.lock() {
                    st.mode = "idle".into();
                }
                if let Ok(mut p) = progress.lock() {
                    *p = 0.0;
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}
