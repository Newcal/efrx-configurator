// Indexes an ArduPilot DataFlash (.BIN) log once, then decodes only the columns asked for.

const HEAD1 = 0xa3;
const HEAD2 = 0x95;
const FMT_TYPE = 128;

type Kind = 'num' | 'str' | 'skip';
interface Col { name: string; off: number; read: (v: DataView, o: number) => number | string; kind: Kind }
export interface LogFormat { type: number; name: string; length: number; cols: Col[]; instanceCol: string | null }

const str = (n: number) => (v: DataView, o: number) => {
  let s = '';
  for (let i = 0; i < n; i++) { const c = v.getUint8(o + i); if (!c) break; s += String.fromCharCode(c); }
  return s;
};
const FIELD: Record<string, [number, (v: DataView, o: number) => number | string, Kind]> = {
  b: [1, (v, o) => v.getInt8(o), 'num'], B: [1, (v, o) => v.getUint8(o), 'num'], M: [1, (v, o) => v.getUint8(o), 'num'],
  h: [2, (v, o) => v.getInt16(o, true), 'num'], H: [2, (v, o) => v.getUint16(o, true), 'num'],
  i: [4, (v, o) => v.getInt32(o, true), 'num'], I: [4, (v, o) => v.getUint32(o, true), 'num'],
  f: [4, (v, o) => v.getFloat32(o, true), 'num'], d: [8, (v, o) => v.getFloat64(o, true), 'num'],
  c: [2, (v, o) => v.getInt16(o, true) / 100, 'num'], C: [2, (v, o) => v.getUint16(o, true) / 100, 'num'],
  e: [4, (v, o) => v.getInt32(o, true) / 100, 'num'], E: [4, (v, o) => v.getUint32(o, true) / 100, 'num'],
  L: [4, (v, o) => v.getInt32(o, true) / 1e7, 'num'],
  q: [8, (v, o) => Number(v.getBigInt64(o, true)), 'num'], Q: [8, (v, o) => Number(v.getBigUint64(o, true)), 'num'],
  n: [4, str(4), 'str'], N: [16, str(16), 'str'], Z: [64, str(64), 'str'], a: [64, () => 0, 'skip'],
};
const INSTANCE_NAMES = ['I', 'Instance', 'Inst', 'IMU', 'C', 'Id'];

export class LogIndex {
  readonly formats = new Map<number, LogFormat>();
  private offsets = new Map<number, number[]>();
  private view: DataView;
  readonly t0: number;
  readonly duration: number;
  readonly size: number;

  constructor(readonly buf: ArrayBuffer) {
    const bytes = new Uint8Array(buf);
    this.view = new DataView(buf);
    this.size = buf.byteLength;
    let i = 0;
    let first = Infinity;
    let last = 0;
    while (i + 3 <= bytes.length) {
      if (bytes[i] !== HEAD1 || bytes[i + 1] !== HEAD2) { i++; continue; }
      const type = bytes[i + 2];
      if (type === FMT_TYPE) {
        if (i + 89 > bytes.length) break;
        this.addFormat(i);
        i += 89;
        continue;
      }
      const f = this.formats.get(type);
      if (!f || i + f.length > bytes.length) { i++; continue; }
      let list = this.offsets.get(type);
      if (!list) { list = []; this.offsets.set(type, list); }
      list.push(i + 3);
      if (f.cols[0]?.name === 'TimeUS') {
        const t = this.view.getBigUint64(i + 3, true);
        const n = Number(t);
        if (n > 0 && n < first) first = n;
        if (n > last) last = n;
      }
      i += f.length;
    }
    this.t0 = Number.isFinite(first) ? first : 0;
    this.duration = last > this.t0 ? (last - this.t0) / 1e6 : 0;
  }

  private addFormat(at: number): void {
    const v = this.view;
    const type = v.getUint8(at + 3);
    const length = v.getUint8(at + 4);
    const name = str(4)(v, at + 5) as string;
    const fmt = str(16)(v, at + 9) as string;
    const names = (str(64)(v, at + 25) as string).split(',');
    const cols: Col[] = [];
    let off = 0;
    for (let k = 0; k < fmt.length; k++) {
      const f = FIELD[fmt[k]];
      if (!f) return;
      cols.push({ name: names[k] ?? `f${k}`, off, read: f[1], kind: f[2] });
      off += f[0];
    }
    if (off + 3 !== length) return;
    const instanceCol = cols.find(c => INSTANCE_NAMES.includes(c.name) && c.kind === 'num')?.name ?? null;
    this.formats.set(type, { type, name, length, cols, instanceCol });
  }

  /** Message names with their counts, alphabetical. */
  messages(): { name: string; count: number; type: number }[] {
    const out: { name: string; count: number; type: number }[] = [];
    for (const [type, list] of this.offsets) {
      const f = this.formats.get(type);
      if (f && f.name !== 'FMT' && f.name !== 'FMTU' && f.name !== 'UNIT' && f.name !== 'MULT') out.push({ name: f.name, count: list.length, type });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  format(name: string): LogFormat | undefined {
    for (const f of this.formats.values()) if (f.name === name) return f;
    return undefined;
  }

  /** Distinct instance numbers of a message (IMU 0/1, GPS 0/1...). */
  instances(name: string): number[] {
    const f = this.format(name);
    if (!f || !f.instanceCol) return [];
    const col = f.cols.find(c => c.name === f.instanceCol)!;
    const seen = new Set<number>();
    for (const o of this.offsets.get(f.type) ?? []) {
      seen.add(col.read(this.view, o + col.off) as number);
      if (seen.size > 16) break;
    }
    return [...seen].sort((a, b) => a - b);
  }

  /** Time (s from log start) and values of one numeric column, optionally for one instance. */
  series(name: string, column: string, instance?: number): { t: number[]; v: number[] } {
    const f = this.format(name);
    const out = { t: [] as number[], v: [] as number[] };
    if (!f) return out;
    const col = f.cols.find(c => c.name === column);
    const time = f.cols.find(c => c.name === 'TimeUS');
    const inst = instance !== undefined && f.instanceCol ? f.cols.find(c => c.name === f.instanceCol) : undefined;
    if (!col || col.kind !== 'num' || !time) return out;
    for (const o of this.offsets.get(f.type) ?? []) {
      if (inst && inst.read(this.view, o + inst.off) !== instance) continue;
      out.t.push(((time.read(this.view, o + time.off) as number) - this.t0) / 1e6);
      out.v.push(col.read(this.view, o + col.off) as number);
    }
    return out;
  }

  /** Every row of a message as objects (for MSG, PARM, ERR, EV and other small messages). */
  rows(name: string, limit = 5000): Record<string, number | string>[] {
    const f = this.format(name);
    if (!f) return [];
    const out: Record<string, number | string>[] = [];
    for (const o of (this.offsets.get(f.type) ?? []).slice(0, limit)) {
      const r: Record<string, number | string> = {};
      for (const c of f.cols) if (c.kind !== 'skip') r[c.name] = c.read(this.view, o + c.off);
      if (typeof r.TimeUS === 'number') r.t = ((r.TimeUS as number) - this.t0) / 1e6;
      out.push(r);
    }
    return out;
  }
}

/** Merge several series on one time axis for plotting (step-hold, no interpolation). */
export function alignSeries(list: { t: number[]; v: number[] }[], maxPoints = 6000): (number | null)[][] {
  const times = new Set<number>();
  for (const s of list) for (const t of s.t) times.add(t);
  let axis = [...times].sort((a, b) => a - b);
  if (axis.length > maxPoints) {
    const step = axis.length / maxPoints;
    axis = Array.from({ length: maxPoints }, (_, k) => axis[Math.floor(k * step)]);
  }
  const cols = list.map(s => {
    const out: (number | null)[] = new Array(axis.length).fill(null);
    let j = 0;
    for (let k = 0; k < axis.length; k++) {
      while (j + 1 < s.t.length && s.t[j + 1] <= axis[k]) j++;
      out[k] = s.t.length && s.t[j] <= axis[k] + 1e-9 ? s.v[j] : null;
    }
    return out;
  });
  return [axis, ...cols];
}

export const LOG_PRESETS: { id: string; label: string; fields: string[] }[] = [
  { id: 'att-roll', label: 'Roll tracking', fields: ['ATT.DesRoll', 'ATT.Roll'] },
  { id: 'att-pitch', label: 'Pitch tracking', fields: ['ATT.DesPitch', 'ATT.Pitch'] },
  { id: 'rate-roll', label: 'Roll rate', fields: ['RATE.RDes', 'RATE.R'] },
  { id: 'vibe', label: 'Vibration', fields: ['VIBE.VibeX', 'VIBE.VibeY', 'VIBE.VibeZ'] },
  { id: 'battery', label: 'Battery', fields: ['BAT.Volt', 'BAT.Curr'] },
  { id: 'alt', label: 'Altitude', fields: ['CTUN.DAlt', 'CTUN.Alt', 'CTUN.BAlt'] },
  { id: 'throttle', label: 'Throttle and hover', fields: ['CTUN.ThO', 'CTUN.ThH'] },
  { id: 'gps', label: 'GPS quality', fields: ['GPS.NSats', 'GPS.HDop', 'GPS.Status'] },
  { id: 'mag', label: 'Compass field', fields: ['MAG.MagX', 'MAG.MagY', 'MAG.MagZ'] },
  { id: 'rcout', label: 'Motor outputs', fields: ['RCOU.C1', 'RCOU.C2', 'RCOU.C3', 'RCOU.C4'] },
];
