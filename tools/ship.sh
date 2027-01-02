#!/usr/bin/env bash
# Checks, tests and builds the commit you are on, and leaves it in /srv/svan/next (or
# $SVAN_SHELF/next). The updater takes it from there: by itself, or when the owner presses the
# button on the website. Nothing live is touched here.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_TOOLCHAIN=$(sed -n 's/.*toolchain: "\(.*\)".*/\1/p' package.blood)
export BLOOD_TOOLCHAIN
export BLOOD_JOBS="${SVAN_BLOOD_JOBS:-${BLOOD_JOBS:-4}}"
export BLOOD_THREADS="${SVAN_BLOOD_THREADS:-${BLOOD_THREADS:-4}}"
if [ "${SVAN_SERIAL_HELD:-0}" != "1" ] && [ -x tools/serial.sh ]; then
    exec tools/serial.sh "$0" "$@"
fi
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "Commit your changes first: a version is a commit." >&2
    exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Run strictly one step at a time inside this checkout to reuse target/ and Blood's object cache
# instead of cloning the repo five times in parallel.
step() { # name, command...
    "${@:2}" >"$work/$1.log" 2>&1 ||
        { echo "$1 failed:"; tail -30 "$work/$1.log"; return 1; }
}
mkdir -p target
step fetch blood pkg fetch
step check blood check
step tests blood test --release --guard
step bot blood build --release svan.main -o target/svan
step web blood build --release svan.web.main -o target/svan-web
step update blood build --release svan.update.main -o target/svan-update

shelf=${SVAN_SHELF:-/srv/svan}
out=$shelf/next.new
rm -rf "$out" && mkdir -p "$out"
cp target/svan target/svan-web target/svan-update "$out/"
git archive HEAD models src/web/page | tar -x -C "$out"
mv "$out/src/web/page" "$out/page" && rm -r "$out/src"
git log -1 --abbrev=12 --format='%h %s' > "$out/version"
# What this version was made of, so that anyone can make it again: tools/rebuild.sh. No time and no name of a folder is
# in it, or two builds of one commit would differ. Part of SUMS, so the signature covers it.
{
    echo "commit $(git rev-parse HEAD)"
    echo "tree $(git rev-parse 'HEAD^{tree}')"
    echo "committed $(TZ=UTC git log -1 --date=format-local:%Y-%m-%dT%H:%M:%SZ --format=%cd)"
    echo "blood $BLOOD_TOOLCHAIN $(sha256sum < "$HOME/.blood/toolchains/v$BLOOD_TOOLCHAIN/blood" | cut -c1-64)"
    echo "clang $(clang --version | head -1)"
    echo "for ${BLOOD_CPU:-x86-64-v3} $(uname -sm)"
    echo "packages $(sha256sum < package.lock | cut -c1-64)"
    awk '/name:/ {gsub(/[",]/, ""); n=$2} /hash:/ {gsub(/[",]/, ""); print "package", n, $2}' package.lock
    (cd "$out" && sha256sum models/* | awk '{print "net", $2, $1}')
    # Tests that draw random cases do so from these seeds, so the same cases come again.
    echo "tests $(sed -n 's/.*\(passed=[0-9]*\) \(failed=[0-9]*\).*/\1 \2/p' "$work/tests.log" | tail -1), random cases from seeds 0 to 7"
} > "$out/RELEASE"
(cd "$out" && find . -type f ! -name SUMS -print0 | sort -z | xargs -0 sha256sum > SUMS)
# The updater takes only signed versions where /etc/svan/signer names a key. Signed here, before anyone can see it: after
# the checks and tests above, and only by whoever has the key (tools/offer_main.sh, for what is on main).
if [ -n "${SVAN_SIGN_KEY:-}" ]; then
    openssl pkeyutl -sign -rawin -inkey "$SVAN_SIGN_KEY" -in "$out/SUMS" | od -An -v -tx1 | tr -d ' \n' > "$out/SIGNATURE"
    [ "$(wc -c < "$out/SIGNATURE")" = 128 ] || { echo "The version could not be signed." >&2; exit 1; }
fi
chmod -R a+rX "$out"
# Swap the offered version in one rename so there is no moment without a /srv/svan/next.
rm -rf "$shelf/next.old"
if [ -e "$shelf/next" ]; then mv "$shelf/next" "$shelf/next.old"; fi
mv "$out" "$shelf/next"
rm -rf "$shelf/next.old"
echo "Ready on the website: $(cat "$shelf/next/version")"
