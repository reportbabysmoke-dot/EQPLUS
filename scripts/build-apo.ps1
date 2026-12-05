$ErrorActionPreference = "Stop"

$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User") + ";" + "$env:USERPROFILE\.cargo\bin"

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "[1/3] Building Rust DSP staticlib (eqplus-apo)..."
cargo build --release -p eqplus-apo
if ($LASTEXITCODE -ne 0) { throw "cargo build eqplus-apo failed" }

$rustLib = Join-Path $root "target\release\eqplus_apo_dsp.lib"
if (!(Test-Path $rustLib)) { throw "Missing Rust staticlib: $rustLib" }

Write-Host "[2/3] Locating MSVC toolchain and Windows SDK..."
$msvcRoot = Get-ChildItem "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC" | Sort-Object Name -Descending | Select-Object -First 1
if (!$msvcRoot) { throw "MSVC Build Tools not found" }

$sdkIncRoot = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\Include" | Sort-Object Name -Descending | Select-Object -First 1
$sdkLibRoot = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\Lib" | Sort-Object Name -Descending | Select-Object -First 1

$cl   = Join-Path $msvcRoot.FullName "bin\Hostx64\x64\cl.exe"
$link = Join-Path $msvcRoot.FullName "bin\Hostx64\x64\link.exe"

$incDirs = @(
    (Join-Path $msvcRoot.FullName "include"),
    (Join-Path $sdkIncRoot.FullName "ucrt"),
    (Join-Path $sdkIncRoot.FullName "shared"),
    (Join-Path $sdkIncRoot.FullName "um")
)
$libDirs = @(
    (Join-Path $msvcRoot.FullName "lib\x64"),
    (Join-Path $sdkLibRoot.FullName "ucrt\x64"),
    (Join-Path $sdkLibRoot.FullName "um\x64")
)

$env:INCLUDE = $incDirs -join ";"
$env:LIB     = $libDirs -join ";"

$cppSrc = Join-Path $root "crates\eqplus-apo\cpp\eqplus_apo.cpp"
$defFile = Join-Path $root "crates\eqplus-apo\cpp\eqplus_apo.def"
$objOut = Join-Path $root "target\release\eqplus_apo.obj"
$dllOut = Join-Path $root "target\release\eqplus_apo.dll"

Write-Host "[3/3] Compiling and linking eqplus_apo.dll..."
& $cl /nologo /c /O2 /MT /EHsc /std:c++17 /DUNICODE /D_UNICODE /Fo"$objOut" "$cppSrc"
if ($LASTEXITCODE -ne 0) { throw "cl.exe failed" }

& $link /nologo /DLL /OUT:"$dllOut" /DEF:"$defFile" "$objOut" "$rustLib" `
    synchronization.lib ole32.lib uuid.lib advapi32.lib user32.lib `
    ws2_32.lib userenv.lib ntdll.lib bcrypt.lib kernel32.lib
if ($LASTEXITCODE -ne 0) { throw "link.exe failed" }

# Copy into Tauri resources directory so installer and release binary bundle it automatically
$resDir = Join-Path $root "apps\desktop\src-tauri\resources"
New-Item -ItemType Directory -Force -Path $resDir | Out-Null
Copy-Item -Force "$dllOut" (Join-Path $resDir "eqplus_apo.dll")

$item = Get-Item $dllOut
Write-Host ("SUCCESS: Built {0} ({1:N2} KB)" -f $item.FullName, ($item.Length / 1KB))
