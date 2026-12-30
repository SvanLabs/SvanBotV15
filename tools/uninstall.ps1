# Data-preserving uninstaller for SvanBot V15 (Windows PowerShell).
# Stops running processes gently and removes installed binaries, wrappers, and config.
# NEVER deletes personal data (SVAN_DATA, hands-*.jsonl, players-*.book, secrets\keys, web-key, backups).
param(
    [string]$Prefix = (Join-Path $env:LOCALAPPDATA "SvanBot"),
    [string]$BinDir = (Join-Path $env:LOCALAPPDATA "SvanBot\bin"),
    [string]$ConfigDir = (Join-Path $env:APPDATA "SvanBot"),
    [switch]$DryRun,
    [switch]$Yes
)
$ErrorActionPreference = "Stop"

$Prefix = [System.IO.Path]::GetFullPath($Prefix)
$BinDir = [System.IO.Path]::GetFullPath($BinDir)
$ConfigDir = [System.IO.Path]::GetFullPath($ConfigDir)
$prefixRoot = [System.IO.Path]::GetPathRoot($Prefix)
if ($Prefix.TrimEnd('\') -eq $prefixRoot.TrimEnd('\') -or $Prefix.TrimEnd('\').Equals($env:USERPROFILE.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to remove $Prefix."
}

$envFile = Join-Path $ConfigDir "svan.env"
$dataDir = ""
if (Test-Path $envFile) {
    $line = Get-Content $envFile | Where-Object { $_ -like "SVAN_DATA=*" } | Select-Object -First 1
    if ($line) {
        $dataDir = $line.Substring("SVAN_DATA=".Length).Trim().Trim("'").Trim('"')
        if ($dataDir) { $dataDir = [System.IO.Path]::GetFullPath($dataDir) }
    }
}

function Is-PersonalData([string]$p) {
    if (-not $p) { return $false }
    $full = [System.IO.Path]::GetFullPath($p)
    if ($dataDir) {
        $fullSlash = $full.TrimEnd('\') + '\'
        $dataSlash = $dataDir.TrimEnd('\') + '\'
        if ($fullSlash.StartsWith($dataSlash, [StringComparison]::OrdinalIgnoreCase) -or $dataSlash.StartsWith($fullSlash, [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    if (Test-Path $full -PathType Container) {
        foreach ($pat in "hands-*.jsonl", "decisions-*.jsonl", "players-*.book", "web-key") {
            if (Get-ChildItem -Path $full -Filter $pat -ErrorAction SilentlyContinue) { return $true }
        }
        if (Test-Path (Join-Path $full "secrets\keys")) { return $true }
    }
    return $false
}

function Is-InOwnedRoot([string]$p) {
    if (-not $p) { return $false }
    $full = [System.IO.Path]::GetFullPath($p).TrimEnd('\') + '\'
    foreach ($root in @($Prefix, $BinDir, $ConfigDir)) {
        if ($full.StartsWith($root.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    return $false
}

if (Is-PersonalData $Prefix) { throw "Refusing to remove $Prefix because it contains personal data." }

Write-Host "SvanBot V15 uninstaller (Windows)"
Write-Host "  Will remove app dir:    $Prefix"
Write-Host "  Will remove config:     $envFile"
Write-Host "  Will remove launchers:  $BinDir\{svan.ps1,svan-web.ps1,svan-uninstall.ps1}"
if ($dataDir) { Write-Host "  PRESERVED personal data: $dataDir" }
else { Write-Host "  PRESERVED personal data: hands-*.jsonl, players-*.book, secrets\keys, web-key, backups" }

if ($DryRun) { Write-Host "Dry run complete: nothing removed."; exit 0 }
if (-not $Yes) {
    $ans = Read-Host "Proceed? Personal data will be kept. [y/N]"
    if ($ans -notin @("y", "Y", "yes", "YES")) { Write-Host "Cancelled."; exit 0 }
}

Get-Process -Name "svan", "svan-web" -ErrorAction SilentlyContinue | ForEach-Object {
    try { if ($_.Path -and $_.Path.StartsWith($Prefix.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { $_ | Stop-Process } } catch {}
}

$manifest = Join-Path $Prefix "install-manifest.txt"
if (Test-Path $manifest) {
    foreach ($entry in (Get-Content $manifest)) {
        if ($entry.StartsWith("file:")) {
            $t = $entry.Substring(5)
            if ((Is-InOwnedRoot $t) -and -not (Is-PersonalData $t) -and (Test-Path $t)) { Remove-Item -Force -ErrorAction SilentlyContinue $t }
        } elseif ($entry.StartsWith("dir:")) {
            $t = $entry.Substring(4)
            if ($t.TrimEnd('\').Equals($Prefix.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) { continue }
            if ((Is-InOwnedRoot $t) -and -not (Is-PersonalData $t) -and (Test-Path $t)) { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $t }
        }
    }
}

foreach ($f in @($envFile, (Join-Path $BinDir "svan.ps1"), (Join-Path $BinDir "svan-web.ps1"), (Join-Path $BinDir "svan-uninstall.ps1"))) {
    if (Test-Path $f) { Remove-Item -Force -ErrorAction SilentlyContinue $f }
}
if ((Test-Path $ConfigDir) -and -not (Get-ChildItem $ConfigDir -ErrorAction SilentlyContinue)) { Remove-Item -Force $ConfigDir }
if ((Test-Path $Prefix) -and -not (Is-PersonalData $Prefix)) { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Prefix }

Write-Host "Uninstall complete."
if ($dataDir) {
    $pathsFile = Join-Path $dataDir "svanbot-paths.txt"
    if (Test-Path $pathsFile) {
        $stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd HH:mm 'UTC'")
        "`r`n[Uninstalled $stamp]`r`n  Removed installed program, launchers, and config above.`r`n  Personal data in $dataDir remains intact." | Add-Content -Encoding UTF8 $pathsFile
        Write-Host "Full path list kept at: $pathsFile"
    }
    Write-Host "Your personal data is safe and untouched at: $dataDir"
}
else { Write-Host "Your personal data (hands, opponent books, keys, web-key, backups) was NOT removed." }
