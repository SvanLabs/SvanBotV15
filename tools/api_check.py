#!/usr/bin/env -S python3 -I
"""Holds docs/api.md against the website's program: every address has a row, every row an address, and who may ask is
said as the program does it. tools/api_check.py; exit 1 when they differ."""
import os, re, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
site, push, doc = (open(p).read() for p in ('src/web/site.blood', 'src/web/push.blood', 'docs/api.md'))
number = {'LOGIN': int(re.search(r'const LOGIN: u32 = (\d+)', site)[1])}
real = {(m.upper(), path): number.get(n) or int(n) for m, path, n in re.findall(r'b\.add\(\.(Get|Post), "([^"]+)", (\w+)\)', site)}
real[('GET', re.search(r'b\.add_stream\(\.Get, "([^"]+)"', push)[1])] = -1
# Refused in one place, or by the function that answers.
match = site[site.index('match route {'):]
closed = {int(n) for line in re.findall(r'([\d |]+) if until == 0 =>', match) for n in line.split('|')}
def owner(n):
    if n in closed: return True
    body = re.search(rf'\n +{n} => (\{{.*?\n            \}}|[^\n]*)', match, re.S)
    called = re.findall(r'(\w+)\((?:req, )?until > 0', body[1]) if body else []
    return any(re.search(rf'fn {f}\([^\n]*\n    if !owner \{{ return answer\(403', site) for f in called)
rows = {(m, path): who for m, path, who in re.findall(r'^\| (GET|POST) \| `([^`]+)` \| (\w+) \|', doc, re.M)}
wrong = [f'{m} {p} has no row in docs/api.md' for m, p in real if (m, p) not in rows]
wrong += [f'{m} {p} is in docs/api.md, but not in the program' for m, p in rows if (m, p) not in real]
wrong += [f'{m} {p} is for the {"owner" if owner(n) else "guest"}, docs/api.md says {rows[m, p]}' for (m, p), n in real.items() if (m, p) in rows and owner(n) != (rows[m, p] == 'Owner')]
print('\n'.join(wrong) or f'docs/api.md tells of all {len(real)} addresses'); sys.exit(bool(wrong))
