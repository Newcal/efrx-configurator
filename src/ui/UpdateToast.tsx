import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { vehicle } from '../vehicle/vehicle';

/** The installed new service worker, waiting for the user to accept the update. */
export const waitingWorker = signal<ServiceWorker | null>(null);
export const newVersion = signal('');
const newItems = signal<string[]>([]);
const dismissed = signal(false);

let reloading = false;
/** Set when the user accepts; the first install also fires controllerchange (clients.claim) and must not reload. */
let requested = false;

/** Watches the service worker registration for a new version and keeps checking while the app is open. */
export function watchForUpdates(reg: ServiceWorkerRegistration): void {
  const found = async (w: ServiceWorker) => {
    waitingWorker.value = w;
    dismissed.value = false;
    try {
      const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
      const j = await r.json() as { version?: string; items?: string[] };
      const v = j.version ?? '';
      if (v && v !== __APP_VERSION__) { newVersion.value = v; newItems.value = j.items ?? []; }
    } catch { /* offline: show the prompt without a number */ }
  };
  if (reg.waiting && navigator.serviceWorker.controller) void found(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => {
      // "installed" with an existing controller means an update, not the first install
      if (w.state === 'installed' && navigator.serviceWorker.controller) void found(w);
    });
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || !requested) return;
    reloading = true;
    location.reload();
  });
  const check = () => { if (navigator.onLine) void reg.update().catch(() => undefined); };
  setInterval(check, 15 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}

async function applyUpdate(): Promise<void> {
  requested = true;
  if (vehicle.connected.value) await vehicle.disconnect();
  const w = waitingWorker.value;
  if (w) w.postMessage({ type: 'SKIP_WAITING' });
  else location.reload();
}

export function UpdateToast() {
  const [asking, setAsking] = useState(false);
  if (!waitingWorker.value || dismissed.value) return null;
  const connected = vehicle.connected.value;
  return (
    <div class="update-toast" role="alertdialog" aria-labelledby="upd-title" aria-describedby="upd-body">
      <div class="update-dot" aria-hidden="true" />
      <div style={{ minWidth: 0 }}>
        <div id="upd-title" class="update-title">Update available</div>
        <div id="upd-body" class="update-body">
          {newVersion.value ? `EFRX Configurator ${newVersion.value} is ready (you have ${__APP_VERSION__}).` : 'A new version of EFRX Configurator is ready.'}
          {asking && ' Updating disconnects the vehicle. Unsaved parameter changes are lost.'}
        </div>
        {newItems.value.length > 0 && <ul class="update-notes">{newItems.value.map(i => <li>{i}</li>)}</ul>}
        <div class="row" style={{ gap: '8px', marginTop: '10px' }}>
          {asking ? (
            <>
              <button class="btn small" type="button" onClick={() => setAsking(false)}>Cancel</button>
              <button class="btn small primary" type="button" onClick={() => void applyUpdate()}>Disconnect and update</button>
            </>
          ) : (
            <>
              <button class="btn small" type="button" onClick={() => { dismissed.value = true; }}>Later</button>
              <button class="btn small primary" type="button" onClick={() => (connected ? setAsking(true) : void applyUpdate())}>Update now</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
