param(
    [string]$Bump = "patch",
    [string]$Notes = "",
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$tauriConfPath = Join-Path $root "apps\desktop\src-tauri\tauri.conf.json"
$tauriCargoPath = Join-Path $root "apps\desktop\src-tauri\Cargo.toml"
$rootCargoPath = Join-Path $root "Cargo.toml"
$desktopPkgPath = Join-Path $root "apps\desktop\package.json"
$rootPkgPath = Join-Path $root "package.json"

$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

# 1. Read current version from tauri.conf.json
$tauriJson = Get-Content $tauriConfPath -Raw | ConvertFrom-Json
$current = [string]$tauriJson.version
if ($current -notmatch '^(\d+)\.(\d+)\.(\d+)$') {
    throw "Некорректный формат текущей версии: $current"
}
$maj = [int]$Matches[1]
$min = [int]$Matches[2]
$pat = [int]$Matches[3]

# 2. Compute next version (переход десятков: 0.4.9 -> 0.5.0, 0.9.9 -> 1.0.0)
switch ($Bump.ToLowerInvariant()) {
    "patch" {
        $nextPat = $pat + 1
        $nextMin = $min
        $nextMaj = $maj
        if ($nextPat -ge 10) {
            $nextPat = 0
            $nextMin += 1
        }
        if ($nextMin -ge 10) {
            $nextMin = 0
            $nextMaj += 1
        }
        $nextVersion = "$nextMaj.$nextMin.$nextPat"
    }
    "minor" {
        $nextMin = $min + 1
        $nextMaj = $maj
        if ($nextMin -ge 10) {
            $nextMin = 0
            $nextMaj += 1
        }
        $nextVersion = "$nextMaj.$nextMin.0"
    }
    "major" { $nextVersion = "$($maj + 1).0.0" }
    default {
        if ($Bump -match '^\d+\.\d+\.\d+$') {
            $nextVersion = $Bump
        } else {
            throw "Укажите patch, minor, major или точную версию X.Y.Z (получено: '$Bump')."
        }
    }
}

Write-Host "EQPlus by RBS: обновление версии $current -> $nextVersion" -ForegroundColor Cyan

if ($DryRun) {
    Write-Host "[DryRun] Файлы не изменяются, сборка и публикация пропущены." -ForegroundColor Yellow
    exit 0
}

# 3. Update version across all project manifests (UTF-8 without BOM)
function Update-TextFile([string]$Path, [string]$Pattern, [string]$Replacement) {
    $raw = [System.IO.File]::ReadAllText($Path, $utf8NoBom)
    $updated = [regex]::Replace($raw, $Pattern, $Replacement, [System.Text.RegularExpressions.RegexOptions]::Multiline)
    [System.IO.File]::WriteAllText($Path, $updated, $utf8NoBom)
}

Update-TextFile $tauriConfPath '"version"\s*:\s*"[^"]+"' "`"version`": `"$nextVersion`""
Update-TextFile $desktopPkgPath '"version"\s*:\s*"[^"]+"' "`"version`": `"$nextVersion`""
Update-TextFile $rootPkgPath '"version"\s*:\s*"[^"]+"' "`"version`": `"$nextVersion`""
Update-TextFile $tauriCargoPath '^version\s*=\s*"[^"]+"' "version = `"$nextVersion`""
Update-TextFile $rootCargoPath '^version\s*=\s*"[^"]+"' "version = `"$nextVersion`""

# 4. Build & sign NSIS installer
$keyPath = Join-Path $env:USERPROFILE ".tauri\eqplus.key"
if (!(Test-Path $keyPath)) {
    throw "Не найден приватный ключ подписи: $keyPath"
}

$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:APPDATA\npm;C:\Program Files\nodejs;$env:PATH"
$env:TAURI_SIGNING_PRIVATE_KEY = ([System.IO.File]::ReadAllText($keyPath, $utf8NoBom)).Trim()
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""

Stop-Process -Name "eqplus by rbs", "eqplus-desktop" -Force -ErrorAction SilentlyContinue
pnpm --filter @eqplus/desktop tauri build --bundles nsis
if ($LASTEXITCODE -ne 0) {
    throw "Сборка установщика завершилась с ошибкой ($LASTEXITCODE)."
}

$setupExe = Join-Path $root "target\release\bundle\nsis\EQPlus by RBS_${nextVersion}_x64-setup.exe"
$setupSig = "$setupExe.sig"
if (!(Test-Path $setupExe) -or !(Test-Path $setupSig)) {
    throw "Не найден собранный установщик или подпись: $setupExe"
}

# 5. Commit version bump, tag, and push
$tag = "v$nextVersion"
git add $tauriConfPath $tauriCargoPath $rootCargoPath $desktopPkgPath $rootPkgPath
git commit -m "Релиз $tag"
git tag -f $tag
git push origin main
git push origin $tag --force

# 6. Prepare latest.json (UTF-8 without BOM) & publish GitHub Release
$sigContent = ([System.IO.File]::ReadAllText($setupSig, $utf8NoBom)).Trim()
$pubDate = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$releaseNotes = if ([string]::IsNullOrWhiteSpace($Notes)) {
    "Обновление **EQPlus by RBS $tag** для Windows 10/11 (x64)."
} else {
    $Notes
}

$assetName = "EQPlus.by.RBS_${nextVersion}_x64-setup.exe"
$customInstallerName = "EQPlus-by-RBS-${nextVersion}.exe"
$customInstallerExe = Join-Path $root "target\release\bundle\nsis\$customInstallerName"
& (Join-Path $PSScriptRoot "build-installer.ps1") -Version $nextVersion -NsisExe $setupExe -OutExe $customInstallerExe
if ($LASTEXITCODE -ne 0 -or !(Test-Path $customInstallerExe)) {
    throw "Не удалось собрать кастомный установщик: $customInstallerExe"
}

$latestObj = @{
    version  = $nextVersion
    notes    = $releaseNotes
    pub_date = $pubDate
    platforms = @{
        "windows-x86_64" = @{
            signature = $sigContent
            url       = "https://github.com/reportbabysmoke-dot/EQPLUS-releases/releases/download/$tag/$assetName"
        }
    }
}

$latestJsonPath = Join-Path $env:TEMP "latest.json"
[System.IO.File]::WriteAllText($latestJsonPath, ($latestObj | ConvertTo-Json -Depth 5), $utf8NoBom)

$uploadExe = Join-Path $env:TEMP $assetName
$uploadSig = "$uploadExe.sig"
$uploadCustomExe = Join-Path $env:TEMP $customInstallerName
Copy-Item -Force $setupExe $uploadExe
Copy-Item -Force $setupSig $uploadSig
Copy-Item -Force $customInstallerExe $uploadCustomExe

try {
    $published = $false
    for ($attempt = 1; $attempt -le 4; $attempt++) {
        gh release create $tag $uploadCustomExe $uploadExe $uploadSig $latestJsonPath `
            --repo reportbabysmoke-dot/EQPLUS-releases `
            --title "EQPlus by RBS $tag" `
            --notes $releaseNotes
        if ($LASTEXITCODE -eq 0) {
            $published = $true
            break
        }
        Write-Host "Повторная попытка публикации релиза ($attempt/4)..." -ForegroundColor Yellow
        Start-Sleep -Seconds 2
    }
    if (-not $published) {
        throw "Не удалось опубликовать релиз $tag на GitHub после 4 попыток."
    }
} finally {
    Remove-Item $uploadCustomExe, $uploadExe, $uploadSig, $latestJsonPath -Force -ErrorAction SilentlyContinue
}

Write-Host "`nГотово! Релиз $tag опубликован: https://github.com/reportbabysmoke-dot/EQPLUS-releases/releases/tag/$tag" -ForegroundColor Green
