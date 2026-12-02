// "What's new" window: opens once after the app updates (and from the footer), listing the changes since the
// version this browser last ran.
import { signal } from '@preact/signals';
import changelog from '../changelog.json';
import { compareVersions } from '../firmware/mirror';

interface Entry { version: string; date: string; items: string[] }
const CHANGES = changelog as Entry[];
const KEY = 'efrx-last-seen-version';

export const whatsNewOpen = signal(false);
let since = '';

/** Opens the window if this browser ran an older version before. First visits stay quiet. */
export function checkWhatsNew(): void {
  let last: string | null = null;
  try { last = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (last && compareVersions(last, __APP_VERSION__) < 0 && CHANGES.some(c => compareVersions(c.version, last!) > 0)) {
    since = last;
    whatsNewOpen.value = true;
  } else if (!last) {
    try { localStorage.setItem(KEY, __APP_VERSION__); } catch { /* storage blocked */ }
  }
}

export function openWhatsNew(): void {
  since = '';
  whatsNewOpen.value = true;
}

export function notesFor(version: string): string[] {
  return CHANGES.find(c => c.version === version)?.items ?? [];
}

function close(): void {
  whatsNewOpen.value = false;
  try { localStorage.setItem(KEY, __APP_VERSION__); } catch { /* storage blocked */ }
}

export function WhatsNew() {
  if (!whatsNewOpen.value) return null;
  // After an update: every version since the last one this browser ran. From the footer: the last five.
  const list = since
    ? CHANGES.filter(c => compareVersions(c.version, since) > 0 && compareVersions(c.version, __APP_VERSION__) <= 0)
    : CHANGES.filter(c => compareVersions(c.version, __APP_VERSION__) <= 0).slice(0, 5);
  return (
    <div class="modal-bg" role="dialog" aria-modal="true" aria-labelledby="wn-title" onKeyDown={e => { if (e.key === 'Escape') close(); }}>
      <div class="modal whatsnew">
        <h2 id="wn-title">WHAT'S NEW</h2>
        <p class="muted" style={{ margin: 0, fontSize: '13px' }}>
          EFRX Configurator {__APP_VERSION__}{since ? `, updated from ${since}` : ''}
        </p>
        <div class="wn-list">
          {list.map(c => (
            <section>
              <div class="wn-head"><span class="mono">v{c.version}</span><span class="muted">{c.date}</span></div>
              <ul>{c.items.map(i => <li>{i}</li>)}</ul>
            </section>
          ))}
        </div>
        <div class="row" style={{ justifyContent: 'flex-end' }}>
          <button class="btn primary" type="button" onClick={close}>OK</button>
        </div>
      </div>
    </div>
  );
}
