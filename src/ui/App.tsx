import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { vehicle } from '../vehicle/vehicle';
import { GPS_FIX } from '../mavlink/enums';
import { Connect } from './Connect';
import { ConfirmButton, SaveBar, edits, frameRebootPending } from './edits';
import {
  IconBattery, IconCompass, IconFailsafe, IconFrame, IconLogs, IconMissions, IconMotors, IconParams, IconPid, IconPorts, IconReceiver, IconServo,
  IconRtk, IconSetup, IconChip,
} from './icons';
import { Setup } from './tabs/Setup';
import { Ports } from './tabs/Ports';
import { Receiver } from './tabs/Receiver';
import { Motors } from './tabs/Motors';
import { Servos } from './tabs/Servos';
import { Failsafe } from './tabs/Failsafe';
import { Compass } from './tabs/Compass';
import { Parameters } from './tabs/Parameters';
import { Frame } from './tabs/Frame';
import { Battery } from './tabs/Battery';
import { Rtk } from './tabs/Rtk';
import { Tuning, stopLivePid } from './tabs/Tuning';
import { Logs } from './tabs/Logs';
import { Missions } from './tabs/Missions';
import { Firmware, FirmwareStandalone, firmwareBusy } from './tabs/Firmware';
import { FirmwareNotice } from './FirmwareNotice';
import { BugButton } from './BugReport';
import { openWhatsNew } from './WhatsNew';
import { corr, stopCorrections } from '../gnss/corrections';
import { loadParamMeta } from '../vehicle/paramMeta';
import fish from '../assets/fish.webp';
import marks from '../assets/marks.webp';

interface Tab { id: string; label: string; icon: ComponentType<any>; page: ComponentType; tag?: string }

const TABS: Tab[] = [
  { id: 'setup', label: 'Setup', icon: IconSetup, page: Setup },
  { id: 'frame', label: 'Frame', icon: IconFrame, page: Frame },
  { id: 'ports', label: 'Ports', icon: IconPorts, page: Ports },
  { id: 'receiver', label: 'Radio (RC)', icon: IconReceiver, page: Receiver },
  { id: 'motors', label: 'Motors', icon: IconMotors, page: Motors },
  { id: 'servos', label: 'Servo Output', icon: IconServo, page: Servos, tag: 'NEW' },
  { id: 'battery', label: 'Battery', icon: IconBattery, page: Battery },
  { id: 'failsafe', label: 'Failsafe', icon: IconFailsafe, page: Failsafe },
  { id: 'compass', label: 'Compass', icon: IconCompass, page: Compass, tag: 'MAGFIT' },
  { id: 'rtk', label: 'RTK GPS', icon: IconRtk, page: Rtk, tag: 'NTRIP' },
  { id: 'tuning', label: 'PID Tuning', icon: IconPid, page: Tuning },
  { id: 'logs', label: 'Logs', icon: IconLogs, page: Logs },
  { id: 'missions', label: 'Missions', icon: IconMissions, page: Missions },
  { id: 'parameters', label: 'Parameters', icon: IconParams, page: Parameters },
  { id: 'firmware', label: 'Firmware', icon: IconChip, page: Firmware },
// Inside EFRX GCS on the remote there is no USB access to the flight controller, so no flashing
].filter(t => !__EMBED__ || t.id !== 'firmware');

function useHashTab(): [string, (id: string) => void] {
  const read = () => {
    const id = location.hash.replace('#', '');
    return TABS.some(t => t.id === id) ? id : 'setup';
  };
  const [tab, setTab] = useState(read);
  useEffect(() => {
    const on = () => setTab(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return [tab, (id: string) => { location.hash = id; setTab(id); }];
}

export function App({ offlineReady, installPrompt }: { offlineReady: boolean; installPrompt: (() => void) | null }) {
  const [tab, go] = useHashTab();

  useEffect(() => { if (vehicle.connected.value) void loadParamMeta(); }, [vehicle.connected.value]);
  // A reboot drops the heartbeat, so a lost link means the new frame layout is now active
  useEffect(() => { if (!vehicle.linkOk.value) frameRebootPending.value = false; }, [vehicle.linkOk.value]);

  if (!vehicle.connected.value && (tab === 'firmware' || firmwareBusy())) return <FirmwareStandalone onBack={() => go('setup')} />;
  if (!vehicle.connected.value) return <Connect offlineReady={offlineReady} installPrompt={installPrompt} />;

  const page = TABS.find(t => t.id === tab)!;
  const Page = page.page;
  const v = vehicle;
  const gps = v.gps.value;
  const sys = v.sys.value;
  const gpsClass = gps.fix >= 6 ? 'ok' : gps.fix >= 3 ? 'info' : 'warn';
  const stats = v.rxStats.value;

  const disconnect = () => {
    edits.value = {};
    stopCorrections();
    stopLivePid();
    void v.disconnect();
  };

  return (
    <>
      <header class="topbar">
        <div class="brand">
          <img src={fish} alt="Elk Fish Robotics" />
          <div>
            <div class="title">EFRX <span>CONFIGURATOR</span></div>
            <div class="sub">Elk Fish Robotics, powered by EFRX</div>
          </div>
        </div>
        <div class="chips">
          <div class="chip" style={{ fontWeight: 600 }}>
            <span class={`dot ${!v.linkOk.value ? 'bad' : v.armed.value ? 'bad' : 'ok'}`} />
            {!v.linkOk.value ? 'NO LINK' : v.armed.value ? 'ARMED' : 'DISARMED'}
          </div>
          <div class="chip"><span class={`dot ${gpsClass}`} />{GPS_FIX[gps.fix] ?? 'GPS'} <span class="mono muted">{gps.sats} sats</span></div>
          <div class="chip"><span class={`dot ${sys.voltage > 0 ? 'ok' : ''}`} /><span class="mono">{sys.voltage.toFixed(1)} V</span>{sys.remaining >= 0 && <span class="mono muted">{sys.remaining}%</span>}</div>
          {corr.value.state !== 'idle' && (
            <a class="chip" href="#rtk" style={{ textDecoration: 'none' }}>
              <span class={`dot ${corr.value.state === 'streaming' ? 'ok' : corr.value.state === 'error' ? 'bad' : 'warn'}`} />RTCM
            </a>
          )}
          <div class="chip square mono">{v.linkLabel.value}</div>
          <BugButton />
          <ConfirmButton class="btn danger" label="Disconnect" ask="Discard unsaved changes?" yes="Disconnect" skip={!Object.keys(edits.value).length} onConfirm={disconnect} />
        </div>
        <SaveBar />
      </header>
      {tab !== 'firmware' && !__EMBED__ && <FirmwareNotice go={go} />}

      <div class="body">
        <nav class="nav" aria-label="Configurator tabs">
          {TABS.map(t => (
            <a class="nav-item" href={`#${t.id}`} aria-current={t.id === tab ? 'page' : undefined} onClick={e => { e.preventDefault(); go(t.id); }}>
              <span class="rgb" aria-hidden="true"><i style={{ background: 'var(--accent)' }} /><i style={{ background: 'var(--magenta)' }} /><i style={{ background: 'var(--yellow)' }} /></span>
              <t.icon />{t.label}{t.tag && <span class={`nav-tag${t.tag === 'NEW' ? ' new' : ''}`}>{t.tag}</span>}
            </a>
          ))}
          <div class="nav-marks"><img src={marks} alt="" /></div>
        </nav>
        <main>
          {!v.paramsLoaded.value && (
            <div class="panel" style={{ gap: '10px' }}>
              <div class="panel-head"><h2>Loading parameters</h2><span class="mono muted">{v.params.value.size} / {v.paramCount.value || '?'}</span></div>
              <div class="bar"><span style={{ width: `${Math.round(v.paramProgress.value * 100)}%` }} /></div>
            </div>
          )}
          <Page />
        </main>
      </div>

      <footer class="status">
        <span>MAVLink · SYSID {v.sysid.value || '?'} · rx {stats.frames} · lost {stats.lost}{stats.crcErrors ? ` · crc ${stats.crcErrors}` : ''}</span>
        <span>
          <button type="button" class="linklike" onClick={openWhatsNew} title="What's new">EFRX Configurator {__APP_VERSION__}</button>
          {offlineReady ? ' · offline ready' : ''}
        </span>
      </footer>
    </>
  );
}
