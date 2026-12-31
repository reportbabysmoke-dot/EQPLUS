; EQPlus Windows Installer Lifecycle Hooks (NSIS)
; Handles clean upgrade, standard folder initialization, APO NTFS ACLs, and clean uninstall.

!macro NSIS_HOOK_PREINSTALL
  ; Gracefully stop any running instances (new and legacy executable names)
  nsExec::ExecToLog 'taskkill /F /IM "eqplus by rbs.exe"'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM "eqplus-desktop.exe"'
  Pop $0

  ; Clean up legacy pre-rename installation ("EQPlus" -> "EQPlus by RBS") without touching user data or APO
  ${If} $INSTDIR != "$PROGRAMFILES64\EQPlus"
    IfFileExists "$PROGRAMFILES64\EQPlus\eqplus by rbs.exe" 0 skip_legacy_eqplus_cleanup
      Delete "$PROGRAMFILES64\EQPlus\eqplus by rbs.exe"
      Delete "$PROGRAMFILES64\EQPlus\eqplus-desktop.exe"
      Delete "$PROGRAMFILES64\EQPlus\uninstall.exe"
      Delete "$PROGRAMFILES64\EQPlus\LICENSE"
      DeleteRegKey HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\EQPlus"
      DeleteRegKey HKLM "SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\EQPlus"
      SetShellVarContext all
      Delete "$DESKTOP\EQPlus.lnk"
      Delete "$SMPROGRAMS\EQPlus\EQPlus.lnk"
      RMDir "$SMPROGRAMS\EQPlus"
      SetShellVarContext current
      Delete "$DESKTOP\EQPlus.lnk"
    skip_legacy_eqplus_cleanup:
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 1. Grant read/execute permissions on bundled eqplus_apo.dll
  IfFileExists "$INSTDIR\drivers\eqplus_apo.dll" 0 skip_dll_acl
    nsExec::ExecToLog 'icacls "$INSTDIR\drivers\eqplus_apo.dll" /grant "*S-1-1-0:(RX)" /grant "*S-1-5-32-545:(RX)" /grant "*S-1-5-19:(RX)" /grant "NT SERVICE\AudioSrv:(RX)" /grant "*S-1-15-2-1:(RX)"'
    Pop $0
  skip_dll_acl:

  ; 2. Pre-create clean standard user directories (%APPDATA%\EQPlus\{settings,presets,logs,backups} & %LOCALAPPDATA%\EQPlus\temp)
  SetShellVarContext current
  CreateDirectory "$APPDATA\EQPlus"
  CreateDirectory "$APPDATA\EQPlus\settings"
  CreateDirectory "$APPDATA\EQPlus\presets"
  CreateDirectory "$APPDATA\EQPlus\logs"
  CreateDirectory "$APPDATA\EQPlus\backups"
  CreateDirectory "$LOCALAPPDATA\EQPlus"
  CreateDirectory "$LOCALAPPDATA\EQPlus\temp"

  ; 3. Notify Windows Shell to refresh desktop/Start Menu/taskbar icon cache after upgrades
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Stop running EQPlus processes cleanly
  nsExec::ExecToLog 'taskkill /F /IM "eqplus by rbs.exe"'
  Pop $0
  nsExec::ExecToLog 'taskkill /F /IM "eqplus-desktop.exe"'
  Pop $0

  ; Only detach APO and remove autostart on a real uninstall (preserve them during in-place updates)
  ${If} $UpdateMode <> 1
    ; Remove autostart entry for current user
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "EQPLUS"

    ; Safely detach and unregister EQPLUS Windows APO if it was installed, then restart Audiosrv
    nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$ErrorActionPreference=''SilentlyContinue''; $clsid=''{E9A15C10-4D2B-4E8A-9F71-52B8E0742026}''; if ((Test-Path \"HKLM:\SOFTWARE\Classes\CLSID\$clsid\") -or (Test-Path \"HKLM:\SOFTWARE\Classes\AudioEngine\AudioProcessingObjects\$clsid\")) { Stop-Service -Name Audiosrv -Force; Stop-Process -Name audiodg -Force; Start-Sleep -Milliseconds 600; $fxMulti=@(''{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},14'',''{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},15''); $fxSingle=@(''{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},6'',''{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},7'',''{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},2''); Get-ChildItem ''HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render'' | ForEach-Object { $fx=\"$($_.PSPath)\FxProperties\"; if (Test-Path $fx) { $props=Get-ItemProperty -Path $fx; foreach ($fn in $fxMulti) { if ($props.$fn -and ($props.$fn -contains $clsid)) { $f=@($props.$fn | Where-Object { $_ -ine $clsid }); if ($f.Count -gt 0) { Set-ItemProperty -Path $fx -Name $fn -Value ([string[]]$f) } else { Remove-ItemProperty -Path $fx -Name $fn } } }; foreach ($sn in $fxSingle) { if ($props.$sn -and ($props.$sn -ieq $clsid)) { Remove-ItemProperty -Path $fx -Name $sn } } } }; Remove-Item -Path \"HKLM:\SOFTWARE\Classes\AudioEngine\AudioProcessingObjects\$clsid\" -Recurse -Force; Remove-Item -Path \"HKLM:\SOFTWARE\Classes\CLSID\$clsid\" -Recurse -Force; Start-Service -Name Audiosrv; Start-Sleep -Milliseconds 800 }"'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ; Remove runtime APO IPC status files
    SetShellVarContext all
    Delete "$APPDATA\EQPLUS\apo_status.bin"
    Delete "$APPDATA\EQPLUS\live_dsp.bin"
    Delete "$APPDATA\EQPLUS\apo_trace.log"

    ; If the user opted to delete app data, clean up all EQPlus Roaming, Local, and ProgramData folders
    ${If} $DeleteAppDataCheckboxState = 1
      SetShellVarContext current
      RMDir /r "$APPDATA\EQPlus"
      RMDir /r "$LOCALAPPDATA\EQPlus"
      SetShellVarContext all
      RMDir /r "$APPDATA\EQPLUS"
    ${EndIf}
  ${EndIf}
!macroend
