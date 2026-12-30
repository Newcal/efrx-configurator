import { computed, signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { vehicle, formatParamValue } from '../vehicle/vehicle';
import { paramInfo } from '../vehicle/paramMeta';

/** Parameter changes staged in the UI until the user presses Save. Shared by every tab. */
export const edits = signal<Record<string, number>>({});
export const editCount = computed(() => Object.keys(edits.value).length);
export const rebootNeeded = signal(false);
/** A frame parameter was saved: ArduPilot only builds the new motor layout at boot. */
export const frameRebootPending = signal(false);

const REBOOT_PARAMS = /^(AHRS_ORIENTATION|SERIAL\d_|FRAME_|Q_FRAME_|Q_ENABLE|SERVO\d+_FUNCTION|GPS\d?_(TYPE|GNSS_MODE|RATE_MS)|GPS_AUTO_CONFIG|GPS\d?_TYPE|BRD_|CAN_|INS_ENABLE|EK3_ENABLE|AHRS_EKF_TYPE|MOT_PWM_TYPE|SERVO_BLH|SERVO_DSHOT|COMPASS_(DEV_ID|PRIO)|RC_PROTOCOLS|BATT\d?_(MONITOR|VOLT_PIN|CURR_PIN)|LOG_BACKEND)/;

export function stage(name: string, value: number): void {
  const current = vehicle.param(name);
  const next = { ...edits.value };
  if (current !== undefined && Math.abs(current - value) < 1e-9) delete next[name];
  else next[name] = value;
  edits.value = next;
}

export function valueOf(name: string): number | undefined {
  return name in edits.value ? edits.value[name] : vehicle.param(name);
}

export function isChanged(name: string): boolean {
  return name in edits.value;
}

export function SaveBar() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!editCount.value && !rebootNeeded.value && !error) return null;

  const save = async () => {
    setBusy(true);
    setError('');
    const changes = edits.value;
    const failed = await vehicle.setParams(changes);
    const next: Record<string, number> = {};
    for (const n of failed) next[n] = changes[n];
    edits.value = next;
    if (Object.keys(changes).some(n => !failed.includes(n) && (REBOOT_PARAMS.test(n) || paramInfo(n, vehicle.family.value)?.reboot))) rebootNeeded.value = true;
    if (Object.keys(changes).some(n => !failed.includes(n) && /^(Q_)?FRAME_(CLASS|TYPE)$/.test(n))) frameRebootPending.value = true;
    if (failed.length) setError(`Not confirmed by the FC: ${failed.join(', ')}`);
    setBusy(false);
  };

  return (
    <div class="savebar" role="status">
      {editCount.value > 0 && <span>{editCount.value} unsaved {editCount.value === 1 ? 'change' : 'changes'}</span>}
      {error && <span style={{ color: '#ff8a8a' }}>{error}</span>}
      {editCount.value > 0 && (
        <>
          <button class="btn small" type="button" disabled={busy} onClick={() => { edits.value = {}; setError(''); }}>Revert</button>
          <button class="btn small primary" type="button" disabled={busy} onClick={save}>{busy ? 'Writing' : 'Save to FC'}</button>
        </>
      )}
      {!editCount.value && rebootNeeded.value && (
        <>
          <span>Saved. Some changes apply after a reboot.</span>
          <button class="btn small" type="button" onClick={() => { rebootNeeded.value = false; setError(''); }}>Later</button>
          <button class="btn small primary" type="button" onClick={() => { rebootNeeded.value = false; frameRebootPending.value = false; void vehicle.reboot(); }}>Reboot FC</button>
        </>
      )}
      {!editCount.value && !rebootNeeded.value && error && (
        <button class="btn small" type="button" onClick={() => setError('')}>Dismiss</button>
      )}
    </div>
  );
}

interface FieldProps {
  name: string;
  label: string;
  options?: Record<number, string>;
  unit?: string;
  step?: number;
  scale?: number;
  help?: string;
}

/** A labelled control bound to one parameter. Hidden when the FC does not have the parameter. */
export function ParamField({ name, label, options, unit, step, scale = 1, help }: FieldProps) {
  const p = vehicle.params.value.get(name);
  if (!p) return null;
  const v = valueOf(name)!;
  const id = `pf-${name}`;
  const known = options && v in options;
  return (
    <label class={`field${isChanged(name) ? ' changed' : ''}`} for={id} title={paramInfo(name, vehicle.family.value)?.description}>
      <span>{label}{unit ? ` (${unit})` : ''}</span>
      {options ? (
        <select id={id} value={String(v)} onChange={e => stage(name, Number((e.target as HTMLSelectElement).value))}>
          {!known && <option value={String(v)}>{formatParamValue(v, p.type)} (unknown)</option>}
          {Object.entries(options).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, txt]) => (
            <option value={k}>{txt}</option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type="number"
          step={step ?? (p.type === 9 ? 'any' : 1)}
          value={formatParamValue(v / scale, p.type === 9 || scale !== 1 ? 9 : p.type)}
          onChange={e => {
            const n = Number((e.target as HTMLInputElement).value);
            if (!Number.isNaN(n)) stage(name, n * scale);
          }}
        />
      )}
      <span class="name">{name}{help ? ` · ${help}` : ''}</span>
    </label>
  );
}

/** Saves a text file. The embedded preview blocks downloads, so there it copies to the clipboard instead. */
export function downloadText(filename: string, text: string): void {
  if (__SINGLE__) {
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    return;
  }
  const blob = new Blob([text], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Two step button: the first press asks inline, the second does it. Browser confirm() is unavailable in embedded views. */
export function ConfirmButton({ label, ask, yes, onConfirm, disabled, class: cls = 'btn', skip = false }: {
  label: preact.ComponentChildren; ask: string; yes: string; onConfirm: () => void; disabled?: boolean; class?: string; skip?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span class="row" style={{ gap: '6px' }} role="group" aria-label={ask}>
        <span style={{ fontSize: '12px', color: 'var(--text-2)' }}>{ask}</span>
        <button class="btn small" type="button" onClick={() => setAsking(false)}>Cancel</button>
        <button class="btn small primary" type="button" onClick={() => { setAsking(false); onConfirm(); }}>{yes}</button>
      </span>
    );
  }
  return <button class={cls} type="button" disabled={disabled} onClick={() => (skip ? onConfirm() : setAsking(true))}>{label}</button>;
}

/** Label for buttons that save a file: the embedded preview copies instead. */
export const saveVerb = (fileLabel: string) => (__SINGLE__ ? 'Copy params' : fileLabel);

/** First parameter name in the list that this firmware has (parameter names change between releases). */
export function pickParam(...names: string[]): string | undefined {
  return names.find(n => vehicle.params.value.has(n));
}

/** Checkbox group bound to one bitmask parameter. */
export function BitmaskField({ name, label, bits }: { name?: string; label: string; bits: Record<number, string> }) {
  if (!name || !vehicle.params.value.has(name)) return null;
  const v = Math.round(valueOf(name) ?? 0);
  return (
    <fieldset class={`field bitmask${isChanged(name) ? ' changed' : ''}`}>
      <legend>{label}</legend>
      <div class="row" style={{ gap: '6px 14px' }}>
        {Object.entries(bits).map(([bit, txt]) => {
          const mask = 1 << Number(bit);
          const id = `bm-${name}-${bit}`;
          return (
            <label for={id} class="row" style={{ gap: '6px', fontSize: '13px', color: 'var(--text-2)', cursor: 'pointer' }}>
              <input id={id} type="checkbox" checked={(v & mask) !== 0} onChange={e => stage(name, (e.target as HTMLInputElement).checked ? v | mask : v & ~mask)} />
              {txt}
            </label>
          );
        })}
      </div>
      <span class="name">{name} = {v}</span>
    </fieldset>
  );
}

/** Save binary data as a file. Not possible in the embedded preview, which blocks downloads. */
export function downloadBytes(filename: string, data: Uint8Array): boolean {
  if (__SINGLE__) return false;
  const blob = new Blob([new Uint8Array(data)], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000); // long enough for a 250 MB log to be handed to the download
  return true;
}
