import { RtcmFramer, RtcmReassembler, buildRtcmFrame, crc24q, decodeBase, packRtcm, ecefToGeodetic, geodeticToEcef } from '../src/gnss/rtcm';
import { build1005 } from '../src/gnss/demoCaster';
import { buildGga, parseSourceTable } from '../src/gnss/ntrip';
import { MATRIX } from '../src/vehicle/frames.gen';
import { motorLayout, frameTypes } from '../src/vehicle/frames';

let fails = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails++; };

check(crc24q(new TextEncoder().encode('123456789')) === 0xcde703, 'CRC-24Q check value 0xCDE703');

// Framer: frames split at odd places, with NMEA noise and a corrupted frame in between
const payload = (n: number, type: number) => { const p = new Uint8Array(n); for (let i = 0; i < n; i++) p[i] = (i * 37 + type) & 0xff; p[0] = type >> 4; p[1] = (type & 15) << 4; return buildRtcmFrame(p); };
const a = payload(50, 1074), b = payload(400, 1127), c = build1005(2107, -32.0335, 115.7712, 18.2);
const bad = payload(30, 1084); bad[10] ^= 0xff;
const noise = new TextEncoder().encode('$GPGGA,blah*00\r\n');
const stream = new Uint8Array([...noise, ...a, ...bad, ...b, ...noise, ...c]);
const framer = new RtcmFramer();
const got = [];
for (let i = 0; i < stream.length; i += 13) got.push(...framer.push(stream.subarray(i, i + 13)));
check(got.map(f => f.type).join() === '1074,1127,1005', `framer finds 1074, 1127, 1005 (${got.map(f => f.type).join()})`);
check(framer.stats.crcErrors === 1, `one CRC error counted (${framer.stats.crcErrors})`);

const base = decodeBase(c)!;
check(base.station === 2107 && Math.abs(base.lat + 32.0335) < 1e-7 && Math.abs(base.lon - 115.7712) < 1e-7 && Math.abs(base.height - 18.2) < 1e-3,
  `1005 round trip (${base.lat.toFixed(7)}, ${base.lon.toFixed(7)}, ${base.height.toFixed(3)})`);
const [x, y, z] = geodeticToEcef(-31.9, 115.8, 30);
const back = ecefToGeodetic(x, y, z);
check(Math.abs(back.lat + 31.9) < 1e-9 && Math.abs(back.height - 30) < 1e-4, 'ECEF conversion round trip');

// GPS_RTCM_DATA packing, same rules as QGroundControl
const cases: [number, number, string][] = [[100, 1, 'unfragmented'], [300, 2, 'two fragments'], [360, 3, 'two full + terminator'], [720, 4, 'four full, no terminator'], [800, 5, 'too big: unfragmented chunks']];
for (const [len, n, what] of cases) {
  const data = new Uint8Array(len).map((_, i) => i & 0xff);
  const r = packRtcm(data, 30);
  const frag = len > 180 && len <= 720;
  const flagsOk = r.packets.every((p, i) => frag ? (p.flags & 1) === 1 && ((p.flags >> 1) & 3) === i && (p.flags >> 3) === 30 : (p.flags & 1) === 0);
  check(r.packets.length === n && flagsOk, `${len} bytes: ${n} packets, ${what}`);
  if (frag) {
    const re = new RtcmReassembler();
    let out: Uint8Array | null = null;
    for (const p of r.packets) out = re.push(p.flags, p.data) ?? out;
    check(!!out && out.length === len && out.every((v, i) => v === data[i]), `${len} bytes reassemble`);
  }
}
check(packRtcm(new Uint8Array(10), 31).nextSequence === 0, 'sequence wraps at 32');

// GGA checksum and format
const gga = buildGga(-32.0560123, 115.748, 12.3, 22, 0.6, new Date(Date.UTC(2026, 10, 28, 6, 5, 9, 500)));
let cs = 0; const body = gga.slice(1, gga.indexOf('*'));
for (const ch of body) cs ^= ch.charCodeAt(0);
check(gga.startsWith('$GPGGA,060509.50,3203.36074,S,11544.88000,E,1,22,0.6,12.3,M') && gga.endsWith(cs.toString(16).toUpperCase().padStart(2, '0')), `GGA ${gga}`);

const table = parseSourceTable('SOURCETABLE 200 OK\r\nSTR;PERT00AUS0;Perth;RTCM 3.2;1004(1);2;GPS+GLO;AUSCORS;AUS;-31.80;115.89;0;0;sNTRIP;none;B;N;5000;\r\nENDSOURCETABLE\r\n');
check(table.length === 1 && table[0].name === 'PERT00AUS0' && table[0].lat === -31.8, 'source table parse');

// Frame layouts generated from ArduPilot
const counts: Record<string, number> = { '1/1': 4, '2/1': 6, '3/1': 8, '4/1': 8, '5/10': 6, '12/1': 12, '14/1': 10 };
for (const [k, n] of Object.entries(counts)) {
  const [cl, ty] = k.split('/').map(Number);
  check(motorLayout(cl, ty)?.length === n, `frame ${k} has ${n} motors`);
}
const qx = motorLayout(1, 1)!;
check(qx[0].x > 0.7 && qx[0].y > 0.7 && qx[0].spin === 'CCW' && qx[0].order === 1, 'Quad X motor 1 front right CCW, test order A');
check(!frameTypes(1, false).includes(16) && frameTypes(1, true).includes(16), 'no-yaw-torque types only offered on Plane');
const orders = Object.values(MATRIX).flatMap(t => Object.values(t)).every(l => new Set(l.map(m => m[4])).size === l.length);
check(orders, 'every layout has unique test orders');

process.exit(fails ? 1 : 0);
