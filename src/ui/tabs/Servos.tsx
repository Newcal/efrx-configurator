import { useEffect, useState } from 'preact/hooks';
import { Vehicle, vehicle } from '../../vehicle/vehicle';
import { loadParamMeta, paramInfo, paramMeta } from '../../vehicle/paramMeta';
import { SERVO_FUNCTION, isMotorFunction, servoTestAllowed } from '../../vehicle/servo';
import { ParamField, isChanged, stage, valueOf } from '../edits';
import { IconInfo, IconWarn } from '../icons';

const MAX_OUTPUTS = 32;
const LIVE_OUTPUTS = 16; // SERVO_OUTPUT_RAW carries outputs 1 to 16

/** Options for a parameter from the ArduPilot docs, or the fallback list. */
function optionsFor(name: string, fallback?: Record<number, string>): Record<number, string> | undefined {
  void paramMeta.value; // re-render when the docs arrive
  const values = paramInfo(name, vehicle.family.value)?.values;
  if (values?.length) return Object.fromEntries(values);
  return fallback;
}

function NumberCell({ name, min = 500, max = 2500 }: { name: string; min?: number; max?: number }) {
  if (!vehicle.params.value.has(name)) return <td class="muted">-</td>;
  const v = valueOf(name) ?? 0;
  return (
    <td>
      <input
        class={`pwm${isChanged(name) ? ' changed' : ''}`} type="number" min={min} max={max} step={1} value={Math.round(v)}
        aria-label={name} title={name}
        onChange={e => {
          const n = Number((e.target as HTMLInputElement).value);
          if (Number.isFinite(n)) stage(name, Math.round(n));
        }}
      />
    </td>
  );
}

function OutputRow({ n, functions, canTest, onTest }: {
  n: number; functions: Record<number, string>; canTest: boolean; onTest: (n: number, pwm: number, what: string) => void;
}) {
  const fnName = `SERVO${n}_FUNCTION`;
  const revName = `SERVO${n}_REVERSED`;
  const fn = Math.round(valueOf(fnName) ?? 0);
  const savedFn = Math.round(vehicle.param(fnName) ?? 0);
  const live = n <= LIVE_OUTPUTS ? vehicle.servo.value[n - 1] ?? 0 : 0;
  const min = valueOf(`SERVO${n}_MIN`) ?? 1100;
  const trim = valueOf(`SERVO${n}_TRIM`) ?? 1500;
  const max = valueOf(`SERVO${n}_MAX`) ?? 1900;
  const rev = Math.round(valueOf(revName) ?? 0) === 1;
  const known = fn in functions;
  const motor = isMotorFunction(fn);
  const testable = canTest && servoTestAllowed(savedFn) && !isChanged(fnName);
  const testTitle = !servoTestAllowed(savedFn)
    ? 'ArduPilot only lets the ground station drive outputs set to Disabled, RC passthrough or RC input n'
    : isChanged(fnName) ? 'Save the function change and reboot first' : '';
  const pct = live ? Math.max(0, Math.min(100, ((live - 800) / 1400) * 100)) : 0;
  const rowChanged = [fnName, revName, `SERVO${n}_MIN`, `SERVO${n}_TRIM`, `SERVO${n}_MAX`].some(isChanged);

  return (
    <tr class={rowChanged ? 'changed' : ''}>
      <td class="mono">{n}</td>
      <td style={{ minWidth: '140px' }}>
        <div class="row" style={{ gap: '8px', flexWrap: 'nowrap' }}>
          <span class="bar" style={{ flex: 1 }}><span style={{ width: `${pct}%`, background: motor ? 'var(--magenta, #ff2bd6)' : undefined }} /></span>
          <span class="mono" style={{ width: '40px', textAlign: 'right' }}>{n > LIVE_OUTPUTS ? '' : live || '-'}</span>
        </div>
      </td>
      <td style={{ textAlign: 'center' }}>
        {vehicle.params.value.has(revName) ? (
          <input type="checkbox" checked={rev} aria-label={`Reverse output ${n}`} title={revName}
            onChange={e => stage(revName, (e.target as HTMLInputElement).checked ? 1 : 0)} />
        ) : '-'}
      </td>
      <td>
        <select class={isChanged(fnName) ? 'changed' : ''} value={String(fn)} aria-label={`Function of output ${n}`} title={fnName}
          onChange={e => stage(fnName, Number((e.target as HTMLSelectElement).value))}>
          {!known && <option value={String(fn)}>Function {fn}</option>}
          {Object.entries(functions).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, txt]) => (
            <option value={k}>{k}: {txt}</option>
          ))}
        </select>
      </td>
      <NumberCell name={`SERVO${n}_MIN`} />
      <NumberCell name={`SERVO${n}_TRIM`} />
      <NumberCell name={`SERVO${n}_MAX`} />
      <td>
        <div class="row" style={{ gap: '4px', flexWrap: 'nowrap' }} title={testTitle}>
          <button class="btn small" type="button" disabled={!testable} onClick={() => onTest(n, Math.round(min), 'min')}>Min</button>
          <button class="btn small" type="button" disabled={!testable} onClick={() => onTest(n, Math.round(trim), 'trim')}>Trim</button>
          <button class="btn small" type="button" disabled={!testable} onClick={() => onTest(n, Math.round(max), 'max')}>Max</button>
        </div>
      </td>
    </tr>
  );
}

export function Servos() {
  const [clear, setClear] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { void loadParamMeta(); }, []);

  const present: number[] = [];
  for (let i = 1; i <= MAX_OUTPUTS; i++) if (vehicle.params.value.has(`SERVO${i}_FUNCTION`)) present.push(i);
  // By default hide unused outputs above 8, as Mission Planner does with its 16 rows
  const lastUsed = present.reduce((m, i) => ((valueOf(`SERVO${i}_FUNCTION`) ?? 0) !== 0 ? i : m), 0);
  const visible = showAll ? present : present.filter(i => i <= Math.max(8, lastUsed));
  const functions = optionsFor('SERVO1_FUNCTION', SERVO_FUNCTION)!;
  const canTest = clear && vehicle.linkOk.value && !vehicle.armed.value;

  const test = async (n: number, pwm: number, what: string) => {
    setMsg(`Output ${n} to ${pwm} µs (${what})`);
    const r = await vehicle.setServo(n, pwm);
    setMsg(r === 0
      ? `Output ${n} set to ${pwm} µs (${what}). It holds there until another command or a reboot.`
      : `Output ${n} refused: ${Vehicle.resultText(r)}. ArduPilot only drives outputs set to Disabled, RC passthrough or RC input n from the ground station.`);
  };

  if (!vehicle.paramsLoaded.value) {
    return (
      <>
        <div class="page-head"><div><h1>SERVO OUTPUT</h1></div></div>
        <section class="panel"><div class="empty">Waiting for parameters</div></section>
      </>
    );
  }

  return (
    <>
      <div class="page-head">
        <div>
          <h1>SERVO OUTPUT</h1>
          <div class="meta">{present.length} outputs · live PWM, function, reverse and range for each output, like Mission Planner's Servo Output page</div>
        </div>
      </div>

      <div class={`alert ${canTest ? 'info' : ''}`}>
        <IconWarn />
        <label class="row" style={{ gap: '10px', cursor: 'pointer' }}>
          <input type="checkbox" checked={clear} onChange={e => setClear((e.target as HTMLInputElement).checked)} />
          <span><b>Propellers are off and linkages are free to move.</b> Output tests only run while disarmed. A test moves the output to its Min, Trim or Max value and leaves it there.</span>
        </label>
      </div>

      <section class="panel">
        <div class="panel-head">
          <h2>Outputs</h2>
          {present.length > visible.length || showAll ? (
            <label class="row" style={{ gap: '6px', fontSize: '12px', color: 'var(--text-2)', cursor: 'pointer' }}>
              <input type="checkbox" checked={showAll} onChange={e => setShowAll((e.target as HTMLInputElement).checked)} />
              Show all {present.length} outputs
            </label>
          ) : null}
        </div>
        <div class="table-wrap">
          <table class="servotable">
            <thead>
              <tr><th>#</th><th>Live PWM (µs)</th><th>Reverse</th><th>Function</th><th>Min</th><th>Trim</th><th>Max</th><th>Test</th></tr>
            </thead>
            <tbody>
              {visible.map(n => <OutputRow n={n} functions={functions} canTest={canTest} onTest={(o, pwm, w) => void test(o, pwm, w)} />)}
            </tbody>
          </table>
        </div>
        {msg && <p class="mono" role="status" style={{ color: 'var(--text-2)', margin: 0 }}>{msg}</p>}
        <p style={{ margin: 0 }}>
          Function changes apply after a reboot. Magenta bars are motor outputs: test motors on the <a href="#motors">Motors tab</a>.
          Outputs above 16 have no live PWM over MAVLink.
        </p>
      </section>

      <section class="panel">
        <h2>Output settings</h2>
        <div class="form-grid">
          <ParamField name="SERVO_RATE" label="Servo update rate" unit="Hz" />
          <ParamField name="SERVO_DSHOT_RATE" label="DShot rate" options={optionsFor('SERVO_DSHOT_RATE')} />
          <ParamField name="SERVO_DSHOT_ESC" label="DShot ESC type" options={optionsFor('SERVO_DSHOT_ESC')} />
          <ParamField name="SERVO_BLH_AUTO" label="BLHeli passthrough on motor outputs" options={optionsFor('SERVO_BLH_AUTO', { 0: 'Disabled', 1: 'Enabled' })} />
        </div>
        <div class="alert info" style={{ margin: 0 }}><IconInfo /><span>Hover a field for its ArduPilot description. Changes are staged until you press Save to FC.</span></div>
      </section>
    </>
  );
}
