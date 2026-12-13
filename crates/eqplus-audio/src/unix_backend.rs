use eqplus_core::{
    AudioDeviceInfo, DeviceKind, EqSettings, InputDeviceInfo, MicSettings, MixerChannelInfo,
    TelemetrySnapshot, BAND_FREQS,
};
use eqplus_dsp::{linear_to_dbfs, MultiChannelEqDsp, SpectrumAnalyzerDsp};
use serde_json::Value;
use std::collections::BTreeSet;
use std::f32::consts::PI;
use std::fs;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

const EQPLUS_SINK_NAME: &str = "eqplus_sink";
const EQPLUS_PLAYBACK_NAME: &str = "eqplus_playback";
const EQPLUS_MIC_SOURCE_NAME: &str = "eqplus_mic";
const EQPLUS_MIC_CAPTURE_NAME: &str = "eqplus_mic_capture";

#[derive(Default)]
struct LinuxAudioState {
    child: Option<Child>,
    target_sink: Option<String>,
    cached_node_id: Option<u32>,
    mic_child: Option<Child>,
    target_source: Option<String>,
    cached_mic_node_id: Option<u32>,
    last_master_vol: u8,
    last_master_muted: bool,
    last_balance: f32,
    last_settings: EqSettings,
    last_mic_settings: MicSettings,
}

fn state() -> &'static Mutex<LinuxAudioState> {
    static STATE: OnceLock<Mutex<LinuxAudioState>> = OnceLock::new();
    STATE.get_or_init(|| {
        Mutex::new(LinuxAudioState {
            last_master_vol: 100,
            ..LinuxAudioState::default()
        })
    })
}

fn pipewire_conf_path() -> PathBuf {
    eqplus_core::settings_dir()
        .unwrap_or_else(eqplus_core::app_temp_dir)
        .join("pipewire-eq.conf")
}

fn pipewire_enabled_marker() -> PathBuf {
    eqplus_core::settings_dir()
        .unwrap_or_else(eqplus_core::app_temp_dir)
        .join("pipewire_eq_enabled")
}

fn run_stdout(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn run_ok(program: &str, args: &[&str]) -> bool {
    Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn pactl_json(args: &[&str]) -> Option<Value> {
    let mut full = Vec::with_capacity(args.len() + 2);
    full.push("-f");
    full.push("json");
    full.extend_from_slice(args);
    let text = run_stdout("pactl", &full)?;
    serde_json::from_str(&text).ok()
}

fn parse_sample_spec(spec: &str) -> (u32, u16, String) {
    let mut sample_rate = 48_000u32;
    let mut channels = 2u16;
    let mut bits = 32u32;

    for token in spec.split_whitespace() {
        let low = token.to_ascii_lowercase();
        if let Some(hz) = low.strip_suffix("hz") {
            if let Ok(sr) = hz.parse::<u32>() {
                sample_rate = sr;
            }
        } else if let Some(ch) = low.strip_suffix("ch") {
            if let Ok(c) = ch.parse::<u16>() {
                channels = c;
            }
        } else if low.contains("16") {
            bits = 16;
        } else if low.contains("24") {
            bits = 24;
        } else if low.contains("32") {
            bits = 32;
        }
    }

    let khz = if sample_rate % 1000 == 0 {
        format!("{}", sample_rate / 1000)
    } else {
        format!("{:.1}", sample_rate as f32 / 1000.0)
    };
    let fmt = format!("{khz} kHz · {bits}-bit");
    (sample_rate, channels, fmt)
}

fn infer_device_kind(name: &str, desc: &str, active_port: &str, icon_name: &str, bus: &str) -> DeviceKind {
    let combined = format!("{name} {desc} {active_port} {icon_name} {bus}").to_ascii_lowercase();
    if combined.contains("bluez") || combined.contains("bluetooth") {
        DeviceKind::Bluetooth
    } else if combined.contains("headphone") || combined.contains("headset") || combined.contains("earphone") {
        DeviceKind::Headphones
    } else if combined.contains("hdmi") || combined.contains("displayport") || combined.contains("monitor") {
        DeviceKind::Display
    } else {
        DeviceKind::Speakers
    }
}

fn infer_icon_hint(name: &str, binary: &str) -> String {
    let low = format!("{name} {binary}").to_ascii_lowercase();
    if ["firefox", "chrome", "chromium", "brave", "vivaldi", "opera", "edge", "zen", "librewolf"]
        .iter()
        .any(|k| low.contains(k))
    {
        "browser".into()
    } else if ["discord", "vesktop", "telegram", "ayugram", "kotatogram", "teams", "slack", "element", "signal"]
        .iter()
        .any(|k| low.contains(k))
    {
        "chat".into()
    } else if ["spotify", "vlc", "mpv", "rhythmbox", "clementine", "strawberry", "audacious", "amberol"]
        .iter()
        .any(|k| low.contains(k))
    {
        "music".into()
    } else if ["steam", "wine", "proton", "lutris", "heroic", "cs2", "dota", "gamescope"]
        .iter()
        .any(|k| low.contains(k))
    {
        "game".into()
    } else {
        "app".into()
    }
}

fn parse_volume_percent(vol_obj: &Value) -> u8 {
    let Some(map) = vol_obj.as_object() else {
        return 100;
    };
    let mut max_pct = 0u32;
    let mut found = false;
    for ch in map.values() {
        if let Some(pct_str) = ch.get("value_percent").and_then(|v| v.as_str()) {
            let digits = pct_str.trim().trim_end_matches('%');
            if let Ok(pct) = digits.parse::<u32>() {
                max_pct = max_pct.max(pct);
                found = true;
            }
        }
    }
    if found {
        max_pct.min(200) as u8
    } else {
        100
    }
}

fn current_default_sink() -> Option<String> {
    run_stdout("pactl", &["get-default-sink"]).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn current_default_source() -> Option<String> {
    run_stdout("pactl", &["get-default-source"]).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

pub fn list_output_devices() -> Vec<AudioDeviceInfo> {
    let default_sink = current_default_sink().unwrap_or_default();
    let preferred_hw = state()
        .lock()
        .ok()
        .and_then(|s| s.target_sink.clone())
        .unwrap_or_default();

    let mut devices = Vec::new();
    if let Some(Value::Array(sinks)) = pactl_json(&["list", "sinks"]) {
        for sink in sinks {
            let name = sink.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if name.is_empty() || name == EQPLUS_SINK_NAME {
                continue;
            }
            let props = sink.get("properties").and_then(|v| v.as_object());
            let desc = sink
                .get("description")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .or_else(|| props.and_then(|p| p.get("node.description")).and_then(|v| v.as_str()))
                .unwrap_or(&name)
                .to_string();
            let driver = props
                .and_then(|p| p.get("device.product.name").or_else(|| p.get("device.vendor.name")))
                .and_then(|v| v.as_str())
                .or_else(|| sink.get("driver").and_then(|v| v.as_str()))
                .unwrap_or("PipeWire Audio")
                .to_string();
            let spec = sink
                .get("sample_specification")
                .and_then(|v| v.as_str())
                .unwrap_or("float32le 2ch 48000Hz");
            let active_port = sink.get("active_port").and_then(|v| v.as_str()).unwrap_or("");
            let icon_name = props
                .and_then(|p| p.get("device.icon_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let bus = props
                .and_then(|p| p.get("device.bus"))
                .and_then(|v| v.as_str())
                .unwrap_or("");

            let (sample_rate, channels, format) = parse_sample_spec(spec);
            let kind = infer_device_kind(&name, &desc, active_port, icon_name, bus);
            let is_default = if default_sink == EQPLUS_SINK_NAME {
                !preferred_hw.is_empty() && name == preferred_hw
            } else {
                name == default_sink
            };

            devices.push(AudioDeviceInfo {
                id: name,
                name: desc,
                driver,
                format,
                kind,
                is_default,
                sample_rate,
                channels,
            });
        }
    }

    if devices.is_empty() {
        devices.push(AudioDeviceInfo {
            id: "@DEFAULT_SINK@".into(),
            name: "Default Output".into(),
            driver: "PipeWire Audio".into(),
            format: "48 kHz · 32-bit".into(),
            kind: DeviceKind::Speakers,
            is_default: true,
            sample_rate: 48_000,
            channels: 2,
        });
    } else if !devices.iter().any(|d| d.is_default) {
        devices[0].is_default = true;
    }

    devices
}

pub fn list_input_devices() -> Vec<InputDeviceInfo> {
    let default_source = current_default_source().unwrap_or_default();
    let mut devices = Vec::new();

    if let Some(Value::Array(sources)) = pactl_json(&["list", "sources"]) {
        for src in sources {
            let name = src.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if name.is_empty() || name.ends_with(".monitor") || name == EQPLUS_MIC_SOURCE_NAME {
                continue;
            }
            if src.get("monitor_of_sink").and_then(|v| v.as_str()).is_some() {
                continue;
            }
            let desc = src
                .get("description")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&name)
                .to_string();
            let spec = src
                .get("sample_specification")
                .and_then(|v| v.as_str())
                .unwrap_or("s16le 2ch 48000Hz");
            let (_, _, format) = parse_sample_spec(spec);
            let is_default = name == default_source;

            devices.push(InputDeviceInfo {
                id: name,
                name: desc,
                format,
                is_default,
            });
        }
    }

    if devices.is_empty() {
        devices.push(InputDeviceInfo {
            id: "@DEFAULT_SOURCE@".into(),
            name: "Default Microphone".into(),
            format: "48 kHz · 24-bit".into(),
            is_default: true,
        });
    } else if !devices.iter().any(|d| d.is_default) {
        devices[0].is_default = true;
    }

    devices
}

pub fn set_default_output_device(device_id: &str) -> Result<(), String> {
    if device_id.is_empty() || device_id == EQPLUS_SINK_NAME {
        return Ok(());
    }
    let (eq_running, settings_copy) = {
        let mut st = state().lock().map_err(|e| e.to_string())?;
        st.target_sink = Some(device_id.to_string());
        (is_child_alive(&mut st.child), st.last_settings.clone())
    };

    if eq_running {
        let _ = install_pipewire_eq(device_id, &settings_copy);
    } else if !run_ok("pactl", &["set-default-sink", device_id]) {
        return Err(format!("Не удалось выбрать устройство вывода {device_id}"));
    }
    Ok(())
}

pub fn list_mixer_channels(_device_id: Option<&str>) -> Vec<MixerChannelInfo> {
    let mut channels = Vec::new();
    let Some(Value::Array(inputs)) = pactl_json(&["list", "sink-inputs"]) else {
        return channels;
    };

    for inp in inputs {
        let Some(index) = inp.get("index").and_then(|v| v.as_u64()) else {
            continue;
        };
        let props = inp.get("properties").and_then(|v| v.as_object());
        let node_name = props
            .and_then(|p| p.get("node.name"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if node_name == EQPLUS_PLAYBACK_NAME {
            continue;
        }

        let app_name = props
            .and_then(|p| {
                p.get("application.name")
                    .or_else(|| p.get("media.name"))
                    .or_else(|| p.get("application.process.binary"))
            })
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("Application")
            .to_string();
        let binary = props
            .and_then(|p| p.get("application.process.binary"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let pid = props
            .and_then(|p| p.get("application.process.id"))
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(0);
        let volume = inp.get("volume").map(parse_volume_percent).unwrap_or(100);
        let muted = inp.get("mute").and_then(|v| v.as_bool()).unwrap_or(false);
        let icon_hint = infer_icon_hint(&app_name, binary);

        channels.push(MixerChannelInfo {
            id: index.to_string(),
            pid,
            name: app_name,
            icon_hint,
            icon_data_url: None,
            volume,
            muted,
            peak_left_db: -60.0,
            peak_right_db: -60.0,
        });
    }

    channels
}

fn resolve_volume_sink(device_id: Option<&str>) -> String {
    if let Some(id) = device_id.filter(|s| !s.is_empty() && *s != EQPLUS_SINK_NAME) {
        return id.to_string();
    }
    if let Ok(st) = state().lock() {
        if let Some(ref hw) = st.target_sink {
            return hw.clone();
        }
    }
    if let Some(def) = current_default_sink() {
        if def != EQPLUS_SINK_NAME {
            return def;
        }
    }
    "@DEFAULT_SINK@".to_string()
}

pub fn get_master_volume(device_id: Option<&str>) -> (u8, bool) {
    let target = resolve_volume_sink(device_id);
    if let Some(Value::Array(sinks)) = pactl_json(&["list", "sinks"]) {
        let found = if target == "@DEFAULT_SINK@" {
            let def = current_default_sink().unwrap_or_default();
            sinks
                .iter()
                .find(|s| s.get("name").and_then(|v| v.as_str()) == Some(def.as_str()))
                .or_else(|| sinks.first())
        } else {
            sinks
                .iter()
                .find(|s| s.get("name").and_then(|v| v.as_str()) == Some(target.as_str()))
        };
        if let Some(sink) = found {
            let vol = sink.get("volume").map(parse_volume_percent).unwrap_or(100).min(100);
            let muted = sink.get("mute").and_then(|v| v.as_bool()).unwrap_or(false);
            if let Ok(mut st) = state().lock() {
                st.last_master_vol = vol;
                st.last_master_muted = muted;
            }
            return (vol, muted);
        }
    }
    state()
        .lock()
        .map(|s| (s.last_master_vol, s.last_master_muted))
        .unwrap_or((100, false))
}

fn apply_sink_volume_lr(sink: &str, volume: u8, balance: f32) -> Result<(), String> {
    let vol = volume.min(100) as f32;
    let bal = balance.clamp(-100.0, 100.0);
    let left_scale = if bal > 0.0 { (100.0 - bal) / 100.0 } else { 1.0 };
    let right_scale = if bal < 0.0 { (100.0 + bal) / 100.0 } else { 1.0 };
    let l_pct = format!("{}%", (vol * left_scale).round().clamp(0.0, 100.0) as u32);
    let r_pct = format!("{}%", (vol * right_scale).round().clamp(0.0, 100.0) as u32);

    if run_ok("pactl", &["set-sink-volume", sink, &l_pct, &r_pct]) {
        Ok(())
    } else if run_ok("pactl", &["set-sink-volume", sink, &format!("{}%", volume.min(100))]) {
        Ok(())
    } else {
        Err(format!("pactl set-sink-volume failed for {sink}"))
    }
}

pub fn set_master_volume(device_id: Option<&str>, volume: u8, muted: bool) -> Result<(), String> {
    let target = resolve_volume_sink(device_id);
    let balance = {
        let mut st = state().lock().map_err(|e| e.to_string())?;
        st.last_master_vol = volume.min(100);
        st.last_master_muted = muted;
        st.last_balance
    };
    let _ = run_ok("pactl", &["set-sink-mute", &target, if muted { "1" } else { "0" }]);
    apply_sink_volume_lr(&target, volume, balance)
}

pub fn set_master_balance(device_id: Option<&str>, balance: f32) -> Result<(), String> {
    let target = resolve_volume_sink(device_id);
    let clamped = balance.clamp(-100.0, 100.0);
    let vol = {
        let mut st = state().lock().map_err(|e| e.to_string())?;
        st.last_balance = clamped;
        st.last_master_vol
    };
    apply_sink_volume_lr(&target, vol, clamped)
}

pub fn set_mixer_channel(
    _device_id: Option<&str>,
    channel_id: &str,
    volume: u8,
    muted: bool,
) -> Result<(), String> {
    let vol_arg = format!("{}%", volume.min(200));
    let _ = run_ok(
        "pactl",
        &["set-sink-input-mute", channel_id, if muted { "1" } else { "0" }],
    );
    if run_ok("pactl", &["set-sink-input-volume", channel_id, &vol_arg]) {
        Ok(())
    } else {
        Err(format!("pactl set-sink-input-volume failed for #{channel_id}"))
    }
}

pub fn get_mic_mute(device_id: &str) -> bool {
    let src = if device_id.is_empty() { "@DEFAULT_SOURCE@" } else { device_id };
    run_stdout("pactl", &["get-source-mute", src])
        .map(|out| out.to_ascii_lowercase().contains("yes"))
        .unwrap_or(false)
}

pub fn set_mic_mute(device_id: &str, muted: bool) -> Result<(), String> {
    let src = if device_id.is_empty() { "@DEFAULT_SOURCE@" } else { device_id };
    if run_ok("pactl", &["set-source-mute", src, if muted { "1" } else { "0" }]) {
        Ok(())
    } else {
        Err(format!("pactl set-source-mute failed for {src}"))
    }
}

pub fn detect_streaming_software() -> Option<String> {
    let entries = fs::read_dir("/proc").ok()?;
    for entry in entries.flatten() {
        let fname = entry.file_name();
        let Some(pid_str) = fname.to_str() else {
            continue;
        };
        if !pid_str.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let Ok(comm) = fs::read_to_string(entry.path().join("comm")) else {
            continue;
        };
        let low = comm.trim().to_ascii_lowercase();
        if low == "obs" || low == "obs-studio" {
            return Some("OBS Studio".into());
        }
        if low.contains("streamlabs") {
            return Some("Streamlabs".into());
        }
        if low.contains("twitchstudio") {
            return Some("Twitch Studio".into());
        }
    }
    None
}

pub fn list_running_processes() -> Vec<String> {
    let mut set = BTreeSet::new();
    let Ok(entries) = fs::read_dir("/proc") else {
        return Vec::new();
    };
    for entry in entries.flatten() {
        let fname = entry.file_name();
        let Some(pid_str) = fname.to_str() else {
            continue;
        };
        if !pid_str.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        if let Ok(comm) = fs::read_to_string(entry.path().join("comm")) {
            let low = comm.trim().to_ascii_lowercase();
            if !low.is_empty() {
                set.insert(low);
            }
        }
    }
    set.into_iter().collect()
}

fn is_child_alive(child: &mut Option<Child>) -> bool {
    if let Some(ref mut c) = child {
        match c.try_wait() {
            Ok(None) => return true,
            _ => {
                *child = None;
                return false;
            }
        }
    }
    false
}

fn build_pipewire_eq_config(target_sink: Option<&str>, settings: &EqSettings) -> String {
    let s = settings.clamped();
    let gain_or_zero = |g: f32| if s.enabled { g } else { 0.0 };

    let mut nodes = String::new();
    nodes.push_str(&format!(
        r#"                        {{
                            type  = builtin
                            name  = eq_bass
                            label = bq_lowshelf
                            control = {{ "Freq" = 85.0 "Q" = 0.707 "Gain" = {:.2} }}
                        }}
                        {{
                            type  = builtin
                            name  = eq_clarity
                            label = bq_peaking
                            control = {{ "Freq" = 3200.0 "Q" = 1.0 "Gain" = {:.2} }}
                        }}
                        {{
                            type  = builtin
                            name  = eq_treble
                            label = bq_highshelf
                            control = {{ "Freq" = 10000.0 "Q" = 0.707 "Gain" = {:.2} }}
                        }}
"#,
        gain_or_zero(s.bass),
        gain_or_zero(s.clarity),
        gain_or_zero(s.treble),
    ));

    for (i, freq) in BAND_FREQS.iter().enumerate() {
        nodes.push_str(&format!(
            r#"                        {{
                            type  = builtin
                            name  = eq_b{i}
                            label = bq_peaking
                            control = {{ "Freq" = {freq:.1} "Q" = 1.41 "Gain" = {:.2} }}
                        }}
"#,
            gain_or_zero(s.bands[i]),
        ));
    }

    let chain_names = [
        "eq_bass",
        "eq_clarity",
        "eq_treble",
        "eq_b0",
        "eq_b1",
        "eq_b2",
        "eq_b3",
        "eq_b4",
        "eq_b5",
        "eq_b6",
        "eq_b7",
        "eq_b8",
        "eq_b9",
    ];
    let mut links = String::new();
    for pair in chain_names.windows(2) {
        links.push_str(&format!(
            "                        {{ output = \"{}:Out\" input = \"{}:In\" }}\n",
            pair[0], pair[1]
        ));
    }

    let target_prop = target_sink
        .filter(|t| !t.is_empty() && *t != "@DEFAULT_SINK@" && *t != EQPLUS_SINK_NAME)
        .map(|t| format!("                    target.object = \"{}\"\n", t.replace('"', "")))
        .unwrap_or_default();

    format!(
        r#"context.properties = {{
    log.level = 0
}}

context.spa-libs = {{
    audio.convert.* = audioconvert/libspa-audioconvert
    support.*       = support/libspa-support
}}

context.modules = [
    {{ name = libpipewire-module-rt
        flags = [ ifexists nofail ]
    }}
    {{ name = libpipewire-module-protocol-native }}
    {{ name = libpipewire-module-client-node }}
    {{ name = libpipewire-module-adapter }}
    {{ name = libpipewire-module-filter-chain
        args = {{
            node.description = "EQPlus Audio"
            media.name       = "EQPlus Audio"
            filter.graph = {{
                nodes = [
{nodes}                ]
                links = [
{links}                ]
            }}
            audio.channels = 2
            audio.position = [ FL FR ]
            capture.props = {{
                node.name      = "{EQPLUS_SINK_NAME}"
                media.class    = Audio/Sink
                priority.session = 1500
            }}
            playback.props = {{
                node.name      = "{EQPLUS_PLAYBACK_NAME}"
                node.passive   = true
{target_prop}            }}
        }}
    }}
]
"#
    )
}

fn find_eqplus_pw_node_id() -> Option<u32> {
    let text = run_stdout("pw-dump", &[])?;
    let Value::Array(items) = serde_json::from_str(&text).ok()? else {
        return None;
    };
    for obj in items {
        let is_node = obj
            .get("type")
            .and_then(|v| v.as_str())
            .map(|t| t == "PipeWire:Interface:Node")
            .unwrap_or(false);
        if !is_node {
            continue;
        }
        let name = obj
            .get("info")
            .and_then(|i| i.get("props"))
            .and_then(|p| p.get("node.name"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if name == EQPLUS_SINK_NAME {
            if let Some(id) = obj.get("id").and_then(|v| v.as_u64()) {
                return Some(id as u32);
            }
        }
    }
    None
}

fn apply_eqplus_sink_gain(settings: &EqSettings) {
    let pct = if settings.enabled {
        (100.0 * 10_f32.powf(settings.output_gain_db.clamp(-18.0, 18.0) / 20.0))
            .round()
            .clamp(0.0, 200.0) as u32
    } else {
        100
    };
    let arg = format!("{pct}%");
    let _ = run_ok("pactl", &["set-sink-volume", EQPLUS_SINK_NAME, &arg]);
}

pub fn update_live_eq(settings: &EqSettings) {
    let clamped = settings.clamped();
    let (alive, cached_id) = {
        let Ok(mut st) = state().lock() else {
            return;
        };
        st.last_settings = clamped.clone();
        (is_child_alive(&mut st.child), st.cached_node_id)
    };
    if !alive {
        return;
    }

    let node_id = cached_id.or_else(|| {
        let found = find_eqplus_pw_node_id();
        if let (Some(id), Ok(mut st)) = (found, state().lock()) {
            st.cached_node_id = Some(id);
        }
        found
    });

    if let Some(id) = node_id {
        let g = |v: f32| if clamped.enabled { v } else { 0.0 };
        let mut params = format!(
            "\"eq_bass:Gain\" {:.2} \"eq_clarity:Gain\" {:.2} \"eq_treble:Gain\" {:.2}",
            g(clamped.bass),
            g(clamped.clarity),
            g(clamped.treble),
        );
        for (i, band) in clamped.bands.iter().enumerate() {
            params.push_str(&format!(" \"eq_b{i}:Gain\" {:.2}", g(*band)));
        }
        let payload = format!("{{ params = [ {params} ] }}");
        let id_str = id.to_string();
        if !run_ok("pw-cli", &["set-param", &id_str, "Props", &payload]) {
            if let Ok(mut st) = state().lock() {
                st.cached_node_id = None;
            }
        }
    }

    apply_eqplus_sink_gain(&clamped);
}

pub fn install_pipewire_eq(device_id: &str, settings: &EqSettings) -> Result<String, String> {
    if !run_ok("pipewire", &["--version"]) {
        return Err("PipeWire не найден в системе. Установите пакеты pipewire, pipewire-pulse и wireplumber.".into());
    }

    let target = if device_id.is_empty() || device_id == EQPLUS_SINK_NAME {
        current_default_sink().filter(|s| s != EQPLUS_SINK_NAME)
    } else {
        Some(device_id.to_string())
    };

    // Останавливаем прошлый экземпляр filter-chain, если он уже запущен
    {
        if let Ok(mut st) = state().lock() {
            if let Some(mut old) = st.child.take() {
                let _ = old.kill();
                let _ = old.wait();
            }
            st.cached_node_id = None;
            st.last_settings = settings.clamped();
            if target.is_some() {
                st.target_sink = target.clone();
            }
        }
    }

    let conf_path = pipewire_conf_path();
    if let Some(parent) = conf_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let conf_text = build_pipewire_eq_config(target.as_deref(), settings);
    fs::write(&conf_path, conf_text).map_err(|e| format!("Не удалось записать конфиг PipeWire: {e}"))?;

    let mut child = Command::new("pipewire")
        .arg("-c")
        .arg(&conf_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Не удалось запустить PipeWire filter-chain: {e}"))?;

    thread::sleep(Duration::from_millis(380));
    if let Ok(Some(status)) = child.try_wait() {
        return Err(format!("PipeWire filter-chain завершился с кодом {status}"));
    }

    let node_id = find_eqplus_pw_node_id();
    {
        if let Ok(mut st) = state().lock() {
            st.child = Some(child);
            st.cached_node_id = node_id;
        }
    }

    let _ = fs::write(pipewire_enabled_marker(), "1");
    let _ = run_ok("pactl", &["set-default-sink", EQPLUS_SINK_NAME]);
    apply_eqplus_sink_gain(&settings.clamped());

    // Переносим уже запущенные потоки приложений на виртуальный выход EQPlus
    if let Some(Value::Array(inputs)) = pactl_json(&["list", "sink-inputs"]) {
        for inp in inputs {
            let props = inp.get("properties").and_then(|v| v.as_object());
            let node_name = props
                .and_then(|p| p.get("node.name"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if node_name == EQPLUS_PLAYBACK_NAME {
                continue;
            }
            if let Some(idx) = inp.get("index").and_then(|v| v.as_u64()) {
                let idx_s = idx.to_string();
                let _ = run_ok("pactl", &["move-sink-input", &idx_s, EQPLUS_SINK_NAME]);
            }
        }
    }

    Ok("PipeWire EQPlus Filter-Chain активирован: 10 полос EQ, бас и усиление работают в реальном времени.".into())
}

pub fn uninstall_pipewire_eq() -> Result<String, String> {
    let restore_sink = {
        let mut st = state().lock().map_err(|e| e.to_string())?;
        if let Some(mut old) = st.child.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        st.cached_node_id = None;
        st.target_sink.clone()
    };

    let _ = fs::remove_file(pipewire_enabled_marker());
    if let Some(sink) = restore_sink {
        let _ = run_ok("pactl", &["set-default-sink", &sink]);
    }
    Ok("PipeWire EQPlus Filter-Chain отключён, звук возвращён на обычное устройство.".into())
}

pub fn shutdown_pipewire_eq() {
    let (restore_sink, restore_src) = {
        let Ok(mut st) = state().lock() else {
            return;
        };
        if let Some(mut old) = st.child.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        st.cached_node_id = None;
        if let Some(mut old_mic) = st.mic_child.take() {
            let _ = old_mic.kill();
            let _ = old_mic.wait();
        }
        st.cached_mic_node_id = None;
        (st.target_sink.clone(), st.target_source.clone())
    };
    if let Some(sink) = restore_sink {
        let _ = run_ok("pactl", &["set-default-sink", &sink]);
    }
    if let Some(src) = restore_src {
        let _ = run_ok("pactl", &["set-default-source", &src]);
    }
}

pub fn is_pipewire_eq_running() -> bool {
    state()
        .lock()
        .map(|mut st| is_child_alive(&mut st.child))
        .unwrap_or(false)
}

pub fn is_pipewire_mic_running() -> bool {
    state()
        .lock()
        .map(|mut st| is_child_alive(&mut st.mic_child))
        .unwrap_or(false)
}

pub fn is_pipewire_available() -> bool {
    run_ok("pipewire", &["--version"])
}

fn pipewire_mic_conf_path() -> PathBuf {
    eqplus_core::settings_dir()
        .unwrap_or_else(eqplus_core::app_temp_dir)
        .join("pipewire-mic.conf")
}

fn pipewire_mic_enabled_marker() -> PathBuf {
    eqplus_core::settings_dir()
        .unwrap_or_else(eqplus_core::app_temp_dir)
        .join("pipewire_mic_enabled")
}

fn effective_mic_hpf_hz(mic: &MicSettings) -> f32 {
    if mic.hpf_hz >= 20 {
        f32::from(mic.hpf_hz.clamp(40, 220))
    } else if mic.noise_suppression {
        85.0
    } else {
        10.0
    }
}

fn build_pipewire_mic_config(target_source: Option<&str>, mic: &MicSettings) -> String {
    let hp_freq = effective_mic_hpf_hz(mic);
    let warmth = mic.warmth_db.clamp(-12.0, 12.0);
    let presence = mic.presence_db.clamp(-12.0, 12.0);
    let air = mic.air_db.clamp(-12.0, 12.0);
    let target_prop = target_source
        .filter(|t| !t.is_empty() && *t != "@DEFAULT_SOURCE@" && *t != EQPLUS_MIC_SOURCE_NAME)
        .map(|t| format!("                target.object = \"{}\"\n", t.replace('"', "")))
        .unwrap_or_default();

    format!(
        r#"context.properties = {{
    log.level = 0
}}

context.spa-libs = {{
    audio.convert.* = audioconvert/libspa-audioconvert
    support.*       = support/libspa-support
}}

context.modules = [
    {{ name = libpipewire-module-rt
        flags = [ ifexists nofail ]
    }}
    {{ name = libpipewire-module-protocol-native }}
    {{ name = libpipewire-module-client-node }}
    {{ name = libpipewire-module-adapter }}
    {{ name = libpipewire-module-filter-chain
        args = {{
            node.description = "EQPlus Microphone"
            media.name       = "EQPlus Microphone"
            filter.graph = {{
                nodes = [
                    {{
                        type  = builtin
                        name  = mic_hpf
                        label = bq_highpass
                        control = {{ "Freq" = {hp_freq:.1} "Q" = 0.707 }}
                    }}
                    {{
                        type  = builtin
                        name  = mic_warmth
                        label = bq_lowshelf
                        control = {{ "Freq" = 130.0 "Q" = 0.707 "Gain" = {warmth:.2} }}
                    }}
                    {{
                        type  = builtin
                        name  = mic_presence
                        label = bq_peaking
                        control = {{ "Freq" = 2500.0 "Q" = 1.1 "Gain" = {presence:.2} }}
                    }}
                    {{
                        type  = builtin
                        name  = mic_air
                        label = bq_highshelf
                        control = {{ "Freq" = 8000.0 "Q" = 0.707 "Gain" = {air:.2} }}
                    }}
                ]
                links = [
                    {{ output = "mic_hpf:Out"      input = "mic_warmth:In" }}
                    {{ output = "mic_warmth:Out"   input = "mic_presence:In" }}
                    {{ output = "mic_presence:Out" input = "mic_air:In" }}
                ]
            }}
            audio.channels = 1
            audio.position = [ MONO ]
            capture.props = {{
                node.name      = "{EQPLUS_MIC_CAPTURE_NAME}"
                node.passive   = true
{target_prop}            }}
            playback.props = {{
                node.name      = "{EQPLUS_MIC_SOURCE_NAME}"
                media.class    = Audio/Source
                priority.session = 1500
            }}
        }}
    }}
]
"#
    )
}

fn find_pw_node_id_by_name(target_name: &str) -> Option<u32> {
    let text = run_stdout("pw-dump", &[])?;
    let Value::Array(items) = serde_json::from_str(&text).ok()? else {
        return None;
    };
    for obj in items {
        let is_node = obj
            .get("type")
            .and_then(|v| v.as_str())
            .map(|t| t == "PipeWire:Interface:Node")
            .unwrap_or(false);
        if !is_node {
            continue;
        }
        let name = obj
            .get("info")
            .and_then(|i| i.get("props"))
            .and_then(|p| p.get("node.name"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if name == target_name {
            if let Some(id) = obj.get("id").and_then(|v| v.as_u64()) {
                return Some(id as u32);
            }
        }
    }
    None
}

fn apply_eqplus_mic_gain(mic: &MicSettings) {
    let pct = (100.0 * 10_f32.powf(mic.input_gain_db.clamp(-24.0, 24.0) / 20.0))
        .round()
        .clamp(0.0, 250.0) as u32;
    let arg = format!("{pct}%");
    let _ = run_ok("pactl", &["set-source-volume", EQPLUS_MIC_SOURCE_NAME, &arg]);
}

pub fn update_live_mic(mic: &MicSettings) {
    let (alive, cached_id) = {
        let Ok(mut st) = state().lock() else {
            return;
        };
        st.last_mic_settings = mic.clone();
        (is_child_alive(&mut st.mic_child), st.cached_mic_node_id)
    };
    if !alive {
        return;
    }

    let node_id = cached_id.or_else(|| {
        let found = find_pw_node_id_by_name(EQPLUS_MIC_SOURCE_NAME);
        if let (Some(id), Ok(mut st)) = (found, state().lock()) {
            st.cached_mic_node_id = Some(id);
        }
        found
    });

    if let Some(id) = node_id {
        let hp_freq = effective_mic_hpf_hz(mic);
        let warmth = mic.warmth_db.clamp(-12.0, 12.0);
        let presence = mic.presence_db.clamp(-12.0, 12.0);
        let air = mic.air_db.clamp(-12.0, 12.0);
        let payload = format!(
            "{{ params = [ \"mic_hpf:Freq\" {hp_freq:.1} \"mic_warmth:Gain\" {warmth:.2} \"mic_presence:Gain\" {presence:.2} \"mic_air:Gain\" {air:.2} ] }}"
        );
        let id_s = id.to_string();
        if !run_ok("pw-cli", &["set-param", &id_s, "Props", &payload]) {
            if let Ok(mut st) = state().lock() {
                st.cached_mic_node_id = None;
            }
        }
    }
    apply_eqplus_mic_gain(mic);
}

pub fn install_pipewire_mic(device_id: &str, mic: &MicSettings) -> Result<String, String> {
    if !is_pipewire_available() {
        return Err("PipeWire не найден. Установите pipewire, pipewire-pulse и wireplumber.".into());
    }
    let target = if device_id.is_empty() || device_id == EQPLUS_MIC_SOURCE_NAME {
        current_default_source().filter(|s| s != EQPLUS_MIC_SOURCE_NAME)
    } else {
        Some(device_id.to_string())
    };

    if let Ok(mut st) = state().lock() {
        if let Some(mut old) = st.mic_child.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        st.cached_mic_node_id = None;
        st.last_mic_settings = mic.clone();
        if target.is_some() {
            st.target_source = target.clone();
        }
    }

    let conf_path = pipewire_mic_conf_path();
    if let Some(parent) = conf_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let conf_text = build_pipewire_mic_config(target.as_deref(), mic);
    fs::write(&conf_path, conf_text).map_err(|e| format!("Не удалось записать конфиг PipeWire Mic: {e}"))?;

    let mut child = Command::new("pipewire")
        .arg("-c")
        .arg(&conf_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Не удалось запустить PipeWire Mic Filter-Chain: {e}"))?;

    thread::sleep(Duration::from_millis(380));
    if let Ok(Some(status)) = child.try_wait() {
        return Err(format!("PipeWire Mic Filter-Chain завершился с кодом {status}"));
    }

    let node_id = find_pw_node_id_by_name(EQPLUS_MIC_SOURCE_NAME);
    if let Ok(mut st) = state().lock() {
        st.mic_child = Some(child);
        st.cached_mic_node_id = node_id;
    }

    let _ = fs::write(pipewire_mic_enabled_marker(), "1");
    let _ = run_ok("pactl", &["set-default-source", EQPLUS_MIC_SOURCE_NAME]);
    apply_eqplus_mic_gain(mic);

    Ok("Виртуальный микрофон «EQPlus Microphone» (PipeWire) активирован для Discord, OBS и игр.".into())
}

pub fn uninstall_pipewire_mic() -> Result<String, String> {
    let restore = {
        let mut st = state().lock().map_err(|e| e.to_string())?;
        if let Some(mut old) = st.mic_child.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        st.cached_mic_node_id = None;
        st.target_source.clone()
    };
    let _ = fs::remove_file(pipewire_mic_enabled_marker());
    if let Some(src) = restore {
        let _ = run_ok("pactl", &["set-default-source", &src]);
    }
    Ok("Виртуальный микрофон PipeWire отключён.".into())
}

/// Записывает короткую пробу голоса (до `max_sec` сек) на Linux через `parec`.
pub fn capture_mic_voice_clip(
    mic_device_id: &str,
    max_sec: f32,
    cancel: &AtomicBool,
    progress: &Arc<Mutex<f32>>,
) -> Result<(Vec<f32>, u32), String> {
    let sr: u32 = 48_000;
    let src = if is_pipewire_mic_running() {
        EQPLUS_MIC_SOURCE_NAME.to_string()
    } else if !mic_device_id.is_empty() {
        mic_device_id.to_string()
    } else {
        "@DEFAULT_SOURCE@".to_string()
    };

    let mut child = Command::new("parec")
        .args([
            "--format=float32le",
            "--rate=48000",
            "--channels=2",
            "--latency-msec=25",
            &format!("--device={src}"),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Не удалось запустить parec для записи пробы: {e}"))?;

    let target_frames = ((sr as f32) * max_sec.clamp(1.0, 10.0)) as usize;
    let mut recorded: Vec<f32> = Vec::with_capacity(target_frames * 2);
    let mut raw = vec![0u8; 960 * 2 * 4]; // ~20ms stereo float32

    if let Some(mut stdout) = child.stdout.take() {
        while !cancel.load(Ordering::Relaxed) && (recorded.len() / 2) < target_frames {
            if stdout.read_exact(&mut raw).is_err() {
                break;
            }
            for bytes in raw.chunks_exact(4) {
                recorded.push(f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]));
            }
            let pct = ((recorded.len() / 2) as f32 / target_frames.max(1) as f32).clamp(0.0, 1.0);
            if let Ok(mut p) = progress.lock() {
                *p = pct;
            }
        }
    }

    let _ = child.kill();
    let _ = child.wait();
    recorded.truncate(target_frames * 2);
    Ok((recorded, sr))
}

/// Воспроизводит записанную стерео-пробу голоса на Linux через `pacat`.
pub fn play_stereo_clip(
    _output_device_id: &str,
    stereo_samples: &[f32],
    src_sr: u32,
    cancel: &AtomicBool,
    progress: &Arc<Mutex<f32>>,
) -> Result<(), String> {
    if stereo_samples.len() < 2 {
        return Ok(());
    }
    let mut child = Command::new("pacat")
        .args([
            "--playback",
            "--format=float32le",
            &format!("--rate={}", src_sr.max(8000)),
            "--channels=2",
            "--latency-msec=40",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Не удалось запустить pacat для прослушивания: {e}"))?;

    let total_frames = stereo_samples.len() / 2;
    let chunk_frames = 960usize;
    let mut bytes = Vec::<u8>::with_capacity(chunk_frames * 2 * 4);

    if let Some(mut stdin) = child.stdin.take() {
        let mut cursor = 0usize;
        while cursor < total_frames && !cancel.load(Ordering::Relaxed) {
            let n = chunk_frames.min(total_frames - cursor);
            bytes.clear();
            for &s in &stereo_samples[cursor * 2..(cursor + n) * 2] {
                bytes.extend_from_slice(&s.to_le_bytes());
            }
            if stdin.write_all(&bytes).is_err() {
                break;
            }
            cursor += n;
            if let Ok(mut p) = progress.lock() {
                *p = (cursor as f32 / total_frames.max(1) as f32).clamp(0.0, 1.0);
            }
        }
        let _ = stdin.flush();
    }

    if cancel.load(Ordering::Relaxed) {
        let _ = child.kill();
    }
    let _ = child.wait();
    Ok(())
}

/// Встроенный тестовый аудиосигнал на Linux (бас + аккорд + хэт) через `pacat` (pipewire-pulse).
pub fn spawn_test_sound_thread(
    settings: Arc<Mutex<EqSettings>>,
    _selected_device: Arc<Mutex<String>>,
    running: Arc<AtomicBool>,
) {
    thread::spawn(move || {
        let mut child = match Command::new("pacat")
            .args([
                "--playback",
                "--format=float32le",
                "--rate=48000",
                "--channels=2",
                "--latency-msec=40",
                "--client-name=EQPlus Test",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            Ok(c) => c,
            Err(_) => {
                running.store(false, Ordering::SeqCst);
                return;
            }
        };

        let Some(mut stdin) = child.stdin.take() else {
            let _ = child.kill();
            running.store(false, Ordering::SeqCst);
            return;
        };

        const SR: f32 = 48_000.0;
        const FRAMES: usize = 960; // 20 ms
        let init_eq = settings.lock().map(|g| g.clone()).unwrap_or_default();
        let mut dsp = MultiChannelEqDsp::new(SR, 2, &init_eq);
        let mut last_eq = init_eq;
        let mut sample_idx: u64 = 0;
        let mut rng: u32 = 0x1234_5678;
        let mut float_buf = vec![0.0_f32; FRAMES * 2];
        let mut byte_buf = vec![0u8; FRAMES * 2 * 4];

        while running.load(Ordering::Relaxed) {
            if let Ok(cur) = settings.lock() {
                if *cur != last_eq {
                    dsp.update_settings(&cur);
                    last_eq = cur.clone();
                }
            }

            let pw_eq_active = is_pipewire_eq_running();
            for i in 0..FRAMES {
                let t = sample_idx as f32 / SR;
                let beat_pos = (t * 2.0) % 1.0;
                let kick_env = (-beat_pos * 12.0).exp();
                let kick_f = 55.0 + 75.0 * (-beat_pos * 28.0).exp();
                let kick = (2.0 * PI * kick_f * t).sin() * kick_env * 0.28;

                let bass = (2.0 * PI * 65.41 * t).sin() * 0.16;
                let chord = ((2.0 * PI * 261.63 * t).sin()
                    + (2.0 * PI * 329.63 * t).sin()
                    + (2.0 * PI * 392.00 * t).sin())
                    * 0.06;

                rng = rng.wrapping_mul(1664525).wrapping_add(1013904223);
                let white = ((rng >> 9) as f32 / ((1u32 << 23) as f32)) * 2.0 - 1.0;
                let hat_pos = (t * 4.0) % 1.0;
                let hat = white * (-hat_pos * 38.0).exp() * 0.05;

                let s = (kick + bass + chord + hat).clamp(-0.9, 0.9);
                float_buf[i * 2] = s;
                float_buf[i * 2 + 1] = s;
                sample_idx = sample_idx.wrapping_add(1);
            }

            // Если PipeWire EQ уже активен на выходе, не применяем DSP дважды
            if !pw_eq_active {
                dsp.process_interleaved(&mut float_buf, FRAMES, 2);
            }

            for (idx, sample) in float_buf.iter().enumerate() {
                let b = sample.to_le_bytes();
                let o = idx * 4;
                byte_buf[o..o + 4].copy_from_slice(&b);
            }
            if stdin.write_all(&byte_buf).is_err() {
                break;
            }
        }

        drop(stdin);
        let _ = child.kill();
        let _ = child.wait();
        running.store(false, Ordering::SeqCst);
    });
}

/// Фоновый захват стерео-уровней и 48-полосного спектра через `parec` (PipeWire monitor).
fn spawn_monitor_spectrum_thread(telemetry: Arc<Mutex<TelemetrySnapshot>>) {
    thread::spawn(move || {
        let mut analyzer = SpectrumAnalyzerDsp::new(48_000.0);
        let mut peak_hold_l = -60.0_f32;
        let mut peak_hold_r = -60.0_f32;

        loop {
            let monitor_dev = if is_pipewire_eq_running() {
                format!("{EQPLUS_SINK_NAME}.monitor")
            } else {
                current_default_sink()
                    .map(|s| format!("{s}.monitor"))
                    .unwrap_or_else(|| "@DEFAULT_MONITOR@".into())
            };

            let mut child = match Command::new("parec")
                .args([
                    "--format=float32le",
                    "--rate=48000",
                    "--channels=2",
                    "--latency-msec=30",
                    &format!("--device={monitor_dev}"),
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            {
                Ok(c) => c,
                Err(_) => {
                    thread::sleep(Duration::from_secs(3));
                    continue;
                }
            };

            let Some(mut stdout) = child.stdout.take() else {
                let _ = child.kill();
                thread::sleep(Duration::from_secs(2));
                continue;
            };

            const FRAMES: usize = 1024;
            let mut raw = vec![0u8; FRAMES * 2 * 4];
            let mut samples = vec![0.0_f32; FRAMES * 2];
            let mut last_check = Instant::now();

            while stdout.read_exact(&mut raw).is_ok() {
                let mut max_l = 0.0_f32;
                let mut max_r = 0.0_f32;
                let mut clip = false;
                for i in 0..FRAMES {
                    let o = i * 8;
                    let l = f32::from_le_bytes([raw[o], raw[o + 1], raw[o + 2], raw[o + 3]]);
                    let r = f32::from_le_bytes([raw[o + 4], raw[o + 5], raw[o + 6], raw[o + 7]]);
                    samples[i * 2] = l;
                    samples[i * 2 + 1] = r;
                    let al = l.abs();
                    let ar = r.abs();
                    if al > max_l {
                        max_l = al;
                    }
                    if ar > max_r {
                        max_r = ar;
                    }
                    if al >= 0.99 || ar >= 0.99 {
                        clip = true;
                    }
                }

                analyzer.push_interleaved_stereo(&samples);
                let spectrum = analyzer.compute_bands_db();
                let l_db = linear_to_dbfs(max_l, -60.0);
                let r_db = linear_to_dbfs(max_r, -60.0);
                peak_hold_l = if l_db >= peak_hold_l { l_db } else { (peak_hold_l - 0.6).max(l_db) };
                peak_hold_r = if r_db >= peak_hold_r { r_db } else { (peak_hold_r - 0.6).max(r_db) };

                if let Ok(mut t) = telemetry.lock() {
                    t.left_db = l_db;
                    t.right_db = r_db;
                    t.peak_left_db = peak_hold_l;
                    t.peak_right_db = peak_hold_r;
                    t.clipping = clip;
                    t.spectrum = spectrum;
                }

                // Периодически проверяем, не сменился ли монитор выхода
                if last_check.elapsed() > Duration::from_secs(4) {
                    last_check = Instant::now();
                    let wanted = if is_pipewire_eq_running() {
                        format!("{EQPLUS_SINK_NAME}.monitor")
                    } else {
                        current_default_sink()
                            .map(|s| format!("{s}.monitor"))
                            .unwrap_or_else(|| "@DEFAULT_MONITOR@".into())
                    };
                    if wanted != monitor_dev {
                        break;
                    }
                }
            }

            let _ = child.kill();
            let _ = child.wait();
            thread::sleep(Duration::from_millis(500));
        }
    });
}

/// Фоновый захват уровня микрофона на Linux (активен только пока открыта вкладка Микрофон).
fn spawn_mic_meter_thread(
    mic_settings: Arc<Mutex<MicSettings>>,
    mic_capture_active: Arc<AtomicBool>,
    telemetry: Arc<Mutex<TelemetrySnapshot>>,
) {
    thread::spawn(move || loop {
        if !mic_capture_active.load(Ordering::Relaxed) {
            if let Ok(mut t) = telemetry.lock() {
                t.mic_left_db = -60.0;
                t.mic_right_db = -60.0;
            }
            thread::sleep(Duration::from_millis(200));
            continue;
        }

        let src = if is_pipewire_mic_running() {
            EQPLUS_MIC_SOURCE_NAME.to_string()
        } else {
            mic_settings
                .lock()
                .ok()
                .map(|m| m.device_id.clone())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "@DEFAULT_SOURCE@".into())
        };

        let mut child = match Command::new("parec")
            .args([
                "--format=float32le",
                "--rate=48000",
                "--channels=1",
                "--latency-msec=30",
                &format!("--device={src}"),
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        {
            Ok(c) => c,
            Err(_) => {
                thread::sleep(Duration::from_secs(2));
                continue;
            }
        };

        if let Some(mut stdout) = child.stdout.take() {
            let mut raw = vec![0u8; 960 * 4];
            while mic_capture_active.load(Ordering::Relaxed) && stdout.read_exact(&mut raw).is_ok() {
                let mut peak = 0.0_f32;
                for chunk in raw.chunks_exact(4) {
                    let s = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]).abs();
                    if s > peak {
                        peak = s;
                    }
                }
                let db = linear_to_dbfs(peak, -60.0);
                if let Ok(mut t) = telemetry.lock() {
                    t.mic_left_db = db;
                    t.mic_right_db = db;
                }
            }
        }
        let _ = child.kill();
        let _ = child.wait();
    });
}

pub fn spawn_engine_thread(
    settings: Arc<Mutex<EqSettings>>,
    selected_device: Arc<Mutex<String>>,
    mic_settings: Arc<Mutex<MicSettings>>,
    mic_capture_active: Arc<AtomicBool>,
    telemetry: Arc<Mutex<TelemetrySnapshot>>,
) {
    spawn_monitor_spectrum_thread(Arc::clone(&telemetry));
    spawn_mic_meter_thread(
        Arc::clone(&mic_settings),
        Arc::clone(&mic_capture_active),
        Arc::clone(&telemetry),
    );

    thread::spawn(move || {
        // Если пользователь ранее активировал PipeWire EQ — запускаем автоматически
        if pipewire_enabled_marker().is_file() {
            let dev = selected_device.lock().map(|g| g.clone()).unwrap_or_default();
            let eq = settings.lock().map(|g| g.clone()).unwrap_or_default();
            let _ = install_pipewire_eq(&dev, &eq);
        }
        if pipewire_mic_enabled_marker().is_file() {
            let mic = mic_settings.lock().map(|g| g.clone()).unwrap_or_default();
            let _ = install_pipewire_mic(&mic.device_id, &mic);
        }

        loop {
            let active = is_pipewire_eq_running();
            if let Ok(mut t) = telemetry.lock() {
                t.engine_mode = if active {
                    "PipeWire EQ (Активен)".into()
                } else {
                    "PipeWire (Неактивен)".into()
                };
                t.apo_active = active;
                t.live_audio_active = active;
                t.latency_ms = if active { 2.6 } else { 0.0 };
                t.cpu_percent = if active { 0.4 } else { 0.1 };
            }
            thread::sleep(Duration::from_millis(800));
        }
    });
}
