#[cfg(windows)]
use eqplus_core::ipc::{
    read_apo_heartbeat, read_mic_apo_heartbeat, write_live_dsp_config, write_live_mic_dsp_config,
    EQPLUS_APO_CLSID, EQPLUS_MIC_APO_CLSID,
};
use eqplus_core::{EqSettings, MicSettings};
use serde::Serialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeApoStatus {
    pub dll_bundled: bool,
    pub dll_installed: bool,
    pub dll_outdated: bool,
    pub attached_to_device: bool,
    pub attached_mode: String,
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

/// Определяет, в каком слоте (`MFX`, `EFX` или `GFX`) привязан EQPLUS APO к указанному устройству.
/// Читает реестр Windows напрямую через Win32 API (без дочерних процессов и мигания консоли).
#[cfg(windows)]
pub fn detect_attached_apo_mode(device_guid: &str) -> String {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
        REG_VALUE_TYPE,
    };

    if device_guid.is_empty() {
        return String::new();
    }

    let subkey = format!(
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\{}\FxProperties",
        device_guid
    );
    let subkey_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let keys_to_check = [
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},14", "MFX"), // CompositeFX MFX
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},6", "MFX"),  // Single MFX
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},15", "EFX"), // CompositeFX EFX
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},7", "EFX"),  // Single EFX
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},2", "GFX"),  // Classic PostMix GFX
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
            return String::new();
        }

        let target_clsid = EQPLUS_APO_CLSID.to_uppercase();
        let mut detected = String::new();
        for (val_name, mode_label) in keys_to_check {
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
                    if text.contains(&target_clsid) {
                        detected = mode_label.to_string();
                        break;
                    }
                }
            }
        }

        let _ = RegCloseKey(hkey);
        detected
    }
}

#[cfg(not(windows))]
pub fn detect_attached_apo_mode(_device_guid: &str) -> String {
    String::new()
}

pub fn is_apo_attached_to_guid(device_guid: &str) -> bool {
    !detect_attached_apo_mode(device_guid).is_empty()
}

/// Проверяет, отличается ли установленная в `%ProgramFiles%\EQPlus\drivers\eqplus_apo.dll`
/// версия драйвера от свежей DLL, поставляемой вместе с текущей версией программы.
#[cfg(windows)]
pub fn is_installed_apo_dll_outdated() -> bool {
    let installed = installed_apo_dll_path();
    if !installed.is_file() {
        return false;
    }
    let Some(bundled) = locate_bundled_apo_dll() else {
        return false;
    };
    if let (Ok(c_b), Ok(c_i)) = (std::fs::canonicalize(&bundled), std::fs::canonicalize(&installed)) {
        if c_b == c_i {
            return false;
        }
    }
    let (Ok(meta_b), Ok(meta_i)) = (std::fs::metadata(&bundled), std::fs::metadata(&installed)) else {
        return false;
    };
    if meta_b.len() != meta_i.len() {
        return true;
    }
    match (std::fs::read(&bundled), std::fs::read(&installed)) {
        (Ok(bytes_b), Ok(bytes_i)) => bytes_b != bytes_i,
        _ => false,
    }
}

#[cfg(windows)]
pub fn get_native_apo_status(device_id: &str) -> NativeApoStatus {
    let device_guid = extract_device_guid(device_id);
    let dll_bundled = locate_bundled_apo_dll().is_some();
    let dll_installed = installed_apo_dll_path().is_file()
        || program_files_dir()
            .join("EQPlus")
            .join("eqplus_apo.dll")
            .is_file();
    let dll_outdated = dll_installed && is_installed_apo_dll_outdated();
    let attached_mode = detect_attached_apo_mode(&device_guid);
    let attached_to_device = !attached_mode.is_empty();
    let (processing_live, active_sample_rate, active_channels) = match read_apo_heartbeat() {
        Some((hb, fresh)) => (fresh, hb.sample_rate, hb.channels),
        None => (false, 0, 0),
    };

    NativeApoStatus {
        dll_bundled,
        dll_installed,
        dll_outdated,
        attached_to_device,
        attached_mode,
        processing_live,
        active_sample_rate,
        active_channels,
        device_guid,
    }
}

#[cfg(not(windows))]
pub fn get_native_apo_status(device_id: &str) -> NativeApoStatus {
    let running = crate::unix_backend::is_pipewire_eq_running();
    let available = crate::unix_backend::is_pipewire_available();
    NativeApoStatus {
        dll_bundled: available,
        dll_installed: available,
        dll_outdated: false,
        attached_to_device: running,
        attached_mode: if running { "PipeWire".into() } else { String::new() },
        processing_live: running,
        active_sample_rate: if running { 48_000 } else { 0 },
        active_channels: if running { 2 } else { 0 },
        device_guid: device_id.to_string(),
    }
}

#[cfg(windows)]
pub fn install_native_apo(
    device_id: &str,
    current_settings: &EqSettings,
    requested_mode: &str,
) -> Result<String, String> {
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

    let mode_norm = match requested_mode.to_ascii_lowercase().as_str() {
        "mfx" => "mfx",
        "efx" => "efx",
        "gfx" => "gfx",
        _ => "auto",
    };

    let exe_path = std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_default();

    let _ = write_live_dsp_config(current_settings);

    let temp_dir = eqplus_core::app_temp_dir();
    let _ = fs::create_dir_all(&temp_dir);
    let script_path = temp_dir.join("eqplus_install_apo.ps1");
    let log_path = temp_dir.join("eqplus_install_apo.log");
    let result_path = temp_dir.join("eqplus_install_apo_result.txt");
    let _ = fs::remove_file(&result_path);

    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
$log = '{log_path}'
$resultFile = '{result_path}'
Start-Transcript -Path $log -Force | Out-Null

try {{
  $clsid = '{clsid}'
  $guid  = '{guid}'
  $devId = '{dev_id}'
  $reqMode = '{req_mode}'
  $srcDll = '{src_dll}'
  $exePath = '{exe_path}'
  $pf = if ($env:ProgramFiles) {{ $env:ProgramFiles }} else {{ 'C:\Program Files' }}
  $pd = if ($env:ProgramData) {{ $env:ProgramData }} else {{ 'C:\ProgramData' }}
  $dstDir = Join-Path $pf 'EQPlus\drivers'
  $dstDll = Join-Path $dstDir 'eqplus_apo.dll'
  $dataDir = Join-Path $pd 'EQPLUS'
  $backupDir = Join-Path $dataDir 'backups'
  $hbPath = Join-Path $dataDir 'apo_status.bin'

  New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

  # Stop Audiosrv and audiodg so eqplus_apo.dll can be cleanly updated & DisableProtectedAudioDG reloads
  Stop-Service -Name Audiosrv -Force -ErrorAction SilentlyContinue
  Stop-Process -Name audiodg -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 650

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

  # 2. Register Audio Processing Object metadata with all 5 implemented interfaces (supports SFX/MFX/EFX and LFX/GFX)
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

  $assocName        = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},0'
  $gfxSingleName    = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},2'
  $sfxSingleName    = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},5'
  $mfxSingleName    = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},6'
  $efxSingleName    = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},7'
  $sfxCompositeName = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},13'
  $mfxCompositeName = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},14'
  $efxCompositeName = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},15'
  $mfxModesName     = '{{d3993a3f-99c2-4402-b5ec-a92a0367664b}},6'
  $efxModesName     = '{{d3993a3f-99c2-4402-b5ec-a92a0367664b}},7'
  $disableSysFxName = '{{1da5d803-d492-4edd-8c23-e0c0ffee7f0e}},5'

  # All 5 standard Windows Audio Signal Processing Modes (Default, Media, Movie, Communications, Speech)
  $allModes = @(
    '{{C18E2F7E-933D-4965-B7D1-1EEF228D2AF3}}',
    '{{4780004E-7133-41D8-8C74-660DADD2C0EE}}',
    '{{B26FEB0D-EC94-477C-9494-D1AB8E753F6E}}',
    '{{98951333-B9CD-48B1-A0A3-FF40682D73F7}}',
    '{{FC1CFC9B-B9D6-4CFA-B5E0-4BB2166878B2}}'
  )

  # Capture original non-EQPlus GFX (,2) so switching modes never destroys Microsoft/OEM ,2
  $preProps = Get-ItemProperty -Path $fxFullPath -ErrorAction SilentlyContinue
  $origGfx = $null
  if ($preProps.$gfxSingleName -and ($preProps.$gfxSingleName -ine $clsid)) {{
    $origGfx = [string]$preProps.$gfxSingleName
  }}

  function Clean-EqPlusEntries {{
    $p = Get-ItemProperty -Path $fxFullPath -ErrorAction SilentlyContinue
    foreach ($fn in @($mfxCompositeName, $efxCompositeName)) {{
      if ($p.$fn) {{
        $filtered = @($p.$fn | Where-Object {{ $_ -ine $clsid }})
        if ($filtered.Count -gt 1) {{
          Set-ItemProperty -Path $fxFullPath -Name $fn -Value ([string[]]$filtered)
        }} elseif ($filtered.Count -eq 1) {{
          $singleKey = if ($fn -eq $mfxCompositeName) {{ $mfxSingleName }} else {{ $efxSingleName }}
          New-ItemProperty -Path $fxFullPath -Name $singleKey -PropertyType String -Value ([string]$filtered[0]) -Force | Out-Null
          Remove-ItemProperty -Path $fxFullPath -Name $fn -ErrorAction SilentlyContinue
        }} else {{
          Remove-ItemProperty -Path $fxFullPath -Name $fn -ErrorAction SilentlyContinue
        }}
      }}
    }}
    foreach ($sn in @($mfxSingleName, $efxSingleName)) {{
      if ($p.$sn -and ($p.$sn -ieq $clsid)) {{
        Remove-ItemProperty -Path $fxFullPath -Name $sn -ErrorAction SilentlyContinue
      }}
    }}
    if ($p.$gfxSingleName -and ($p.$gfxSingleName -ieq $clsid)) {{
      if ($origGfx) {{
        New-ItemProperty -Path $fxFullPath -Name $gfxSingleName -PropertyType String -Value $origGfx -Force | Out-Null
      }} else {{
        Remove-ItemProperty -Path $fxFullPath -Name $gfxSingleName -ErrorAction SilentlyContinue
      }}
    }}
    # Remove orphaned mode lists if no MFX/EFX APOs remain (critical so GFX is not ignored on USB interfaces!)
    $p2 = Get-ItemProperty -Path $fxFullPath -ErrorAction SilentlyContinue
    if (!$p2.$mfxCompositeName -and !$p2.$mfxSingleName) {{
      Remove-ItemProperty -Path $fxFullPath -Name $mfxModesName -ErrorAction SilentlyContinue
    }}
    if (!$p2.$efxCompositeName -and !$p2.$efxSingleName) {{
      Remove-ItemProperty -Path $fxFullPath -Name $efxModesName -ErrorAction SilentlyContinue
    }}
  }}

  function Apply-Mode([string]$m) {{
    Clean-EqPlusEntries
    $p = Get-ItemProperty -Path $fxFullPath -ErrorAction SilentlyContinue
    if (!$p.$assocName) {{
      New-ItemProperty -Path $fxFullPath -Name $assocName -PropertyType String -Value '{{00000000-0000-0000-0000-000000000000}}' -Force | Out-Null
    }}
    # Force Windows Audio Enhancements ON
    New-ItemProperty -Path $fxFullPath -Name $disableSysFxName -PropertyType DWord -Value 0 -Force | Out-Null

    if ($m -eq 'mfx') {{
      $list = @()
      if ($p.$mfxCompositeName) {{ $list += @($p.$mfxCompositeName) }}
      elseif ($p.$mfxSingleName) {{
        $list += @($p.$mfxSingleName)
        Remove-ItemProperty -Path $fxFullPath -Name $mfxSingleName -ErrorAction SilentlyContinue
      }}
      if (!($list -contains $clsid)) {{ $list += $clsid }}
      New-ItemProperty -Path $fxFullPath -Name $mfxCompositeName -PropertyType MultiString -Value ([string[]]$list) -Force | Out-Null

      $modes = @()
      if ($p.$mfxModesName) {{ $modes += @($p.$mfxModesName) }}
      foreach ($gm in $allModes) {{ if (!($modes -contains $gm)) {{ $modes += $gm }} }}
      New-ItemProperty -Path $fxFullPath -Name $mfxModesName -PropertyType MultiString -Value ([string[]]$modes) -Force | Out-Null
    }}
    elseif ($m -eq 'efx') {{
      $list = @()
      if ($p.$efxCompositeName) {{ $list += @($p.$efxCompositeName) }}
      elseif ($p.$efxSingleName) {{
        $list += @($p.$efxSingleName)
        Remove-ItemProperty -Path $fxFullPath -Name $efxSingleName -ErrorAction SilentlyContinue
      }}
      if (!($list -contains $clsid)) {{ $list += $clsid }}
      New-ItemProperty -Path $fxFullPath -Name $efxCompositeName -PropertyType MultiString -Value ([string[]]$list) -Force | Out-Null

      $modes = @()
      if ($p.$efxModesName) {{ $modes += @($p.$efxModesName) }}
      foreach ($gm in $allModes) {{ if (!($modes -contains $gm)) {{ $modes += $gm }} }}
      New-ItemProperty -Path $fxFullPath -Name $efxModesName -PropertyType MultiString -Value ([string[]]$modes) -Force | Out-Null
    }}
    elseif ($m -eq 'gfx') {{
      New-ItemProperty -Path $fxFullPath -Name $gfxSingleName -PropertyType String -Value $clsid -Force | Out-Null
    }}
  }}

  # Devices with existing MFX/SFX keys (including Windows 11 MS HTE on MiniFuse 1) require MFX first;
  # clean endpoints without MFX/SFX (or EFX-native USB DACs/BT/HDMI) try EFX -> GFX -> MFX.
  Clean-EqPlusEntries
  $origProps = Get-ItemProperty -Path $fxFullPath -ErrorAction SilentlyContinue
  $hasAnyMfxOrSfx = [bool]($origProps.$mfxCompositeName -or $origProps.$mfxSingleName -or $origProps.$sfxCompositeName -or $origProps.$sfxSingleName)

  if ($reqMode -eq 'auto') {{
    if ($hasAnyMfxOrSfx) {{
      $candidates = @('mfx', 'efx', 'gfx')
    }} else {{
      $candidates = @('efx', 'gfx', 'mfx')
    }}
  }} else {{
    $candidates = @($reqMode)
  }}

  $chosenMode = $candidates[0]
  $verifiedLive = $false

  foreach ($cand in $candidates) {{
    Write-Output "Trying APO mode: $cand"
    Stop-Service -Name Audiosrv -Force -ErrorAction SilentlyContinue
    Stop-Process -Name audiodg -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
    Remove-Item -Path $hbPath -Force -ErrorAction SilentlyContinue

    Apply-Mode $cand

    Start-Service -Name AudioEndpointBuilder -ErrorAction SilentlyContinue
    Start-Service -Name Audiosrv
    Start-Sleep -Milliseconds 900

    # Wake up Windows Audio Engine on this exact endpoint with a 250ms silent stream (Wait for GUI exe!)
    if ($exePath -and (Test-Path $exePath)) {{
      Start-Process -FilePath $exePath -ArgumentList '--probe-audio', $devId -Wait -WindowStyle Hidden -ErrorAction SilentlyContinue
      Start-Sleep -Milliseconds 350
    }}

    if (Test-Path $hbPath) {{
      $chosenMode = $cand
      $verifiedLive = $true
      Write-Output "APO mode $cand VERIFIED LIVE via heartbeat!"
      break
    }} else {{
      Write-Output "APO mode $cand did not produce heartbeat yet."
    }}
  }}

  # If auto mode tried all candidates and none woke up yet (e.g. device temporarily unplugged or needs reboot),
  # keep the best default for that hardware class (EFX for clean USB interfaces, MFX for OEM HDA)
  if (-not $verifiedLive -and $reqMode -eq 'auto') {{
    $fallbackMode = if ($hasAnyMfxOrSfx) {{ 'mfx' }} else {{ 'efx' }}
    if ($chosenMode -ne $fallbackMode) {{
      Stop-Service -Name Audiosrv -Force -ErrorAction SilentlyContinue
      Stop-Process -Name audiodg -Force -ErrorAction SilentlyContinue
      Start-Sleep -Milliseconds 500
      Apply-Mode $fallbackMode
      Start-Service -Name AudioEndpointBuilder -ErrorAction SilentlyContinue
      Start-Service -Name Audiosrv
      Start-Sleep -Milliseconds 800
    }}
    $chosenMode = $fallbackMode
  }}

  "$($chosenMode.ToUpper())|$verifiedLive" | Set-Content -Path $resultFile -Encoding UTF8
}} finally {{
  Stop-Transcript | Out-Null
}}
"#,
        log_path = log_path.display(),
        result_path = result_path.display(),
        clsid = EQPLUS_APO_CLSID,
        guid = device_guid,
        dev_id = device_id.replace('\'', "''"),
        req_mode = mode_norm,
        src_dll = dll_src.display(),
        exe_path = exe_path.replace('\'', "''"),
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

    let (chosen_mode, verified_live) = fs::read_to_string(&result_path)
        .ok()
        .map(|s| {
            let trimmed = s.trim();
            let mut parts = trimmed.split('|');
            let m = parts.next().unwrap_or("").to_string();
            let v = parts.next().unwrap_or("").eq_ignore_ascii_case("true");
            (m, v)
        })
        .unwrap_or_else(|| (detect_attached_apo_mode(&device_guid), false));
    let _ = fs::remove_file(&result_path);

    let active_mode = if !chosen_mode.is_empty() {
        chosen_mode
    } else {
        detect_attached_apo_mode(&device_guid)
    };

    if !active_mode.is_empty() {
        if verified_live {
            Ok(format!(
                "Системный драйвер EQPLUS APO активирован (режим {active_mode}) и проверен на устройстве! Эквалайзер, басы и усиление >100% работают в реальном времени."
            ))
        } else {
            Ok(format!(
                "Драйвер привязан в режиме {active_mode}. Включите звук и проверьте «Улучшения звука» в параметрах Windows (если звук не меняется — попробуйте режим GFX или EFX)."
            ))
        }
    } else {
        Err("Драйвер не удалось привязать к выбранному устройству. Попробуйте ещё раз.".to_string())
    }
}

#[cfg(not(windows))]
pub fn install_native_apo(
    device_id: &str,
    current_settings: &EqSettings,
    _requested_mode: &str,
) -> Result<String, String> {
    crate::unix_backend::install_pipewire_eq(device_id, current_settings)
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
$multiNames = @('{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},14', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},15')
$singleNames = @('{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},6', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},7', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},2')

Stop-Service -Name Audiosrv -Force
Stop-Process -Name audiodg -Force
Start-Sleep -Milliseconds 600

Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render' | ForEach-Object {{
  $fx = "$($_.PSPath)\FxProperties"
  if (Test-Path $fx) {{
    $props = Get-ItemProperty -Path $fx
    foreach ($fn in $multiNames) {{
      if ($props.$fn -and ($props.$fn -contains $clsid)) {{
        $filtered = @($props.$fn | Where-Object {{ $_ -ine $clsid }})
        if ($filtered.Count -gt 1) {{
          Set-ItemProperty -Path $fx -Name $fn -Value ([string[]]$filtered)
        }} elseif ($filtered.Count -eq 1) {{
          $singleKey = if ($fn -eq '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},14') {{ '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},6' }} else {{ '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},7' }}
          New-ItemProperty -Path $fx -Name $singleKey -PropertyType String -Value ([string]$filtered[0]) -Force | Out-Null
          Remove-ItemProperty -Path $fx -Name $fn
        }} else {{
          Remove-ItemProperty -Path $fx -Name $fn
        }}
      }}
    }}
    foreach ($sn in $singleNames) {{
      if ($props.$sn -and ($props.$sn -ieq $clsid)) {{
        Remove-ItemProperty -Path $fx -Name $sn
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
    crate::unix_backend::uninstall_pipewire_eq()
}

// ============================================================================
// Системная обработка микрофона (Windows Capture APO / Linux PipeWire Source)
// ============================================================================

#[cfg(windows)]
pub fn detect_attached_mic_apo_mode(device_guid: &str) -> String {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
        REG_VALUE_TYPE,
    };

    if device_guid.is_empty() {
        return String::new();
    }

    let subkey = format!(
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Capture\{}\FxProperties",
        device_guid
    );
    let subkey_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();

    let keys_to_check: [(&str, &str); 8] = [
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},14", "MFX"),
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},15", "EFX"),
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},13", "SFX"),
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},6", "MFX"),
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},7", "EFX"),
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},5", "SFX"),
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},1", "LFX"),
        ("{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},2", "GFX"),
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
            return String::new();
        }

        let target_clsid = EQPLUS_MIC_APO_CLSID.to_uppercase();
        let mut detected = String::new();
        for (val_name, mode_label) in keys_to_check {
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
                    if text.contains(&target_clsid) {
                        detected = mode_label.to_string();
                        break;
                    }
                }
            }
        }

        let _ = RegCloseKey(hkey);
        detected
    }
}

#[cfg(windows)]
pub fn get_mic_apo_status(device_id: &str) -> NativeApoStatus {
    let device_guid = extract_device_guid(device_id);
    let dll_bundled = locate_bundled_apo_dll().is_some();
    let dll_installed = installed_apo_dll_path().is_file();
    let dll_outdated = dll_installed && is_installed_apo_dll_outdated();
    let attached_mode = detect_attached_mic_apo_mode(&device_guid);
    let attached_to_device = !attached_mode.is_empty();
    let (processing_live, active_sample_rate, active_channels) = match read_mic_apo_heartbeat() {
        Some((hb, fresh)) => (fresh, hb.sample_rate, hb.channels),
        None => (false, 0, 0),
    };

    NativeApoStatus {
        dll_bundled,
        dll_installed,
        dll_outdated,
        attached_to_device,
        attached_mode,
        processing_live,
        active_sample_rate,
        active_channels,
        device_guid,
    }
}

#[cfg(not(windows))]
pub fn get_mic_apo_status(device_id: &str) -> NativeApoStatus {
    let running = crate::unix_backend::is_pipewire_mic_running();
    let available = crate::unix_backend::is_pipewire_available();
    NativeApoStatus {
        dll_bundled: available,
        dll_installed: available,
        dll_outdated: false,
        attached_to_device: running,
        attached_mode: if running { "PipeWire".into() } else { String::new() },
        processing_live: running,
        active_sample_rate: if running { 48_000 } else { 0 },
        active_channels: if running { 1 } else { 0 },
        device_guid: device_id.to_string(),
    }
}

#[cfg(windows)]
pub fn install_mic_apo(device_id: &str, mic_settings: &MicSettings) -> Result<String, String> {
    use std::fs;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let dll_src = locate_bundled_apo_dll()
        .ok_or_else(|| "Не найден файл драйвера eqplus_apo.dll рядом с программой.".to_string())?;
    let device_guid = extract_device_guid(device_id);
    if device_guid.is_empty() {
        return Err("Не выбран активный микрофон Windows.".to_string());
    }

    let _ = write_live_mic_dsp_config(mic_settings, true);
    let exe_path = std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_default();

    let temp_dir = eqplus_core::app_temp_dir();
    let _ = fs::create_dir_all(&temp_dir);
    let script_path = temp_dir.join("eqplus_install_mic_apo.ps1");
    let log_path = temp_dir.join("eqplus_install_mic_apo.log");
    let result_path = temp_dir.join("eqplus_install_mic_apo_result.txt");
    let _ = fs::remove_file(&result_path);

    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
$log = '{log_path}'
$resultFile = '{result_path}'
Start-Transcript -Path $log -Force | Out-Null

try {{
$clsid = '{clsid}'
$dllSrc = '{dll_src}'
$guid = '{guid}'
$devId = '{dev_id}'
$exePath = '{exe_path}'
$pf = if ($env:ProgramFiles) {{ $env:ProgramFiles }} else {{ 'C:\Program Files' }}
$pd = if ($env:ProgramData) {{ $env:ProgramData }} else {{ 'C:\ProgramData' }}
$targetDir = Join-Path $pf 'EQPlus\drivers'
$dllDst = Join-Path $targetDir 'eqplus_apo.dll'
$dataDir = Join-Path $pd 'EQPLUS'
$hbPath = Join-Path $dataDir 'mic_apo_status.bin'

New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null

Stop-Service -Name Audiosrv -Force -ErrorAction SilentlyContinue
Stop-Process -Name audiodg -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 600

if ([System.IO.Path]::GetFullPath($dllSrc) -ine [System.IO.Path]::GetFullPath($dllDst)) {{
    Copy-Item -Force -Path $dllSrc -Destination $dllDst
}}
& icacls $dllDst /grant '*S-1-1-0:(RX)' /grant '*S-1-5-32-545:(RX)' /grant '*S-1-5-19:(RX)' /grant 'NT SERVICE\AudioSrv:(RX)' /grant '*S-1-15-2-1:(RX)' | Out-Null
& icacls $dataDir /grant '*S-1-1-0:(OI)(CI)M' /grant '*S-1-5-32-545:(OI)(CI)M' /grant '*S-1-5-19:(OI)(CI)F' /grant 'NT SERVICE\AudioSrv:(OI)(CI)F' /grant '*S-1-15-2-1:(OI)(CI)M' /T | Out-Null

# Регистрация COM CLSID для микрофонного APO
$clsidKey = "HKLM:\SOFTWARE\Classes\CLSID\$clsid"
New-Item -Path "$clsidKey\InprocServer32" -Force | Out-Null
Set-ItemProperty -Path $clsidKey -Name '(default)' -Value 'EQPLUS Microphone Processing Object'
Set-ItemProperty -Path "$clsidKey\InprocServer32" -Name '(default)' -Value $dllDst
Set-ItemProperty -Path "$clsidKey\InprocServer32" -Name 'ThreadingModel' -Value 'Both'

$apoKey = "HKLM:\SOFTWARE\Classes\AudioEngine\AudioProcessingObjects\$clsid"
New-Item -Path $apoKey -Force | Out-Null
Set-ItemProperty -Path $apoKey -Name 'FriendlyName' -Value 'EQPLUS Microphone Processing Object'
Set-ItemProperty -Path $apoKey -Name 'Copyright' -Value 'Copyright (c) EQPLUS'
Set-ItemProperty -Path $apoKey -Name 'MajorVersion' -Type DWord -Value 1
Set-ItemProperty -Path $apoKey -Name 'MinorVersion' -Type DWord -Value 0
Set-ItemProperty -Path $apoKey -Name 'Flags' -Type DWord -Value 13
Set-ItemProperty -Path $apoKey -Name 'MinInputConnections' -Type DWord -Value 1
Set-ItemProperty -Path $apoKey -Name 'MaxInputConnections' -Type DWord -Value 1
Set-ItemProperty -Path $apoKey -Name 'MinOutputConnections' -Type DWord -Value 1
Set-ItemProperty -Path $apoKey -Name 'MaxOutputConnections' -Type DWord -Value 1
Set-ItemProperty -Path $apoKey -Name 'MaxInstances' -Type DWord -Value 0xFFFFFFFF
Set-ItemProperty -Path $apoKey -Name 'NumAPOInterfaces' -Type DWord -Value 5
Set-ItemProperty -Path $apoKey -Name 'APOInterface0' -Value '{{FD7F2B29-24D0-4B5C-B177-592C39F9CA10}}'
Set-ItemProperty -Path $apoKey -Name 'APOInterface1' -Value '{{9E1D6A6D-DDBC-4E95-A4C7-AD64BA37846C}}'
Set-ItemProperty -Path $apoKey -Name 'APOInterface2' -Value '{{0E5ED805-ABA6-49C3-8F9A-2B8C889C4FA8}}'
Set-ItemProperty -Path $apoKey -Name 'APOInterface3' -Value '{{5FA00F27-ADD6-499A-8A9D-6B98521FA75B}}'
Set-ItemProperty -Path $apoKey -Name 'APOInterface4' -Value '{{BAFE99D2-7436-44CE-9E0E-4D89AFBFFF56}}'

$audioKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Audio'
New-Item -Path $audioKey -Force | Out-Null
New-ItemProperty -Path $audioKey -Name 'DisableProtectedAudioDG' -PropertyType DWord -Value 1 -Force | Out-Null

$fxRegSubkey = "SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Capture\$guid\FxProperties"
$fxPath = "HKLM:\$fxRegSubkey"
if (!(Test-Path $fxPath)) {{ New-Item -Path $fxPath -Force | Out-Null }}

$code = @'
using System;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32;
public static class MicRegAcl {{
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr h, uint acc, out IntPtr tok);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool LookupPrivilegeValue(string host, string name, out long luid);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool AdjustTokenPrivileges(IntPtr tok, bool dis, ref TP tp, int len, IntPtr prev, IntPtr ret);
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct TP {{ public int Count; public long Luid; public int Attr; }}
    static void EnablePriv(string name) {{
        IntPtr tok;
        if (!OpenProcessToken(System.Diagnostics.Process.GetCurrentProcess().Handle, 0x28, out tok)) return;
        TP tp = new TP {{ Count = 1, Attr = 2 }};
        if (LookupPrivilegeValue(null, name, out tp.Luid)) AdjustTokenPrivileges(tok, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero);
    }}
    public static void Grant(string subkey) {{
        EnablePriv("SeTakeOwnershipPrivilege");
        EnablePriv("SeRestorePrivilege");
        var admins = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);
        using (var k = Registry.LocalMachine.OpenSubKey(subkey, RegistryKeyPermissionCheck.ReadWriteSubTree, RegistryRights.TakeOwnership)) {{
            if (k != null) {{
                var s = k.GetAccessControl(AccessControlSections.Owner);
                s.SetOwner(admins);
                k.SetAccessControl(s);
            }}
        }}
        using (var k = Registry.LocalMachine.OpenSubKey(subkey, RegistryKeyPermissionCheck.ReadWriteSubTree, RegistryRights.ChangePermissions | RegistryRights.ReadPermissions)) {{
            if (k != null) {{
                var s = k.GetAccessControl();
                s.AddAccessRule(new RegistryAccessRule(admins, RegistryRights.FullControl, InheritanceFlags.ContainerInherit, PropagationFlags.None, AccessControlType.Allow));
                k.SetAccessControl(s);
            }}
        }}
    }}
}}
'@
Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue
try {{ [MicRegAcl]::Grant($fxRegSubkey) }} catch {{}}

$assocKey  = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},0'
$lfxSingle = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},1'
$gfxSingle = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},2'
$sfxSingle = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},5'
$mfxSingle = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},6'
$efxSingle = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},7'
$sfxMulti  = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},13'
$mfxMulti  = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},14'
$efxMulti  = '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},15'
$sfxModes  = '{{d3993a3f-99c2-4402-b5ec-a92a0367664b}},5'
$mfxModes  = '{{d3993a3f-99c2-4402-b5ec-a92a0367664b}},6'
$efxModes  = '{{d3993a3f-99c2-4402-b5ec-a92a0367664b}},7'
$disableFxKey = '{{1da5d803-d492-4edd-8c23-e0c0ffee7f0e}},5'

$allModes = @(
    '{{C18E2F7E-933D-4965-B7D1-1EEF228D2AF3}}',
    '{{4780004E-7133-41D8-8C74-660DADD2C0EE}}',
    '{{B26FEB0D-EC94-477C-9494-D1AB8E753F6E}}',
    '{{98951333-B9CD-48B1-A0A3-FF40682D73F7}}',
    '{{FC1CFC9B-B9D6-4CFA-B5E0-4BB2166878B2}}'
)

function Clean-MicEqPlus {{
    $p = Get-ItemProperty -Path $fxPath -ErrorAction SilentlyContinue
    foreach ($pair in @(@($sfxMulti, $sfxSingle), @($mfxMulti, $mfxSingle), @($efxMulti, $efxSingle))) {{
        $fn = $pair[0]; $sn = $pair[1]
        if ($p.$fn) {{
            $filtered = @($p.$fn | Where-Object {{ $_ -and ($_ -ine $clsid) }})
            if ($filtered.Count -gt 1) {{
                Set-ItemProperty -Path $fxPath -Name $fn -Value ([string[]]$filtered)
            }} elseif ($filtered.Count -eq 1) {{
                New-ItemProperty -Path $fxPath -Name $sn -PropertyType String -Value ([string]$filtered[0]) -Force | Out-Null
                Remove-ItemProperty -Path $fxPath -Name $fn -ErrorAction SilentlyContinue
            }} else {{
                Remove-ItemProperty -Path $fxPath -Name $fn -ErrorAction SilentlyContinue
            }}
        }}
        if ($p.$sn -and ($p.$sn -ieq $clsid)) {{
            Remove-ItemProperty -Path $fxPath -Name $sn -ErrorAction SilentlyContinue
        }}
    }}
    foreach ($legacyKey in @($lfxSingle, $gfxSingle)) {{
        if ($p.$legacyKey -and ($p.$legacyKey -ieq $clsid)) {{
            Remove-ItemProperty -Path $fxPath -Name $legacyKey -ErrorAction SilentlyContinue
        }}
    }}
    $p2 = Get-ItemProperty -Path $fxPath -ErrorAction SilentlyContinue
    if (!$p2.$efxMulti -and !$p2.$efxSingle) {{ Remove-ItemProperty -Path $fxPath -Name $efxModes -ErrorAction SilentlyContinue }}
}}

function Apply-MicMode([string]$m) {{
    Clean-MicEqPlus
    New-ItemProperty -Path $fxPath -Name $disableFxKey -PropertyType DWord -Value 0 -Force | Out-Null
    $p = Get-ItemProperty -Path $fxPath -ErrorAction SilentlyContinue
    if ($m -eq 'lfx') {{
        New-ItemProperty -Path $fxPath -Name $assocKey -PropertyType String -Value '{{00000000-0000-0000-0000-000000000000}}' -Force | Out-Null
        New-ItemProperty -Path $fxPath -Name $lfxSingle -PropertyType String -Value $clsid -Force | Out-Null
    }} elseif ($m -eq 'gfx') {{
        New-ItemProperty -Path $fxPath -Name $assocKey -PropertyType String -Value '{{00000000-0000-0000-0000-000000000000}}' -Force | Out-Null
        New-ItemProperty -Path $fxPath -Name $gfxSingle -PropertyType String -Value $clsid -Force | Out-Null
    }} elseif ($m -eq 'efx') {{
        $list = @()
        if ($p.$efxMulti) {{ $list += @($p.$efxMulti) }}
        elseif ($p.$efxSingle) {{ $list += @($p.$efxSingle); Remove-ItemProperty -Path $fxPath -Name $efxSingle -ErrorAction SilentlyContinue }}
        if (!($list -contains $clsid)) {{ $list += $clsid }}
        New-ItemProperty -Path $fxPath -Name $efxMulti -PropertyType MultiString -Value ([string[]]$list) -Force | Out-Null
        $modes = @(); if ($p.$efxModes) {{ $modes += @($p.$efxModes) }}
        foreach ($gm in $allModes) {{ if (!($modes -contains $gm)) {{ $modes += $gm }} }}
        New-ItemProperty -Path $fxPath -Name $efxModes -PropertyType MultiString -Value ([string[]]$modes) -Force | Out-Null
    }} elseif ($m -eq 'sfx') {{
        $list = @()
        if ($p.$sfxMulti) {{ $list += @($p.$sfxMulti) }}
        elseif ($p.$sfxSingle) {{ $list += @($p.$sfxSingle); Remove-ItemProperty -Path $fxPath -Name $sfxSingle -ErrorAction SilentlyContinue }}
        if (!($list -contains $clsid)) {{ $list += $clsid }}
        New-ItemProperty -Path $fxPath -Name $sfxMulti -PropertyType MultiString -Value ([string[]]$list) -Force | Out-Null
        $modes = @(); if ($p.$sfxModes) {{ $modes += @($p.$sfxModes) }}
        foreach ($gm in $allModes) {{ if (!($modes -contains $gm)) {{ $modes += $gm }} }}
        New-ItemProperty -Path $fxPath -Name $sfxModes -PropertyType MultiString -Value ([string[]]$modes) -Force | Out-Null
    }} else {{
        $list = @()
        if ($p.$mfxMulti) {{ $list += @($p.$mfxMulti) }}
        elseif ($p.$mfxSingle) {{ $list += @($p.$mfxSingle); Remove-ItemProperty -Path $fxPath -Name $mfxSingle -ErrorAction SilentlyContinue }}
        if (!($list -contains $clsid)) {{ $list += $clsid }}
        New-ItemProperty -Path $fxPath -Name $mfxMulti -PropertyType MultiString -Value ([string[]]$list) -Force | Out-Null
        $modes = @(); if ($p.$mfxModes) {{ $modes += @($p.$mfxModes) }}
        foreach ($gm in $allModes) {{ if (!($modes -contains $gm)) {{ $modes += $gm }} }}
        New-ItemProperty -Path $fxPath -Name $mfxModes -PropertyType MultiString -Value ([string[]]$modes) -Force | Out-Null
    }}
}}

$candidates = @('efx', 'lfx', 'gfx', 'sfx', 'mfx')
$chosenMode = 'efx'
$verifiedLive = $false

foreach ($cand in $candidates) {{
    Write-Output "Trying Mic APO mode: $cand"
    Stop-Service -Name Audiosrv -Force -ErrorAction SilentlyContinue
    Stop-Process -Name audiodg -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
    Remove-Item -Path $hbPath -Force -ErrorAction SilentlyContinue

    Apply-MicMode $cand

    Start-Service -Name AudioEndpointBuilder -ErrorAction SilentlyContinue
    Start-Service -Name Audiosrv
    Start-Sleep -Milliseconds 900

    $probeStartUtc = [DateTime]::UtcNow
    $beforeFrames = -1L
    if (Test-Path $hbPath) {{
        try {{
            $hbBytes = [System.IO.File]::ReadAllBytes($hbPath)
            if ($hbBytes.Length -ge 24) {{ $beforeFrames = [BitConverter]::ToInt64($hbBytes, 16) }}
        }} catch {{}}
    }}

    if ($exePath -and (Test-Path $exePath)) {{
        Start-Process -FilePath $exePath -ArgumentList '--probe-mic', $devId -Wait -WindowStyle Hidden -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 350
    }}

    $hbUpdatedByProbe = $false
    if (Test-Path $hbPath) {{
        try {{
            $hbInfo = Get-Item $hbPath -ErrorAction SilentlyContinue
            $hbBytes = [System.IO.File]::ReadAllBytes($hbPath)
            $afterFrames = if ($hbBytes.Length -ge 24) {{ [BitConverter]::ToInt64($hbBytes, 16) }} else {{ 0L }}
            if ($beforeFrames -lt 0) {{
                $hbUpdatedByProbe = $true
            }} elseif ($hbInfo.LastWriteTimeUtc -gt $probeStartUtc.AddMilliseconds(-50) -and $afterFrames -ne $beforeFrames) {{
                $hbUpdatedByProbe = $true
            }}
        }} catch {{}}
    }}

    if ($hbUpdatedByProbe) {{
        $chosenMode = $cand
        $verifiedLive = $true
        Write-Output "Mic APO mode $cand VERIFIED LIVE via heartbeat!"
        break
    }}
}}

if (-not $verifiedLive) {{
    Stop-Service -Name Audiosrv -Force -ErrorAction SilentlyContinue
    Stop-Process -Name audiodg -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
    Apply-MicMode 'efx'
    Start-Service -Name AudioEndpointBuilder -ErrorAction SilentlyContinue
    Start-Service -Name Audiosrv
    Start-Sleep -Milliseconds 800
    $chosenMode = 'efx'
}}

Set-Content -Path $resultFile -Value "OK|$($chosenMode.ToUpper())|$verifiedLive" -Encoding UTF8
}} finally {{
    Stop-Transcript | Out-Null
}}
"#,
        log_path = log_path.display().to_string().replace('\'', "''"),
        result_path = result_path.display().to_string().replace('\'', "''"),
        clsid = EQPLUS_MIC_APO_CLSID,
        dll_src = dll_src.display().to_string().replace('\'', "''"),
        guid = device_guid.replace('\'', "''"),
        dev_id = device_id.replace('\'', "''"),
        exe_path = exe_path.replace('\'', "''"),
    );

    fs::write(&script_path, script).map_err(|e| format!("Ошибка записи скрипта микрофона: {e}"))?;
    let launch_cmd = format!(
        "$p = Start-Process powershell -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}'; exit $p.ExitCode",
        script_path.display()
    );
    let status = Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launch_cmd])
        .status()
        .map_err(|e| format!("Не удалось запустить установщик Mic APO: {e}"))?;
    let _ = fs::remove_file(&script_path);

    if !status.success() {
        return Err("Установка системной обработки микрофона отменена или завершилась с ошибкой.".to_string());
    }

    let result_text = fs::read_to_string(&result_path).unwrap_or_default();
    let _ = fs::remove_file(&result_path);
    let parts: Vec<&str> = result_text.trim().split('|').collect();
    let mode_label = parts.get(1).copied().unwrap_or("EFX");
    let live_ok = parts.get(2).copied() == Some("True");

    if live_ok {
        Ok(format!(
            "Системная обработка микрофона (режим {mode_label}) активирована и проверена! Эффекты работают в OBS, Discord и играх."
        ))
    } else {
        Ok(format!(
            "Mic APO подключён в режиме {mode_label}. Выберите этот микрофон в OBS/Discord (не ASIO) и проверьте «Улучшения звука» в Windows."
        ))
    }
}

#[cfg(not(windows))]
pub fn install_mic_apo(device_id: &str, mic_settings: &MicSettings) -> Result<String, String> {
    crate::unix_backend::install_pipewire_mic(device_id, mic_settings)
}

#[cfg(windows)]
pub fn uninstall_mic_apo() -> Result<String, String> {
    use std::fs;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let temp_dir = eqplus_core::app_temp_dir();
    let _ = fs::create_dir_all(&temp_dir);
    let script_path = temp_dir.join("eqplus_uninstall_mic_apo.ps1");
    let script = format!(
        r#"$ErrorActionPreference = 'SilentlyContinue'
$clsid = '{clsid}'
$pd = if ($env:ProgramData) {{ $env:ProgramData }} else {{ 'C:\ProgramData' }}
$multiNames = @('{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},14', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},15', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},13')
$singleNames = @('{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},1', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},2', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},6', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},7', '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},5')

Stop-Service -Name Audiosrv -Force
Stop-Process -Name audiodg -Force
Start-Sleep -Milliseconds 600

Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Capture' | ForEach-Object {{
  $fx = "$($_.PSPath)\FxProperties"
  if (Test-Path $fx) {{
    $props = Get-ItemProperty -Path $fx
    foreach ($fn in $multiNames) {{
      if ($props.$fn -and ($props.$fn -contains $clsid)) {{
        $filtered = @($props.$fn | Where-Object {{ $_ -ine $clsid }})
        if ($filtered.Count -gt 1) {{
          Set-ItemProperty -Path $fx -Name $fn -Value ([string[]]$filtered)
        }} elseif ($filtered.Count -eq 1) {{
          $singleKey = if ($fn -eq '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},14') {{ '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},6' }} else {{ '{{d04e05a6-594b-4fb6-a80d-01af5eed7d1d}},7' }}
          New-ItemProperty -Path $fx -Name $singleKey -PropertyType String -Value ([string]$filtered[0]) -Force | Out-Null
          Remove-ItemProperty -Path $fx -Name $fn
        }} else {{
          Remove-ItemProperty -Path $fx -Name $fn
        }}
      }}
    }}
    foreach ($sn in $singleNames) {{
      if ($props.$sn -and ($props.$sn -ieq $clsid)) {{
        Remove-ItemProperty -Path $fx -Name $sn
      }}
    }}
  }}
}}

Remove-Item -Path "HKLM:\SOFTWARE\Classes\AudioEngine\AudioProcessingObjects\$clsid" -Recurse -Force
Remove-Item -Path "HKLM:\SOFTWARE\Classes\CLSID\$clsid" -Recurse -Force
Remove-Item -Path (Join-Path $pd 'EQPLUS\mic_apo_status.bin') -Force

Start-Service -Name Audiosrv
Start-Sleep -Milliseconds 1000
"#,
        clsid = EQPLUS_MIC_APO_CLSID
    );

    fs::write(&script_path, script).map_err(|e| format!("Ошибка записи скрипта удаления Mic APO: {e}"))?;
    let launch_cmd = format!(
        "$p = Start-Process powershell -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}'; exit $p.ExitCode",
        script_path.display()
    );
    let status = Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &launch_cmd])
        .status()
        .map_err(|e| format!("Не удалось запустить отключение Mic APO: {e}"))?;
    let _ = fs::remove_file(&script_path);

    if !status.success() {
        return Err("Отключение обработки микрофона было отменено.".to_string());
    }
    Ok("Системная обработка микрофона отключена.".to_string())
}

#[cfg(not(windows))]
pub fn uninstall_mic_apo() -> Result<String, String> {
    crate::unix_backend::uninstall_pipewire_mic()
}
