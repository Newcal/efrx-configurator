import { useEffect, useMemo, useState } from 'preact/hooks';
import { formatParamValue, vehicle } from '../../vehicle/vehicle';
import type { Param } from '../../vehicle/vehicle';
import { loadParamMeta, metaSource, paramInfo, paramMeta } from '../../vehicle/paramMeta';
import type { ParamInfo } from '../../vehicle/paramMeta';
import { ConfirmButton, downloadText, edits, isChanged, saveVerb, stage, valueOf } from '../edits';
import { IconDownload, IconUpload } from '../icons';

const LIMIT = 250;

export function parseParamFile(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/[,\s\t]+/);
    // Mission Planner: NAME,VALUE   QGC: sysid compid NAME VALUE type
    const [name, value] = parts.length >= 4 && /^\d+$/.test(parts[0]) ? [parts[2], parts[3]] : [parts[0], parts[1]];
    const n = Number(value);
    if (name && /^[A-Z0-9_]+$/.test(name) && Number.isFinite(n)) out[name] = n;
  }
  return out;
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(+n.toPrecision(6));
}

function ValueCell({ p, info }: { p: Param; info: ParamInfo | null }) {
  const v = valueOf(p.name)!;
  const out = info?.range && (v < info.range[0] || v > info.range[1]);
  if (info?.values && !info.bitmask) {
    const known = info.values.some(([k]) => k === v);
    return (
      <select aria-label={p.name} value={String(v)} onChange={e => stage(p.name, Number((e.target as HTMLSelectElement).value))} style={{ height: '32px' }}>
        {!known && <option value={String(v)}>{formatParamValue(v, p.type)} (not listed)</option>}
        {info.values.map(([k, label]) => <option value={String(k)}>{k}: {label}</option>)}
      </select>
    );
  }
  return (
    <input type="number" aria-label={p.name} step={info?.increment ?? (p.type === 9 ? 'any' : 1)}
      class={out ? 'out-of-range' : ''} title={out ? `Outside the documented range ${info!.range![0]} to ${info!.range![1]}` : undefined}
      value={formatParamValue(v, p.type)}
      onChange={e => { const n = Number((e.target as HTMLInputElement).value); if (!Number.isNaN(n)) stage(p.name, n); }}
      style={{ height: '32px' }} />
  );
}

function Bits({ p, info }: { p: Param; info: ParamInfo }) {
  const v = Math.round(valueOf(p.name) ?? 0);
  const set = info.bitmask!.filter(([b]) => v & (2 ** b));
  return (
    <details class="bits">
      <summary>{set.length ? set.map(([, l]) => l).join(', ') : 'None set'}</summary>
      <div class="bits-grid">
        {info.bitmask!.map(([bit, label]) => {
          const mask = 2 ** bit;
          return (
            <label>
              <input type="checkbox" checked={(v & mask) !== 0} onChange={e => stage(p.name, (e.target as HTMLInputElement).checked ? v | mask : v & ~mask)} />
              <span class="mono muted">{bit}</span> {label}
            </label>
          );
        })}
      </div>
    </details>
  );
}

function Description({ p, info }: { p: Param; info: ParamInfo | null }) {
  if (!info) return <span class="muted">{paramMeta.value ? 'No description in ArduPilot for this parameter.' : ''}</span>;
  return (
    <div class="pdesc">
      <div class="pdesc-title">
        {info.display}
        {info.reboot && <span class="ptag">reboot</span>}
        {info.readOnly && <span class="ptag">read only</span>}
      </div>
      <div>{info.description}</div>
      {info.bitmask && <Bits p={p} info={info} />}
    </div>
  );
}

export function Parameters() {
  const [query, setQuery] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [inText, setInText] = useState(true);
  const [note, setNote] = useState('');
  const params = vehicle.params.value;
  const pending = edits.value;
  const family = vehicle.family.value;
  const meta = paramMeta.value;

  useEffect(() => { void loadParamMeta(); }, []);

  const all = useMemo(() => [...params.values()].sort((a, b) => a.name.localeCompare(b.name)), [params]);
  const q = query.trim().toUpperCase();
  const filtered = useMemo(() => {
    const list = all.filter(p => !onlyChanged || p.name in pending);
    if (!q) return list;
    const byName = list.filter(p => p.name.includes(q));
    if (!inText || !meta) return byName;
    // Then matches in the display name or description, as Mission Planner's search does
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const named = new Set(byName.map(p => p.name));
    const byText = list.filter(p => {
      if (named.has(p.name)) return false;
      const i = paramInfo(p.name, family);
      if (!i) return false;
      const hay = `${i.display} ${i.description}`.toLowerCase();
      return words.every(w => hay.includes(w));
    });
    return [...byName, ...byText];
  }, [all, q, onlyChanged, pending, inText, meta, family]);
  const shown = filtered.slice(0, LIMIT);

  const loadFile = async (f: File) => {
    const values = parseParamFile(await f.text());
    let staged = 0;
    let unknown = 0;
    for (const [name, v] of Object.entries(values)) {
      const cur = vehicle.param(name);
      if (cur === undefined) { unknown++; continue; }
      if (Math.abs(cur - v) > Math.max(1e-6, Math.abs(v) * 1e-6)) { stage(name, v); staged++; }
    }
    setNote(`${f.name}: ${staged} differences staged${unknown ? `, ${unknown} not on this vehicle` : ''}. Review, then Save to FC.`);
    if (staged) setOnlyChanged(true);
  };

  // ArduPilot wipes every parameter to its firmware default at boot when FORMAT_VERSION does not match
  const resetDefaults = async () => {
    downloadText(`efrx-params-sysid${vehicle.sysid.value}-before-reset-${new Date().toISOString().slice(0, 10)}.param`, vehicle.paramFileText());
    edits.value = {};
    setNote('Backup saved. Resetting parameters');
    if (!(await vehicle.setParam('FORMAT_VERSION', 0))) {
      setNote('The flight controller did not accept the reset. Nothing was changed.');
      return;
    }
    const r = await vehicle.reboot();
    setNote(r === 0
      ? 'Parameters reset to firmware defaults; the flight controller is rebooting. Reconnect, then redo frame, accelerometer, compass and radio calibration, ESC and ports. Load the backup file to restore anything you need.'
      : 'FORMAT_VERSION set to 0, but the reboot was refused. Reboot the flight controller (power cycle) to finish the reset.');
  };

  return (
    <>
      <div class="page-head">
        <div><h1>PARAMETERS</h1><div class="meta mono">{params.size} parameters{vehicle.paramCount.value && params.size < vehicle.paramCount.value ? ` of ${vehicle.paramCount.value}` : ''}</div></div>
        <div class="row">
          <label class="btn">
            <IconUpload />Load file
            <input type="file" accept=".param,.parm,.txt,.params" class="hidden" onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void loadFile(f); (e.target as HTMLInputElement).value = ''; }} />
          </label>
          <button class="btn" type="button" disabled={!params.size}
            onClick={() => downloadText(`efrx-params-sysid${vehicle.sysid.value}-${new Date().toISOString().slice(0, 10)}.param`, vehicle.paramFileText())}>
            <IconDownload />{saveVerb('Save file')}
          </button>
          <button class="btn" type="button" onClick={() => vehicle.requestParams()}>Refresh</button>
          <ConfirmButton
            label="Reset to defaults"
            ask={__SINGLE__ ? 'Copies a backup, wipes every parameter and reboots. Sure?' : 'Saves a backup file, wipes every parameter and reboots. Sure?'}
            yes="Reset"
            disabled={!params.has('FORMAT_VERSION') || vehicle.armed.value || !vehicle.linkOk.value}
            onConfirm={() => void resetDefaults()}
          />
        </div>
      </div>
      {note && <div class="alert info"><span>{note}</span></div>}
      <section class="panel">
        <div class="row" style={{ gap: '14px', flexWrap: 'wrap' }}>
          <input type="search" placeholder="Search name or description, e.g. BATT_ or failsafe" aria-label="Search parameters" value={query}
            onInput={e => setQuery((e.target as HTMLInputElement).value)} style={{ flex: '1 1 260px', maxWidth: '480px' }} />
          <label class="row" style={{ gap: '8px', fontSize: '13px', color: 'var(--text-2)' }}>
            <input type="checkbox" checked={inText} onChange={e => setInText((e.target as HTMLInputElement).checked)} />Search descriptions
          </label>
          <label class="row" style={{ gap: '8px', fontSize: '13px', color: 'var(--text-2)' }}>
            <input type="checkbox" checked={onlyChanged} onChange={e => setOnlyChanged((e.target as HTMLInputElement).checked)} />Only unsaved changes
          </label>
          <span class="muted mono" style={{ fontSize: '12px' }}>{filtered.length} match{filtered.length === 1 ? '' : 'es'}</span>
        </div>
        <div class="table-wrap">
          <table class="ptable">
            <thead><tr><th>Name</th><th style={{ width: '220px' }}>Value</th><th>Units</th><th>Range</th><th>Description</th></tr></thead>
            <tbody>
              {shown.map(p => {
                const info = paramInfo(p.name, family);
                return (
                  <tr class={isChanged(p.name) ? 'changed' : ''}>
                    <td class="mono pname">{p.name}</td>
                    <td>
                      <ValueCell p={p} info={info} />
                      {isChanged(p.name) && <div class="mono muted" style={{ fontSize: '11px', marginTop: '4px' }}>on FC: {formatParamValue(p.value, p.type)}</div>}
                    </td>
                    <td class="mono muted">{info?.units ?? ''}</td>
                    <td class="mono muted">{info?.range ? `${fmtNum(info.range[0])} to ${fmtNum(info.range[1])}` : ''}</td>
                    <td><Description p={p} info={info} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {filtered.length > LIMIT && <p>Showing the first {LIMIT}. Refine the search to see the rest.</p>}
        {!params.size && <div class="empty">Waiting for parameters</div>}
        {meta && <p class="muted" style={{ fontSize: '12px' }}>Descriptions from {metaSource()}. A few may differ on older firmware.</p>}
      </section>
    </>
  );
}
