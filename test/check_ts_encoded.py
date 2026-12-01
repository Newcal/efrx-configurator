"""Decode the TypeScript encoded frames with pymavlink and compare to the vectors."""
import json, sys, math
from pymavlink.dialects.v20 import ardupilotmega as m
vec = json.load(open(sys.argv[1]))
data = bytes.fromhex(open(sys.argv[2]).read())
mav = m.MAVLink(None); mav.robust_parsing = True
msgs = mav.parse_buffer(data) or []
bad = 0
def norm(v):
    if isinstance(v, dict) and 'big' in v: return int(v['big'])
    if isinstance(v, list): return [norm(x) for x in v]
    return v
def eq(a, b):
    if isinstance(a, float) or isinstance(b, float):
        return math.isclose(a, b, rel_tol=1e-6, abs_tol=1e-6)
    if isinstance(a, list): return len(a) == len(b) and all(eq(x, y) for x, y in zip(a, b))
    if isinstance(a, bytes): a = a.decode('latin1')
    if isinstance(b, bytes): b = b.decode('latin1')
    return a == b
for exp, got in zip(vec['messages'], msgs):
    if got.get_msgId() != exp['id']:
        bad += 1; print('id', exp['name'], got.get_type()); continue
    for f, v in exp['fields'].items():
        if not eq(getattr(got, f), norm(v)):
            bad += 1
            if bad < 10: print(exp['name'], f, getattr(got, f), norm(v))
print('pymavlink decoded', len(msgs), 'of', len(vec['messages']), 'bad', bad, 'crc errors', mav.total_receive_errors)
sys.exit(1 if bad or len(msgs) != len(vec['messages']) else 0)
