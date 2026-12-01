import { computed, signal } from '@preact/signals';
import { vehicle } from '../vehicle/vehicle';
import { WebSerialTransport } from '../link/transport';
import { RtcmFramer, decodeBase, distanceM, rtcmSystem } from './rtcm';
import type { BaseStation } from './rtcm';
import { BridgeSocket, buildGga, fetchSourceTable, openStream } from './ntrip';
import type { ByteSocket, MountPoint, NtripConfig } from './ntrip';
import { DemoCasterSocket } from './demoCaster';

export type SourceKind = 'ntrip' | 'serial';
export type CorrState = 'idle' | 'connecting' | 'streaming' | 'retrying' | 'error';

export interface NtripSettings extends NtripConfig {
  bridgeUrl: string;
  presetId: string;
  sendGga: boolean;
  ggaIntervalS: number;
  rememberPassword: boolean;
}

const STORE_KEY = 'efrx.ntrip.v1';

export const DEFAULT_SETTINGS: NtripSettings = {
  bridgeUrl: 'ws://localhost:2102/', presetId: 'auscors',
  caster: { host: 'ntrip.data.gnss.ga.gov.au', port: 2101, tls: false },
  mountpoint: '', username: '', password: '', version: 2, sendGga: true, ggaIntervalS: 10, rememberPassword: false,
};

function loadSettings(): NtripSettings {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* storage unavailable */ }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: NtripSettings): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...s, password: s.rememberPassword ? s.password : '' }));
  } catch { /* storage unavailable */ }
}

export const settings = signal<NtripSettings>(loadSettings());
export const corr = signal({
  kind: 'ntrip' as SourceKind,
  state: 'idle' as CorrState,
  message: '',
  label: '',
  since: 0,
});
export const corrStats = signal({
  bytes: 0, frames: 0, crcErrors: 0, packets: 0, lastFrameAt: 0, ggaSent: 0, lastGgaAt: 0,
  rate: 0,
  types: {} as Record<number, number>,
  systems: [] as string[],
  base: null as BaseStation | null,
});
export const mountpoints = signal<MountPoint[]>([]);
export const tableState = signal({ loading: false, error: '' });

export const correctionAge = computed(() => {
  const s = corrStats.value;
  return s.lastFrameAt ? (vehicle.now.value - s.lastFrameAt) / 1000 : null;
});

/** Distance from the vehicle to the base station in the stream: the RTK baseline. */
export const baselineKm = computed(() => {
  const b = corrStats.value.base;
  const g = vehicle.gpsDetail.value[0];
  if (!b || !g || g.fix < 2) return null;
  return distanceM(b.lat, b.lon, g.lat, g.lon) / 1000;
});

let socket: ByteSocket | null = null;
let serial: WebSerialTransport | null = null;
let framer = new RtcmFramer();
let sendGga: ((gga: string) => void) | null = null;
let ggaTimer: ReturnType<typeof setInterval> | null = null;
let statTimer: ReturnType<typeof setInterval> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;
let stopping = false;
let rateWindow: [number, number][] = [];
let demoMode = false;

function resetStats(): void {
  framer = new RtcmFramer();
  rateWindow = [];
  corrStats.value = { bytes: 0, frames: 0, crcErrors: 0, packets: 0, lastFrameAt: 0, ggaSent: 0, lastGgaAt: 0, rate: 0, types: {}, systems: [], base: corrStats.value.base };
}

function onBytes(data: Uint8Array): void {
  const frames = framer.push(data);
  const s = corrStats.value;
  const types = { ...s.types };
  let packets = s.packets;
  let base = s.base;
  const systems = new Set(s.systems);
  for (const f of frames) {
    if (vehicle.linkOk.value) packets += vehicle.injectRtcm(f.bytes);
    types[f.type] = (types[f.type] ?? 0) + 1;
    const sys = rtcmSystem(f.type);
    if (sys) systems.add(sys);
    if (f.type === 1005 || f.type === 1006) base = decodeBase(f.bytes) ?? base;
  }
  rateWindow.push([Date.now(), data.length]);
  corrStats.value = {
    ...s, bytes: framer.stats.bytes, frames: framer.stats.frames, crcErrors: framer.stats.crcErrors, packets, types, base,
    systems: [...systems].sort(), lastFrameAt: frames.length ? Date.now() : s.lastFrameAt,
  };
}

function startStatTimer(): void {
  if (statTimer) clearInterval(statTimer);
  statTimer = setInterval(() => {
    const cutoff = Date.now() - 5000;
    rateWindow = rateWindow.filter(([t]) => t >= cutoff);
    const bytes = rateWindow.reduce((n, [, b]) => n + b, 0);
    corrStats.value = { ...corrStats.value, rate: bytes / 5 };
  }, 1000);
}

function stopTimers(): void {
  for (const t of [ggaTimer, statTimer]) if (t) clearInterval(t);
  if (retryTimer) clearTimeout(retryTimer);
  ggaTimer = statTimer = retryTimer = null;
}

/** GGA from the vehicle's GPS1, or null until it has at least a 3D fix. */
export function currentGga(): string | null {
  const g = vehicle.gpsDetail.value[0];
  if (!g || g.fix < 3) return null;
  return buildGga(g.lat, g.lon, g.alt, g.sats, g.eph || 1);
}

function makeSocket(s: NtripSettings): ByteSocket {
  return demoMode ? new DemoCasterSocket() : new BridgeSocket(s.bridgeUrl, s.caster);
}

export function setDemoMode(on: boolean): void {
  demoMode = on;
}

export function isDemoMode(): boolean {
  return demoMode;
}

export async function loadMountpoints(): Promise<void> {
  const s = settings.value;
  tableState.value = { loading: true, error: '' };
  try {
    const list = await fetchSourceTable(makeSocket(s), s);
    mountpoints.value = list;
    tableState.value = { loading: false, error: list.length ? '' : 'The caster returned no mountpoints.' };
  } catch (err) {
    tableState.value = { loading: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function startNtrip(): void {
  stopCorrections();
  stopping = false;
  retries = 0;
  resetStats();
  corrStats.value = { ...corrStats.value, base: null };
  saveSettings(settings.value);
  connectNtrip();
  startStatTimer();
}

function connectNtrip(): void {
  const s = settings.value;
  const label = `${demoMode ? 'Demo caster' : `${s.caster.host}:${s.caster.port}`} / ${s.mountpoint}`;
  corr.value = { kind: 'ntrip', state: retries ? 'retrying' : 'connecting', message: retries ? `Reconnecting, attempt ${retries}` : 'Connecting to caster', label, since: Date.now() };
  socket = makeSocket(s);
  const initial = s.sendGga ? currentGga() ?? undefined : undefined;
  sendGga = openStream(socket, s, {
    onStreaming: () => {
      retries = 0;
      corr.value = { ...corr.value, state: 'streaming', message: 'Receiving corrections', since: Date.now() };
      if (initial) corrStats.value = { ...corrStats.value, ggaSent: corrStats.value.ggaSent + 1, lastGgaAt: Date.now() };
    },
    onData: onBytes,
    onError: msg => {
      if (stopping) return;
      socket = null;
      sendGga = null;
      const permanent = /401|403|404|not found|source table|refused the username/i.test(msg);
      if (permanent || retries >= 20) {
        stopTimers();
        corr.value = { ...corr.value, state: 'error', message: msg };
        return;
      }
      retries++;
      const delay = Math.min(30000, 2000 * 2 ** Math.min(retries - 1, 4));
      corr.value = { ...corr.value, state: 'retrying', message: `${msg} Retrying in ${Math.round(delay / 1000)} s.` };
      retryTimer = setTimeout(connectNtrip, delay);
    },
  }, initial);
  if (ggaTimer) clearInterval(ggaTimer);
  if (s.sendGga) {
    ggaTimer = setInterval(() => {
      const gga = currentGga();
      if (gga && sendGga && corr.value.state === 'streaming') {
        sendGga(gga);
        corrStats.value = { ...corrStats.value, ggaSent: corrStats.value.ggaSent + 1, lastGgaAt: Date.now() };
      }
    }, Math.max(5, s.ggaIntervalS) * 1000);
  }
}

/** RTCM from a base receiver or radio plugged into this computer. */
export async function startSerial(baud: number): Promise<void> {
  stopCorrections();
  stopping = false;
  resetStats();
  corrStats.value = { ...corrStats.value, base: null };
  try {
    const t = await WebSerialTransport.request(baud);
    serial = t;
    t.onData = onBytes;
    t.onClose = reason => {
      if (stopping) return;
      serial = null;
      stopTimers();
      corr.value = { ...corr.value, state: 'error', message: reason ?? 'Serial port closed' };
    };
    await t.open();
    corr.value = { kind: 'serial', state: 'streaming', message: 'Reading RTCM from the serial port', label: t.label, since: Date.now() };
    startStatTimer();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    corr.value = { kind: 'serial', state: /No port selected/i.test(msg) ? 'idle' : 'error', message: /No port selected/i.test(msg) ? '' : msg, label: '', since: Date.now() };
  }
}

export function stopCorrections(): void {
  stopping = true;
  stopTimers();
  sendGga = null;
  if (socket) { socket.close(); socket = null; }
  if (serial) { void serial.close(); serial = null; }
  if (corr.value.state !== 'idle') corr.value = { ...corr.value, state: 'idle', message: 'Stopped' };
}

export const correctionsActive = computed(() => ['connecting', 'streaming', 'retrying'].includes(corr.value.state));
