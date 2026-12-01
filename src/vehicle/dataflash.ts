// Minimal ArduPilot DataFlash (.BIN) reader: decodes FMT and the messages asked for.

const HEAD1 = 0xa3;
const HEAD2 = 0x95;
const FMT_TYPE = 128;

type Reader = (v: DataView, o: number) => number | string;
const STR = (n: number): Reader => (v, o) => {
  let s = '';
  for (let i = 0; i < n; i++) {
    const c = v.getUint8(o + i);
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
};
const FIELD: Record<string, [number, Reader]> = {
  b: [1, (v, o) => v.getInt8(o)], B: [1, (v, o) => v.getUint8(o)], M: [1, (v, o) => v.getUint8(o)],
  h: [2, (v, o) => v.getInt16(o, true)], H: [2, (v, o) => v.getUint16(o, true)],
  i: [4, (v, o) => v.getInt32(o, true)], I: [4, (v, o) => v.getUint32(o, true)],
  f: [4, (v, o) => v.getFloat32(o, true)], d: [8, (v, o) => v.getFloat64(o, true)],
  c: [2, (v, o) => v.getInt16(o, true) / 100], C: [2, (v, o) => v.getUint16(o, true) / 100],
  e: [4, (v, o) => v.getInt32(o, true) / 100], E: [4, (v, o) => v.getUint32(o, true) / 100],
  L: [4, (v, o) => v.getInt32(o, true) / 1e7],
  q: [8, (v, o) => Number(v.getBigInt64(o, true))], Q: [8, (v, o) => Number(v.getBigUint64(o, true))],
  n: [4, STR(4)], N: [16, STR(16)], Z: [64, STR(64)], a: [64, () => 0],
};

interface Format { type: number; length: number; name: string; columns: string[]; readers: [number, Reader][] }
export type Row = Record<string, number | string>;

export interface DataFlashLog {
  messages: Record<string, Row[]>;
  formats: string[];
  durationS: number;
}

export function parseDataFlash(buf: ArrayBuffer, wanted: string[]): DataFlashLog {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  const formats = new Map<number, Format>();
  const want = new Set(wanted);
  const messages: Record<string, Row[]> = {};
  wanted.forEach(w => { messages[w] = []; });
  let firstUs = Infinity;
  let lastUs = 0;
  let i = 0;

  while (i + 3 <= bytes.length) {
    if (bytes[i] !== HEAD1 || bytes[i + 1] !== HEAD2) { i++; continue; }
    const type = bytes[i + 2];
    if (type === FMT_TYPE) {
      if (i + 89 > bytes.length) break;
      const t = view.getUint8(i + 3);
      const length = view.getUint8(i + 4);
      const name = STR(4)(view, i + 5) as string;
      const fmt = STR(16)(view, i + 9) as string;
      const columns = (STR(64)(view, i + 25) as string).split(',');
      const readers: [number, Reader][] = [];
      let off = 0;
      let ok = true;
      for (const ch of fmt) {
        const f = FIELD[ch];
        if (!f) { ok = false; break; }
        readers.push([off, f[1]]);
        off += f[0];
      }
      if (ok && off + 3 === length) formats.set(t, { type: t, length, name, columns, readers });
      i += 89;
      continue;
    }
    const f = formats.get(type);
    if (!f) { i++; continue; }
    if (i + f.length > bytes.length) break;
    if (want.has(f.name) || f.name === 'ATT') {
      const row: Row = {};
      const base = i + 3;
      f.readers.forEach(([off, read], k) => { row[f.columns[k]] = read(view, base + off); });
      if (want.has(f.name)) messages[f.name].push(row);
      const t = row.TimeUS as number | undefined;
      if (typeof t === 'number' && t > 0) { firstUs = Math.min(firstUs, t); lastUs = Math.max(lastUs, t); }
    }
    i += f.length;
  }
  return { messages, formats: [...formats.values()].map(f => f.name), durationS: lastUs > firstUs ? (lastUs - firstUs) / 1e6 : 0 };
}

export interface MagFitCheck {
  durationS: number;
  airborneS: number;
  compasses: number[];
  yawSectors: number;
  throttleSpan: number;
  currentSpan: number;
  issues: string[];
}

/** Checks a log against the data a good MagFit needs (yaw coverage, throttle sweep, compass data). */
export function checkMagFitLog(log: DataFlashLog): MagFitCheck {
  const att = log.messages.ATT ?? [];
  const ctun = log.messages.CTUN ?? [];
  const mag = log.messages.MAG ?? [];
  const bat = log.messages.BAT ?? [];
  const issues: string[] = [];

  const airborne = ctun.filter(r => Number(r.ThO ?? 0) > 0.1);
  const airborneS = airborne.length > 1 ? (Number(airborne[airborne.length - 1].TimeUS) - Number(airborne[0].TimeUS)) / 1e6 : 0;
  const t0 = airborne.length ? Number(airborne[0].TimeUS) : 0;
  const t1 = airborne.length ? Number(airborne[airborne.length - 1].TimeUS) : 0;
  const inAir = (r: Row) => Number(r.TimeUS) >= t0 && Number(r.TimeUS) <= t1;

  const sectors = new Set<number>();
  att.filter(inAir).forEach(r => sectors.add(Math.floor((((Number(r.Yaw) % 360) + 360) % 360) / 30)));
  const thr = airborne.map(r => Number(r.ThO));
  const throttleSpan = thr.length ? Math.max(...thr) - Math.min(...thr) : 0;
  const cur = bat.filter(inAir).map(r => Number(r.Curr ?? 0));
  const currentSpan = cur.length ? Math.max(...cur) - Math.min(...cur) : 0;
  const compasses = [...new Set(mag.map(r => Number(r.I ?? 0)))].sort();

  if (!mag.length) issues.push('No MAG messages. Enable compass logging in LOG_BITMASK.');
  if (!att.length) issues.push('No ATT messages.');
  if (airborneS < 120) issues.push(`Only ${Math.round(airborneS)} s airborne. Fly 4 to 6 minutes.`);
  if (sectors.size < 9) issues.push(`Yaw covers ${sectors.size}/12 sectors. Do two slow full 360° yaw turns.`);
  if (throttleSpan < 0.2) issues.push(`Throttle span ${throttleSpan.toFixed(2)}. Add climbs, descents and fast legs.`);
  if (currentSpan < 5) issues.push(`Battery current barely varies (${currentSpan.toFixed(1)} A). Fit motor compensation against throttle.`);

  return { durationS: log.durationS, airborneS, compasses, yawSectors: sectors.size, throttleSpan, currentSpan, issues };
}
