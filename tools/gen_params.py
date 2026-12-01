"""Generate src/vehicle/paramMeta.gen.json from ArduPilot apm.pdef.json files (param_parse.py --format json).

Usage:
  for v in ArduCopter ArduPlane Rover ArduSub; do (mkdir -p pm/$v && cd pm/$v && python3 ../../ardupilot/Tools/autotest/param_metadata/param_parse.py --vehicle $v --format json); done
  python3 tools/gen_params.py pm <git sha> > src/vehicle/paramMeta.gen.json

Layout: {"v": source, "s": [strings], "p": {NAME: entry | {vehicle: entry}}}
entry = [display, description, units, range, values, bitmask, flags, increment]; text fields are indexes into "s",
values/bitmask are "k:label|k:label" strings, flags bit 0 = reboot required, bit 1 = read only, bit 2 = advanced.
"""
import json, sys

root, sha = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else '')
VEH = {'ArduCopter': 'copter', 'ArduPlane': 'plane', 'Rover': 'rover', 'ArduSub': 'sub'}
strings, index = [], {}
def s(x):
    if x is None or x == '':
        return -1
    if x not in index:
        index[x] = len(strings)
        strings.append(x)
    return index[x]

def kv(d):
    if not d:
        return None
    items = sorted(d.items(), key=lambda kv: float(kv[0]) if kv[0].lstrip('-').replace('.', '', 1).isdigit() else 1e9)
    return '|'.join(f'{k}:{v}' for k, v in items)

def entry(p):
    r = p.get('Range')
    rng = f"{r['low']} {r['high']}" if r else None
    flags = (1 if p.get('RebootRequired') == 'True' else 0) | (2 if p.get('ReadOnly') == 'True' else 0) | (4 if p.get('User') == 'Advanced' else 0)
    e = [s(p.get('DisplayName')), s(' '.join(p.get('Description', '').split())), s(p.get('Units')), s(rng), s(kv(p.get('Values'))), s(kv(p.get('Bitmask'))), flags, p.get('Increment')]
    while e and (e[-1] is None or e[-1] == -1 or (len(e) == 7 and e[-1] == 0)):
        e.pop()
    return e

per = {}
for v, key in VEH.items():
    d = json.load(open(f'{root}/{v}/apm.pdef.json'))
    for group in d.values():
        if not isinstance(group, dict):
            continue
        for name, p in group.items():
            if isinstance(p, dict) and 'Description' in p:
                per.setdefault(name, {})[key] = p

out = {}
for name in sorted(per):
    defs = per[name]
    encoded = {k: entry(p) for k, p in defs.items()}
    uniq = {json.dumps(e) for e in encoded.values()}
    out[name] = next(iter(encoded.values())) if len(uniq) == 1 else encoded

json.dump({'v': f'ArduPilot master {sha}'.strip(), 's': strings, 'p': out}, sys.stdout, separators=(',', ':'))
sys.stderr.write(f'{len(out)} params, {len(strings)} strings\n')
