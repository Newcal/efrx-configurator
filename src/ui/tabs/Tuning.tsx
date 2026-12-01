import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { vehicle } from '../../vehicle/vehicle';
import { BitmaskField, ParamField, isChanged, pickParam, stage, valueOf } from '../edits';
import { Chart } from '../Chart';
import { IconInfo, IconWarn } from '../icons';

interface Axis { key: string; label: string; rate: string; angle?: string; bit: number }

const COPTER: Axis[] = [
  { key: 'roll', label: 'Roll', rate: 'ATC_RAT_RLL_', angle: 'ATC_ANG_RLL_P', bit: 0 },
  { key: 'pitch', label: 'Pitch', rate: 'ATC_RAT_PIT_', angle: 'ATC_ANG_PIT_P', bit: 1 },
  { key: 'yaw', label: 'Yaw', rate: 'ATC_RAT_YAW_', angle: 'ATC_ANG_YAW_P', bit: 2 },
];
const PLANE: Axis[] = [
  { key: 'roll', label: 'Roll', rate: 'RLL_RATE_', bit: 0 },
  { key: 'pitch', label: 'Pitch', rate: 'PTCH_RATE_', bit: 1 },
  { key: 'yaw', label: 'Yaw', rate: 'YAW_RATE_', bit: 2 },
];
const QUADPLANE: Axis[] = [
  { key: 'roll', label: 'Roll', rate: 'Q_A_RAT_RLL_', angle: 'Q_A_ANG_RLL_P', bit: 0 },
  { key: 'pitch', label: 'Pitch', rate: 'Q_A_RAT_PIT_', angle: 'Q_A_ANG_PIT_P', bit: 1 },
  { key: 'yaw', label: 'Yaw', rate: 'Q_A_RAT_YAW_', angle: 'Q_A_ANG_YAW_P', bit: 2 },
];

const MAIN = ['P', 'I', 'D', 'FF'];
const FILTERS = ['IMAX', 'FLTT', 'FLTD', 'FLTE', 'SMAX'];
const DECIMALS: Record<string, number> = { P: 4, I: 4, D: 5, FF: 4, IMAX: 3, FLTT: 1, FLTD: 1, FLTE: 1, SMAX: 1 };
const HINT: Record<string, string> = {
  FLTT: 'Target filter (Hz)', FLTD: 'D term filter (Hz)', FLTE: 'Error filter (Hz)', SMAX: 'Slew rate limit', IMAX: 'I term limit',
};

function PidTable({ axes, title }: { axes: Axis[]; title: string }) {
  const present = axes.filter(a => vehicle.params.value.has(`${a.rate}P`));
  if (!present.length) return null;
  const cols = [...MAIN, ...FILTERS].filter(c => present.some(a => vehicle.params.value.has(`${a.rate}${c}`)));
  return (
    <section class="panel">
      <h2>{title}</h2>
      <div class="table-wrap">
        <table class="pid-table" style={{ minWidth: `${140 + cols.length * 96}px` }}>
          <thead>
            <tr><th>Axis</th>{cols.map(c => <th title={HINT[c]}>{c}</th>)}{present.some(a => a.angle && vehicle.params.value.has(a.angle)) && <th title="Angle (stabilize) P">ANGLE P</th>}</tr>
          </thead>
          <tbody>
            {present.map(a => (
              <tr>
                <td style={{ fontWeight: 600 }}>{a.label}</td>
                {cols.map(c => <td><PidInput name={`${a.rate}${c}`} decimals={DECIMALS[c]} /></td>)}
                {a.angle && vehicle.params.value.has(a.angle) && <td><PidInput name={a.angle} decimals={3} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>{HINT_LINE}</p>
    </section>
  );
}
const HINT_LINE = 'IMAX limits the I term. FLTT, FLTD and FLTE are the target, D term and error filters in Hz. SMAX limits how fast the output can change (0 = off).';

function PidInput({ name, decimals }: { name: string; decimals: number }) {
  const v = valueOf(name);
  if (v === undefined) return <span class="muted">-</span>;
  return (
    <span class={isChanged(name) ? 'changed' : ''}>
      <input type="number" aria-label={name} step="any" value={Number(v.toFixed(decimals)).toString()}
        onChange={e => { const n = Number((e.target as HTMLInputElement).value); if (Number.isFinite(n)) stage(name, n); }} />
    </span>
  );
}

/** Betaflight style sliders: scale gains from the values on the FC, staged until saved. */
function Sliders({ axes }: { axes: Axis[] }) {
  const [rp, setRp] = useState(1);
  const [d, setD] = useState(1);
  const [ff, setFf] = useState(1);
  const [yaw, setYaw] = useState(1);
  const rpAxes = axes.filter(a => a.key !== 'yaw' && vehicle.params.value.has(`${a.rate}P`));
  const yawAxis = axes.find(a => a.key === 'yaw' && vehicle.params.value.has(`${a.rate}P`));
  if (!rpAxes.length) return null;

  const apply = (nrp: number, nd: number, nff: number, nyaw: number) => {
    const set = (name: string, scale: number, dec: number) => {
      const fc = vehicle.param(name);
      if (fc !== undefined) stage(name, Number((fc * scale).toFixed(dec)));
    };
    for (const a of rpAxes) {
      set(`${a.rate}P`, nrp, 4);
      set(`${a.rate}I`, nrp, 4);
      set(`${a.rate}D`, nrp * nd, 5);
      set(`${a.rate}FF`, nff, 4);
    }
    if (yawAxis) { set(`${yawAxis.rate}P`, nyaw, 4); set(`${yawAxis.rate}I`, nyaw, 4); }
  };
  const row = (label: string, v: number, setter: (n: number) => void, id: string, which: 'rp' | 'd' | 'ff' | 'yaw') => (
    <div class="slider-row">
      <label for={id}>{label}</label>
      <input id={id} type="range" min={0.5} max={1.5} step={0.05} value={v} onInput={e => {
        const n = Number((e.target as HTMLInputElement).value);
        setter(n);
        apply(which === 'rp' ? n : rp, which === 'd' ? n : d, which === 'ff' ? n : ff, which === 'yaw' ? n : yaw);
      }} />
      <span class="val">{v.toFixed(2)}×</span>
    </div>
  );
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Gain sliders</h2>
        <button class="btn small" type="button" onClick={() => { setRp(1); setD(1); setFf(1); setYaw(1); apply(1, 1, 1, 1); }}>Reset to FC values</button>
      </div>
      {row('Roll and pitch P, I, D', rp, setRp, 'sl-rp', 'rp')}
      {row('Roll and pitch D only', d, setD, 'sl-d', 'd')}
      {rpAxes.some(a => vehicle.params.value.has(`${a.rate}FF`)) && row('Roll and pitch FF', ff, setFf, 'sl-ff', 'ff')}
      {yawAxis && row('Yaw P and I', yaw, setYaw, 'sl-yaw', 'yaw')}
      <p>Sliders scale the values currently on the flight controller and stage the result. Change in small steps and test fly between changes.</p>
    </section>
  );
}

const NOTCH_MODE: Record<number, string> = { 0: 'Fixed', 1: 'Throttle', 2: 'RPM sensor', 3: 'ESC telemetry', 4: 'Dynamic FFT', 5: 'Second RPM sensor' };
const HARMONICS: Record<number, string> = { 0: '1st', 1: '2nd', 2: '3rd', 3: '4th', 4: '5th', 5: '6th', 6: '7th', 7: '8th' };
const NOTCH_OPTS: Record<number, string> = { 0: 'Double notch', 1: 'Multi-source', 2: 'Update at loop rate', 3: 'All IMUs', 4: 'Triple notch', 5: 'Min freq on RPM failure', 6: 'Quintuple notch' };
const ON_OFF: Record<number, string> = { 0: 'Disabled', 1: 'Enabled' };

function Notch({ prefix, label }: { prefix: string; label: string }) {
  const en = valueOf(`${prefix}ENABLE`);
  if (en === undefined) return null;
  const hasDetail = vehicle.params.value.has(`${prefix}FREQ`);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <h3>{label}</h3>
      <div class="form-grid">
        <ParamField name={`${prefix}ENABLE`} label="Enabled" options={ON_OFF} />
        {en !== 0 && <ParamField name={`${prefix}MODE`} label="Tracking" options={NOTCH_MODE} />}
        {en !== 0 && <ParamField name={`${prefix}FREQ`} label="Base frequency" unit="Hz" />}
        {en !== 0 && <ParamField name={`${prefix}BW`} label="Bandwidth" unit="Hz" />}
        {en !== 0 && <ParamField name={`${prefix}ATT`} label="Attenuation" unit="dB" />}
        {en !== 0 && <ParamField name={`${prefix}REF`} label="Reference" help="hover throttle for mode 1" />}
        {en !== 0 && <ParamField name={`${prefix}FM_RAT`} label="Min frequency ratio" />}
      </div>
      {en !== 0 && <BitmaskField name={pickParam(`${prefix}HMNCS`)} label="Harmonics" bits={HARMONICS} />}
      {en !== 0 && <BitmaskField name={pickParam(`${prefix}OPTS`)} label="Options" bits={NOTCH_OPTS} />}
      {en !== 0 && !hasDetail && (
        <div class="alert info"><IconInfo /><span>Save, reboot and refresh parameters to see the notch settings. ArduPilot only creates them once the notch is enabled.</span></div>
      )}
    </div>
  );
}

function Filters() {
  return (
    <section class="panel">
      <h2>Filters</h2>
      <div class="form-grid">
        <ParamField name="INS_GYRO_FILTER" label="Gyro low pass" unit="Hz" />
        <ParamField name="INS_ACCEL_FILTER" label="Accel low pass" unit="Hz" />
      </div>
      <Notch prefix="INS_HNTCH_" label="Harmonic notch 1" />
      <Notch prefix="INS_HNTC2_" label="Harmonic notch 2" />
      <p>Set notches from a hover log's FFT (Logs tab, or ArduPilot's filter review tool), not by guess.</p>
    </section>
  );
}

function Response({ plane }: { plane: boolean }) {
  if (plane) {
    return (
      <section class="panel">
        <h2>Response</h2>
        <div class="form-grid">
          <ParamField name="RLL2SRV_TCONST" label="Roll time constant" unit="s" />
          <ParamField name="RLL2SRV_RMAX" label="Max roll rate" unit="deg/s" />
          <ParamField name="PTCH2SRV_TCONST" label="Pitch time constant" unit="s" />
          <ParamField name="PTCH2SRV_RMAX_UP" label="Max pitch rate up" unit="deg/s" />
          <ParamField name="PTCH2SRV_RMAX_DN" label="Max pitch rate down" unit="deg/s" />
          <ParamField name="ROLL_LIMIT_DEG" label="Bank limit" unit="deg" />
        </div>
      </section>
    );
  }
  const angleMax = pickParam('ATC_ANGLE_MAX', 'ANGLE_MAX');
  const acc = (a: string) => pickParam(`ATC_ACC_${a}_MAX`, `ATC_ACCEL_${a}_MAX`);
  const accUnit = (name?: string) => (name?.startsWith('ATC_ACC_') ? 'deg/s²' : 'cdeg/s²');
  return (
    <section class="panel">
      <h2>Response</h2>
      <div class="form-grid">
        <ParamField name="ATC_INPUT_TC" label="Input time constant" unit="s" help="lower = crisper sticks" />
        {angleMax && <ParamField name={angleMax} label="Max lean angle" unit={angleMax === 'ANGLE_MAX' ? 'cdeg' : 'deg'} />}
        {(['R', 'P', 'Y'] as const).map(a => acc(a) && <ParamField name={acc(a)!} label={`Max accel ${a === 'R' ? 'roll' : a === 'P' ? 'pitch' : 'yaw'}`} unit={accUnit(acc(a))} />)}
        <ParamField name="ATC_RATE_R_MAX" label="Max roll rate" unit="deg/s" help="0 = no limit" />
        <ParamField name="ATC_RATE_P_MAX" label="Max pitch rate" unit="deg/s" help="0 = no limit" />
        <ParamField name="ATC_RATE_Y_MAX" label="Max yaw rate" unit="deg/s" help="0 = no limit" />
        <ParamField name="ATC_THR_MIX_MAN" label="Throttle mix manual" />
      </div>
    </section>
  );
}

function AutoTune({ plane, quadplane }: { plane: boolean; quadplane: boolean }) {
  const pre = quadplane ? 'Q_AUTOTUNE_' : 'AUTOTUNE_';
  const channels: number[] = [];
  for (let i = 5; i <= 16; i++) if (vehicle.params.value.has(`RC${i}_OPTION`)) channels.push(i);
  const assigned = channels.find(i => valueOf(`RC${i}_OPTION`) === 17);
  const free = channels.filter(i => (valueOf(`RC${i}_OPTION`) ?? 0) === 0);
  const [pick, setPick] = useState<number | null>(null);
  const target = pick ?? free[free.length - 1] ?? null;
  const copterAxes = { 0: 'Roll', 1: 'Pitch', 2: 'Yaw', 3: 'Yaw D' };
  const planeAxes = { 0: 'Roll', 1: 'Pitch', 2: 'Yaw' };
  return (
    <section class="panel">
      <h2>AutoTune</h2>
      <BitmaskField name={pickParam(`${pre}AXES`)} label="Axes to tune" bits={plane && !quadplane ? planeAxes : copterAxes} />
      <div class="form-grid">
        <ParamField name={`${pre}AGGR`} label="Aggressiveness" help="0.05 soft to 0.10 crisp" />
        <ParamField name={`${pre}MIN_D`} label="Minimum D" />
        {plane && !quadplane && <ParamField name="AUTOTUNE_LEVEL" label="Level" help="1 soft to 10 aggressive" />}
      </div>
      {plane && !quadplane ? (
        <p>Plane AutoTune is a flight mode. Put AUTOTUNE on a flight mode slot on the Receiver tab, fly it in FBWA style, and land to keep the gains.</p>
      ) : (
        <>
          {assigned ? (
            <div class="alert info"><IconInfo /><span>AutoTune is on RC{assigned}. {quadplane ? 'Use QAUTOTUNE as the flight mode for quadplanes.' : 'Fly in AltHold, flip the switch high and keep the switch high when you land to save the gains.'}</span></div>
          ) : (
            <div class="row" style={{ alignItems: 'flex-end' }}>
              <label class="field" for="at-ch" style={{ width: '160px' }}><span>Switch channel</span>
                <select id="at-ch" value={String(target ?? '')} onChange={e => setPick(Number((e.target as HTMLSelectElement).value))}>
                  {channels.map(i => <option value={String(i)}>RC{i}{(valueOf(`RC${i}_OPTION`) ?? 0) !== 0 ? ` (in use: ${valueOf(`RC${i}_OPTION`)})` : ''}</option>)}
                </select></label>
              <button class="btn outline" type="button" disabled={!target} onClick={() => target && stage(`RC${target}_OPTION`, 17)}>Assign AutoTune to RC{target}</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- live PID view

const WINDOW_S = 20;
const live = signal({ running: false, axis: 1, prevMask: 0, error: '' });
const buffer = signal<{ t: number[]; des: number[]; ach: number[]; p: number[]; i: number[]; d: number[]; ff: number[] }>({ t: [], des: [], ach: [], p: [], i: [], d: [], ff: [] });
let unsubscribe: (() => void) | null = null;
let t0 = 0;
let pending: typeof buffer.value | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function pushSample(f: Record<string, number>): void {
  if (f.axis !== live.value.axis) return;
  const b = pending ?? { ...buffer.value, t: buffer.value.t.slice(), des: buffer.value.des.slice(), ach: buffer.value.ach.slice(), p: buffer.value.p.slice(), i: buffer.value.i.slice(), d: buffer.value.d.slice(), ff: buffer.value.ff.slice() };
  const t = (performance.now() - t0) / 1000;
  b.t.push(t); b.des.push(f.desired); b.ach.push(f.achieved); b.p.push(f.P); b.i.push(f.I); b.d.push(f.D); b.ff.push(f.FF);
  while (b.t.length && b.t[0] < t - WINDOW_S) { b.t.shift(); b.des.shift(); b.ach.shift(); b.p.shift(); b.i.shift(); b.d.shift(); b.ff.shift(); }
  pending = b;
  if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; if (pending) { buffer.value = pending; pending = null; } }, 100);
}

async function startLive(axis: number, mask: number): Promise<void> {
  const prev = vehicle.param('GCS_PID_MASK') ?? 0;
  buffer.value = { t: [], des: [], ach: [], p: [], i: [], d: [], ff: [] };
  t0 = performance.now();
  live.value = { running: true, axis, prevMask: prev, error: '' };
  unsubscribe?.();
  unsubscribe = vehicle.onMessage(m => { if (m.name === 'PID_TUNING') pushSample(m.fields as Record<string, number>); });
  if (!(await vehicle.setParam('GCS_PID_MASK', mask))) live.value = { ...live.value, error: 'The flight controller did not confirm GCS_PID_MASK.' };
}

async function stopLive(): Promise<void> {
  unsubscribe?.();
  unsubscribe = null;
  const prev = live.value.prevMask;
  live.value = { ...live.value, running: false };
  if (vehicle.linkOk.value) await vehicle.setParam('GCS_PID_MASK', prev);
}

function LiveView({ plane }: { plane: boolean }) {
  const has = vehicle.params.value.has('GCS_PID_MASK');
  const l = live.value;
  const b = buffer.value;
  const axes = plane ? [[1, 'Roll'], [2, 'Pitch'], [3, 'Yaw']] : [[1, 'Roll'], [2, 'Pitch'], [3, 'Yaw'], [4, 'Accel Z']];
  if (!has) return null;
  const rms = b.des.length ? Math.sqrt(b.des.reduce((s, d, k) => s + (d - b.ach[k]) ** 2, 0) / b.des.length) : null;
  const switchAxis = async (a: number) => {
    if (l.running) { await vehicle.setParam('GCS_PID_MASK', 1 << (a - 1)); buffer.value = { t: [], des: [], ach: [], p: [], i: [], d: [], ff: [] }; t0 = performance.now(); live.value = { ...live.value, axis: a }; }
    else live.value = { ...l, axis: a };
  };
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Live PID view</h2>
        <div class="row">
          <div class="seg" role="group" aria-label="Axis">
            {axes.map(([a, name]) => <button type="button" aria-pressed={l.axis === a} onClick={() => void switchAxis(a as number)}>{name}</button>)}
          </div>
          {l.running
            ? <button class="btn small danger" type="button" onClick={() => void stopLive()}>Stop</button>
            : <button class="btn small primary" type="button" disabled={!vehicle.linkOk.value} onClick={() => void startLive(l.axis, 1 << (l.axis - 1))}>Start</button>}
        </div>
      </div>
      {l.error && <div class="alert bad"><IconWarn /><span>{l.error}</span></div>}
      <Chart ariaLabel="Desired and achieved rate" height={220} yLabel={l.axis === 4 ? 'm/s²' : 'deg/s'}
        data={[b.t, b.des, b.ach]} series={[{ label: 'Desired', color: '#ffe814', width: 1.5 }, { label: 'Achieved', color: '#22e4f0', width: 1.5 }]} />
      <Chart ariaLabel="PID terms" height={160} yLabel="output"
        data={[b.t, b.p, b.i, b.d, b.ff]} series={[{ label: 'P', color: '#ff2bd6' }, { label: 'I', color: '#3df06a' }, { label: 'D', color: '#4d6bff' }, { label: 'FF', color: '#ff8a3d' }]} />
      <div class="row" style={{ justifyContent: 'space-between' }}>
        <span class="mono muted" style={{ fontSize: '12px' }}>{b.t.length} samples · tracking error RMS {rms === null ? '-' : rms.toFixed(2)}</span>
        <span class="muted" style={{ fontSize: '12px' }}>Start writes GCS_PID_MASK; Stop puts it back to {l.prevMask}.</span>
      </div>
      <p>The rate controllers only produce data while armed and flying. On the bench everything sits near zero.</p>
    </section>
  );
}

export function Tuning() {
  const p = vehicle.params.value;
  const copter = p.has('ATC_RAT_RLL_P');
  const plane = p.has('RLL_RATE_P');
  const quadplane = p.has('Q_A_RAT_RLL_P');
  if (!copter && !plane) {
    return (
      <>
        <div class="page-head"><div><h1>PID <em>TUNING</em></h1><div class="meta">Rate controllers, filters and AutoTune</div></div></div>
        <section class="panel"><div class="empty">{vehicle.paramsLoaded.value ? 'No ArduPilot rate controller parameters found on this vehicle.' : 'Waiting for parameters'}</div></section>
      </>
    );
  }
  return (
    <>
      <div class="page-head">
        <div><h1>PID <em>TUNING</em></h1><div class="meta">{copter ? 'Copter rate controllers' : quadplane ? 'Plane and VTOL rate controllers' : 'Plane rate controllers'}, filters and AutoTune. Changes are staged until Save to FC.</div></div>
      </div>
      <div class="alert"><IconWarn /><span>Tune with props on only in a safe area. Save a parameter backup first (Setup tab), and change one thing at a time.</span></div>
      <PidTable axes={copter ? COPTER : PLANE} title={copter ? 'Rate PIDs' : 'Plane rate PIDs'} />
      {quadplane && <PidTable axes={QUADPLANE} title="VTOL rate PIDs (Q_A_)" />}
      <div class="grid">
        <Sliders axes={copter ? COPTER : quadplane ? QUADPLANE : PLANE} />
        <LiveView plane={plane && !copter} />
      </div>
      <div class="grid">
        <Filters />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <Response plane={plane && !copter} />
          <AutoTune plane={plane && !copter} quadplane={quadplane} />
        </div>
      </div>
    </>
  );
}

export function stopLivePid(): void {
  unsubscribe?.();
  unsubscribe = null;
  live.value = { ...live.value, running: false };
}
