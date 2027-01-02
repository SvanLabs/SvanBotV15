# macOS & Windows Guide

SvanBot V15 is built and CI-tested on Linux, macOS (Apple Silicon), and Windows (x86-64) via
[`.github/workflows/platforms.yml`](../.github/workflows/platforms.yml).

## Support Matrix

| Feature | Linux (x86-64) | macOS 15+ (Apple Silicon) | Windows 10/11 (x86-64) |
| --- | :---: | :---: | :---: |
| Build & offline check (`svan --check`) | Yes | Yes | Yes (experimental Blood) |
| Dashboard (`svan-web`) | Yes | Yes | Yes |
| Auto-tuning installer (`websetup`) | Yes (`websetup.sh`) | Yes (`websetup.sh`) | Yes (`websetup.ps1`) |
| Safe data-preserving uninstall | Yes (`svan-uninstall`) | Yes (`svan-uninstall`) | Yes (`svan-uninstall.ps1`) |
| Background service template | systemd (`deploy/*.service`) | launchd (`deploy/macos/*.plist`) | Task Scheduler (manual) |
| Automated updater (`svan-update`) | Yes | No (Linux only) | No (Linux only) |
| Updater unit tests (`svan.update.*`) | Yes | Skipped in CI | Skipped (`setup.ps1`) |

---

## macOS (15+, Apple Silicon)

### Prerequisites & install

Install Apple Command Line Tools if prompted, then run `websetup.sh` (or `tools/setup.sh` to build in-place):

```sh
xcode-select --install          # if clang is not already installed
git clone https://github.com/SvanLabs/SvanBotV15 && cd SvanBotV15
tools/websetup.sh               # gentle desktop profile (default)
# Or inspect what it would pick without writing files:
tools/websetup.sh --dry-run
# Or install launchd background LaunchAgents at the same time:
tools/websetup.sh --service
```

`websetup.sh` detects CPU cores (`sysctl -n hw.ncpu`) and RAM (`sysctl -n hw.memsize`), skips the 450 MB/bot
board lookup table when RAM is below 8 GiB in Gentle mode, and writes `svanbot-paths.txt` inside your preserved
data folder.

### Running in the background (`launchd`)

Copy the LaunchAgent templates from [`deploy/macos/`](../deploy/macos/), replace `YOU` with your macOS username,
and load them:

```sh
mkdir -p ~/Library/Logs/SvanBot ~/Library/LaunchAgents
sed "s|/Users/YOU|$HOME|g" deploy/macos/ai.svanlabs.svanbot.plist > ~/Library/LaunchAgents/ai.svanlabs.svanbot.plist
sed "s|/Users/YOU|$HOME|g" deploy/macos/ai.svanlabs.svanweb.plist > ~/Library/LaunchAgents/ai.svanlabs.svanweb.plist
launchctl load -w ~/Library/LaunchAgents/ai.svanlabs.svanbot.plist
launchctl load -w ~/Library/LaunchAgents/ai.svanlabs.svanweb.plist
```

To stop and unload:

```sh
launchctl unload -w ~/Library/LaunchAgents/ai.svanlabs.svanbot.plist
launchctl unload -w ~/Library/LaunchAgents/ai.svanlabs.svanweb.plist
```

Logs go to `~/Library/Logs/SvanBot/`. To remove the app while keeping all personal data, run `svan-uninstall`.

---

## Windows 10 / 11 (64-bit)

> [!NOTE]
> Blood marks its Windows target as experimental. Automated updates (`svan-update`) are Linux-only; update on
> Windows by pulling/cloning the latest release and re-running `tools\setup.ps1` or `tools\websetup.ps1`.

### Prerequisites

Install Git, LLVM (`clang` / `lld-link`), and Visual Studio C++ Build Tools, then open a **new** PowerShell window:

```powershell
winget install Git.Git LLVM.LLVM
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

### Auto-tuning install (`websetup.ps1`)

```powershell
git clone https://github.com/SvanLabs/SvanBotV15; cd SvanBotV15
powershell -ExecutionPolicy Bypass -File tools\websetup.ps1 -DryRun
powershell -ExecutionPolicy Bypass -File tools\websetup.ps1
# For a dedicated bot PC:
powershell -ExecutionPolicy Bypass -File tools\websetup.ps1 -Profile dedicated
```

Useful flags:

| Flag | Default | Purpose |
| --- | --- | --- |
| `-Profile` | `gentle` | `gentle` (`BelowNormal` priority, ~50% cores) or `dedicated` (`Normal`, up to 16 workers) |
| `-Prefix` | `%LOCALAPPDATA%\SvanBot` | Removable app directory |
| `-BinDir` | `%LOCALAPPDATA%\SvanBot\bin` | Launcher wrappers |
| `-ConfigDir` | `%APPDATA%\SvanBot` | `svan.env` settings file |
| `-DataDir` | `%USERPROFILE%\SvanBotData` | Personal data folder (**preserved on uninstall**) |
| `-NoBuild` | off | Skip rebuilding binaries |
| `-InstallTask` | off | Register Windows Task Scheduler logon tasks (`SvanBot`, `SvanWeb`) |
| `-DryRun` | off | Print detected specs and planned paths without changing files |

### Quick check, run & uninstall

```powershell
target\svan.exe --check
target\svan.exe --doctor
$env:SVAN_PAGE = "src\web\page"
target\svan-web.exe --check
# Uninstall app/config while preserving %USERPROFILE%\SvanBotData:
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\SvanBot\bin\svan-uninstall.ps1"
```

To auto-start on login, create a Windows Task Scheduler task running the launcher in
`%LOCALAPPDATA%\SvanBot\bin\` with `Start in` set to `%USERPROFILE%\SvanBotData`.
