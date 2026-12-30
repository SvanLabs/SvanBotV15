#!/usr/bin/env sh
# Data-preserving uninstaller for SvanBot V15 (Linux & macOS).
# Stops installed user services/processes gently and removes binaries, wrappers, units, and config.
# NEVER deletes personal data (SVAN_DATA, hands-*.jsonl, players-*.book, secrets/keys, web-key, backups).
set -eu

PREFIX="${XDG_DATA_HOME:-$HOME/.local/share}/svanbot"
BIN_DIR="$HOME/.local/bin"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/svanbot"
DRY_RUN="0"
YES="0"

usage() {
    cat <<'EOF'
Usage: uninstall.sh [options]
  --prefix DIR       App install directory (default: ~/.local/share/svanbot)
  --bin-dir DIR      Launcher wrapper directory (default: ~/.local/bin)
  --config-dir DIR   Config directory (default: ~/.config/svanbot)
  --dry-run          Print what would be removed without touching anything
  --yes              Skip confirmation prompt
  -h, --help         Show this help

Personal data (SVAN_DATA, hand logs, opponent books, keys, web-key, backups) is NEVER removed.
EOF
}

require_arg() {
    if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        echo "Option $1 requires a value." >&2
        exit 2
    fi
}

refuse_broad_dir() {
    label="$1"
    val="$2"
    if [ -z "$val" ] || [ "$val" = "/" ] || [ "$val" = "$HOME" ] || [ "$val" = "." ] || [ "$val" = ".." ]; then
        echo "Refusing to remove $val ($label)." >&2
        exit 2
    fi
}

canon_if_exists() {
    if [ -d "$1" ]; then
        (cd "$1" && pwd -P)
    else
        printf '%s' "$1"
    fi
}

escape_ere() {
    printf '%s' "$1" | sed 's/[][\.|$(){}?+*^]/\\&/g'
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --prefix) require_arg "$@"; PREFIX="$2"; shift 2 ;;
        --bin-dir) require_arg "$@"; BIN_DIR="$2"; shift 2 ;;
        --config-dir) require_arg "$@"; CONFIG_DIR="$2"; shift 2 ;;
        --dry-run) DRY_RUN="1"; shift ;;
        --yes) YES="1"; shift ;;
        -h|--help) usage; exit 0 ;;
        *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
    esac
done

UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
PREFIX=$(canon_if_exists "$PREFIX")
BIN_DIR=$(canon_if_exists "$BIN_DIR")
CONFIG_DIR=$(canon_if_exists "$CONFIG_DIR")
UNIT_DIR=$(canon_if_exists "$UNIT_DIR")
refuse_broad_dir "--prefix" "$PREFIX"

ENV_FILE="$CONFIG_DIR/svan.env"
MANIFEST="$PREFIX/install-manifest.txt"
DATA_DIR=""
if [ -f "$ENV_FILE" ]; then
    DATA_DIR=$(awk -F= '/^SVAN_DATA=/{print substr($0, 11); exit}' "$ENV_FILE")
    case "$DATA_DIR" in
        "'"*"'") DATA_DIR="${DATA_DIR#\'}"; DATA_DIR="${DATA_DIR%\'}" ;;
        '"'*'"') DATA_DIR="${DATA_DIR#\"}"; DATA_DIR="${DATA_DIR%\"}" ;;
    esac
    [ -n "$DATA_DIR" ] && DATA_DIR=$(canon_if_exists "$DATA_DIR")
fi

# Only remove paths strictly inside our known install/bin/config/unit directories.
in_owned_root() {
    p="$1"
    case "$p" in
        ""|"/"|"$HOME"|..|../*|*/../*|*/..) return 1 ;;
        "$PREFIX/"*|"$BIN_DIR/"*|"$CONFIG_DIR/"*|"$UNIT_DIR/"*) return 0 ;;
        *) return 1 ;;
    esac
}

# Hard safety invariant: refuse to delete SVAN_DATA or any folder holding personal bot data.
is_personal_data() {
    p="$1"
    [ -z "$p" ] && return 1
    if [ -n "$DATA_DIR" ]; then
        case "$p/" in
            "$DATA_DIR/"*) return 0 ;;
        esac
        case "$DATA_DIR/" in
            "$p/"*) return 0 ;;
        esac
    fi
    if [ -d "$p" ]; then
        for hit in "$p"/hands-*.jsonl "$p"/decisions-*.jsonl "$p"/players-*.book "$p"/secrets/keys "$p"/web-key; do
            [ -e "$hit" ] && return 0
        done
    fi
    return 1
}

if is_personal_data "$PREFIX"; then
    echo "Refusing to remove $PREFIX because it contains personal data." >&2
    exit 1
fi

echo "SvanBot V15 uninstaller"
echo "  Will remove app dir:    $PREFIX"
echo "  Will remove config:     $ENV_FILE"
echo "  Will remove launchers:  $BIN_DIR/{svan,svan-web,svan-uninstall}"
if [ -n "$DATA_DIR" ]; then
    echo "  PRESERVED personal data: $DATA_DIR"
else
    echo "  PRESERVED personal data: any SVAN_DATA folder, hands-*.jsonl, players-*.book, secrets/keys, web-key, backups"
fi

if [ "$DRY_RUN" = "1" ]; then
    echo "Dry run complete: nothing removed."
    exit 0
fi

if [ "$YES" != "1" ] && [ -t 0 ]; then
    printf 'Proceed? Personal data will be kept. [y/N] '
    read -r reply
    case "$reply" in
        y|Y|yes|YES) ;;
        *) echo "Cancelled."; exit 0 ;;
    esac
fi

# 1. Stop systemd --user units gently if installed.
if command -v systemctl >/dev/null 2>&1; then
    for unit in svan-bot.service svan-web.service; do
        if systemctl --user list-unit-files "$unit" >/dev/null 2>&1; then
            systemctl --user disable --now "$unit" 2>/dev/null || true
        fi
    done
fi

# 2. Stop running user processes from this prefix gently (SIGTERM, up to 15s for book save).
stop_prefix_procs() {
    stopped=0
    if [ -d /proc ]; then
        for exe in /proc/[0-9]*/exe; do
            target=$(readlink "$exe" 2>/dev/null || true)
            case "$target" in
                "$PREFIX/app/svan"|"$PREFIX/app/svan-web")
                    pid="${exe#/proc/}"
                    pid="${pid%/exe}"
                    kill -TERM "$pid" 2>/dev/null && stopped=1 || true
                    ;;
            esac
        done
    elif command -v pkill >/dev/null 2>&1; then
        esc_prefix=$(escape_ere "$PREFIX")
        pkill -TERM -f "^${esc_prefix}/app/svan(-web)?( |$)" 2>/dev/null && stopped=1 || true
    fi
    return $((1 - stopped))
}

if stop_prefix_procs; then
    i=0
    while [ "$i" -lt 15 ]; do
        alive=0
        if [ -d /proc ]; then
            for exe in /proc/[0-9]*/exe; do
                target=$(readlink "$exe" 2>/dev/null || true)
                case "$target" in
                    "$PREFIX/app/svan"|"$PREFIX/app/svan-web") alive=1 ;;
                esac
            done
        elif command -v pgrep >/dev/null 2>&1; then
            esc_prefix=$(escape_ere "$PREFIX")
            pgrep -f "^${esc_prefix}/app/svan(-web)?( |$)" >/dev/null 2>&1 && alive=1 || true
        fi
        [ "$alive" -eq 0 ] && break
        sleep 1
        i=$((i + 1))
    done
fi

# 3. Remove manifest-listed files/dirs (only inside owned install dirs and never personal data).
if [ -f "$MANIFEST" ]; then
    while IFS= read -r entry; do
        case "$entry" in
            file:*)
                target="${entry#file:}"
                if ! in_owned_root "$target"; then
                    echo "Skipping unexpected manifest file: $target" >&2
                    continue
                fi
                if [ -n "$DATA_DIR" ]; then
                    case "$target/" in "$DATA_DIR/"*) continue ;; esac
                    case "$DATA_DIR/" in "$target/"*) continue ;; esac
                fi
                rm -f "$target"
                ;;
            dir:*)
                target="${entry#dir:}"
                if [ "$target" = "$PREFIX" ]; then
                    continue
                fi
                if ! in_owned_root "$target"; then
                    echo "Skipping unexpected manifest directory: $target" >&2
                    continue
                fi
                if is_personal_data "$target"; then
                    echo "Skipping $target (contains personal data)." >&2
                    continue
                fi
                rm -rf "$target"
                ;;
            unit:*)
                ;;
        esac
    done < "$MANIFEST"
fi

# 4. Clean standard installed paths and empty config dir.
rm -f "$BIN_DIR/svan" "$BIN_DIR/svan-web" "$BIN_DIR/svan-uninstall" "$ENV_FILE"
rm -f "$UNIT_DIR/svan-bot.service" "$UNIT_DIR/svan-web.service"
command -v systemctl >/dev/null 2>&1 && systemctl --user daemon-reload 2>/dev/null || true
rmdir "$CONFIG_DIR" 2>/dev/null || true
if ! is_personal_data "$PREFIX"; then
    rm -rf "$PREFIX"
fi

echo "Uninstall complete."
if [ -n "$DATA_DIR" ]; then
    PATHS_FILE="$DATA_DIR/svanbot-paths.txt"
    if [ -f "$PATHS_FILE" ]; then
        stamp=$(date -u '+%Y-%m-%d %H:%M UTC' 2>/dev/null || echo "unknown time")
        printf '\n[Uninstalled %s]\n  Removed installed program, launchers, services, and config above.\n  Personal data in %s remains intact.\n' "$stamp" "$DATA_DIR" >> "$PATHS_FILE"
        echo "Full path list kept at: $PATHS_FILE"
    fi
    echo "Your personal data is safe and untouched at: $DATA_DIR"
else
    echo "Your personal data (hands, opponent books, keys, web-key, backups) was NOT removed."
fi
