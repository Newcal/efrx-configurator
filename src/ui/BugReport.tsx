// Bug recorder: keeps a rolling trail of what happened (clicks, tabs, commands sent and their results, FC messages,
// errors) so a bug report carries the context. Reports go to GitHub Issues on the repo, or to the clipboard.
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { vehicle } from '../vehicle/vehicle';
import { edits } from './edits';
import { IconBug } from './icons';

interface Crumb { t: number; kind: 'ui' | 'tab' | 'tx' | 'ack' | 'fc' | 'error' | 'link'; text: string }

const MAX = 250;
const crumbs: Crumb[] = [];
export const errorCount = signal(0);
export const bugOpen = signal(false);
const REPO = 'https://github.com/Newcal/efrx-configurator';
const PENDING_KEY = 'efrx-bug-draft';

function add(kind: Crumb['kind'], text: string): void {
  crumbs.push({ t: Date.now(), kind, text: text.slice(0, 200) });
  if (crumbs.length > MAX) crumbs.splice(0, crumbs.length - MAX);
  if (kind === 'error') errorCount.value++;
}

let started = false;
/** Starts recording. Cheap: a ring buffer in memory, nothing leaves the browser until the user sends a report. */
export function startBugRecorder(): void {
  if (started) return;
  started = true;
  addEventListener('error', e => add('error', `${e.message} at ${(e.filename || '').split('/').pop()}:${e.lineno}`));
  addEventListener('unhandledrejection', e => add('error', `Unhandled: ${e.reason instanceof Error ? e.reason.message : String(e.reason)}`));
  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => { add('error', args.map(a => (a instanceof Error ? a.message : String(a))).join(' ')); origError(...args); };
  addEventListener('hashchange', () => add('tab', location.hash || '#setup'));
  // What the user pressed: button text or label, never the content of text fields
  addEventListener('click', e => {
    const el = (e.target as Element | null)?.closest('button, a, [role=button], input[type=checkbox], select, .pick, .motor-btn');
    if (!el) return;
    const label = el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('name') || el.tagName;
    add('ui', `${el.tagName.toLowerCase()}: ${label.replace(/\s+/g, ' ').trim()}`);
  }, true);
  // Commands and parameter writes sent to the FC
  const send = vehicle.send.bind(vehicle);
  vehicle.send = (name, fields) => {
    if (name === 'COMMAND_LONG') add('tx', `COMMAND_LONG ${fields.command} [${[1, 2, 3, 4, 5].map(i => Number(fields[`param${i}`] ?? 0)).join(', ')}]`);
    else if (name === 'PARAM_SET') add('tx', `PARAM_SET ${String(fields.param_id)} = ${fields.param_value}`);
    else if (/^(MISSION_|LOG_REQUEST|LOG_ERASE)/.test(name) && name !== 'MISSION_ITEM_INT') add('tx', name);
    send(name, fields);
  };
  vehicle.onMessage(m => {
    const f = m.fields as Record<string, unknown>;
    if (m.name === 'COMMAND_ACK') add('ack', `COMMAND_ACK ${f.command} result ${f.result}`);
    else if (m.name === 'STATUSTEXT') add('fc', `[${f.severity}] ${String(f.text)}`);
    else if (m.name === 'COMMAND_LONG') add('fc', `COMMAND_LONG from FC ${f.command} p1=${f.param1}`);
  });
  let wasOk = false;
  setInterval(() => {
    const ok = vehicle.linkOk.value;
    if (ok !== wasOk && vehicle.connected.value) add('link', ok ? 'heartbeat back' : 'heartbeat lost');
    wasOk = ok;
  }, 1000);
}

function context(): string {
  const v = vehicle;
  const bv = v.boardVersion.value;
  const lines = [
    `- App: EFRX Configurator ${__APP_VERSION__}${__SINGLE__ ? ' (preview)' : ''}`,
    `- Browser: ${navigator.userAgent}`,
    `- Screen: ${innerWidth}x${innerHeight} @${devicePixelRatio}x`,
    `- Tab: ${location.hash || '#setup'}`,
    `- Vehicle: ${v.connected.value ? `${v.version.value || 'unknown version'}, board id ${bv >>> 16}, ${v.linkLabel.value}, ${v.linkOk.value ? 'link OK' : 'no heartbeat'}${v.armed.value ? ', ARMED' : ''}` : 'not connected'}`,
    `- Unsaved parameter edits: ${Object.keys(edits.value).join(', ') || 'none'}`,
  ];
  return lines.join('\n');
}

function trail(n = 80): string {
  const t0 = crumbs.length ? crumbs[crumbs.length - 1].t : Date.now();
  return crumbs.slice(-n).map(c => `${((c.t - t0) / 1000).toFixed(1).padStart(7)}s ${c.kind.padEnd(5)} ${c.text}`).join('\n');
}

function report(title: string, what: string, expected: string, withTrail: boolean, n = 80): string {
  return [
    '## What happened', what || '(not described)', '',
    '## What I expected', expected || '(not described)', '',
    '## Context', context(), '',
    ...(withTrail ? ['## Last actions (newest last, seconds before the report)', '```', trail(n), '```'] : []),
    '', `_Reported from the app: ${title}_`,
  ].join('\n');
}

export function BugButton() {
  const errs = errorCount.value;
  return (
    <button class="btn small bug-btn" type="button" title="Report a bug" aria-label={`Report a bug${errs ? `, ${errs} errors recorded` : ''}`} onClick={() => { bugOpen.value = true; }}>
      <IconBug />{errs > 0 && <span class="bug-count">{errs}</span>}
    </button>
  );
}

export function BugDialog() {
  const draft = (() => { try { return JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? '{}'); } catch { return {}; } })();
  const [title, setTitle] = useState<string>(draft.title ?? '');
  const [what, setWhat] = useState<string>(draft.what ?? '');
  const [expected, setExpected] = useState<string>(draft.expected ?? '');
  const [withTrail, setWithTrail] = useState(true);
  const [showTrail, setShowTrail] = useState(false);
  const [note, setNote] = useState('');
  if (!bugOpen.value) return null;

  const save = (patch: Record<string, string>) => {
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ title, what, expected, ...patch })); } catch { /* ignore */ }
  };
  const fullTitle = title.trim() || 'Bug report';
  const close = () => { bugOpen.value = false; setNote(''); };
  const clear = () => { try { sessionStorage.removeItem(PENDING_KEY); } catch { /* ignore */ } setTitle(''); setWhat(''); setExpected(''); errorCount.value = 0; };

  const openIssue = () => {
    // GitHub prefill URLs are limited to about 8 kB: shorten the trail until it fits
    let n = 80;
    let url = '';
    do {
      const body = report(fullTitle, what, expected, withTrail, n);
      url = `${REPO}/issues/new?labels=bug&title=${encodeURIComponent(`[app] ${fullTitle}`)}&body=${encodeURIComponent(body)}`;
      n -= 15;
    } while (url.length > 7500 && n > 0);
    window.open(url, '_blank', 'noopener');
    setNote('Opened GitHub with the report filled in. Add a screenshot there (paste works), then Submit.');
    clear();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`# ${fullTitle}\n\n${report(fullTitle, what, expected, withTrail)}`);
      setNote('Report copied. Paste it to Claude or into a message.');
    } catch { setNote('Copy was blocked by the browser.'); }
  };

  return (
    <div class="modal-bg" role="dialog" aria-modal="true" aria-labelledby="bug-title" onKeyDown={e => { if (e.key === 'Escape') close(); }}>
      <div class="modal bug-modal">
        <h2 id="bug-title">REPORT A BUG</h2>
        <p class="muted" style={{ margin: 0, fontSize: '13px' }}>
          The app keeps a trail of your last actions, commands sent to the FC, its replies and any errors, so the bug can be reproduced. Nothing is sent until you press a button below.
        </p>
        <label class="field" for="bug-t"><span>Short title</span>
          <input id="bug-t" type="text" value={title} placeholder="e.g. Accel calibration dialog keeps coming back" onInput={e => { const v = (e.target as HTMLInputElement).value; setTitle(v); save({ title: v }); }} /></label>
        <label class="field" for="bug-w"><span>What happened</span>
          <textarea id="bug-w" rows={3} value={what} onInput={e => { const v = (e.target as HTMLTextAreaElement).value; setWhat(v); save({ what: v }); }} /></label>
        <label class="field" for="bug-e"><span>What you expected</span>
          <textarea id="bug-e" rows={2} value={expected} onInput={e => { const v = (e.target as HTMLTextAreaElement).value; setExpected(v); save({ expected: v }); }} /></label>
        <label class="row" style={{ gap: '8px', fontSize: '13px', color: 'var(--text-2)' }}>
          <input type="checkbox" checked={withTrail} onChange={e => setWithTrail((e.target as HTMLInputElement).checked)} />
          Include the last actions and app details ({crumbs.length} recorded{errorCount.value ? `, ${errorCount.value} errors` : ''})
          <button class="btn small" type="button" onClick={() => setShowTrail(!showTrail)}>{showTrail ? 'Hide' : 'Show'}</button>
        </label>
        {showTrail && <pre class="fw-log">{context()}{'\n\n'}{trail() || 'Nothing recorded yet'}</pre>}
        {note && <div class="alert info"><span>{note}</span></div>}
        <div class="row" style={{ gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button class="btn" type="button" onClick={close}>Close</button>
          <button class="btn" type="button" onClick={() => void copy()}>Copy report</button>
          <button class="btn primary" type="button" disabled={!what.trim() && !title.trim()} onClick={openIssue}>Send to GitHub</button>
        </div>
      </div>
    </div>
  );
}
