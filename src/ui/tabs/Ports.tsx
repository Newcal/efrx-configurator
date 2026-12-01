import { vehicle } from '../../vehicle/vehicle';
import { SERIAL_BAUDS, SERIAL_PROTOCOLS } from '../../mavlink/enums';
import { isChanged, stage, valueOf } from '../edits';

const HINT: Record<number, string> = { 0: 'USB', 1: 'TELEM1', 2: 'TELEM2', 3: 'GPS1', 4: 'GPS2' };

function Select({ name, options }: { name: string; options: Record<number, string> }) {
  const v = valueOf(name);
  if (v === undefined) return <span class="muted">n/a</span>;
  return (
    <span class={isChanged(name) ? 'changed' : ''}>
      <select aria-label={name} value={String(v)} onChange={e => stage(name, Number((e.target as HTMLSelectElement).value))}>
        {!(v in options) && <option value={String(v)}>{v} (unknown)</option>}
        {Object.entries(options).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, t]) => <option value={k}>{t}</option>)}
      </select>
    </span>
  );
}

export function Ports() {
  const ports: number[] = [];
  for (let i = 0; i <= 9; i++) if (vehicle.params.value.has(`SERIAL${i}_PROTOCOL`)) ports.push(i);

  return (
    <>
      <div class="page-head">
        <div><h1>PORTS</h1><div class="meta">Serial protocol and baud rate per UART. Changes apply after a reboot.</div></div>
      </div>
      <section class="panel">
        {ports.length ? (
          <div class="table-wrap">
            <table style={{ minWidth: '640px' }}>
              <thead><tr><th>Port</th><th>Protocol</th><th>Baud</th><th>Options (bitmask)</th></tr></thead>
              <tbody>
                {ports.map(i => {
                  const changed = ['PROTOCOL', 'BAUD', 'OPTIONS'].some(k => isChanged(`SERIAL${i}_${k}`));
                  const opt = valueOf(`SERIAL${i}_OPTIONS`);
                  return (
                    <tr class={changed ? 'changed' : ''}>
                      <td class="mono">SERIAL{i} <span class="muted">{HINT[i] ?? ''}</span></td>
                      <td style={{ minWidth: '200px' }}><Select name={`SERIAL${i}_PROTOCOL`} options={SERIAL_PROTOCOLS} /></td>
                      <td style={{ minWidth: '140px' }}><Select name={`SERIAL${i}_BAUD`} options={SERIAL_BAUDS} /></td>
                      <td style={{ width: '160px' }}>
                        {opt === undefined ? <span class="muted">n/a</span> : (
                          <span class={isChanged(`SERIAL${i}_OPTIONS`) ? 'changed' : ''}>
                            <input type="number" aria-label={`SERIAL${i}_OPTIONS`} value={String(opt)} step={1} min={0}
                              onChange={e => stage(`SERIAL${i}_OPTIONS`, Number((e.target as HTMLInputElement).value))} />
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div class="empty">{vehicle.paramsLoaded.value ? 'No SERIALn parameters on this vehicle.' : 'Waiting for parameters'}</div>}
        <p>Port names (USB, TELEM, GPS) are the usual mapping and vary by board. Check the board's hardware page if a port is not where you expect.</p>
      </section>
    </>
  );
}
