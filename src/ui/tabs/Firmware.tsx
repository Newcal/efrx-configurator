import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { vehicle } from '../../vehicle/vehicle';
import { MAV_CMD } from '../../mavlink/enums';
import { WebSerialTransport, webSerialSupported } from '../../link/transport';
import type { Transport } from '../../link/transport';
import { boardLabel, boardNames, firmwareUrl, parseApj } from '../../firmware/apj';
import { BOARDS } from '../../firmware/boards.gen';

/** Every flight controller build name, for picking a board whose id this version does not know yet. */
const ALL_BOARDS = [...new Set(Object.values(BOARDS).flat())].filter(n => !/periph|SimOnHardWare|-bl$|CAN|GPS|Node/i.test(n)).sort((a, b) => a.localeCompare(b));
import type { Apj, FwRelease, FwVehicle } from '../../firmware/apj';
import { Bootloader, BootloaderError, checkBoard, flashFirmware } from '../../firmware/bootloader';
import type { BoardInfo, FlashProgress } from '../../firmware/bootloader';
import { SimBootloader } from '../../firmware/simBootloader';
import { DemoTransport } from '../../link/demo';
import { setDemoMode } from '../../gnss/corrections';
import { compareVersions, latestStable, loadMirror, mirror, mirrored } from '../../firmware/mirror';
import { ConfirmButton, downloadText } from '../edits';
import { IconChip, IconDownload, IconInfo, IconUpload, IconWarn } from '../icons';

type Phase = 'idle' | 'rebooting' | 'finding' | 'need-port' | 'flashing' | 'starting' | 'done' | 'error';

const firmware = signal<Apj | null>(null);
const loadError = signal<{ text: string; url?: string } | null>(null);
const loadingFw = signal(false);
const phase = signal<Phase>('idle');
const progress = signal<FlashProgress | null>(null);
const flashError = signal('');
const lastInfo = signal<BoardInfo | null>(null);
const log = signal<string[]>([]);
const force = signal(false);

// What to download. Signals so the update dialog and the bootloader can preset them.
const selVehicle = signal<FwVehicle | null>(null);
const selRelease = signal<FwRelease>('stable');
const selBoard = signal('');

/** Remembered between sessions: the board and vehicle last seen, and the USB ids of its app and bootloader ports. */
interface Memo { boardId?: number; vehicle?: FwVehicle; app?: { vid?: number; pid?: number }; bl?: { vid?: number; pid?: number } }
const MEMO_KEY = 'efrx-fw-memo';
function readMemo(): Memo { try { return JSON.parse(localStorage.getItem(MEMO_KEY) ?? '{}'); } catch { return {}; } }
function writeMemo(patch: Memo): void { try { localStorage.setItem(MEMO_KEY, JSON.stringify({ ...readMemo(), ...patch })); } catch { /* storage blocked */ } }
const knownBoard = signal(readMemo().boardId ?? 0);
let demoFlash = false;

const STEP_LABEL: Record<string, string> = {
  identify: 'Identify', 'erase-extf': 'Erase ext', 'program-extf': 'Write ext', 'verify-extf': 'Verify ext',
  erase: 'Erase', program: 'Write', verify: 'Verify', reboot: 'Reboot', start: 'Start', done: 'Done',
};
const STEPS = ['identify', 'erase', 'program', 'verify', 'reboot', 'start'];

function addLog(line: string): void {
  log.value = [...log.value.slice(-80), `${new Date().toLocaleTimeString()}  ${line}`];
}

export function detectedBoardId(): number {
  const bv = vehicle.boardVersion.value;
  return bv ? bv >>> 16 : knownBoard.value;
}

export function defaultVehicle(): FwVehicle {
  if (!vehicle.connected.value) return readMemo().vehicle ?? 'Copter';
  switch (vehicle.family.value) {
    case 'plane': return 'Plane';
    case 'rover': return 'Rover';
    case 'sub': return 'Sub';
    default: return vehicle.mavType.value === 4 ? 'Heli' : 'Copter';
  }
}

const curVehicle = () => selVehicle.value ?? defaultVehicle();
/** Board folder to download: the user's pick, else the plain board name for the detected id. */
function curBoard(id = detectedBoardId()): string {
  const names = id ? boardNames(id) : [];
  if (selBoard.value && (!names.length || names.includes(selBoard.value))) return selBoard.value;
  return names[0] ?? selBoard.value;
}

async function loadFromText(text: string, name: string): Promise<boolean> {
  loadError.value = null;
  try {
    const apj = await parseApj(text, name);
    firmware.value = apj;
    addLog(`Loaded ${name}: ${apj.summary || boardLabel(apj.boardId)} (board id ${apj.boardId}), ${(apj.image.length / 1024).toFixed(0)} kB${apj.gitIdentity ? `, git ${apj.gitIdentity}` : ''}`);
    return true;
  } catch (e) {
    firmware.value = null;
    loadError.value = { text: (e as Error).message };
    return false;
  }
}

async function loadOnline(url: string, mirrorPath?: string): Promise<boolean> {
  loadingFw.value = true;
  loadError.value = null;
  try {
    // The EFRX mirror on this site first: firmware.ardupilot.org refuses downloads started by other websites
    if (mirrorPath) {
      const m = await fetch(`./fw/${mirrorPath}`, { cache: 'no-cache' }).catch(() => null);
      if (m?.ok) return await loadFromText(await m.text(), `EFRX mirror: ${mirrorPath.split('/').slice(-3).join('/')}`);
    }
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status === 404 ? 'No build of this vehicle and release for that board on firmware.ardupilot.org.' : `firmware.ardupilot.org answered ${res.status}.`);
    return await loadFromText(await res.text(), url.split('/').slice(-2).join('/'));
  } catch (e) {
    const msg = (e as Error).message;
    loadError.value = {
      text: /fetch|network|cors|load failed/i.test(msg)
        ? 'This build is not in the EFRX mirror and firmware.ardupilot.org refuses direct browser downloads. Open the link below to save the .apj, then use Open .apj. To mirror this board, add it to firmware.json in the repo.'
        : msg,
      url,
    };
    return false;
  } finally {
    loadingFw.value = false;
  }
}

/** Downloads the selected build for a board id (from the mirror when it has it). */
async function loadFor(id: number): Promise<boolean> {
  await loadMirror();
  const board = curBoard(id);
  if (!board) return false;
  const vt = curVehicle();
  const rel = selRelease.value;
  return loadOnline(firmwareUrl(vt, rel, board), mirrored(vt, rel, board)?.path);
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const sameUsb = (p: SerialPort, id?: { vid?: number; pid?: number }) => {
  const i = p.getInfo();
  return !!id?.vid && i.usbVendorId === id.vid && i.usbProductId === id.pid;
};

/** Polls the ports this site may already open (no picker needed) until one passes the test. */
async function findPort(want: (p: SerialPort) => boolean, test: (p: SerialPort) => Promise<Transport | null>, ms: number): Promise<Transport | null> {
  if (!webSerialSupported()) return null;
  const end = Date.now() + ms;
  const tried = new Set<SerialPort>();
  while (Date.now() < end) {
    for (const p of await navigator.serial.getPorts()) {
      if (tried.has(p) || p.readable || !want(p)) continue;
      tried.add(p);
      const t = await test(p);
      if (t) return t;
    }
    await sleep(500);
    tried.clear();
  }
  return null;
}

/** Opens a port and checks a bootloader answers. Returns the open link, or null. */
async function tryBootloader(p: SerialPort): Promise<Transport | null> {
  const t = new WebSerialTransport(p, 115200);
  try {
    await t.open();
    if (await new Bootloader(t).alive(400)) return t;
  } catch { /* busy or gone */ }
  try { await t.close(); } catch { /* ignore */ }
  return null;
}

/** Step 1 when connected over MAVLink: reboot into the bootloader. The USB port re-enumerates, so the link drops. */
async function rebootToBootloader(): Promise<void> {
  flashError.value = '';
  progress.value = null;
  const id = detectedBoardId();
  knownBoard.value = id;
  writeMemo({ boardId: id, vehicle: defaultVehicle() });
  demoFlash = vehicle.linkLabel.value.startsWith('Demo');
  const link = vehicle.link;
  if (link instanceof WebSerialTransport) {
    const i = link.port.getInfo();
    writeMemo({ app: { vid: i.usbVendorId, pid: i.usbProductId } });
  }
  phase.value = 'rebooting';
  addLog(`Rebooting ${boardLabel(id)} (${vehicle.version.value}) into its bootloader`);
  void vehicle.command(MAV_CMD.PREFLIGHT_REBOOT_SHUTDOWN, [3], 800, 0);
  await sleep(900);
  await vehicle.disconnect();
  if (demoFlash) { phase.value = 'need-port'; return; }

  // A bootloader port this site was allowed to open before can be found without the picker
  phase.value = 'finding';
  addLog('Looking for the bootloader port');
  const memo = readMemo();
  const bl = await findPort(p => !memo.bl || sameUsb(p, memo.bl) || sameUsb(p, memo.app), tryBootloader, 9000);
  if (bl) { await runFlash(bl); return; }
  addLog('Bootloader port not allowed yet: pick it in the list');
  phase.value = 'need-port';
}

/** Picks the port (user gesture), then identifies the board, gets the firmware if needed, flashes and reconnects. */
async function connectAndFlash(make: () => Promise<Transport>): Promise<void> {
  flashError.value = '';
  let link: Transport | null = null;
  try {
    link = await make();
    await link.open();
  } catch (e) {
    const msg = (e as Error).message;
    if (/No port selected/i.test(msg)) return;
    flashError.value = `Could not open the port: ${msg}`;
    addLog(flashError.value);
    phase.value = 'error';
    return;
  }
  // ArduPilot uses the same USB ids for the firmware and the bootloader, so the picked port is often the running
  // firmware. No bootloader reply: talk MAVLink on it and reboot it into the bootloader, like Mission Planner.
  if (link instanceof WebSerialTransport && !(await new Bootloader(link).alive(800))) {
    const port = link.port;
    try { await link.close(); } catch { /* ignore */ }
    addLog('No bootloader on this port: trying it as running ArduPilot');
    phase.value = 'finding';
    try {
      await vehicle.connect(new WebSerialTransport(port, 115200));
      for (let i = 0; i < 25 && !vehicle.linkOk.value; i++) await sleep(200);
    } catch { /* not MAVLink either */ }
    if (vehicle.linkOk.value) {
      for (let i = 0; i < 15 && !vehicle.version.value; i++) await sleep(200);
      await rebootToBootloader();
      return;
    }
    await vehicle.disconnect();
    flashError.value = 'This port answers neither as a bootloader nor as ArduPilot. Unplug the board, plug it back in without holding any button, then press Connect at the top and pick its usbmodem (Mac) or COM (Windows) port, and Flash from here.';
    addLog(`Failed: ${flashError.value}`);
    phase.value = 'error';
    return;
  }
  if (link instanceof WebSerialTransport) {
    const i = link.port.getInfo();
    writeMemo({ bl: { vid: i.usbVendorId, pid: i.usbProductId } });
  }
  await runFlash(link);
}

async function runFlash(link: Transport): Promise<void> {
  flashError.value = '';
  progress.value = null;
  phase.value = 'flashing';
  addLog(`Opened ${link.label}`);
  const blPort: SerialPort | null = link instanceof WebSerialTransport ? link.port : null;
  demoFlash = link instanceof SimBootloader;
  try {
    const bl = new Bootloader(link);
    progress.value = { step: 'identify', done: 0, total: 1, message: 'Talking to the bootloader' };
    const info = await bl.identify();
    knownBoard.value = info.boardId;
    writeMemo({ boardId: info.boardId });
    addLog(`Bootloader rev ${info.blRev}: ${boardLabel(info.boardId)} (board id ${info.boardId}), flash ${(info.flashSize / 1024).toFixed(0)} kB`);

    // Get the right firmware automatically when none is loaded, or the loaded one is for another board
    let apj = firmware.value;
    if (!apj || (apj.boardId !== info.boardId && !force.value)) {
      addLog(`Downloading ${curVehicle()} ${selRelease.value} for ${curBoard(info.boardId)}`);
      if (!(await loadFor(info.boardId))) throw new BootloaderError(`Could not get firmware for ${boardLabel(info.boardId)}: ${loadError.value?.text ?? 'no build found'}. Open an .apj, then flash again.`);
      apj = firmware.value!;
    }

    let lastStep = '';
    await flashFirmware(bl, apj, p => {
      if (p.step === 'done') return;
      progress.value = p;
      if (p.step !== lastStep) { lastStep = p.step; addLog(p.message); }
    }, { force: force.value, info });
    lastInfo.value = info;
    addLog('Flashed and CRC verified. Sent boot command');
  } catch (e) {
    const msg = (e as Error).message;
    flashError.value = e instanceof BootloaderError ? msg : `Serial error: ${msg}`;
    addLog(`Failed: ${flashError.value}`);
    phase.value = 'error';
    try { await link.close(); } catch { /* ignore */ }
    return;
  }
  try { await link.close(); } catch { /* port gone after reboot */ }
  await startAndReconnect(blPort);
}

/** After BOOT: check the board left the bootloader and reconnect MAVLink to the new firmware. */
async function startAndReconnect(blPort: SerialPort | null): Promise<void> {
  phase.value = 'starting';
  progress.value = { step: 'start', done: 0, total: 1, message: 'Starting the new firmware' };
  addLog('Waiting for the new firmware to start');
  if (demoFlash || !blPort) {
    await sleep(1500);
    if (demoFlash) {
      setDemoMode(true);
      await vehicle.connect(new DemoTransport());
    }
  } else {
    await sleep(2500);
    // Still a bootloader on the same port: the board did not start the firmware
    const stuck = await tryBootloader(blPort);
    if (stuck) {
      try { await stuck.close(); } catch { /* ignore */ }
      flashError.value = 'The board is still in its bootloader after the boot command. Unplug and replug USB: if it stays in the bootloader (fast blinking), flash again. Copy the log below and send it to me.';
      addLog('Bootloader still answering after BOOT');
      phase.value = 'error';
      return;
    }
    const memo = readMemo();
    const app = await findPort(p => !memo.app || sameUsb(p, memo.app) || !sameUsb(p, memo.bl), async p => {
      const t = new WebSerialTransport(p, 115200);
      try {
        await vehicle.connect(t);
        for (let i = 0; i < 30 && !vehicle.linkOk.value; i++) await sleep(200);
        if (vehicle.linkOk.value) return t;
      } catch { /* not this one */ }
      await vehicle.disconnect();
      return null;
    }, 15000);
    if (!app) {
      addLog('Firmware started, but its port is not allowed yet: press Connect and pick it');
      phase.value = 'done';
      return;
    }
  }
  for (let i = 0; i < 25 && !vehicle.version.value; i++) await sleep(200);
  addLog(vehicle.version.value ? `Connected: ${vehicle.version.value}` : 'Connected');
  phase.value = 'done';
}

function pickPort(): Promise<Transport> {
  return navigator.serial.requestPort().then(port => new WebSerialTransport(port, 115200));
}

function demoPort(): Promise<Transport> {
  return Promise.resolve(new SimBootloader({ boardId: knownBoard.value || 1063 }));
}

// ---------------------------------------------------------------- UI

function Source() {
  const vt = curVehicle();
  const rel = selRelease.value;
  const id = detectedBoardId();
  const names = id ? boardNames(id) : [];
  const board = curBoard(id);
  const fileRef = useRef<HTMLInputElement>(null);
  const url = board ? firmwareUrl(vt, rel, board) : '';
  const entry = board ? mirrored(vt, rel, board) : undefined;
  const latest = latestStable(vt, id || undefined);
  const onFc = vehicle.version.value;
  const behind = !!(latest && onFc && compareVersions(onFc, latest.version) < 0);
  const connected = vehicle.connected.value;

  useEffect(() => { void loadMirror(); }, []);
  // Connected and nothing loaded yet: fetch the matching build straight away, so flashing is one button
  useEffect(() => {
    const apj = firmware.value;
    if (connected && id && entry && !loadingFw.value && phase.value === 'idle' && (!apj || apj.boardId !== id)) void loadOnline(url, entry.path);
  }, [connected, id, entry?.path]);

  return (
    <section class="panel" style={{ gap: '14px' }}>
      <div class="panel-head"><h2>Firmware</h2>{firmware.value && <span class="fix-pill rtk-fixed">Loaded</span>}</div>
      <div class="form-grid">
        <label class="field" for="fw-veh">
          <span>Vehicle</span>
          <select id="fw-veh" value={vt} onChange={e => { selVehicle.value = (e.target as HTMLSelectElement).value as FwVehicle; firmware.value = null; }}>
            {(['Copter', 'Heli', 'Plane', 'Rover', 'Sub'] as FwVehicle[]).map(v => <option value={v}>{v === 'Plane' ? 'Plane (incl. QuadPlane)' : v}</option>)}
          </select>
        </label>
        <label class="field" for="fw-rel">
          <span>Release</span>
          <select id="fw-rel" value={rel} onChange={e => { selRelease.value = (e.target as HTMLSelectElement).value as FwRelease; firmware.value = null; }}>
            <option value="stable">Stable</option>
            <option value="beta">Beta</option>
            <option value="latest">Latest (dev)</option>
          </select>
        </label>
        <label class="field" for="fw-board">
          <span>Board</span>
          {names.length > 1 ? (
            <select id="fw-board" value={board} onChange={e => { selBoard.value = (e.target as HTMLSelectElement).value; firmware.value = null; }}>
              {names.map(n => <option value={n}>{n}</option>)}
            </select>
          ) : (
            <>
              <input id="fw-board" type="text" readOnly={names.length === 1} value={board} list={names.length ? undefined : 'fw-board-list'}
                placeholder={id && !names.length ? 'Unknown board id: type or pick the board name' : connected ? '' : 'Detected when the bootloader connects'}
                onInput={e => { selBoard.value = (e.target as HTMLInputElement).value.trim(); firmware.value = null; }} />
              {!names.length && <datalist id="fw-board-list">{ALL_BOARDS.map(n => <option value={n} />)}</datalist>}
            </>
          )}
          <span class="name">{id ? `${connected ? 'detected' : 'last seen'}: board id ${id}` : 'detected automatically'}</span>
        </label>
      </div>
      {rel !== 'stable' && <div class="alert"><IconWarn /><span>{rel === 'beta' ? 'Beta builds are for testing. Fly them with care.' : 'Latest is the untested development build. Bench test only.'}</span></div>}
      <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
        <button class="btn" type="button" disabled={!url || loadingFw.value || phase.value === 'flashing'} onClick={() => void loadOnline(url, entry?.path)}>
          <IconDownload />{loadingFw.value ? 'Downloading' : entry ? `Download ${vt} ${entry.version || rel}` : 'Download from ArduPilot'}
        </button>
        <button class="btn" type="button" disabled={phase.value === 'flashing'} onClick={() => fileRef.current?.click()}><IconUpload />Open .apj</button>
        <input ref={fileRef} type="file" accept=".apj,application/json" hidden onChange={e => {
          const f = (e.target as HTMLInputElement).files?.[0];
          if (f) void f.text().then(t => loadFromText(t, f.name));
          (e.target as HTMLInputElement).value = '';
        }} />
      </div>
      {entry ? (
        <div class="muted" style={{ fontSize: '12px' }}>
          From the EFRX mirror of firmware.ardupilot.org: {entry.versionFull || entry.version}{entry.git ? `, git ${entry.git}` : ''}, {(entry.size / 1024).toFixed(0)} kB file. Mirror refreshed {new Date(mirror.value!.generated).toLocaleDateString()}.
        </div>
      ) : url ? (
        <div class="mono muted" style={{ fontSize: '11px', overflowWrap: 'anywhere' }}>{url}{mirror.value ? ' (not mirrored, direct download may be refused)' : ''}</div>
      ) : !connected ? (
        <div class="muted" style={{ fontSize: '12px' }}>No need to choose: the board is identified by its bootloader and the matching {vt} {rel} build is downloaded when you flash.</div>
      ) : null}
      {onFc && latest && (
        <div class={`alert ${behind ? '' : 'info'}`}>
          {behind ? <IconWarn /> : <IconInfo />}
          <span>{behind ? `The FC runs ${onFc}, latest stable ${vt === 'Heli' ? 'Copter' : vt} is V${latest.version}.` : `The FC runs ${onFc}, which is the latest stable (V${latest.version}).`}</span>
        </div>
      )}
      {loadError.value && (
        <div class="alert bad"><IconWarn /><span>{loadError.value.text}{loadError.value.url && <> <a href={loadError.value.url} target="_blank" rel="noreferrer">Open the .apj link</a></>}</span></div>
      )}
    </section>
  );
}

function Loaded() {
  const apj = firmware.value;
  if (!apj) return null;
  const id = detectedBoardId();
  const mismatch = id && id !== apj.boardId && !(id === 33 && apj.boardId === 9);
  return (
    <section class="panel" style={{ gap: '10px' }}>
      <div class="panel-head"><h2>Ready to flash</h2><span class="mono muted">{apj.fileName}</span></div>
      <div class="kv">
        <span>Board</span><span class="mono">{apj.summary || boardLabel(apj.boardId)} · id {apj.boardId}</span>
        <span>Image</span><span class="mono">{(apj.image.length / 1024).toFixed(0)} kB{apj.extfSize ? ` + ${(apj.extfSize / 1024).toFixed(0)} kB external` : ''}</span>
        {apj.gitIdentity && <><span>Git</span><span class="mono">{apj.gitIdentity}</span></>}
        {apj.buildTime > 0 && <><span>Built</span><span class="mono">{new Date(apj.buildTime * 1000).toLocaleString()}</span></>}
        {vehicle.version.value && <><span>On the FC now</span><span class="mono">{vehicle.version.value}</span></>}
      </div>
      {mismatch ? (
        <div class="alert bad"><IconWarn /><span>This firmware is for board id {apj.boardId} ({boardLabel(apj.boardId)}), the connected board reports id {id} ({boardLabel(id)}). The bootloader check will stop it.</span></div>
      ) : null}
    </section>
  );
}

function copyLog(): void {
  const text = log.value.join('\n');
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

function Flash() {
  const apj = firmware.value;
  const ph = phase.value;
  const p = progress.value;
  const connected = vehicle.connected.value;
  const serial = webSerialSupported();
  const pct = p ? Math.round((p.done / Math.max(1, p.total)) * 100) : 0;
  const stepIndex = p ? STEPS.indexOf(p.step.replace('-extf', '')) : -1;
  const [copied, setCopied] = useState(false);
  const canStandalone = !!apj || !!mirror.value;

  return (
    <section class="panel" style={{ gap: '14px' }}>
      <div class="panel-head"><h2>Flash</h2>{(ph === 'flashing' || ph === 'starting') && <span class="mono muted">{p?.message}</span>}</div>

      {(ph === 'idle' || ph === 'error' || ph === 'done') && (
        <>
          <ol class="steps">
            <li>Props off. USB connected; a battery is not needed.</li>
            {connected
              ? <li>EFRX reboots the board into its bootloader, flashes, verifies and reconnects to the new firmware.</li>
              : <li>Easiest: connect to the board normally first (Connect, USB), then come back here and press Flash; EFRX reboots it into its bootloader. Otherwise press the button below within 2 s of plugging the board in and pick its port (usbmodem on a Mac, COM on Windows). Do not hold the BOOT button while plugging in: that starts the chip's DFU mode, which is not a serial port and does not show in the list.</li>}
            <li>The first time only, Chrome asks you to pick the bootloader port (it often has "BL" in its name). After that it is found automatically.</li>
            <li>Takes about 30 s to 1 min. Do not unplug.</li>
          </ol>
          <p class="muted" style={{ fontSize: '12px', margin: 0 }}>Parameters are kept across firmware updates. Save a backup first anyway.</p>
          <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
            {connected && (
              <button class="btn" type="button" disabled={!vehicle.params.value.size}
                onClick={() => downloadText(`efrx-params-before-flash-${new Date().toISOString().slice(0, 10)}.param`, vehicle.paramFileText())}>
                <IconDownload />Backup params
              </button>
            )}
            {connected ? (
              <ConfirmButton class="btn primary" label={<><IconChip />{apj ? `Flash ${apj.summary || 'firmware'}` : 'Flash'}</>}
                ask="Reboot the FC into its bootloader and flash?" yes="Flash"
                disabled={!apj || vehicle.armed.value || loadingFw.value} onConfirm={() => void rebootToBootloader()} />
            ) : (
              <>
                {serial && <button class="btn primary" type="button" disabled={!canStandalone} onClick={() => void connectAndFlash(pickPort)}><IconChip />Connect to bootloader and flash</button>}
                <button class="btn outline" type="button" onClick={() => void connectAndFlash(demoPort)}>Flash the demo board</button>
              </>
            )}
          </div>
          {vehicle.armed.value && <div class="alert bad"><IconWarn /><span>Disarm before flashing.</span></div>}
          {connected && !apj && <div class="muted" style={{ fontSize: '12px' }}>{loadingFw.value ? 'Downloading the firmware' : 'Download or open a firmware first.'}</div>}
        </>
      )}

      {ph === 'rebooting' && <div class="alert info"><IconInfo /><span>Rebooting into the bootloader.</span></div>}
      {ph === 'finding' && <div class="alert info"><IconInfo /><span>Waiting for the bootloader port to appear.</span></div>}

      {ph === 'need-port' && (
        <>
          <div class="alert info"><IconInfo /><span>The board is in its bootloader. Pick its port to start flashing (look for "BL" in the name). Chrome remembers it for next time.</span></div>
          <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
            {demoFlash
              ? <button class="btn primary" type="button" onClick={() => void connectAndFlash(demoPort)}><IconChip />Connect demo bootloader and flash</button>
              : <button class="btn primary" type="button" disabled={!serial} onClick={() => void connectAndFlash(pickPort)}><IconChip />Select bootloader port</button>}
            <button class="btn" type="button" onClick={() => { phase.value = 'idle'; }}>Cancel</button>
          </div>
        </>
      )}

      {(ph === 'flashing' || ph === 'starting' || (ph === 'done' && p)) && (
        <>
          <div class="fw-steps">
            {STEPS.map((st, i) => <span class={i < stepIndex || ph === 'done' ? 'done' : i === stepIndex ? 'now' : ''}>{STEP_LABEL[st]}</span>)}
          </div>
          <div class="bar tall"><span style={{ width: `${ph === 'done' ? 100 : ph === 'starting' ? 100 : pct}%` }} /></div>
          {p?.step === 'program' && ph === 'flashing' && <div class="mono muted" style={{ fontSize: '12px' }}>{(p.done / 1024).toFixed(0)} / {(p.total / 1024).toFixed(0)} kB</div>}
        </>
      )}

      {ph === 'done' && (
        <div class="alert info"><IconInfo /><span>
          {connected
            ? `Flashed, verified and reconnected${vehicle.version.value ? `: ${vehicle.version.value}` : ''}. Check the pre-arm messages on the Setup tab.`
            : 'Flashed and verified, and the board left the bootloader. Its port is new to Chrome, so press Back to connect, then Connect and pick it once.'}
        </span></div>
      )}
      {ph === 'error' && flashError.value && (
        <div class="alert bad"><IconWarn /><span>{flashError.value}</span></div>
      )}
      {ph === 'error' && /board id/.test(flashError.value) && (
        <label class="row" style={{ gap: '8px', fontSize: '13px', color: 'var(--text-2)' }}>
          <input type="checkbox" checked={force.value} onChange={e => { force.value = (e.target as HTMLInputElement).checked; }} />
          Flash anyway (only for boards you know are compatible)
        </label>
      )}
      {log.value.length > 0 && (
        <>
          <pre class="fw-log" aria-label="Flash log">{log.value.join('\n')}</pre>
          <div class="row"><button class="btn small" type="button" onClick={() => { copyLog(); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? 'Copied' : 'Copy log'}</button></div>
        </>
      )}
    </section>
  );
}

export function Firmware() {
  return (
    <>
      <div class="page-head">
        <div><h1>FIRMWARE</h1><div class="meta">Update ArduPilot over USB with the board's bootloader, like Mission Planner's Install Firmware.</div></div>
      </div>
      {__SINGLE__ && <div class="alert info"><IconInfo /><span>USB is blocked in this embedded preview. The demo board shows the whole flow; use the installed app for real boards.</span></div>}
      <div class="grid">
        <div style={{ display: 'grid', gap: '16px', minWidth: 0 }}>
          <Source />
          <Loaded />
        </div>
        <Flash />
      </div>
    </>
  );
}

/** Firmware page when no MAVLink connection is open (new board, or after a reboot to bootloader). */
export function FirmwareStandalone({ onBack }: { onBack: () => void }) {
  return (
    <div class="standalone">
      <div class="row" style={{ justifyContent: 'space-between' }}>
        <button class="btn small" type="button" onClick={onBack}>Back to connect</button>
        <span class="mono muted" style={{ fontSize: '12px' }}>v{__APP_VERSION__}</span>
      </div>
      <Firmware />
    </div>
  );
}

export function firmwareBusy(): boolean {
  return ['flashing', 'need-port', 'rebooting', 'finding', 'starting'].includes(phase.value);
}

/** Preset by the "firmware update available" dialog. */
export function prepareUpdate(): void {
  selRelease.value = 'stable';
  if (phase.value === 'done' || phase.value === 'error') phase.value = 'idle';
}
