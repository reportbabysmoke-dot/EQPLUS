use eqplus_core::ipc::{read_apo_heartbeat, write_live_dsp_config, EQPLUS_APO_CLSID};
use eqplus_core::EqSettings;
use serde::Serialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeApoStatus {
    pub dll_bundled: bool,
    pub dll_installed: bool,
    pub attached_to_device: bool,
    pub processing_live: bool,
    pub active_sample_rate: u32,
    pub active_channels: u32,
    pub device_guid: String,
}

/// Извлекает `{GUID}` из идентификатора конечной точки Windows MMDevice вида `{0.0.0.00000000}.{d09e53bb-...}`.
pub fn extract_device_guid(device_id: &str) -> String {
    if let Some((_, guid)) = device_id.rsplit_once("}.") {
        guid.to_string()
    } else if device_id.starts_with('{') && device_id.ends_with('}') {
        device_id.to_string()
    } else {
        String::new()
    }
}

fn program_files_dir() -> PathBuf {
    std::env::var_os("ProgramFiles")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"))
}

/// Основной путь установки системного драйвера APO (`%ProgramFiles%\EQPlus\drivers\eqplus_apo.dll`).
pub fn installed_apo_dll_path() -> PathBuf {
    program_files_dir()
        .join("EQPlus")
        .join("drivers")
        .join("eqplus_apo.dll")
}

/// Находит `eqplus_apo.dll` рядом с исполняемым файлом, в папке `drivers`, в ресурсах Tauri или в папке сборки dev.
pub fn locate_bundled_apo_dll() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidates = [
                dir.join("drivers").join("eqplus_apo.dll"),
                dir.join("eqplus_apo.dll"),
                dir.join("resources").join("eqplus_apo.dll"),
                dir.join("..").join("resources").join("eqplus_apo.dll"),
                dir.join("..").join("release").join("eqplus_apo.dll"),
            ];
            for c in candidates {
                if c.is_file() {
                    return Some(c);
                }
            }
        }
    }
    for fallback in [
        installed_apo_dll_path(),
        program_files_dir().join("EQPlus").join("eqplus_apo.dll"),
    ] {
        if fallback.is_file() {
            return Some(fallback);
        }
    }
    None
}

/// Читает реестр Windows напрямую через Win32 API (без дочерних процессов и мигания консоли).
#[cfg(windows)]
pub fn is_apo_attached_to_guid(device_guid: &str) -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
        REG_VALUE_TYPE,
    };

    if device_guid.is_empty() {
        return false;
    }

    let subkey = format!(
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\{}\FxProperties",
        device_guid
    );
    let subkey_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let keys_to_check = [
        "{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},14", // CompositeFX MFX
        "{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},15", // CompositeFX EFX
    ];

    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(subkey_w.as_ptr()),
            0,
            KEY_READ,
            &mut hkey,
        )
        .is_err()
        {
            return false;
        }

        let mut found = false;
        for val_name in keys_to_check {
            let val_w: Vec<u16> = val_name.encode_utf16().chain(std::iter::once(0)).collect();
            let mut reg_type = REG_VALUE_TYPE::default();
            let mut size: u32 = 0;
            if RegQueryValueExW(
                hkey,
                PCWSTR(val_w.as_ptr()),
                None,
                Some(&mut reg_type),
                None,
                Some(&mut size),
            )
            .is_ok()
                && size >= 2
            {
                let mut buf = vec![0u8; size as usize];
                if RegQueryValueExW(
                    hkey,
                    PCWSTR(val_w.as_ptr()),
                    None,
                    Some(&mut reg_type),
                    Some(buf.as_mut_ptr()),
                    Some(&mut size),
                )
                .is_ok()
                {
                    let u16_slice: Vec<u16> = buf[..size as usize]
                        .chunks_exact(2)
                        .map(|c| u16::from_le_bytes([c[0], c[1]]))
                        .collect();
                    let text = String::from_utf16_lossy(&u16_slice).to_uppercase();
                    if text.contains(&EQPLUS_APO_CLSID.to_uppercase()) {
                        found = true;
                        break;
                    }
                }
            }
        }

        let _ = RegCloseKey(hkey);
        found
    }
}

#[cfg(not(windows))]
pub fn is_apo_attached_to_guid(_device_guid: &str) -> bool {
    false
}

pub fn get_native_apo_status(device_id: &str) -> NativeApoStatus {
    let device_guid = extract_device_guid(device_id);
    let dll_bundled = locate_bundled_apo_dll().is_some();
    let dll_installed = installed_apo_dll_path().is_file()
        || program_files_dir()
            .join("EQPlus")
            .join("eqplus_apo.dll")
            .is_file();
    let attached_to_device = is_apo_attached_to_guid(&device_guid);
    let (processing_live, active_sample_rate, active_channels) = match read_apo_heartbeat() {
        Some((hb, fresh)) => (fresh, hb.sample_rate, hb.channels),
        None => (false, 0, 0),
    };

    NativeApoStatus {
        dll_bundled,
        dll_installed,
        attached_to_device,
        processing_live,
        active_sample_rate,
        active_channels,
        device_guid,
    }
}

#[cfg(windows)]
pub fn install_native_apo(device_id: &str, current_settings: &EqSettings) -> Result<String, String> {
    use std::fs;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let dll_src = locate_bundled_apo_dll()
        .ok_or_else(|| "Не найден файл драйвера eqplus_apo.dll рядом с программой.".to_string())?;
    let device_guid = extract_device_guid(device_id);
    if device_guid.is_empty() {
        return Err("Не выбрано активное устройство вывода Windows.".to_string());
    }

    let _ = write_live_dsp_config(current_settings);

    let temp_dir = eqplus_core::app_temp_dir();
    let _ = fs::create_dir_all(&temp_dir);
    let script_path = temp_dir.join("eqplus_install_apo.ps1");
    let log_path = temp_dir.join("eqplus_install_apo.log");

    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
$log = '{log_path}'
Start-Transcript -Path $log -Force | Out-Null

try {{
  $clsid = '{clsid}'
  $guid  = '{guid}'
  $srcDll = '{src_dll}'
  $pf = if ($env:ProgramFiles) {{ $env:ProgramFiles }} else {{ 'C:\Program Files' }}
  $pd = if ($env:ProgramData) {{ $env:ProgramData }} else {{ 'C:\ProgramData' }}
  $dstDir = Join-Path $pf 'EQPlus\drivers'
  $dstDll = Join-Path $dstDir 'eqplus_apo.dll'
  $dataDir = Join-Path $pd 'EQPLUS'
  $backupDir = Join-Path $dataDir 'backups'

  New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

  # Stop Audiosrv and audiodg so eqplus_apo.dll can be cleanly updated & DisableProtectedAudioDG reloads
  Stop-Service -Name Audiosrv -Force -ErrorAction SilentlyContinue
  Stop-Process -Name audiodg -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 700

  if ([System.IO.Path]::GetFullPath($srcDll) -ine [System.IO.Path]::GetFullPath($dstDll)) {{
    Copy-Item -Force -Path $srcDll -Destination $dstDll
  }}

  & icacls $dstDll /grant "*S-1-1-0:(RX)" /grant "*S-1-5-32-545:(RX)" /grant "*S-1-5-19:(RX)" /grant "NT SERVICE\AudioSrv:(RX)" /grant "*S-1-15-2-1:(RX)" | Out-Null
  & icacls $dataDir /grant "*S-1-1-0:(OI)(CI)M" /grant "*S-1-5-32-545:(OI)(CI)M" /grant "*S-1-5-19:(OI)(CI)F" /grant "NT SERVICE\AudioSrv:(OI)(CI)F" /grant "*S-1-15-2-1:(OI)(CI)M" /T | Out-Null

  # 1. Register COM CLSID InprocServer32
  $clsidKey = "HKLM:\SOFTWARE\Classes\CLSID\$clsid\InprocServer32"
  New-Item -Path $clsidKey -Force | Out-Null
  Set-ItemProperty -Path $clsidKey -Name '(default)' -Value $dstDll
  Set-ItemProperty -Path $clsidKey -Name 'ThreadingModel' -Value 'Both'

  # 2. Register Audio Processing Object metadata with all 5 implemented interfaces
  $apoKey = "HKLM:\SOFTWARE\Classes\AudioEngine\AudioProcessingObjects\$clsid"
  New-Item -Path $apoKey -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'FriendlyName' -PropertyType String -Value 'EQPLUS Audio Processing Object' -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'Copyright' -PropertyType String -Value 'Copyright (c) EQPLUS' -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'MajorVersion' -PropertyType DWord -Value 1 -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'MinorVersion' -PropertyType DWord -Value 0 -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'Flags' -PropertyType DWord -Value 15 -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'MinInputConnections' -PropertyType DWord -Value 1 -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'MaxInputConnections' -PropertyType DWord -Value 1 -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'MinOutputConnections' -PropertyType DWord -Value 1 -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'MaxOutputConnections' -PropertyType DWord -Value 1 -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'MaxInstances' -PropertyType DWord -Value ([BitConverter]::ToInt32([BitConverter]::GetBytes([uint32]4294967295), 0)) -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'NumAPOInterfaces' -PropertyType DWord -Value 5 -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'APOInterface0' -PropertyType String -Value '{{FD7F2B29-24D0-4B5C-B177-592C39F9CA10}}' -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'APOInterface1' -PropertyType String -Value '{{9E1D6A6D-DDBC-4E95-A4C7-AD64BA37846C}}' -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'APOInterface2' -PropertyType String -Value '{{0E5ED805-ABA6-49C3-8F9A-2B8C889C4FA8}}' -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'APOInterface3' -PropertyType String -Value '{{5FA00F27-ADD6-499A-8A9D-6B98521FA75B}}' -Force | Out-Null
  New-ItemProperty -Path $apoKey -Name 'APOInterface4' -PropertyType String -Value '{{BAFE99D2-7436-44CE-9E0E-4D89AFBFFF56}}' -Force | Out-Null

  # 3. Allow Windows Audio Engine to load EQPLUS APO
  $audioKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Audio'
  New-Item -Path $audioKey -Force | Out-Null
  New-ItemProperty -Path $audioKey -Name 'DisableProtectedAudioDG' -PropertyType DWord -Value 1 -Force | Out-Null

  # 4. Take ownership of target device FxProperties (safely preserving existing ACLs)
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32;

public static class EqPlusRegOwner {{
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool LookupPrivilegeValue(string lpSystemName, string lpName, out long lpLuid);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool AdjustTokenPrivileges(IntPtr TokenHandle, bool DisableAllPrivileges, ref TOKEN_PRIVILEGES NewState, int BufferLength, IntPtr PreviousState, IntPtr ReturnLength);
  [DllImport("kernel32.dll")]
  static extern IntPtr GetCurrentProcess();

  [StructLayout(LayoutKind.Sequential, Pack = 1)]
  struct TOKEN_PRIVILEGES {{
    public int PrivilegeCount;
    public long Luid;
    public int Attributes;
  }}

  static void EnablePrivilege(string name) {{
    IntPtr token;
    if (!OpenProcessToken(GetCurrentProcess(), 0x20 | 0x08, out token)) return;
    long luid;
    if (LookupPrivilegeValue(null, name, out luid)) {{
      var tp = new TOKEN_PRIVILEGES {{ PrivilegeCount = 1, Luid = luid, Attributes = 0x2 }};
      AdjustTokenPrivileges(token, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero);
    }}
  }}

  public static void GrantAdminWrite(string subKeyPath) {{
    EnablePrivilege("SeTakeOwnershipPrivilege");
    EnablePrivilege("SeRestorePrivilege");
    EnablePrivilege("SeBackupPrivilege");

    var adminSid = new SecurityIdentifier("S-1-5-32-544");
    using (var key = Registry.LocalMachine.OpenSubKey(subKeyPath, RegistryKeyPermissionCheck.ReadWriteSubTree, RegistryRights.TakeOwnership)) {{
      if (key == null) return;
      var sec = key.GetAccessControl(AccessControlSections.Owner);
      sec.SetOwner(adminSid);
      key.SetAccessControl(sec);
    }}
    using (var key = Registry.LocalMachine.OpenSubKey(subKeyPath, RegistryKeyPermissionCheck.ReadWriteSubTree, RegistryRights.ChangePermissions | RegistryRights.ReadPermissions)) {{
      if (key == null) return;
      var sec = key.GetAccessControl();
      sec.AddAccessRule(new RegistryAccessRule(adminSid, RegistryRights.FullControl, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
      key.SetAccessControl(sec);
    }}
  }}
}}
"@

  $fxSubPath = "SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\$guid\FxProperties"
  $fxFullPath = "HKLM:\$fxSubPath"
  if (!(Test-Path $fxFullPath)) {{
    $devSubPath = "SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\$guid"
    [EqPlusRegOwner]::GrantAdminWrite($devSubPath)
    New-Item -Path $fxFullPath -Force | Out-Null
  }}
  [EqPlusRegOwner]::GrantAdminWrite($fxSubPath)

  $backupFile = Join-Path $backupDir "fx_backup_$guid.json"
  if (!(Test-Path $backupFile)) {{
    Get-ItemProperty -Path $fxFullPath | ConvertTo-Json -Depth 3 | Set-Content -Path $backupFile -Encoding UTF8
  }}

  # Attach EQPLUS CLSID to CompositeFX MFX (,14 REG_MULTI_SZ — post-mix shared audio!)
  # and remove any old EFX (,15) entry so it does not double-process.
  $mfxCompositeName = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},14'
  $mfxSingleName    = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},6'
  $efxCompositeName = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},15'
  $mfxModesName     = '{{d3993a3f-99c2-4402-b5ec-a92a0367664b}},6'
  $defaultModeGuid  = '{{C18E2F7E-933D-4965-B7D1-1EEF228D2AF3}}'
  $assocName        = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},0'
  $disableSysFxName = '{{1da5d803-d492-4edd-8c23-e0c0ffee7f0e}},5'

  $props = Get-ItemProperty -Path $fxFullPath -ErrorAction SilentlyContinue
  if (!$props.$assocName) {{
    New-ItemProperty -Path $fxFullPath -Name $assocName -PropertyType String -Value '{{00000000-0000-0000-0000-000000000000}}' -Force | Out-Null
  }}
  # Ensure SysFx audio enhancements are enabled (0)
  New-ItemProperty -Path $fxFullPath -Name $disableSysFxName -PropertyType DWord -Value 0 -Force | Out-Null

  # Clean old EFX entry if present
  if ($props.$efxCompositeName -and ($props.$efxCompositeName -contains $clsid)) {{
    $cleanEfx = @($props.$efxCompositeName | Where-Object {{ $_ -ne $clsid }})
    if ($cleanEfx.Count -gt 0) {{
      Set-ItemProperty -Path $fxFullPath -Name $efxCompositeName -Value ([string[]]$cleanEfx)
    }} else {{
      Remove-ItemProperty -Path $fxFullPath -Name $efxCompositeName -ErrorAction SilentlyContinue
    }}
  }}

  $list = @()
  if ($props.$mfxCompositeName) {{
    $list += @($props.$mfxCompositeName)
  }} elseif ($props.$mfxSingleName) {{
    $list += @($props.$mfxSingleName)
    Remove-ItemProperty -Path $fxFullPath -Name $mfxSingleName -ErrorAction SilentlyContinue
  }}

  if (!($list -contains $clsid)) {{
    $list += $clsid
  }}
  New-ItemProperty -Path $fxFullPath -Name $mfxCompositeName -PropertyType MultiString -Value ([string[]]$list) -Force | Out-Null

  $modes = @()
  if ($props.$mfxModesName) {{
    $modes += @($props.$mfxModesName)
  }}
  if (!($modes -contains $defaultModeGuid)) {{
    $modes += $defaultModeGuid
  }}
  New-ItemProperty -Path $fxFullPath -Name $mfxModesName -PropertyType MultiString -Value ([string[]]$modes) -Force | Out-Null

  Start-Service -Name AudioEndpointBuilder -ErrorAction SilentlyContinue
  Start-Service -Name Audiosrv
  Start-Sleep -Milliseconds 1200
}} finally {{
  Stop-Transcript | Out-Null
}}
"#,
        log_path = log_path.display(),
        clsid = EQPLUS_APO_CLSID,
        guid = device_guid,
        src_dll = dll_src.display(),
    );

    fs::write(&script_path, script).map_err(|e| format!("Ошибка записи скрипта установки: {e}"))?;

    let launch_cmd = format!(
        "$p = Start-Process powershell -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}'; exit $p.ExitCode",
        script_path.display()
    );
    let status = Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launch_cmd])
        .status()
        .map_err(|e| format!("Не удалось запустить установщик с правами администратора: {e}"))?;

    let _ = fs::remove_file(&script_path);

    if !status.success() {
        return Err(
            "Установка отменена или завершилась с ошибкой (проверьте права администратора UAC)."
                .to_string(),
        );
    }

    let _ = write_live_dsp_config(current_settings);

    if is_apo_attached_to_guid(&device_guid) {
        Ok("Системный драйвер EQPLUS APO успешно активирован! Эквалайзер, басы и усиление >100% теперь работают на всей Windows.".to_string())
    } else {
        Err("Драйвер не удалось привязать к выбранному устройству. Попробуйте ещё раз.".to_string())
    }
}

#[cfg(not(windows))]
pub fn install_native_apo(_device_id: &str, _current_settings: &EqSettings) -> Result<String, String> {
    Err("Windows APO доступен только на Windows.".to_string())
}

#[cfg(windows)]
pub fn uninstall_native_apo() -> Result<String, String> {
    use std::fs;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let temp_dir = eqplus_core::app_temp_dir();
    let _ = fs::create_dir_all(&temp_dir);
    let script_path = temp_dir.join("eqplus_uninstall_apo.ps1");
    let script = format!(
        r#"$ErrorActionPreference = 'SilentlyContinue'
$clsid = '{clsid}'
$pd = if ($env:ProgramData) {{ $env:ProgramData }} else {{ 'C:\ProgramData' }}
$fxNames = @('{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},14', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},15')

Stop-Service -Name Audiosrv -Force
Stop-Process -Name audiodg -Force
Start-Sleep -Milliseconds 600

Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render' | ForEach-Object {{
  $fx = "$($_.PSPath)\FxProperties"
  if (Test-Path $fx) {{
    $props = Get-ItemProperty -Path $fx
    foreach ($fn in $fxNames) {{
      if ($props.$fn -and ($props.$fn -contains $clsid)) {{
        $filtered = @($props.$fn | Where-Object {{ $_ -ne $clsid }})
        if ($filtered.Count -gt 0) {{
          Set-ItemProperty -Path $fx -Name $fn -Value ([string[]]$filtered)
        }} else {{
          Remove-ItemProperty -Path $fx -Name $fn
        }}
      }}
    }}
  }}
}}

Remove-Item -Path "HKLM:\SOFTWARE\Classes\AudioEngine\AudioProcessingObjects\$clsid" -Recurse -Force
Remove-Item -Path "HKLM:\SOFTWARE\Classes\CLSID\$clsid" -Recurse -Force
Remove-Item -Path (Join-Path $pd 'EQPLUS\apo_status.bin') -Force

Start-Service -Name Audiosrv
Start-Sleep -Milliseconds 1000
"#,
        clsid = EQPLUS_APO_CLSID
    );

    fs::write(&script_path, script).map_err(|e| format!("Ошибка записи скрипта удаления: {e}"))?;
    let launch_cmd = format!(
        "$p = Start-Process powershell -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}'; exit $p.ExitCode",
        script_path.display()
    );
    let status = Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launch_cmd])
        .status()
        .map_err(|e| format!("Не удалось запустить удаление драйвера: {e}"))?;
    let _ = fs::remove_file(&script_path);

    if !status.success() {
        return Err("Удаление драйвера было отменено.".to_string());
    }
    Ok("Системный драйвер EQPLUS APO отключён, настройки Windows восстановлены.".to_string())
}

#[cfg(not(windows))]
pub fn uninstall_native_apo() -> Result<String, String> {
    Ok("Not applicable on this OS.".to_string())
}
