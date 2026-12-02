// v0.3 protocol tests against the simulated ArduCopter: PID_TUNING, log download with gap fill, mission transfer.
import { vehicle as v } from '../src/vehicle/vehicle';
import { DemoTransport } from '../src/link/demo';
import { downloadLog, eraseAllLogs, listLogs, logFileName } from '../src/vehicle/logs';
import { LogIndex, alignSeries, LOG_PRESETS } from '../src/vehicle/logindex';
import { checkMagFitLog, parseDataFlash } from '../src/vehicle/dataflash';
import {
  clearMission, downloadMission, missionDistance, newItem, parseWaypointsFile, toWaypointsFile, uploadMission,
} from '../src/vehicle/mission';
import type { MissionItem } from '../src/vehicle/mission';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const fails: string[] = [];
const check = (ok: boolean, what: string) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails.push(what); };

await v.connect(new DemoTransport());
for (let i = 0; i < 60 && !v.paramsLoaded.value; i++) await sleep(250);
check(v.paramsLoaded.value, 'params loaded');
await sleep(800);
check(!!v.position.value && Math.abs(v.position.value.lat + 32.056) < 1e-4, `GLOBAL_POSITION_INT decoded (${JSON.stringify(v.position.value)})`);
check(!!v.home.value && Math.abs(v.home.value.lon - 115.748) < 1e-4, `HOME_POSITION requested and decoded (${JSON.stringify(v.home.value)})`);
check(v.missionSeq.value === 1, `MISSION_CURRENT decoded (${v.missionSeq.value})`);

// ---- PID_TUNING
const pid: Record<number, number> = {};
const offPid = v.onMessage(m => { if (m.name === 'PID_TUNING') { const a = (m.fields as any).axis; pid[a] = (pid[a] ?? 0) + 1; } });
await sleep(400);
check(!Object.keys(pid).length, 'no PID_TUNING while GCS_PID_MASK is 0');
check(await v.setParam('GCS_PID_MASK', 1), 'GCS_PID_MASK set to roll');
await sleep(1000);
check((pid[1] ?? 0) > 8 && !pid[2], `PID_TUNING roll only (${JSON.stringify(pid)})`);
await v.setParam('GCS_PID_MASK', 0);
offPid();

// ---- log file names
{
  const d = new Date(2026, 11, 2, 14, 30, 16);
  check(logFileName({ id: 428, size: 1, timeUtc: d.getTime() / 1000 }) === 'log_428_2026-12-02_14-30-16.bin', `log file name with date (${logFileName({ id: 428, size: 1, timeUtc: d.getTime() / 1000 })})`);
  check(logFileName({ id: 7, size: 1, timeUtc: 0 }) === 'log_7_nodate.bin', 'log file name without GPS time');
}
// ---- logs
const logs = await listLogs();
check(logs.length === 3 && logs[0].id === 1 && logs.every(l => l.size > 100_000), `LOG_ENTRY list (${logs.map(l => `${l.id}:${l.size}`).join(' ')})`);
let last = { received: 0, size: 0, rate: 0, gapsFilled: 0 };
const t0 = Date.now();
const bytes = await downloadLog(logs[0], p => { last = p; });
check(bytes.length === logs[0].size && last.gapsFilled > 0, `log 1 downloaded, ${last.gapsFilled} gap requests, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const idx = new LogIndex(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
const names = idx.messages().map(m => m.name);
check(['ATT', 'RATE', 'VIBE', 'BAT', 'CTUN', 'MAG', 'GPS', 'MSG', 'PARM', 'RCOU', 'ERR'].every(n => names.includes(n)), `downloaded log indexes (${names.join(',')})`);
check(Math.abs(idx.duration - 50) < 1, `log duration ${idx.duration.toFixed(1)} s`);
const roll = idx.series('ATT', 'Roll');
check(roll.v.length === 45 * 25 && Math.max(...roll.v) > 5, `ATT.Roll series (${roll.v.length} rows, max ${Math.max(...roll.v).toFixed(1)})`);
check(JSON.stringify(idx.instances('MAG')) === '[0,1]', 'MAG instances 0 and 1');
const mag1 = idx.series('MAG', 'MagX', 1);
check(mag1.v.length > 100 && mag1.v.length === idx.series('MAG', 'MagX', 0).v.length, 'per instance series');
const aligned = alignSeries([idx.series('ATT', 'DesRoll'), idx.series('BAT', 'Volt')]);
check(aligned.length === 3 && aligned[0].length > 1000 && aligned[2].filter(x => x !== null).length > 1000, 'alignSeries merges different rates');
const presets = LOG_PRESETS.filter(p => p.fields.every(f => idx.format(f.split('.')[0])?.cols.some(c => c.name === f.split('.')[1])));
check(presets.length === LOG_PRESETS.length, `every preset resolves on the demo log (${presets.length}/${LOG_PRESETS.length})`);
const msgs = idx.rows('MSG').map(r => r.Message);
check(msgs.includes('ArduCopter V4.6.2 (a8d29b1c)') && msgs.includes('Arming motors'), 'MSG rows');
const parm = idx.rows('PARM').find(r => r.Name === 'WPNAV_SPEED');
check(parm?.Value === 1000, 'PARM rows carry the vehicle params');
const mf = checkMagFitLog(parseDataFlash(idx.buf, ['ATT', 'CTUN', 'MAG', 'BAT']));
check(mf.compasses.length === 2 && mf.yawSectors >= 9, `MagFit check runs on downloaded log (${mf.yawSectors} sectors, issues: ${mf.issues.join('; ') || 'none'})`);
const again = await downloadLog(logs[0], () => {});
check(again.every((b, i) => b === bytes[i]), 'second download is identical (deterministic, no drops)');

const ac = new AbortController();
const p = downloadLog(logs[1], () => {}, ac.signal);
await sleep(300);
ac.abort();
let aborted = false;
try { await p; } catch (e) { aborted = /Cancelled/.test(String(e)); }
check(aborted, 'download cancels');
await sleep(300);

// ---- missions
const m1 = await downloadMission();
check(m1.length === 7 && m1[1].command === 22 && m1[6].command === 20, `mission download (${m1.map(i => i.command).join(',')})`);
check(Math.abs(m1[2].lat + 32.0551) < 1e-6 && m1[2].frame === 3 && m1[2].alt === 30, 'mission item fields');
const plan: MissionItem[] = [m1[0], newItem(22, 0, 0, 20), newItem(16, -32.055, 115.749, 40), newItem(16, -32.054, 115.750, 40), { ...newItem(19, -32.0545, 115.7495, 35), p1: 10 }, newItem(21)];
let progress = 0;
await uploadMission(plan, n => { progress = n; });
check(progress === plan.length, `mission upload with a lost item retried (${progress}/${plan.length})`);
const m2 = await downloadMission();
check(m2.length === plan.length && m2[4].command === 19 && m2[4].p1 === 10 && Math.abs(m2[3].lon - 115.75) < 1e-6, 'upload read back matches');
let rejected = '';
try { await uploadMission([m1[0], newItem(31337, -32, 115, 10)]); } catch (e) { rejected = String(e); }
check(/unsupported command/.test(rejected), `unsupported command rejected (${rejected})`);
await clearMission();
const m3 = await downloadMission();
check(m3.length === 1, 'clear leaves only home');

const file = toWaypointsFile(plan);
const back = parseWaypointsFile(file);
check(file.startsWith('QGC WPL 110\n0\t1\t0\t16') && back.length === plan.length && back[4].p1 === 10 && Math.abs(back[2].lat + 32.055) < 1e-8, 'QGC WPL 110 round trip');
let bad = '';
try { parseWaypointsFile('hello'); } catch (e) { bad = String(e); }
check(/Not a QGC WPL/.test(bad), 'rejects non waypoint file');
const d = missionDistance(plan);
check(d > 200 && d < 600, `mission distance ${d.toFixed(0)} m`);

eraseAllLogs();
await sleep(100);
const none = await listLogs(1500);
check(none.length === 0, 'LOG_ERASE empties the list');

check(v.rxStats.value.crcErrors === 0, `no CRC errors (${v.rxStats.value.frames} frames)`);
await v.disconnect();
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
