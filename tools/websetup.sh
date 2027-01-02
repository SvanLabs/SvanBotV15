#!/usr/bin/env sh
# Auto-tuning web installer for SvanBot V15 (Linux & macOS).
# Safe to run from a clone or via:
#   curl -fsSL https://raw.githubusercontent.com/SvanLabs/SvanBotV15/main/tools/websetup.sh | sh
# Installs binaries, polite launcher wrappers, and optional user services with a Gentle desktop
# default (~50% cores, nice 10, idle I/O on Linux, RAM-safe board table).
# Personal data lives in a separate SVAN_DATA folder so uninstalling NEVER deletes it.
set -eu

REPO_URL="https://github.com/SvanLabs/SvanBotV15.git"
PROFILE="gentle"
PREFIX="${XDG_DATA_HOME:-$HOME/.local/share}/svanbot"
BIN_DIR="$HOME/.local/bin"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/svanbot"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/svanbot-data"
SERVICE_MODE="auto"
BUILD="1"
DRY_RUN="0"

usage() {
    cat <<'EOF'
Usage: websetup.sh [options]
  --profile gentle|dedicated   Auto-tuning profile (default: gentle)
  --prefix DIR                 Install directory for app files (default: ~/.local/share/svanbot)
  --bin-dir DIR                Directory for launcher wrappers (default: ~/.local/bin)
  --config-dir DIR             Directory for svan.env (default: ~/.config/svanbot)
  --data-dir DIR               Personal data dir, kept on uninstall (default: ~/.local/share/svanbot-data)
  --service                    Install user service (systemd on Linux, launchd on macOS)
  --no-service                 Skip user service setup
  --no-build                   Reuse existing target/ binaries instead of building
  --dry-run                    Print detected specs and planned actions without modifying files
  -h, --help                   Show this help
EOF
}

require_arg() {
    if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        echo "Option $1 requires a value." >&2
        exit 2
    fi
}

sh_quote() {
    printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

check_safe_path() {
    label="$1"
    val="$2"
    if [ -z "$val" ]; then
        echo "$label must not be empty." >&2
        exit 2
    fi
    nl=$(printf '\n_')
    nl="${nl%_}"
    cr=$(printf '\r')
    case "$val" in
        *"$nl"*|*"$cr"*)
            echo "$label must not contain newlines." >&2
            exit 2
            ;;
    esac
}

refuse_broad_dir() {
    label="$1"
    val="$2"
    if [ "$val" = "/" ] || [ "$val" = "$HOME" ] || [ "$val" = "." ] || [ "$val" = ".." ]; then
        echo "Refusing to use $val as $label." >&2
        exit 2
    fi
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --profile) require_arg "$@"; PROFILE="$2"; shift 2 ;;
        --prefix) require_arg "$@"; PREFIX="$2"; shift 2 ;;
        --bin-dir) require_arg "$@"; BIN_DIR="$2"; shift 2 ;;
        --config-dir) require_arg "$@"; CONFIG_DIR="$2"; shift 2 ;;
        --data-dir) require_arg "$@"; DATA_DIR="$2"; shift 2 ;;
        --service) SERVICE_MODE="yes"; shift ;;
        --no-service) SERVICE_MODE="no"; shift ;;
        --no-build) BUILD="0"; shift ;;
        --dry-run) DRY_RUN="1"; shift ;;
        -h|--help) usage; exit 0 ;;
        *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
    esac
done

check_safe_path "--prefix" "$PREFIX"
check_safe_path "--bin-dir" "$BIN_DIR"
check_safe_path "--config-dir" "$CONFIG_DIR"
check_safe_path "--data-dir" "$DATA_DIR"
refuse_broad_dir "--prefix" "$PREFIX"
refuse_broad_dir "--bin-dir" "$BIN_DIR"
refuse_broad_dir "--config-dir" "$CONFIG_DIR"
refuse_broad_dir "--data-dir" "$DATA_DIR"

case "$PROFILE" in
    gentle|dedicated) ;;
    *) echo "--profile must be gentle or dedicated" >&2; exit 2 ;;
esac

# Detect host OS, logical CPU cores, and total RAM in MiB.
OS=$(uname -s)
detect_cores() {
    if command -v nproc >/dev/null 2>&1; then
        nproc
    elif [ "$OS" = "Darwin" ]; then
        sysctl -n hw.ncpu 2>/dev/null || echo 2
    elif [ -r /proc/cpuinfo ]; then
        grep -c '^processor' /proc/cpuinfo || echo 2
    else
        echo 2
    fi
}
detect_ram_mib() {
    if [ -r /proc/meminfo ]; then
        awk '/^MemTotal:/ { printf "%d", $2 / 1024; exit }' /proc/meminfo
    elif [ "$OS" = "Darwin" ]; then
        bytes=$(sysctl -n hw.memsize 2>/dev/null || echo 0)
        echo $((bytes / 1048576))
    else
        echo 0
    fi
}
clamp() {
    val="$1"; lo="$2"; hi="$3"
    [ "$val" -lt "$lo" ] && val="$lo"
    [ "$val" -gt "$hi" ] && val="$hi"
    echo "$val"
}

CORES=$(detect_cores)
RAM_MIB=$(detect_ram_mib)
[ -n "$CORES" ] && [ "$CORES" -gt 0 ] 2>/dev/null || CORES=2
[ -n "$RAM_MIB" ] 2>/dev/null || RAM_MIB=0

if [ "$PROFILE" = "dedicated" ]; then
    WORKERS=$(clamp $((CORES > 1 ? CORES - 1 : 1)) 1 16)
    if [ "$RAM_MIB" -eq 0 ] || [ "$RAM_MIB" -ge 4096 ]; then ATLAS=1; else ATLAS=0; fi
    NICE=0
    IONICE=0
    # Same tiers as src/web/setup.blood (dedicated_quota): 70% on 1-2 cores, 90% on 3-8, 95% on 9+.
    if [ "$CORES" -le 2 ]; then CPU_QUOTA=70; elif [ "$CORES" -le 8 ]; then CPU_QUOTA=90; else CPU_QUOTA=95; fi
    OOM_ADJ=0
    CPU_WEIGHT=100
    if [ "$RAM_MIB" -eq 0 ]; then MEM_MAX_MIB=8192; else MEM_MAX_MIB=$(clamp $((RAM_MIB * 3 / 4)) 1024 22528); fi
else
    WORKERS=$(clamp $((CORES / 2)) 1 6)
    if [ "$RAM_MIB" -ge 8192 ]; then ATLAS=1; else ATLAS=0; fi
    IONICE=1
    # Same tiers as src/web/setup.blood (gentle_knobs): the fewer cores, the more the desktop wins.
    if [ "$CORES" -le 2 ]; then NICE=19; CPU_QUOTA=40; elif [ "$CORES" -le 4 ]; then NICE=10; CPU_QUOTA=50; elif [ "$CORES" -le 8 ]; then NICE=10; CPU_QUOTA=60; else NICE=5; CPU_QUOTA=70; fi
    # Under memory pressure the kernel kills the bot before a desktop app (OOM score), and the soft
    # limit below makes it give memory back before the hard MemoryMax kill.
    OOM_ADJ=500
    CPU_WEIGHT=50
    if [ "$ATLAS" -eq 1 ]; then MEM_MAX_MIB=$(clamp $((RAM_MIB / 4)) 1024 4096); else MEM_MAX_MIB=512; fi
fi
MEM_HIGH_MIB=$((MEM_MAX_MIB * 85 / 100))
# Anti-freeze: a freeze is almost always swap thrash or every core busy at once. So the bot never
# swaps (it is killed instead, and systemd restarts it), it gets a thread budget, low disk weight,
# and on small machines it runs only when the desktop is idle (SCHED_IDLE).
TASKS_MAX=$((WORKERS * 8 + 64))
if [ "$PROFILE" = "dedicated" ]; then IO_WEIGHT=100; SCHED_LINE=""; else
    IO_WEIGHT=20
    SCHED_LINE=""
    [ "$CORES" -le 2 ] && SCHED_LINE="CPUSchedulingPolicy=idle"
fi

echo "SvanBot V15 websetup"
echo "  System:    $OS, $CORES cores, ${RAM_MIB} MiB RAM"
echo "  Profile:   $PROFILE (workers=$WORKERS, atlas=$ATLAS, nice=$NICE, cpu_quota=${CPU_QUOTA}%, mem_max=${MEM_MAX_MIB}M)"
echo "  App dir:   $PREFIX"
echo "  Bin dir:   $BIN_DIR"
echo "  Config:    $CONFIG_DIR/svan.env"
echo "  Data dir:  $DATA_DIR (PRESERVED on uninstall)"

if [ "$DRY_RUN" = "1" ]; then
    echo "Dry run complete: no files changed."
    exit 0
fi

# Guard that personal data and the removable app prefix never overlap before cloning or building.
case "$DATA_DIR/" in
    "$PREFIX/"*)
        echo "Refusing to place personal data inside app prefix ($PREFIX). Choose a separate --data-dir." >&2
        exit 2
        ;;
esac
case "$PREFIX/" in
    "$DATA_DIR/"*)
        echo "Refusing to place app prefix inside personal data ($DATA_DIR). Choose a separate --prefix." >&2
        exit 2
        ;;
esac

# Locate source tree (current clone if invoked from repo, otherwise clone into $PREFIX/src).
SRC_DIR=""
if [ -f "./package.blood" ] && [ -f "./tools/uninstall.sh" ]; then
    SRC_DIR=$(pwd)
elif [ -n "${0:-}" ] && [ -f "$(dirname "$0")/../package.blood" ]; then
    SRC_DIR=$(cd "$(dirname "$0")/.." && pwd)
else
    SRC_DIR="$PREFIX/src"
    mkdir -p "$PREFIX"
    if [ -d "$SRC_DIR/.git" ]; then
        git -C "$SRC_DIR" pull --ff-only
    else
        git clone --depth 1 "$REPO_URL" "$SRC_DIR"
    fi
fi

if [ "$BUILD" = "1" ]; then
    "$SRC_DIR/tools/setup.sh"
fi
for bin in svan svan-web; do
    [ -f "$SRC_DIR/target/$bin" ] || {
        echo "No built $SRC_DIR/target/$bin$([ "$BUILD" = "1" ] || echo " with --no-build")." >&2
        exit 1
    }
done

umask 077
mkdir -p "$PREFIX" "$BIN_DIR"
install -d -m 700 "$CONFIG_DIR" "$DATA_DIR" "$DATA_DIR/secrets"

# Resolve canonical physical paths before writing manifests or removing old page assets.
PREFIX=$(cd "$PREFIX" && pwd -P)
BIN_DIR=$(cd "$BIN_DIR" && pwd -P)
CONFIG_DIR=$(cd "$CONFIG_DIR" && pwd -P)
DATA_DIR=$(cd "$DATA_DIR" && pwd -P)
refuse_broad_dir "--prefix" "$PREFIX"
refuse_broad_dir "--bin-dir" "$BIN_DIR"
refuse_broad_dir "--config-dir" "$CONFIG_DIR"
refuse_broad_dir "--data-dir" "$DATA_DIR"
case "$DATA_DIR/" in
    "$PREFIX/"*)
        echo "Refusing to place personal data inside app prefix ($PREFIX). Choose a separate --data-dir." >&2
        exit 2
        ;;
esac
case "$PREFIX/" in
    "$DATA_DIR/"*)
        echo "Refusing to place app prefix inside personal data ($DATA_DIR). Choose a separate --prefix." >&2
        exit 2
        ;;
esac

mkdir -p "$PREFIX/app" "$PREFIX/bin"
PATHS_FILE="$DATA_DIR/svanbot-paths.txt"

MANIFEST="$PREFIX/install-manifest.txt"
: > "$MANIFEST"
record() { printf '%s\n' "$1" >> "$MANIFEST"; }

# Copy binaries (when present) and web assets.
for bin in svan svan-web; do
    if [ -f "$SRC_DIR/target/$bin" ]; then
        install -m 755 "$SRC_DIR/target/$bin" "$PREFIX/app/$bin"
        record "file:$PREFIX/app/$bin"
    fi
done
[ ! -L "$PREFIX/app/page" ] || { echo "Refusing to replace symlinked $PREFIX/app/page" >&2; exit 1; }
rm -rf "$PREFIX/app/page"
cp -R "$SRC_DIR/src/web/page" "$PREFIX/app/page"
record "dir:$PREFIX/app/page"
uninst_real="$PREFIX/bin/svan-uninstall"
[ "$BIN_DIR/svan-uninstall" != "$uninst_real" ] || uninst_real="$PREFIX/bin/svan-uninstall.real"
install -m 755 "$SRC_DIR/tools/uninstall.sh" "$uninst_real"
record "file:$uninst_real"

ENV_FILE="$CONFIG_DIR/svan.env"
cat > "$ENV_FILE" <<EOF
# Auto-tuned by tools/websetup.sh (profile: $PROFILE)
SVAN_PROFILE=$PROFILE
SVAN_WORKERS=$WORKERS
SVAN_ATLAS=$ATLAS
SVAN_NICE=$NICE
SVAN_IONICE=$IONICE
SVAN_CPU_QUOTA=$CPU_QUOTA
SVAN_MEM_MAX_MIB=$MEM_MAX_MIB
SVAN_BUY_IN=5000
SVAN_DATA=$DATA_DIR
SVAN_KEYS=$DATA_DIR/secrets/keys
SVAN_PAGE=$PREFIX/app/page
SVAN_INSTALL_PREFIX=$PREFIX
SVAN_CONFIG_DIR=$CONFIG_DIR
SVAN_BIN_DIR=$BIN_DIR
EOF
chmod 600 "$ENV_FILE"
record "file:$ENV_FILE"

write_launcher() {
    name="$1"
    target="$2"
    out="$BIN_DIR/$name"
    q_env=$(sh_quote "$ENV_FILE")
    q_app=$(sh_quote "$PREFIX/app")
    q_target=$(sh_quote "$target")
    cat > "$out" <<EOF
#!/usr/bin/env sh
set -eu
# Parse KEY=VALUE safely without executing shell commands.
load_env() {
    file="\$1"
    only_tuning="\$2"
    [ -f "\$file" ] || return 0
    while IFS= read -r line || [ -n "\$line" ]; do
        case "\$line" in
            ''|'#'*) continue ;;
            *=*) ;;
            *) continue ;;
        esac
        k="\${line%%=*}"
        v="\${line#*=}"
        if [ "\$only_tuning" = "1" ]; then
            case "\$k" in
                SVAN_PROFILE|SVAN_WORKERS|SVAN_ATLAS|SVAN_NICE|SVAN_IONICE|SVAN_CPU_QUOTA|SVAN_MEM_MAX_MIB|SVAN_BUY_IN) ;;
                *) continue ;;
            esac
        else
            case "\$k" in
                SVAN_PROFILE|SVAN_WORKERS|SVAN_ATLAS|SVAN_NICE|SVAN_IONICE|SVAN_CPU_QUOTA|SVAN_MEM_MAX_MIB|SVAN_BUY_IN|SVAN_DATA|SVAN_KEYS|SVAN_PAGE|SVAN_INSTALL_PREFIX|SVAN_CONFIG_DIR|SVAN_BIN_DIR) ;;
                *) continue ;;
            esac
        fi
        export "\$k=\$v"
    done < "\$file"
}
load_env $q_env 0
# Apply tuning overrides saved via svan-web #setup without overwriting SVAN_DATA/SVAN_KEYS or executing code.
if [ -n "\${SVAN_DATA:-}" ]; then
    load_env "\$SVAN_DATA/setup.env" 1
fi
cd $q_app
nice_val=""
case "\${SVAN_NICE:-0}" in
    [0-9]|1[0-9]) [ "\${SVAN_NICE:-0}" -gt 0 ] && nice_val="\${SVAN_NICE}" ;;
esac
if [ "\${SVAN_IONICE:-0}" = "1" ] && command -v ionice >/dev/null 2>&1 && [ -n "\$nice_val" ] && command -v nice >/dev/null 2>&1; then
    exec ionice -c 3 nice -n "\$nice_val" $q_target "\$@"
elif [ "\${SVAN_IONICE:-0}" = "1" ] && command -v ionice >/dev/null 2>&1; then
    exec ionice -c 3 $q_target "\$@"
elif [ -n "\$nice_val" ] && command -v nice >/dev/null 2>&1; then
    exec nice -n "\$nice_val" $q_target "\$@"
else
    exec $q_target "\$@"
fi
EOF
    chmod 755 "$out"
    record "file:$out"
}

write_launcher "svan" "$PREFIX/app/svan"
write_launcher "svan-web" "$PREFIX/app/svan-web"

q_uninst=$(sh_quote "$uninst_real")
q_prefix=$(sh_quote "$PREFIX")
q_config=$(sh_quote "$CONFIG_DIR")
q_bin=$(sh_quote "$BIN_DIR")
cat > "$BIN_DIR/svan-uninstall" <<EOF
#!/usr/bin/env sh
exec $q_uninst --prefix $q_prefix --config-dir $q_config --bin-dir $q_bin "\$@"
EOF
chmod 755 "$BIN_DIR/svan-uninstall"
record "file:$BIN_DIR/svan-uninstall"

# Optional polite systemd --user services on Linux (never touches system units or other users).
if [ "$OS" = "Linux" ] && [ "$SERVICE_MODE" != "no" ] && command -v systemctl >/dev/null 2>&1; then
    if [ "$SERVICE_MODE" = "yes" ] || systemctl --user status >/dev/null 2>&1; then
        case "$BIN_DIR" in
            *\"*|*\\*) echo "Refusing unsafe quotes/backslashes in systemd ExecStart path: $BIN_DIR" >&2; exit 2 ;;
        esac
        UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
        SYS_BIN_DIR=$(printf '%s' "$BIN_DIR" | sed 's/%/%%/g')
        mkdir -p "$UNIT_DIR"
        IO_LINE=""
        [ "$IONICE" -eq 1 ] && IO_LINE="IOSchedulingClass=idle"
        cat > "$UNIT_DIR/svan-bot.service" <<EOF
[Unit]
Description=SvanBot V15 (user service, $PROFILE)
After=network-online.target

[Service]
Type=simple
ExecStart="$SYS_BIN_DIR/svan"
Restart=on-failure
RestartSec=5
TimeoutStopSec=60
Nice=$NICE
$IO_LINE
CPUQuota=${CPU_QUOTA}%
CPUWeight=$CPU_WEIGHT
${SCHED_LINE}
IOWeight=$IO_WEIGHT
MemoryHigh=${MEM_HIGH_MIB}M
MemoryMax=${MEM_MAX_MIB}M
MemorySwapMax=0
TasksMax=$TASKS_MAX
OOMScoreAdjust=$OOM_ADJ
NoNewPrivileges=yes
PrivateTmp=yes

[Install]
WantedBy=default.target
EOF
        cat > "$UNIT_DIR/svan-web.service" <<EOF
[Unit]
Description=SvanBot V15 website (user service)
After=network-online.target

[Service]
Type=simple
ExecStart="$SYS_BIN_DIR/svan-web"
Restart=on-failure
RestartSec=5
TimeoutStopSec=10
Nice=$NICE
$IO_LINE
CPUQuota=25%
MemoryMax=512M
NoNewPrivileges=yes
PrivateTmp=yes

[Install]
WantedBy=default.target
EOF
        record "unit:svan-bot.service"
        record "unit:svan-web.service"
        record "file:$UNIT_DIR/svan-bot.service"
        record "file:$UNIT_DIR/svan-web.service"
        systemctl --user daemon-reload || true
        echo "  User units installed in $UNIT_DIR (enable with: systemctl --user enable --now svan-web svan-bot)"
    fi
elif [ "$OS" = "Darwin" ] && [ "$SERVICE_MODE" = "yes" ]; then
    PLIST_DIR="$HOME/Library/LaunchAgents"
    LOG_DIR="$HOME/Library/Logs/SvanBot"
    mkdir -p "$PLIST_DIR" "$LOG_DIR"
    for name in ai.svanlabs.svanbot.plist ai.svanlabs.svanweb.plist; do
        src_plist="$SRC_DIR/deploy/macos/$name"
        dst_plist="$PLIST_DIR/$name"
        if [ -f "$src_plist" ]; then
            sed -e "s|/Users/YOU/.local/bin|$BIN_DIR|g" \
                -e "s|/Users/YOU/SvanBotData|$DATA_DIR|g" \
                -e "s|/Users/YOU/Library/Logs/SvanBot|$LOG_DIR|g" \
                "$src_plist" > "$dst_plist"
            record "file:$dst_plist"
        fi
    done
    echo "  LaunchAgents installed in $PLIST_DIR (load with: launchctl load -w $PLIST_DIR/ai.svanlabs.svanweb.plist $PLIST_DIR/ai.svanlabs.svanbot.plist)"
fi

record "dir:$PREFIX"

UNIT_LIST=""
if [ "$OS" = "Linux" ] && [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/svan-bot.service" ]; then
    UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
    UNIT_LIST="  $UNIT_DIR/svan-bot.service
  $UNIT_DIR/svan-web.service
"
elif [ "$OS" = "Darwin" ] && [ -f "$HOME/Library/LaunchAgents/ai.svanlabs.svanbot.plist" ]; then
    UNIT_LIST="  $HOME/Library/LaunchAgents/ai.svanlabs.svanbot.plist
  $HOME/Library/LaunchAgents/ai.svanlabs.svanweb.plist
"
fi

cat > "$PATHS_FILE" <<EOF
# SvanBot V15 file locations (profile: $PROFILE)
# Keep this file for reference — uninstalling never deletes your personal data folder.

[Personal data - PRESERVED on uninstall]
  $DATA_DIR
  $DATA_DIR/secrets/keys            (OpenPoker bot keys)
  $DATA_DIR/web-key                 (website owner sign-in key)
  $DATA_DIR/setup.env               (tuning overrides saved from #setup)
  $DATA_DIR/hands-<bot>.jsonl       (recorded hand histories)
  $DATA_DIR/decisions-<bot>.jsonl   (recorded decision logs)
  $DATA_DIR/players-<bot>.book      (opponent memory books)
  $PATHS_FILE                       (this file)

[Installed program & config - REMOVED by svan-uninstall]
  $PREFIX/app/svan
  $PREFIX/app/svan-web
  $PREFIX/app/page/
  $uninst_real
  $PREFIX/install-manifest.txt
  $BIN_DIR/svan
  $BIN_DIR/svan-web
  $BIN_DIR/svan-uninstall
  $ENV_FILE
$UNIT_LIST
[Quick commands]
  Start web UI:   $BIN_DIR/svan-web   (http://localhost:8015/#setup)
  Start bots:     $BIN_DIR/svan
  Uninstall:      $BIN_DIR/svan-uninstall
EOF
chmod 600 "$PATHS_FILE"

echo
echo "Installed SvanBot V15 ($PROFILE profile)."
echo "  Run web UI:   $BIN_DIR/svan-web   (then open http://localhost:8015/#setup)"
echo "  Run bots:     $BIN_DIR/svan"
echo "  Path list:    $PATHS_FILE"
echo "  Uninstall:    $BIN_DIR/svan-uninstall   (keeps $DATA_DIR intact)"
case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) echo; echo "Tip: $BIN_DIR is not on your PATH yet. Add it with:"; echo "  export PATH=\"$BIN_DIR:\$PATH\"" ;;
esac
