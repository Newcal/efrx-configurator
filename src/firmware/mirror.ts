// Index of ArduPilot builds mirrored into the site by tools/mirror_firmware.py (see firmware.json).
import { signal } from '@preact/signals';
import type { FwRelease, FwVehicle } from './apj';

export interface MirrorEntry {
  vehicle: FwVehicle; release: FwRelease; board: string; path: string; boardId: number;
  version: string; versionFull: string; git: string; buildTime: number; size: number;
}
export interface MirrorIndex { generated: string; source: string; entries: MirrorEntry[] }

export const mirror = signal<MirrorIndex | null>(null);
const KEY = 'efrx-fw-index';
let loading: Promise<void> | null = null;

/** Loads the mirror index; keeps the last good copy so the version check still works offline. */
export function loadMirror(): Promise<void> {
  if (__SINGLE__) return Promise.resolve();
  if (!loading) {
    try { const c = localStorage.getItem(KEY); if (c) mirror.value = JSON.parse(c); } catch { /* storage blocked */ }
    loading = fetch(`./fw/index.json?t=${Date.now()}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((idx: MirrorIndex | null) => {
        if (!idx?.entries) return;
        mirror.value = idx;
        try { localStorage.setItem(KEY, JSON.stringify(idx)); } catch { /* storage blocked */ }
      })
      .catch(() => undefined);
  }
  return loading;
}

export function mirrored(vehicle: FwVehicle, release: FwRelease, board: string): MirrorEntry | undefined {
  return mirror.value?.entries.find(e => e.vehicle === vehicle && e.release === release && e.board === board);
}

/** Numeric compare of "4.6.2" style versions. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^V/i, '').split(/[.\-\s]/).map(n => parseInt(n, 10) || 0);
  const pb = b.replace(/^V/i, '').split(/[.\-\s]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** Latest stable version for a vehicle type, preferring the build for this exact board id. Heli shares Copter's numbers. */
export function latestStable(vehicle: FwVehicle, boardId?: number): MirrorEntry | undefined {
  const v = vehicle === 'Heli' ? 'Copter' : vehicle;
  const list = (mirror.value?.entries ?? []).filter(e => e.vehicle === v && e.release === 'stable' && e.version);
  const exact = list.find(e => boardId && e.boardId === boardId);
  if (exact) return exact;
  return list.sort((a, b) => compareVersions(b.version, a.version))[0];
}
