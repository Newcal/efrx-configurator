import { useState } from 'preact/hooks';
import { vehicle } from '../../vehicle/vehicle';
import type { BatteryState } from '../../vehicle/vehicle';
import { ParamField, isChanged, stage, valueOf } from '../edits';
import { IconInfo, IconWarn } from '../icons';

const MONITOR: Record<number, string> = {
  0: 'Disabled', 3: 'Analog voltage only', 4: 'Analog voltage and current', 5: 'Solo', 6: 'Bebop', 7: 'SMBus generic',
  8: 'DroneCAN battery info', 9: 'ESC telemetry', 10: 'Sum of selected monitors', 11: 'Fuel flow', 12: 'Fuel level PWM',
  13: 'SMBus SUI3', 14: 'SMBus SUI6', 15: 'NeoDesign', 16: 'SMBus Maxell', 17: 'Generator electrical', 18: 'Generator fuel',
  19: 'Rotoye', 20: 'MPPT', 21: 'INA2XX', 22: 'LTC2946', 23: 'Torqeedo', 24: 'Fuel level analog',
  25: 'Synthetic current, analog voltage', 26: 'INA239 SPI', 27: 'EFI', 28: 'AD7091R5', 29: 'Scripting', 30: 'INA3221',
  31: 'Analog current only',
};
const VOLT_PIN: Record<number, string> = {
  [-1]: 'Disabled', 2: '2 · Pixhawk, Pixhawk2 PM1', 5: '5 · Navigator', 13: '13 · Pixhawk2 PM2, CubeOrange PM2', 14: '14 · CubeOrange',
  16: '16 · Durandal', 100: '100 · PX4 v1',
};
const CURR_PIN: Record<number, string> = {
  [-1]: 'Disabled', 3: '3 · Pixhawk, Pixhawk2 PM1', 4: '4 · CubeOrange PM2, Navigator', 14: '14 · Pixhawk2 PM2', 15: '15 · CubeOrange',
  17: '17 · Durandal', 101: '101 · PX4 v1',
};
const ANALOG = [3, 4, 25, 31];

/** Volts per cell, from ArduPilot Methodic Configurator's battery_cell_voltages.py. */
const CHEMISTRY: Record<string, { label: string; max: number; arm: number; low: number; crit: number; min: number }> = {
  Lipo: { label: 'LiPo', max: 4.2, arm: 3.8, low: 3.6, crit: 3.3, min: 3.2 },
  LipoHV: { label: 'LiHV', max: 4.35, arm: 3.9, low: 3.6, crit: 3.3, min: 3.2 },
  LipoHVSS: { label: 'LiPo semi-solid', max: 4.2, arm: 3.8, low: 3.5, crit: 3.2, min: 3.1 },
  LiIon: { label: 'Li-ion', max: 4.1, arm: 3.6, low: 3.1, crit: 2.8, min: 2.7 },
  LiIonSS: { label: 'Li-ion semi-solid', max: 4.2, arm: 3.6, low: 3.0, crit: 2.7, min: 2.6 },
  LiIonSSHV: { label: 'Li-ion semi-solid HV', max: 4.45, arm: 3.8, low: 3.0, crit: 2.7, min: 2.6 },
};

function guessCells(volts: number, chem: string): number {
  const c = CHEMISTRY[chem];
  if (!volts) return 6;
  const nominal = (c.max + c.low) / 2;
  return Math.max(1, Math.min(24, Math.round(volts / nominal)));
}

function Live({ b, prefix }: { b: BatteryState | undefined; prefix: string }) {
  const cap = valueOf(`${prefix}_CAPACITY`);
  if (!b) {
    return <div class="empty">No BATTERY_STATUS for this monitor yet.</div>;
  }
  const minCell = b.cells.length ? Math.min(...b.cells) : null;
  const maxCell = b.cells.length ? Math.max(...b.cells) : null;
  return (
    <>
      <div class="stats">
        <div class="stat"><span class="k">VOLTAGE</span><span class="v">{b.voltage.toFixed(2)}<small> V</small></span></div>
        <div class="stat"><span class="k">CURRENT</span><span class="v">{b.current === null ? '-' : b.current.toFixed(1)}<small> A</small></span></div>
        <div class="stat"><span class="k">USED</span><span class="v">{b.consumed === null ? '-' : b.consumed}<small> mAh</small></span></div>
        <div class="stat"><span class="k">REMAINING</span><span class="v">{b.remaining === null ? '-' : b.remaining}<small>%</small></span></div>
      </div>
      {b.remaining !== null && (
        <div class="bar tall" role="img" aria-label={`${b.remaining}% remaining`}>
          <span style={{ width: `${b.remaining}%`, background: b.remaining > 40 ? 'var(--green)' : b.remaining > 20 ? 'var(--yellow)' : 'var(--red)' }} />
        </div>
      )}
      {b.cells.length > 0 && (
        <>
          <div class="cells">
            {b.cells.map((v, i) => (
              <div class="cell">
                <span class="muted">C{i + 1}</span>
                <span>{v.toFixed(3)}</span>
                <span class="bar"><span style={{ width: `${Math.max(0, Math.min(100, ((v - 3.0) / 1.35) * 100))}%`, background: v === minCell && maxCell! - minCell! > 0.05 ? 'var(--yellow)' : 'var(--accent)' }} /></span>
              </div>
            ))}
          </div>
          <p class="mono">Cell spread {((maxCell! - minCell!) * 1000).toFixed(0)} mV</p>
        </>
      )}
      <dl class="kv">
        {b.temperature !== null && <><dt>Temperature</dt><dd>{b.temperature.toFixed(1)} °C</dd></>}
        {b.timeRemaining !== null && <><dt>Time remaining</dt><dd>{Math.floor(b.timeRemaining / 60)} min {b.timeRemaining % 60} s</dd></>}
        {cap ? <><dt>Capacity</dt><dd>{cap} mAh</dd></> : null}
      </dl>
    </>
  );
}

function Calibrate({ prefix, b }: { prefix: string; b: BatteryState | undefined }) {
  const [measuredV, setMeasuredV] = useState('');
  const [measuredA, setMeasuredA] = useState('');
  const mult = valueOf(`${prefix}_VOLT_MULT`);
  const pervlt = valueOf(`${prefix}_AMP_PERVLT`);
  const mon = valueOf(`${prefix}_MONITOR`) ?? 0;
  if (!b || mult === undefined) return null;
  const mv = Number(measuredV);
  const ma = Number(measuredA);
  const newMult = mv > 0 && b.voltage > 0 ? mult * (mv / b.voltage) : null;
  const newPer = pervlt !== undefined && ma > 0 && b.current && b.current > 0.5 ? pervlt * (ma / b.current) : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <h3>Calibrate</h3>
      <p>Measure the pack with a multimeter (and the current with a clamp meter under load), enter the readings, then stage the corrected value.</p>
      <div class="form-grid">
        <label class="field" for={`cv-${prefix}`}><span>Measured voltage (V) · FC reads {b.voltage.toFixed(2)}</span>
          <input id={`cv-${prefix}`} type="number" step="0.01" value={measuredV} onInput={e => setMeasuredV((e.target as HTMLInputElement).value)} />
          <span class="name">{prefix}_VOLT_MULT {mult.toFixed(4)}{newMult ? ` → ${newMult.toFixed(4)}` : ''}</span>
        </label>
        {mon !== 3 && pervlt !== undefined && (
          <label class="field" for={`ca-${prefix}`}><span>Measured current (A) · FC reads {b.current?.toFixed(2) ?? '-'}</span>
            <input id={`ca-${prefix}`} type="number" step="0.1" value={measuredA} onInput={e => setMeasuredA((e.target as HTMLInputElement).value)} />
            <span class="name">{prefix}_AMP_PERVLT {pervlt.toFixed(3)}{newPer ? ` → ${newPer.toFixed(3)}` : ''}</span>
          </label>
        )}
      </div>
      <div class="row">
        <button class="btn outline" type="button" disabled={!newMult || Math.abs(newMult / mult - 1) > 0.5} onClick={() => newMult && stage(`${prefix}_VOLT_MULT`, Number(newMult.toFixed(4)))}>Stage voltage</button>
        {mon !== 3 && <button class="btn outline" type="button" disabled={!newPer || Math.abs(newPer / pervlt! - 1) > 0.5} onClick={() => newPer && stage(`${prefix}_AMP_PERVLT`, Number(newPer.toFixed(3)))}>Stage current</button>}
        {ma > 0 && (!b.current || b.current <= 0.5) && <span class="muted" style={{ fontSize: '12px' }}>Current calibration needs at least 0.5 A of load.</span>}
      </div>
      {(newMult && Math.abs(newMult / mult - 1) > 0.5) && <div class="alert"><IconWarn /><span>That is more than 50% off the current value. Check the pins and the reading first.</span></div>}
    </div>
  );
}

function Monitor({ prefix, id }: { prefix: string; id: number }) {
  const mon = valueOf(`${prefix}_MONITOR`);
  if (mon === undefined) return null;
  const b = vehicle.batteries.value[id];
  const analog = ANALOG.includes(mon);
  return (
    <section class={`panel ${mon === 0 ? '' : 'good'}`}>
      <div class="panel-head">
        <h2>{prefix === 'BATT' ? 'Battery 1' : `Battery ${prefix.slice(4)}`}</h2>
        <span class={`badge ${mon === 0 ? 'na' : b ? 'ok' : 'warn'}`}>{mon === 0 ? 'DISABLED' : b ? 'LIVE' : 'NO DATA'}</span>
      </div>
      {mon !== 0 && <Live b={b} prefix={prefix} />}
      <div class="form-grid">
        <ParamField name={`${prefix}_MONITOR`} label="Monitor" options={MONITOR} />
        {mon !== 0 && <ParamField name={`${prefix}_CAPACITY`} label="Capacity" unit="mAh" />}
        {analog && <ParamField name={`${prefix}_VOLT_PIN`} label="Voltage pin" options={VOLT_PIN} />}
        {analog && mon !== 3 && <ParamField name={`${prefix}_CURR_PIN`} label="Current pin" options={CURR_PIN} />}
        {analog && <ParamField name={`${prefix}_VOLT_MULT`} label="Voltage multiplier" />}
        {analog && mon !== 3 && <ParamField name={`${prefix}_AMP_PERVLT`} label="Amps per volt" unit="A/V" />}
        {analog && mon !== 3 && <ParamField name={`${prefix}_AMP_OFFSET`} label="Current offset" unit="V" />}
      </div>
      {analog && <Calibrate prefix={prefix} b={b} />}
      {mon !== 0 && !analog && <p>Digital monitors report calibrated values. Check the capacity matches the pack.</p>}
    </section>
  );
}

function Thresholds() {
  const b = vehicle.batteries.value[0];
  const volts = b?.voltage ?? vehicle.sys.value.voltage;
  const [chem, setChem] = useState('Lipo');
  const [cells, setCells] = useState(() => guessCells(volts, 'Lipo'));
  const c = CHEMISTRY[chem];
  const rows: [string, string, number][] = [
    ['MOT_BAT_VOLT_MAX', 'Thrust scaling max', c.max],
    ['BATT_ARM_VOLT', 'Minimum to arm', c.arm],
    ['BATT_LOW_VOLT', 'Low failsafe', c.low],
    ['BATT_CRT_VOLT', 'Critical failsafe', c.crit],
    ['MOT_BAT_VOLT_MIN', 'Thrust scaling min', c.min],
  ];
  const present = rows.filter(([n]) => vehicle.params.value.has(n));
  const perCell = volts && cells ? volts / cells : 0;
  const plausible = perCell >= c.min - 0.4 && perCell <= c.max + 0.1;
  return (
    <section class="panel">
      <div class="panel-head"><h2>Voltage thresholds</h2><span class="mono muted" style={{ fontSize: '11px' }}>per cell × {cells}S</span></div>
      <div class="row" style={{ alignItems: 'flex-end', gap: '14px' }}>
        <div class="seg" role="group" aria-label="Chemistry">
          {Object.entries(CHEMISTRY).map(([k, v]) => <button type="button" aria-pressed={chem === k} onClick={() => setChem(k)}>{v.label}</button>)}
        </div>
        <label class="field" for="cells" style={{ width: '110px' }}><span>Cells in series</span>
          <input id="cells" type="number" min={1} max={24} value={String(cells)} onInput={e => setCells(Math.max(1, Math.min(24, Number((e.target as HTMLInputElement).value) || 1)))} /></label>
        {volts > 0 && <button class="btn small" type="button" onClick={() => setCells(guessCells(volts, chem))}>Detect from {volts.toFixed(1)} V</button>}
      </div>
      {volts > 0 && !plausible && <div class="alert"><IconWarn /><span>{volts.toFixed(2)} V is {perCell.toFixed(2)} V per cell at {cells}S, outside the {c.label} range. Check the cell count or calibrate the voltage first.</span></div>}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Parameter</th><th>Use</th><th style={{ textAlign: 'right' }}>Per cell</th><th style={{ textAlign: 'right' }}>Pack</th><th style={{ textAlign: 'right' }}>On FC</th></tr></thead>
          <tbody>
            {present.map(([n, use, v]) => (
              <tr class={isChanged(n) ? 'changed' : ''}>
                <td class="mono">{n}</td><td>{use}</td>
                <td class="mono" style={{ textAlign: 'right' }}>{v.toFixed(2)} V</td>
                <td class="mono" style={{ textAlign: 'right' }}>{(v * cells).toFixed(2)} V</td>
                <td class="mono muted" style={{ textAlign: 'right' }}>{(vehicle.param(n) ?? 0).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="row">
        <button class="btn primary" type="button" disabled={!present.length} onClick={() => present.forEach(([n, , v]) => stage(n, Number((v * cells).toFixed(2))))}>Stage {present.length} values</button>
        <a href="#failsafe" style={{ fontSize: '13px' }}>Failsafe actions</a>
      </div>
      <p>Per cell values from ArduPilot Methodic Configurator. Review them against your pack's datasheet, especially for Li-ion under high load.</p>
    </section>
  );
}

export function Battery() {
  const monitors: [string, number][] = [['BATT', 0]];
  for (let i = 2; i <= 9; i++) if (vehicle.params.value.has(`BATT${i}_MONITOR`)) monitors.push([`BATT${i}`, i - 1]);
  const extraEnabled = monitors.slice(1).filter(([p]) => (valueOf(`${p}_MONITOR`) ?? 0) !== 0);
  const [showMore, setShowMore] = useState(false);
  const visible = showMore ? monitors : [monitors[0], ...extraEnabled];
  return (
    <>
      <div class="page-head">
        <div><h1>BATTERY</h1><div class="meta">Monitor setup, calibration and voltage thresholds. Failsafe actions are on the Failsafe tab.</div></div>
      </div>
      {!vehicle.params.value.has('BATT_MONITOR') ? (
        <section class="panel"><div class="empty">{vehicle.paramsLoaded.value ? 'This vehicle has no battery monitor parameters.' : 'Waiting for parameters'}</div></section>
      ) : (
        <>
          <div class="grid">
            {visible.map(([p, id]) => <Monitor prefix={p} id={id} />)}
          </div>
          {monitors.length > visible.length && (
            <button class="btn small" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setShowMore(true)}>{monitors.length === 2 ? 'Set up battery 2' : `Set up batteries 2 to ${monitors.length}`}</button>
          )}
          <Thresholds />
          <div class="alert info"><IconInfo /><span>Monitor type and pin changes need a reboot. Calibrate with the vehicle powered from the pack, not USB.</span></div>
        </>
      )}
    </>
  );
}
