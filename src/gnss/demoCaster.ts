import { buildRtcmFrame, geodeticToEcef } from './rtcm';
import type { ByteSocket } from './ntrip';

/** Simulated base 3.2 km north east of the demo vehicle. */
export const DEMO_BASE = { lat: -32.0335, lon: 115.7712, height: 18.2, station: 2107 };

function setBits(buf: Uint8Array, pos: number, len: number, value: number): void {
  let v = value < 0 ? value + 2 ** len : value;
  for (let i = len - 1; i >= 0; i--) {
    const bit = v % 2;
    v = Math.floor(v / 2);
    const p = pos + i;
    if (bit) buf[p >> 3] |= 1 << (7 - (p & 7));
    else buf[p >> 3] &= ~(1 << (7 - (p & 7)));
  }
}

export function build1005(station: number, lat: number, lon: number, h: number): Uint8Array {
  const [x, y, z] = geodeticToEcef(lat, lon, h);
  const p = new Uint8Array(19);
  setBits(p, 0, 12, 1005);
  setBits(p, 12, 12, station);
  setBits(p, 30, 1, 1); // GPS
  setBits(p, 31, 1, 1); // GLONASS
  setBits(p, 32, 1, 1); // Galileo
  setBits(p, 34, 38, Math.round(x * 1e4));
  setBits(p, 74, 38, Math.round(y * 1e4));
  setBits(p, 114, 38, Math.round(z * 1e4));
  return buildRtcmFrame(p);
}

function fakeObservation(type: number, station: number, size: number): Uint8Array {
  const p = new Uint8Array(size);
  for (let i = 0; i < size; i++) p[i] = (Math.random() * 256) | 0;
  setBits(p, 0, 12, type);
  setBits(p, 12, 12, station);
  return buildRtcmFrame(p);
}

const TABLE = [
  'SOURCETABLE 200 OK', 'Server: EFRX demo caster', 'Content-Type: text/plain', '',
  `STR;DEMO_FREO;Demo base Fremantle;RTCM 3.3;1005(10),1074(1),1084(1),1094(1),1124(1),1230(10);2;GPS+GLO+GAL+BDS;DEMO;AUS;${DEMO_BASE.lat.toFixed(2)};${DEMO_BASE.lon.toFixed(2)};0;0;EFRX;none;B;N;9600;`,
  'STR;DEMO_PERTH;Demo base Perth CBD;RTCM 3.3;1005(10),1077(1),1087(1),1097(1),1127(1);2;GPS+GLO+GAL+BDS;DEMO;AUS;-31.95;115.86;0;0;EFRX;none;B;N;12000;',
  'STR;DEMO_VRS;Demo network VRS;RTCM 3.3;1005(10),1074(1),1084(1);2;GPS+GLO;DEMO;AUS;-32.00;115.80;1;1;EFRX;none;B;N;9600;',
  'ENDSOURCETABLE', '',
].join('\r\n');

/** In-browser stand-in for a caster, so the RTK flow can be tried with the demo vehicle. */
export class DemoCasterSocket implements ByteSocket {
  onOpen = () => {};
  onData: (data: Uint8Array) => void = () => {};
  onClose: (reason: string) => void = () => {};
  private timer: ReturnType<typeof setInterval> | null = null;
  private tick = 0;
  private closed = false;

  constructor() {
    setTimeout(() => { if (!this.closed) this.onOpen(); }, 150);
  }

  send(data: Uint8Array | string): void {
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
    const m = /^GET \/(\S*) HTTP/.exec(text);
    if (!m) return; // GGA lines
    const enc = new TextEncoder();
    setTimeout(() => {
      if (this.closed) return;
      if (!m[1]) {
        this.onData(enc.encode(TABLE));
        setTimeout(() => this.close('done'), 50);
        return;
      }
      if (!/^DEMO_/.test(decodeURI(m[1]))) {
        this.onData(enc.encode('HTTP/1.1 404 Not Found\r\n\r\n'));
        return;
      }
      this.onData(enc.encode('ICY 200 OK\r\n'));
      this.timer = setInterval(() => this.burst(), 1000);
      this.burst();
    }, 200);
  }

  private burst(): void {
    const t = this.tick++;
    const frames: Uint8Array[] = [];
    if (t % 10 === 0) frames.push(build1005(DEMO_BASE.station, DEMO_BASE.lat, DEMO_BASE.lon, DEMO_BASE.height));
    frames.push(fakeObservation(1074, DEMO_BASE.station, 160 + (t % 3) * 12));
    frames.push(fakeObservation(1084, DEMO_BASE.station, 128));
    frames.push(fakeObservation(1094, DEMO_BASE.station, 150));
    frames.push(fakeObservation(1124, DEMO_BASE.station, 210)); // fragmented over two GPS_RTCM_DATA packets
    if (t % 10 === 5) frames.push(fakeObservation(1230, DEMO_BASE.station, 12));
    const total = frames.reduce((n, f) => n + f.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const f of frames) { out.set(f, off); off += f.length; }
    // Deliver in two pieces, as TCP would, to exercise reassembly
    const cut = Math.floor(out.length / 3);
    this.onData(out.subarray(0, cut));
    this.onData(out.subarray(cut));
  }

  close(reason = 'Closed'): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.onClose(reason);
  }
}
