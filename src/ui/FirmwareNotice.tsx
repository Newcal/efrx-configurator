// On connect, tells the user when the vehicle runs older firmware than the latest stable (like QGroundControl).
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { vehicle } from '../vehicle/vehicle';
import { compareVersions, latestStable, loadMirror, mirror } from '../firmware/mirror';
import { defaultVehicle, detectedBoardId, prepareUpdate } from './tabs/Firmware';
import { boardLabel } from '../firmware/apj';

const NOTES: Record<string, string> = {
  Copter: 'https://github.com/ArduPilot/ardupilot/blob/master/ArduCopter/ReleaseNotes.txt',
  Heli: 'https://github.com/ArduPilot/ardupilot/blob/master/ArduCopter/ReleaseNotes.txt',
  Plane: 'https://github.com/ArduPilot/ardupilot/blob/master/ArduPlane/ReleaseNotes.txt',
  Rover: 'https://github.com/ArduPilot/ardupilot/blob/master/Rover/ReleaseNotes.txt',
  Sub: 'https://github.com/ArduPilot/ardupilot/blob/master/ArduSub/ReleaseNotes.txt',
};

/** Shown once per connection. */
const shownFor = signal('');

function skipKey(vehicleType: string, version: string) { return `efrx-fw-skip-${vehicleType}-${version}`; }

export function FirmwareNotice({ go }: { go: (tab: string) => void }) {
  const [skip, setSkip] = useState(false);
  const version = vehicle.version.value;
  const connected = vehicle.connected.value;
  useEffect(() => { if (connected) void loadMirror(); }, [connected]);
  if (!connected || !version || !mirror.value) return null;

  const vt = defaultVehicle();
  const id = detectedBoardId();
  const latest = latestStable(vt, id || undefined);
  if (!latest || compareVersions(version, latest.version) >= 0) return null;
  const session = `${vehicle.sysid.value}-${version}-${latest.version}`;
  if (shownFor.value === session) return null;
  try { if (localStorage.getItem(skipKey(vt, latest.version))) return null; } catch { /* storage blocked */ }

  const close = () => {
    if (skip) { try { localStorage.setItem(skipKey(vt, latest.version), '1'); } catch { /* storage blocked */ } }
    shownFor.value = session;
  };
  const name = vt === 'Heli' ? 'Copter (heli)' : vt;
  return (
    <div class="modal-bg" role="dialog" aria-modal="true" aria-labelledby="fwn-title">
      <div class="modal">
        <h2 id="fwn-title">Firmware update available</h2>
        <p style={{ margin: 0 }}>
          This vehicle runs <b class="mono">{version}</b>. The latest stable ArduPilot {name} is <b class="mono">V{latest.version}</b>
          {id ? ` (${boardLabel(id)})` : ''}.
        </p>
        <p class="muted" style={{ margin: 0, fontSize: '13px' }}>
          Parameters are kept across updates. Read the release notes before flying a new major version, and save a parameter backup first.
        </p>
        <label class="row" style={{ gap: '8px', fontSize: '13px', color: 'var(--text-2)' }}>
          <input type="checkbox" checked={skip} onChange={e => setSkip((e.target as HTMLInputElement).checked)} />
          Don't remind me about V{latest.version}
        </label>
        <div class="row" style={{ gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <a class="btn" href={NOTES[vt]} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>Release notes</a>
          <button class="btn" type="button" onClick={close}>Not now</button>
          <button class="btn primary" type="button" onClick={() => { close(); prepareUpdate(); go('firmware'); }}>Update firmware</button>
        </div>
      </div>
    </div>
  );
}
