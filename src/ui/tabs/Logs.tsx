import { signal } from '@preact/signals';
import { useMemo, useState } from 'preact/hooks';
import { vehicle } from '../../vehicle/vehicle';
import { downloadLog, eraseAllLogs, listLogs, logFileName } from '../../vehicle/logs';
import type { LogEntry } from '../../vehicle/logs';
import { LOG_PRESETS, LogIndex, alignSeries } from '../../vehicle/logindex';
import { checkMagFitLog, parseDataFlash } from '../../vehicle/dataflash';
import type { MagFitCheck } from '../../vehicle/dataflash';
import { Chart, PALETTE } from '../Chart';
import { ConfirmButton, downloadBytes } from '../edits';
import { IconDownload, IconInfo, IconUpload, IconWarn } from '../icons';

interface Loaded { name: string; bytes: Uint8Array; index: LogIndex }

const onboard = signal<{ list: LogEntry[]; loading: boolean; error: string }>({ list: [], loading: false, error: '' });
const transfer = signal<{ id: number; received: number; size: number; rate: number; gaps: number; error: string } | null>(null);
const downloaded = signal<Record<number, { name: string; bytes: Uint8Array }>>({});
const notice = signal<{ kind: 'info' | 'bad'; text: string } | null>(null);
const current = signal<Loaded | null>(null);
const selection = signal<string[]>([]);
let abort: AbortController | null = null;

function fmtSize(n: number): string {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`;
}

function fmtDate(utc: number): string {
  if (!utc) return 'no GPS time';
  const d = new Date(utc * 1000);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function open(name: string, bytes: Uint8Array): void {
  try {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const index = new LogIndex(buf);
    current.value = { name, bytes, index };
    const names = new Set(index.messages().map(m => m.name));
    const preset = LOG_PRESETS.find(p => p.fields.every(f => names.has(f.split(/[.[]/)[0])));
    selection.value = preset ? preset.fields : [];
  } catch (err) {
    notice.value = { kind: 'bad', text: `Could not read ${name}: ${err instanceof Error ? err.message : String(err)}` };
    return;
  }
  // The viewer sits under the log list: bring it into view so View always shows something
  setTimeout(() => document.getElementById('log-viewer')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}

/** Saves to the browser's download folder (Downloads by default). False in the embedded preview. */
function save(name: string, bytes: Uint8Array): void {
  notice.value = downloadBytes(name, bytes)
    ? { kind: 'info', text: `Saved ${name} to your Downloads folder (Chrome's download location).` }
    : { kind: 'bad', text: 'Saving files is not available in this embedded preview. Use the installed app to save logs.' };
}

async function refresh(): Promise<void> {
  onboard.value = { ...onboard.value, loading: true, error: '' };
  try {
    onboard.value = { list: await listLogs(), loading: false, error: '' };
  } catch (err) {
    onboard.value = { list: [], loading: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchLog(e: LogEntry): Promise<void> {
  abort = new AbortController();
  notice.value = null;
  transfer.value = { id: e.id, received: 0, size: e.size, rate: 0, gaps: 0, error: '' };
  try {
    const bytes = await downloadLog(e, p => { transfer.value = { id: e.id, received: p.received, size: p.size, rate: p.rate, gaps: p.gapsFilled, error: '' }; }, abort.signal);
    const name = logFileName(e);
    downloaded.value = { ...downloaded.value, [e.id]: { name, bytes } };
    transfer.value = null;
    save(name, bytes);
    open(name, bytes);
  } catch (err) {
    transfer.value = { id: e.id, received: transfer.value?.received ?? 0, size: e.size, rate: 0, gaps: transfer.value?.gaps ?? 0, error: err instanceof Error ? err.message : String(err) };
  } finally {
    abort = null;
  }
}

function Onboard() {
  const o = onboard.value;
  const t = transfer.value;
  const busy = !!t && !t.error;
  if (!vehicle.connected.value) return null;
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Logs on the flight controller</h2>
        <div class="row">
          <button class="btn small" type="button" disabled={o.loading || busy || !vehicle.linkOk.value} onClick={() => void refresh()}>{o.loading ? 'Listing' : 'List logs'}</button>
          <ConfirmButton class="btn small danger" label="Erase all" ask="Erase every log on the FC?" yes="Erase"
            disabled={busy || vehicle.armed.value || !o.list.length}
            onConfirm={() => { eraseAllLogs(); onboard.value = { list: [], loading: false, error: '' }; setTimeout(() => void refresh(), 3000); }} />
        </div>
      </div>
      {o.error && <div class="alert bad"><IconWarn /><span>{o.error}</span></div>}
      {notice.value && <div class={`alert ${notice.value.kind}`}>{notice.value.kind === 'bad' ? <IconWarn /> : <IconInfo />}<span>{notice.value.text}</span></div>}
      {t && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div class="row" style={{ justifyContent: 'space-between', fontSize: '12px' }}>
            <span class="mono">Log {t.id} · {fmtSize(t.received)} of {fmtSize(t.size)} · {(t.rate / 1024).toFixed(0)} kB/s{t.gaps ? ` · ${t.gaps} gaps refilled` : ''}</span>
            {busy ? <button class="btn small" type="button" onClick={() => abort?.abort()}>Cancel</button> : <button class="btn small" type="button" onClick={() => { transfer.value = null; }}>Dismiss</button>}
          </div>
          <div class="bar tall"><span style={{ width: `${t.size ? (t.received / t.size) * 100 : 0}%` }} /></div>
          {t.error && <div class="alert bad"><IconWarn /><span>{t.error}</span></div>}
        </div>
      )}
      {o.list.length ? (
        <div class="table-wrap list-scroll">
          <table style={{ minWidth: '460px' }}>
            <thead><tr><th>#</th><th>Date</th><th style={{ textAlign: 'right' }}>Size</th><th /></tr></thead>
            <tbody>
              {o.list.slice().reverse().map(e => {
                const have = downloaded.value[e.id];
                return (
                  <tr>
                    <td class="mono">{e.id}</td>
                    <td>{fmtDate(e.timeUtc)}</td>
                    <td class="mono" style={{ textAlign: 'right' }}>{fmtSize(e.size)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {have
                        ? <div class="row" style={{ justifyContent: 'flex-end', gap: '6px' }}>
                            <button class="btn small outline" type="button" onClick={() => open(have.name, have.bytes)}>View</button>
                            {!__SINGLE__ && <button class="btn small" type="button" onClick={() => save(have.name, have.bytes)}><IconDownload />Save .BIN</button>}
                          </div>
                        : <button class="btn small" type="button" disabled={busy || !e.size} onClick={() => void fetchLog(e)}><IconDownload />Download</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : !o.loading && !o.error ? <p>Press List logs to see what is stored. Download over USB; a telemetry radio takes minutes per megabyte. Each download is saved to your Downloads folder and opened below.</p> : null}
    </section>
  );
}

function OpenFile() {
  const [busy, setBusy] = useState(false);
  return (
    <section class="panel">
      <h2>Open a log file</h2>
      <p>DataFlash .BIN logs from the SD card, Mission Planner or this app. Nothing leaves this computer.</p>
      <label class="btn" style={{ alignSelf: 'flex-start' }}>
        <IconUpload />{busy ? 'Reading' : 'Open .BIN'}
        <input type="file" accept=".bin,.BIN" class="hidden" onChange={async e => {
          const f = (e.target as HTMLInputElement).files?.[0];
          (e.target as HTMLInputElement).value = '';
          if (!f) return;
          setBusy(true);
          open(f.name, new Uint8Array(await f.arrayBuffer()));
          setBusy(false);
        }} />
      </label>
    </section>
  );
}

function parseKey(key: string): { msg: string; inst?: number; col: string } {
  const m = /^([A-Z0-9_]+)(?:\[(\d+)\])?\.(.+)$/.exec(key);
  return m ? { msg: m[1], inst: m[2] !== undefined ? Number(m[2]) : undefined, col: m[3] } : { msg: key, col: '' };
}

function Viewer({ log }: { log: Loaded }) {
  const idx = log.index;
  const msgs = useMemo(() => idx.messages(), [idx]);
  const [query, setQuery] = useState('');
  const [type, setType] = useState<string>(() => parseKey(selection.value[0] ?? '').msg || msgs[0]?.name || '');
  const [magfit, setMagfit] = useState<MagFitCheck | null>(null);
  const sel = selection.value;
  const fmt = idx.format(type);
  const instances = useMemo(() => idx.instances(type), [idx, type]);
  const [inst, setInst] = useState<number | undefined>(undefined);
  const curInst = instances.length > 1 ? inst ?? instances[0] : undefined;
  const available = new Set(msgs.map(m => m.name));

  const plotted = useMemo(() => {
    const list = sel.map(k => { const p = parseKey(k); return idx.series(p.msg, p.col, p.inst); });
    return alignSeries(list);
  }, [idx, sel.join('|')]);

  const toggle = (key: string) => {
    selection.value = sel.includes(key) ? sel.filter(k => k !== key) : sel.length >= 8 ? sel : [...sel, key];
  };
  const keyFor = (col: string) => `${type}${curInst !== undefined ? `[${curInst}]` : ''}.${col}`;
  const texts = useMemo(() => [...idx.rows('MSG', 400), ...idx.rows('ERR', 200).map((r): Record<string, string | number> => ({ ...r, Message: `ERR subsystem ${r.Subsys} code ${r.ECode}` }))]
    .sort((a, b) => (a.t as number) - (b.t as number)), [idx]);
  const fw = texts.find(r => typeof r.Message === 'string' && /^Ardu|^APM/.test(r.Message as string))?.Message as string | undefined;

  return (
    <>
      <section class="panel" id="log-viewer">
        <div class="panel-head">
          <h2>{log.name}</h2>
          <div class="row">
            <button class="btn small" type="button" onClick={() => setMagfit(checkMagFitLog(parseDataFlash(idx.buf, ['ATT', 'CTUN', 'MAG', 'BAT'])))}>MagFit check</button>
            {!__SINGLE__ && <button class="btn small" type="button" onClick={() => save(log.name, log.bytes)}><IconDownload />Save .BIN</button>}
            <button class="btn small" type="button" onClick={() => { current.value = null; }}>Close</button>
          </div>
        </div>
        <div class="mono muted" style={{ fontSize: '12px' }}>{fmtSize(idx.size)} · {Math.floor(idx.duration / 60)} min {Math.round(idx.duration % 60)} s · {msgs.length} message types{fw ? ` · ${fw}` : ''}</div>
        {magfit && (
          magfit.issues.length
            ? <div class="alert"><IconWarn /><span>MagFit check: {magfit.issues.join(' ')}</span></div>
            : <div class="alert info"><IconInfo /><span>MagFit check: {(magfit.airborneS / 60).toFixed(1)} min airborne, {magfit.yawSectors}/12 yaw sectors, {magfit.compasses.length} compasses. Good for a fit.</span></div>
        )}
        <div class="row">
          {LOG_PRESETS.filter(p => p.fields.some(f => available.has(f.split(/[.[]/)[0]))).map(p => (
            <button class="btn small" type="button" onClick={() => { selection.value = p.fields.filter(f => available.has(f.split(/[.[]/)[0])); setType(p.fields[0].split('.')[0]); }}>{p.label}</button>
          ))}
        </div>
        {sel.length ? (
          <Chart ariaLabel={`Log plot of ${sel.join(', ')}`} height={320} keepZoom
            data={plotted} series={sel.map((k, i) => ({ label: k, color: PALETTE[i % PALETTE.length] }))} />
        ) : <div class="empty">Pick fields below or a preset above to plot them. Drag on the chart to zoom, double click to reset.</div>}
      </section>

      <div class="grid" style={{ gridTemplateColumns: 'minmax(220px, 300px) minmax(0, 1fr)' }}>
        <section class="panel">
          <h2>Messages</h2>
          <input type="search" placeholder="Filter, e.g. RATE" aria-label="Filter message types" value={query} onInput={e => setQuery((e.target as HTMLInputElement).value.toUpperCase())} />
          <div class="typelist">
            {msgs.filter(m => !query || m.name.includes(query)).map(m => (
              <button type="button" aria-pressed={m.name === type} onClick={() => { setType(m.name); setInst(undefined); }}>
                <span>{m.name}</span><span class="muted">{m.count}</span>
              </button>
            ))}
          </div>
        </section>
        <section class="panel">
          <div class="panel-head">
            <h2>{type} fields</h2>
            {instances.length > 1 && (
              <div class="seg" role="group" aria-label="Instance">
                {instances.map(i => <button type="button" aria-pressed={curInst === i} onClick={() => setInst(i)}>{fmt?.instanceCol} {i}</button>)}
              </div>
            )}
          </div>
          <div class="fieldchips">
            {fmt?.cols.filter(c => c.kind === 'num' && c.name !== 'TimeUS' && c.name !== fmt.instanceCol).map(c => {
              const key = keyFor(c.name);
              return (
                <label for={`fc-${key}`}>
                  <input id={`fc-${key}`} type="checkbox" checked={sel.includes(key)} onChange={() => toggle(key)} />{c.name}
                </label>
              );
            })}
          </div>
          {sel.length > 0 && (
            <div class="row" style={{ justifyContent: 'space-between' }}>
              <span class="mono muted" style={{ fontSize: '12px' }}>{sel.length}/8 plotted</span>
              <button class="btn small" type="button" onClick={() => { selection.value = []; }}>Clear plot</button>
            </div>
          )}
          <h3 style={{ marginTop: '8px' }}>Messages and errors</h3>
          <div class="log" style={{ flexDirection: 'column', maxHeight: '220px' }}>
            {texts.length ? texts.map(r => <div class={String(r.Message).startsWith('ERR') ? 'sev-3' : /PreArm|fail|error/i.test(String(r.Message)) ? 'sev-4' : 'sev-6'}>{(r.t as number).toFixed(1).padStart(7)} s  {r.Message}</div>) : <div class="muted">No MSG or ERR entries</div>}
          </div>
        </section>
      </div>
    </>
  );
}

export function Logs() {
  const log = current.value;
  return (
    <>
      <div class="page-head">
        <div><h1>LOGS</h1><div class="meta">Download DataFlash logs from the flight controller, or open a .BIN, and plot any field.</div></div>
      </div>
      <div class="grid">
        <Onboard />
        <OpenFile />
      </div>
      {log && <Viewer key={`${log.name}-${log.index.size}`} log={log} />}
      {__SINGLE__ && log && <div class="alert info"><IconInfo /><span>Saving files is not available in this embedded preview. Use the installed app to save logs.</span></div>}
    </>
  );
}

export { open as openLogBytes };
