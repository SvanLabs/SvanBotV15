#!/usr/bin/env bash
# End-to-end retrain and examination helper for SvanBot V15 (TKT-0150).
#
# Usage:
#   tools/retrain.sh [HANDS] [MODELS_DIR] [ROUNDS] [TABLES] [PASSES] [DECISIONS_LOG]
#
# Environment overrides:
#   HANDS       Hands JSONL file (default: data/hands.jsonl)
#   MODELS      Models directory containing policy.net (default: models)
#   ROUNDS      svan.sim.improve rounds (default: 4)
#   TABLES      Tables per round (default: 1000)
#   PASSES      Gradient passes per round (default: 8)
#   MIX         Optional rule-player share for svan.sim.improve (e.g. 0.25)
#   LARGE_RAISE_WEIGHT  Optional extra weight for large-raise lessons (default 1)
#   LARGE_RAISE_X8      Optional raise-size threshold (default 1, >=3x pot)
#   DECISIONS   Optional decisions-*.jsonl log for svan.sim.truth evaluation
#   BOT_NAMES   Bot names for svan.sim.truth (default: SvanBotV15 SvanBotV14 Svanar Svanism SurSvan SuraGunnar)
#   BACKUP_DIR  Explicit backup directory (default: target/retrain/backup-<timestamp>)
#   REPORT      Explicit report markdown path (default: target/retrain/report-<timestamp>.md)
#   EVAL_ONLY   Set to 1 to skip training and only run evaluation + report
#
# Note: svan.sim.improve updates own.net while svan.sim.forecast evaluates policy.net.
# For head-to-head play strength gating on own.net, follow up with tools/play_check.sh.
set -euo pipefail

cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"
export BLOOD_JOBS="${SVAN_BLOOD_JOBS:-${BLOOD_JOBS:-4}}"
export BLOOD_THREADS="${SVAN_BLOOD_THREADS:-${BLOOD_THREADS:-4}}"
if [ "${SVAN_SERIAL_HELD:-0}" != "1" ] && [ -x tools/serial.sh ]; then
    exec tools/serial.sh "$0" "$@"
fi

HANDS="${1:-${HANDS:-data/hands.jsonl}}"
MODELS="${2:-${MODELS:-models}}"
ROUNDS="${3:-${ROUNDS:-4}}"
TABLES="${4:-${TABLES:-1000}}"
PASSES="${5:-${PASSES:-8}}"
DECISIONS="${6:-${DECISIONS:-}}"
MIX="${MIX:-}"
BOT_NAMES="${BOT_NAMES:-SvanBotV15 SvanBotV14 Svanar Svanism SurSvan SuraGunnar}"
EVAL_ONLY="${EVAL_ONLY:-0}"
LARGE_RAISE_WEIGHT="${LARGE_RAISE_WEIGHT:-1}"
LARGE_RAISE_X8="${LARGE_RAISE_X8:-1}"

TS="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="target/retrain"
BACKUP_DIR="${BACKUP_DIR:-$OUT_DIR/backup-$TS}"
REPORT="${REPORT:-$OUT_DIR/report-$TS.md}"
IMPROVE_LOG="$OUT_DIR/improve-$TS.log"
FORECAST_LOG="$OUT_DIR/forecast-$TS.log"
TRUTH_LOG="$OUT_DIR/truth-$TS.log"

mkdir -p "$OUT_DIR" "$BACKUP_DIR" "$(dirname "$REPORT")"

die() {
    echo "ERROR: $*" >&2
    exit 1
}

command -v blood >/dev/null 2>&1 || die "blood not found on PATH ($PATH)"
[ -f "$HANDS" ] || die "hands file not found: $HANDS"
[ -f "$MODELS/policy.net" ] || die "policy.net not found in: $MODELS"

cleanup_hint() {
    local code=$?
    if [ "$code" -ne 0 ]; then
        echo "retrain.sh exited with status $code. Backed-up nets remain in: $BACKUP_DIR" >&2
    fi
}
trap cleanup_hint EXIT

# 1. Back up existing nets (and provenance sidecars if present).
backed_up=0
for f in "$MODELS"/*.net "$MODELS"/*.net.from; do
    [ -f "$f" ] || continue
    cp -p "$f" "$BACKUP_DIR/"
    backed_up=$((backed_up + 1))
done
[ "$backed_up" -gt 0 ] || die "no *.net files found to back up in $MODELS"
echo "Backed up $backed_up file(s) from $MODELS to $BACKUP_DIR"

# 2. Train own.net with svan.sim.improve.
improve_args=("$HANDS" "$MODELS" "$ROUNDS" "$TABLES" "$PASSES")
if [ -n "$MIX" ]; then
    improve_args+=("mix=$MIX")
fi
EXTRA=()
if [ -n "${LARGE_RAISE_WEIGHT:-}" ] && [ "$LARGE_RAISE_WEIGHT" != "1" ]; then
    EXTRA+=("large=$LARGE_RAISE_WEIGHT")
fi
if [ -n "${LARGE_RAISE_X8:-}" ] && [ "$LARGE_RAISE_X8" != "1" ]; then
    EXTRA+=("x8=$LARGE_RAISE_X8")
fi
if [ ${#EXTRA[@]} -gt 0 ]; then
    improve_args+=("${EXTRA[@]}")
fi

if [ "$EVAL_ONLY" = "1" ]; then
    echo "EVAL_ONLY=1: skipping svan.sim.improve" | tee "$IMPROVE_LOG"
else
    echo "Running: blood run --release svan.sim.improve.main -- ${improve_args[*]}"
    blood run --release svan.sim.improve.main -- "${improve_args[@]}" 2>&1 | tee "$IMPROVE_LOG"
fi

# 3. Evaluate candidate vs backup on unseen hands with svan.sim.forecast.
echo "Running: blood run --release svan.sim.forecast.main -- $HANDS $MODELS $BACKUP_DIR"
blood run --release svan.sim.forecast.main -- "$HANDS" "$MODELS" "$BACKUP_DIR" 2>&1 | tee "$FORECAST_LOG"

# 4. Optional svan.sim.truth evaluation when a decisions log is provided.
if [ -n "$DECISIONS" ]; then
    [ -f "$DECISIONS" ] || die "decisions log not found: $DECISIONS"
    read -r -a bot_arr <<< "$BOT_NAMES"
    echo "Running: blood run --release svan.sim.truth.main -- $HANDS $DECISIONS ${bot_arr[*]}"
    blood run --release svan.sim.truth.main -- "$HANDS" "$DECISIONS" "${bot_arr[@]}" 2>&1 | tee "$TRUTH_LOG"
fi

# 5. Write timestamped markdown summary report.
{
    echo "# Retrain Report ($TS)"
    echo
    echo "- Hands: \`$HANDS\`"
    echo "- Models dir: \`$MODELS\`"
    echo "- Backup dir: \`$BACKUP_DIR\` ($backed_up files)"
    echo "- Improve params: rounds=$ROUNDS, tables=$TABLES, passes=$PASSES${MIX:+, mix=$MIX}${LARGE_RAISE_WEIGHT:+, large=$LARGE_RAISE_WEIGHT}${LARGE_RAISE_X8:+, x8=$LARGE_RAISE_X8}"
    echo "- Eval only: \`$EVAL_ONLY\`"
    echo
    echo "## Net checksums (SHA-256)"
    echo
    echo '```'
    for f in "$MODELS"/*.net; do
        [ -f "$f" ] || continue
        sha256sum "$f"
    done
    echo '```'
    echo
    echo "## Improve (\`svan.sim.improve\`)"
    echo
    echo '```'
    cat "$IMPROVE_LOG"
    echo '```'
    echo
    echo "## Forecast on unseen hands (\`svan.sim.forecast\`: candidate vs backup)"
    echo
    echo "> Note: \`svan.sim.forecast\` evaluates \`policy.net\` (opponent model). Because \`svan.sim.improve\` updates \`own.net\`, pair this check with \`tools/play_check.sh\` before promoting a new \`own.net\`."
    echo
    echo '```'
    cat "$FORECAST_LOG"
    echo '```'
    if [ -n "$DECISIONS" ] && [ -f "$TRUTH_LOG" ]; then
        echo
        echo "## Live decision truth (\`svan.sim.truth\`)"
        echo
        echo '```'
        cat "$TRUTH_LOG"
        echo '```'
    fi
} > "$REPORT"

echo "Report written to: $REPORT"
echo "Backup saved in:   $BACKUP_DIR"
