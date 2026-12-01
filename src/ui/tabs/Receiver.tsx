import { vehicle } from '../../vehicle/vehicle';
import { modeTable } from '../../mavlink/enums';
import { ParamField, isChanged, stage, valueOf } from '../edits';
import { RcCalibration } from '../RcCalibration';
import { paramInfo } from '../../vehicle/paramMeta';

const SLOT_EDGES = [1230, 1360, 1490, 1620, 1749];
const SLOT_RANGE = ['0 to 1230', '1231 to 1360', '1361 to 1490', '1491 to 1620', '1621 to 1749', '1750 +'];

function modeSlot(pwm: number): number {
  if (!pwm) return -1;
  const i = SLOT_EDGES.findIndex(edge => pwm <= edge);
  return i === -1 ? 5 : i;
}

export function Receiver() {
  const rc = vehicle.rc.value;
  const p = (n: string) => vehicle.param(n);
  const names: Record<number, string> = {};
  [['RCMAP_ROLL', 'Roll'], ['RCMAP_PITCH', 'Pitch'], ['RCMAP_THROTTLE', 'Throttle'], ['RCMAP_YAW', 'Yaw']].forEach(([k, label]) => {
    const ch = p(k);
    if (ch) names[ch] = label;
  });
  const modeCh = p('FLTMODE_CH') ?? (vehicle.family.value === 'plane' ? p('FLTMODE_CH') : undefined);
  if (modeCh) names[modeCh] = 'Mode';
  const count = Math.max(8, Math.min(16, rc.count || 16));
  const modes = modeTable(vehicle.family.value);
  const slot = modeCh ? modeSlot(rc.channels[modeCh - 1] ?? 0) : -1;
  const rssiPct = rc.rssi === 255 ? null : Math.round((rc.rssi / 254) * 100);

  return (
    <>
      <div class="page-head">
        <div><h1>RADIO</h1><div class="meta">Live RC input, radio calibration, channel settings, flight mode switch.</div></div>
        <div class="row">
          <div class="chip"><span class={`dot ${rssiPct === null ? '' : rssiPct > 60 ? 'ok' : rssiPct > 30 ? 'warn' : 'bad'}`} />RSSI <span class="mono">{rssiPct === null ? 'n/a' : `${rssiPct}%`}</span></div>
          <div class="chip">Mode <span class="mono" style={{ color: 'var(--accent)' }}>{modes[vehicle.customMode.value] ?? vehicle.customMode.value}</span></div>
        </div>
      </div>
      <div class="grid">
        <section class="panel">
          <div class="panel-head"><h2>Channels</h2><span class="mono muted" style={{ fontSize: '12px' }}>{rc.count || 0} ch</span></div>
          {Array.from({ length: count }, (_, i) => {
            const v = rc.channels[i] ?? 0;
            const pct = v ? Math.max(0, Math.min(100, ((v - 800) / 1400) * 100)) : 0;
            return (
              <div class="barrow" style={{ gridTemplateColumns: '96px 1fr 52px' }}>
                <span class="lbl">CH{i + 1} {names[i + 1] ? <span style={{ color: 'var(--text-2)' }}>{names[i + 1]}</span> : ''}</span>
                <span class="bar tall"><span style={{ width: `${pct}%`, background: names[i + 1] ? 'var(--accent)' : '#4a5263' }} /></span>
                <span class="val">{v || '-'}</span>
              </div>
            );
          })}
        </section>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}>
          <RcCalibration />
          <section class="panel">
            <h2>Flight modes{modeCh ? ` · CH${modeCh}` : ''}</h2>
            {[1, 2, 3, 4, 5, 6].map(i => (
              <div style={{ display: 'grid', gridTemplateColumns: '24px 1fr 110px', gap: '10px', alignItems: 'end', padding: '4px 6px', borderRadius: '8px', background: slot === i - 1 ? 'var(--accent-soft)' : 'transparent', outline: slot === i - 1 ? '1px solid var(--accent-line)' : 'none' }}>
                <span class="mono" style={{ paddingBottom: '12px', color: slot === i - 1 ? 'var(--accent)' : 'var(--muted)' }}>{i}</span>
                <ParamField name={`FLTMODE${i}`} label={`Mode ${i}`} options={modes} />
                <span class="mono muted" style={{ fontSize: '11px', paddingBottom: '13px' }}>{SLOT_RANGE[i - 1]}</span>
              </div>
            ))}
          </section>
          <section class="panel">
            <h2>Channel map</h2>
            <div class="form-grid">
              <ParamField name="RCMAP_ROLL" label="Roll" />
              <ParamField name="RCMAP_PITCH" label="Pitch" />
              <ParamField name="RCMAP_THROTTLE" label="Throttle" />
              <ParamField name="RCMAP_YAW" label="Yaw" />
              <ParamField name="FLTMODE_CH" label="Mode channel" />
            </div>
          </section>
        </div>
      </div>
      <ChannelSettings count={count} names={names} />
    </>
  );
}

function ChannelSettings({ count, names }: { count: number; names: Record<number, string> }) {
  const fam = vehicle.family.value;
  const optInfo = paramInfo('RC5_OPTION', fam);
  const options: Record<number, string> = Object.fromEntries((optInfo?.values ?? []).map(([k, v]) => [k, v]));
  const rows = Array.from({ length: count }, (_, i) => i + 1).filter(n => vehicle.params.value.has(`RC${n}_MIN`));
  return (
    <section class="panel">
      <div class="panel-head"><h2>Channel settings</h2><span class="muted" style={{ fontSize: '12px' }}>Saved with Save to FC</span></div>
      <div class="table-wrap">
        <table class="chtable">
          <thead><tr><th>Ch</th><th>Min</th><th>Trim</th><th>Max</th><th>Reversed</th><th>Deadzone</th><th>Switch function (RCn_OPTION)</th></tr></thead>
          <tbody>
            {rows.map(n => {
              const rev = `RC${n}_REVERSED`;
              const opt = `RC${n}_OPTION`;
              const ov = valueOf(opt);
              return (
                <tr>
                  <td class="mono">{n}{names[n] ? <span class="muted"> {names[n]}</span> : ''}</td>
                  {(['MIN', 'TRIM', 'MAX'] as const).map(k => {
                    const name = `RC${n}_${k}`;
                    return <td><input class={`mono${isChanged(name) ? ' changed' : ''}`} type="number" aria-label={name} value={valueOf(name) ?? ''} style={{ width: '82px', height: '30px' }}
                      onChange={e => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) stage(name, v); }} /></td>;
                  })}
                  <td>{vehicle.params.value.has(rev) && <input type="checkbox" aria-label={rev} checked={(valueOf(rev) ?? 0) > 0} onChange={e => stage(rev, (e.target as HTMLInputElement).checked ? 1 : 0)} />}</td>
                  <td>{vehicle.params.value.has(`RC${n}_DZ`) && <input class="mono" type="number" aria-label={`RC${n}_DZ`} value={valueOf(`RC${n}_DZ`) ?? 0} style={{ width: '64px', height: '30px' }}
                    onChange={e => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) stage(`RC${n}_DZ`, v); }} />}</td>
                  <td>{vehicle.params.value.has(opt) && !names[n] ? (
                    <select aria-label={opt} value={String(ov ?? 0)} style={{ height: '30px', maxWidth: '260px' }} onChange={e => stage(opt, Number((e.target as HTMLSelectElement).value))}>
                      {ov !== undefined && !(ov in options) && <option value={String(ov)}>{ov}</option>}
                      {Object.entries(options).map(([k, v]) => <option value={k}>{k}: {v}</option>)}
                    </select>
                  ) : <span class="muted" style={{ fontSize: '12px' }}>{names[n] ? 'stick / mode channel' : ''}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
