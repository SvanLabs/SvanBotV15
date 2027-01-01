# Gets a fresh clone ready on 64-bit Windows 10 or 11: Blood, packages, tests, build.
#   powershell -ExecutionPolicy Bypass -File tools\setup.ps1
# Needs LLVM (clang, lld-link) and Visual Studio's C++ Build Tools with a Windows SDK first:
#   winget install LLVM.LLVM
#   winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
# Safe to run again.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
function Run { & $args[0] $args[1..($args.Length - 1)]; if ($LASTEXITCODE) { throw "$args failed" } }

$version = (Select-String -Path package.blood -Pattern 'toolchain: "(.*?)"').Matches[0].Groups[1].Value
if (-not $version) { throw "package.blood has no toolchain pin" }
$env:PATH = "$env:LOCALAPPDATA\Programs\Blood\bin;$env:ProgramFiles\LLVM\bin;$env:PATH"
if (-not (Get-Command clang -ErrorAction SilentlyContinue)) { throw "clang is missing. See the first lines of tools\setup.ps1." }
if (-not (Get-Command blood -ErrorAction SilentlyContinue) -or -not ((blood --version) -match [regex]::Escape($version))) {
    Write-Host "== Blood $version"
    $install = Join-Path $env:TEMP ("blood-install-" + [guid]::NewGuid().ToString("N") + ".ps1")
    try {
        Invoke-WebRequest https://raw.githubusercontent.com/anomalyco/blood/HEAD/tools/install/install.ps1 -OutFile $install
        & $install -Version $version
    } finally {
        Remove-Item -Force -ErrorAction SilentlyContinue $install
    }
}
Write-Host "== packages"
Run blood pkg fetch
Write-Host "== tests"
Run blood check
# The updater works with systemd and links between folders: Linux only.
Run blood test --release --guard -k svan.api. -k svan.poker. -k svan.engine. -k svan.client. -k svan.web. -k svan.sim. -k svan.solve. -k svan.stats.
Write-Host "== build"
New-Item -ItemType Directory -Force target | Out-Null
Run blood build --release svan.main -o target/svan.exe
Run blood build --release svan.web.main -o target/svan-web.exe
Write-Host "`nReady. target\svan.exe --check plays one spot without the network."
