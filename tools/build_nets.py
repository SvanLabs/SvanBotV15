#!/usr/bin/env -S python3 -I
"""Builds the nets in models/ into versioned binary packs and the program.
  tools/build_nets.py          writes models/*.bnet and src/engine/{learned,instinct,voices}.blood
  tools/build_nets.py check    verifies docs/nets.md, .net.from SHA-256s, models/*.bnet, and src/engine/*.blood"""
import base64, glob, hashlib, math, os, re, struct, sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
HEAD = "/// {}\n/// Written by `svan.sim.nets` from `models/` (was `tools/build_nets.py`). Don't edit.\nnamespace svan.engine\n\n"

IN_DIM = 64
P1 = 64
P2 = 48
ACTIONS = 10
TRAITS = 16
PO = 160
PW3 = 7280
POLICY_WEIGHTS = 15120
OLD16_PO = 192
OLD16_WEIGHTS = 16688
OLD12_TRAITS = 12
OLD12_PO = 128
OLD12_WEIGHTS = 13552
PACK_MAGIC = b"SVANNET1"
PACK_VERSION = 1
PACK_DTYPE_F32 = 1
PACK_MAX_META = 8192
SHA256_RE = re.compile(r"[0-9a-f]{64}")
DIGITS_RE = re.compile(r"[0-9]+")
FROM_KEYS = {
    "hands": ("hands_sha256", SHA256_RE),
    "read": ("read", DIGITS_RE),
    "learned from": ("learned_from", DIGITS_RE),
    "exam from": ("exam_from", DIGITS_RE),
    "passes": ("passes", DIGITS_RE),
    "seed": ("seed", DIGITS_RE),
}


def remap_layout(parsed, old_traits, old_po):
    """Copy hidden layers and compact action-major output rows from a legacy layout."""
    out = [0.0] * POLICY_WEIGHTS
    out[:PW3] = parsed[:PW3]
    for r in range(P2 + 1):
        for a in range(ACTIONS):
            for k in range(old_traits):
                out[PW3 + r * PO + a * TRAITS + k] = parsed[PW3 + r * old_po + a * old_traits + k]
    return out


def parse_f32_line(line, name):
    v = float(line)
    if not math.isfinite(v):
        sys.exit(f"{name}.net has non-finite weight: {line!r}")
    try:
        packed = struct.pack("<f", v)
    except OverflowError:
        sys.exit(f"{name}.net overflows f32: {line!r}")
    f32 = struct.unpack("<f", packed)[0]
    if not math.isfinite(f32):
        sys.exit(f"{name}.net overflows f32: {line!r}")
    return f32


def remap_weights(lines, name):
    """Parse text .net lines and remap legacy 16688/13552 layouts to compact 15120 action-major order."""
    parsed = [parse_f32_line(line, name) for line in lines]
    n = len(parsed)
    if n == POLICY_WEIGHTS:
        return parsed
    if n == OLD16_WEIGHTS:
        return remap_layout(parsed, TRAITS, OLD16_PO)
    if n == OLD12_WEIGHTS:
        return remap_layout(parsed, OLD12_TRAITS, OLD12_PO)
    sys.exit(f"{name}.net has unsupported weight count {n}")


def parse_from_lines(from_path, source_sha):
    """Validate and extract sanitized provenance pairs from a `.net.from` file."""
    seen_net = None
    pairs = []
    for raw_line in open(from_path, "r", encoding="utf-8").read().splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("net "):
            seen_net = line[4:].strip()
            continue
        matched = next(((prefix, spec) for prefix, spec in FROM_KEYS.items() if line.startswith(prefix + " ")), None)
        if not matched:
            continue
        prefix, (out_key, pattern) = matched
        val = line[len(prefix) + 1:].strip()
        if not pattern.fullmatch(val):
            sys.exit(f"{from_path} has invalid value for {prefix}")
        pairs.append((out_key, val))
    if seen_net != source_sha:
        sys.exit(f"{from_path} net SHA-256 {seen_net!r} does not match {source_sha}")
    return pairs


def build_meta(name, source_sha):
    """Build sanitized key=value provenance (no paths, secrets, or player names)."""
    fields = [("name", name), ("source_sha256", source_sha)]
    from_path = f"models/{name}.net.from"
    if name.startswith("policy") and not os.path.exists(from_path):
        sys.exit(f"missing required provenance file: {from_path}")
    if os.path.exists(from_path):
        fields.extend(parse_from_lines(from_path, source_sha))
    meta = "".join(f"{k}={v}\n" for k, v in fields).encode("utf-8")
    if len(meta) > PACK_MAX_META:
        sys.exit(f"{name} metadata exceeds {PACK_MAX_META} bytes")
    return meta


def pack_net(name):
    """Convert models/<name>.net to canonical SVANNET1 binary bytes."""
    raw = open(f"models/{name}.net", "rb").read()
    source_sha = hashlib.sha256(raw).hexdigest()
    weights = remap_weights(raw.decode("utf-8").splitlines(), name)
    meta = build_meta(name, source_sha)
    w_bytes = struct.pack(f"<{POLICY_WEIGHTS}f", *weights)
    payload = meta + w_bytes
    digest = hashlib.sha256(payload).digest()
    header = struct.pack(
        "<8sHHHHHHHHII32s",
        PACK_MAGIC, PACK_VERSION, PACK_DTYPE_F32,
        IN_DIM, P1, P2, ACTIONS, TRAITS, 0,
        0, len(meta), digest,
    )
    assert len(header) == 64
    return header + payload


def embed_literal(blob):
    """Format raw SVANNET1 bytes as a single-line Blood literal (`SVANNET1\\n<base64>`).
    Keeps the escaped `\\n` required by tools/export_public.sh's embedded-net check."""
    return '"SVANNET1\\n' + base64.b64encode(blob).decode("ascii") + '"'


def unlisted():
    """The nets whose row in docs/nets.md is missing, or belongs to another file."""
    rows = dict(re.findall(r'^\| `([\w-]+\.net)` \| `([0-9a-f]{12})` \|', open('docs/nets.md').read(), re.M))
    have = {os.path.basename(p): hashlib.sha256(open(p, 'rb').read()).hexdigest()[:12] for p in glob.glob('models/*.net')}
    return sorted(n for n in rows.keys() | have.keys() if rows.get(n) != have.get(n))


def main():
    args = sys.argv[1:]
    if args not in ([], ['check']):
        sys.exit("usage: tools/build_nets.py [check]")
    more = sorted(int(re.search(r'-(\d+)\.net', p)[1]) for p in glob.glob('models/policy-*.net'))
    assert more == list(range(2, 2 + len(more))), more
    names = ["policy"] + [f"policy-{i}" for i in more] + ["own"]
    packs = {name: pack_net(name) for name in names}
    files = {
        'learned': HEAD.format('What the field does with which hands: the first net.') + f'pub const FIELD_POLICY: str = {embed_literal(packs["policy"])}\n',
        'instinct': HEAD.format('How we play the rest of an imagined hand.') + f'pub const OWN_POLICY: str = {embed_literal(packs["own"])}\n',
        'voices': HEAD.format('More nets for the field, each taught from another start: `Brain.more`.')
                  + 'pub const MORE_POLICIES: [str; {}] = [\n{}]\n'.format(len(more), ''.join(f'    {embed_literal(packs[f"policy-{i}"])},\n' for i in more)),
    }
    if args == ['check']:
        if odd := unlisted():
            sys.exit(f'docs/nets.md does not fit models/: {", ".join(odd)}')
        wrong_bin = [n for n, blob in packs.items() if not os.path.exists(f'models/{n}.bnet') or open(f'models/{n}.bnet', 'rb').read() != blob]
        wrong_src = [n for n, text in files.items() if open(f'src/engine/{n}.blood').read() != text]
        if wrong_bin or wrong_src:
            parts = []
            if wrong_bin:
                parts.append(f'models/*.bnet: {", ".join(wrong_bin)}')
            if wrong_src:
                parts.append(f'src/engine/*.blood: {", ".join(wrong_src)}')
            sys.exit('not the nets in models/: ' + '; '.join(parts))
        print(f'the program holds the {len(names)} nets in models/ (SVANNET1)')
        return
    for name, blob in packs.items():
        open(f'models/{name}.bnet', 'wb').write(blob)
    for n, text in files.items():
        open(f'src/engine/{n}.blood', 'w').write(text)
    print(f'{len(names)} nets built in (SVANNET1)')


if __name__ == '__main__':
    main()
