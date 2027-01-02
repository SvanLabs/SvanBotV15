#!/usr/bin/env bash
# Offers the newest version on main, if it isn't offered yet: fetches it into this clone and runs
# tools/ship.sh, which checks, tests and builds it. Meant for a clone nobody works in, started by
# deploy/svan-offer.timer. A version that fails is not tried again until main moves on.
set -euo pipefail
cd "$(dirname "$0")/.."
git fetch -q origin main
new=$(git rev-parse --short=12 origin/main)
[ "$(cut -d' ' -f1 /srv/svan/next/version 2>/dev/null || true)" != "$new" ] || exit 0
[ "$(cat .git/svan-failed 2>/dev/null || true)" != "$new" ] || exit 0
# Only what changes the programs, or the page and nets beside them, is worth a restart.
old=$(cut -d' ' -f1 /srv/svan/next/version 2>/dev/null || true)
if [ -n "$old" ] && git diff --quiet "$old" origin/main -- src models package.blood package.lock 2>/dev/null; then exit 0; fi
git -c advice.detachedHead=false checkout -q --detach origin/main
# What is on main has passed tools/validate.sh, so it gets our signature. See docs/running.md.
[ ! -r ~/.config/svan-sign/key.pem ] || export SVAN_SIGN_KEY=~/.config/svan-sign/key.pem
tools/ship.sh || { echo "$new" > .git/svan-failed; exit 1; }
