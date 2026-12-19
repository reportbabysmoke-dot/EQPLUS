param(
    [string]$Version = "",
    [string]$NsisExe = "",
    [string]$OutExe = ""
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if ([string]::IsNullOrWhiteSpace($Version)) {
    $tauriConf = Get-Content (Join-Path $root "apps\desktop\src-tauri\tauri.conf.json") -Raw | ConvertFrom-Json
    $Version = [string]$tauriConf.version
}

if ([string]::IsNullOrWhiteSpace($NsisExe)) {
    $NsisExe = Join-Path $root "target\release\bundle\nsis\EQPlus by RBS_${Version}_x64-setup.exe"
}
if (!(Test-Path $NsisExe)) {
    throw "Не найден базовый NSIS-установщик: $NsisExe"
}

if ([string]::IsNullOrWhiteSpace($OutExe)) {
    $OutExe = Join-Path $root "target\release\bundle\nsis\EQPlus-by-RBS-${Version}.exe"
}

$msvcRoot = Get-ChildItem "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC" | Sort-Object Name -Descending | Select-Object -First 1
if (!$msvcRoot) { throw "MSVC Build Tools not found" }

$sdkIncRoot = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\Include" | Sort-Object Name -Descending | Select-Object -First 1
$sdkLibRoot = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\Lib" | Sort-Object Name -Descending | Select-Object -First 1
$sdkBinRoot = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Directory | Where-Object { $_.Name -match '^10\.' } | Sort-Object Name -Descending | Select-Object -First 1

$cl   = Join-Path $msvcRoot.FullName "bin\Hostx64\x64\cl.exe"
$link = Join-Path $msvcRoot.FullName "bin\Hostx64\x64\link.exe"
$rc   = Join-Path $sdkBinRoot.FullName "x64\rc.exe"

$env:INCLUDE = @(
    (Join-Path $msvcRoot.FullName "include"),
    (Join-Path $sdkIncRoot.FullName "ucrt"),
    (Join-Path $sdkIncRoot.FullName "shared"),
    (Join-Path $sdkIncRoot.FullName "um")
) -join ";"

$env:LIB = @(
    (Join-Path $msvcRoot.FullName "lib\x64"),
    (Join-Path $sdkLibRoot.FullName "ucrt\x64"),
    (Join-Path $sdkLibRoot.FullName "um\x64")
) -join ";"

$buildDir = Join-Path $root "target\release\installer_build"
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null

$iconPath    = (Join-Path $root "apps\desktop\src-tauri\icons\icon.ico").Replace('\', '\\')
$logoPath    = (Join-Path $root "apps\desktop\src-tauri\icons\128x128.png").Replace('\', '\\')
$payloadPath = (Resolve-Path $NsisExe).Path.Replace('\', '\\')
$fontMedPath = (Join-Path $root "installer\fonts\Montserrat-Medium.ttf").Replace('\', '\\')
$fontBoldPath = (Join-Path $root "installer\fonts\Montserrat-Bold.ttf").Replace('\', '\\')

$rcPath  = Join-Path $buildDir "eqplus_installer.rc"
$verHdr  = Join-Path $buildDir "version_gen.h"
$resPath = Join-Path $buildDir "eqplus_installer.res"
$objPath = Join-Path $buildDir "eqplus_installer.obj"
$cppSrc  = Join-Path $root "installer\eqplus_installer.cpp"
$incDir  = Join-Path $root "installer"

[System.IO.File]::WriteAllText($verHdr, "#pragma once`r`n#define EQPLUS_VERSION_W L`"$Version`"`r`n", [System.Text.UTF8Encoding]::new($false))

$rcContent = @"
#include "resource.h"
IDI_APP_ICON     ICON   "$iconPath"
IDR_LOGO_PNG     RCDATA "$logoPath"
IDR_NSIS_PAYLOAD RCDATA "$payloadPath"
IDR_FONT_MEDIUM  RCDATA "$fontMedPath"
IDR_FONT_BOLD    RCDATA "$fontBoldPath"
"@

[System.IO.File]::WriteAllText($rcPath, $rcContent, [System.Text.UTF8Encoding]::new($false))

Write-Host "[1/3] Compiling installer resources (payload: $NsisExe)..." -ForegroundColor Cyan
& $rc /nologo /i "$incDir" /fo "$resPath" "$rcPath"
if ($LASTEXITCODE -ne 0) { throw "rc.exe failed" }

Write-Host "[2/3] Compiling EQPlus dark installer UI (v$Version)..." -ForegroundColor Cyan
& $cl /nologo /c /O2 /MT /EHsc /std:c++17 /utf-8 /DUNICODE /D_UNICODE /I"$incDir" /I"$buildDir" /Fo"$objPath" "$cppSrc"
if ($LASTEXITCODE -ne 0) { throw "cl.exe failed" }

Write-Host "[3/3] Linking $OutExe..." -ForegroundColor Cyan
& $link /nologo /SUBSYSTEM:WINDOWS /OUT:"$OutExe" "$objPath" "$resPath" `
    kernel32.lib user32.lib gdi32.lib gdiplus.lib dwmapi.lib ole32.lib shell32.lib advapi32.lib uuid.lib
if ($LASTEXITCODE -ne 0) { throw "link.exe failed" }

$item = Get-Item $OutExe
Write-Host ("SUCCESS: Built {0} ({1:N2} MiB)" -f $item.FullName, ($item.Length / 1MB)) -ForegroundColor Green
