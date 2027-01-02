#!/usr/bin/env -S python3 -I
"""Safe autonomous poker experiments: propose, pre-register, gate, prepare a PR branch; never auto-push.

  python3 -I tools/auto_experiment.py propose --truth truth.txt|truth.json [--knowledge known.json]
      [--repo-ledger docs/experiments/ledger.jsonl] --out DIR
  python3 -I tools/auto_experiment.py from-truth --input truth.txt --out truth.json
  python3 -I tools/auto_experiment.py commands DIR/manifest.json [--new SPEC] [--candidate DIR] --out PLAN
  python3 -I tools/auto_experiment.py run DIR/manifest.json [--plan PLAN] --train CMD --screen CMD
      --gate CMD --out REPORT [--ledger LEDGER] [--max-runtime S] [--pr-repo CLEAN_CLONE]
  python3 -I tools/auto_experiment.py lab-export --ledger LEDGER [--manifest-dir DIR] --out LAB.json
  python3 -I tools/auto_experiment.py status REPORT [--ledger LEDGER]
  python3 -I tools/auto_experiment.py report REPORT [--json]

propose reads the real svan.sim.truth report text and the real svan.sim.knowledge JSON (rows with
leaks), skips signals already tried or rejected in knowledge or the repo ledger (including knobs and
compare tokens named in failed hypotheses), and writes an immutable pre-registration (manifest.json)
with a fixed 95% paired bb/100 rule and fixed stage sizes (screen 3,000 tables, fresh confirm 10,000+).

commands maps candidate knobs to existing compare tokens and writes the real repo stage commands:
tools/play_check.sh for the screen and tools/play_check.sh or tools/candidate_check.sh (challenger
plus tools/championship.py) for the fresh gate, plus the tools/experiment.py open commands that must
run first; the gates themselves refuse to run without their verified repo manifest.

run executes the three stages in order without a shell, under a per-stage timeout and a total
--max-runtime budget, and evaluates each output against the pre-registered rules. It parses RESULT
JSON lines or the real play_check.sh/candidate_check.sh summary lines (worst run and field). Every
stage result, positive or negative, is appended to a ledger JSONL with the manifest SHA-256. On a
full pass it writes PROMOTE.md/PR.md and, with --pr-repo (a clean git clone), commits the sealed
repo manifest and evidence on a new local branch auto-exp/<id>. It never pushes, merges, deploys or
updates anything online.

The tool only writes inside the output directory given to it (and the --pr-repo branch), refuses
protected paths (models/, src/, docs/ inside this repo), never edits engine code, gates or
evaluators. Exit code: run is 0 only when all stages pass, 1 when an experiment ran and was rejected
(or the budget ran out), 2 when the manifest/commands/output path were refused.
"""
import argparse
import datetime
import hashlib
import json
import math
import os
import re
import shlex
import subprocess
import sys
import time

SCHEMA = "auto_experiment.v1"
MIN_SCREEN_TABLES = 3000
MIN_GATE_TABLES = 10000
CI = 0.95
PRIMARY_METRIC = {
    "name": "bb/100",
    "unit": "bb/100",
    "paired": True,
    "ci": CI,
    "direction": "higher_is_better",
    "worse_rule": "field ci95 high < 0",
}
DEFAULT_TIMEOUT = 3600
DEFAULT_MAX_RUNTIME = DEFAULT_TIMEOUT * 3
REPO_ROOT = os.path.realpath(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

TOKEN_MAP = {
    "EV_SIZE_ADJUST": "ev=1",
    "DYNAMIC_SIZE": "dyn=1",
    "SAFE_EXPLOIT": "exp=1",
    "DEVIATION": "dev=1",
    "POSITION_FLAG_FIX": "pos=1",
    "SURE_FOLD_SPREAD": "sure=1",
    "CLAMP_RAISE_MIN": "clamp=1",
    "LEAN_PUSH_LAYOUT_FIX": "lean=1",
    "VALUE_HEAD": "value=1",
    "OPP_V2": "oppv2=1",
    "EXPLOIT_CTRL": "xctrl=1",
}

AUTONOMY_LEVELS = {
    0: "observe",
    1: "research",
    2: "experiment",
    3: "prepare",
    4: "deploy",
}


def champion_fingerprint(champion_dir):
    """SHA-256 digest of all immutable champion artifacts (*.bnet, *.net, players.book)."""
    if not champion_dir:
        return None
    if not os.path.isdir(champion_dir):
        raise SystemExit(f"auto_experiment: --champion-dir not found: {champion_dir}")
    h = hashlib.sha256()
    count = 0
    for name in sorted(os.listdir(champion_dir)):
        if not (name.endswith(".bnet") or name.endswith(".net") or name == "players.book"):
            continue
        p = os.path.join(champion_dir, name)
        if not os.path.isfile(p):
            continue
        with open(p, "rb") as f:
            digest = hashlib.sha256(f.read()).hexdigest()
        h.update(f"{name}:{digest}\n".encode("utf-8"))
        count += 1
    if count == 0:
        raise SystemExit(f"auto_experiment: --champion-dir has no model artifacts: {champion_dir}")
    return h.hexdigest()


def stop_file_active(stop_file):
    return bool(stop_file and os.path.exists(stop_file))


def token_for_knob(knob):
    """Map a known candidate knob name to its svan.sim.compare build token, or None."""
    if not isinstance(knob, str):
        return None
    return TOKEN_MAP.get(knob.strip().upper())


def ledger_row_tokens(row):
    """Tokens of one repo ledger row: its ids, its prose and the compare tokens/knobs it names."""
    tokens = set()
    if not isinstance(row, dict):
        return tokens
    for key in ("id", "experiment_id", "manifest_hash", "hypothesis"):
        val = row.get(key)
        if isinstance(val, str) and val.strip():
            tokens.add(val.strip().lower())
    text = " ".join(str(row.get(k, "")) for k in ("id", "hypothesis", "stop", "result")).lower()
    for knob, tok in TOKEN_MAP.items():
        name = knob.lower()
        if tok in text or name in text or name.replace("_", " ") in text:
            tokens.add(name)
            tokens.add(tok)
    for m in re.finditer(r"\b[a-z][a-z0-9_]*=\d+\b", text):
        tokens.add(m.group(0))
    return tokens


def load_ledger_tokens(ledger_path):
    """Read docs/experiments/ledger.jsonl and return normalized IDs/knobs/tokens of prior experiments."""
    tokens = set()
    if not ledger_path or not os.path.isfile(ledger_path):
        return tokens
    with open(ledger_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            tokens |= ledger_row_tokens(row)
    return tokens


TRUTH_ROW_RE = re.compile(
    r"^\s*([^:]+?):\s*(\d+)\s+times,\s*said\s+([+-]?\d+(?:\.\d+)?),\s*came\s+"
    r"([+-]?\d+(?:\.\d+)?),\s*gap\s+([+-]?\d+(?:\.\d+)?)\s*(?:±|\+/-)\s*(\d+(?:\.\d+)?)"
)
RIVER_ROW_RE = re.compile(
    r"^\s*river calls that end the hand:\s*(\d+)\s+times,\s*chance said\s+"
    r"([+-]?\d+(?:\.\d+)?)%,\s*share won\s+([+-]?\d+(?:\.\d+)?)%\s*(?:±|\+/-)\s*(\d+(?:\.\d+)?)%"
)


def parse_truth_text(text):
    """Parse the real svan.sim.truth report into signal objects for normalize_signals.

    Rows look like: `before the flop, raise: 2308 times, said 39.4, came -205.5,
    gap -244.9 +/- 87.1  <-- clear`. The river line is in percent."""
    signals = []
    for line in text.splitlines():
        m = RIVER_ROW_RE.match(line)
        if m:
            n, said, won, half = int(m.group(1)), float(m.group(2)), float(m.group(3)), float(m.group(4))
            if half <= 0:
                continue
            gap = round(won - said, 4)
            signals.append({
                "id": "river-calls-end", "category": "leak", "metric": "chance_gap_pct",
                "value": gap, "target": 0.0, "ci95": [round(gap - half, 4), round(gap + half, 4)],
                "se": round(half / 1.96, 4), "samples": n,
                "label": "river calls that end the hand",
            })
            continue
        m = TRUTH_ROW_RE.match(line)
        if not m:
            continue
        label, n, gap, half = m.group(1).strip(), int(m.group(2)), float(m.group(5)), float(m.group(6))
        if half <= 0:
            continue
        signals.append({
            "id": slugify(label), "category": classify_category(None, label), "metric": "gap_chips",
            "value": gap, "target": 0.0, "ci95": [round(gap - half, 4), round(gap + half, 4)],
            "se": round(half / 1.96, 4), "samples": n, "label": label,
        })
    return signals


def knowledge_row_signals(data):
    """Real svan.sim.knowledge JSON (`rows` arrays) -> leak signals and tried tokens."""
    signals = []
    if not isinstance(data, dict) or not isinstance(data.get("rows"), list):
        return signals
    for row in data["rows"]:
        if not (isinstance(row, list) and len(row) >= 9):
            continue
        kind, count, said, got, gap_err, leak = row[0], row[1], row[3], row[4], row[6], row[8]
        if not isinstance(kind, str) or not kind.strip() or not isinstance(leak, str) or not leak.strip():
            continue
        if isinstance(gap_err, bool) or not isinstance(gap_err, (int, float)):
            continue
        if isinstance(said, bool) or not isinstance(said, (int, float)):
            continue
        if isinstance(got, bool) or not isinstance(got, (int, float)):
            continue
        gap = float(got) - float(said)
        sample = int(count) if isinstance(count, (int, float)) and not isinstance(count, bool) else 0
        signals.append({
            "id": slugify(kind), "category": classify_category(None, kind), "metric": "gap_chips",
            "value": round(gap, 4), "target": 0.0,
            "ci95": [round(gap - float(gap_err), 4), round(gap + float(gap_err), 4)],
            "se": round(float(gap_err) / 1.96, 4), "samples": sample,
            "label": kind, "leak": leak.strip(),
            "hypothesis": f"leak '{kind}' ({leak.strip()}) over {sample} decisions has gap {gap:+.1f} chips; "
                          f"test whether a candidate knob removes the leak without making any field worse.",
        })
    return signals

FORBIDDEN_COMMANDS = [
    (r"\bgit\s+push\b", "git push"),
    (r"\bgit\s+merge\b", "git merge"),
    (r"\bgh\s+pr\s+merge\b", "gh pr merge"),
    (r"\bgh\s+pr\s+create\b", "gh pr create"),
    (r"tools/(?:ship|publish)\.sh", "deploy script"),
    (r"\bdeploy/", "deploy directory"),
]


def now_iso(override=None):
    if override:
        return override
    epoch = os.environ.get("SOURCE_DATE_EPOCH")
    if epoch:
        try:
            dt = datetime.datetime.fromtimestamp(int(epoch), datetime.timezone.utc)
            return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        except ValueError:
            pass
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def git_commit(override=None):
    if override:
        return override
    try:
        p = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, timeout=10)
        if p.returncode == 0:
            return p.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        pass
    return "unknown"


def slugify(text):
    s = re.sub(r"[^a-zA-Z0-9]+", "-", str(text).strip().lower()).strip("-")
    return s or "signal"


def canonical_json(obj):
    return json.dumps(obj, sort_keys=True, indent=2, ensure_ascii=True) + "\n"


def guard_output(path):
    """Refuse to write into models/, src/ or docs/ anywhere (and the repo's protected trees)."""
    p = os.path.realpath(os.path.abspath(path))
    parts = {x.lower() for x in p.split(os.sep) if x}
    for protected in ("models", "src"):
        if protected in parts:
            raise SystemExit(f"auto_experiment: refusing output under protected path component {protected!r}: {path}")
    for protected in ("models", "src", "docs"):
        base = os.path.join(REPO_ROOT, protected)
        if p == base or p.startswith(base + os.sep):
            raise SystemExit(f"auto_experiment: refusing output inside repository {protected}/: {path}")
    return p


def write_text_guarded(path, text):
    guard_output(path)
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def load_json(path, label):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        raise SystemExit(f"auto_experiment: missing {label}: {path}")
    except json.JSONDecodeError as e:
        raise SystemExit(f"auto_experiment: invalid JSON in {label} {path}: {e}")


# --------------------------------------------------------------------------- propose

def classify_category(raw, ident):
    s = re.sub(r"[^a-z0-9]+", "_", f"{raw or ''} {ident or ''}".lower()).strip("_")
    if any(w in s for w in ("raise", "sizing", "size_ladder", "aggression")):
        return "raise"
    if any(w in s for w in ("missing", "broken", "regression", "bug")):
        return "missing_broken"
    if any(w in s for w in ("hand_cat", "hand_category", "category", "pocket", "suited", "hand")):
        return "hand_category"
    if "leak" in s:
        return "leak"
    return raw and re.sub(r"[^a-z0-9]+", "_", str(raw).lower()).strip("_") or "leak"


def knobs_for(category, ident, signal):
    slug = slugify(ident)
    if category == "raise":
        return ["EV_SIZE_ADJUST", "DYNAMIC_SIZE"]
    if category == "missing_broken":
        return [f"enable_fix:{slug}", f"repair_path:{slug}"]
    if category == "hand_category":
        name = signal.get("hand") or signal.get("name") or ident
        return [f"category_weight:{slugify(name)}", f"category_threshold:{slugify(name)}"]
    if category == "leak":
        return ["SAFE_EXPLOIT", "DEVIATION"]
    return [f"candidate_knob:{slug}"]


def normalize_signals(data):
    if isinstance(data, list):
        signals = data
    elif isinstance(data, dict):
        signals = data.get("signals")
        if signals is None:
            signals = data.get("truth")
        if signals is None:
            signals = data.get("items")
    else:
        signals = None
    if not isinstance(signals, list):
        raise SystemExit("auto_experiment: truth must be a list or an object with a 'signals' list")
    out, seen = [], set()
    for i, sig in enumerate(signals):
        if not isinstance(sig, dict):
            raise SystemExit(f"auto_experiment: signal #{i} is not an object")
        ident = sig.get("id") or sig.get("signal") or sig.get("name")
        if not ident:
            raise SystemExit(f"auto_experiment: signal #{i} has no id")
        ident = str(ident)
        if ident in seen:
            continue
        seen.add(ident)
        raw_cat = sig.get("category")
        category = classify_category(raw_cat, ident)
        value = sig.get("value", sig.get("residual", sig.get("gap")))
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise SystemExit(f"auto_experiment: signal {ident!r} needs numeric value/residual/gap")
        target = sig.get("target", 0)
        if isinstance(target, bool) or not isinstance(target, (int, float)):
            raise SystemExit(f"auto_experiment: signal {ident!r} target must be numeric")
        ci = sig.get("ci95", sig.get("ci"))
        if ci is not None:
            if not (isinstance(ci, list) and len(ci) == 2 and all(
                    isinstance(x, (int, float)) and not isinstance(x, bool) for x in ci) and ci[0] <= ci[1]):
                raise SystemExit(f"auto_experiment: signal {ident!r} ci95 must be [low, high]")
            ci = [float(ci[0]), float(ci[1])]
        elif isinstance(sig.get("se"), (int, float)) and not isinstance(sig.get("se"), bool) and sig["se"] > 0:
            ci = [float(value) - 1.96 * float(sig["se"]), float(value) + 1.96 * float(sig["se"])]
        else:
            ci = [float(value), float(value)]
        residual = round(float(value) - float(target), 6)
        half = max((ci[1] - ci[0]) / 2.0, 1e-6)
        score = round(abs(residual) / half, 6)
        samples = sig.get("samples", sig.get("n", 0))
        if isinstance(samples, bool) or not isinstance(samples, (int, float)):
            samples = 0
        knobs = knobs_for(category, ident, sig)
        statement = sig.get("hypothesis") or (
            f"{category} signal '{ident}' has residual {residual:+.3f} "
            f"(value {float(value):.3f}, target {float(target):.3f}); test whether "
            f"{', '.join(knobs)} removes it without making any field worse."
        )
        out.append({
            "id": ident,
            "category": category,
            "metric": sig.get("metric", "residual"),
            "value": float(value),
            "target": float(target),
            "residual": residual,
            "ci95": ci,
            "samples": samples,
            "score": score,
            "candidate_knobs": knobs,
            "hypothesis_statement": statement,
        })
    return out


def knowledge_tokens(data):
    """Return normalized tokens of signals/hypotheses/knobs already tried or rejected."""
    tokens = set()

    def add_value(v):
        if isinstance(v, str):
            tokens.add(v.strip().lower())
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            pass
        elif isinstance(v, list):
            for x in v:
                add_value(x)

    def add_item(item):
        if isinstance(item, str):
            add_value(item)
        elif isinstance(item, dict):
            for key in ("id", "signal", "signal_id", "name", "hypothesis", "hypothesis_id",
                        "knob", "knobs", "candidate", "statement"):
                if key in item:
                    if isinstance(item[key], list):
                        for x in item[key]:
                            add_value(x)
                    else:
                        add_value(item[key])

    if data is None:
        return tokens
    if isinstance(data, list):
        for item in data:
            add_item(item)
        return tokens
    if not isinstance(data, dict):
        raise SystemExit("auto_experiment: knowledge must be an object or list")
    for key in ("tried", "tested", "rejected", "failed", "tried_hypotheses",
                "rejected_hypotheses", "tried_knobs", "rejected_knobs", "known"):
        if key in data:
            val = data[key]
            if isinstance(val, list):
                for item in val:
                    add_item(item)
            elif isinstance(val, dict):
                for k in val:
                    add_item(k)
            else:
                add_item(val)
    return tokens


def candidate_is_tried(sig, tokens):
    if not tokens:
        return False
    for k in (sig["id"], f"{sig['category']}:{sig['id']}", sig["hypothesis_statement"]):
        if str(k).strip().lower() in tokens:
            return True
    knobs = sig.get("candidate_knobs") or []
    if not knobs:
        return False
    known = 0
    for knob in knobs:
        tok = token_for_knob(knob)
        if str(knob).strip().lower() in tokens or (tok and tok in tokens):
            known += 1
    return known == len(knobs)


def build_candidate(sig):
    slug = slugify(f"{sig['category']}-{sig['id']}")
    stable = {
        "hypothesis": {
            "id": sig["id"], "category": sig["category"], "statement": sig["hypothesis_statement"],
            "residual": sig["residual"], "value": sig["value"], "target": sig["target"],
            "ci95": sig["ci95"], "score": sig["score"], "samples": sig["samples"],
        },
        "candidate_knobs": sig["candidate_knobs"],
        "primary_metric": PRIMARY_METRIC,
    }
    digest = hashlib.sha256(canonical_json(stable).encode("utf-8")).hexdigest()[:8]
    return {
        "id": f"exp-{slug}-{digest}",
        "hypothesis": {
            "id": sig["id"],
            "category": sig["category"],
            "statement": sig["hypothesis_statement"],
            "signal": {
                "metric": sig["metric"], "value": sig["value"], "target": sig["target"],
                "residual": sig["residual"], "ci95": sig["ci95"], "samples": sig["samples"],
            },
            "score": sig["score"],
        },
        "candidate_knobs": list(sig["candidate_knobs"]),
    }


def make_stage_rules():
    return {
        "timeout_seconds_per_stage": DEFAULT_TIMEOUT,
        "train": {"must_exit_zero": True},
        "screen": {
            "min_tables": MIN_SCREEN_TABLES,
            "fresh": False,
            "proceed_if": {"ci95_low_gt": 0, "no_field_ci95_high_lt": 0},
        },
        "gate": {
            "min_tables": MIN_GATE_TABLES,
            "fresh": True,
            "promote_if": {"ci95_low_gt": 0, "no_field_ci95_high_lt": 0},
        },
    }


def load_truth(path):
    """Accept a normalized JSON signal fixture or raw svan.sim.truth report text."""
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    except FileNotFoundError:
        raise SystemExit(f"auto_experiment: missing truth: {path}")
    if text.lstrip()[:1] in ("{", "["):
        try:
            return normalize_signals(json.loads(text))
        except json.JSONDecodeError as e:
            raise SystemExit(f"auto_experiment: invalid JSON in truth {path}: {e}")
    signals = parse_truth_text(text)
    if not signals:
        raise SystemExit(f"auto_experiment: no signals found in truth report {path}")
    return normalize_signals(signals)


def load_knowledge(path):
    """Return (tried tokens, extra leak signals) from normalized or real svan.sim.knowledge JSON."""
    if not path:
        return set(), []
    data = load_json(path, "knowledge")
    return knowledge_tokens(data), knowledge_row_signals(data)


def compare_tokens_for(knobs):
    out = []
    for k in knobs or []:
        tok = token_for_knob(k)
        if tok and tok not in out:
            out.append(tok)
    return out


def cmd_propose(args):
    signals = load_truth(args.truth)
    tried, leak_signals = load_knowledge(args.knowledge)
    if leak_signals:
        known = {s["id"] for s in signals}
        extra = [s for s in normalize_signals({"signals": leak_signals}) if s["id"] not in known]
        signals = signals + extra
    tokens = set(tried)
    repo_ledger = getattr(args, "repo_ledger", None)
    if repo_ledger:
        tokens |= load_ledger_tokens(repo_ledger)
    ranked, skipped = [], []
    for sig in signals:
        if candidate_is_tried(sig, tokens):
            skipped.append({"id": sig["id"], "category": sig["category"],
                            "reason": "already tried or rejected in knowledge"})
            continue
        candidate = build_candidate(sig)
        candidate["_score"] = sig["score"]
        ranked.append(candidate)
    ranked.sort(key=lambda c: (-c["_score"], c["id"]))
    for c in ranked:
        c.pop("_score", None)
    if not ranked:
        raise SystemExit("auto_experiment: no untried signals in truth")
    timestamp = now_iso(args.timestamp)
    commit = git_commit(args.commit)
    top = ranked[0]
    manifest = {
        "schema": SCHEMA,
        "experiment_id": top["id"],
        "created_at": timestamp,
        "git_commit": commit,
        "requires_pr": True,
        "hypothesis": top["hypothesis"],
        "candidate_knobs": top["candidate_knobs"],
        "compare_tokens": compare_tokens_for(top["candidate_knobs"]),
        "primary_metric": dict(PRIMARY_METRIC),
        "stage_sizes": {
            "screen": {"tables": MIN_SCREEN_TABLES, "fresh": False},
            "confirm": {"tables": MIN_GATE_TABLES, "fresh": True},
        },
        "stages": ["train", "screen", "gate"],
        "stop_rules": make_stage_rules(),
        "ranked_candidates": [
            {"experiment_id": c["id"], "hypothesis": c["hypothesis"],
             "candidate_knobs": c["candidate_knobs"]} for c in ranked
        ],
        "skipped": skipped,
        "knowledge_considered": len(tokens),
    }
    out_dir = args.out
    guard_output(out_dir)
    os.makedirs(out_dir, exist_ok=True)
    manifest_path = os.path.join(out_dir, "manifest.json")
    candidates_path = os.path.join(out_dir, "candidates.json")
    write_text_guarded(manifest_path, canonical_json(manifest))
    write_text_guarded(candidates_path, canonical_json({
        "schema": SCHEMA, "created_at": timestamp, "git_commit": commit,
        "ranked": ranked, "skipped": skipped,
    }))
    print(f"proposed {manifest['experiment_id']} -> {manifest_path}")
    print(f"hypothesis: {manifest['hypothesis']['statement']}")
    print(f"candidate knobs: {', '.join(manifest['candidate_knobs'])}")
    print("requires_pr=true")
    return 0


# --------------------------------------------------------------------------- manifest rules

def _num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def validate_manifest(m):
    """Reject weakened or incomplete pre-registrations. Returns a list of errors."""
    errors = []
    if not isinstance(m, dict):
        return ["manifest is not a JSON object"]
    if m.get("schema") != SCHEMA:
        errors.append(f"schema must be {SCHEMA!r}")
    if m.get("requires_pr") is not True:
        errors.append("requires_pr must be true")
    pm = m.get("primary_metric")
    if not isinstance(pm, dict):
        errors.append("primary_metric missing")
    else:
        if pm.get("name") != "bb/100":
            errors.append("primary_metric.name must be 'bb/100'")
        if not _num(pm.get("ci")) or float(pm["ci"]) != CI:
            errors.append("primary_metric.ci must be 0.95")
        if pm.get("paired") is not True:
            errors.append("primary_metric.paired must be true")
        if pm.get("direction") != "higher_is_better":
            errors.append("primary_metric.direction must be higher_is_better")
    sizes = m.get("stage_sizes")
    if not isinstance(sizes, dict):
        errors.append("stage_sizes missing")
    else:
        sc = sizes.get("screen")
        if not isinstance(sc, dict) or not isinstance(sc.get("tables"), int) or isinstance(sc.get("tables"), bool):
            errors.append("stage_sizes.screen.tables missing")
        elif sc["tables"] < MIN_SCREEN_TABLES:
            errors.append(f"stage_sizes.screen.tables must be >= {MIN_SCREEN_TABLES}")
        cf = sizes.get("confirm")
        if not isinstance(cf, dict) or not isinstance(cf.get("tables"), int) or isinstance(cf.get("tables"), bool):
            errors.append("stage_sizes.confirm.tables missing")
        elif cf["tables"] < MIN_GATE_TABLES:
            errors.append(f"stage_sizes.confirm.tables must be >= {MIN_GATE_TABLES}")
        if not isinstance(cf, dict) or cf.get("fresh") is not True:
            errors.append("stage_sizes.confirm.fresh must be true")
    rules = m.get("stop_rules")
    if not isinstance(rules, dict):
        errors.append("stop_rules missing")
        return errors
    timeout = rules.get("timeout_seconds_per_stage")
    if not _num(timeout) or timeout <= 0:
        errors.append("stop_rules.timeout_seconds_per_stage must be positive")
    train = rules.get("train")
    if not isinstance(train, dict) or train.get("must_exit_zero") is not True:
        errors.append("stop_rules.train.must_exit_zero must be true")
    for stage, minimum, must_fresh in (("screen", MIN_SCREEN_TABLES, False), ("gate", MIN_GATE_TABLES, True)):
        r = rules.get(stage)
        if not isinstance(r, dict):
            errors.append(f"stop_rules.{stage} missing")
            continue
        mt = r.get("min_tables")
        if not isinstance(mt, int) or isinstance(mt, bool) or mt < minimum:
            errors.append(f"stop_rules.{stage}.min_tables must be >= {minimum}")
        if must_fresh and r.get("fresh") is not True:
            errors.append(f"stop_rules.{stage}.fresh must be true")
        cond = r.get("proceed_if", r.get("promote_if"))
        if not isinstance(cond, dict):
            errors.append(f"stop_rules.{stage} condition missing")
        else:
            if cond.get("ci95_low_gt") != 0:
                errors.append(f"stop_rules.{stage} ci95_low_gt must be 0")
            if cond.get("no_field_ci95_high_lt") != 0:
                errors.append(f"stop_rules.{stage} no_field_ci95_high_lt must be 0")
    return errors


def validate_command(command, stage):
    try:
        argv = shlex.split(command)
    except ValueError as e:
        raise SystemExit(f"auto_experiment: cannot parse --{stage} command: {e}")
    if not argv:
        raise SystemExit(f"auto_experiment: empty --{stage} command")
    joined = " ".join(argv).lower()
    for pattern, label in FORBIDDEN_COMMANDS:
        if re.search(pattern, joined):
            raise SystemExit(f"auto_experiment: refusing --{stage} command containing forbidden action ({label})")
    return argv


def repo_gate_plan(manifest, new_spec=None, old_spec="models", candidate=None,
                   train_cmd=None, sets=2):
    """Real repo stage commands: play_check.sh for the screen, play_check.sh or
    candidate_check.sh (challenger + championship) for the fresh confirm gate.

    The repo gates themselves refuse to run without a verified manifest in
    docs/experiments/manifests/; `preregister` prints the tools/experiment.py open commands."""
    eid = manifest["experiment_id"]
    tokens = manifest.get("compare_tokens") or compare_tokens_for(manifest.get("candidate_knobs"))
    if candidate:
        new = candidate
    elif new_spec:
        new = new_spec
    elif tokens:
        new = f"{old_spec},{','.join(tokens)}"
    else:
        raise SystemExit("auto_experiment: no compare token for these knobs; pass --new or --candidate")
    screen_tables = int(manifest.get("stage_sizes", {}).get("screen", {}).get("tables", MIN_SCREEN_TABLES))
    gate_tables = int(manifest.get("stage_sizes", {}).get("confirm", {}).get("tables", MIN_GATE_TABLES))
    screen_exp = f"{eid}-s"
    gate_exp = f"{eid}-g"
    screen = shlex.join([
        "env", f"EXPERIMENT={screen_exp}", f"TABLES={screen_tables}", "PARTS=1",
        "tools/play_check.sh", screen_exp, new, old_spec, "1",
    ])
    if candidate:
        gate = shlex.join([
            "env", f"EXPERIMENT={gate_exp}", f"TABLES={gate_tables}", "PARTS=1",
            "tools/candidate_check.sh", gate_exp, candidate, old_spec, str(sets), f"frozen-{gate_exp}",
        ])
    else:
        gate = shlex.join([
            "env", f"EXPERIMENT={gate_exp}", f"TABLES={gate_tables}", "PARTS=1",
            "tools/play_check.sh", gate_exp, new, old_spec, "1",
        ])
    hypothesis = manifest.get("hypothesis", {}).get("statement", eid)
    stop = (f"auto_experiment manifest {eid} at {manifest.get('created_at')}: "
            f"screen {screen_tables} tables then fresh gate {gate_tables} tables; "
            f"whole 95% CI > 0 and no field worse")
    open_args = ["--hypothesis", hypothesis, "--metric", "bb/100", "--tables"]
    preregister = [
        shlex.join(["python3", "-I", "tools/experiment.py", "open", screen_exp,
                    *open_args, str(screen_tables), "--alpha", "0.05", "--stop", stop, "--owner", "auto_experiment"]),
        shlex.join(["python3", "-I", "tools/experiment.py", "open", gate_exp,
                    *open_args, str(gate_tables), "--alpha", "0.05", "--stop", stop, "--owner", "auto_experiment"]),
    ]
    return {
        "schema": SCHEMA,
        "experiment_id": eid,
        "compare_tokens": tokens,
        "new_spec": new,
        "old_spec": old_spec,
        "screen_experiment": screen_exp,
        "gate_experiment": gate_exp,
        "train": train_cmd or "python3 -I -c pass",
        "screen": screen,
        "gate": gate,
        "preregister": preregister,
        "note": "run the preregister commands once before `run --plan`; play_check/candidate_check refuse unregistered gates",
    }


def subprocess_checked(argv, cwd=None, timeout=30):
    try:
        p = subprocess.run(argv, cwd=cwd, capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.SubprocessError) as e:
        return None, str(e)
    return p.returncode, (p.stdout or "") + (p.stderr or "")


def git_out(repo, *args):
    rc, txt = subprocess_checked(["git", "-C", repo, *args])
    if rc != 0:
        raise SystemExit(f"auto_experiment: git {' '.join(args)} failed: {txt.strip()}")
    return txt.strip()


def check_pr_repo(repo, branch):
    """A --pr-repo must be a clean git checkout where `branch` does not exist yet."""
    rc, _ = subprocess_checked(["git", "-C", repo, "rev-parse", "--is-inside-work-tree"])
    if rc != 0:
        return f"not a git work tree: {repo}"
    st_rc, st_txt = subprocess_checked(["git", "-C", repo, "status", "--porcelain"])
    if st_rc != 0:
        return f"cannot read git status: {st_txt.strip()}"
    if st_txt.strip():
        return f"git work tree is dirty: {repo}"
    existing, _ = subprocess_checked(["git", "-C", repo, "rev-parse", "--verify", "--quiet",
                                     f"refs/heads/{branch}"])
    if existing == 0:
        return f"branch already exists: {branch}"
    return None


def sealed_repo_manifest(manifest, report):
    """A docs/experiments/manifests/<id>.json in tools/experiment.py's sealed format."""
    body = {
        "alpha": 0.05,
        "git_commit": report.get("git_commit", manifest.get("git_commit", "unknown")),
        "hypothesis": manifest.get("hypothesis", {}).get("statement", manifest["experiment_id"]),
        "id": manifest["experiment_id"],
        "metric": "bb/100",
        "owner": "auto_experiment",
        "stop": (f"auto_experiment manifest created_at={manifest.get('created_at')}: "
                 f"screen {manifest['stage_sizes']['screen']['tables']} tables, fresh confirm "
                 f"{manifest['stage_sizes']['confirm']['tables']} tables; whole 95% CI > 0, no field worse"),
        "tables": int(manifest["stage_sizes"]["confirm"]["tables"]),
        "timestamp": manifest.get("created_at", ""),
    }
    raw = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    out = dict(body)
    out["hash"] = hashlib.sha256(raw).hexdigest()
    return out


def prepare_pr_branch(manifest, report, report_path, repo, evidence_text):
    """Commit the manifest, evidence and report on a new local branch. Never pushes or edits main."""
    eid = manifest["experiment_id"]
    branch = f"auto-exp/{eid}"
    orig = git_out(repo, "rev-parse", "--abbrev-ref", "HEAD")
    manifest_rel = f"docs/experiments/manifests/{eid}.json"
    evidence_rel = f"docs/experiments/evidence/{eid}.txt"
    report_rel = f"docs/experiments/evidence/{eid}-report.json"
    sealed = sealed_repo_manifest(manifest, report)
    files = {
        manifest_rel: canonical_json(sealed),
        evidence_rel: evidence_text,
        report_rel: canonical_json(report),
    }
    git_out(repo, "switch", "-c", branch)
    try:
        for rel, text in files.items():
            write_text_guarded(os.path.join(repo, rel), text)
        git_out(repo, "add", "--", *files.keys())
        rc, txt = subprocess_checked(["git", "-C", repo, "-c", "user.name=auto_experiment",
                                      "-c", "user.email=svanlabs-auto-experiment",
                                      "commit", "-m", f"exp: auto experiment {eid} passed gates"])
        if rc != 0:
            raise SystemExit(f"auto_experiment: git commit failed: {txt.strip()}")
        sha = git_out(repo, "rev-parse", "HEAD")
    finally:
        if orig and orig != "HEAD":
            subprocess_checked(["git", "-C", repo, "switch", orig])
    body = promote_text(manifest, report, report.get("ledger", "ledger.jsonl"))
    title = f"Promote {eid}: auto experiment passed both gates"
    return {
        "branch": branch, "base_branch": orig, "commit": sha, "repo": os.path.abspath(repo),
        "files": sorted(files), "pushed": False, "title": title,
        "body": body, "gh_command": f"git push origin {branch} && gh pr create --head {branch} --title {title!r} --body-file {report_path}.pr.md",
    }


# --------------------------------------------------------------------------- run

RUN_LINE_RE = re.compile(
    r"^run\s+(\d+),\s*([^:]+):\s*([+-]?\d+(?:\.\d+)?)\s*chips a table,\s*"
    r"([+-]?\d+(?:\.\d+)?)\s*to\s*([+-]?\d+(?:\.\d+)?),\s*(\d+)\s*tables",
    re.M,
)


def worst_interval(rows):
    """The row with the lowest ci95 lower bound (ties: lowest mean)."""
    return min(rows, key=lambda r: (r["ci95"][0], r["bb100"]))


def parse_gate_text(text):
    """Parse real svan.sim.compare / play_check.sh / candidate_check.sh summary lines.

    Every `run N, FIELD: ... chips a table, low to high, T tables` line is kept; the reported
    primary result is the worst `all` run, and each named field is its worst run, so a pass needs
    both runs and every field to pass their whole 95% interval."""
    rows = {}
    for m in RUN_LINE_RE.finditer(text):
        run, field = int(m.group(1)), m.group(2).strip()
        rec = {
            "bb100": float(m.group(3)),
            "ci95": [float(m.group(4)), float(m.group(5))],
            "tables": int(m.group(6)),
        }
        rows.setdefault(field, []).append(rec)
    if rows and "all" in rows:
        alls = rows.pop("all")
        worst = worst_interval(alls)
        fields = {"overall": {"bb100": worst["bb100"], "ci95": list(worst["ci95"])}}
        for name in sorted(rows):
            f = worst_interval(rows[name])
            fields[name] = {"bb100": f["bb100"], "ci95": list(f["ci95"])}
        return {
            "bb100": worst["bb100"],
            "ci95": list(worst["ci95"]),
            "tables": min(r["tables"] for r in alls),
            "fresh": True,
            "fields": fields,
        }
    m = re.search(
        r"A minus B over (\d+) tables:\s*([+-]?\d+(?:\.\d+)?)\s*chips a table,\s*95%\s*interval\s*([+-]?\d+(?:\.\d+)?)\s*to\s*([+-]?\d+(?:\.\d+)?)",
        text,
    )
    if m:
        tables, mean, lo, hi = int(m.group(1)), float(m.group(2)), float(m.group(3)), float(m.group(4))
        return {
            "bb100": mean,
            "ci95": [lo, hi],
            "tables": tables,
            "fresh": True,
            "fields": {"overall": {"bb100": mean, "ci95": [lo, hi]}},
        }
    return None


def parse_output(text):
    """Find the last JSON result object and any explicit RESULT: PASS/FAIL marker.
    Falls back to real svan.sim.compare / play_check.sh summary lines when no JSON is present."""
    data, verdict = None, None
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        m = re.match(r"^RESULT:\s*(PASS|FAIL)\b", line, re.I)
        if m:
            verdict = m.group(1).upper()
            continue
        cand = line[7:].strip() if line.startswith("RESULT ") else line
        if cand.startswith("{") and cand.endswith("}"):
            try:
                obj = json.loads(cand)
            except json.JSONDecodeError:
                continue
            if isinstance(obj, dict):
                data = obj
                v = obj.get("verdict")
                if isinstance(v, str) and v.strip().upper() in ("PASS", "FAIL"):
                    verdict = v.strip().upper()
    if data is None:
        data = parse_gate_text(text)
    return data, verdict


def evaluate_metric_stage(stage, result, verdict, returncode, rules):
    reasons = []
    if returncode != 0:
        reasons.append(f"exit code {returncode}")
    if verdict == "FAIL":
        reasons.append("output declared FAIL")
    if not isinstance(result, dict):
        reasons.append("missing RESULT JSON metrics")
        return False, reasons
    bb = result.get("bb100")
    if not _num(bb):
        reasons.append("missing numeric bb100")
    ci = result.get("ci95")
    if not (isinstance(ci, list) and len(ci) == 2 and all(_num(x) for x in ci)):
        reasons.append("missing ci95 [low, high]")
    elif ci[0] > ci[1]:
        reasons.append("ci95 low > high")
    elif ci[0] <= 0:
        reasons.append(f"ci95 low {ci[0]} <= 0")
    tables = result.get("tables")
    min_tables = rules["min_tables"]
    if not isinstance(tables, int) or isinstance(tables, bool):
        reasons.append("missing integer tables")
    elif tables < min_tables:
        reasons.append(f"tables {tables} < pre-registered minimum {min_tables}")
    if rules.get("fresh") is True and result.get("fresh") is not True:
        reasons.append("confirm stage requires fresh=true tables")
    fields = result.get("fields", {})
    if not isinstance(fields, dict):
        reasons.append("fields must be an object")
    else:
        for name in sorted(fields):
            f = fields[name]
            fci = f.get("ci95") if isinstance(f, dict) else None
            if not (isinstance(fci, list) and len(fci) == 2 and all(_num(x) for x in fci)):
                reasons.append(f"field {name} missing ci95")
                continue
            if fci[0] > fci[1]:
                reasons.append(f"field {name} ci95 low > high")
            elif fci[1] < 0:
                reasons.append(f"field {name} worse: ci95 high {fci[1]} < 0")
    return (len(reasons) == 0), reasons


def evaluate_train(result, verdict, returncode):
    reasons = []
    if returncode != 0:
        reasons.append(f"exit code {returncode}")
    if verdict == "FAIL":
        reasons.append("output declared FAIL")
    if isinstance(result, dict) and isinstance(result.get("verdict"), str) and result["verdict"].upper() == "FAIL":
        reasons.append("result verdict FAIL")
    return (len(reasons) == 0), reasons


def run_stage_command(argv, timeout):
    started = time.monotonic()
    timed_out = False
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, shell=False)
        output = (p.stdout or "") + (p.stderr or "")
        returncode = p.returncode
    except subprocess.TimeoutExpired as e:
        timed_out = True
        out = e.stdout or ""
        err = e.stderr or ""
        if isinstance(out, bytes):
            out = out.decode("utf-8", "replace")
        if isinstance(err, bytes):
            err = err.decode("utf-8", "replace")
        output = out + err
        returncode = None
    except OSError as e:
        output = str(e)
        returncode = 127
    duration = round(time.monotonic() - started, 4)
    return output, returncode, timed_out, duration


def append_ledger(path, record):
    guard_output(path)
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(record, sort_keys=True) + "\n")


def stage_record(stage, passed, reasons, returncode, timed_out, duration, output, result=None):
    rec = {
        "stage": stage,
        "passed": bool(passed),
        "reasons": reasons,
        "returncode": returncode,
        "timed_out": timed_out,
        "duration_s": duration,
        "output_tail": output[-2000:],
    }
    if isinstance(result, dict):
        for key in ("bb100", "ci95", "tables", "fresh", "fields"):
            if key in result:
                rec[key] = result[key]
    return rec


def promote_text(manifest, report, ledger_path):
    stages = report["stages"]
    lines = [
        f"# PROMOTE recommendation: {manifest['experiment_id']}",
        "",
        "Status: all pre-registered stages passed.",
        "",
        "This file is a recommendation and draft PR text only. tools/auto_experiment.py did NOT edit",
        "models/, engine code, gates or evaluators, and did NOT push, merge, deploy or update anything",
        "online. A human must open and review the PR (`requires_pr=true`).",
        "",
        "## Draft PR",
        "",
        f"Title: Promote experiment {manifest['experiment_id']}",
        "",
        "Body:",
        "",
        f"- Hypothesis ({manifest['hypothesis']['category']}): {manifest['hypothesis']['statement']}",
        f"- Candidate knobs: {', '.join(manifest['candidate_knobs'])}",
        f"- Pre-registration: created_at={manifest['created_at']}, git_commit={manifest['git_commit']}, requires_pr=true",
        f"- Primary metric: paired bb/100, 95% CI, higher is better; no field with ci95 high < 0 allowed.",
        "",
        "Evidence:",
    ]
    for stage in ("train", "screen", "gate"):
        st = stages.get(stage, {})
        if stage == "train":
            lines.append(f"- train: PASS (returncode {st.get('returncode')})")
        else:
            lines.append(
                f"- {stage}: PASS (tables={st.get('tables')}, fresh={st.get('fresh')}, "
                f"bb/100={st.get('bb100')}, ci95={st.get('ci95')})"
            )
    mapped_tokens = [t for k in manifest.get("candidate_knobs", []) for t in [token_for_knob(k)] if t]
    lines += [
        f"- Ledger: {ledger_path}",
        f"- Compare tokens: {', '.join(mapped_tokens) if mapped_tokens else 'none (custom model candidate)'}",
        "",
        "Suggested human PR command (never run automatically):",
        f"  gh pr create --title \"Promote {manifest['experiment_id']}\" --body \"See {report.get('manifest')} and ledger.\"",
        "",
        "Review checklist:",
        "- [ ] Confirm the manifest was pre-registered before the runs.",
        "- [ ] Apply candidate knobs through a normal reviewed PR; keep gates and evaluators untouched.",
        "- [ ] Re-run the repository's standard gates before merging; deploy via normal signed updater canary.",
        "- [ ] Never auto-merge or live-deploy from the experiment loop.",
        "",
    ]
    return "\n".join(lines)


def write_report(path, report):
    write_text_guarded(path, canonical_json(report))


def cmd_run(args):
    manifest_path = args.manifest
    manifest = load_json(manifest_path, "manifest")
    errors = validate_manifest(manifest)
    if errors:
        for e in errors:
            print(f"auto_experiment: refused manifest: {e}", file=sys.stderr)
        return 2
    plan = load_json(args.plan, "plan") if getattr(args, "plan", None) else None

    report_path = args.out
    guard_output(report_path)
    report_dir = os.path.dirname(os.path.abspath(report_path))
    ledger_path = args.ledger or os.path.join(report_dir, "auto_experiment_ledger.jsonl")
    guard_output(ledger_path)
    promote_path = os.path.join(report_dir, "PROMOTE.md")
    pr_path = os.path.join(report_dir, "PR.md")
    guard_output(promote_path)
    guard_output(pr_path)

    commands = {}
    for stage in ("train", "screen", "gate"):
        cmd = getattr(args, stage) or (plan.get(stage) if isinstance(plan, dict) else None)
        if not cmd:
            print(f"auto_experiment: missing --{stage} command (or --plan)", file=sys.stderr)
            return 2
        try:
            commands[stage] = validate_command(cmd, stage)
        except SystemExit as e:
            print(str(e), file=sys.stderr)
            return 2

    rules = manifest["stop_rules"]
    timeout = float(rules["timeout_seconds_per_stage"])
    max_runtime = float(getattr(args, "max_runtime", None) or DEFAULT_MAX_RUNTIME)
    if max_runtime <= 0:
        print("auto_experiment: --max-runtime must be positive", file=sys.stderr)
        return 2
    experiment_id = manifest.get("experiment_id", "unknown")
    commit = manifest.get("git_commit", "unknown")
    branch_name = f"auto-exp/{experiment_id}"
    pr_repo = getattr(args, "pr_repo", None)
    autonomy_level = getattr(args, "autonomy_level", None)
    if autonomy_level is None:
        autonomy_level = 3 if pr_repo else 2
    if autonomy_level not in AUTONOMY_LEVELS:
        print(f"auto_experiment: invalid --autonomy-level {autonomy_level} (use 0..3)", file=sys.stderr)
        return 2
    if autonomy_level >= 4:
        print("auto_experiment: refused --autonomy-level 4 (deploy): production deployment requires explicit human approval and promote-check", file=sys.stderr)
        return 2
    if autonomy_level < 2:
        print(f"auto_experiment: refused --autonomy-level {autonomy_level} ({AUTONOMY_LEVELS[autonomy_level]}): stage execution requires level >= 2", file=sys.stderr)
        return 2
    if pr_repo and autonomy_level < 3:
        print("auto_experiment: refused --pr-repo at autonomy level < 3 (prepare)", file=sys.stderr)
        return 2
    stop_file = getattr(args, "stop_file", None) or os.environ.get("SVAN_AUTO_EXP_STOP_FILE")
    champion_dir = getattr(args, "champion_dir", None)
    champion_before = champion_fingerprint(champion_dir) if champion_dir else None
    if pr_repo:
        problem = check_pr_repo(pr_repo, branch_name)
        if problem:
            print(f"auto_experiment: refused --pr-repo: {problem}", file=sys.stderr)
            return 2
    with open(manifest_path, "rb") as f:
        manifest_sha256 = hashlib.sha256(f.read()).hexdigest()
    run_started = time.monotonic()
    ledger_path_abs = os.path.abspath(ledger_path)

    def ledger(rec):
        rec = dict(rec)
        rec["ts"] = now_iso()
        rec["experiment_id"] = experiment_id
        rec["git_commit"] = commit
        rec["manifest_sha256"] = manifest_sha256
        append_ledger(ledger_path_abs, rec)

    report = {
        "schema": SCHEMA,
        "experiment_id": experiment_id,
        "created_at": now_iso(),
        "manifest": os.path.abspath(manifest_path),
        "manifest_sha256": manifest_sha256,
        "manifest_schema": manifest.get("schema"),
        "requires_pr": True,
        "hypothesis": manifest.get("hypothesis"),
        "candidate_knobs": manifest.get("candidate_knobs"),
        "compare_tokens": manifest.get("compare_tokens") or compare_tokens_for(manifest.get("candidate_knobs")),
        "max_runtime_s": max_runtime,
        "autonomy_level": autonomy_level,
        "autonomy_name": AUTONOMY_LEVELS[autonomy_level],
        "champion_sha256": champion_before,
        "status": "running",
        "promoted": False,
        "recommendation": "DO_NOT_PROMOTE",
        "stages": {},
        "ledger": ledger_path_abs,
    }

    def finish(status, promoted, returncode):
        report["status"] = status
        report["promoted"] = promoted
        report["recommendation"] = "PROMOTE" if promoted else "DO_NOT_PROMOTE"
        report["finished_at"] = now_iso()
        if promoted:
            write_text_guarded(promote_path, promote_text(manifest, report, ledger_path_abs))
            report["promote_file"] = promote_path
            write_text_guarded(pr_path, f"# Promote {experiment_id}\n\n" + promote_text(
                manifest, report, ledger_path_abs) + f"\nLocal branch: {branch_name} (commit and push to open the PR)\n")
            report["pr_file"] = pr_path
            if pr_repo:
                info = prepare_pr_branch(manifest, report, report_path, pr_repo,
                                         promote_text(manifest, report, ledger_path_abs))
                report["pr"] = {k: info[k] for k in (
                    "branch", "base_branch", "commit", "repo", "files", "pushed", "title", "gh_command")}
                write_text_guarded(pr_path, f"# {info['title']}\n\n{info['body']}\n"
                                   f"Branch: {info['branch']} at {info['commit']} in {info['repo']} (not pushed)\n"
                                   f"Open the PR: {info['gh_command']}\n")
        write_report(report_path, report)
        ledger({"stage": "decision", "passed": promoted, "status": status,
                "recommendation": report["recommendation"], "reasons": [] if promoted else [status],
                "manifest": report["manifest"], "report": os.path.abspath(report_path),
                "hypothesis": manifest.get("hypothesis", {}).get("statement", ""),
                "candidate_knobs": manifest.get("candidate_knobs", []),
                "compare_tokens": report["compare_tokens"]})
        print(f"{experiment_id}: {status} (promoted={str(promoted).lower()})")
        print(f"report: {report_path}")
        print(f"ledger: {ledger_path_abs}")
        return returncode

    budget_hit = False
    for stage in ("train", "screen", "gate"):
        if stop_file_active(stop_file):
            return finish("emergency_stopped", False, 1)
        left = max_runtime - (time.monotonic() - run_started)
        if left <= 0:
            return finish("budget_exceeded", False, 1)
        stage_timeout = min(timeout, left)
        out, rc, timed_out, dur = run_stage_command(commands[stage], stage_timeout)
        if champion_dir:
            try:
                champion_now = champion_fingerprint(champion_dir)
            except SystemExit:
                champion_now = None
            if champion_now != champion_before:
                rec = stage_record(stage, False, ["immutable champion artifacts modified during stage"], rc, timed_out, dur, out, None)
                report["stages"][stage] = rec
                ledger(rec)
                return finish("champion_tampered", False, 2)
        result, verdict = parse_output(out)
        if stage == "train":
            passed, reasons = evaluate_train(result, verdict, rc)
        else:
            passed, reasons = evaluate_metric_stage(stage, result, verdict, rc, rules[stage])
        budget_hit = timed_out and stage_timeout < timeout
        if timed_out:
            passed = False
            reasons = reasons + [f"budget exceeded after {max_runtime}s" if budget_hit else f"timeout after {timeout}s"]
        rec = stage_record(stage, passed, reasons, rc, timed_out, dur, out, result)
        report["stages"][stage] = rec
        ledger(rec)
        write_report(report_path, report)
        if not passed:
            return finish("budget_exceeded" if budget_hit else f"stopped_at_{stage}", False, 1)
    return finish("passed", True, 0)


# --------------------------------------------------------------------------- status / report

def load_report_file(path):
    report = load_json(path, "report")
    if not isinstance(report, dict):
        raise SystemExit("auto_experiment: report is not a JSON object")
    return report


def summary_lines(report, ledger_path=None):
    lines = [
        f"experiment: {report.get('experiment_id', 'unknown')}",
        f"status: {report.get('status', 'unknown')}",
        f"promoted: {str(bool(report.get('promoted'))).lower()}",
        f"recommendation: {report.get('recommendation', 'DO_NOT_PROMOTE')}",
        f"requires_pr: true",
    ]
    for stage in ("train", "screen", "gate"):
        st = (report.get("stages") or {}).get(stage)
        if not st:
            lines.append(f"{stage}: not run")
            continue
        detail = ""
        if "tables" in st:
            detail = f" (tables={st.get('tables')}, bb/100={st.get('bb100')}, ci95={st.get('ci95')}, fresh={st.get('fresh')})"
        elif st.get("returncode") is not None:
            detail = f" (returncode={st.get('returncode')})"
        reasons = st.get("reasons") or []
        why = "" if not reasons else " - " + "; ".join(str(r) for r in reasons)
        lines.append(f"{stage}: {'PASS' if st.get('passed') else 'FAIL'}{detail}{why}")
    ledger_path = ledger_path or report.get("ledger")
    if ledger_path and os.path.isfile(ledger_path):
        lines.append(f"ledger: {ledger_path}")
    else:
        lines.append(f"ledger: {ledger_path or 'unknown'}")
    if report.get("promote_file"):
        lines.append(f"promote: {report['promote_file']}")
    return lines


def ledger_summary(path):
    counts = {}
    total = 0
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except json.JSONDecodeError:
                    continue
                total += 1
                key = f"{rec.get('stage', '?')}:{'pass' if rec.get('passed') else 'fail'}"
                counts[key] = counts.get(key, 0) + 1
    except FileNotFoundError:
        return None, {}
    return total, counts


def cmd_status(args):
    report = load_report_file(args.report)
    for line in summary_lines(report, args.ledger):
        print(line)
    ledger_path = args.ledger or report.get("ledger")
    if ledger_path:
        total, counts = ledger_summary(ledger_path)
        if total is not None:
            print(f"ledger_records: {total}")
            for key in sorted(counts):
                print(f"  {key}: {counts[key]}")
    return 0


def cmd_report(args):
    report = load_report_file(args.report)
    if args.json:
        print(canonical_json(report), end="")
    else:
        for line in summary_lines(report):
            print(line)
    return 0


def cmd_from_truth(args):
    """Parse a raw svan.sim.truth report into a truth.json fixture for propose."""
    try:
        with open(args.input, encoding="utf-8") as f:
            text = f.read()
    except FileNotFoundError:
        raise SystemExit(f"auto_experiment: missing truth text file: {args.input}")
    signals = parse_truth_text(text)
    write_text_guarded(args.out, canonical_json({"schema": SCHEMA, "signals": signals}))
    print(f"parsed {len(signals)} signals -> {args.out}")
    return 0


def stage_result_text(rec):
    if rec.get("stage") == "train":
        return f"train {'PASS' if rec.get('passed') else 'FAIL'}"
    verdict = "PASS" if rec.get("passed") else "FAIL"
    if "bb100" in rec:
        ci = rec.get("ci95") or [None, None]
        return f"{rec.get('stage')} {verdict}: {rec.get('bb100')} bb/100 [{ci[0]}, {ci[1]}], {rec.get('tables')} tables"
    return f"{rec.get('stage')} {verdict}"


def lab_entry_for(eid, manifest=None, manifest_path=None):
    """One Lab/Fixes row with status queued|running|passed|failed and links."""
    entry = {
        "id": eid, "name": eid, "status": "queued", "stage": "queued", "passed": False,
        "updated_at": "", "date": "", "git_commit": "unknown",
        "idea": "", "test": "auto experiment; queued", "result": "queued", "verdict": "unproven",
        "note": "", "stages": {}, "links": {},
    }
    if isinstance(manifest, dict):
        h = manifest.get("hypothesis")
        entry["idea"] = h.get("statement", "") if isinstance(h, dict) else str(h or eid)
        sizes = manifest.get("stage_sizes", {})
        entry["test"] = (f"auto experiment; knobs: {', '.join(manifest.get('candidate_knobs', []))}; "
                         f"screen {sizes.get('screen', {}).get('tables', '?')} tables, fresh confirm "
                         f"{sizes.get('confirm', {}).get('tables', '?')} tables")
        entry["date"] = str(manifest.get("created_at", ""))[:10]
        entry["git_commit"] = manifest.get("git_commit", "unknown")
    if manifest_path:
        entry["links"]["manifest"] = manifest_path
    return entry


def ledger_records(path):
    out = []
    if not path or not os.path.isfile(path):
        return out
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(rec, dict):
                out.append(rec)
    return out


def load_manifests(path):
    """Read auto_experiment manifests from a file or a directory of manifest.json / *.json files."""
    found = {}
    if not path:
        return found
    candidates = []
    if os.path.isfile(path):
        candidates = [path]
    elif os.path.isdir(path):
        for name in sorted(os.listdir(path)):
            p = os.path.join(path, name)
            if os.path.isfile(p) and name.endswith(".json"):
                candidates.append(p)
            elif os.path.isfile(os.path.join(p, "manifest.json")):
                candidates.append(os.path.join(p, "manifest.json"))
    for p in candidates:
        try:
            with open(p, encoding="utf-8") as f:
                m = json.load(f)
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(m, dict) and m.get("schema") == SCHEMA and isinstance(m.get("experiment_id"), str):
            found[m["experiment_id"]] = (m, os.path.abspath(p))
    return found


def apply_lab_record(entry, rec):
    entry["updated_at"] = rec.get("ts", entry["updated_at"])
    entry["date"] = entry["date"] or str(rec.get("ts", ""))[:10]
    entry["git_commit"] = rec.get("git_commit", entry["git_commit"])
    if rec.get("hypothesis"):
        entry["idea"] = rec["hypothesis"]
    if rec.get("manifest"):
        entry["links"]["manifest"] = rec["manifest"]
    if rec.get("report"):
        entry["links"]["report"] = rec["report"]
    st = rec.get("stage", "unknown")
    if st == "decision":
        entry["stage"] = "decision"
        entry["passed"] = bool(rec.get("passed"))
        entry["status"] = "passed" if entry["passed"] else "failed"
        entry["verdict"] = "kept" if entry["passed"] else "dropped"
    elif st in ("train", "screen", "gate"):
        entry["stage"] = st
        stage_rec = {"stage": st, "passed": bool(rec.get("passed"))}
        for k in ("bb100", "ci95", "tables"):
            if rec.get(k) is not None:
                stage_rec[k] = rec.get(k)
        entry["stages"][st] = stage_rec
        if not rec.get("passed"):
            entry["status"], entry["verdict"] = "failed", "dropped"
        elif entry["status"] != "failed":
            entry["status"], entry["verdict"] = "running", "unproven"
    if entry["stages"]:
        entry["result"] = "; ".join(stage_result_text(r) for r in entry["stages"].values())
    elif st == "decision":
        entry["result"] = entry["status"]


def cmd_lab_export(args):
    """Export auto_experiment ledger rows (and queued manifests) as Lab/Fixes JSON entries."""
    guard_output(args.out)
    manifests = load_manifests(getattr(args, "manifest_dir", None))
    latest = {}
    for rec in ledger_records(args.ledger):
        eid = rec.get("experiment_id") or "unknown"
        manifest, mpath = manifests.get(eid, (None, None))
        if eid not in latest:
            latest[eid] = lab_entry_for(eid, manifest, mpath)
        apply_lab_record(latest[eid], rec)
    for eid, (manifest, mpath) in sorted(manifests.items()):
        if eid not in latest:
            latest[eid] = lab_entry_for(eid, manifest, mpath)
    for entry in latest.values():
        entry["note"] = "; ".join(f"{k}: {v}" for k, v in sorted(entry["links"].items()) if v)
    rows = sorted(latest.values(), key=lambda x: (x["updated_at"], x["date"], x["id"]), reverse=True)
    write_text_guarded(args.out, canonical_json({"schema": SCHEMA, "experiments": rows}))
    print(f"exported {len(rows)} experiments -> {args.out}")
    return 0


def cmd_commands(args):
    manifest = load_json(args.manifest, "manifest")
    errors = validate_manifest(manifest)
    if errors:
        for e in errors:
            print(f"auto_experiment: refused manifest: {e}", file=sys.stderr)
        return 2
    plan = repo_gate_plan(manifest, new_spec=args.new, old_spec=args.old,
                          candidate=args.candidate, train_cmd=args.train, sets=args.sets)
    if args.out:
        write_text_guarded(args.out, canonical_json(plan))
    else:
        sys.stdout.write(canonical_json(plan))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(prog="auto_experiment.py", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("propose", help="rank signals and write a pre-registered manifest")
    p.add_argument("--truth", required=True, help="truth/signal fixture JSON")
    p.add_argument("--knowledge", help="knowledge JSON of tried/rejected signals or knobs")
    p.add_argument("--repo-ledger", help="optional docs/experiments/ledger.jsonl for dedup")
    p.add_argument("--out", required=True, help="directory for manifest.json and candidates.json")
    p.add_argument("--timestamp", help="fixed timestamp (default: now or SOURCE_DATE_EPOCH)")
    p.add_argument("--commit", help="fixed git commit (default: git rev-parse HEAD)")
    p.set_defaults(func=cmd_propose)

    ft = sub.add_parser("from-truth", help="parse svan.sim.truth text output into truth.json")
    ft.add_argument("--input", required=True, help="raw truth report text file")
    ft.add_argument("--out", required=True, help="output truth.json path")
    ft.set_defaults(func=cmd_from_truth)

    le = sub.add_parser("lab-export", help="export experiment ledger rows as Lab JSON")
    le.add_argument("--ledger", required=True, help="auto_experiment ledger JSONL path")
    le.add_argument("--manifest-dir", help="optional manifest file or directory to list queued experiments")
    le.add_argument("--out", required=True, help="output Lab JSON path")
    le.set_defaults(func=cmd_lab_export)

    c = sub.add_parser("commands", help="build real repo play_check/candidate_check stage commands")
    c.add_argument("manifest", help="pre-registered manifest.json")
    c.add_argument("--new", help="compare candidate spec (default: models,<tokens>)")
    c.add_argument("--old", default="models", help="compare incumbent spec (default: models)")
    c.add_argument("--candidate", help="candidate model folder for candidate_check.sh + championship")
    c.add_argument("--train", help="training command (default: no-op)")
    c.add_argument("--sets", type=int, default=2, help="championship sets for candidate_check.sh")
    c.add_argument("--out", help="write plan JSON here instead of stdout")
    c.set_defaults(func=cmd_commands)

    r = sub.add_parser("run", help="execute train, screen and gate against a manifest")
    r.add_argument("manifest", help="pre-registered manifest.json")
    r.add_argument("--train", help="training command (must exit 0)")
    r.add_argument("--screen", help="3,000-table screen command")
    r.add_argument("--gate", help="fresh 10,000+ table confirm command")
    r.add_argument("--plan", help="plan JSON from `commands` providing missing stage commands")
    r.add_argument("--out", required=True, help="report JSON path")
    r.add_argument("--ledger", help="ledger JSONL path (default: next to report)")
    r.add_argument("--max-runtime", type=float, help="total wall-clock budget in seconds")
    r.add_argument("--pr-repo", help="clean git checkout where a pass commits a ready PR branch")
    r.add_argument("--autonomy-level", type=int, help="autonomy level 0..3 (2=experiment, 3=prepare; 4=deploy always refused)")
    r.add_argument("--stop-file", help="emergency-stop kill-switch path checked before each stage")
    r.add_argument("--champion-dir", help="immutable champion model directory verified via SHA-256 before and after every stage")
    r.set_defaults(func=cmd_run)

    s = sub.add_parser("status", help="print a concise status summary for a report")
    s.add_argument("report", help="report JSON path")
    s.add_argument("--ledger", help="ledger JSONL path override")
    s.set_defaults(func=cmd_status)

    q = sub.add_parser("report", help="print a report summary (or full JSON)")
    q.add_argument("report", help="report JSON path")
    q.add_argument("--json", action="store_true", help="print the full report JSON")
    q.set_defaults(func=cmd_report)

    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except SystemExit as e:
        if isinstance(e.code, int):
            return e.code
        print(str(e), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
