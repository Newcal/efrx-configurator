// ArduPilot parameter documentation (display name, description, units, range, values, bitmask), generated from
// ArduPilot's param_parse.py output by tools/gen_params.py. Loaded on demand as its own chunk (about 200 kB gzipped).
import { signal } from '@preact/signals';
import type { VehicleFamily } from '../mavlink/enums';

type Entry = (number | string | undefined)[];
interface Raw { v: string; s: string[]; p: Record<string, Entry | Record<string, Entry>> }

export interface ParamInfo {
  display: string;
  description: string;
  units: string;
  range: [number, number] | null;
  values: [number, string][] | null;
  bitmask: [number, string][] | null;
  reboot: boolean;
  readOnly: boolean;
  advanced: boolean;
  increment: number | null;
}

export const paramMeta = signal<Raw | null>(null);
let loading: Promise<void> | null = null;

export function loadParamMeta(): Promise<void> {
  if (!loading) {
    loading = import('./paramMeta.gen.json').then(m => { paramMeta.value = (m.default ?? m) as unknown as Raw; }).catch(() => { loading = null; });
  }
  return loading;
}

function pairs(s: string | undefined): [number, string][] | null {
  if (!s) return null;
  return s.split('|').map(kv => {
    const i = kv.indexOf(':');
    return [Number(kv.slice(0, i)), kv.slice(i + 1)] as [number, string];
  }).filter(([k]) => Number.isFinite(k));
}

const cache = new Map<string, ParamInfo | null>();

/** Documentation for one parameter on this vehicle type, or null when ArduPilot has none for it. */
export function paramInfo(name: string, family: VehicleFamily): ParamInfo | null {
  const raw = paramMeta.value;
  if (!raw) return null;
  const key = `${family}:${name}`;
  if (cache.has(key)) return cache.get(key)!;
  const node = raw.p[name];
  let e: Entry | undefined;
  if (Array.isArray(node)) e = node;
  else if (node) e = node[family] ?? node.copter ?? Object.values(node)[0];
  let info: ParamInfo | null = null;
  if (e) {
    const str = (i: unknown) => (typeof i === 'number' && i >= 0 ? raw.s[i] : '');
    const range = str(e[3]).split(' ').map(Number);
    const flags = typeof e[6] === 'number' ? e[6] : 0;
    info = {
      display: str(e[0]), description: str(e[1]), units: str(e[2]),
      range: range.length === 2 && range.every(Number.isFinite) ? [range[0], range[1]] : null,
      values: pairs(str(e[4])), bitmask: pairs(str(e[5])),
      reboot: (flags & 1) !== 0, readOnly: (flags & 2) !== 0, advanced: (flags & 4) !== 0,
      increment: e[7] !== undefined && e[7] !== null ? Number(e[7]) : null,
    };
  }
  cache.set(key, info);
  return info;
}

export function metaSource(): string {
  return paramMeta.value?.v ?? '';
}
