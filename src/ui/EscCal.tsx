// ESC calibration: ArduCopter's ESC_CALIBRATION auto mode, quadplane Q_ESC_CAL, and RC passthrough for Plane.
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { vehicle } from '../vehicle/vehicle';
import { ConfirmButton, ParamField, stage, valueOf } from './edits';
import { IconInfo, IconWarn } from './icons';

const PWM_NAME: Record<number, string> = {
  0: 'Normal PWM', 1: 'OneShot', 2: 'OneShot125', 3: 'Brushed', 4: 'DShot150', 5: 'DShot300', 6: 'DShot600', 7: 'DShot1200', 8: 'PWM range', 9: 'PWM angle',
};
const isDshot = (t: number) => t >= 4 && t <= 7;

/** Plane throttle outputs saved before switching them to RC passthrough, so they can be put back. */
const savedThrottle = signal<Record<string, number>>(load());
function load(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem('efrx-esc-passthrough') ?? '{}'); } catch { return {}; }
}
function save(v: Record<string, number>): void {
  savedThrottle.value = v;
  try { localStorage.setItem('efrx-esc-passthrough', JSON.stringify(v)); } catch { /* storage blocked */ }
}

function CopterAuto({ propsOff }: { propsOff: boolean }) {
  const [state, setState] = useState<'idle' | 'writing' | 'armed' | 'error'>('idle');
  const [err, setErr] = useState('');
  const cal = vehicle.param('ESC_CALIBRATION') ?? 0;
  const safety = (vehicle.param('BRD_SAFETY_DEFLT') ?? 0) > 0;
  const pwmMin = vehicle.param('MOT_PWM_MIN') ?? 0;
  const pwmMax = vehicle.param('MOT_PWM_MAX') ?? 0;
  const rc3 = `${vehicle.param('RC3_MIN') ?? '?'} to ${vehicle.param('RC3_MAX') ?? '?'}`;
  const pending = cal === 3 || state === 'armed';

  const start = async () => {
    setState('writing');
    setErr('');
    const ok = await vehicle.setParam('ESC_CALIBRATION', 3);
    if (ok) setState('armed');
    else { setState('error'); setErr('The flight controller did not confirm ESC_CALIBRATION.'); }
  };
  const cancel = async () => {
    const ok = await vehicle.setParam('ESC_CALIBRATION', 0);
    setState(ok ? 'idle' : 'error');
    if (!ok) setErr('Could not reset ESC_CALIBRATION.');
  };

  return (
    <>
      <div class="kv">
        <span>Output range</span>
        <span class="mono">{pwmMin && pwmMax ? `${pwmMin} to ${pwmMax} µs (MOT_PWM_MIN/MAX)` : `RC3 range ${rc3} µs (MOT_PWM_MIN/MAX are 0)`}</span>
        <span>ESC_CALIBRATION</span>
        <span class="mono">{cal} {cal === 3 ? '(auto calibrate on next boot)' : cal === 0 ? '(normal start up)' : cal === 9 ? '(disabled)' : ''}</span>
      </div>
      {!pending ? (
        <>
          <p style={{ margin: 0 }}>Auto calibration: on the next power up ArduPilot sends full throttle for 5 s, then minimum, and every ESC learns the range. The flag clears itself.</p>
          <div class="row" style={{ gap: '8px' }}>
            <ConfirmButton class="btn primary" label="Start ESC calibration" ask="Props are off?" yes="Set ESC_CALIBRATION=3"
              disabled={!propsOff || vehicle.armed.value || state === 'writing' || !vehicle.linkOk.value} onConfirm={() => void start()} />
          </div>
          {!propsOff && <div class="muted" style={{ fontSize: '12px' }}>Tick the propellers box at the top of this tab first.</div>}
        </>
      ) : (
        <>
          <div class="alert"><IconWarn /><span><b>Calibration is armed for the next boot.</b> The motors will spin up to full throttle when the battery is connected.</span></div>
          <ol class="steps">
            <li>Propellers off.</li>
            <li>Unplug USB and the battery. The ESCs must power up together with the board.</li>
            <li>Plug in the battery only.{safety ? ' Press the safety switch when its LED starts blinking.' : ''} The radio must be on and bound: ArduPilot skips calibration if the RC checks fail.</li>
            <li>The ESCs beep the max and min tones (motors may twitch). Wait for the final confirmation beeps.</li>
            <li>Unplug the battery, reconnect over USB and check ESC_CALIBRATION is back to 0. Then run a motor test.</li>
          </ol>
          <div class="row" style={{ gap: '8px' }}>
            <button class="btn" type="button" onClick={() => void cancel()}>Cancel (set back to 0)</button>
          </div>
        </>
      )}
      {err && <div class="alert bad"><IconWarn /><span>{err}</span></div>}
    </>
  );
}

function PlanePassthrough({ propsOff }: { propsOff: boolean }) {
  const thrCh = vehicle.param('RCMAP_THROTTLE') ?? 3;
  const passFn = 50 + thrCh; // RCIN1 is function 51
  const outputs: { name: string; fn: number }[] = [];
  for (let i = 1; i <= 32; i++) {
    const n = `SERVO${i}_FUNCTION`;
    const fn = valueOf(n);
    if (fn === undefined) continue;
    if ([70, 73, 74].includes(fn) || fn === passFn || n in savedThrottle.value) outputs.push({ name: n, fn });
  }
  const active = Object.keys(savedThrottle.value).length > 0;
  const dshotMask = (vehicle.param('SERVO_BLH_MASK') ?? 0) | 0;
  const dshot = (vehicle.param('SERVO_BLH_OTYPE') ?? 0) >= 4 && outputs.some(o => dshotMask & (1 << (Number(o.name.match(/\d+/)![0]) - 1)));

  const enable = () => {
    const saved: Record<string, number> = {};
    for (const o of outputs) if ([70, 73, 74].includes(o.fn)) { saved[o.name] = o.fn; stage(o.name, passFn); }
    save(saved);
  };
  const restore = () => {
    for (const [n, fn] of Object.entries(savedThrottle.value)) stage(n, fn);
    save({});
  };

  if (!outputs.length) return <p style={{ margin: 0 }}>No throttle outputs (SERVOn_FUNCTION 70, 73 or 74) found.</p>;
  return (
    <>
      {dshot && <div class="alert info"><IconInfo /><span>The throttle output is on DShot (SERVO_BLH_OTYPE). DShot ESCs do not need calibration.</span></div>}
      <p style={{ margin: 0 }}>Plane has no automatic ESC calibration. This switches the throttle output{outputs.length > 1 ? 's' : ''} ({outputs.map(o => o.name.replace('_FUNCTION', '')).join(', ')}) to pass RC{thrCh} straight through, so the ESC sees the transmitter's throttle while you do the ESC's own calibration, then puts them back.</p>
      {!active ? (
        <ConfirmButton class="btn primary" label="Stage throttle passthrough" ask="Props off and throttle stick low?" yes="Stage"
          disabled={!propsOff || vehicle.armed.value} onConfirm={enable} />
      ) : (
        <>
          <ol class="steps">
            <li>Save to FC, then unplug the battery. Props off.</li>
            <li>Transmitter on, throttle stick fully up.</li>
            <li>Plug in the battery. {(vehicle.param('BRD_SAFETY_DEFLT') ?? 0) > 0 ? 'Press the safety switch. ' : ''}Wait for the ESC's max tone, move the stick fully down, wait for the confirmation tones.</li>
            <li>Unplug the battery and reconnect over USB, then restore below and Save to FC.</li>
          </ol>
          <div class="alert"><IconWarn /><span>Until restored, the throttle stick drives the motor directly, even disarmed. Do not fly like this.</span></div>
          <button class="btn primary" type="button" onClick={restore}>Restore throttle function</button>
        </>
      )}
    </>
  );
}

export function EscCalibration({ propsOff }: { propsOff: boolean }) {
  const params = vehicle.params.value;
  const copter = params.has('ESC_CALIBRATION');
  const heli = vehicle.mavType.value === 4;
  const plane = vehicle.family.value === 'plane';
  const pwmType = vehicle.param(plane ? 'Q_M_PWM_TYPE' : 'MOT_PWM_TYPE') ?? 0;
  const hasQ = params.has('Q_ESC_CAL');
  if (!copter && !plane) return null;

  return (
    <section class="panel" style={{ gap: '12px' }}>
      <div class="panel-head"><h2>ESC calibration</h2>{(copter || hasQ) && <span class="mono muted">{PWM_NAME[pwmType] ?? `type ${pwmType}`}</span>}</div>
      {copter && heli && <p style={{ margin: 0 }}>Traditional helicopters do not use ESC_CALIBRATION. Calibrate the ESC through its own programming method.</p>}
      {copter && !heli && (isDshot(pwmType)
        ? <div class="alert info"><IconInfo /><span>Motors use {PWM_NAME[pwmType]}. DShot is digital with a fixed range, so ESC calibration is not needed.</span></div>
        : pwmType === 3
          ? <p style={{ margin: 0 }}>Brushed motors do not need ESC calibration.</p>
          : <CopterAuto propsOff={propsOff} />)}
      {copter && !heli && (
        <div class="form-grid">
          <ParamField name="MOT_PWM_MIN" label="PWM min" unit="µs" help="0 = RC3_MIN" />
          <ParamField name="MOT_PWM_MAX" label="PWM max" unit="µs" help="0 = RC3_MAX" />
        </div>
      )}
      {plane && hasQ && (
        <>
          <h3 class="subhead">VTOL motors</h3>
          {isDshot(pwmType)
            ? <div class="alert info"><IconInfo /><span>VTOL motors use {PWM_NAME[pwmType]}; no calibration needed.</span></div>
            : <>
                <p style={{ margin: 0 }}>Q_ESC_CAL works in QSTABILIZE: when armed, every VTOL motor gets the throttle stick (1) or full output (2); disarmed gives zero. It resets to 0 on every boot. Props off, and follow ArduPilot's quadplane ESC calibration page.</p>
                <div class="form-grid">
                  <ParamField name="Q_ESC_CAL" label="VTOL ESC calibration" options={{ 0: 'Disabled', 1: 'Throttle stick', 2: 'Full output' }} />
                  <ParamField name="Q_M_PWM_MIN" label="PWM min" unit="µs" />
                  <ParamField name="Q_M_PWM_MAX" label="PWM max" unit="µs" />
                </div>
              </>}
          <h3 class="subhead">Forward motor</h3>
        </>
      )}
      {plane && <PlanePassthrough propsOff={propsOff} />}
    </section>
  );
}
