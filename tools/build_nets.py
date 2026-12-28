#!/usr/bin/env -S python3 -I
"""Builds the nets in models/ into the program.
  tools/build_nets.py          writes src/engine/learned.blood, voices.blood and instinct.blood
  tools/build_nets.py check    says whether the program holds exactly the nets in models/, which are the ones measured,
                               and whether docs/nets.md lists each of them as it is"""
import glob, hashlib, os, re, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
HEAD = "/// {}\n/// Written by `tools/build_nets.py` from `models/`. Don't edit.\nnamespace svan.engine\n\n"
net = lambda name: '"' + ''.join(l + '\\n' for l in open(f'models/{name}.net').read().splitlines()) + '"'
more = sorted(int(re.search(r'-(\d+)\.net', p)[1]) for p in glob.glob('models/policy-*.net'))
assert more == list(range(2, 2 + len(more))), more
files = {
    'learned': HEAD.format('What the field does with which hands: the first net.') + f'pub const FIELD_POLICY: str = {net("policy")}\n',
    'instinct': HEAD.format('How we play the rest of an imagined hand.') + f'pub const OWN_POLICY: str = {net("own")}\n',
    'voices': HEAD.format('More nets for the field, each taught from another start: `Brain.more`.')
              + 'pub const MORE_POLICIES: [str; {}] = [\n{}]\n'.format(len(more), ''.join(f'    {net(f"policy-{i}")},\n' for i in more)),
}
def unlisted():
    """The nets whose row in docs/nets.md is missing, or belongs to another file."""
    rows = dict(re.findall(r'^\| `([\w-]+\.net)` \| `([0-9a-f]{12})` \|', open('docs/nets.md').read(), re.M))
    have = {os.path.basename(p): hashlib.sha256(open(p, 'rb').read()).hexdigest()[:12] for p in glob.glob('models/*.net')}
    return sorted(n for n in rows.keys() | have.keys() if rows.get(n) != have.get(n))
if sys.argv[1:] == ['check']:
    if odd := unlisted(): sys.exit(f'docs/nets.md does not fit models/: {", ".join(odd)}')
    wrong = [n for n, text in files.items() if open(f'src/engine/{n}.blood').read() != text]
    print(f'not the nets in models/: {", ".join(wrong)}' if wrong else f'the program holds the {len(more) + 2} nets in models/')
    sys.exit(bool(wrong))
for n, text in files.items(): open(f'src/engine/{n}.blood', 'w').write(text)
print(f'{len(more) + 2} nets built in')
