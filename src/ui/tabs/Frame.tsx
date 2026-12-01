import { vehicle } from '../../vehicle/vehicle';
import {
  FRAME_CLASS, FRAME_TYPE, FRAME_TYPE_NOTE, NON_MATRIX_NOTE, Q_FRAME_CLASS, countMotorOutputs, frameParamNames, frameTypes,
  motorFunction, motorLayout,
} from '../../vehicle/frames';
import { ARDUPILOT_REV } from '../../vehicle/frames.gen';
import { FrameDiagram } from '../FrameDiagram';
import { isChanged, stage, valueOf } from '../edits';
import { IconInfo, IconWarn } from '../icons';

const SERVO_FUNCTION: Record<number, string> = {
  [-1]: 'GPIO', 0: 'Disabled', 1: 'RC passthrough', 4: 'Aileron', 19: 'Elevator', 21: 'Rudder', 26: 'Ground steering',
  29: 'Landing gear', 33: 'Motor 1', 34: 'Motor 2', 35: 'Motor 3', 36: 'Motor 4', 37: 'Motor 5', 38: 'Motor 6',
  39: 'Motor 7', 40: 'Motor 8', 70: 'Throttle', 73: 'Throttle left', 74: 'Throttle right', 77: 'Elevon left',
  78: 'Elevon right', 79: 'V-tail left', 80: 'V-tail right', 82: 'Motor 9', 83: 'Motor 10', 84: 'Motor 11', 85: 'Motor 12',
  88: 'Winch', 120: 'NeoPixel 1', 121: 'NeoPixel 2', 129: 'ProfiLED 1', 130: 'ProfiLED 2',
};
for (let i = 1; i <= 16; i++) SERVO_FUNCTION[50 + i] = `RC input ${i}`;
for (let i = 1; i <= 16; i++) SERVO_FUNCTION[93 + i] = `Script ${i}`;

const MATRIX_CLASSES = [1, 2, 3, 4, 5, 12, 14];
const OTHER_COPTER = [7, 6, 8, 9, 10, 11, 13];
const OTHER_QUADPLANE = [7, 10];
const PREVIEW_TYPE: Record<number, number> = { 1: 1, 2: 1, 3: 1, 4: 1, 5: 10, 12: 1, 14: 1 };

function ClassCard({ cls, label, selected, onPick }: { cls: number; label: string; selected: boolean; onPick: () => void }) {
  const layout = motorLayout(cls, PREVIEW_TYPE[cls]);
  return (
    <button type="button" class={`pick${selected ? ' on' : ''}`} aria-pressed={selected} onClick={onPick}>
      <span class="pick-art">
        {layout ? <FrameDiagram layout={layout} size={96} compact label={`${label} layout`} /> : <span class="pick-none mono">{label.slice(0, 4).toUpperCase()}</span>}
      </span>
      <span class="pick-name">{label}</span>
      <span class="pick-sub mono">{layout ? `${layout.length} motors` : 'no matrix'}</span>
    </button>
  );
}

function TypeCard({ cls, type, selected, onPick }: { cls: number; type: number; selected: boolean; onPick: () => void }) {
  const layout = motorLayout(cls, type)!;
  return (
    <button type="button" class={`pick wide${selected ? ' on' : ''}`} aria-pressed={selected} onClick={onPick}>
      <span class="pick-art"><FrameDiagram layout={layout} size={120} compact label={`${FRAME_TYPE[type] ?? type} layout`} /></span>
      <span class="pick-name">{FRAME_TYPE[type] ?? `Type ${type}`}</span>
      <span class="pick-sub">{(type === 3 && cls !== 1 ? undefined : FRAME_TYPE_NOTE[type]) ?? `FRAME_TYPE ${type}`}</span>
    </button>
  );
}

function OutputCheck({ motors }: { motors: number }) {
  const p = (n: string) => valueOf(n);
  const assigned = countMotorOutputs(p);
  const outputs: number[] = [];
  for (let i = 1; i <= 16; i++) if (vehicle.params.value.has(`SERVO${i}_FUNCTION`)) outputs.push(i);
  const shown = outputs.slice(0, Math.max(8, motors + 2));
  const missing: number[] = [];
  for (let m = 1; m <= motors; m++) {
    if (!outputs.some(i => p(`SERVO${i}_FUNCTION`) === motorFunction(m))) missing.push(m);
  }
  const ok = !missing.length && assigned === motors;
  const assign = () => {
    for (let m = 1; m <= motors; m++) stage(`SERVO${m}_FUNCTION`, motorFunction(m));
    // Clear motor functions beyond the frame's motor count
    for (const i of outputs) {
      const f = p(`SERVO${i}_FUNCTION`)!;
      if (i > motors && ((f >= 33 && f <= 40) || (f >= 82 && f <= 85))) stage(`SERVO${i}_FUNCTION`, 0);
    }
  };
  return (
    <section class={`panel ${ok ? '' : 'warn'}`}>
      <div class="panel-head">
        <h2>Motor outputs</h2>
        <span class={`badge ${ok ? 'ok' : 'warn'}`}>{assigned} / {motors} ASSIGNED</span>
      </div>
      {!ok && (
        <div class="alert"><IconWarn /><span>
          {missing.length ? `Motor ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no output. ` : ''}
          {assigned > motors ? `${assigned - motors} extra motor output${assigned - motors === 1 ? '' : 's'} assigned. ` : ''}
          The standard wiring is motor 1 on output 1, motor 2 on output 2, and so on.
        </span></div>
      )}
      <div class="table-wrap">
        <table style={{ minWidth: '420px' }}>
          <thead><tr><th>Output</th><th>Function</th><th>Parameter</th></tr></thead>
          <tbody>
            {shown.map(i => {
              const name = `SERVO${i}_FUNCTION`;
              const f = p(name)!;
              const isMotor = (f >= 33 && f <= 40) || (f >= 82 && f <= 85);
              return (
                <tr class={isChanged(name) ? 'changed' : ''}>
                  <td class="mono">{i}</td>
                  <td style={{ color: isMotor ? 'var(--accent)' : undefined }}>{SERVO_FUNCTION[f] ?? `Function ${f}`}</td>
                  <td class="mono muted">{name} = {f}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!ok && motors > 0 && (
        <div class="row">
          <button class="btn outline" type="button" onClick={assign}>Assign motors 1 to {motors} to outputs 1 to {motors}</button>
          <span class="muted" style={{ fontSize: '12px' }}>Staged only. Check nothing else is wired to those outputs before saving.</span>
        </div>
      )}
    </section>
  );
}

export function Frame() {
  const names = frameParamNames(n => vehicle.params.value.has(n));
  const plane = vehicle.family.value === 'plane';

  if (!names) {
    return (
      <>
        <div class="page-head"><div><h1>FRAME</h1><div class="meta">Frame class and type</div></div></div>
        <section class="panel">
          {!vehicle.paramsLoaded.value ? <div class="empty">Waiting for parameters</div> : plane ? (
            <div class="alert info"><IconInfo /><span>This is a fixed wing without VTOL. Set <span class="mono">Q_ENABLE</span> to 1 and reboot to configure a quadplane frame here.</span></div>
          ) : <div class="empty">This vehicle has no frame parameters.</div>}
        </section>
      </>
    );
  }

  const cls = valueOf(names.cls) ?? 0;
  const type = valueOf(names.type) ?? 1;
  const classLabels = names.quadplane ? Q_FRAME_CLASS : FRAME_CLASS;
  const types = frameTypes(cls, plane);
  const layout = motorLayout(cls, type);
  const typeValid = !types.length || types.includes(type) || cls === 5;
  const changed = isChanged(names.cls) || isChanged(names.type);
  const others = names.quadplane ? OTHER_QUADPLANE : OTHER_COPTER;

  const pickClass = (c: number) => {
    stage(names.cls, c);
    const t = frameTypes(c, plane);
    if (t.length && !t.includes(valueOf(names.type) ?? -1)) stage(names.type, t.includes(1) ? 1 : t[0]);
  };

  return (
    <>
      <div class="page-head">
        <div>
          <h1>FRAME</h1>
          <div class="meta mono">
            {names.quadplane ? 'Quadplane · ' : ''}{classLabels[cls] ?? `Class ${cls}`}{types.length ? ` ${FRAME_TYPE[type] ?? type}` : ''}
            {layout ? ` · ${layout.length} motors` : ''}{changed ? ' · unsaved' : ''}
          </div>
        </div>
      </div>

      {changed && <div class="alert"><IconWarn /><span>Frame changes apply after a reboot. Then check motor order and direction on the <a href="#motors">Motors tab</a> with the props off.</span></div>}

      <div class="frame-layout">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}>
          <section class="panel">
            <h2>Class · {names.cls}</h2>
            <div class="pick-grid">
              {MATRIX_CLASSES.map(c => <ClassCard cls={c} label={classLabels[c]} selected={cls === c} onPick={() => pickClass(c)} />)}
              {others.map(c => <ClassCard cls={c} label={classLabels[c]} selected={cls === c} onPick={() => pickClass(c)} />)}
            </div>
          </section>

          {types.length > 0 && (
            <section class="panel">
              <h2>Type · {names.type}</h2>
              {!typeValid && <div class="alert bad"><IconWarn /><span>{FRAME_TYPE[type] ?? `Type ${type}`} is not valid for {classLabels[cls]}. ArduPilot will refuse to arm.</span></div>}
              <div class="pick-grid wide">
                {types.map(t => <TypeCard cls={cls} type={t} selected={t === type} onPick={() => stage(names.type, t)} />)}
              </div>
              {cls === 5 && <p>Y6 uses its default layout for any type other than Y6B and Y6F.</p>}
            </section>
          )}

          {!layout && NON_MATRIX_NOTE[cls] && (
            <div class="alert info"><IconInfo /><span>{NON_MATRIX_NOTE[cls]}</span></div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}>
          <section class="panel" style={{ alignItems: 'center' }}>
            <div class="panel-head" style={{ alignSelf: 'stretch' }}><h2>Selected layout</h2><span class="mono muted" style={{ fontSize: '11px' }}>nose up</span></div>
            {layout ? <FrameDiagram layout={layout} size={300} /> : <div class="empty">No motor matrix for this class.</div>}
            {layout && (
              <div class="row" style={{ alignSelf: 'stretch', justifyContent: 'center', fontSize: '12px', color: 'var(--text-2)', gap: '18px' }}>
                <span class="row" style={{ gap: '6px' }}><span class="dot" style={{ background: '#22e4f0' }} />CW</span>
                <span class="row" style={{ gap: '6px' }}><span class="dot" style={{ background: '#ff2bd6' }} />CCW</span>
                <span>Letter = test order · M = output{new Set(layout.map(m => `${m.x.toFixed(2)},${m.y.toFixed(2)}`)).size < layout.length ? ' · dashed = second motor on the arm' : ''}</span>
              </div>
            )}
          </section>
          {layout && <OutputCheck motors={layout.length} />}
        </div>
      </div>
      <p class="muted mono" style={{ fontSize: '11px', margin: 0 }}>Layouts generated from ArduPilot AP_MotorsMatrix.cpp ({ARDUPILOT_REV}).</p>
    </>
  );
}
