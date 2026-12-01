import { vehicle } from '../../vehicle/vehicle';
import { ParamField, valueOf } from '../edits';

const C_THR: Record<number, string> = {
  0: 'Disabled', 1: 'RTL', 2: 'Continue mission in Auto, else RTL', 3: 'Land', 4: 'SmartRTL, else RTL', 5: 'SmartRTL, else Land',
  6: 'Auto DO_LAND_START, else RTL', 7: 'Brake, else Land',
};
const C_GCS: Record<number, string> = {
  0: 'Disabled', 1: 'RTL', 2: 'RTL, continue mission in Auto', 3: 'SmartRTL, else RTL', 4: 'SmartRTL, else Land', 5: 'Land',
  6: 'Auto DO_LAND_START, else RTL', 7: 'Brake, else Land',
};
const C_BATT: Record<number, string> = {
  0: 'Warn only', 1: 'Land', 2: 'RTL', 3: 'SmartRTL, else RTL', 4: 'SmartRTL, else Land', 5: 'Terminate (disarm)',
  6: 'Auto DO_LAND_START, else RTL', 7: 'Brake, else Land',
};
const C_EKF: Record<number, string> = { 1: 'Land', 2: 'AltHold', 3: 'Land, even in Stabilize' };
const C_FENCE: Record<number, string> = {
  0: 'Report only', 1: 'RTL, else Land', 2: 'Land', 3: 'SmartRTL, else RTL, else Land', 4: 'Brake, else Land', 5: 'SmartRTL, else Land',
};
const ON_OFF: Record<number, string> = { 0: 'Disabled', 1: 'Enabled' };
const VOLT_SRC: Record<number, string> = { 0: 'Raw voltage', 1: 'Sag compensated' };
const P_THR: Record<number, string> = { 0: 'Disabled', 1: 'Enabled', 2: 'Enabled, no failsafe action' };
const P_SHORT: Record<number, string> = { 0: 'Circle, or keep Auto/Guided', 1: 'Circle', 2: 'FBWA glide', 3: 'Disabled', 4: 'FBWB' };
const P_LONG: Record<number, string> = { 0: 'Continue, or RTL', 1: 'RTL', 2: 'Glide', 3: 'Deploy parachute', 4: 'Auto' };

function Section({ title, children, note }: { title: string; children: preact.ComponentChildren; note?: string }) {
  return (
    <section class="panel">
      <h2>{title}</h2>
      <div class="form-grid">{children}</div>
      {note && <p>{note}</p>}
    </section>
  );
}

export function Failsafe() {
  const copter = vehicle.family.value === 'copter';
  const plane = vehicle.family.value === 'plane';
  const thrEnabled = (valueOf(copter ? 'FS_THR_ENABLE' : 'THR_FAILSAFE') ?? 0) !== 0;
  const fsThr = valueOf(copter ? 'FS_THR_VALUE' : 'THR_FS_VALUE');
  const rcMin = vehicle.param(`RC${vehicle.param('RCMAP_THROTTLE') ?? 3}_MIN`);
  const thrWarn = thrEnabled && fsThr !== undefined && rcMin !== undefined && fsThr >= rcMin - 10;
  const battLow = valueOf('BATT_LOW_VOLT');
  const battCrt = valueOf('BATT_CRT_VOLT');
  const battWarn = battLow !== undefined && battCrt !== undefined && battLow > 0 && battCrt > 0 && battCrt >= battLow;

  return (
    <>
      <div class="page-head">
        <div><h1>FAILSAFE</h1><div class="meta">What the vehicle does when it loses radio, battery, ground station or position. Only parameters present on this firmware are shown.</div></div>
      </div>
      {(thrWarn || battWarn) && (
        <div class="alert">
          <span>
            {thrWarn && <>Throttle failsafe PWM ({fsThr}) must be at least 10 below the throttle channel minimum ({rcMin}), or the failsafe can trigger on the ground. </>}
            {battWarn && <>Critical battery voltage must be lower than the low voltage.</>}
          </span>
        </div>
      )}
      <div class="grid">
        <Section title="Radio" note="ExpressLRS and CRSF receivers usually signal failsafe by stopping RC frames, which ArduPilot detects without a PWM threshold.">
          {copter && <ParamField name="FS_THR_ENABLE" label="Radio failsafe" options={C_THR} />}
          {copter && <ParamField name="FS_THR_VALUE" label="Throttle failsafe PWM" unit="µs" />}
          {plane && <ParamField name="THR_FAILSAFE" label="Radio failsafe" options={P_THR} />}
          {plane && <ParamField name="THR_FS_VALUE" label="Throttle failsafe PWM" unit="µs" />}
          {plane && <ParamField name="FS_SHORT_ACTN" label="Short failsafe action" options={P_SHORT} />}
          {plane && <ParamField name="FS_SHORT_TIMEOUT" label="Short failsafe after" unit="s" />}
          {plane && <ParamField name="FS_LONG_ACTN" label="Long failsafe action" options={P_LONG} />}
          {plane && <ParamField name="FS_LONG_TIMEOUT" label="Long failsafe after" unit="s" />}
        </Section>
        <Section title="Battery">
          <ParamField name="BATT_FS_LOW_ACT" label="Low battery action" options={copter ? C_BATT : undefined} />
          <ParamField name="BATT_LOW_VOLT" label="Low voltage" unit="V" />
          <ParamField name="BATT_LOW_MAH" label="Low remaining" unit="mAh" />
          <ParamField name="BATT_FS_CRT_ACT" label="Critical battery action" options={copter ? C_BATT : undefined} />
          <ParamField name="BATT_CRT_VOLT" label="Critical voltage" unit="V" />
          <ParamField name="BATT_CRT_MAH" label="Critical remaining" unit="mAh" />
          <ParamField name="BATT_FS_VOLTSRC" label="Voltage source" options={VOLT_SRC} />
          <ParamField name="BATT_LOW_TIMER" label="Below threshold for" unit="s" />
          <ParamField name="BATT_ARM_VOLT" label="Minimum arming voltage" unit="V" />
        </Section>
        <Section title="Ground station and EKF">
          {copter && <ParamField name="FS_GCS_ENABLE" label="GCS failsafe" options={C_GCS} />}
          {plane && <ParamField name="FS_GCS_ENABL" label="GCS failsafe" />}
          {copter && <ParamField name="FS_EKF_ACTION" label="EKF failsafe action" options={C_EKF} />}
          {copter && <ParamField name="FS_EKF_THRESH" label="EKF variance threshold" />}
          {copter && <ParamField name="FS_CRASH_CHECK" label="Crash check (disarm)" options={ON_OFF} />}
        </Section>
        <Section title="Geofence and return">
          <ParamField name="FENCE_ENABLE" label="Geofence" options={ON_OFF} />
          <ParamField name="FENCE_ACTION" label="Breach action" options={copter ? C_FENCE : undefined} />
          <ParamField name="FENCE_ALT_MAX" label="Max altitude" unit="m" />
          <ParamField name="FENCE_RADIUS" label="Max radius" unit="m" />
          {copter && <ParamField name="RTL_ALT" label="RTL altitude" unit="m" scale={100} />}
          {plane && <ParamField name="RTL_ALTITUDE" label="RTL altitude" unit="m" />}
          {copter && <ParamField name="LAND_SPEED" label="Final land speed" unit="cm/s" />}
        </Section>
      </div>
    </>
  );
}
