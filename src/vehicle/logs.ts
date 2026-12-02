import { vehicle } from './vehicle';
import type { MavMessage } from '../mavlink/types';

export interface LogEntry { id: number; size: number; timeUtc: number }

/** File name for a downloaded log, e.g. log_428_2026-12-02_14-30-16.bin (local time), or log_428_nodate.bin. */
export function logFileName(e: LogEntry): string {
  if (!e.timeUtc) return `log_${e.id}_nodate.bin`;
  const d = new Date(e.timeUtc * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `log_${e.id}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.bin`;
}

const CHUNK = 90;

/** LOG_REQUEST_LIST, collecting LOG_ENTRY replies until the last one arrives or the link goes quiet. */
export function listLogs(timeoutMs = 4000): Promise<LogEntry[]> {
  return new Promise((resolve, reject) => {
    const entries = new Map<number, LogEntry>();
    let last = -1;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (err?: string) => {
      clearTimeout(timer);
      off();
      if (err && !entries.size) reject(new Error(err));
      else resolve([...entries.values()].sort((a, b) => a.id - b.id));
    };
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(entries.size ? undefined : 'No reply to the log list request.'), timeoutMs); };
    const off = vehicle.onMessage((m: MavMessage) => {
      if (m.name !== 'LOG_ENTRY') return;
      const f = m.fields as Record<string, number>;
      if (f.num_logs === 0) { finish(); return; }
      if (f.id > 0) entries.set(f.id, { id: f.id, size: f.size, timeUtc: f.time_utc });
      last = f.last_log_num;
      if (f.id >= last) finish();
      else arm();
    });
    vehicle.send('LOG_REQUEST_LIST', { ...vehicle.target(), start: 0, end: 0xffff });
    arm();
  });
}

export interface DownloadProgress { received: number; size: number; rate: number; gapsFilled: number }

/**
 * Download one log. ArduPilot streams the requested range and ignores new requests on the same link
 * until it finishes, so missing pieces are requested one range at a time after the stream goes quiet.
 */
export function downloadLog(entry: LogEntry, onProgress: (p: DownloadProgress) => void, signal?: AbortSignal): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const size = entry.size;
    const data = new Uint8Array(size);
    const chunks = Math.ceil(size / CHUNK);
    const have = new Uint8Array(chunks);
    let received = 0;
    let gapsFilled = 0;
    let quiet: ReturnType<typeof setTimeout>;
    let stalls = 0;
    const start = performance.now();
    let lastReport = 0;

    const report = (force = false) => {
      const now = performance.now();
      if (!force && now - lastReport < 200) return;
      lastReport = now;
      onProgress({ received: Math.min(received, size), size, rate: received / Math.max(0.001, (now - start) / 1000), gapsFilled });
    };
    const finish = (err?: Error) => {
      clearTimeout(quiet);
      off();
      vehicle.send('LOG_REQUEST_END', vehicle.target());
      if (err) reject(err);
      else { report(true); resolve(data); }
    };
    /** First missing chunk up to the last missing chunk within the next 400: one request covers several small gaps. */
    const missingRange = (): [number, number] | null => {
      const first = have.indexOf(0);
      if (first < 0) return null;
      let last = first;
      for (let k = first; k < chunks && k - first < 400; k++) if (!have[k]) last = k;
      return [first * CHUNK, Math.min(size, (last + 1) * CHUNK) - first * CHUNK];
    };
    let expectEnd = size;
    const request = (ofs: number, count: number) => {
      expectEnd = Math.min(size, ofs + count);
      vehicle.send('LOG_REQUEST_DATA', { ...vehicle.target(), id: entry.id, ofs, count });
    };
    const nextGap = () => {
      const gap = missingRange();
      if (!gap) { finish(); return; }
      if (++stalls > 40) { finish(new Error(`Download stalled at ${Math.round((received / size) * 100)}%.`)); return; }
      gapsFilled++;
      request(gap[0], gap[1]);
      armQuiet();
    };
    // If the end of a requested range is lost, the link goes quiet and the next gap is requested after a pause.
    const armQuiet = () => {
      clearTimeout(quiet);
      quiet = setTimeout(nextGap, 600);
    };
    const off = vehicle.onMessage((m: MavMessage) => {
      if (m.name !== 'LOG_DATA') return;
      const f = m.fields as Record<string, any>;
      if (f.id !== entry.id) return;
      const idx = Math.floor(f.ofs / CHUNK);
      if (f.ofs % CHUNK === 0 && idx < chunks && !have[idx] && f.count > 0) {
        const bytes = (f.data as number[]).slice(0, f.count);
        data.set(bytes, f.ofs);
        have[idx] = 1;
        received += f.count;
        stalls = 0;
      }
      report();
      if (received >= size) finish();
      else if (f.ofs + f.count >= expectEnd) {
        // The requested range is complete; ask for what is still missing straight away.
        clearTimeout(quiet);
        quiet = setTimeout(nextGap, 30);
      } else armQuiet();
    });
    signal?.addEventListener('abort', () => finish(new Error('Cancelled')));
    if (!size) { finish(); return; }
    request(0, 0xffffffff);
    armQuiet();
  });
}

export function eraseAllLogs(): void {
  vehicle.send('LOG_ERASE', vehicle.target());
}
