#!/usr/bin/env bash
# Gets a fresh clone ready on Debian or Ubuntu x86-64: compiler, Blood, packages, tests, build.
# Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
blood_version=$(sed -n 's/.*toolchain: "\(.*\)".*/\1/p' package.blood)
export PATH="$HOME/.blood/bin:$PATH"

if ! command -v clang >/dev/null; then
    echo "== clang (Blood needs 16 or newer)"
    sudo apt-get update && sudo apt-get install -y clang lld
fi
if ! blood --version 2>/dev/null | grep -qF "$blood_version"; then
    echo "== Blood $blood_version"
    tmp=$(mktemp -d)
    git clone --quiet --depth 1 https://github.com/anomalyco/blood "$tmp/blood"
    sh "$tmp/blood/tools/install/install.sh" --version "$blood_version"
    rm -rf "$tmp"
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
blood build --release svan.update.main -o target/svan-update
echo
echo "Ready. Add Blood to your shell: export PATH=\"\$HOME/.blood/bin:\$PATH\""
