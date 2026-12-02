import { useEffect, useState } from 'preact/hooks';
import { vehicle } from '../vehicle/vehicle';
import { DemoTransport } from '../link/demo';
import { setDemoMode } from '../gnss/corrections';
import { WebSerialTransport, WebSocketTransport, webSerialSupported } from '../link/transport';
import { IconInfo, IconPlug, IconWarn } from './icons';
import marks from '../assets/marks.webp';
import { BugButton } from './BugReport';
import { openWhatsNew } from './WhatsNew';

const BAUDS = [115200, 57600, 921600, 460800, 230400, 38400];

export function Connect({ offlineReady, installPrompt }: { offlineReady: boolean; installPrompt: (() => void) | null }) {
  const [baud, setBaud] = useState(115200);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(vehicle.linkError.value);
  const [known, setKnown] = useState<SerialPort[]>([]);
  const serial = webSerialSupported();

  useEffect(() => { void WebSerialTransport.known().then(setKnown).catch(() => setKnown([])); }, []);
  // Served by EFRX GCS: connect straight away through its link to the vehicle
  const gcsLink = () => new WebSocketTransport(`ws://${location.host || '127.0.0.1:5761'}/mavlink`, 'EFRX GCS link');
  useEffect(() => { if (__EMBED__ && !vehicle.connected.value) void open(async () => gcsLink()); }, []);

  const open = async (make: () => Promise<WebSerialTransport | DemoTransport | WebSocketTransport>) => {
    setBusy(true);
    setError('');
    try {
      const t = await make();
      setDemoMode(t instanceof DemoTransport);
      await vehicle.connect(t);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/No port selected/i.test(msg)) setError('');
      else if (/permissions policy|SecurityError|disallowed/i.test(msg)) setError('USB access is blocked in this embedded preview. Open the installed EFRX Configurator app, or use the demo vehicle here.');
      else setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="connect">
      <div class="hero">
        <img src={marks} alt="Elk Fish Robotics elk, fish and robot marks" />
        <div class="row" style={{ flexDirection: 'column', gap: '12px' }}>
          <h1>EFRX CONFIGURATOR</h1>
          <div class="tag">Elk Fish Robotics, powered by EFRX</div>
        </div>
      </div>

      <section class="card" aria-label="Connect">
        {__EMBED__ ? (
          <>
            <p style={{ margin: 0, color: 'var(--text-2)', fontSize: '14px' }}>Running inside EFRX GCS. The configurator uses the remote's link to the aircraft, so keep EFRX GCS open and in engineer mode.</p>
            <button class="btn primary cta" type="button" disabled={busy} onClick={() => open(async () => gcsLink())}>
              <IconPlug /> {busy ? 'CONNECTING' : 'CONNECT THROUGH EFRX GCS'}
            </button>
          </>
        ) : serial ? (
          <>
            <label class="field" for="baud">
              <span>BAUD RATE</span>
              <select id="baud" class="mono" value={String(baud)} onChange={e => setBaud(Number((e.target as HTMLSelectElement).value))}>
                {BAUDS.map(b => <option value={String(b)}>{b}{b === 115200 ? ' (USB, any rate works)' : ''}</option>)}
              </select>
            </label>
            <button class="btn primary cta" type="button" disabled={busy} onClick={() => open(() => WebSerialTransport.request(baud))}>
              <IconPlug /> {busy ? 'CONNECTING' : 'CONNECT'}
            </button>
          </>
        ) : (
          <div class="alert info"><IconInfo /><span>This browser has no Web Serial. Use Chrome or Edge on a computer or Chromebook to connect over USB. The demo vehicle works everywhere.</span></div>
        )}
        {error && <div class="alert bad"><IconWarn /><span>{error}</span></div>}
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="muted" style={{ fontSize: '12px' }}>No flight controller handy?</span>
          <button class="btn outline small" type="button" disabled={busy} onClick={() => open(async () => new DemoTransport())}>Try the demo vehicle</button>
        </div>
        {!__EMBED__ && (
          <div class="row" style={{ justifyContent: 'space-between' }}>
            <span class="muted" style={{ fontSize: '12px' }}>New board, or stuck in the bootloader?</span>
            <a class="btn outline small" href="#firmware" style={{ textDecoration: 'none' }}>Flash firmware</a>
          </div>
        )}
      </section>

      {known.length > 0 && (
        <section class="card" aria-label="Previously used ports">
          <h2 style={{ margin: 0, fontSize: '12px', letterSpacing: '0.12em', color: 'var(--muted)' }}>PREVIOUSLY ALLOWED PORTS</h2>
          {known.map(port => {
            const t = new WebSerialTransport(port, baud);
            return (
              <button class="btn" type="button" style={{ justifyContent: 'space-between' }} disabled={busy} onClick={() => open(async () => t)}>
                <span class="mono">{t.label}</span><span>Connect</span>
              </button>
            );
          })}
        </section>
      )}

      <footer>
        <span class="row"><span class={`dot ${offlineReady ? 'ok' : ''}`} />{offlineReady ? 'Works offline' : 'Online'}</span>
        {installPrompt && <button class="btn small outline" type="button" onClick={installPrompt}>Install app</button>}
        <span class="row" style={{ gap: '8px' }}><BugButton /><button type="button" class="linklike mono" onClick={openWhatsNew} title="What's new">v{__APP_VERSION__} · what's new</button></span>
      </footer>
    </div>
  );
}
