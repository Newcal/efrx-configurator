import { useState } from 'preact/hooks';
import { vehicle } from '../../vehicle/vehicle';
import type { GpsDetail } from '../../vehicle/vehicle';
import { GPS_FIX } from '../../mavlink/enums';
import { distanceM, rtcmTypeName } from '../../gnss/rtcm';
import { CASTER_PRESETS } from '../../gnss/ntrip';
import {
  baselineKm, corr, corrStats, correctionAge, correctionsActive, isDemoMode, loadMountpoints, mountpoints, settings,
  startNtrip, startSerial, stopCorrections, tableState,
} from '../../gnss/corrections';
import type { NtripSettings } from '../../gnss/corrections';
import { BitmaskField, ParamField, pickParam } from '../edits';
import { IconInfo, IconWarn } from '../icons';

const GPS_TYPE: Record<number, string> = {
  0: 'None', 1: 'Auto', 2: 'uBlox', 5: 'NMEA', 6: 'SiRF', 7: 'HIL', 8: 'SwiftNav', 9: 'DroneCAN', 10: 'Septentrio (SBF)',
  11: 'Trimble (GSOF)', 13: 'ERB', 14: 'MAVLink', 15: 'NovAtel', 16: 'Hemisphere NMEA', 17: 'uBlox moving baseline base',
  18: 'uBlox moving baseline rover', 19: 'MSP', 20: 'AllyStar', 21: 'External AHRS', 22: 'DroneCAN moving baseline base',
  23: 'DroneCAN moving baseline rover', 24: 'Unicore NMEA', 25: 'Unicore moving baseline NMEA', 26: 'Septentrio dual antenna (SBF)',
};
const GNSS_BITS = { 0: 'GPS', 1: 'SBAS', 2: 'Galileo', 3: 'BeiDou', 4: 'IMES', 5: 'QZSS', 6: 'GLONASS', 7: 'NavIC' };
const AUTO_CONFIG: Record<number, string> = { 0: 'Off', 1: 'Serial GPS', 2: 'Serial and DroneCAN', 3: 'Clear non-ArduPilot config (uBlox)' };
const INJECT_TO: Record<number, string> = { 0: 'First GPS', 1: 'Second GPS', 127: 'All GPS' };
const AUTO_SWITCH: Record<number, string> = { 0: 'Use primary', 1: 'Use best', 2: 'Blend', 4: 'Primary if 3D fix or better' };
const PRIMARY: Record<number, string> = { 0: 'First GPS', 1: 'Second GPS' };
const RATE: Record<number, string> = { 100: '10 Hz', 125: '8 Hz', 200: '5 Hz' };
const BAUDS = [115200, 57600, 38400, 230400, 460800, 9600];

function fixClass(fix: number): string {
  return fix >= 6 ? 'rtk-fixed' : fix === 5 ? 'rtk-float' : fix >= 3 ? 'weak' : 'none';
}

function Receiver({ i, g }: { i: number; g: GpsDetail | null }) {
  const rtk = vehicle.gpsRtk.value[i];
  if (!g) {
    return (
      <section class="panel">
        <div class="panel-head"><h2>GPS {i + 1}</h2><span class="badge na">NO DATA</span></div>
        <p>{i === 0 ? 'Waiting for GPS_RAW_INT.' : 'No second receiver reporting.'}</p>
      </section>
    );
  }
  return (
    <section class={`panel ${g.fix >= 6 ? 'good' : ''}`}>
      <div class="panel-head">
        <h2>GPS {i + 1}</h2>
        <span class={`fix-pill ${fixClass(g.fix)}`}><span class={`dot ${g.fix >= 6 ? 'ok' : g.fix === 5 ? 'info' : g.fix >= 3 ? 'warn' : 'bad'}`} />{GPS_FIX[g.fix] ?? `Fix ${g.fix}`}</span>
      </div>
      <div class="stats">
        <div class="stat"><span class="k">SATELLITES</span><span class="v">{g.sats}</span></div>
        <div class="stat"><span class="k">H ACCURACY</span><span class="v">{g.hAcc !== null ? accuracy(g.hAcc) : '-'}</span></div>
        <div class="stat"><span class="k">V ACCURACY</span><span class="v">{g.vAcc !== null ? accuracy(g.vAcc) : '-'}</span></div>
        <div class="stat"><span class="k">HDOP</span><span class="v">{g.eph ? g.eph.toFixed(2) : '-'}</span></div>
      </div>
      <dl class="kv">
        <dt>Position</dt><dd>{g.fix >= 2 ? `${g.lat.toFixed(7)}, ${g.lon.toFixed(7)}` : 'no fix'}</dd>
        <dt>Altitude MSL</dt><dd>{g.fix >= 3 ? `${g.alt.toFixed(2)} m` : '-'}</dd>
        {g.yaw !== null && <><dt>GPS yaw</dt><dd>{g.yaw.toFixed(1)}°</dd></>}
        {rtk && <><dt>RTK baseline</dt><dd>{Math.hypot(rtk.a, rtk.b, rtk.c).toFixed(3)} m · {rtk.nsats} sats · {rtk.hypotheses} hyp</dd></>}
      </dl>
    </section>
  );
}

function accuracy(m: number): preact.JSX.Element {
  return m < 1 ? <>{(m * 100).toFixed(1)}<small> cm</small></> : <>{m.toFixed(2)}<small> m</small></>;
}

function NtripForm() {
  const s = settings.value;
  const set = (patch: Partial<NtripSettings>) => { settings.value = { ...settings.value, ...patch }; };
  const active = correctionsActive.value;
  const demo = isDemoMode();
  const preset = CASTER_PRESETS.find(p => p.id === s.presetId);
  const g = vehicle.gpsDetail.value[0];
  const list = mountpoints.value
    .map(m => ({ ...m, km: g && g.fix >= 2 && (m.lat || m.lon) ? distanceM(g.lat, g.lon, m.lat, m.lon) / 1000 : null }))
    .sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9) || a.name.localeCompare(b.name));
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? list : list.slice(0, 8);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {demo ? (
        <div class="alert info"><IconInfo /><span>Demo vehicle: corrections come from a simulated caster in this page. With a real flight controller they go through the NTRIP bridge.</span></div>
      ) : (
        <label class="field" for="nt-preset">
          <span>Caster</span>
          <select id="nt-preset" value={s.presetId} disabled={active} onChange={e => {
            const p = CASTER_PRESETS.find(x => x.id === (e.target as HTMLSelectElement).value)!;
            set({ presetId: p.id, caster: p.host ? { host: p.host, port: p.port, tls: p.tls } : s.caster, version: p.version });
            mountpoints.value = [];
          }}>
            {CASTER_PRESETS.map(p => <option value={p.id}>{p.label}</option>)}
          </select>
          {preset && <span class="name" style={{ fontFamily: 'var(--sans)' }}>{preset.note}</span>}
        </label>
      )}
      {!demo && (
        <div class="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          <label class="field" for="nt-host" style={{ gridColumn: 'span 2' }}><span>Host</span>
            <input id="nt-host" type="text" value={s.caster.host} disabled={active} spellcheck={false} autocomplete="off"
              onChange={e => set({ caster: { ...s.caster, host: (e.target as HTMLInputElement).value.trim() }, presetId: 'custom' })} /></label>
          <label class="field" for="nt-port"><span>Port</span>
            <input id="nt-port" type="number" value={String(s.caster.port)} disabled={active}
              onChange={e => set({ caster: { ...s.caster, port: Number((e.target as HTMLInputElement).value) || 2101 } })} /></label>
          <label class="field" for="nt-ver"><span>NTRIP</span>
            <select id="nt-ver" value={String(s.version)} disabled={active} onChange={e => set({ version: Number((e.target as HTMLSelectElement).value) as 1 | 2 })}>
              <option value="2">Version 2</option><option value="1">Version 1</option>
            </select></label>
          <label class="field" for="nt-user"><span>Username</span>
            <input id="nt-user" type="text" value={s.username} disabled={active} autocomplete="username" spellcheck={false}
              onChange={e => set({ username: (e.target as HTMLInputElement).value })} /></label>
          <label class="field" for="nt-pass"><span>Password</span>
            <input id="nt-pass" type="password" value={s.password} disabled={active} autocomplete="current-password"
              onChange={e => set({ password: (e.target as HTMLInputElement).value })} /></label>
        </div>
      )}
      {!demo && (
        <div class="row" style={{ gap: '8px 18px', fontSize: '13px', color: 'var(--text-2)' }}>
          <label class="row" style={{ gap: '6px' }}><input type="checkbox" checked={s.caster.tls} disabled={active} onChange={e => set({ caster: { ...s.caster, tls: (e.target as HTMLInputElement).checked } })} />TLS</label>
          <label class="row" style={{ gap: '6px' }}><input type="checkbox" checked={s.rememberPassword} onChange={e => set({ rememberPassword: (e.target as HTMLInputElement).checked })} />Remember password on this computer</label>
        </div>
      )}

      <div class="row" style={{ alignItems: 'flex-end' }}>
        <label class="field" for="nt-mount" style={{ flex: '1 1 200px' }}><span>Mountpoint</span>
          <input id="nt-mount" type="text" value={s.mountpoint} disabled={active} spellcheck={false} autocomplete="off" placeholder={demo ? 'DEMO_FREO' : 'Pick from the list or type it'}
            onChange={e => set({ mountpoint: (e.target as HTMLInputElement).value.trim() })} /></label>
        <button class="btn" type="button" disabled={active || tableState.value.loading || (!demo && !s.caster.host)} onClick={() => void loadMountpoints()}>
          {tableState.value.loading ? 'Loading' : 'Load mountpoints'}
        </button>
      </div>
      {tableState.value.error && <div class="alert bad"><IconWarn /><span>{tableState.value.error}</span></div>}
      {list.length > 0 && (
        <div class="table-wrap" style={{ maxHeight: '260px', overflowY: 'auto', border: '1px solid var(--line)', borderRadius: '8px' }}>
          <table style={{ minWidth: '480px' }}>
            <thead><tr><th>Mountpoint</th><th>Location</th><th>Systems</th><th>Distance</th><th /></tr></thead>
            <tbody>
              {shown.map(m => (
                <tr class={m.name === s.mountpoint ? 'changed' : ''}>
                  <td class="mono">{m.name}</td>
                  <td>{m.identifier}</td>
                  <td class="mono muted">{m.navSystem}</td>
                  <td class="mono">{m.nmea ? 'VRS' : m.km !== null ? `${m.km.toFixed(1)} km` : '-'}</td>
                  <td><button class="btn small" type="button" disabled={active} onClick={() => set({ mountpoint: m.name })}>Use</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length > 8 && !showAll && <div style={{ padding: '8px' }}><button class="btn small" type="button" onClick={() => setShowAll(true)}>Show all {list.length}</button></div>}
        </div>
      )}

      <div class="row" style={{ gap: '8px 18px', fontSize: '13px', color: 'var(--text-2)' }}>
        <label class="row" style={{ gap: '6px' }}><input type="checkbox" checked={s.sendGga} disabled={active} onChange={e => set({ sendGga: (e.target as HTMLInputElement).checked })} />Send vehicle position (GGA) for VRS and nearest base</label>
      </div>
      {!demo && (
        <label class="field" for="nt-bridge"><span>NTRIP bridge</span>
          <input id="nt-bridge" type="text" class="mono" value={s.bridgeUrl} disabled={active} spellcheck={false}
            onChange={e => set({ bridgeUrl: (e.target as HTMLInputElement).value.trim() })} />
          <span class="name" style={{ fontFamily: 'var(--sans)' }}>Browsers cannot open TCP connections, so the caster connection goes through ntrip_bridge.py running on this computer.</span>
        </label>
      )}
      <div class="row">
        {active
          ? <button class="btn danger" type="button" onClick={stopCorrections}>Stop corrections</button>
          : <button class="btn primary" type="button" disabled={!s.mountpoint || !vehicle.linkOk.value} onClick={startNtrip}>Start corrections</button>}
        {!vehicle.linkOk.value && <span class="muted" style={{ fontSize: '12px' }}>Needs a live vehicle link</span>}
      </div>
    </div>
  );
}

function SerialForm() {
  const [baud, setBaud] = useState(115200);
  const active = correctionsActive.value;
  const serialOk = typeof navigator !== 'undefined' && 'serial' in navigator;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <p>Plug a base receiver or a correction radio into this computer. EFRX reads its RTCM 3 output and forwards it to the vehicle. Other data on the port (NMEA, UBX) is ignored.</p>
      {!serialOk && <div class="alert"><IconWarn /><span>This browser has no Web Serial.</span></div>}
      <label class="field" for="base-baud" style={{ maxWidth: '240px' }}><span>Baud rate</span>
        <select id="base-baud" value={String(baud)} disabled={active} onChange={e => setBaud(Number((e.target as HTMLSelectElement).value))}>
          {BAUDS.map(b => <option value={String(b)}>{b}</option>)}
        </select></label>
      <div class="row">
        {active
          ? <button class="btn danger" type="button" onClick={stopCorrections}>Stop corrections</button>
          : <button class="btn primary" type="button" disabled={!serialOk || !vehicle.linkOk.value} onClick={() => void startSerial(baud)}>Choose base port</button>}
      </div>
    </div>
  );
}

function StreamPanel() {
  const c = corr.value;
  const st = corrStats.value;
  const age = correctionAge.value;
  const km = baselineKm.value;
  const types = Object.entries(st.types).map(([t, n]) => [Number(t), n] as [number, number]).sort((a, b) => a[0] - b[0]);
  const stateBadge = c.state === 'streaming' ? (age !== null && age > 5 ? 'warn' : 'ok') : c.state === 'error' ? 'warn' : c.state === 'idle' ? 'na' : 'info';
  return (
    <section class="panel">
      <div class="panel-head">
        <h2>Correction stream</h2>
        <span class={`badge ${stateBadge}`}>{c.state.toUpperCase()}</span>
      </div>
      {c.label && <div class="mono muted" style={{ fontSize: '12px' }}>{c.label}</div>}
      {c.message && c.state !== 'streaming' && <div class={`alert ${c.state === 'error' ? 'bad' : 'info'}`}><IconInfo /><span>{c.message}</span></div>}
      <div class="stats">
        <div class="stat"><span class="k">AGE</span><span class="v" style={{ color: age !== null && age > 5 ? 'var(--yellow)' : undefined }}>{age === null ? '-' : age.toFixed(1)}<small> s</small></span></div>
        <div class="stat"><span class="k">RATE</span><span class="v">{(st.rate / 1024).toFixed(2)}<small> kB/s</small></span></div>
        <div class="stat"><span class="k">FRAMES</span><span class="v">{st.frames}</span></div>
        <div class="stat"><span class="k">TO VEHICLE</span><span class="v">{st.packets}<small> pkts</small></span></div>
      </div>
      <dl class="kv">
        <dt>Base station</dt>
        <dd>{st.base ? `ID ${st.base.station} · ${st.base.lat.toFixed(6)}, ${st.base.lon.toFixed(6)} · ${st.base.height.toFixed(1)} m` : 'waiting for 1005/1006'}</dd>
        <dt>Baseline</dt>
        <dd style={{ color: km !== null && km > 30 ? 'var(--yellow)' : undefined }}>{km === null ? '-' : `${km.toFixed(2)} km${km > 30 ? ' · long baseline, expect float or slow fix' : ''}`}</dd>
        <dt>CRC errors</dt><dd>{st.crcErrors}</dd>
        <dt>GGA sent</dt><dd>{st.ggaSent}{st.lastGgaAt ? ` · ${Math.round((Date.now() - st.lastGgaAt) / 1000)} s ago` : ''}</dd>
      </dl>
      {st.systems.length > 0 && <div class="chips-inline">{st.systems.map(s => <span>{s}</span>)}</div>}
      {types.length > 0 && (
        <div class="table-wrap">
          <table>
            <thead><tr><th>RTCM</th><th>Content</th><th style={{ textAlign: 'right' }}>Count</th></tr></thead>
            <tbody>{types.map(([t, n]) => <tr><td class="mono">{t}</td><td>{rtcmTypeName(t)}</td><td class="mono" style={{ textAlign: 'right' }}>{n}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function BridgeHelp() {
  const cmd = 'python3 ntrip_bridge.py';
  const [copied, setCopied] = useState(false);
  return (
    <section class="panel">
      <h2>NTRIP bridge</h2>
      <p>Run the bridge on the same computer as this app. It needs only Python 3 and opens nothing to the network beyond this computer.</p>
      <div class="row" style={{ gap: '8px' }}>
        <code class="mono" style={{ padding: '10px 12px', background: 'var(--bg-bar)', border: '1px solid var(--line)', borderRadius: '8px', flex: '1 1 200px', minWidth: 0, overflowX: 'auto' }}>{cmd}</code>
        <button class="btn small" type="button" onClick={() => {
          navigator.clipboard?.writeText(cmd).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => undefined);
        }}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <p>It listens on <span class="mono">ws://localhost:2102</span>. Chrome may ask once to allow access to devices on your local network.</p>
    </section>
  );
}

export function Rtk() {
  const [source, setSource] = useState<'ntrip' | 'serial'>(corr.value.kind);
  const g = vehicle.gpsDetail.value;
  const active = correctionsActive.value;
  const gps1Type = pickParam('GPS1_TYPE', 'GPS_TYPE');
  const gps2Type = pickParam('GPS2_TYPE', 'GPS_TYPE2');
  const gnss = pickParam('GPS1_GNSS_MODE', 'GPS_GNSS_MODE');
  const rate = pickParam('GPS1_RATE_MS', 'GPS_RATE_MS');
  const pos = (a: string) => pickParam(`GPS1_POS_${a}`, `GPS_POS1_${a}`);
  const injectTo = vehicle.param('GPS_INJECT_TO');
  const twoGps = (vehicle.param(gps2Type ?? '') ?? 0) !== 0;

  return (
    <>
      <div class="page-head">
        <div><h1>RTK <em>GPS</em></h1><div class="meta">Receiver status, GPS setup and RTCM corrections from an NTRIP caster or a local base.</div></div>
        <div class="row">
          {g[0] && <span class={`fix-pill ${fixClass(g[0].fix)}`}>GPS1 {GPS_FIX[g[0].fix]}</span>}
          {g[1] && <span class={`fix-pill ${fixClass(g[1].fix)}`}>GPS2 {GPS_FIX[g[1].fix]}</span>}
        </div>
      </div>

      {twoGps && injectTo === 0 && (
        <div class="alert"><IconWarn /><span>Two GPS are configured but corrections only go to the first. Set Send corrections to to All GPS below.</span></div>
      )}

      <div class="grid">
        <Receiver i={0} g={g[0]} />
        {(g[1] || twoGps) && <Receiver i={1} g={g[1]} />}
      </div>

      <div class="grid">
        <section class="panel">
          <div class="panel-head">
            <h2>Corrections source</h2>
            <div class="seg" role="group" aria-label="Correction source">
              <button type="button" aria-pressed={source === 'ntrip'} disabled={active && source !== 'ntrip'} onClick={() => setSource('ntrip')}>NTRIP caster</button>
              <button type="button" aria-pressed={source === 'serial'} disabled={active && source !== 'serial'} onClick={() => setSource('serial')}>Base on USB</button>
            </div>
          </div>
          {source === 'ntrip' ? <NtripForm /> : <SerialForm />}
        </section>
        <StreamPanel />
      </div>

      <section class="panel">
        <h2>GPS setup</h2>
        <div class="form-grid">
          {gps1Type && <ParamField name={gps1Type} label="GPS 1 type" options={GPS_TYPE} />}
          {gps2Type && <ParamField name={gps2Type} label="GPS 2 type" options={GPS_TYPE} />}
          <ParamField name="GPS_AUTO_CONFIG" label="Auto configure" options={AUTO_CONFIG} />
          <ParamField name="GPS_INJECT_TO" label="Send corrections to" options={INJECT_TO} />
          <ParamField name="GPS_AUTO_SWITCH" label="With two GPS" options={AUTO_SWITCH} />
          <ParamField name="GPS_PRIMARY" label="Primary GPS" options={PRIMARY} />
          {rate && <ParamField name={rate} label="GPS 1 update rate" options={RATE} />}
          {pos('X') && <ParamField name={pos('X')!} label="Antenna X, forward" unit="m" />}
          {pos('Y') && <ParamField name={pos('Y')!} label="Antenna Y, right" unit="m" />}
          {pos('Z') && <ParamField name={pos('Z')!} label="Antenna Z, down" unit="m" />}
        </div>
        <BitmaskField name={gnss} label="Constellations (0 = receiver default)" bits={GNSS_BITS} />
        <p>Antenna offsets are measured from the centre of gravity. The EKF uses them to move the GPS position to the vehicle's centre, so measure them carefully for RTK.</p>
      </section>

      {!isDemoMode() && source === 'ntrip' && <BridgeHelp />}
    </>
  );
}
