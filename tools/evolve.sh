#!/usr/bin/env bash
# Weekly evolution helper (TKT-0175): retrains own.net from HANDS into MODELS_DIR and
# writes the forecast report (tools/retrain.sh). Gate play changes with tools/play_check.sh.
# Usage: tools/evolve.sh [--dry-run] [HANDS] [MODELS_DIR]
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"

usage() { echo "Usage: tools/evolve.sh [--dry-run] [HANDS] [MODELS_DIR]"; }
DRY=0
case "${1:-}" in
    --dry-run) DRY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) usage >&2; exit 2 ;;
esac
[ "$#" -le 2 ] || { usage >&2; exit 2; }
HANDS="${1:-${HANDS:-data/hands.jsonl}}"
MODELS="${2:-${MODELS:-models}}"

echo "evolve: hands=$HANDS models=$MODELS dry_run=$DRY"
if [ "$DRY" = "1" ]; then
    echo "dry-run: would run tools/retrain.sh (improve, forecast, report)"
    [ -f "$HANDS" ] || { echo "missing hands: $HANDS" >&2; exit 1; }
    [ -f "$MODELS/policy.net" ] || { echo "missing policy.net in $MODELS" >&2; exit 1; }
    echo "inputs OK"
    exit 0
fi

bash tools/retrain.sh "$HANDS" "$MODELS" 4 500 8
echo "evolve: done"
