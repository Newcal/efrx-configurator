import { useMemo, useState } from 'preact/hooks';
import { formatParamValue, vehicle } from '../../vehicle/vehicle';
import { downloadText, edits, isChanged, saveVerb, stage, valueOf } from '../edits';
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

export function Parameters() {
  const [query, setQuery] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [note, setNote] = useState('');
  const params = vehicle.params.value;
  const pending = edits.value;

  const all = useMemo(() => [...params.values()].sort((a, b) => a.name.localeCompare(b.name)), [params]);
  const q = query.trim().toUpperCase();
  const filtered = all.filter(p => (!q || p.name.includes(q)) && (!onlyChanged || p.name in pending));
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
        </div>
      </div>
      {note && <div class="alert info"><span>{note}</span></div>}
      <section class="panel">
        <div class="row" style={{ gap: '14px' }}>
          <input type="search" placeholder="Search, e.g. BATT_ or COMPASS_OFS" aria-label="Search parameters" value={query}
            onInput={e => setQuery((e.target as HTMLInputElement).value)} style={{ flex: '1 1 260px', maxWidth: '480px' }} />
          <label class="row" style={{ gap: '8px', fontSize: '13px', color: 'var(--text-2)' }}>
            <input type="checkbox" checked={onlyChanged} onChange={e => setOnlyChanged((e.target as HTMLInputElement).checked)} />Only unsaved changes
          </label>
          <span class="muted mono" style={{ fontSize: '12px' }}>{filtered.length} match{filtered.length === 1 ? '' : 'es'}</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Name</th><th style={{ width: '200px' }}>Value</th><th>On FC</th></tr></thead>
            <tbody>
              {shown.map(p => (
                <tr class={isChanged(p.name) ? 'changed' : ''}>
                  <td class="mono">{p.name}</td>
                  <td>
                    <input type="number" aria-label={p.name} step={p.type === 9 ? 'any' : 1}
                      value={formatParamValue(valueOf(p.name)!, p.type)}
                      onChange={e => { const n = Number((e.target as HTMLInputElement).value); if (!Number.isNaN(n)) stage(p.name, n); }}
                      style={{ height: '32px' }} />
                  </td>
                  <td class="mono muted">{isChanged(p.name) ? formatParamValue(p.value, p.type) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtered.length > LIMIT && <p>Showing the first {LIMIT}. Refine the search to see the rest.</p>}
        {!params.size && <div class="empty">Waiting for parameters</div>}
      </section>
    </>
  );
}
