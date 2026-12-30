import { useState } from 'preact/hooks';
import { Vehicle, vehicle } from '../../vehicle/vehicle';
import { FIRMWARE_NAME, MAV_SEVERITY, MAV_TYPE_NAME, SENSOR_BITS } from '../../mavlink/enums';
import { FRAME_CLASS, FRAME_TYPE } from '../../vehicle/frames';
import { useEffect } from 'preact/hooks';
import { ConfirmButton, ParamField, downloadText, isChanged, saveVerb } from '../edits';
import { loadParamMeta, paramInfo, paramMeta } from '../../vehicle/paramMeta';
import { IconDownload, IconWarn } from '../icons';

function Attitude() {
  const a = vehicle.attitude.value;
  const vibe = vehicle.vibe.value;
  const vibeColor = (x: number) => (x > 30 ? 'var(--red)' : x > 15 ? 'var(--yellow)' : 'var(--green)');
  return (
    <section class="panel span-2" style={{ minHeight: '340px' }}>
      <div class="panel-head"><h2>Attitude</h2><span class="mono muted" style={{ fontSize: '12px' }}>{vehicle.vfr.value.alt.toFixed(1)} m rel</span></div>
      <div class="row" style={{ justifyContent: 'center', gap: '28px', flex: 1 }}>
        <svg role="img" aria-label={`Vehicle heading ${a.yaw.toFixed(0)} degrees`} viewBox="0 0 280 280" style={{ width: '260px', height: '260px' }}>
          <circle cx="140" cy="140" r="132" fill="none" stroke="#1e232d" />
          <circle cx="140" cy="140" r="96" fill="none" stroke="#1e232d" stroke-dasharray="3 5" />
          <text x="140" y="22" text-anchor="middle" fill="#6e7686" font-size="11">N</text>
          <text x="262" y="144" text-anchor="middle" fill="#6e7686" font-size="11">E</text>
          <text x="140" y="270" text-anchor="middle" fill="#6e7686" font-size="11">S</text>
          <text x="18" y="144" text-anchor="middle" fill="#6e7686" font-size="11">W</text>
          <g transform={`rotate(${a.yaw.toFixed(1)} 140 140)`}>
            <g transform={`translate(${(a.roll * 1.2).toFixed(1)} ${(-a.pitch * 1.2).toFixed(1)})`}>
              <line x1="84" y1="84" x2="196" y2="196" stroke="#3a4150" stroke-width="10" stroke-linecap="round" />
              <line x1="196" y1="84" x2="84" y2="196" stroke="#3a4150" stroke-width="10" stroke-linecap="round" />
              <circle cx="84" cy="84" r="32" fill="none" stroke="#22e4f0" stroke-opacity="0.55" stroke-width="2" />
              <circle cx="196" cy="84" r="32" fill="none" stroke="#ff2bd6" stroke-opacity="0.55" stroke-width="2" />
              <circle cx="84" cy="196" r="32" fill="none" stroke="#ff2bd6" stroke-opacity="0.55" stroke-width="2" />
              <circle cx="196" cy="196" r="32" fill="none" stroke="#22e4f0" stroke-opacity="0.55" stroke-width="2" />
              <rect x="116" y="112" width="48" height="56" rx="10" fill="#151923" stroke="#4a5263" stroke-width="2" />
              <path d="M140 96 l10 14 h-20z" fill="#ffe814" />
            </g>
          </g>
        </svg>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '12px', minWidth: '270px', flex: '1 1 270px', maxWidth: '420px' }}>
          <div class="stat"><span class="k">ROLL</span><span class="v">{a.roll.toFixed(1)}°</span></div>
          <div class="stat"><span class="k">PITCH</span><span class="v">{a.pitch.toFixed(1)}°</span></div>
          <div class="stat"><span class="k">HEADING</span><span class="v" style={{ color: 'var(--accent)' }}>{a.yaw.toFixed(0)}°</span></div>
          <div class="stat" style={{ gridColumn: 'span 3', gap: '10px' }}>
            <span class="k">VIBE (m/s²) · CLIP {vibe.clip.join(' / ')}</span>
            {(['x', 'y', 'z'] as const).map(k => (
              <div class="barrow" style={{ gridTemplateColumns: '20px 1fr 48px' }}>
                <span class="lbl">{k.toUpperCase()}</span>
                <span class="bar"><span style={{ width: `${Math.min(100, (vibe[k] / 60) * 100)}%`, background: vibeColor(vibe[k]) }} /></span>
                <span class="val">{vibe[k].toFixed(1)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Prearm() {
  const [busy, setBusy] = useState(false);
  const list = vehicle.prearm.value;
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Pre-arm checks</h2>
        <button class="btn small" type="button" disabled={busy} onClick={async () => { setBusy(true); await vehicle.runPrearmChecks(); setBusy(false); }}>Run checks</button>
      </div>
      {list.length ? list.map(p => (
        <div class="alert"><IconWarn /><div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <span class="mono" style={{ fontSize: '12px', color: '#fff3a6' }}>{p.text}</span>
          {/compass|mag/i.test(p.text) && <a href="#compass" style={{ fontSize: '12px', fontWeight: 600 }}>Open the Compass tab</a>}
          {/RC|throttle|radio/i.test(p.text) && <a href="#receiver" style={{ fontSize: '12px', fontWeight: 600 }}>Open the Receiver tab</a>}
        </div></div>
      )) : (
        <div class="list"><div><span class="dot ok" />No pre-arm failures reported in the last 40 s</div></div>
      )}
      <p>ArduPilot repeats pre-arm failures every 30 s while disarmed. Run checks asks for them now.</p>
    </section>
  );
}

function AccelCalModal() {
  const s = vehicle.accelCal.value;
  if (!s.active && !s.message) return null;
  const done = !s.active;
  return (
    <div class="modal-bg" role="dialog" aria-modal="true" aria-labelledby="accel-title">
      <div class="modal">
        <h2 id="accel-title">ACCELEROMETER CALIBRATION</h2>
        <div class={`alert ${done ? (/success/i.test(s.message) ? 'info' : 'bad') : 'info'}`}>
          <IconWarn /><span style={{ fontSize: '15px' }}>{s.message}</span>
        </div>
        {!done && s.position !== null && (
          <p class="muted" style={{ margin: 0 }}>Position {s.position} of 6. Place the vehicle, keep it still, then confirm.</p>
        )}
        <div class="row" style={{ justifyContent: 'flex-end' }}>
          {!done && <button class="btn" type="button" onClick={() => vehicle.cancelAccelCal()}>Close</button>}
          {!done && <button class="btn primary" type="button" disabled={s.position === null} onClick={() => vehicle.accelCalConfirm()}>It is in position</button>}
          {done && <button class="btn primary" type="button" onClick={() => { vehicle.accelCal.value = { active: false, position: null, message: '' }; }}>Done</button>}
        </div>
      </div>
    </div>
  );
}

// Fallback when the parameter docs are not loaded: the orientations used on most builds
const ORIENTATION: Record<number, string> = {
  0: 'None', 1: 'Yaw45', 2: 'Yaw90', 3: 'Yaw135', 4: 'Yaw180', 5: 'Yaw225', 6: 'Yaw270', 7: 'Yaw315',
  8: 'Roll180', 9: 'Roll180Yaw45', 10: 'Roll180Yaw90', 11: 'Roll180Yaw135', 12: 'Pitch180', 13: 'Roll180Yaw225',
  14: 'Roll180Yaw270', 15: 'Roll180Yaw315', 16: 'Roll90', 20: 'Roll270', 24: 'Pitch90', 25: 'Pitch270', 100: 'Custom 4.1 and older', 101: 'Custom 1', 102: 'Custom 2',
};

function BoardOrientation() {
  useEffect(() => { void loadParamMeta(); }, []);
  void paramMeta.value;
  if (!vehicle.params.value.has('AHRS_ORIENTATION')) return null;
  const values = paramInfo('AHRS_ORIENTATION', vehicle.family.value)?.values;
  const options = values?.length ? Object.fromEntries(values) : ORIENTATION;
  const a = vehicle.attitude.value;
  return (
    <section class="panel">
      <div class="panel-head"><h3>Board orientation</h3><span class={`badge ${isChanged('AHRS_ORIENTATION') ? 'warn' : 'na'}`}>{isChanged('AHRS_ORIENTATION') ? 'UNSAVED' : 'AHRS'}</span></div>
      <p>How the flight controller is mounted relative to the arrow pointing forward. Check: nose up should read positive pitch, right side down positive roll.</p>
      <ParamField name="AHRS_ORIENTATION" label="Orientation" options={options} />
      <p class="mono" style={{ margin: 0, color: 'var(--text-2)' }}>Now: roll {a.roll.toFixed(0)}° · pitch {a.pitch.toFixed(0)}° · heading {(((a.yaw % 360) + 360) % 360).toFixed(0)}°</p>
      <p style={{ margin: 0 }}>Save, reboot, then redo the accelerometer calibration and level.</p>
    </section>
  );
}

function Calibration() {
  const [levelMsg, setLevelMsg] = useState('');
  const [gyroMsg, setGyroMsg] = useState('');
  const [gyroBusy, setGyroBusy] = useState(false);
  const health = vehicle.sys.value.health;
  const magOk = (health & 0x04) !== 0 && (!(vehicle.sys.value.present & 0x80000) || (health & 0x80000) !== 0);
  const compassPrearm = vehicle.prearm.value.some(p => /compass|mag/i.test(p.text));
  const pwmType = vehicle.param('MOT_PWM_TYPE');
  const dshot = pwmType !== undefined && pwmType >= 4 && pwmType <= 7;
  const acc = vehicle.param('INS_ACCOFFS_X');
  const accDone = acc !== undefined && acc !== 0;
  return (
    <div class="grid cards">
      <section class="panel">
        <div class="panel-head"><h3>Accelerometer</h3><span class={`badge ${accDone ? 'ok' : 'warn'}`}>{accDone ? 'DONE' : 'REQUIRED'}</span></div>
        <p>6 position calibration of all IMUs.</p>
        <button class="btn" type="button" style={{ marginTop: 'auto' }} disabled={vehicle.armed.value} onClick={() => void vehicle.startAccelCal()}>{accDone ? 'Recalibrate' : 'Calibrate'}</button>
      </section>
      <section class={`panel ${compassPrearm || !magOk ? 'warn' : ''}`}>
        <div class="panel-head"><h3>Compass</h3><span class={`badge ${compassPrearm || !magOk ? 'warn' : 'ok'}`}>{compassPrearm || !magOk ? 'CHECK' : 'OK'}</span></div>
        <p>{compassPrearm ? 'Pre-arm reports a compass problem.' : 'Onboard calibration or MagFit from a flight log.'}</p>
        <a class="btn primary" href="#compass" style={{ marginTop: 'auto' }}>Compass tab</a>
      </section>
      <section class="panel">
        <div class="panel-head"><h3>Gyroscope</h3><span class="badge na">OFFSETS</span></div>
        <p>{gyroMsg || 'Measures gyro offsets. ArduPilot also does this at every boot, so keep the vehicle still while it powers up.'}</p>
        <button class="btn" type="button" style={{ marginTop: 'auto' }} disabled={vehicle.armed.value || gyroBusy}
          onClick={async () => {
            setGyroBusy(true); setGyroMsg('Calibrating, do not touch the vehicle');
            const r = await vehicle.gyroCal();
            setGyroMsg(r === 0 ? 'Gyro calibration complete' : `Gyro calibration failed: ${Vehicle.resultText(r)}. Keep it completely still and try again.`);
            setGyroBusy(false);
          }}>{gyroBusy ? 'Calibrating' : 'Calibrate gyro'}</button>
      </section>
      <BoardOrientation />
      <section class="panel">
        <div class="panel-head"><h3>Level horizon</h3><span class="badge na">AHRS TRIM</span></div>
        <p>{levelMsg || 'Sets AHRS trim with the airframe level.'}</p>
        <button class="btn" type="button" style={{ marginTop: 'auto' }} disabled={vehicle.armed.value}
          onClick={async () => { setLevelMsg('Levelling, keep it still'); const r = await vehicle.levelCal(); setLevelMsg(r === 0 ? 'Level set' : `Level failed: ${Vehicle.resultText(r)}`); }}>Set level</button>
      </section>
      <section class="panel">
        <div class="panel-head"><h3>ESC</h3><span class={`badge ${dshot ? 'na' : 'info'}`}>{dshot ? 'N/A' : 'PWM'}</span></div>
        <p>{dshot ? 'DShot selected, no range calibration needed.' : 'PWM ESCs: calibrate the throttle range, then check motor order.'}</p>
        <a class="btn" href="#motors" style={{ marginTop: 'auto' }}>Motors tab</a>
      </section>
    </div>
  );
}

function Sensors() {
  const s = vehicle.sys.value;
  return (
    <section class="panel">
      <h2>Sensors</h2>
      <div class="row">
        {SENSOR_BITS.filter(([bit]) => (s.present & bit) !== 0).map(([bit, name]) => {
          const enabled = (s.enabled & bit) !== 0;
          const healthy = (s.health & bit) !== 0;
          return <span class="sensor"><span class={`dot ${!enabled ? '' : healthy ? 'ok' : 'warn'}`} />{name}</span>;
        })}
        {!s.present && <span class="muted">Waiting for SYS_STATUS</span>}
      </div>
    </section>
  );
}

function Messages() {
  const msgs = vehicle.statusTexts.value.slice(-80).reverse();
  return (
    <section class="panel">
      <h2>Messages</h2>
      <div class="log" style={{ flexDirection: 'column' }}>
        {msgs.length ? msgs.map(m => (
          <div class={`sev-${m.severity}`}>{new Date(m.time).toLocaleTimeString()}  {MAV_SEVERITY[m.severity]?.slice(0, 4)}  {m.text}</div>
        )) : <div class="muted">No messages yet</div>}
      </div>
    </section>
  );
}

export function Setup() {
  const [rebooting, setRebooting] = useState(false);
  const fc = vehicle.param('FRAME_CLASS');
  const ft = vehicle.param('FRAME_TYPE');
  const family = vehicle.family.value;
  const frame = family === 'copter' && fc !== undefined
    ? `${FRAME_CLASS[fc] ?? 'Frame ' + fc}${ft !== undefined && fc !== 6 ? ' ' + (FRAME_TYPE[ft] ?? ft) : ''}`
    : MAV_TYPE_NAME[vehicle.mavType.value] ?? '';
  const meta = [`${FIRMWARE_NAME[family]} ${vehicle.version.value}`.trim(), frame, `SYSID ${vehicle.sysid.value}`].filter(Boolean).join(' · ');

  return (
    <>
      <div class="page-head">
        <div><h1>SETUP</h1><div class="meta mono">{meta}</div></div>
        <div class="row">
          <button class="btn" type="button" disabled={!vehicle.paramsLoaded.value}
            onClick={() => downloadText(`efrx-params-sysid${vehicle.sysid.value}-${new Date().toISOString().slice(0, 10)}.param`, vehicle.paramFileText())}>
            <IconDownload />{saveVerb('Backup params')}
          </button>
          <ConfirmButton label={rebooting ? 'Rebooting' : 'Reboot FC'} ask="Reboot the flight controller?" yes="Reboot"
            disabled={vehicle.armed.value || rebooting}
            onConfirm={async () => { setRebooting(true); await vehicle.reboot(); setRebooting(false); }} />
        </div>
      </div>
      <div class="grid">
        <Attitude />
        <Prearm />
      </div>
      <Calibration />
      <Sensors />
      <Messages />
      <AccelCalModal />
    </>
  );
}
