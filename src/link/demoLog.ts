// Builds a synthetic ArduCopter DataFlash log for the demo vehicle: a short hover flight with a few yaw turns.

type Col = [string, string]; // [format char, column name]
interface Def { type: number; name: string; cols: Col[] }

const SIZE: Record<string, number> = { B: 1, b: 1, M: 1, h: 2, H: 2, c: 2, C: 2, i: 4, I: 4, f: 4, e: 4, E: 4, L: 4, Q: 8, q: 8, d: 8, n: 4, N: 16, Z: 64 };

const DEFS: Def[] = [
  { type: 129, name: 'PARM', cols: [['Q', 'TimeUS'], ['N', 'Name'], ['f', 'Value']] },
  { type: 130, name: 'MSG', cols: [['Q', 'TimeUS'], ['Z', 'Message']] },
  { type: 131, name: 'ATT', cols: [['Q', 'TimeUS'], ['c', 'DesRoll'], ['c', 'Roll'], ['c', 'DesPitch'], ['c', 'Pitch'], ['C', 'DesYaw'], ['C', 'Yaw'], ['C', 'ErrRP'], ['C', 'ErrYaw'], ['B', 'AEKF']] },
  { type: 132, name: 'RATE', cols: [['Q', 'TimeUS'], ['f', 'RDes'], ['f', 'R'], ['f', 'ROut'], ['f', 'PDes'], ['f', 'P'], ['f', 'POut'], ['f', 'YDes'], ['f', 'Y'], ['f', 'YOut']] },
  { type: 133, name: 'VIBE', cols: [['Q', 'TimeUS'], ['B', 'IMU'], ['f', 'VibeX'], ['f', 'VibeY'], ['f', 'VibeZ'], ['I', 'Clip']] },
  { type: 134, name: 'BAT', cols: [['Q', 'TimeUS'], ['B', 'Inst'], ['f', 'Volt'], ['f', 'VoltR'], ['f', 'Curr'], ['f', 'CurrTot'], ['f', 'EnrgTot'], ['h', 'Temp'], ['f', 'Res']] },
  { type: 135, name: 'CTUN', cols: [['Q', 'TimeUS'], ['f', 'ThI'], ['f', 'ABst'], ['f', 'ThO'], ['f', 'ThH'], ['f', 'DAlt'], ['f', 'Alt'], ['f', 'BAlt'], ['f', 'DSAlt'], ['f', 'SAlt'], ['f', 'TAlt'], ['f', 'DCRt'], ['f', 'CRt']] },
  { type: 136, name: 'MAG', cols: [['Q', 'TimeUS'], ['B', 'I'], ['h', 'MagX'], ['h', 'MagY'], ['h', 'MagZ'], ['h', 'OfsX'], ['h', 'OfsY'], ['h', 'OfsZ'], ['B', 'Health']] },
  { type: 137, name: 'GPS', cols: [['Q', 'TimeUS'], ['B', 'I'], ['B', 'Status'], ['I', 'GMS'], ['H', 'GWk'], ['B', 'NSats'], ['f', 'HDop'], ['L', 'Lat'], ['L', 'Lng'], ['f', 'Alt'], ['f', 'Spd'], ['f', 'GCrs'], ['f', 'VZ'], ['f', 'Yaw'], ['B', 'U']] },
  { type: 138, name: 'RCOU', cols: [['Q', 'TimeUS'], ['H', 'C1'], ['H', 'C2'], ['H', 'C3'], ['H', 'C4'], ['H', 'C5'], ['H', 'C6'], ['H', 'C7'], ['H', 'C8']] },
  { type: 139, name: 'ERR', cols: [['Q', 'TimeUS'], ['B', 'Subsys'], ['B', 'ECode']] },
];

class Writer {
  private buf = new Uint8Array(1 << 16);
  private len = 0;
  private view = new DataView(this.buf.buffer);

  private ensure(n: number): void {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  private str(s: string, n: number): void {
    for (let i = 0; i < n; i++) this.view.setUint8(this.len + i, i < s.length ? s.charCodeAt(i) & 0x7f : 0);
    this.len += n;
  }

  fmt(type: number, name: string, format: string, cols: string): void {
    const length = 3 + [...format].reduce((a, c) => a + SIZE[c], 0);
    this.ensure(89);
    this.view.setUint8(this.len, 0xa3); this.view.setUint8(this.len + 1, 0x95); this.view.setUint8(this.len + 2, 128);
    this.view.setUint8(this.len + 3, type); this.view.setUint8(this.len + 4, length);
    this.len += 5;
    this.str(name, 4); this.str(format, 16); this.str(cols, 64);
  }

  row(def: Def, values: (number | string)[]): void {
    const size = 3 + def.cols.reduce((a, [c]) => a + SIZE[c], 0);
    this.ensure(size);
    const v = this.view;
    v.setUint8(this.len, 0xa3); v.setUint8(this.len + 1, 0x95); v.setUint8(this.len + 2, def.type);
    this.len += 3;
    def.cols.forEach(([c], k) => {
      const x = values[k];
      const o = this.len;
      switch (c) {
        case 'B': case 'M': v.setUint8(o, Number(x)); break;
        case 'b': v.setInt8(o, Number(x)); break;
        case 'h': v.setInt16(o, Math.round(Number(x)), true); break;
        case 'H': v.setUint16(o, Math.round(Number(x)), true); break;
        case 'c': v.setInt16(o, Math.round(Number(x) * 100), true); break;
        case 'C': v.setUint16(o, Math.round(Number(x) * 100), true); break;
        case 'i': v.setInt32(o, Math.round(Number(x)), true); break;
        case 'I': v.setUint32(o, Math.round(Number(x)) >>> 0, true); break;
        case 'L': v.setInt32(o, Math.round(Number(x) * 1e7), true); break;
        case 'f': v.setFloat32(o, Number(x), true); break;
        case 'Q': v.setBigUint64(o, BigInt(Math.round(Number(x))), true); break;
        case 'N': this.str(String(x), 16); return;
        case 'Z': this.str(String(x), 64); return;
      }
      this.len += SIZE[c];
    });
  }

  bytes(): Uint8Array { return this.buf.slice(0, this.len); }
}

/** Deterministic pseudo random so every download of the same log is identical. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
}

export function buildDemoLog(seconds: number, seed: number, params: [string, number][]): Uint8Array {
  const w = new Writer();
  w.fmt(128, 'FMT', 'BBnNZ', 'Type,Length,Name,Format,Columns');
  for (const d of DEFS) w.fmt(d.type, d.name, d.cols.map(c => c[0]).join(''), d.cols.map(c => c[1]).join(','));
  const D = Object.fromEntries(DEFS.map(d => [d.name, d]));
  const r = rng(seed);
  const t0 = 12_000_000;
  w.row(D.MSG, [t0, 'ArduCopter V4.6.2 (a8d29b1c)']);
  w.row(D.MSG, [t0 + 1000, 'CubeOrange+ 00320024 31335111 37373731']);
  w.row(D.MSG, [t0 + 2000, 'Frame: QUAD/X']);
  for (const [n, v] of params) w.row(D.PARM, [t0 + 3000, n, v]);

  const hz = 25;
  const n = seconds * hz;
  const takeoff = 8, land = seconds - 10;
  let alt = 0, mah = 0, yaw = 271, prevDes = 0, rollAct = 0, pitchAct = 0;
  let armedMsg = false, landMsg = false;
  for (let k = 0; k < n; k++) {
    const s = k / hz;
    const t = t0 + 5_000_000 + Math.round(s * 1e6);
    const flying = s > takeoff && s < land;
    const desAlt = flying ? Math.min(12, (s - takeoff) * 2) : Math.max(0, alt - 1.5 / hz);
    alt += (desAlt - alt) * 0.08;
    if (s > takeoff - 2 && !armedMsg) { w.row(D.MSG, [t, 'Arming motors']); armedMsg = true; }
    if (s > land + 6 && !landMsg) { w.row(D.MSG, [t, 'Disarming motors']); landMsg = true; }
    // Pilot inputs: a few stick doublets and slow yaw turns for MagFit coverage
    const desRoll = flying ? 12 * Math.sin(s * 0.9) * (Math.sin(s * 0.13) > 0.3 ? 1 : 0.2) : 0;
    const desPitch = flying ? 8 * Math.sin(s * 0.7 + 1) * (Math.cos(s * 0.11) > 0.2 ? 1 : 0.2) : 0;
    if (flying) yaw = (yaw + 25 / hz) % 360;
    rollAct += (desRoll - rollAct) * 0.35 + r() * 0.4;
    pitchAct += (desPitch - pitchAct) * 0.35 + r() * 0.4;
    const rateDes = (desRoll - prevDes) * hz * 4.5 / 4.5;
    prevDes = desRoll;
    w.row(D.ATT, [t, desRoll, rollAct, desPitch, pitchAct, yaw, (yaw + r() * 2 + 360) % 360, Math.abs(r()) * 0.05, Math.abs(r()) * 0.08, 3]);
    w.row(D.RATE, [t, rateDes, rateDes * 0.92 + r() * 3, flying ? rateDes * 0.004 : 0, desPitch, desPitch + r() * 2, 0, flying ? 25 : 0, flying ? 25 + r() * 2 : 0, 0]);
    if (k % 3 === 0) {
      const thr = flying ? 0.32 + Math.abs(desRoll) * 0.004 + r() * 0.02 : alt > 0.2 ? 0.25 : 0;
      const amps = 1.6 + thr * 62;
      mah += (amps * 1000 * (3 / hz)) / 3600;
      w.row(D.CTUN, [t, thr, 0, thr, 0.32, desAlt, alt, alt + r() * 0.3, 0, 0, 0, 0, 0]);
      w.row(D.BAT, [t, 0, 24.6 - amps * 0.012 - mah / 9000, 24.6 - mah / 9000, amps, mah, mah * 0.0235, 32, 0.012]);
      w.row(D.VIBE, [t, 0, (flying ? 6 : 0.4) + Math.abs(r()) * 2, (flying ? 7 : 0.4) + Math.abs(r()) * 2, (flying ? 12 : 0.6) + Math.abs(r()) * 3, 0]);
      const m = (thr * 40) | 0;
      for (const inst of [0, 1]) {
        const h = (yaw * Math.PI) / 180;
        w.row(D.MAG, [t, inst, 210 * Math.cos(h) + 40 + m + r() * 4, -210 * Math.sin(h) - 18 + r() * 4, -480 + m * 2 + r() * 4, 42, -18, 65, 1]);
      }
      const base = Math.round(1000 + thr * 1000);
      w.row(D.RCOU, [t, base + desRoll * 3, base - desRoll * 3, base + desPitch * 3, base - desPitch * 3, 0, 0, 0, 0]);
    }
    if (k % 5 === 0) {
      w.row(D.GPS, [t, 0, 6, 0, 2345, 24, 0.6, -32.056 + r() * 1e-7, 115.748 + r() * 1e-7, 12 + alt, flying ? 0.8 : 0, 271, 0, 0, 1]);
    }
    if (k === Math.round(n * 0.6)) w.row(D.ERR, [t, 16, 2]);
  }
  return w.bytes();
}
