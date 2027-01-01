#!/usr/bin/env bash
# Encrypted backup and restore test for SvanBot V15 player memory (players-*.book) and hands (hands-*.jsonl).
# Uses only standard POSIX tools + openssl AES-256-CBC (PBKDF2) + tar. Never touches keys or secrets.
#
# Usage:
#   deploy/backup.sh backup  --data DIR --out FILE.enc --key-file KEY [--dry-run] [--dest SCP_TARGET]
#   deploy/backup.sh restore --in FILE.enc --to DIR --key-file KEY
#   deploy/backup.sh verify  --in FILE.enc --key-file KEY
#
# Owner supplies --key-file (chmod 600, outside the repo) and optional --dest (e.g. user@host:/path).
set -euo pipefail
umask 077

usage() {
    echo "Usage:" >&2
    echo "  $0 backup  --data DIR --out FILE.enc --key-file KEY [--dry-run] [--dest SCP_TARGET]" >&2
    echo "  $0 restore --in FILE.enc --to DIR --key-file KEY" >&2
    echo "  $0 verify  --in FILE.enc --key-file KEY" >&2
    exit 2
}

cmd="${1:-}"
[ -n "$cmd" ] || usage
shift

data="" out="" inp="" to="" key_file="" dest="" dry_run=0
while [ "$#" -gt 0 ]; do
    case "$1" in
        --data) data="${2:-}"; shift 2 ;;
        --out) out="${2:-}"; shift 2 ;;
        --in) inp="${2:-}"; shift 2 ;;
        --to) to="${2:-}"; shift 2 ;;
        --key-file) key_file="${2:-}"; shift 2 ;;
        --dest) dest="${2:-}"; shift 2 ;;
        --dry-run) dry_run=1; shift ;;
        *) echo "Unknown flag: $1" >&2; usage ;;
    esac
done

[ -n "$key_file" ] && [ -r "$key_file" ] || { echo "Readable --key-file is required." >&2; exit 2; }

list_files() {
    local dir="$1"
    local found=()
    shopt -s nullglob
    for f in "$dir"/players-*.book "$dir"/hands-*.jsonl "$dir"/hands-*.jsonl.gz; do
        [ -f "$f" ] && [ ! -L "$f" ] && found+=("$(basename "$f")")
    done
    shopt -u nullglob
    printf '%s\n' "${found[@]}"
}

case "$cmd" in
    backup)
        [ -n "$data" ] && [ -d "$data" ] || { echo "Existing --data DIR is required." >&2; exit 2; }
        [ -n "$out" ] || { echo "--out FILE.enc is required." >&2; exit 2; }
        mapfile -t files < <(list_files "$data" | sed '/^$/d')
        [ "${#files[@]}" -gt 0 ] || { echo "No players-*.book or hands-*.jsonl files found in $data." >&2; exit 1; }
        if [ "$dry_run" -eq 1 ]; then
            echo "dry-run: would encrypt ${#files[@]} file(s) from $data to $out:"
            printf '  %s\n' "${files[@]}"
            [ -n "$dest" ] && echo "dry-run: would copy $out to $dest"
            exit 0
        fi
        tmp="${out}.tmp.$$"
        trap 'rm -f "$tmp"' EXIT
        tar -C "$data" -czf - -- "${files[@]}" \
            | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$key_file" -out "$tmp"
        mv "$tmp" "$out"
        sha256sum "$out" > "${out}.sha256"
        echo "Backed up ${#files[@]} file(s) to $out (sha256 saved in ${out}.sha256)."
        if [ -n "$dest" ]; then
            scp -q -- "$out" "${out}.sha256" "$dest"
            echo "Copied encrypted backup to $dest."
        fi
        ;;
    verify)
        [ -n "$inp" ] && [ -r "$inp" ] || { echo "Readable --in FILE.enc is required." >&2; exit 2; }
        if [ -r "${inp}.sha256" ]; then
            sha256sum -c --quiet "${inp}.sha256"
        fi
        count="$(openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$key_file" -in "$inp" | tar -tzf - | wc -l)"
        [ "$count" -gt 0 ] || { echo "Backup archive is empty." >&2; exit 1; }
        echo "Verified encrypted backup: $inp ($count entries)."
        ;;
    restore)
        [ -n "$inp" ] && [ -r "$inp" ] || { echo "Readable --in FILE.enc is required." >&2; exit 2; }
        [ -n "$to" ] || { echo "--to DIR is required." >&2; exit 2; }
        if [ -r "${inp}.sha256" ]; then
            sha256sum -c --quiet "${inp}.sha256"
        fi
        mkdir -p "$to"
        openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$key_file" -in "$inp" | tar -C "$to" -xzf -
        echo "Restored backup to $to."
        ;;
    *)
        usage
        ;;
esac
