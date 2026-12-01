import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { vehicle } from '../../vehicle/vehicle';
import { MAV_CMD } from '../../mavlink/enums';
import { WebSerialTransport, webSerialSupported } from '../../link/transport';
import type { Transport } from '../../link/transport';
import { boardLabel, boardNames, firmwareUrl, parseApj } from '../../firmware/apj';
import type { Apj, FwRelease, FwVehicle } from '../../firmware/apj';
import { Bootloader, BootloaderError, checkBoard, flashFirmware } from '../../firmware/bootloader';
import type { BoardInfo, FlashProgress } from '../../firmware/bootloader';
import { SimBootloader } from '../../firmware/simBootloader';
import { compareVersions, latestStable, loadMirror, mirror, mirrored } from '../../firmware/mirror';
import { ConfirmButton, downloadText } from '../edits';
import { IconChip, IconDownload, IconInfo, IconUpload, IconWarn } from '../icons';

type Phase = 'idle' | 'rebooting' | 'need-port' | 'flashing' | 'done' | 'error';

const firmware = signal<Apj | null>(null);
const loadError = signal<{ text: string; url?: string } | null>(null);
const loadingFw = signal(false);
const phase = signal<Phase>('idle');
const progress = signal<FlashProgress | null>(null);
const flashError = signal('');
const lastInfo = signal<BoardInfo | null>(null);
const log = signal<string[]>([]);
const force = signal(false);
/** Board id seen on the MAVLink link before rebooting, so a standalone flash still knows it. */
const knownBoard = signal(0);
let demoFlash = false;

const STEP_LABEL: Record<string, string> = {
  identify: 'Identify', 'erase-extf': 'Erase ext', 'program-extf': 'Write ext', 'verify-extf': 'Verify ext',
  erase: 'Erase', program: 'Write', verify: 'Verify', reboot: 'Reboot', done: 'Done',
};
const STEPS = ['identify', 'erase', 'program', 'verify', 'reboot'];

function addLog(line: string): void {
  log.value = [...log.value.slice(-60), `${new Date().toLocaleTimeString()}  ${line}`];
}

export function detectedBoardId(): number {
  const bv = vehicle.boardVersion.value;
  return bv ? bv >>> 16 : knownBoard.value;
}

export function defaultVehicle(): FwVehicle {
  switch (vehicle.family.value) {
    case 'plane': return 'Plane';
    case 'rover': return 'Rover';
    case 'sub': return 'Sub';
    default: return vehicle.mavType.value === 4 ? 'Heli' : 'Copter';
  }
}

async function loadFromText(text: string, name: string): Promise<void> {
  loadError.value = null;
  try {
    const apj = await parseApj(text, name);
    firmware.value = apj;
    addLog(`Loaded ${name}: ${apj.summary || boardLabel(apj.boardId)} (board id ${apj.boardId}), ${(apj.image.length / 1024).toFixed(0)} kB${apj.gitIdentity ? `, git ${apj.gitIdentity}` : ''}`);
  } catch (e) {
    firmware.value = null;
    loadError.value = { text: (e as Error).message };
  }
}

async function loadOnline(url: string, mirrorPath?: string): Promise<void> {
  loadingFw.value = true;
  loadError.value = null;
  try {
    // The EFRX mirror on this site first: firmware.ardupilot.org refuses downloads started by other websites
    if (mirrorPath) {
      const m = await fetch(`./fw/${mirrorPath}`, { cache: 'no-cache' }).catch(() => null);
      if (m?.ok) {
        await loadFromText(await m.text(), `EFRX mirror: ${mirrorPath.split('/').slice(-2).join('/')}`);
        loadingFw.value = false;
        return;
      }
    }
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status === 404 ? 'No build of this vehicle and release for that board on firmware.ardupilot.org.' : `firmware.ardupilot.org answered ${res.status}.`);
    await loadFromText(await res.text(), url.split('/').slice(-2).join('/'));
  } catch (e) {
    const msg = (e as Error).message;
    loadError.value = {
      text: /fetch|network|cors|load failed/i.test(msg)
        ? 'This build is not in the EFRX mirror and firmware.ardupilot.org refuses direct browser downloads. Open the link below to save the .apj, then use Open .apj. To mirror this board, add it to firmware.json in the repo.'
        : msg,
      url,
    };
  }
  loadingFw.value = false;
}

/** Step 1 when connected over MAVLink: reboot into the bootloader. The USB port re-enumerates, so the link drops. */
async function rebootToBootloader(): Promise<void> {
  flashError.value = '';
  knownBoard.value = detectedBoardId();
  demoFlash = vehicle.linkLabel.value.startsWith('Demo');
  phase.value = 'rebooting';
  addLog('Rebooting the flight controller into its bootloader');
  void vehicle.command(MAV_CMD.PREFLIGHT_REBOOT_SHUTDOWN, [3], 800, 0);
  await new Promise(r => setTimeout(r, 900));
  await vehicle.disconnect();
  phase.value = 'need-port';
}

async function connectAndFlash(make: () => Promise<Transport>): Promise<void> {
  const apj = firmware.value;
  if (!apj) return;
  flashError.value = '';
  progress.value = null;
  let link: Transport | null = null;
  try {
    link = await make();
    await link.open();
    phase.value = 'flashing';
    addLog(`Opened ${link.label}`);
    const bl = new Bootloader(link);
    let lastStep = '';
    const info = await flashFirmware(bl, apj, p => {
      progress.value = p;
      if (p.step !== lastStep) { lastStep = p.step; addLog(p.message); }
    }, { force: force.value });
    lastInfo.value = info;
    addLog(`Flashed and verified. Bootloader rev ${info.blRev}, board id ${info.boardId}, flash ${(info.flashSize / 1024).toFixed(0)} kB`);
    phase.value = 'done';
  } catch (e) {
    const msg = (e as Error).message;
    if (/No port selected/i.test(msg)) { phase.value = 'need-port'; return; }
    flashError.value = e instanceof BootloaderError ? msg : `Serial error: ${msg}`;
    addLog(`Failed: ${flashError.value}`);
    phase.value = 'error';
  } finally {
    try { await link?.close(); } catch { /* port gone after reboot */ }
  }
}

function pickPort(): Promise<Transport> {
  return navigator.serial.requestPort().then(port => new WebSerialTransport(port, 115200));
}

function demoPort(): Promise<Transport> {
  return Promise.resolve(new SimBootloader({ boardId: 1063 }));
}

// ---------------------------------------------------------------- UI

function Source() {
  const [vt, setVt] = useState<FwVehicle>(defaultVehicle());
  const [rel, setRel] = useState<FwRelease>('stable');
  const id = detectedBoardId();
  const names = id ? boardNames(id) : [];
  const [board, setBoard] = useState(names[0] ?? '');
  const [manual, setManual] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const target = (names.length ? board : manual).trim();
  const url = target ? firmwareUrl(vt, rel, target) : '';
  useEffect(() => { void loadMirror(); }, []);
  const entry = target ? mirrored(vt, rel, target) : undefined;
  const latest = latestStable(vt, id || undefined);
  const onFc = vehicle.version.value;
  const behind = !!(latest && onFc && compareVersions(onFc, latest.version) < 0);

  return (
    <section class="panel" style={{ gap: '14px' }}>
      <div class="panel-head"><h2>Firmware</h2>{firmware.value && <span class="fix-pill rtk-fixed">Loaded</span>}</div>
      <div class="form-grid">
        <label class="field" for="fw-veh">
          <span>Vehicle</span>
          <select id="fw-veh" value={vt} onChange={e => setVt((e.target as HTMLSelectElement).value as FwVehicle)}>
            {(['Copter', 'Heli', 'Plane', 'Rover', 'Sub'] as FwVehicle[]).map(v => <option value={v}>{v === 'Plane' ? 'Plane (incl. QuadPlane)' : v}</option>)}
          </select>
        </label>
        <label class="field" for="fw-rel">
          <span>Release</span>
          <select id="fw-rel" value={rel} onChange={e => setRel((e.target as HTMLSelectElement).value as FwRelease)}>
            <option value="stable">Stable</option>
            <option value="beta">Beta</option>
            <option value="latest">Latest (dev)</option>
          </select>
        </label>
        {names.length ? (
          <label class="field" for="fw-board">
            <span>Board</span>
            <select id="fw-board" value={board} onChange={e => setBoard((e.target as HTMLSelectElement).value)}>
              {names.map(n => <option value={n}>{n}</option>)}
            </select>
            <span class="name">detected board id {id}</span>
          </label>
        ) : (
          <label class="field" for="fw-manual">
            <span>Board name</span>
            <input id="fw-manual" type="text" placeholder="e.g. CubeOrangePlus, MatekH743" value={manual} onInput={e => setManual((e.target as HTMLInputElement).value)} />
            <span class="name">as on firmware.ardupilot.org</span>
          </label>
        )}
      </div>
      {rel !== 'stable' && <div class="alert"><IconWarn /><span>{rel === 'beta' ? 'Beta builds are for testing. Fly them with care.' : 'Latest is the untested development build. Bench test only.'}</span></div>}
      <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
        <button class="btn primary" type="button" disabled={!url || loadingFw.value || phase.value === 'flashing'} onClick={() => void loadOnline(url, entry?.path)}>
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
      <p class="muted" style={{ fontSize: '12px', margin: 0 }}>Use the .apj file. The _with_bl.hex files are for DFU and are not needed when the board already has the ArduPilot bootloader.</p>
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

function Flash() {
  const apj = firmware.value;
  const ph = phase.value;
  const p = progress.value;
  const connected = vehicle.connected.value;
  const serial = webSerialSupported();
  const pct = p ? Math.round((p.done / Math.max(1, p.total)) * 100) : 0;
  const stepIndex = p ? STEPS.indexOf(p.step.replace('-extf', '')) : -1;

  return (
    <section class="panel" style={{ gap: '14px' }}>
      <div class="panel-head"><h2>Flash</h2>{ph === 'flashing' && <span class="mono muted">{p?.message}</span>}</div>

      {(ph === 'idle' || ph === 'error' || ph === 'done') && (
        <>
          <ol class="steps">
            <li>Props off. USB connected; a battery is not needed.</li>
            <li>{connected ? 'EFRX reboots the board into its bootloader and the link drops.' : 'Plug the board in. Its bootloader runs for a few seconds after power up (fast blinking LED).'}</li>
            <li>Pick the bootloader port in the browser's list (it often has "BL" in its name).</li>
            <li>Erase, write and CRC verify take about 30 s to 1 min. Do not unplug.</li>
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
              <ConfirmButton class="btn primary" label={<><IconChip />Reboot to bootloader and flash</>} ask="Reboot the FC into its bootloader?" yes="Reboot"
                disabled={!apj || vehicle.armed.value} onConfirm={() => void rebootToBootloader()} />
            ) : (
              <>
                {serial && <button class="btn primary" type="button" disabled={!apj} onClick={() => void connectAndFlash(pickPort)}><IconChip />Select bootloader port and flash</button>}
                <button class="btn outline" type="button" disabled={!apj} onClick={() => void connectAndFlash(demoPort)}>Flash the demo board</button>
              </>
            )}
          </div>
          {vehicle.armed.value && <div class="alert bad"><IconWarn /><span>Disarm before flashing.</span></div>}
          {!apj && <div class="muted" style={{ fontSize: '12px' }}>Download or open a firmware first.</div>}
        </>
      )}

      {ph === 'rebooting' && <div class="alert info"><IconInfo /><span>Rebooting into the bootloader.</span></div>}

      {ph === 'need-port' && (
        <>
          <div class="alert info"><IconInfo /><span>The board is in its bootloader. Pick its port to start flashing. If it is not listed, unplug and replug the USB, then press this within a few seconds.</span></div>
          <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
            {demoFlash
              ? <button class="btn primary" type="button" onClick={() => void connectAndFlash(demoPort)}><IconChip />Connect demo bootloader and flash</button>
              : <button class="btn primary" type="button" disabled={!serial} onClick={() => void connectAndFlash(pickPort)}><IconChip />Select bootloader port</button>}
            <button class="btn" type="button" onClick={() => { phase.value = 'idle'; }}>Cancel</button>
          </div>
        </>
      )}

      {(ph === 'flashing' || (ph === 'done' && p)) && (
        <>
          <div class="fw-steps">
            {STEPS.map((s, i) => <span class={i < stepIndex || ph === 'done' ? 'done' : i === stepIndex ? 'now' : ''}>{STEP_LABEL[s]}</span>)}
          </div>
          <div class="bar tall"><span style={{ width: `${ph === 'done' ? 100 : pct}%` }} /></div>
          {p?.step === 'program' && ph === 'flashing' && <div class="mono muted" style={{ fontSize: '12px' }}>{(p.done / 1024).toFixed(0)} / {(p.total / 1024).toFixed(0)} kB</div>}
        </>
      )}

      {ph === 'done' && (
        <div class="alert info"><IconInfo /><span>Flashed and CRC verified. The board is starting the new firmware. Reconnect to check the version and pre-arm messages.{lastInfo.value ? ` Board id ${lastInfo.value.boardId}.` : ''}</span></div>
      )}
      {ph === 'error' && flashError.value && (
        <div class="alert bad"><IconWarn /><span>{flashError.value} The bootloader is still there, so you can retry: unplug, replug and flash again.</span></div>
      )}
      {ph === 'error' && /board id/.test(flashError.value) && (
        <label class="row" style={{ gap: '8px', fontSize: '13px', color: 'var(--text-2)' }}>
          <input type="checkbox" checked={force.value} onChange={e => { force.value = (e.target as HTMLInputElement).checked; }} />
          Flash anyway (only for boards you know are compatible)
        </label>
      )}
      {log.value.length > 0 && <pre class="fw-log" aria-label="Flash log">{log.value.join('\n')}</pre>}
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
  return phase.value === 'flashing' || phase.value === 'need-port' || phase.value === 'rebooting';
}
