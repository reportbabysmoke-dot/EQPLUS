use crate::apo_bridge;
use crate::apo_installer;
use eqplus_core::ipc::{read_apo_heartbeat, write_live_dsp_config};
use eqplus_core::{
    AudioDeviceInfo, DeviceKind, EqSettings, InputDeviceInfo, MicSettings, MixerChannelInfo,
    TelemetrySnapshot,
};
use eqplus_dsp::{linear_to_dbfs, EqDspProcessor, MicVoiceDsp, SpectrumAnalyzerDsp};
use std::collections::HashMap;
use std::f32::consts::PI;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use base64::Engine as _;
use windows::core::{Interface, PCWSTR, PWSTR};
use windows::Win32::Devices::FunctionDiscovery::{PKEY_Device_DeviceDesc, PKEY_Device_FriendlyName};
use windows::Win32::Foundation::{CloseHandle, HANDLE, S_OK};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
};
use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioMeterInformation};
use windows::Win32::Media::Audio::{
    eCapture, eConsole, eMultimedia, AudioSessionStateExpired, IAudioCaptureClient, IAudioClient,
    IAudioRenderClient, IAudioSessionControl2, IAudioSessionManager2, IChannelAudioVolume,
    IMMDevice, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
    AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
    DEVICE_STATE_ACTIVE, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
};
use windows::Win32::Media::KernelStreaming::WAVE_FORMAT_EXTENSIBLE;
use windows::Win32::Media::Multimedia::KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
use windows::Win32::System::Com::StructuredStorage::PropVariantClear;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_APARTMENTTHREADED, STGM_READ,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, ICONINFO};

const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;

struct ComGuard;
impl ComGuard {
    fn init() -> Self {
        unsafe {
            // Используем STA (COINIT_APARTMENTTHREADED), чтобы никогда не конфликтовать
            // с OleInitialize в Tauri/Tao (иначе на чистом ПК возникает RPC_E_CHANGED_MODE).
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        }
        Self
    }
}

unsafe fn default_render_device(enumerator: &IMMDeviceEnumerator) -> Option<IMMDevice> {
    enumerator
        .GetDefaultAudioEndpoint(windows::Win32::Media::Audio::eRender, eMultimedia)
        .ok()
        .or_else(|| {
            enumerator
                .GetDefaultAudioEndpoint(windows::Win32::Media::Audio::eRender, eConsole)
                .ok()
        })
}

unsafe fn device_id_string(device: &IMMDevice) -> String {
    match device.GetId() {
        Ok(pwstr) => {
            let s = pwstr.to_string().unwrap_or_default();
            CoTaskMemFree(Some(pwstr.0 as _));
            s
        }
        Err(_) => String::new(),
    }
}

unsafe fn device_prop_string(
    device: &IMMDevice,
    key: &windows::Win32::UI::Shell::PropertiesSystem::PROPERTYKEY,
) -> String {
    let Ok(store) = device.OpenPropertyStore(STGM_READ) else {
        return String::new();
    };
    let Ok(mut prop) = store.GetValue(key) else {
        return String::new();
    };
    let text = prop.to_string();
    let _ = PropVariantClear(&mut prop);
    text
}

fn infer_device_kind(name: &str, driver: &str) -> DeviceKind {
    let combined = format!("{} {}", name.to_lowercase(), driver.to_lowercase());
    if combined.contains("bluetooth")
        || combined.contains("hands-free")
        || combined.contains("a2dp")
        || combined.contains("airpods")
        || combined.contains("buds")
        || combined.contains("wh-")
    {
        DeviceKind::Bluetooth
    } else if combined.contains("headphone")
        || combined.contains("headset")
        || combined.contains("earphone")
        || combined.contains("наушник")
        || combined.contains("гарнитур")
        || combined.contains("hyperx")
        || combined.contains("logitech")
        || combined.contains("razer")
        || combined.contains("steelseries")
    {
        DeviceKind::Headphones
    } else if combined.contains("hdmi")
        || combined.contains("display")
        || combined.contains("nvidia")
        || combined.contains("amd high definition")
        || combined.contains("monitor")
        || combined.contains("dell")
        || combined.contains("lg ")
        || combined.contains("samsung")
    {
        DeviceKind::Display
    } else {
        DeviceKind::Speakers
    }
}

fn split_friendly_name(friendly: &str, desc: &str) -> (String, String) {
    if let Some((left, right)) = friendly.split_once(" (") {
        let driver = right.trim_end_matches(')').trim();
        let name = left.trim();
        if !name.is_empty() && !driver.is_empty() {
            return (name.to_string(), driver.to_string());
        }
    }
    let name = if friendly.is_empty() {
        "Аудиоустройство".to_string()
    } else {
        friendly.to_string()
    };
    let driver = if desc.is_empty() {
        "Windows Core Audio".to_string()
    } else {
        desc.to_string()
    };
    (name, driver)
}

unsafe fn query_device_format(device: &IMMDevice) -> (u32, u16, u16) {
    let Ok(client) = device.Activate::<IAudioClient>(CLSCTX_ALL, None) else {
        return (48000, 2, 32);
    };
    let Ok(fmt_ptr) = client.GetMixFormat() else {
        return (48000, 2, 32);
    };
    if fmt_ptr.is_null() {
        return (48000, 2, 32);
    }
    let sr = (*fmt_ptr).nSamplesPerSec;
    let ch = (*fmt_ptr).nChannels;
    let bits = (*fmt_ptr).wBitsPerSample;
    CoTaskMemFree(Some(fmt_ptr as _));
    (sr, ch, bits)
}

fn format_spec_label(sr: u32, bits: u16) -> String {
    let khz = if sr % 1000 == 0 {
        format!("{} кГц", sr / 1000)
    } else {
        format!("{:.1} кГц", sr as f32 / 1000.0)
    };
    format!("{} · {}-бит", khz, bits)
}

/// Проверяет, запущена ли сейчас программа для стриминга (OBS Studio, Streamlabs, Twitch Studio, XSplit и др.).
/// Возвращает читаемое название обнаруженной программы или None.
pub fn detect_streaming_software() -> Option<String> {
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    const STREAM_APPS: &[(&str, &str)] = &[
        ("obs64.exe", "OBS Studio"),
        ("obs32.exe", "OBS Studio"),
        ("streamlabs obs.exe", "Streamlabs"),
        ("streamlabs desktop.exe", "Streamlabs"),
        ("twitchstudio.exe", "Twitch Studio"),
        ("xsplit.broadcaster.exe", "XSplit"),
        ("prismlivestudio.exe", "PRISM Live"),
        ("bandicam.exe", "Bandicam"),
    ];

    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return None;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut found: Option<String> = None;
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let end = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let exe = String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase();
                if let Some((_, label)) = STREAM_APPS.iter().find(|(name, _)| *name == exe) {
                    found = Some((*label).to_string());
                    break;
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
        found
    }
}

/// Возвращает список уникальных имён запущенных процессов (в нижнем регистре) для автопрофилей по играм/программам.
pub fn list_running_processes() -> Vec<String> {
    use std::collections::BTreeSet;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    let mut set = BTreeSet::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return Vec::new();
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let end = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let exe = String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase();
                if !exe.is_empty() {
                    set.insert(exe);
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    set.into_iter().collect()
}

/// Возвращает состояние системного мута микрофона Windows (eCapture).
pub fn get_mic_mute(device_id: &str) -> bool {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let Ok(enumerator): Result<IMMDeviceEnumerator, _> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return false;
        };
        let dev = if !device_id.trim().is_empty() {
            let wide: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();
            enumerator
                .GetDevice(PCWSTR(wide.as_ptr()))
                .or_else(|_| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole))
        } else {
            enumerator.GetDefaultAudioEndpoint(eCapture, eConsole)
        };
        let Ok(device) = dev else {
            return false;
        };
        let Ok(vol) = device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) else {
            return false;
        };
        vol.GetMute().map(|b| b.as_bool()).unwrap_or(false)
    }
}

/// Включает или отключает системный мут микрофона Windows (Panic Mute для стрима).
pub fn set_mic_mute(device_id: &str, muted: bool) -> Result<(), String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| format!("MMDeviceEnumerator: {e}"))?;
        let device = if !device_id.trim().is_empty() {
            let wide: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();
            enumerator
                .GetDevice(PCWSTR(wide.as_ptr()))
                .or_else(|_| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole))
                .map_err(|e| format!("GetCaptureDevice: {e}"))?
        } else {
            enumerator
                .GetDefaultAudioEndpoint(eCapture, eConsole)
                .map_err(|e| format!("GetDefaultCaptureEndpoint: {e}"))?
        };
        let vol = device
            .Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
            .map_err(|e| format!("IAudioEndpointVolume: {e}"))?;
        vol.SetMute(muted, std::ptr::null())
            .map_err(|e| format!("SetMute: {e}"))?;
    }
    Ok(())
}

/// Переключает системное устройство воспроизведения Windows по умолчанию (как в EarTrumpet)
/// через COM-интерфейс IPolicyConfig::SetDefaultEndpoint для eConsole, eMultimedia и eCommunications.
pub fn set_default_output_device(device_id: &str) -> Result<(), String> {
    use std::ffi::c_void;
    use windows::core::{GUID, HRESULT};
    use windows::Win32::System::Com::CoCreateInstance;

    if device_id.trim().is_empty() {
        return Ok(());
    }

    const CLSID_POLICY_CONFIG_CLIENT: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const IID_POLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    #[repr(C)]
    struct IPolicyConfigVtbl {
        // IUnknown (0..2)
        query_interface: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        // Методы IPolicyConfig (3..12)
        _reserved: [*const c_void; 10],
        // Слот 13: SetDefaultEndpoint(PCWSTR wszDeviceId, ERole role)
        set_default_endpoint: unsafe extern "system" fn(*mut c_void, PCWSTR, u32) -> HRESULT,
    }

    #[repr(C)]
    struct IPolicyConfigRaw {
        vtbl: *const IPolicyConfigVtbl,
    }

    let wide_id: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);

        // Создаём CPolicyConfigClient как IUnknown и запрашиваем IID_IPolicyConfig
        let unk: windows::core::IUnknown =
            CoCreateInstance(&CLSID_POLICY_CONFIG_CLIENT, None, CLSCTX_ALL)
                .map_err(|e| format!("CoCreateInstance(CPolicyConfigClient) failed: {e}"))?;

        let mut raw_ptr: *mut c_void = std::ptr::null_mut();
        let qi_hr = unk.query(&IID_POLICY_CONFIG, &mut raw_ptr);
        if qi_hr.is_err() || raw_ptr.is_null() {
            return Err(format!("QueryInterface(IPolicyConfig) failed: {qi_hr:?}"));
        }

        let cfg = raw_ptr as *mut IPolicyConfigRaw;
        let vtbl = &*(*cfg).vtbl;

        let mut last_err: Option<String> = None;
        // 0 = eConsole, 1 = eMultimedia, 2 = eCommunications
        for role in [0u32, 1u32, 2u32] {
            let hr = (vtbl.set_default_endpoint)(raw_ptr, PCWSTR(wide_id.as_ptr()), role);
            if hr.is_err() {
                last_err = Some(format!("SetDefaultEndpoint(role={role}) failed: {hr:?}"));
            }
        }

        (vtbl.release)(raw_ptr);

        if let Some(err) = last_err {
            return Err(err);
        }
    }

    Ok(())
}

pub fn list_output_devices() -> Vec<AudioDeviceInfo> {
    let _com = ComGuard::init();
    unsafe {
        let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return Vec::new();
        };

        let default_id = default_render_device(&enumerator)
            .map(|d| device_id_string(&d))
            .unwrap_or_default();

        let Ok(collection) = enumerator
            .EnumAudioEndpoints(windows::Win32::Media::Audio::eRender, DEVICE_STATE_ACTIVE)
        else {
            return Vec::new();
        };
        let count = collection.GetCount().unwrap_or(0);
        let mut out = Vec::with_capacity(count as usize);

        for i in 0..count {
            let Ok(device) = collection.Item(i) else {
                continue;
            };
            let id = device_id_string(&device);
            let friendly = device_prop_string(&device, &PKEY_Device_FriendlyName);
            let desc = device_prop_string(&device, &PKEY_Device_DeviceDesc);
            let (name, driver) = split_friendly_name(&friendly, &desc);
            let (sr, ch, bits) = query_device_format(&device);
            let kind = infer_device_kind(&name, &driver);

            out.push(AudioDeviceInfo {
                is_default: id == default_id,
                id,
                name,
                driver,
                format: format_spec_label(sr, bits),
                kind,
                sample_rate: sr,
                channels: ch,
            });
        }

        // Стабильная сортировка по имени/ID, чтобы карточки не прыгали местами при смене устройства по умолчанию
        out.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
        out
    }
}

pub fn list_input_devices() -> Vec<InputDeviceInfo> {
    let _com = ComGuard::init();
    unsafe {
        let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return Vec::new();
        };

        let default_id = enumerator
            .GetDefaultAudioEndpoint(eCapture, eMultimedia)
            .or_else(|_| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole))
            .ok()
            .map(|d| device_id_string(&d))
            .unwrap_or_default();

        let Ok(collection) = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) else {
            return Vec::new();
        };
        let count = collection.GetCount().unwrap_or(0);
        let mut out = Vec::with_capacity(count as usize);

        for i in 0..count {
            let Ok(device) = collection.Item(i) else {
                continue;
            };
            let id = device_id_string(&device);
            let friendly = device_prop_string(&device, &PKEY_Device_FriendlyName);
            let (sr, _ch, bits) = query_device_format(&device);

            out.push(InputDeviceInfo {
                is_default: id == default_id,
                id,
                name: if friendly.is_empty() {
                    "Микрофон".to_string()
                } else {
                    friendly
                },
                format: format_spec_label(sr, bits),
            });
        }

        // Стабильная сортировка по имени/ID, чтобы карточки не прыгали местами при смене устройства по умолчанию
        out.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
        out
    }
}

unsafe fn process_exe_and_name(pid: u32) -> Option<(String, String)> {
    if pid == 0 {
        return None;
    }
    let handle: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
    let mut buf = [0u16; 260];
    let mut len = buf.len() as u32;
    let ok = QueryFullProcessImageNameW(
        handle,
        PROCESS_NAME_WIN32,
        PWSTR(buf.as_mut_ptr()),
        &mut len,
    )
    .is_ok();
    let _ = CloseHandle(handle);
    if !ok || len == 0 {
        return None;
    }
    let full = String::from_utf16_lossy(&buf[..len as usize]);
    let file = full.rsplit(['\\', '/']).next().unwrap_or(&full);
    let stem = file.strip_suffix(".exe").unwrap_or(file);
    if stem.is_empty() {
        return None;
    }
    let mut chars = stem.chars();
    let nice = match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => stem.to_string(),
    };
    Some((full, nice))
}

unsafe fn process_name_for_pid(pid: u32) -> Option<String> {
    if pid == 0 {
        return Some("Системные звуки".to_string());
    }
    process_exe_and_name(pid).map(|(_, name)| name)
}

fn format_exe_stem(raw: &str) -> Option<String> {
    let file = raw.rsplit(['\\', '/']).next().unwrap_or(raw).trim();
    let stem = file
        .strip_suffix(".exe")
        .or_else(|| file.strip_suffix(".EXE"))
        .unwrap_or(file);
    if stem.is_empty() {
        return None;
    }
    let mut chars = stem.chars();
    Some(match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => stem.to_string(),
    })
}

/// Пытается достать имя приложения из DisplayName или SessionIdentifier WASAPI,
/// когда OpenProcess недоступен (например, процесс запущен от администратора или с защитой).
unsafe fn session_fallback_name(ctrl2: &IAudioSessionControl2) -> Option<String> {
    if let Ok(pw) = ctrl2.GetDisplayName() {
        if !pw.is_null() {
            let s = pw.to_string().unwrap_or_default();
            CoTaskMemFree(Some(pw.0 as *const _));
            let trimmed = s.trim();
            if !trimmed.is_empty() && !trimmed.starts_with('@') {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Ok(pw) = ctrl2.GetSessionIdentifier() {
        if !pw.is_null() {
            let s = pw.to_string().unwrap_or_default();
            CoTaskMemFree(Some(pw.0 as *const _));
            // Формат Windows: "{guid}|#\Device\HarddiskVolume3\...\App.exe%b{guid}"
            let path_part = s.split("|#").nth(1).unwrap_or(&s);
            let exe_part = path_part.split("%b").next().unwrap_or(path_part);
            if exe_part.to_lowercase().contains(".exe") {
                return format_exe_stem(exe_part);
            }
        }
    }
    None
}

fn icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

unsafe fn extract_exe_icon_data_url(exe_path: &str) -> Option<String> {
    if let Ok(cache) = icon_cache().lock() {
        if let Some(cached) = cache.get(exe_path) {
            return cached.clone();
        }
    }

    let result = extract_exe_icon_uncached(exe_path);
    if let Ok(mut cache) = icon_cache().lock() {
        cache.insert(exe_path.to_string(), result.clone());
    }
    result
}

unsafe fn extract_exe_icon_uncached(exe_path: &str) -> Option<String> {
    let wide: Vec<u16> = exe_path.encode_utf16().chain(std::iter::once(0)).collect();
    let mut shfi = SHFILEINFOW::default();
    let res = SHGetFileInfoW(
        PCWSTR(wide.as_ptr()),
        windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_NORMAL,
        Some(&mut shfi),
        std::mem::size_of::<SHFILEINFOW>() as u32,
        SHGFI_ICON | SHGFI_LARGEICON,
    );
    if res == 0 || shfi.hIcon.is_invalid() {
        return None;
    }

    let hicon = shfi.hIcon;
    let mut icon_info = ICONINFO::default();
    if GetIconInfo(hicon, &mut icon_info).is_err() {
        let _ = DestroyIcon(hicon);
        return None;
    }

    let mut bmp = BITMAP::default();
    let target_hbmp = if !icon_info.hbmColor.is_invalid() {
        icon_info.hbmColor
    } else {
        icon_info.hbmMask
    };

    let got_obj = GetObjectW(
        target_hbmp,
        std::mem::size_of::<BITMAP>() as i32,
        Some(&mut bmp as *mut _ as *mut _),
    );
    if got_obj == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0 {
        if !icon_info.hbmColor.is_invalid() {
            let _ = DeleteObject(icon_info.hbmColor);
        }
        if !icon_info.hbmMask.is_invalid() {
            let _ = DeleteObject(icon_info.hbmMask);
        }
        let _ = DestroyIcon(hicon);
        return None;
    }

    let width = bmp.bmWidth as u32;
    let height = bmp.bmHeight as u32;
    let mut bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width as i32,
            biHeight: -(height as i32), // top-down
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };

    let mut pixels = vec![0u8; (width * height * 4) as usize];
    let hdc = CreateCompatibleDC(None);
    let lines = GetDIBits(
        hdc,
        target_hbmp,
        0,
        height,
        Some(pixels.as_mut_ptr() as *mut _),
        &mut bmi,
        DIB_RGB_COLORS,
    );
    let _ = DeleteDC(hdc);

    if !icon_info.hbmColor.is_invalid() {
        let _ = DeleteObject(icon_info.hbmColor);
    }
    if !icon_info.hbmMask.is_invalid() {
        let _ = DeleteObject(icon_info.hbmMask);
    }
    let _ = DestroyIcon(hicon);

    if lines == 0 {
        return None;
    }

    // Конвертируем BGRA -> RGBA и обрабатываем старые иконки без альфа-канала
    let has_alpha = pixels.chunks_exact(4).any(|px| px[3] != 0);
    for px in pixels.chunks_exact_mut(4) {
        px.swap(0, 2);
        if !has_alpha {
            px[3] = 255;
        }
    }

    let mut png_bytes = Vec::with_capacity(2048);
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(&pixels).ok()?;
    }

    let b64 = base64::engine::general_purpose::STANDARD.encode(png_bytes);
    Some(format!("data:image/png;base64,{b64}"))
}

fn icon_hint_for_app(name: &str) -> String {
    let lower = name.to_lowercase();
    if lower.contains("system") || lower.contains("систем") {
        "system".into()
    } else if lower.contains("spotify")
        || lower.contains("music")
        || lower.contains("aimp")
        || lower.contains("foobar")
        || lower.contains("vlc")
        || lower.contains("yandexmusic")
    {
        "music".into()
    } else if lower.contains("chrome")
        || lower.contains("edge")
        || lower.contains("firefox")
        || lower.contains("opera")
        || lower.contains("brave")
        || lower.contains("yandex")
        || lower.contains("browser")
    {
        "browser".into()
    } else if lower.contains("discord")
        || lower.contains("telegram")
        || lower.contains("ayugram")
        || lower.contains("teams")
        || lower.contains("zoom")
        || lower.contains("skype")
    {
        "chat".into()
    } else {
        "game".into()
    }
}

unsafe fn resolve_render_device(
    enumerator: &IMMDeviceEnumerator,
    device_id: Option<&str>,
) -> Option<IMMDevice> {
    if let Some(id) = device_id.filter(|s| !s.is_empty()) {
        let wide: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
        if let Ok(dev) = enumerator.GetDevice(PCWSTR(wide.as_ptr())) {
            return Some(dev);
        }
    }
    default_render_device(enumerator)
}

pub fn list_mixer_channels(_device_id: Option<&str>) -> Vec<MixerChannelInfo> {
    let _com = ComGuard::init();
    unsafe {
        let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return Vec::new();
        };

        let Ok(collection) = enumerator
            .EnumAudioEndpoints(windows::Win32::Media::Audio::eRender, DEVICE_STATE_ACTIVE)
        else {
            return Vec::new();
        };
        let dev_count = collection.GetCount().unwrap_or(0);

        let mut by_key: HashMap<String, MixerChannelInfo> = HashMap::new();
        let mut order: Vec<String> = Vec::new();

        for d in 0..dev_count {
            let Ok(device) = collection.Item(d) else {
                continue;
            };
            let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(session_enum) = manager.GetSessionEnumerator() else {
                continue;
            };
            let count = session_enum.GetCount().unwrap_or(0);

            for i in 0..count {
                let Ok(ctrl) = session_enum.GetSession(i) else {
                    continue;
                };
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let is_system = ctrl2.IsSystemSoundsSession() == S_OK;
                let pid = if is_system {
                    0
                } else {
                    ctrl2.GetProcessId().unwrap_or(0)
                };

                let (exe_path, display_name) = if is_system {
                    (None, "Системные звуки".to_string())
                } else if let Some((path, name)) = process_exe_and_name(pid) {
                    (Some(path), name)
                } else {
                    // Пропускаем уже завершившиеся (Expired) фантомные сессии, если процесс закрыт
                    if ctrl.GetState().ok() == Some(AudioSessionStateExpired) {
                        continue;
                    }
                    if let Some(name) = session_fallback_name(&ctrl2) {
                        (None, name)
                    } else {
                        continue;
                    }
                };

                if display_name.to_lowercase().contains("eqplus") {
                    continue;
                }

                let (volume, muted) = match ctrl.cast::<ISimpleAudioVolume>() {
                    Ok(vol) => {
                        let v = vol.GetMasterVolume().unwrap_or(1.0);
                        let m = vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
                        ((v.clamp(0.0, 1.0) * 100.0).round() as u8, m)
                    }
                    Err(_) => (100, false),
                };

                let peak_lin = ctrl
                    .cast::<IAudioMeterInformation>()
                    .ok()
                    .and_then(|m| m.GetPeakValue().ok())
                    .unwrap_or(0.0);
                let peak_db = linear_to_dbfs(peak_lin, -60.0);

                // Группируем многопроцессные приложения (Discord, Chrome, Firefox, AyuGram) по нормализованному имени.
                let key = if is_system {
                    "system".to_string()
                } else {
                    format!("app:{}", display_name.to_lowercase())
                };

                if let Some(existing) = by_key.get_mut(&key) {
                    existing.peak_left_db = existing.peak_left_db.max(peak_db);
                    existing.peak_right_db = existing.peak_right_db.max(peak_db);
                } else {
                    let icon_data_url = exe_path
                        .as_deref()
                        .and_then(|p| extract_exe_icon_data_url(p));
                    order.push(key.clone());
                    by_key.insert(
                        key.clone(),
                        MixerChannelInfo {
                            id: key,
                            pid,
                            icon_hint: icon_hint_for_app(&display_name),
                            icon_data_url,
                            name: display_name,
                            volume,
                            muted,
                            peak_left_db: peak_db,
                            peak_right_db: peak_db,
                        },
                    );
                }
            }
        }

        order
            .into_iter()
            .filter_map(|k| by_key.remove(&k))
            .collect()
    }
}

pub fn get_master_volume(_device_id: Option<&str>) -> (u8, bool) {
    let _com = ComGuard::init();
    unsafe {
        let Ok(enumerator) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) else {
            return (100, false);
        };
        let Some(dev) = default_render_device(&enumerator) else {
            return (100, false);
        };
        let Ok(ep_vol) = dev.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) else {
            return (100, false);
        };
        let scalar = ep_vol.GetMasterVolumeLevelScalar().unwrap_or(1.0);
        let muted = ep_vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
        ((scalar.clamp(0.0, 1.0) * 100.0).round() as u8, muted)
    }
}

pub fn set_master_volume(_device_id: Option<&str>, volume: u8, muted: bool) -> Result<(), String> {
    let _com = ComGuard::init();
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let dev = default_render_device(&enumerator)
            .ok_or_else(|| "Нет устройства вывода по умолчанию".to_string())?;
        let ep_vol: IAudioEndpointVolume = dev
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;
        let scalar = (volume.min(100) as f32) / 100.0;
        ep_vol
            .SetMasterVolumeLevelScalar(scalar, std::ptr::null())
            .map_err(|e| e.to_string())?;
        let cur_muted = ep_vol.GetMute().map(|b| b.as_bool()).unwrap_or(muted);
        if cur_muted != muted {
            ep_vol
                .SetMute(muted, std::ptr::null())
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

unsafe fn apply_session_channel_balance(dev: &IMMDevice, rel_left: f32, rel_right: f32) -> usize {
    let mut updated = 0usize;
    let Ok(manager) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
        return 0;
    };
    let Ok(session_enum) = manager.GetSessionEnumerator() else {
        return 0;
    };
    let count = session_enum.GetCount().unwrap_or(0);
    for i in 0..count {
        let Ok(ctrl) = session_enum.GetSession(i) else {
            continue;
        };
        if ctrl.GetState().ok() == Some(AudioSessionStateExpired) {
            continue;
        }
        if let Ok(ch_vol) = ctrl.cast::<IChannelAudioVolume>() {
            let n = ch_vol.GetChannelCount().unwrap_or(0);
            if n >= 2 {
                let _ = ch_vol.SetChannelVolume(0, rel_left.clamp(0.0, 1.0), std::ptr::null());
                let _ = ch_vol.SetChannelVolume(1, rel_right.clamp(0.0, 1.0), std::ptr::null());
                updated += 1;
            }
        }
    }
    updated
}

pub fn set_master_balance(_device_id: Option<&str>, balance: f32) -> Result<(), String> {
    let _com = ComGuard::init();
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let dev = default_render_device(&enumerator)
            .ok_or_else(|| "Нет устройства вывода по умолчанию".to_string())?;

        let b = (balance / 100.0).clamp(-1.0, 1.0);
        let rel_left = if b > 0.0 { 1.0 - b } else { 1.0 };
        let rel_right = if b < 0.0 { 1.0 + b } else { 1.0 };

        // Если eqplus_apo.dll активно обрабатывает звук, баланс Л/П применяется в DSP APO,
        // поэтому выравниваем каналы Windows и сессий, чтобы не было двойного ослабления.
        let apo_live = matches!(read_apo_heartbeat(), Some((_, true)));
        if let Ok(ep_vol) = dev.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) {
            if ep_vol.GetChannelCount().unwrap_or(0) >= 2 {
                let master = ep_vol
                    .GetMasterVolumeLevelScalar()
                    .unwrap_or(1.0)
                    .clamp(0.0, 1.0);
                let _ = ep_vol.SetChannelVolumeLevelScalar(0, master, std::ptr::null());
                let _ = ep_vol.SetChannelVolumeLevelScalar(1, master, std::ptr::null());
            }
        }

        if apo_live {
            let _ = apply_session_channel_balance(&dev, 1.0, 1.0);
            return Ok(());
        }

        // Без активного APO всегда применяем программный баланс через IChannelAudioVolume
        // в микшере Windows (до драйвера звуковухи) — это работает на 100% устройств,
        // включая внешние USB-звуковухи (Arturia MiniFuse 1, Focusrite и др.), которые
        // игнорируют аппаратный SetChannelVolumeLevelScalar, хотя возвращают S_OK.
        let updated = apply_session_channel_balance(&dev, rel_left, rel_right);
        if updated == 0 {
            // Если активных стерео-сессий сейчас нет — дополнительно пробуем аппаратный баланс
            if let Ok(ep_vol) = dev.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) {
                if ep_vol.GetChannelCount().unwrap_or(0) >= 2 {
                    let master = ep_vol
                        .GetMasterVolumeLevelScalar()
                        .unwrap_or(1.0)
                        .clamp(0.0, 1.0);
                    let _ = ep_vol.SetChannelVolumeLevelScalar(0, (master * rel_left).clamp(0.0, 1.0), std::ptr::null());
                    let _ = ep_vol.SetChannelVolumeLevelScalar(1, (master * rel_right).clamp(0.0, 1.0), std::ptr::null());
                }
            }
        }
        Ok(())
    }
}

unsafe fn apply_mixer_channel_on_device(
    device: &IMMDevice,
    target_is_system: bool,
    target_app: Option<&str>,
    target_pid: Option<u32>,
    vol_f32: f32,
    muted: bool,
) -> usize {
    let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
        return 0;
    };
    let Ok(session_enum) = manager.GetSessionEnumerator() else {
        return 0;
    };
    let count = session_enum.GetCount().unwrap_or(0);
    let mut matched_count = 0usize;

    for i in 0..count {
        let Ok(ctrl) = session_enum.GetSession(i) else {
            continue;
        };
        if ctrl.GetState().ok() == Some(AudioSessionStateExpired) {
            continue;
        }
        let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
            continue;
        };
        let is_system = ctrl2.IsSystemSoundsSession() == S_OK;
        let pid = if is_system {
            0
        } else {
            ctrl2.GetProcessId().unwrap_or(0)
        };

        let matched = if target_is_system {
            is_system
        } else if is_system {
            false
        } else if let Some(app_name) = target_app {
            let proc_name = process_name_for_pid(pid)
                .or_else(|| session_fallback_name(&ctrl2))
                .unwrap_or_else(|| format!("Приложение #{pid}"))
                .to_lowercase();
            proc_name == app_name
        } else {
            target_pid == Some(pid)
        };

        if matched {
            if let Ok(vol) = ctrl.cast::<ISimpleAudioVolume>() {
                let _ = vol.SetMasterVolume(vol_f32, std::ptr::null());
                let _ = vol.SetMute(muted, std::ptr::null());
                matched_count += 1;
            }
        }
    }
    matched_count
}

pub fn set_mixer_channel(
    _device_id: Option<&str>,
    channel_id: &str,
    volume: u8,
    muted: bool,
) -> Result<(), String> {
    let _com = ComGuard::init();
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;

        let target_is_system = channel_id == "system";
        let target_app = channel_id.strip_prefix("app:");
        let target_pid: Option<u32> = channel_id
            .strip_prefix("pid:")
            .and_then(|s| s.parse::<u32>().ok());
        let vol_f32 = (volume.min(100) as f32) / 100.0;

        // Сначала мгновенно применяем к активному устройству по умолчанию (без перебора всех остальных выходов)
        if let Some(default_dev) = default_render_device(&enumerator) {
            if apply_mixer_channel_on_device(
                &default_dev,
                target_is_system,
                target_app,
                target_pid,
                vol_f32,
                muted,
            ) > 0
            {
                return Ok(());
            }
        }

        // Если на основном устройстве сессия не найдена (например, программа выводит на второй монитор/наушники) — проверяем остальные
        let collection = enumerator
            .EnumAudioEndpoints(windows::Win32::Media::Audio::eRender, DEVICE_STATE_ACTIVE)
            .map_err(|e| e.to_string())?;
        let dev_count = collection.GetCount().unwrap_or(0);
        for d in 0..dev_count {
            if let Ok(device) = collection.Item(d) {
                let _ = apply_mixer_channel_on_device(
                    &device,
                    target_is_system,
                    target_app,
                    target_pid,
                    vol_f32,
                    muted,
                );
            }
        }
        Ok(())
    }
}

/// Проверяет исходный указатель кучи из `GetMixFormat()` (а не усечённую копию на стеке).
unsafe fn is_ieee_float_ptr(fmt_ptr: *const WAVEFORMATEX) -> bool {
    if fmt_ptr.is_null() {
        return false;
    }
    let fmt = &*fmt_ptr;
    if fmt.wFormatTag == WAVE_FORMAT_IEEE_FLOAT {
        return true;
    }
    if fmt.wFormatTag == WAVE_FORMAT_EXTENSIBLE as u16 && fmt.cbSize >= 22 {
        let ext = &*(fmt_ptr as *const WAVEFORMATEXTENSIBLE);
        let sub = std::ptr::addr_of!(ext.SubFormat).read_unaligned();
        return sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
    }
    false
}

/// Преобразует сырые байты пакета WASAPI в чередующиеся стереосэмплы `f32`.
unsafe fn decode_to_stereo_f32(
    data: *const u8,
    frames: usize,
    channels: usize,
    bits: u16,
    is_float: bool,
    silent: bool,
    out: &mut Vec<f32>,
) {
    out.clear();
    out.resize(frames * 2, 0.0);
    if silent || data.is_null() || channels == 0 || frames == 0 {
        return;
    }

    if is_float && bits == 32 {
        let slice = std::slice::from_raw_parts(data as *const f32, frames * channels);
        for f in 0..frames {
            let l = slice[f * channels];
            let r = if channels > 1 {
                slice[f * channels + 1]
            } else {
                l
            };
            out[f * 2] = l;
            out[f * 2 + 1] = r;
        }
    } else if !is_float && bits == 16 {
        let slice = std::slice::from_raw_parts(data as *const i16, frames * channels);
        for f in 0..frames {
            let l = slice[f * channels] as f32 / 32768.0;
            let r = if channels > 1 {
                slice[f * channels + 1] as f32 / 32768.0
            } else {
                l
            };
            out[f * 2] = l;
            out[f * 2 + 1] = r;
        }
    } else if !is_float && bits == 32 {
        let slice = std::slice::from_raw_parts(data as *const i32, frames * channels);
        for f in 0..frames {
            let l = slice[f * channels] as f32 / 2_147_483_648.0;
            let r = if channels > 1 {
                slice[f * channels + 1] as f32 / 2_147_483_648.0
            } else {
                l
            };
            out[f * 2] = l;
            out[f * 2 + 1] = r;
        }
    } else if !is_float && bits == 24 {
        let bytes = std::slice::from_raw_parts(data, frames * channels * 3);
        for f in 0..frames {
            let base_l = (f * channels) * 3;
            let s_l = ((bytes[base_l] as i32)
                | ((bytes[base_l + 1] as i32) << 8)
                | ((bytes[base_l + 2] as i8 as i32) << 16)) as f32
                / 8_388_608.0;
            let s_r = if channels > 1 {
                let base_r = (f * channels + 1) * 3;
                ((bytes[base_r] as i32)
                    | ((bytes[base_r + 1] as i32) << 8)
                    | ((bytes[base_r + 2] as i8 as i32) << 16)) as f32
                    / 8_388_608.0
            } else {
                s_l
            };
            out[f * 2] = s_l;
            out[f * 2 + 1] = s_r;
        }
    }
}

unsafe fn encode_from_stereo_f32(
    stereo: &[f32],
    dst: *mut u8,
    frames: usize,
    channels: usize,
    bits: u16,
    is_float: bool,
) {
    if dst.is_null() || channels == 0 || frames == 0 {
        return;
    }
    if is_float && bits == 32 {
        let out = std::slice::from_raw_parts_mut(dst as *mut f32, frames * channels);
        out.fill(0.0);
        for f in 0..frames {
            let l = stereo[f * 2];
            let r = stereo[f * 2 + 1];
            out[f * channels] = l;
            if channels > 1 {
                out[f * channels + 1] = r;
            }
        }
    } else if !is_float && bits == 16 {
        let out = std::slice::from_raw_parts_mut(dst as *mut i16, frames * channels);
        out.fill(0);
        for f in 0..frames {
            let l = (stereo[f * 2].clamp(-1.0, 1.0) * 32767.0) as i16;
            let r = (stereo[f * 2 + 1].clamp(-1.0, 1.0) * 32767.0) as i16;
            out[f * channels] = l;
            if channels > 1 {
                out[f * channels + 1] = r;
            }
        }
    }
}

unsafe fn read_mic_peak_db(enumerator: &IMMDeviceEnumerator, mic_id: &str, gain_db: f32) -> f32 {
    let device = if !mic_id.is_empty() {
        let wide: Vec<u16> = mic_id.encode_utf16().chain(std::iter::once(0)).collect();
        enumerator
            .GetDevice(PCWSTR(wide.as_ptr()))
            .ok()
            .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eMultimedia).ok())
            .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole).ok())
    } else {
        enumerator
            .GetDefaultAudioEndpoint(eCapture, eMultimedia)
            .or_else(|_| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole))
            .ok()
    };

    let Some(dev) = device else {
        return -60.0;
    };
    let peak = dev
        .Activate::<IAudioMeterInformation>(CLSCTX_ALL, None)
        .ok()
        .and_then(|m| m.GetPeakValue().ok())
        .unwrap_or(0.0);
    let linear = peak * 10.0_f32.powf(gain_db / 20.0);
    linear_to_dbfs(linear, -60.0)
}

/// Встроенный музыкальный тестовый цикл DSP (глубокий бас + тёплый синт-аккорд + хай-хэт),
/// обрабатываемый в реальном времени через `EqDspProcessor` для проверки басов, EQ и усиления >100%.
pub fn spawn_test_sound_thread(
    settings: Arc<Mutex<EqSettings>>,
    selected_device: Arc<Mutex<String>>,
    running: Arc<AtomicBool>,
) {
    std::thread::Builder::new()
        .name("eqplus-dsp-test-synth".into())
        .spawn(move || {
            let _com = ComGuard::init();
            let _ = run_test_sound_loop(&settings, &selected_device, &running);
            running.store(false, Ordering::SeqCst);
        })
        .ok();
}

fn run_test_sound_loop(
    settings: &Arc<Mutex<EqSettings>>,
    selected_device: &Arc<Mutex<String>>,
    running: &Arc<AtomicBool>,
) -> Result<(), String> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let target_id = selected_device
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        let device = resolve_render_device(&enumerator, Some(&target_id))
            .ok_or_else(|| "Нет устройства вывода".to_string())?;

        let client: IAudioClient = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;
        let fmt_ptr = client.GetMixFormat().map_err(|e| e.to_string())?;
        if fmt_ptr.is_null() {
            return Err("Null mix format".into());
        }

        let sample_rate = (*fmt_ptr).nSamplesPerSec;
        let channels = (*fmt_ptr).nChannels as usize;
        let bits = (*fmt_ptr).wBitsPerSample;
        let is_float = is_ieee_float_ptr(fmt_ptr);

        let init_res = client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 250_000, 0, fmt_ptr, None);
        CoTaskMemFree(Some(fmt_ptr as _));
        init_res.map_err(|e| e.to_string())?;

        let buf_frames = client.GetBufferSize().map_err(|e| e.to_string())?;
        let render: IAudioRenderClient = client.GetService().map_err(|e| e.to_string())?;
        client.Start().map_err(|e| e.to_string())?;

        let mut last_settings = settings.lock().map(|s| s.clone()).unwrap_or_default();
        let mut dsp = EqDspProcessor::new(sample_rate as f32, &last_settings);
        let mut stereo_buf = Vec::<f32>::with_capacity(buf_frames as usize * 2);

        let mut sample_idx: u64 = 0;
        let sr = sample_rate as f32;
        let mut rng: u32 = 0x1234_5678;

        while running.load(Ordering::SeqCst) {
            if let Ok(curr) = settings.lock() {
                if *curr != last_settings {
                    last_settings = curr.clone();
                    dsp.update_settings(&last_settings);
                }
            }

            let padding = client.GetCurrentPadding().unwrap_or(buf_frames);
            let avail = buf_frames.saturating_sub(padding) as usize;
            if avail > 0 {
                stereo_buf.clear();
                stereo_buf.resize(avail * 2, 0.0);

                for f in 0..avail {
                    let t = sample_idx as f32 / sr;
                    sample_idx += 1;

                    // Фаза бита 120 BPM (0.5 сек на удар)
                    let beat_pos = (t * 2.0) % 1.0;
                    // Плотный саб-бас бочки (плавное снижение от 60 Гц)
                    let kick_env = (-beat_pos * 10.0).exp();
                    let kick = (2.0 * PI * (58.0 + 42.0 * (-beat_pos * 24.0).exp()) * t).sin()
                        * kick_env
                        * 0.30;

                    // Тёплый стерео-аккорд синта (C3, G3, B3, E4)
                    let chord_l = 0.08 * (2.0 * PI * 130.81 * t).sin()
                        + 0.06 * (2.0 * PI * 196.0 * t).sin()
                        + 0.05 * (2.0 * PI * 329.63 * t).sin();
                    let chord_r = 0.08 * (2.0 * PI * 130.81 * t).sin()
                        + 0.06 * (2.0 * PI * 246.94 * t).sin()
                        + 0.05 * (2.0 * PI * 392.0 * t).sin();

                    // Чёткий хай-хэт на слабую долю для проверки верхов и чёткости
                    rng = rng.wrapping_mul(1664525).wrapping_add(1013904223);
                    let noise = ((rng >> 16) as f32 / 32768.0) - 1.0;
                    let hat_pos = ((t * 4.0) + 0.5) % 1.0;
                    let hat = noise * (-hat_pos * 35.0).exp() * 0.07;

                    stereo_buf[f * 2] = kick + chord_l + hat;
                    stereo_buf[f * 2 + 1] = kick + chord_r + hat;
                }

                dsp.process_interleaved_stereo(&mut stereo_buf);

                if let Ok(dst) = render.GetBuffer(avail as u32) {
                    encode_from_stereo_f32(&stereo_buf, dst, avail, channels, bits, is_float);
                    let _ = render.ReleaseBuffer(avail as u32, 0);
                }
            }

            std::thread::sleep(Duration::from_millis(8));
        }

        let _ = client.Stop();
        Ok(())
    }
}

/// Запускает фоновые потоки WASAPI для телеметрии, DSP-роутера и микрофона.
pub fn spawn_engine_thread(
    settings: Arc<Mutex<EqSettings>>,
    selected_device: Arc<Mutex<String>>,
    mic_settings: Arc<Mutex<MicSettings>>,
    mic_capture_active: Arc<AtomicBool>,
    telemetry: Arc<Mutex<TelemetrySnapshot>>,
) {
    let mic_settings_for_mic = Arc::clone(&mic_settings);
    let mic_active_for_mic = Arc::clone(&mic_capture_active);
    let telemetry_for_mic = Arc::clone(&telemetry);
    std::thread::Builder::new()
        .name("eqplus-mic-engine".into())
        .spawn(move || {
            let _com = ComGuard::init();
            loop {
                let want_mic = mic_active_for_mic.load(Ordering::Relaxed)
                    || mic_settings_for_mic
                        .lock()
                        .map(|m| m.listen_to_device)
                        .unwrap_or(false);
                if !want_mic {
                    if let Ok(mut t) = telemetry_for_mic.lock() {
                        t.mic_left_db = -60.0;
                        t.mic_right_db = -60.0;
                    }
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                }
                if let Err(_err) =
                    run_mic_session(&mic_settings_for_mic, &mic_active_for_mic, &telemetry_for_mic)
                {
                    if let Ok(mut t) = telemetry_for_mic.lock() {
                        t.mic_left_db = -60.0;
                        t.mic_right_db = -60.0;
                    }
                    std::thread::sleep(Duration::from_millis(800));
                }
            }
        })
        .ok();

    std::thread::Builder::new()
        .name("eqplus-wasapi-engine".into())
        .spawn(move || {
            let _com = ComGuard::init();
            loop {
                if let Err(_err) =
                    run_wasapi_session(&settings, &selected_device, &mic_settings, &telemetry)
                {
                    if let Ok(mut t) = telemetry.lock() {
                        t.live_audio_active = false;
                        t.engine_mode = "Переподключение аудио...".into();
                    }
                    std::thread::sleep(Duration::from_millis(800));
                }
            }
        })
        .ok();
}

fn resample_stereo_linear(src: &[f32], src_sr: u32, dst_sr: u32, out: &mut Vec<f32>) {
    out.clear();
    let src_frames = src.len() / 2;
    if src_frames == 0 || src_sr == 0 || dst_sr == 0 {
        return;
    }
    if src_sr == dst_sr {
        out.extend_from_slice(src);
        return;
    }
    let ratio = src_sr as f64 / dst_sr as f64;
    let dst_frames = ((src_frames as f64) / ratio).round().max(1.0) as usize;
    out.reserve(dst_frames * 2);
    for i in 0..dst_frames {
        let pos = i as f64 * ratio;
        let idx = (pos as usize).min(src_frames - 1);
        let next = (idx + 1).min(src_frames - 1);
        let frac = (pos - idx as f64) as f32;
        let l = src[idx * 2] * (1.0 - frac) + src[next * 2] * frac;
        let r = src[idx * 2 + 1] * (1.0 - frac) + src[next * 2 + 1] * frac;
        out.push(l);
        out.push(r);
    }
}

fn run_mic_session(
    mic_settings: &Arc<Mutex<MicSettings>>,
    mic_capture_active: &Arc<AtomicBool>,
    telemetry: &Arc<Mutex<TelemetrySnapshot>>,
) -> Result<(), String> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;

        let initial_mic = mic_settings.lock().map(|m| m.clone()).unwrap_or_default();
        let capture_dev = if !initial_mic.device_id.is_empty() {
            let wide: Vec<u16> = initial_mic
                .device_id
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            enumerator
                .GetDevice(PCWSTR(wide.as_ptr()))
                .ok()
                .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eMultimedia).ok())
                .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole).ok())
        } else {
            enumerator
                .GetDefaultAudioEndpoint(eCapture, eMultimedia)
                .ok()
                .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole).ok())
        }
        .ok_or_else(|| "Нет микрофона".to_string())?;

        let active_mic_id = device_id_string(&capture_dev);
        let cap_client: IAudioClient = capture_dev
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;
        let fmt_ptr = cap_client.GetMixFormat().map_err(|e| e.to_string())?;
        if fmt_ptr.is_null() {
            return Err("Null mic format".into());
        }
        let sample_rate = (*fmt_ptr).nSamplesPerSec;
        let channels = (*fmt_ptr).nChannels as usize;
        let bits = (*fmt_ptr).wBitsPerSample;
        let is_float = is_ieee_float_ptr(fmt_ptr);

        let init_res = cap_client.Initialize(
            AUDCLNT_SHAREMODE_SHARED,
            0,
            200_000,
            0,
            fmt_ptr,
            None,
        );
        CoTaskMemFree(Some(fmt_ptr as _));
        init_res.map_err(|e| e.to_string())?;

        let capture: IAudioCaptureClient = cap_client.GetService().map_err(|e| e.to_string())?;
        cap_client.Start().map_err(|e| e.to_string())?;

        let mut monitor_stream: Option<(IAudioClient, IAudioRenderClient, u32, u32, usize, u16, bool, String)> = None;
        let mut stereo_buf: Vec<f32> = Vec::with_capacity(2048);
        let mut resampled_buf: Vec<f32> = Vec::with_capacity(2048);

        let mut voice_dsp = MicVoiceDsp::new(sample_rate as f32, 2);
        voice_dsp.update_from_settings(&initial_mic, true);
        let mut mic_apo_live = apo_installer::get_mic_apo_status(&active_mic_id).processing_live;

        let mut smooth_l = -60.0_f32;
        let mut smooth_r = -60.0_f32;
        let mut last_check = Instant::now();
        let mut last_push = Instant::now();

        loop {
            let cur_mic = mic_settings.lock().map(|m| m.clone()).unwrap_or_default();
            voice_dsp.update_from_settings(&cur_mic, true);

            if !mic_capture_active.load(Ordering::Relaxed) && !cur_mic.listen_to_device {
                let _ = cap_client.Stop();
                if let Some((rc_client, ..)) = monitor_stream {
                    let _ = rc_client.Stop();
                }
                return Ok(());
            }

            if last_check.elapsed() > Duration::from_secs(1) {
                last_check = Instant::now();
                mic_apo_live = apo_installer::get_mic_apo_status(&active_mic_id).processing_live;
                if !cur_mic.device_id.is_empty() && cur_mic.device_id != active_mic_id {
                    let _ = cap_client.Stop();
                    if let Some((rc_client, ..)) = monitor_stream {
                        let _ = rc_client.Stop();
                    }
                    return Ok(());
                }
                if let Some((_, _, _, _, _, _, _, ref mon_dev_id)) = monitor_stream {
                    let cur_def = default_render_device(&enumerator)
                        .map(|d| device_id_string(&d))
                        .unwrap_or_default();
                    if !cur_def.is_empty() && cur_def != *mon_dev_id {
                        if let Some((rc_client, ..)) = monitor_stream.take() {
                            let _ = rc_client.Stop();
                        }
                    }
                }
            }

            // Открываем или закрываем поток прослушивания микрофона по требованию
            if cur_mic.listen_to_device && monitor_stream.is_none() {
                if let Some(out_dev) = default_render_device(&enumerator) {
                    let out_id = device_id_string(&out_dev);
                    if let Ok(r_client) = out_dev.Activate::<IAudioClient>(CLSCTX_ALL, None) {
                        if let Ok(r_fmt_ptr) = r_client.GetMixFormat() {
                            if !r_fmt_ptr.is_null() {
                                let r_sr = (*r_fmt_ptr).nSamplesPerSec;
                                let r_ch = (*r_fmt_ptr).nChannels as usize;
                                let r_bits = (*r_fmt_ptr).wBitsPerSample;
                                let r_float = is_ieee_float_ptr(r_fmt_ptr);
                                if r_client
                                    .Initialize(
                                        AUDCLNT_SHAREMODE_SHARED,
                                        0,
                                        250_000,
                                        0,
                                        r_fmt_ptr,
                                        None,
                                    )
                                    .is_ok()
                                {
                                    if let (Ok(buf_frames), Ok(r_render)) = (
                                        r_client.GetBufferSize(),
                                        r_client.GetService::<IAudioRenderClient>(),
                                    ) {
                                        if r_client.Start().is_ok() {
                                            monitor_stream = Some((
                                                r_client, r_render, buf_frames, r_sr, r_ch, r_bits, r_float, out_id,
                                            ));
                                        }
                                    }
                                }
                                CoTaskMemFree(Some(r_fmt_ptr as _));
                            }
                        }
                    }
                }
            } else if !cur_mic.listen_to_device && monitor_stream.is_some() {
                if let Some((rc_client, ..)) = monitor_stream.take() {
                    let _ = rc_client.Stop();
                }
            }

            let spk_db = telemetry
                .lock()
                .map(|t| t.left_db.max(t.right_db))
                .unwrap_or(-60.0);

            // Коэффициент приглушения эха при громком звуке с колонок и включённом подавлении эха
            let echo_duck = if cur_mic.echo_cancellation && spk_db > -28.0 {
                let excess = ((spk_db + 28.0) / 28.0).clamp(0.0, 1.0);
                1.0 - 0.72 * excess
            } else {
                1.0
            };

            let mut packet_len = capture.GetNextPacketSize().map_err(|e| e.to_string())?;
            let mut peak_l = 0.0_f32;
            let mut peak_r = 0.0_f32;
            let mut got = false;

            while packet_len > 0 {
                let mut data_ptr = std::ptr::null_mut();
                let mut num_frames = 0u32;
                let mut flags = 0u32;
                capture
                    .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                    .map_err(|e| e.to_string())?;

                let silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0;
                decode_to_stereo_f32(
                    data_ptr,
                    num_frames as usize,
                    channels,
                    bits,
                    is_float,
                    silent,
                    &mut stereo_buf,
                );
                capture.ReleaseBuffer(num_frames).map_err(|e| e.to_string())?;

                if num_frames > 0 {
                    got = true;
                    // Если системный Mic APO уже обрабатывает поток в audiodg.exe — не применяем DSP дважды!
                    if !mic_apo_live {
                        voice_dsp.process_interleaved(&mut stereo_buf, num_frames as usize, 2);
                    }
                    for fr in stereo_buf.chunks_exact_mut(2) {
                        let l = (fr[0] * echo_duck).clamp(-1.0, 1.0);
                        let r = (fr[1] * echo_duck).clamp(-1.0, 1.0);
                        fr[0] = l;
                        fr[1] = r;
                        peak_l = peak_l.max(l.abs());
                        peak_r = peak_r.max(r.abs());
                    }

                    if let Some((ref r_client, ref r_render, buf_frames, r_sr, r_ch, r_bits, r_float, _)) =
                        monitor_stream
                    {
                        resample_stereo_linear(&stereo_buf, sample_rate, r_sr, &mut resampled_buf);
                        let out_frames = (resampled_buf.len() / 2) as u32;
                        if let Ok(padding) = r_client.GetCurrentPadding() {
                            let avail = buf_frames.saturating_sub(padding);
                            let to_write = out_frames.min(avail);
                            if to_write > 0 {
                                if let Ok(dst_ptr) = r_render.GetBuffer(to_write) {
                                    encode_from_stereo_f32(
                                        &resampled_buf,
                                        dst_ptr,
                                        to_write as usize,
                                        r_ch,
                                        r_bits,
                                        r_float,
                                    );
                                    let _ = r_render.ReleaseBuffer(to_write, 0);
                                }
                            }
                        }
                    }
                }

                packet_len = capture.GetNextPacketSize().map_err(|e| e.to_string())?;
            }

            if got {
                let db_l = linear_to_dbfs(peak_l, -60.0);
                let db_r = linear_to_dbfs(peak_r, -60.0);
                smooth_l = if db_l > smooth_l { smooth_l * 0.3 + db_l * 0.7 } else { smooth_l * 0.8 + db_l * 0.2 };
                smooth_r = if db_r > smooth_r { smooth_r * 0.3 + db_r * 0.7 } else { smooth_r * 0.8 + db_r * 0.2 };
            } else {
                smooth_l = (smooth_l - 2.0).max(-60.0);
                smooth_r = (smooth_r - 2.0).max(-60.0);
            }

            if last_push.elapsed() >= Duration::from_millis(33) {
                last_push = Instant::now();
                if let Ok(mut t) = telemetry.lock() {
                    t.mic_left_db = smooth_l;
                    t.mic_right_db = smooth_r;
                }
            }

            std::thread::sleep(Duration::from_millis(8));
        }
    }
}

fn run_wasapi_session(
    settings: &Arc<Mutex<EqSettings>>,
    selected_device: &Arc<Mutex<String>>,
    _mic_settings: &Arc<Mutex<MicSettings>>,
    telemetry: &Arc<Mutex<TelemetrySnapshot>>,
) -> Result<(), String> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;

        let default_device =
            default_render_device(&enumerator).ok_or_else(|| "Нет устройства вывода".to_string())?;
        let default_id = device_id_string(&default_device);
        let target_id = selected_device
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();

        // Захват loopback с устройства вывода Windows по умолчанию (eMultimedia).
        let cap_client: IAudioClient = default_device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;
        let fmt_ptr = cap_client.GetMixFormat().map_err(|e| e.to_string())?;
        if fmt_ptr.is_null() {
            return Err("Null WASAPI mix format".into());
        }

        let sample_rate = (*fmt_ptr).nSamplesPerSec;
        let channels = (*fmt_ptr).nChannels as usize;
        let bits = (*fmt_ptr).wBitsPerSample;
        let is_float = is_ieee_float_ptr(fmt_ptr);

        let init_res = cap_client.Initialize(
            AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_LOOPBACK,
            200_000,
            0,
            fmt_ptr,
            None,
        );
        CoTaskMemFree(Some(fmt_ptr as _));
        init_res.map_err(|e| e.to_string())?;

        let capture: IAudioCaptureClient = cap_client.GetService().map_err(|e| e.to_string())?;

        // Кросс-девайс DSP-роутер ТОЛЬКО когда устройство по умолчанию в Windows — виртуальный кабель
        // (например, VB-Cable / VoiceMeeter -> Наушники/Колонки).
        // Никогда не дублируем звук между двумя физическими выходами (наушники + динамики ноутбука),
        // чтобы не вызывать двойное воспроизведение с задержкой loopback.
        let default_name = device_prop_string(&default_device, &PKEY_Device_FriendlyName).to_lowercase();
        let default_is_virtual_cable = default_name.contains("vb-audio")
            || default_name.contains("cable input")
            || default_name.contains("voicemeeter")
            || default_name.contains("virtual audio");
        let mut render_stream: Option<(IAudioClient, IAudioRenderClient, u32, usize, u16, bool)> =
            None;
        let routing_cross_device =
            default_is_virtual_cable && !target_id.is_empty() && target_id != default_id;
        if routing_cross_device {
            if let Some(target_dev) = resolve_render_device(&enumerator, Some(&target_id)) {
                if let Ok(r_client) = target_dev.Activate::<IAudioClient>(CLSCTX_ALL, None) {
                    if let Ok(r_fmt_ptr) = r_client.GetMixFormat() {
                        if !r_fmt_ptr.is_null() {
                            let r_sr = (*r_fmt_ptr).nSamplesPerSec;
                            let r_ch = (*r_fmt_ptr).nChannels as usize;
                            let r_bits = (*r_fmt_ptr).wBitsPerSample;
                            let r_float = is_ieee_float_ptr(r_fmt_ptr);
                            if r_sr == sample_rate
                                && r_client
                                    .Initialize(
                                        AUDCLNT_SHAREMODE_SHARED,
                                        0,
                                        250_000,
                                        0,
                                        r_fmt_ptr,
                                        None,
                                    )
                                    .is_ok()
                            {
                                if let (Ok(buf_frames), Ok(r_render)) = (
                                    r_client.GetBufferSize(),
                                    r_client.GetService::<IAudioRenderClient>(),
                                ) {
                                    if r_client.Start().is_ok() {
                                        render_stream = Some((
                                            r_client, r_render, buf_frames, r_ch, r_bits, r_float,
                                        ));
                                    }
                                }
                            }
                            CoTaskMemFree(Some(r_fmt_ptr as _));
                        }
                    }
                }
            }
        }

        cap_client.Start().map_err(|e| e.to_string())?;

        let mut last_settings = settings.lock().map(|s| s.clone()).unwrap_or_default();
        let _ = write_live_dsp_config(&last_settings);
        let mut ext_apo_active = apo_bridge::sync_apo_config(&last_settings);
        let active_guid = apo_installer::extract_device_guid(if routing_cross_device {
            &target_id
        } else {
            &default_id
        });
        let mut native_apo_attached = apo_installer::is_apo_attached_to_guid(&active_guid);
        let mut dsp = EqDspProcessor::new(sample_rate as f32, &last_settings);
        let mut fft = SpectrumAnalyzerDsp::new(sample_rate as f32);
        let mut stereo_buf: Vec<f32> = Vec::with_capacity(4096);

        let mut smooth_l = -60.0_f32;
        let mut smooth_r = -60.0_f32;
        let mut peak_hold_l = -60.0_f32;
        let mut peak_hold_r = -60.0_f32;
        let mut peak_hold_l_at = Instant::now();
        let mut peak_hold_r_at = Instant::now();
        let mut last_device_check = Instant::now();
        let mut last_telemetry_push = Instant::now();
        let mut last_clip_at: Option<Instant> = None;

        loop {
            let loop_start = Instant::now();

            if let Ok(curr) = settings.lock() {
                if *curr != last_settings {
                    last_settings = curr.clone();
                    dsp.update_settings(&last_settings);
                    let _ = write_live_dsp_config(&last_settings);
                    ext_apo_active = apo_bridge::sync_apo_config(&last_settings);
                }
            }

            if last_device_check.elapsed() > Duration::from_secs(1) {
                last_device_check = Instant::now();
                native_apo_attached = apo_installer::is_apo_attached_to_guid(&active_guid);
                let current_target = selected_device
                    .lock()
                    .map(|s| s.clone())
                    .unwrap_or_default();
                let current_default = default_render_device(&enumerator)
                    .map(|d| device_id_string(&d))
                    .unwrap_or_default();
                if current_target != target_id || current_default != default_id {
                    let _ = cap_client.Stop();
                    if let Some((rc, ..)) = render_stream {
                        let _ = rc.Stop();
                    }
                    return Ok(());
                }
            }

            let native_apo_live = read_apo_heartbeat().map(|(_, fresh)| fresh).unwrap_or(false);
            let apo_active = native_apo_attached || native_apo_live || ext_apo_active;
            let engine_mode = if render_stream.is_some() {
                "WASAPI DSP-роутер".to_string()
            } else if native_apo_live {
                "EQPLUS APO (Активен)".to_string()
            } else if native_apo_attached {
                "EQPLUS APO (Готов)".to_string()
            } else if ext_apo_active {
                "APO Системный EQ".to_string()
            } else {
                "WASAPI Монитор".to_string()
            };

            let mut packet_len = capture.GetNextPacketSize().map_err(|e| e.to_string())?;
            let mut got_frames = false;
            let mut frame_peak_l = 0.0_f32;
            let mut frame_peak_r = 0.0_f32;
            let mut frame_clipped = false;

            while packet_len > 0 {
                let mut data_ptr = std::ptr::null_mut();
                let mut num_frames = 0u32;
                let mut flags = 0u32;
                capture
                    .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                    .map_err(|e| e.to_string())?;

                let silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0;
                decode_to_stereo_f32(
                    data_ptr,
                    num_frames as usize,
                    channels,
                    bits,
                    is_float,
                    silent,
                    &mut stereo_buf,
                );
                capture
                    .ReleaseBuffer(num_frames)
                    .map_err(|e| e.to_string())?;

                if num_frames > 0 {
                    got_frames = true;
                    let (pl, pr, clipped) = if (native_apo_live || ext_apo_active) && render_stream.is_none() {
                        let mut pl = 0.0_f32;
                        let mut pr = 0.0_f32;
                        for fr in stereo_buf.chunks_exact(2) {
                            pl = pl.max(fr[0].abs());
                            pr = pr.max(fr[1].abs());
                        }
                        (pl, pr, pl > 0.985 || pr > 0.985)
                    } else {
                        dsp.process_interleaved_stereo(&mut stereo_buf)
                    };

                    frame_peak_l = frame_peak_l.max(pl);
                    frame_peak_r = frame_peak_r.max(pr);
                    frame_clipped |= clipped;

                    fft.push_interleaved_stereo(&stereo_buf);

                    if let Some((ref r_client, ref r_render, buf_frames, r_ch, r_bits, r_float)) =
                        render_stream
                    {
                        if let Ok(padding) = r_client.GetCurrentPadding() {
                            let avail = buf_frames.saturating_sub(padding);
                            let to_write = num_frames.min(avail);
                            if to_write > 0 {
                                if let Ok(dst_ptr) = r_render.GetBuffer(to_write) {
                                    encode_from_stereo_f32(
                                        &stereo_buf,
                                        dst_ptr,
                                        to_write as usize,
                                        r_ch,
                                        r_bits,
                                        r_float,
                                    );
                                    let _ = r_render.ReleaseBuffer(to_write, 0);
                                }
                            }
                        }
                    }
                }

                packet_len = capture.GetNextPacketSize().map_err(|e| e.to_string())?;
            }

            let now = Instant::now();
            if got_frames {
                let l_db = linear_to_dbfs(frame_peak_l, -60.0);
                let r_db = linear_to_dbfs(frame_peak_r, -60.0);
                smooth_l = if l_db > smooth_l {
                    l_db
                } else {
                    (smooth_l - 1.6).max(l_db)
                };
                smooth_r = if r_db > smooth_r {
                    r_db
                } else {
                    (smooth_r - 1.6).max(r_db)
                };
                if frame_clipped {
                    last_clip_at = Some(now);
                }
            } else {
                smooth_l = (smooth_l - 1.8).max(-60.0);
                smooth_r = (smooth_r - 1.8).max(-60.0);
            }

            if smooth_l >= peak_hold_l {
                peak_hold_l = smooth_l;
                peak_hold_l_at = now;
            } else if now.duration_since(peak_hold_l_at) > Duration::from_millis(1200) {
                peak_hold_l = (peak_hold_l - 1.0).max(smooth_l);
            }

            if smooth_r >= peak_hold_r {
                peak_hold_r = smooth_r;
                peak_hold_r_at = now;
            } else if now.duration_since(peak_hold_r_at) > Duration::from_millis(1200) {
                peak_hold_r = (peak_hold_r - 1.0).max(smooth_r);
            }

            let work_us = loop_start.elapsed().as_micros() as f32;

            if last_telemetry_push.elapsed() >= Duration::from_millis(33) {
                last_telemetry_push = now;
                let spectrum = fft.compute_bands_db();

                let clipping = last_clip_at
                    .map(|at| now.duration_since(at) < Duration::from_millis(500))
                    .unwrap_or(false);

                if let Ok(mut t) = telemetry.lock() {
                    t.left_db = smooth_l;
                    t.right_db = smooth_r;
                    t.peak_left_db = peak_hold_l;
                    t.peak_right_db = peak_hold_r;
                    t.clipping = clipping;
                    t.spectrum = spectrum;
                    t.latency_ms = if render_stream.is_some() { 5.3 } else { 3.2 };
                    t.cpu_percent = ((work_us / 10_000.0) * 100.0).clamp(0.1, 99.0);
                    t.engine_mode = engine_mode.clone();
                    t.apo_active = apo_active;
                    t.live_audio_active = smooth_l > -58.0 || smooth_r > -58.0;
                }
            }

            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

/// Открывает короткий (250 мс) полностью беззвучный WASAPI Shared-поток на выбранном устройстве,
/// чтобы Windows `audiodg.exe` мгновенно загрузил `eqplus_apo.dll` и записал heartbeat (`apo_status.bin`).
pub fn probe_silent_stream(device_id: &str) {
    let _com = ComGuard::init();
    unsafe {
        let Ok(enumerator): windows::core::Result<IMMDeviceEnumerator> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return;
        };

        let device = if !device_id.is_empty() {
            let wide: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();
            enumerator
                .GetDevice(PCWSTR(wide.as_ptr()))
                .ok()
                .or_else(|| default_render_device(&enumerator))
        } else {
            default_render_device(&enumerator)
        };

        let Some(device) = device else {
            return;
        };

        let Ok(client) = device.Activate::<IAudioClient>(CLSCTX_ALL, None) else {
            return;
        };
        let Ok(fmt_ptr) = client.GetMixFormat() else {
            return;
        };

        // 100 мс буфер в Shared-режиме (100ns единицы = 1_000_000)
        if client
            .Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 1_000_000, 0, fmt_ptr, None)
            .is_err()
        {
            CoTaskMemFree(Some(fmt_ptr as *const _));
            return;
        }
        CoTaskMemFree(Some(fmt_ptr as *const _));

        let Ok(buffer_frames) = client.GetBufferSize() else {
            return;
        };
        let Ok(render) = client.GetService::<IAudioRenderClient>() else {
            return;
        };

        // Заполняем буфер чистой цифровой тишиной (AUDCLNT_BUFFERFLAGS_SILENT)
        if let Ok(_buf) = render.GetBuffer(buffer_frames) {
            let _ = render.ReleaseBuffer(buffer_frames, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32);
        }

        if client.Start().is_ok() {
            for _ in 0..8 {
                std::thread::sleep(Duration::from_millis(35));
                if let Ok(padding) = client.GetCurrentPadding() {
                    let avail = buffer_frames.saturating_sub(padding);
                    if avail > 0 {
                        if let Ok(_buf) = render.GetBuffer(avail) {
                            let _ = render.ReleaseBuffer(avail, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32);
                        }
                    }
                }
            }
            let _ = client.Stop();
        }
    }
}

/// Тихо открывает WASAPI-поток захвата на 280 мс, чтобы `audiodg.exe`
/// сразу инициализировал `CLSID_EQPlusMicAPO` и записал `mic_apo_status.bin`.
pub fn probe_silent_mic_stream(device_id: &str) {
    let _com = ComGuard::init();
    unsafe {
        let Ok(enumerator) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) else {
            return;
        };
        let device = if !device_id.is_empty() {
            let wide: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();
            enumerator.GetDevice(PCWSTR(wide.as_ptr())).ok()
        } else {
            enumerator
                .GetDefaultAudioEndpoint(eCapture, eMultimedia)
                .ok()
                .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole).ok())
        };
        let Some(device) = device else { return; };
        let Ok(client) = device.Activate::<IAudioClient>(CLSCTX_ALL, None) else { return; };
        let Ok(fmt_ptr) = client.GetMixFormat() else { return; };
        if client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 1_000_000, 0, fmt_ptr, None).is_err() {
            CoTaskMemFree(Some(fmt_ptr as *const _));
            return;
        }
        CoTaskMemFree(Some(fmt_ptr as *const _));
        let Ok(capture) = client.GetService::<IAudioCaptureClient>() else { return; };
        if client.Start().is_ok() {
            for _ in 0..8 {
                std::thread::sleep(Duration::from_millis(35));
                while let Ok(pkt) = capture.GetNextPacketSize() {
                    if pkt == 0 { break; }
                    let mut p = std::ptr::null_mut();
                    let mut n = 0u32;
                    let mut f = 0u32;
                    if capture.GetBuffer(&mut p, &mut n, &mut f, None, None).is_err() { break; }
                    let _ = capture.ReleaseBuffer(n);
                }
            }
            let _ = client.Stop();
        }
    }
}

/// Записывает короткую пробу голоса (до `max_sec` сек) с активного микрофона Windows через WASAPI.
pub fn capture_mic_voice_clip(
    mic_device_id: &str,
    max_sec: f32,
    cancel: &AtomicBool,
    progress: &Arc<Mutex<f32>>,
) -> Result<(Vec<f32>, u32), String> {
    let _com = ComGuard::init();
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let capture_dev = if !mic_device_id.is_empty() {
            let wide: Vec<u16> = mic_device_id
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            enumerator
                .GetDevice(PCWSTR(wide.as_ptr()))
                .ok()
                .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eMultimedia).ok())
                .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole).ok())
        } else {
            enumerator
                .GetDefaultAudioEndpoint(eCapture, eMultimedia)
                .ok()
                .or_else(|| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole).ok())
        }
        .ok_or_else(|| "Не найден активный микрофон Windows.".to_string())?;

        let cap_client: IAudioClient = capture_dev
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;
        let fmt_ptr = cap_client.GetMixFormat().map_err(|e| e.to_string())?;
        if fmt_ptr.is_null() {
            return Err("Не удалось получить формат микрофона.".into());
        }
        let sample_rate = (*fmt_ptr).nSamplesPerSec.max(8000);
        let channels = (*fmt_ptr).nChannels as usize;
        let bits = (*fmt_ptr).wBitsPerSample;
        let is_float = is_ieee_float_ptr(fmt_ptr);

        let init_res = cap_client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 200_000, 0, fmt_ptr, None);
        CoTaskMemFree(Some(fmt_ptr as _));
        init_res.map_err(|e| e.to_string())?;

        let capture: IAudioCaptureClient = cap_client.GetService().map_err(|e| e.to_string())?;
        cap_client.Start().map_err(|e| e.to_string())?;

        let target_frames = ((sample_rate as f32) * max_sec.clamp(1.0, 10.0)) as usize;
        let mut recorded: Vec<f32> = Vec::with_capacity(target_frames * 2);
        let mut chunk: Vec<f32> = Vec::with_capacity(2048);

        let started = Instant::now();
        let timeout = Duration::from_secs_f32(max_sec + 1.5);

        while !cancel.load(Ordering::Relaxed)
            && (recorded.len() / 2) < target_frames
            && started.elapsed() < timeout
        {
            let mut packet_len = capture.GetNextPacketSize().unwrap_or(0);
            while packet_len > 0 && !cancel.load(Ordering::Relaxed) {
                let mut data_ptr = std::ptr::null_mut();
                let mut num_frames = 0u32;
                let mut flags = 0u32;
                if capture
                    .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                    .is_err()
                {
                    break;
                }
                let silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0;
                decode_to_stereo_f32(
                    data_ptr,
                    num_frames as usize,
                    channels,
                    bits,
                    is_float,
                    silent,
                    &mut chunk,
                );
                let _ = capture.ReleaseBuffer(num_frames);
                recorded.extend_from_slice(&chunk);
                if (recorded.len() / 2) >= target_frames {
                    break;
                }
                packet_len = capture.GetNextPacketSize().unwrap_or(0);
            }
            let pct = ((recorded.len() / 2) as f32 / target_frames.max(1) as f32).clamp(0.0, 1.0);
            if let Ok(mut p) = progress.lock() {
                *p = pct;
            }
            std::thread::sleep(Duration::from_millis(12));
        }

        let _ = cap_client.Stop();
        recorded.truncate(target_frames * 2);
        Ok((recorded, sample_rate))
    }
}

/// Воспроизводит записанную стерео-пробу голоса на выбранное устройство вывода Windows через WASAPI.
pub fn play_stereo_clip(
    output_device_id: &str,
    stereo_samples: &[f32],
    src_sr: u32,
    cancel: &AtomicBool,
    progress: &Arc<Mutex<f32>>,
) -> Result<(), String> {
    if stereo_samples.len() < 2 {
        return Ok(());
    }
    let _com = ComGuard::init();
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let device = resolve_render_device(&enumerator, Some(output_device_id))
            .ok_or_else(|| "Не найдено устройство вывода Windows.".to_string())?;

        let client: IAudioClient = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;
        let fmt_ptr = client.GetMixFormat().map_err(|e| e.to_string())?;
        if fmt_ptr.is_null() {
            return Err("Не удалось получить формат выхода.".into());
        }
        let dst_sr = (*fmt_ptr).nSamplesPerSec.max(8000);
        let dst_ch = (*fmt_ptr).nChannels as usize;
        let dst_bits = (*fmt_ptr).wBitsPerSample;
        let dst_float = is_ieee_float_ptr(fmt_ptr);

        let init_res = client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 250_000, 0, fmt_ptr, None);
        CoTaskMemFree(Some(fmt_ptr as _));
        init_res.map_err(|e| e.to_string())?;

        let buf_frames = client.GetBufferSize().map_err(|e| e.to_string())?;
        let render: IAudioRenderClient = client.GetService().map_err(|e| e.to_string())?;

        let mut resampled = Vec::<f32>::new();
        resample_stereo_linear(stereo_samples, src_sr, dst_sr, &mut resampled);
        let total_frames = resampled.len() / 2;
        if total_frames == 0 {
            return Ok(());
        }

        client.Start().map_err(|e| e.to_string())?;
        let mut cursor = 0usize;
        while cursor < total_frames && !cancel.load(Ordering::Relaxed) {
            let padding = client.GetCurrentPadding().unwrap_or(buf_frames);
            let avail = buf_frames.saturating_sub(padding) as usize;
            let to_write = avail.min(total_frames - cursor);
            if to_write > 0 {
                if let Ok(dst_ptr) = render.GetBuffer(to_write as u32) {
                    encode_from_stereo_f32(
                        &resampled[cursor * 2..(cursor + to_write) * 2],
                        dst_ptr,
                        to_write,
                        dst_ch,
                        dst_bits,
                        dst_float,
                    );
                    let _ = render.ReleaseBuffer(to_write as u32, 0);
                    cursor += to_write;
                }
            }
            if let Ok(mut p) = progress.lock() {
                *p = (cursor as f32 / total_frames as f32).clamp(0.0, 1.0);
            }
            std::thread::sleep(Duration::from_millis(12));
        }

        if !cancel.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(140));
        }
        let _ = client.Stop();
        Ok(())
    }
}

/// Читает уровень заряда подключённой Bluetooth-гарнитуры (0..=100%) через Windows SetupAPI
/// (`DEVPKEY_Bluetooth_Battery` = `{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2`).
/// Возвращает `None`, если устройство не Bluetooth или не отдаёт процент заряда.
pub fn get_bluetooth_battery(device_name: &str, device_driver: &str) -> Option<u8> {
    use std::ffi::c_void;
    use windows::core::GUID;

    #[repr(C)]
    struct SpDevInfoData {
        cb_size: u32,
        class_guid: GUID,
        dev_inst: u32,
        reserved: usize,
    }

    #[repr(C)]
    struct DevPropKey {
        fmtid: GUID,
        pid: u32,
    }

    #[link(name = "setupapi")]
    extern "system" {
        fn SetupDiGetClassDevsW(
            class_guid: *const GUID,
            enumerator: *const u16,
            hwnd_parent: *mut c_void,
            flags: u32,
        ) -> *mut c_void;
        fn SetupDiEnumDeviceInfo(
            dev_info_set: *mut c_void,
            member_index: u32,
            dev_info_data: *mut SpDevInfoData,
        ) -> i32;
        fn SetupDiGetDevicePropertyW(
            dev_info_set: *mut c_void,
            dev_info_data: *const SpDevInfoData,
            property_key: *const DevPropKey,
            property_type: *mut u32,
            property_buffer: *mut u8,
            property_buffer_size: u32,
            required_size: *mut u32,
            flags: u32,
        ) -> i32;
        fn SetupDiDestroyDeviceInfoList(dev_info_set: *mut c_void) -> i32;
    }

    const DIGCF_PRESENT: u32 = 0x0000_0002;
    const DEVPROP_TYPE_BYTE: u32 = 0x0000_0003;
    const DEVPROP_TYPE_STRING: u32 = 0x0000_0012;
    const INVALID_HANDLE: *mut c_void = (-1isize) as *mut c_void;

    const GUID_DEVCLASS_SYSTEM: GUID = GUID::from_u128(0x4d36e97d_e325_11ce_bfc1_08002be10318);
    const GUID_DEVCLASS_BLUETOOTH: GUID = GUID::from_u128(0xe0cbf06c_cd8b_4647_bb8a_263b43f0f974);

    const DEVPKEY_FRIENDLY_NAME: DevPropKey = DevPropKey {
        fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
        pid: 14,
    };
    const DEVPKEY_BT_BATTERY: DevPropKey = DevPropKey {
        fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5),
        pid: 2,
    };

    fn normalize_bt_name(raw: &str) -> String {
        let s = raw.trim().to_lowercase();
        for suffix in [
            " hands-free ag audio",
            " hands-free ag",
            " hands-free",
            " stereo",
            " avrcp transport",
            " audio",
        ] {
            if let Some(stripped) = s.strip_suffix(suffix) {
                return stripped.trim().to_string();
            }
        }
        s
    }

    let targets: Vec<String> = [device_driver, device_name]
        .into_iter()
        .map(normalize_bt_name)
        .filter(|s| {
            s.len() >= 2
                && s != "динамики"
                && s != "speakers"
                && s != "наушники"
                && s != "headphones"
                && s != "headset"
        })
        .collect();

    if targets.is_empty() {
        return None;
    }

    unsafe {
        for class_guid in [&GUID_DEVCLASS_SYSTEM, &GUID_DEVCLASS_BLUETOOTH] {
            let set = SetupDiGetClassDevsW(class_guid, std::ptr::null(), std::ptr::null_mut(), DIGCF_PRESENT);
            if set.is_null() || set == INVALID_HANDLE {
                continue;
            }

            let mut idx = 0u32;
            let mut found: Option<u8> = None;
            loop {
                let mut info = SpDevInfoData {
                    cb_size: std::mem::size_of::<SpDevInfoData>() as u32,
                    class_guid: GUID::zeroed(),
                    dev_inst: 0,
                    reserved: 0,
                };
                if SetupDiEnumDeviceInfo(set, idx, &mut info) == 0 {
                    break;
                }
                idx += 1;

                let mut bat_type = 0u32;
                let mut bat_buf = [0u8; 8];
                let mut bat_req = 0u32;
                if SetupDiGetDevicePropertyW(
                    set,
                    &info,
                    &DEVPKEY_BT_BATTERY,
                    &mut bat_type,
                    bat_buf.as_mut_ptr(),
                    bat_buf.len() as u32,
                    &mut bat_req,
                    0,
                ) == 0
                    || bat_type != DEVPROP_TYPE_BYTE
                    || bat_req == 0
                {
                    continue;
                }

                let pct = bat_buf[0];
                if pct > 100 {
                    continue;
                }

                let mut name_type = 0u32;
                let mut name_buf = [0u8; 512];
                let mut name_req = 0u32;
                if SetupDiGetDevicePropertyW(
                    set,
                    &info,
                    &DEVPKEY_FRIENDLY_NAME,
                    &mut name_type,
                    name_buf.as_mut_ptr(),
                    name_buf.len() as u32,
                    &mut name_req,
                    0,
                ) == 0
                    || name_type != DEVPROP_TYPE_STRING
                    || name_req < 2
                {
                    continue;
                }

                let u16_len = ((name_req as usize) / 2).min(name_buf.len() / 2);
                let wide: Vec<u16> = name_buf[..u16_len * 2]
                    .chunks_exact(2)
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .take_while(|&c| c != 0)
                    .collect();
                let friendly = normalize_bt_name(&String::from_utf16_lossy(&wide));
                if targets.iter().any(|t| friendly == *t || friendly.contains(t) || t.contains(&friendly)) {
                    found = Some(pct);
                    break;
                }
            }

            SetupDiDestroyDeviceInfoList(set);
            if found.is_some() {
                return found;
            }
        }
    }

    None
}

#[cfg(test)]
mod bt_battery_tests {
    use super::*;

    #[test]
    fn query_bluetooth_battery_is_safe() {
        let spk = get_bluetooth_battery("Speakers", "Senary Audio");
        let hp = get_bluetooth_battery("Headphones", "TW-1220");
        assert_eq!(spk, None);
        eprintln!("BT battery test: speakers={spk:?}, tw-1220={hp:?}");
    }
}
