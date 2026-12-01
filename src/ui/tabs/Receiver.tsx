import { vehicle } from '../../vehicle/vehicle';
import { modeTable } from '../../mavlink/enums';
import { ParamField } from '../edits';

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
        <div><h1>RECEIVER</h1><div class="meta">Live RC input, channel map and flight mode switch.</div></div>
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

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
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
    </>
  );
}
