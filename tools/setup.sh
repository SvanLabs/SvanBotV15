#!/usr/bin/env bash
# Gets a fresh clone ready on a Mac with an Apple chip, or on Debian or Ubuntu: compiler, Blood, packages, tests, build.
# Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
blood_version=$(sed -n 's/.*toolchain: "\(.*\)".*/\1/p' package.blood)
[ -n "$blood_version" ] || { echo "package.blood has no toolchain pin" >&2; exit 1; }
export PATH="$HOME/.blood/bin:$PATH"

if ! command -v clang >/dev/null; then
    echo "== clang (Blood needs 16 or newer)"
    if [ "$(uname -s)" = Darwin ]; then
        xcode-select --install || true
        echo "Finish installing Apple's Command Line Tools in the window that opened, then run this again."
        exit 1
    fi
    sudo apt-get update && sudo apt-get install -y clang lld
fi
if ! blood --version 2>/dev/null | grep -qF "$blood_version"; then
    echo "== Blood $blood_version"
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    git clone --quiet --depth 1 https://github.com/anomalyco/blood "$tmp/blood"
    sh "$tmp/blood/tools/install/install.sh" --version "$blood_version"
    rm -rf "$tmp"
    trap - EXIT
fi
echo "== packages"
blood pkg fetch
echo "== tests"
blood check
blood test --release --guard
echo "== build"
mkdir -p target
blood build --release svan.main -o target/svan
blood build --release svan.web.main -o target/svan-web
# The updater works with systemd: Linux only.
[ "$(uname -s)" = Darwin ] || blood build --release svan.update.main -o target/svan-update
echo
echo "Ready. Add Blood to your shell: export PATH=\"\$HOME/.blood/bin:\$PATH\""
