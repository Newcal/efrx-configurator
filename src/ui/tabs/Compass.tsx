import { useState } from 'preact/hooks';
import { Vehicle, vehicle } from '../../vehicle/vehicle';
import { checkMagFitLog, parseDataFlash } from '../../vehicle/dataflash';
import type { MagFitCheck } from '../../vehicle/dataflash';
import { ParamField, isChanged, stage, valueOf } from '../edits';
import { IconInfo, IconUpload, IconWarn } from '../icons';

const BUS = ['Unknown', 'I2C', 'SPI', 'DroneCAN', 'SITL', 'MSP', 'Serial', 'QSPI'];
const MAG_DEVTYPE: Record<number, string> = {
  0x01: 'HMC5883 (old)', 0x02: 'LSM303D', 0x04: 'AK8963', 0x05: 'BMM150', 0x06: 'LSM9DS1', 0x07: 'HMC5883', 0x08: 'LIS3MDL',
  0x09: 'AK09916', 0x0a: 'IST8310', 0x0b: 'ICM20948', 0x0c: 'MMC3416', 0x0d: 'QMC5883L', 0x0e: 'MAG3110', 0x0f: 'SITL',
  0x10: 'IST8308', 0x11: 'RM3100', 0x12: 'RM3100', 0x13: 'MMC5883', 0x14: 'AK09918', 0x15: 'AK09915', 0x16: 'QMC5883P',
  0x17: 'BMM350', 0x18: 'IIS2MDC',
};
const ROTATION: Record<number, string> = {
  0: 'None', 1: 'Yaw 45', 2: 'Yaw 90', 3: 'Yaw 135', 4: 'Yaw 180', 5: 'Yaw 225', 6: 'Yaw 270', 7: 'Yaw 315', 8: 'Roll 180',
  9: 'Roll 180 Yaw 45', 10: 'Roll 180 Yaw 90', 11: 'Roll 180 Yaw 135', 12: 'Pitch 180', 13: 'Roll 180 Yaw 225',
  14: 'Roll 180 Yaw 270', 15: 'Roll 180 Yaw 315', 16: 'Roll 90', 17: 'Roll 90 Yaw 45', 18: 'Roll 90 Yaw 90',
  19: 'Roll 90 Yaw 135', 20: 'Roll 270', 21: 'Roll 270 Yaw 45', 22: 'Roll 270 Yaw 90', 23: 'Roll 270 Yaw 135',
  24: 'Pitch 90', 25: 'Pitch 270', 100: 'Custom 1', 101: 'Custom 2',
};
const ON_OFF: Record<number, string> = { 0: 'No', 1: 'Yes' };

export function describeDevId(id: number): { name: string; bus: string } {
  if (!id) return { name: 'Not detected', bus: '' };
  const busType = id & 0x07;
  const busNum = (id >> 3) & 0x1f;
  const address = (id >> 8) & 0xff;
  const devtype = (id >> 16) & 0xff;
  const bus = `${BUS[busType] ?? 'Bus ' + busType}${busType === 3 ? ` node ${address}` : ` ${busNum}`}`;
  return { name: busType === 3 ? 'DroneCAN compass' : MAG_DEVTYPE[devtype] ?? `Type 0x${devtype.toString(16)}`, bus };
}


/** Why ArduPilot refused DO_START_MAG_CAL: the usual causes, checked from the parameters and the FC's messages. */
function magCalHint(since: number): string {
  const sfx = ['', '2', '3'];
  const detected = sfx.filter(x => (vehicle.param(`COMPASS_DEV_ID${x}`) ?? 0) !== 0);
  const used = detected.filter(x => (vehicle.param(x ? `COMPASS_USE${x}` : 'COMPASS_USE') ?? 1) !== 0);
  const said = vehicle.statusTexts.value.find(t => t.time >= since - 1000 && /mag|compass|cal/i.test(t.text));
  if (vehicle.param('COMPASS_ENABLE') === 0) return 'Compasses are disabled: set COMPASS_ENABLE to 1, save and reboot.';
  if (!detected.length) return 'No compass detected. Many flight controllers (for example the CoreWing F405 Wing V2) have no compass on the board: connect an external compass, usually in the GPS module, to the I2C (SDA/SCL) pads, then reboot.';
  if (!used.length) return 'No compass is set to Use: tick Use for at least one compass below, save, then start again.';
  if (said) return `The flight controller says: ${said.text}`;
  return 'Check the compass shows in the table below and is healthy on the Setup tab (MAG), then try again after a reboot.';
}

const suffix = (slot: number) => (slot === 1 ? '' : String(slot));

function CompassTable() {
  const slots = [1, 2, 3].filter(s => (vehicle.param(`COMPASS_DEV_ID${suffix(s)}`) ?? 0) !== 0);
  if (!slots.length) return <div class="empty">{vehicle.paramsLoaded.value ? 'No compasses detected.' : 'Waiting for parameters'}</div>;
  const ext = (s: number) => (s === 1 ? 'COMPASS_EXTERNAL' : `COMPASS_EXTERN${s}`);
  const sel = (name: string, options: Record<number, string>) => {
    const v = valueOf(name);
    if (v === undefined) return <span class="muted">n/a</span>;
    return (
      <span class={isChanged(name) ? 'changed' : ''}>
        <select aria-label={name} value={String(v)} onChange={e => stage(name, Number((e.target as HTMLSelectElement).value))}>
          {!(v in options) && <option value={String(v)}>{v}</option>}
          {Object.entries(options).map(([k, t]) => <option value={k}>{t}</option>)}
        </select>
      </span>
    );
  };
  return (
    <div class="table-wrap">
      <table style={{ minWidth: '760px' }}>
        <thead><tr><th>#</th><th>Sensor</th><th>Bus</th><th>Use</th><th>External</th><th>Orientation</th><th>Offsets X / Y / Z</th></tr></thead>
        <tbody>
          {slots.map(s => {
            const d = describeDevId(vehicle.param(`COMPASS_DEV_ID${suffix(s)}`) ?? 0);
            const ofs = ['X', 'Y', 'Z'].map(a => vehicle.param(`COMPASS_OFS${suffix(s)}_${a}`) ?? 0);
            const high = ofs.some(o => Math.abs(o) > 600);
            return (
              <tr>
                <td class="mono">{s}</td>
                <td>{d.name}</td>
                <td class="mono muted">{d.bus}</td>
                <td style={{ width: '90px' }}>{sel(`COMPASS_USE${suffix(s)}`, ON_OFF)}</td>
                <td style={{ width: '130px' }}>{sel(ext(s), { 0: 'Internal', 1: 'External', 2: 'Forced' })}</td>
                <td style={{ minWidth: '170px' }}>{sel(`COMPASS_ORIENT${suffix(s)}`, ROTATION)}</td>
                <td class="mono" style={{ color: high ? 'var(--yellow)' : undefined }}>{ofs.map(o => o.toFixed(0)).join(' / ')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OnboardCal() {
  const s = vehicle.magCal.value;
  const [msg, setMsg] = useState('');
  const ids = Object.keys(s.progress).map(Number);
  const anyOk = ids.some(id => s.status[id] === 'Success');
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Onboard calibration</h2>
        {s.active
          ? <button class="btn small" type="button" onClick={() => void vehicle.cancelMagCal()}>Cancel</button>
          : <button class="btn small primary" type="button" disabled={vehicle.armed.value} onClick={async () => { setMsg(''); const t0 = Date.now(); const r = await vehicle.startMagCal(); if (r !== 0) setMsg(`Could not start: ${Vehicle.resultText(r)}. ${magCalHint(t0)}`); }}>Start</button>}
      </div>
      <p>Rotate the vehicle slowly through every orientation until each bar fills. Results save automatically.</p>
      {ids.map(id => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div class="row" style={{ justifyContent: 'space-between', fontSize: '12px' }}>
            <span class="mono">Compass {id + 1}</span>
            <span class="mono" style={{ color: s.status[id] === 'Success' ? 'var(--green)' : /Fail|Bad/.test(s.status[id] ?? '') ? 'var(--red)' : 'var(--muted)' }}>
              {s.status[id]}{s.fitness[id] !== undefined ? ` · fitness ${s.fitness[id].toFixed(1)}` : ''}
            </span>
          </div>
          <div class="bar tall"><span style={{ width: `${s.progress[id] ?? 0}%` }} /></div>
        </div>
      ))}
      {msg && <div class="alert bad"><IconWarn /><span>{msg}</span></div>}
      {s.finished && anyOk && (
        <div class="alert info"><IconInfo /><span>Calibration saved. Reboot the flight controller to apply it, then reload parameters.</span></div>
      )}
      {s.finished && anyOk && <button class="btn" type="button" onClick={() => void vehicle.reboot()}>Reboot FC</button>}
    </section>
  );
}

function MagFit() {
  const [check, setCheck] = useState<MagFitCheck | null>(null);
  const [file, setFile] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async (f: File) => {
    setBusy(true); setError(''); setCheck(null); setFile(`${f.name} · ${(f.size / 1e6).toFixed(1)} MB`);
    try {
      const log = parseDataFlash(await f.arrayBuffer(), ['ATT', 'CTUN', 'MAG', 'BAT']);
      setCheck(checkMagFitLog(log));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section class="panel good">
      <div class="panel-head"><h2>MagFit from a flight log</h2><span class="badge info">BETA</span></div>
      <p>Load a dataflash log (.BIN) from a MagFit flight. This build checks the log has what a good fit needs. The fitter that writes COMPASS_OFS, DIA, ODI and MOT is the next build.</p>
      <label class="btn" style={{ alignSelf: 'flex-start' }}>
        <IconUpload />{busy ? 'Reading log' : 'Open .BIN log'}
        <input type="file" accept=".bin,.BIN" class="hidden" onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void load(f); }} />
      </label>
      {file && <span class="mono muted" style={{ fontSize: '12px' }}>{file}</span>}
      {error && <div class="alert bad"><IconWarn /><span>{error}</span></div>}
      {check && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px' }}>
            <div class="stat"><span class="k">AIRBORNE</span><span class="v">{(check.airborneS / 60).toFixed(1)} <small>min</small></span></div>
            <div class="stat"><span class="k">YAW COVERAGE</span><span class="v">{check.yawSectors}<small>/12</small></span></div>
            <div class="stat"><span class="k">THROTTLE SPAN</span><span class="v">{check.throttleSpan.toFixed(2)}</span></div>
            <div class="stat"><span class="k">COMPASSES</span><span class="v">{check.compasses.length}</span></div>
          </div>
          {check.issues.length ? check.issues.map(i => <div class="alert"><IconWarn /><span>{i}</span></div>)
            : <div class="alert info"><IconInfo /><span>Log looks good for a MagFit.</span></div>}
        </>
      )}
    </section>
  );
}

export function Compass() {
  return (
    <>
      <div class="page-head">
        <div><h1>COMPASS <em>MAGFIT</em></h1><div class="meta">Compass devices, onboard calibration and in-flight fit.</div></div>
      </div>
      <section class="panel">
        <h2>Compasses</h2>
        <CompassTable />
        <div class="form-grid">
          <ParamField name="COMPASS_MOTCT" label="Motor compensation" options={{ 0: 'Disabled', 1: 'Throttle', 2: 'Current' }} />
          <ParamField name="COMPASS_LEARN" label="Learn offsets in flight" options={{ 0: 'Disabled', 2: 'EKF learning', 3: 'In flight calibration' }} />
          <ParamField name="COMPASS_AUTODEC" label="Auto declination" options={ON_OFF} />
        </div>
      </section>
      <div class="grid">
        <OnboardCal />
        <MagFit />
      </div>
    </>
  );
}
