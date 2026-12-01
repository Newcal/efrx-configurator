// Radio calibration like Mission Planner's: record each channel's travel, then the centre (trim), then write
// RCn_MIN / RCn_MAX / RCn_TRIM. Throttle trim is its low end, as ArduCopter expects.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { vehicle } from '../vehicle/vehicle';
import { IconInfo, IconWarn } from './icons';

type Step = 'idle' | 'range' | 'centre' | 'review' | 'saving' | 'saved';
interface Ch { min: number; max: number; trim: number }

const step = signal<Step>('idle');
const rec = signal<Ch[]>([]);
const err = signal('');

const MOVED = 200;   // channels that moved less than this keep their old values
const STICK_SPAN = 700;

function stickChannels(): Record<string, number> {
  const p = (n: string, d: number) => vehicle.param(n) ?? d;
  return { Roll: p('RCMAP_ROLL', 1), Pitch: p('RCMAP_PITCH', 2), Throttle: p('RCMAP_THROTTLE', 3), Yaw: p('RCMAP_YAW', 4) };
}

/** Called for every RC_CHANNELS update while recording the travel. */
function track(channels: number[]): void {
  const next = rec.value.slice();
  let changed = false;
  channels.forEach((v, i) => {
    if (!v || v < 700 || v > 2300 || v === 65535) return;
    const c = next[i] ?? { min: v, max: v, trim: v };
    if (v < c.min || v > c.max || !next[i]) { next[i] = { ...c, min: Math.min(c.min, v), max: Math.max(c.max, v) }; changed = true; }
  });
  if (changed) rec.value = next;
}

function captureCentre(): void {
  const thr = stickChannels().Throttle;
  const ch = vehicle.rc.value.channels;
  rec.value = rec.value.map((c, i) => {
    if (!c) return c;
    // ArduCopter uses RC3_TRIM as the throttle low point; other channels take where they sit now
    const trim = i + 1 === thr ? c.min : Math.max(c.min, Math.min(c.max, ch[i] || c.trim));
    return { ...c, trim };
  });
  step.value = 'review';
}

function writes(): Record<string, number> {
  const out: Record<string, number> = {};
  rec.value.forEach((c, i) => {
    const n = i + 1;
    if (!c || c.max - c.min < MOVED || !vehicle.params.value.has(`RC${n}_MIN`)) return;
    out[`RC${n}_MIN`] = c.min;
    out[`RC${n}_MAX`] = c.max;
    out[`RC${n}_TRIM`] = c.trim;
  });
  return out;
}

async function save(extra: Record<string, number>): Promise<void> {
  step.value = 'saving';
  const all = { ...writes(), ...extra };
  const failed = await vehicle.setParams(all);
  if (failed.length) { err.value = `Not confirmed by the FC: ${failed.join(', ')}. Try Write again.`; step.value = 'review'; return; }
  err.value = '';
  step.value = 'saved';
}

export function RcCalibration() {
  const s = step.value;
  const rc = vehicle.rc.value;
  const sticks = stickChannels();
  const [fixFs, setFixFs] = useState(true);
  useEffect(() => { if (s === 'range' || s === 'centre') track(rc.channels); }, [rc, s]);

  const count = Math.max(8, Math.min(16, rc.count || 8));
  const noRc = !rc.channels.some(v => v > 700 && v < 2300);
  const span = (ch: number) => { const c = rec.value[ch - 1]; return c ? c.max - c.min : 0; };
  const sticksDone = Object.values(sticks).every(ch => span(ch) >= STICK_SPAN);

  const thrCh = sticks.Throttle;
  const thr = rec.value[thrCh - 1];
  const fsOn = (vehicle.param('FS_THR_ENABLE') ?? 0) > 0;
  const fsVal = vehicle.param('FS_THR_VALUE') ?? 975;
  // ArduPilot wants the throttle failsafe PWM below the lowest throttle the radio sends, with a margin
  const fsBad = !!thr && fsOn && fsVal >= thr.min - 10;
  const fsSuggest = thr ? Math.max(910, Math.min(thr.min - 30, 975)) : fsVal;

  const issues: string[] = [];
  if (s === 'review') {
    for (const [name, ch] of Object.entries(sticks)) {
      const c = rec.value[ch - 1];
      if (!c || c.max - c.min < STICK_SPAN) { issues.push(`${name} (CH${ch}) barely moved: check the channel map or the transmitter endpoints.`); continue; }
      if (name !== 'Throttle' && Math.abs(c.trim - (c.min + c.max) / 2) > 60) issues.push(`${name} centre ${c.trim} is far from the middle of its travel: was the stick centred?`);
      if (c.min > 1150 || c.max < 1850) issues.push(`${name} travel ${c.min} to ${c.max} is short. Raise the transmitter endpoints (aim for about 1000 to 2000).`);
    }
  }

  return (
    <section class="panel" style={{ gap: '12px' }}>
      <div class="panel-head"><h2>Radio calibration</h2>{s === 'saved' && <span class="fix-pill rtk-fixed">Saved</span>}</div>

      {(s === 'idle' || s === 'saved') && (
        <>
          <p style={{ margin: 0 }}>Records the full travel and centre of every channel and writes RCn_MIN, RCn_MAX and RCn_TRIM. Needed once per transmitter and receiver pair, and before ArduCopter will arm.</p>
          <ol class="steps">
            <li>Props off. Transmitter on and bound; the Channels bars should move.</li>
            <li>Move every stick, switch and knob to both ends.</li>
            <li>Centre the sticks, throttle fully down, then confirm.</li>
          </ol>
          {noRc && <div class="alert"><IconWarn /><span>No RC input. Check the receiver is bound and RC_PROTOCOLS / SERIALn_PROTOCOL = 23 for a serial receiver.</span></div>}
          <div class="row">
            <button class="btn primary" type="button" disabled={noRc || vehicle.armed.value} onClick={() => { rec.value = []; err.value = ''; step.value = 'range'; }}>
              {s === 'saved' ? 'Calibrate again' : 'Calibrate radio'}
            </button>
          </div>
        </>
      )}

      {s === 'range' && (
        <>
          <div class="alert info"><IconInfo /><span><b>Move all sticks to every corner</b>, and every switch and knob to both ends. The range below grows as you go.</span></div>
          <CalBars count={count} />
          <div class="row" style={{ gap: '8px' }}>
            <button class="btn" type="button" onClick={() => { step.value = 'idle'; rec.value = []; }}>Cancel</button>
            <button class="btn primary" type="button" disabled={!sticksDone} onClick={() => { step.value = 'centre'; }}>Next: centre the sticks</button>
          </div>
          {!sticksDone && <div class="muted" style={{ fontSize: '12px' }}>Waiting for full travel on {Object.entries(sticks).filter(([, ch]) => span(ch) < STICK_SPAN).map(([n]) => n).join(', ')}.</div>}
        </>
      )}

      {s === 'centre' && (
        <>
          <div class="alert info"><IconInfo /><span><b>Centre roll, pitch and yaw, throttle fully down</b>, switches where you normally keep them. Then confirm.</span></div>
          <CalBars count={count} />
          <div class="row" style={{ gap: '8px' }}>
            <button class="btn" type="button" onClick={() => { step.value = 'range'; }}>Back</button>
            <button class="btn primary" type="button" onClick={captureCentre}>Sticks centred, throttle down</button>
          </div>
        </>
      )}

      {(s === 'review' || s === 'saving') && (
        <>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Ch</th><th>Use</th><th>Min</th><th>Trim</th><th>Max</th><th>Before</th></tr></thead>
              <tbody>
                {rec.value.map((c, i) => {
                  if (!c) return null;
                  const n = i + 1;
                  const use = Object.entries(sticks).find(([, ch]) => ch === n)?.[0] ?? '';
                  const moved = c.max - c.min >= MOVED;
                  const before = `${vehicle.param(`RC${n}_MIN`) ?? '?'} / ${vehicle.param(`RC${n}_TRIM`) ?? '?'} / ${vehicle.param(`RC${n}_MAX`) ?? '?'}`;
                  return (
                    <tr style={{ opacity: moved ? 1 : 0.5 }}>
                      <td class="mono">{n}</td><td>{use || (moved ? '' : 'not moved, unchanged')}</td>
                      <td class="mono">{c.min}</td><td class="mono">{c.trim}</td><td class="mono">{c.max}</td>
                      <td class="mono muted">{before}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {issues.map(t => <div class="alert"><IconWarn /><span>{t}</span></div>)}
          {fsBad && (
            <label class="alert" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={fixFs} onChange={e => setFixFs((e.target as HTMLInputElement).checked)} />
              <span>Throttle failsafe FS_THR_VALUE is {fsVal}, at or above the new throttle low ({thr!.min}). That blocks arming ("Throttle below failsafe"). Also set FS_THR_VALUE to <b class="mono">{fsSuggest}</b>, and make sure the receiver's own failsafe sends a throttle below it.</span>
            </label>
          )}
          {err.value && <div class="alert bad"><IconWarn /><span>{err.value}</span></div>}
          <div class="row" style={{ gap: '8px' }}>
            <button class="btn" type="button" disabled={s === 'saving'} onClick={() => { step.value = 'idle'; rec.value = []; }}>Discard</button>
            <button class="btn" type="button" disabled={s === 'saving'} onClick={() => { rec.value = []; step.value = 'range'; }}>Redo</button>
            <button class="btn primary" type="button" disabled={s === 'saving' || !Object.keys(writes()).length}
              onClick={() => void save(fsBad && fixFs ? { FS_THR_VALUE: fsSuggest } : {})}>
              {s === 'saving' ? 'Writing' : `Write ${Object.keys(writes()).length / 3} channels to FC`}
            </button>
          </div>
        </>
      )}

      {s === 'saved' && <div class="alert info"><IconInfo /><span>Calibration written. Check each stick moves the right way on the Channels bars (roll right, pitch back and throttle up should all increase); if one is reversed, tick Reversed for it below or reverse it on the transmitter.</span></div>}
    </section>
  );
}

function CalBars({ count }: { count: number }) {
  const rc = vehicle.rc.value;
  const pos = (v: number) => Math.max(0, Math.min(100, ((v - 800) / 1400) * 100));
  return (
    <div style={{ display: 'grid', gap: '6px' }}>
      {Array.from({ length: count }, (_, i) => {
        const c = rec.value[i];
        const v = rc.channels[i] ?? 0;
        return (
          <div class="calrow">
            <span class="mono muted">CH{i + 1}</span>
            <span class="caltrack">
              {c && <span class="calrange" style={{ left: `${pos(c.min)}%`, width: `${pos(c.max) - pos(c.min)}%` }} />}
              {v > 0 && <span class="calnow" style={{ left: `${pos(v)}%` }} />}
            </span>
            <span class="mono" style={{ fontSize: '11px', textAlign: 'right' }}>{c ? `${c.min} to ${c.max}` : '-'}</span>
          </div>
        );
      })}
    </div>
  );
}
