#!/usr/bin/env bash
# Single-flight runner with Blood CPU and memory caps.
# Ensures at most ONE test, sim, build, or check runs at a time across scripts and agents.
#
# Usage:
#   tools/serial.sh <command> [args...]
#   tools/serial.sh --status
#
# Environment:
#   SVAN_SERIAL_LOCK   Lock file path (default: $HOME/temp/svan-serial.lock if dir exists, else $TMPDIR/svan-serial.lock)
#   SVAN_BLOOD_JOBS    Compiler/test workers exported as BLOOD_JOBS (default: 4)
#   SVAN_BLOOD_THREADS PoolTasks width exported as BLOOD_THREADS (default: 4)
#   SVAN_MIN_FREE_MB   Warn (or fail with SVAN_MEM_STRICT=1) below this MemAvailable MiB (default: 1024)
#   SVAN_MEM_STRICT    Set to 1 to refuse starting below SVAN_MIN_FREE_MB
#   SVAN_MEM_MAX       Optional systemd cgroup MemoryMax (e.g. 8G) via systemd-run --user --scope
set -euo pipefail

if [ -n "${SVAN_SERIAL_LOCK:-}" ]; then
    LOCK="$SVAN_SERIAL_LOCK"
elif [ -n "${HOME:-}" ] && [ -d "$HOME/temp" ]; then
    LOCK="$HOME/temp/svan-serial.lock"
else
    LOCK="${TMPDIR:-/tmp}/svan-serial.lock"
fi

mem_avail_mb() {
    if [ -r /proc/meminfo ]; then
        awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo
    else
        echo ""
    fi
}

if [ "${1:-}" = "--status" ]; then
    avail=$(mem_avail_mb)
    echo "lock=$LOCK"
    if [ -f "$LOCK" ] && command -v flock >/dev/null 2>&1; then
        if flock -n "$LOCK" true 2>/dev/null; then
            echo "state=free"
        else
            echo "state=busy holder=$(cat "$LOCK" 2>/dev/null || echo unknown)"
        fi
    else
        echo "state=free"
    fi
    [ -z "$avail" ] || echo "mem_available_mb=$avail"
    exit 0
fi

[ "$#" -ge 1 ] || { echo "Usage: tools/serial.sh [--status | <command> [args...]]" >&2; exit 2; }

export BLOOD_JOBS="${SVAN_BLOOD_JOBS:-${BLOOD_JOBS:-4}}"
export BLOOD_THREADS="${SVAN_BLOOD_THREADS:-${BLOOD_THREADS:-4}}"

run_cmd() {
    avail=$(mem_avail_mb)
    min_mb="${SVAN_MIN_FREE_MB:-1024}"
    if [ -n "$avail" ] && [ "$avail" -lt "$min_mb" ]; then
        if [ "${SVAN_MEM_STRICT:-0}" = "1" ]; then
            echo "serial: refusing to start with ${avail} MiB free (< ${min_mb} MiB)" >&2
            exit 1
        fi
        echo "serial: warning: only ${avail} MiB available (< ${min_mb} MiB)" >&2
    fi
    if [ -n "${SVAN_MEM_MAX:-}" ] && command -v systemd-run >/dev/null 2>&1; then
        exec systemd-run --user --scope -q -p "MemoryMax=$SVAN_MEM_MAX" -- "$@"
    fi
    exec "$@"
}

# Re-entrant inside an outer script that already holds the lock.
if [ "${SVAN_SERIAL_HELD:-0}" = "1" ]; then
    run_cmd "$@"
fi

mkdir -p "$(dirname "$LOCK")"
exec 9>"$LOCK"
if ! flock -n 9; then
    echo "serial: waiting for $(cat "$LOCK" 2>/dev/null || echo another job)..." >&2
    flock 9
fi
printf 'pid=%s cmd=%s\n' "$$" "$*" >&9 2>/dev/null || true
export SVAN_SERIAL_HELD=1
run_cmd "$@"
