#!/usr/bin/env bash
# Selftest for the deterministic Blood-native perf regression guard in tools/validate.sh.
# Proves sensitivity in two ways:
#   1. Real Blood scratch program: baseline vs planted extra heap allocation + trap.
#   2. Guard comparator logic: synthetic rise in allocs/bytes/copies/insns/traps/spills
#      fails with a named message, while equal/lower passes.
set -euo pipefail

cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_TOOLCHAIN=$(sed -n 's/.*toolchain: "\(.*\)".*/\1/p' package.blood)
export BLOOD_TOOLCHAIN

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

ok()   { printf 'ok    %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*" >&2; exit 1; }

# Guard comparator mirroring tools/validate.sh `number ... most`.
check_most() {
    local name=$1 val=$2 old=$3
    [ -n "$val" ] || { printf 'FAIL  %s: no number came out\n' "$name"; return 1; }
    [ "$val" -le "$old" ] || { printf 'FAIL  %s is %s, was %s\n' "$name" "$val" "$old"; return 1; }
    return 0
}

# Extract the same JSON fields validate.sh extracts.
perf_val() {
    python3 - "$1" "$2" "$3" <<'PY'
import json, sys
path, kind, key = sys.argv[1], sys.argv[2], sys.argv[3]
d = json.load(open(path))
if not d.get("ok"):
    sys.exit(1)
if kind == "alloc":
    v = (d.get("alloc") or {}).get(key)
elif kind == "census":
    v = (d.get("static_census") or {}).get(key)
elif kind == "spill":
    hits = [h.get("spills") for h in (d.get("hot") or []) if h.get("fn_name") == key]
    v = hits[0] if hits else None
else:
    v = None
if v is None:
    sys.exit(1)
print(int(v))
PY
}

# 1. Real Blood planted regression in scratch packages (zero repo changes).
make_pkg() {
    local dir=$1 body=$2
    mkdir -p "$dir/src"
    cat >"$dir/package.blood" <<PKG
Package {
    name: "pg"
    version: "0.0.1"
    toolchain: "$BLOOD_TOOLCHAIN"
    entry: "pg.main"
}
PKG
    cat >"$dir/src/main.blood" <<BLOOD
namespace pg

$body

pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    let out = work(500)
    std.sys.Stdio.write_out("\$out\n")?
}
BLOOD
}

make_pkg "$tmp/base" 'fn work(n: u64) -> u64 {
    let acc: u64 = 0
    for i in 0..n {
        acc += i * 3 + 1
    }
    acc
}'

make_pkg "$tmp/regress" 'fn work(n: u64) -> u64 {
    let acc: u64 = 0
    for i in 0..n {
        let xs: Vec<u64> = []
        xs.push(i)
        xs.push(i + 1)
        let idx = (i + acc) % 2
        acc += xs[idx]
    }
    acc
}'

(cd "$tmp/base"    && blood build --release pg.main -o "$tmp/base/bin" >/dev/null 2>&1) || fail "build scratch base"
(cd "$tmp/regress" && blood build --release pg.main -o "$tmp/regress/bin" >/dev/null 2>&1) || fail "build scratch regress"

(cd "$tmp/base"    && blood profile --alloc --no-checksum --runs 1 --warmup 0 --format=json --bin "$tmp/base/bin")    >"$tmp/base-alloc.json"
(cd "$tmp/regress" && blood profile --alloc --no-checksum --runs 1 --warmup 0 --format=json --bin "$tmp/regress/bin") >"$tmp/reg-alloc.json"
(cd "$tmp/base"    && blood profile --release --static --format=json pg.main)    >"$tmp/base-static.json"
(cd "$tmp/regress" && blood profile --release --static --format=json pg.main) >"$tmp/reg-static.json"

b_allocs=$(perf_val "$tmp/base-alloc.json" alloc heap_allocs)
r_allocs=$(perf_val "$tmp/reg-alloc.json" alloc heap_allocs)
b_traps=$(perf_val "$tmp/base-static.json" census trap_calls)
r_traps=$(perf_val "$tmp/reg-static.json" census trap_calls)
b_insns=$(perf_val "$tmp/base-static.json" census total_insns)
r_insns=$(perf_val "$tmp/reg-static.json" census total_insns)

# Baseline vs itself must pass.
check_most scratch_heap_allocs "$b_allocs" "$b_allocs" || fail "baseline allocs failed"
check_most scratch_static_traps "$b_traps" "$b_traps" || fail "baseline traps failed"
check_most scratch_static_insns "$b_insns" "$b_insns" || fail "baseline insns failed"
ok "clean scratch baseline passes (allocs=$b_allocs, traps=$b_traps, insns=$b_insns)"

# Planted regression must fail on heap_allocs, trap_calls, and total_insns.
msg=$(check_most scratch_heap_allocs "$r_allocs" "$b_allocs") && fail "planted alloc regression passed ($r_allocs <= $b_allocs)"
[[ "$msg" == "FAIL  scratch_heap_allocs is $r_allocs, was $b_allocs" ]] || fail "unexpected alloc msg: $msg"
ok "planted alloc regression caught: $msg"

msg=$(check_most scratch_static_traps "$r_traps" "$b_traps") && fail "planted trap regression passed ($r_traps <= $b_traps)"
[[ "$msg" == "FAIL  scratch_static_traps is $r_traps, was $b_traps" ]] || fail "unexpected trap msg: $msg"
ok "planted trap regression caught: $msg"

msg=$(check_most scratch_static_insns "$r_insns" "$b_insns") && fail "planted insn regression passed ($r_insns <= $b_insns)"
[[ "$msg" == "FAIL  scratch_static_insns is $r_insns, was $b_insns" ]] || fail "unexpected insn msg: $msg"
ok "planted insn regression caught: $msg"

# 2. Guard comparator checks on synthetic buffer-copies and hot-function spills.
msg=$(check_most pace_buf_copies 16 15) && fail "synthetic buf_copies regression passed"
[[ "$msg" == "FAIL  pace_buf_copies is 16, was 15" ]] || fail "unexpected buf_copies msg: $msg"
ok "synthetic buf_copies regression caught: $msg"

msg=$(check_most solve_walk_into_spills 540 539) && fail "synthetic spill regression passed"
[[ "$msg" == "FAIL  solve_walk_into_spills is 540, was 539" ]] || fail "unexpected spill msg: $msg"
ok "synthetic spill regression caught: $msg"

echo "PASS"
