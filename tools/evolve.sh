#!/usr/bin/env bash
# Automated weekly evolution pipeline (TKT-0175).
# Usage: tools/evolve.sh [--dry-run] [HANDS] [MODELS_DIR]
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"

DRY=0
if [ "${1:-}" = "--dry-run" ]; then DRY=1; shift; fi
HANDS="${1:-data/hands.jsonl}"
MODELS="${2:-models}"

echo "evolve: hands=$HANDS models=$MODELS dry_run=$DRY"
if [ "$DRY" = "1" ]; then
    echo "dry-run: would run retrain.sh then gauntlet+shown+truth"
    test -f "$HANDS" && test -f "$MODELS/policy.net" && echo "inputs OK"
    exit 0
fi

bash tools/retrain.sh "$HANDS" "$MODELS" 4 500 8
echo "evolve: done"