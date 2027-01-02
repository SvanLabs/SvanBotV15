#!/usr/bin/env bash
# Can somebody else build the same version bit by bit? tools/rebuild.sh [VERSION-FOLDER]
# Builds the commit you are on twice, in folders with names of different length, each from nothing (no cache), and
# compares the three programs. With the folder of a version (one with SUMS) it holds the builds against that one too.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_TOOLCHAIN=$(sed -n 's/.*toolchain: "\(.*\)".*/\1/p' package.blood); export BLOOD_TOOLCHAIN
export BLOOD_JOBS="${SVAN_BLOOD_JOBS:-${BLOOD_JOBS:-4}}"
export BLOOD_THREADS="${SVAN_BLOOD_THREADS:-${BLOOD_THREADS:-4}}"
if [ "${SVAN_SERIAL_HELD:-0}" != "1" ] && [ -x tools/serial.sh ]; then
    exec tools/serial.sh "$0" "$@"
fi
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Commit your changes first: a version is a commit." >&2; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
one=$work/a two=$work/another-folder-with-a-much-longer-name/b
for d in "$one" "$two"; do
    mkdir -p "$(dirname "$d")"; git clone -q . "$d"
    # The cache of all of Blood's projects lies there; a second build must not simply find the first.
    (cd "$d" && export XDG_CACHE_HOME="$d.cache" BLOOD_OBJ_CACHE=0 && blood pkg fetch >/dev/null && mkdir target &&
        for p in "svan.main svan" "svan.web.main svan-web" "svan.update.main svan-update"; do
            set -- $p; blood build --release "$1" -o "target/$2" >/dev/null
        done) || { echo "the build in $d failed" >&2; exit 1; }
done
bad=0
for p in svan svan-web svan-update; do
    a=$(sha256sum <"$one/target/$p" | cut -d' ' -f1); b=$(sha256sum <"$two/target/$p" | cut -d' ' -f1)
    if [ "$a" = "$b" ]; then echo "ok    $p: both builds are $a"; else echo "FAIL  $p: $a and $b, $(cmp -l "$one/target/$p" "$two/target/$p" 2>/dev/null | wc -l) bytes differ"; bad=1; fi
    [ -z "${1:-}" ] || { grep -q "^$a  ./$p\$" "$1/SUMS" && echo "ok    $p: the same as in $1" || { echo "FAIL  $p: not the one in $1"; bad=1; }; }
done
exit $bad
