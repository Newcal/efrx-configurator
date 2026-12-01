"""Encode random messages with pymavlink for the TypeScript codec cross test."""
import json, random, sys, os
os.environ['MAVLINK20'] = '1'
from pymavlink.dialects.v20 import ardupilotmega as m

random.seed(7)
class Sink:
    def __init__(self): self.data = bytearray()
    def write(self, b): self.data += b

RANGES = {'b': (-128, 127), 'B': (0, 255), 'h': (-32768, 32767), 'H': (0, 65535), 'i': (-2**31, 2**31-1),
          'I': (0, 2**32-1), 'q': (-2**63, 2**63-1), 'Q': (0, 2**64-1)}
import re, struct

def rand_msg(cls):
    tokens = re.findall(r"(\d*)([a-zA-Z])", cls.unpacker.format.lstrip("<"))
    vals = {}
    for (count, code), name in zip(tokens, cls.ordered_fieldnames):
        n = int(count) if count else 1
        def one():
            if code in 'fd':
                return struct.unpack('<f', struct.pack('<f', random.uniform(-1e4, 1e4)))[0] if code == 'f' else random.uniform(-1e6, 1e6)
            lo, hi = RANGES[code]; return random.randint(lo, hi)
        if code in 'sc':
            vals[name] = ''.join(random.choice('ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789') for _ in range(random.randint(1, n))).encode()
        elif n > 1:
            vals[name] = [one() for _ in range(n)]
        else:
            vals[name] = one()
    return cls(*[vals[f] for f in cls.fieldnames]), vals

def jsonable(v):
    if isinstance(v, list): return [jsonable(x) for x in v]
    if isinstance(v, int) and (v > 2**53 or v < -2**53): return {'big': str(v)}
    if isinstance(v, (bytes, bytearray)): return v.decode('latin1')
    return v

sink = Sink()
mav = m.MAVLink(sink, srcSystem=1, srcComponent=1)
expected = []
ids = sorted(m.mavlink_map)
for k in range(600):
    cls = m.mavlink_map[ids[k % len(ids)]]
    msg, vals = rand_msg(cls)
    mav.send(msg)
    expected.append({'id': cls.id, 'name': cls.msgname, 'fields': {f: jsonable(vals[f]) for f in cls.ordered_fieldnames}})
json.dump({'hex': sink.data.hex(), 'messages': expected}, open(sys.argv[1], 'w'))
print('frames', len(expected), 'bytes', len(sink.data))
