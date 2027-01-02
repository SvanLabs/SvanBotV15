# Auto-tuning web installer for SvanBot V15 (Windows 10/11, PowerShell).
# Installs binaries, polite launcher wrappers (BelowNormal priority in Gentle mode), and config
# into a removable app dir while storing personal data in a separate folder kept on uninstall.
param(
    [ValidateSet("gentle", "dedicated")][string]$Profile = "gentle",
    [string]$Prefix = (Join-Path $env:LOCALAPPDATA "SvanBot"),
    [string]$BinDir = (Join-Path $env:LOCALAPPDATA "SvanBot\bin"),
    [string]$ConfigDir = (Join-Path $env:APPDATA "SvanBot"),
    [string]$DataDir = (Join-Path $env:USERPROFILE "SvanBotData"),
    [switch]$NoBuild,
    [switch]$InstallTask,
    [switch]$DryRun
)
$ErrorActionPreference = "Stop"

$cores = [int][Environment]::ProcessorCount
if ($cores -lt 1) { $cores = 2 }
try {
    $ramBytes = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
    $ramMib = [int][Math]::Floor($ramBytes / 1MB)
} catch {
    $ramMib = 0
}
function Clamp([int]$v, [int]$lo, [int]$hi) { [Math]::Max($lo, [Math]::Min($hi, $v)) }

if ($Profile -eq "dedicated") {
    $workers = Clamp ([Math]::Max(1, $cores - 1)) 1 16
    $atlas = if ($ramMib -eq 0 -or $ramMib -ge 4096) { 1 } else { 0 }
    $priority = "Normal"
    $cpuQuota = 90
    $memMaxMib = if ($ramMib -eq 0) { 8192 } else { Clamp ([int]($ramMib * 3 / 4)) 1024 22528 }
} else {
    $workers = Clamp ([int][Math]::Floor($cores / 2)) 1 6
    $atlas = if ($ramMib -ge 8192) { 1 } else { 0 }
    $priority = "BelowNormal"
    $cpuQuota = 50
    $memMaxMib = if ($atlas -eq 1) { Clamp ([int]($ramMib / 4)) 1024 4096 } else { 512 }
}

Write-Host "SvanBot V15 websetup (Windows)"
Write-Host "  System:    $cores cores, $ramMib MiB RAM"
Write-Host "  Profile:   $Profile (workers=$workers, atlas=$atlas, priority=$priority, cpu_quota=$cpuQuota%, mem_max=${memMaxMib}M)"
Write-Host "  App dir:   $Prefix"
Write-Host "  Bin dir:   $BinDir"
Write-Host "  Config:    $ConfigDir\svan.env"
Write-Host "  Data dir:  $DataDir (PRESERVED on uninstall)"

if ($DryRun) { Write-Host "Dry run complete: no files changed."; exit 0 }

$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $root "package.blood"))) {
    throw "Run tools\websetup.ps1 from inside a cloned SvanBotV15 folder."
}
$Prefix = [System.IO.Path]::GetFullPath($Prefix)
$BinDir = [System.IO.Path]::GetFullPath($BinDir)
$ConfigDir = [System.IO.Path]::GetFullPath($ConfigDir)
$DataDir = [System.IO.Path]::GetFullPath($DataDir)
$prefixRoot = [System.IO.Path]::GetPathRoot($Prefix)
if ($Prefix.TrimEnd('\') -eq $prefixRoot.TrimEnd('\') -or $Prefix.TrimEnd('\').Equals($env:USERPROFILE.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to use $Prefix as -Prefix."
}
if (($DataDir.TrimEnd('\') + '\').StartsWith($Prefix.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to place personal data inside app prefix ($Prefix). Choose a separate -DataDir."
}
if (($Prefix.TrimEnd('\') + '\').StartsWith($DataDir.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to place app prefix inside personal data ($DataDir). Choose a separate -Prefix."
}

if (-not $NoBuild) {
    & (Join-Path $PSScriptRoot "setup.ps1")
}
foreach ($exe in "svan.exe", "svan-web.exe") {
    if (-not (Test-Path (Join-Path $root "target\$exe"))) {
        throw "No built target\$exe in $root. Run without -NoBuild or build first."
    }
}

New-Item -ItemType Directory -Force -Path "$Prefix\app", $BinDir, $ConfigDir, $DataDir, "$DataDir\secrets" | Out-Null
$pathsFile = Join-Path $DataDir "svanbot-paths.txt"
$manifest = Join-Path $Prefix "install-manifest.txt"
$entries = @()

foreach ($exe in "svan.exe", "svan-web.exe") {
    $src = Join-Path $root "target\$exe"
    if (Test-Path $src) {
        $dst = Join-Path $Prefix "app\$exe"
        Copy-Item -Force $src $dst
        $entries += "file:$dst"
    }
}
$pageDst = Join-Path $Prefix "app\page"
if (Test-Path $pageDst) { Remove-Item -Recurse -Force $pageDst }
Copy-Item -Recurse -Force (Join-Path $root "src\web\page") $pageDst
$entries += "dir:$pageDst"

$uninstDst = Join-Path $BinDir "svan-uninstall.ps1"
Copy-Item -Force (Join-Path $PSScriptRoot "uninstall.ps1") $uninstDst
$entries += "file:$uninstDst"

$envFile = Join-Path $ConfigDir "svan.env"
@"
# Auto-tuned by tools/websetup.ps1 (profile: $Profile)
SVAN_PROFILE=$Profile
SVAN_WORKERS=$workers
SVAN_ATLAS=$atlas
SVAN_PRIORITY=$priority
SVAN_CPU_QUOTA=$cpuQuota
SVAN_MEM_MAX_MIB=$memMaxMib
SVAN_BUY_IN=5000
SVAN_DATA=$DataDir
SVAN_KEYS=$DataDir\secrets\keys
SVAN_PAGE=$pageDst
"@ | Set-Content -Encoding UTF8 $envFile
$entries += "file:$envFile"

$psEnv = $envFile.Replace("'", "''")
$psData = $DataDir.Replace("'", "''")
$psApp = (Join-Path $Prefix "app").Replace("'", "''")
foreach ($name in "svan", "svan-web") {
    $wrap = Join-Path $BinDir "$name.ps1"
    $psExe = (Join-Path $Prefix "app\$name.exe").Replace("'", "''")
    @"
param([Parameter(ValueFromRemainingArguments=`$true)][string[]]`$Rest)
`$ErrorActionPreference = "Stop"
`$allowEnv = @('SVAN_PROFILE','SVAN_WORKERS','SVAN_ATLAS','SVAN_NICE','SVAN_PRIORITY','SVAN_CPU_QUOTA','SVAN_MEM_MAX_MIB','SVAN_BUY_IN','SVAN_DATA','SVAN_KEYS','SVAN_PAGE')
`$allowSetup = @('SVAN_PROFILE','SVAN_WORKERS','SVAN_ATLAS','SVAN_NICE','SVAN_PRIORITY','SVAN_CPU_QUOTA','SVAN_MEM_MAX_MIB','SVAN_BUY_IN')
foreach (`$spec in @(@{ Path = '$psEnv'; Allow = `$allowEnv }, @{ Path = (Join-Path '$psData' 'setup.env'); Allow = `$allowSetup })) {
    if (Test-Path `$spec.Path) {
        Get-Content `$spec.Path | Where-Object { `$_ -match '^[A-Z0-9_]+=' } | ForEach-Object {
            `$k, `$v = `$_ -split '=', 2
            if (`$spec.Allow -contains `$k) {
                [Environment]::SetEnvironmentVariable(`$k, `$v, 'Process')
            }
        }
    }
}
Set-Location '$psApp'
if (`$env:SVAN_PRIORITY -eq "BelowNormal") {
    `$spArgs = @{ FilePath = '$psExe'; NoNewWindow = `$true; PassThru = `$true }
    if (`$Rest -and `$Rest.Count -gt 0) {
        `$spArgs['ArgumentList'] = (`$Rest | ForEach-Object { if (`$_ -match '[\s"]') { '"' + (`$_ -replace '"', '\"') + '"' } else { `$_ } })
    }
    `$p = Start-Process @spArgs
    try { `$p.PriorityClass = 'BelowNormal' } catch {}
    `$p.WaitForExit()
    exit `$p.ExitCode
}
& '$psExe' @Rest
exit `$LASTEXITCODE
"@ | Set-Content -Encoding UTF8 $wrap
    $entries += "file:$wrap"
}

$entries += "dir:$Prefix"
$entries | Set-Content -Encoding UTF8 $manifest

if ($InstallTask) {
    foreach ($t in @(
        @{ Name = "SvanBot"; Script = (Join-Path $BinDir "svan.ps1") },
        @{ Name = "SvanWeb"; Script = (Join-Path $BinDir "svan-web.ps1") }
    )) {
        $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$($t.Script)`"" -WorkingDirectory $DataDir
        $trigger = New-ScheduledTaskTrigger -AtLogOn
        Register-ScheduledTask -TaskName $t.Name -Action $action -Trigger $trigger -Description "SvanBot V15 ($($t.Name))" -Force | Out-Null
        Write-Host "  Registered Scheduled Task: $($t.Name) (at logon)"
    }
}

@"
# SvanBot V15 file locations (profile: $Profile)
# Keep this file for reference - uninstalling never deletes your personal data folder.

[Personal data - PRESERVED on uninstall]
  $DataDir
  $DataDir\secrets\keys            (OpenPoker bot keys)
  $DataDir\web-key                 (website owner sign-in key)
  $DataDir\setup.env               (tuning overrides saved from #setup)
  $DataDir\hands-<bot>.jsonl       (recorded hand histories)
  $DataDir\decisions-<bot>.jsonl   (recorded decision logs)
  $DataDir\players-<bot>.book      (opponent memory books)
  $pathsFile                       (this file)

[Installed program & config - REMOVED by svan-uninstall.ps1]
  $Prefix\app\svan.exe
  $Prefix\app\svan-web.exe
  $Prefix\app\page\
  $Prefix\install-manifest.txt
  $BinDir\svan.ps1
  $BinDir\svan-web.ps1
  $BinDir\svan-uninstall.ps1
  $envFile

[Quick commands]
  Start web UI:   $BinDir\svan-web.ps1   (http://localhost:8015/#setup)
  Start bots:     $BinDir\svan.ps1
  Uninstall:      powershell -ExecutionPolicy Bypass -File "$uninstDst"
"@ | Set-Content -Encoding UTF8 $pathsFile

Write-Host ""
Write-Host "Installed SvanBot V15 ($Profile profile)."
Write-Host "  Run web UI:   $BinDir\svan-web.ps1  (then open http://localhost:8015/#setup)"
Write-Host "  Run bots:     $BinDir\svan.ps1"
Write-Host "  Path list:    $pathsFile"
Write-Host "  Uninstall:    powershell -ExecutionPolicy Bypass -File `"$uninstDst`"  (keeps $DataDir intact)"
