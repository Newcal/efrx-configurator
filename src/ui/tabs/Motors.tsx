import { useState } from 'preact/hooks';
import { Vehicle, vehicle } from '../../vehicle/vehicle';
import { FRAME_CLASS, FRAME_TYPE, Q_FRAME_CLASS, countMotorOutputs, frameParamNames, letter, motorLayout, motorOutputIndex } from '../../vehicle/frames';
import { FrameDiagram } from '../FrameDiagram';
import { ParamField, frameRebootPending, isChanged, valueOf } from '../edits';
import { IconWarn } from '../icons';
import { EscCalibration } from '../EscCal';

const PWM_TYPE: Record<number, string> = {
  0: 'Normal PWM', 1: 'OneShot', 2: 'OneShot125', 3: 'Brushed', 4: 'DShot150', 5: 'DShot300', 6: 'DShot600',
  7: 'DShot1200', 8: 'PWM range', 9: 'PWM angle',
};

export function Motors() {
  const [propsOff, setPropsOff] = useState(false);
  const [pct, setPct] = useState(7);
  const [secs, setSecs] = useState(2);
  const [msg, setMsg] = useState('');
  const p = (n: string) => vehicle.param(n);
  const names = frameParamNames(n => vehicle.params.value.has(n));
  // Follow the frame picked on the Frame tab straight away, even before it is saved
  const fv = (n: string) => valueOf(n);
  const layout = names ? motorLayout(fv(names.cls), fv(names.type)) : null;
  const motorCount = layout?.length ?? countMotorOutputs(p);
  const frameUnsaved = !!names && (isChanged(names.cls) || isChanged(names.type));
  const assigned = countMotorOutputs(fv);
  const servo = vehicle.servo.value;
  const outputOf = (motor: number) => {
    const idx = motorOutputIndex(p, motor);
    return idx >= 0 ? servo[idx] ?? 0 : 0;
  };
  const ready = propsOff && !vehicle.armed.value && vehicle.linkOk.value && !frameUnsaved;

  const test = async (order: number, count = 1) => {
    setMsg(count > 1 ? `Testing all ${count} motors in order` : `Testing motor ${letter(order)}`);
    const r = await vehicle.motorTest(order, pct, secs, count);
    setMsg(r === 0 ? (count > 1 ? 'Sequence started' : `Motor ${letter(order)} running ${secs} s at ${pct}%`) : `Motor test refused: ${Vehicle.resultText(r)}. Check the vehicle is disarmed and the safety switch is off.`);
  };

  const frameLabel = names
    ? `${(names.quadplane ? Q_FRAME_CLASS : FRAME_CLASS)[fv(names.cls) ?? -1] ?? 'Frame ?'} ${FRAME_TYPE[fv(names.type) ?? -1] ?? ''}`
    : 'Motor outputs';

  return (
    <>
      <div class="page-head">
        <div><h1>MOTORS</h1><div class="meta">{frameLabel} · {motorCount} motor outputs · test order A, B, C clockwise from the front right</div></div>
      </div>

      <div class={`alert ${ready ? 'info' : ''}`}>
        <IconWarn />
        <label class="row" style={{ gap: '10px', cursor: 'pointer' }}>
          <input type="checkbox" checked={propsOff} onChange={e => setPropsOff((e.target as HTMLInputElement).checked)} />
          <span><b>I have removed the propellers.</b> Motor tests only run while disarmed. Keep clear of the vehicle.</span>
        </label>
      </div>

      {frameUnsaved && (
        <div class="alert"><IconWarn /><span><b>Frame changed but not saved.</b> Press Save to FC, then reboot the flight controller. Motor test is off until then because the FC still runs the old layout.</span></div>
      )}
      {!frameUnsaved && frameRebootPending.value && (
        <div class="alert"><IconWarn /><span><b>Reboot the flight controller</b> (Setup tab or the save bar) before testing. ArduPilot builds the motor layout at boot, so until then the test follows the old frame.</span></div>
      )}
      {layout && assigned > 0 && assigned < layout.length && (
        <div class="alert"><IconWarn /><span>This frame has {layout.length} motors but only {assigned} outputs are set to a motor function. Assign the rest on the <a href="#frame">Frame tab</a>, save and reboot.</span></div>
      )}

      <div class="grid">
        <section class="panel" style={{ alignItems: 'center' }}>
          <div class="panel-head" style={{ alignSelf: 'stretch' }}><h2>Layout</h2><span class="muted" style={{ fontSize: '12px' }}>Click a motor to spin it</span></div>
          {layout ? <FrameDiagram layout={layout} size={320} canTest={ready} onTest={o => void test(o)} outputs={outputOf} label="Motor layout, nose up. Select a motor to test it." /> : (
            <div class="empty">No diagram for this frame. Use the buttons to test each output.</div>
          )}
          {msg && <p class="mono" role="status" style={{ alignSelf: 'stretch', color: 'var(--text-2)', margin: 0 }}>{msg}</p>}
          <p style={{ alignSelf: 'stretch' }}>Cyan spins clockwise, magenta counter clockwise, seen from above. Letters are the test order, M is the output.{layout && new Set(layout.map(m => `${m.x},${m.y}`)).size < layout.length ? " On coaxial frames each arm shows its top motor (solid) and bottom motor (dashed) side by side." : ""} Change the frame on the <a href="#frame">Frame tab</a>.</p>
        </section>

        <section class="panel">
          <h2>Test</h2>
          <label class="field" for="thr"><span>Throttle {pct}%</span>
            <input id="thr" type="range" min={3} max={30} value={pct} onInput={e => setPct(Number((e.target as HTMLInputElement).value))} /></label>
          <label class="field" for="dur"><span>Duration {secs} s</span>
            <input id="dur" type="range" min={1} max={5} value={secs} onInput={e => setSecs(Number((e.target as HTMLInputElement).value))} /></label>
          <div class="row">
            {Array.from({ length: motorCount }, (_, i) => (
              <button class="btn" type="button" disabled={!ready} onClick={() => void test(i + 1)}>Motor {letter(i + 1)}</button>
            ))}
          </div>
          <button class="btn primary" type="button" disabled={!ready || !motorCount} onClick={() => void test(1, motorCount)}>Test all in sequence</button>
          {msg && <p class="mono" style={{ color: 'var(--text-2)' }}>{msg}</p>}
          <h2 style={{ marginTop: '6px' }}>Outputs</h2>
          {Array.from({ length: Math.max(motorCount, 4) }, (_, i) => {
            const v = outputOf(i + 1);
            return (
              <div class="barrow">
                <span class="lbl">M{i + 1}</span>
                <span class="bar"><span style={{ width: `${v ? Math.max(0, Math.min(100, (v - 1000) / 10)) : 0}%` }} /></span>
                <span class="val">{v || '-'}</span>
              </div>
            );
          })}
        </section>
      </div>

      <section class="panel">
        <h2>Motor output settings</h2>
        <div class="form-grid">
          <ParamField name="MOT_PWM_TYPE" label="Output protocol" options={PWM_TYPE} />
          <ParamField name="MOT_SPIN_ARM" label="Spin when armed" help="0 to 1" />
          <ParamField name="MOT_SPIN_MIN" label="Spin minimum" help="0 to 1" />
          <ParamField name="MOT_SPIN_MAX" label="Spin maximum" help="0 to 1" />
          <ParamField name="MOT_THST_HOVER" label="Hover throttle" help="0 to 1" />
          <ParamField name="MOT_BAT_VOLT_MAX" label="Battery max" unit="V" />
          <ParamField name="MOT_BAT_VOLT_MIN" label="Battery min" unit="V" />
        </div>
      </section>

      <EscCalibration propsOff={propsOff} />
    </>
  );
}
