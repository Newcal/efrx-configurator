"""Write a synthetic ArduPilot DataFlash log for the parser test."""
import struct, sys, math
out = bytearray()
def fmt(t, name, f, cols):
    length = 3 + struct.calcsize('<' + f.replace('n', '4s').replace('N', '16s').replace('Z', '64s'))
    out.extend(b'\xa3\x95\x80' + struct.pack('<BB4s16s64s', t, length, name.encode(), f.encode(), cols.encode()))
fmt(128, 'FMT', 'BBnNZ', 'Type,Length,Name,Format,Columns')
fmt(150, 'ATT', 'Qfff', 'TimeUS,Roll,Pitch,Yaw')
fmt(151, 'CTUN', 'Qf', 'TimeUS,ThO')
fmt(152, 'MAG', 'QBhhh', 'TimeUS,I,MagX,MagY,MagZ')
fmt(153, 'BAT', 'Qf', 'TimeUS,Curr')
yaw_turns = float(sys.argv[2])
for k in range(0, 3000):  # 10 Hz for 300 s
    t = 10_000_000 + k * 100_000
    s = k / 10
    thr = 0 if s < 10 or s > 290 else 0.35 + 0.15 * math.sin(s / 7)
    yaw = (s * 360 * yaw_turns / 300) % 360
    out.extend(b'\xa3\x95' + bytes([150]) + struct.pack('<Qfff', t, 1.0, -2.0, yaw))
    out.extend(b'\xa3\x95' + bytes([151]) + struct.pack('<Qf', t, thr))
    for i in (0, 1):
        out.extend(b'\xa3\x95' + bytes([152]) + struct.pack('<QBhhh', t, i, 200, -100, 400))
    out.extend(b'\xa3\x95' + bytes([153]) + struct.pack('<Qf', t, 10 + thr * 40))
    if k == 1500: out.extend(b'\x00\x13garbage\xa3')  # corruption the reader must skip
open(sys.argv[1], 'wb').write(out)
