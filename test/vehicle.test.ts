// End to end protocol test: Vehicle talking to the simulated ArduCopter.
import { Vehicle } from '../src/vehicle/vehicle';
import { DemoTransport } from '../src/link/demo';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const fails: string[] = [];
const check = (ok: boolean, what: string) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails.push(what); };

const v = new Vehicle();
await v.connect(new DemoTransport());
await sleep(1500);
check(v.sysid.value === 1 && v.family.value === 'copter', 'heartbeat identifies ArduCopter sysid 1');
for (let i = 0; i < 40 && !v.paramsLoaded.value; i++) await sleep(250);
check(v.paramsLoaded.value && v.params.value.size === v.paramCount.value, `all ${v.paramCount.value} params loaded incl. gap fill (${v.params.value.size})`);
check(v.param('ATC_RAT_YAW_I') !== undefined, 'dropped param recovered by index read');
check(v.version.value === 'V4.6.2', `AUTOPILOT_VERSION decoded (${v.version.value})`);
check(Math.abs(v.attitude.value.yaw - 271) < 30, `attitude streaming (yaw ${v.attitude.value.yaw.toFixed(1)})`);
check(v.rc.value.count === 16, 'RC channels streaming');
check(v.prearm.value.some(p => /Compass offsets/.test(p.text)), 'prearm message captured');

const ok = await v.setParam('FS_THR_VALUE', 950);
check(ok && v.param('FS_THR_VALUE') === 950, 'PARAM_SET round trip');
const okF = await v.setParam('BATT_LOW_VOLT', 21.7);
check(okF && Math.abs((v.param('BATT_LOW_VOLT') ?? 0) - 21.7) < 1e-5, 'float PARAM_SET round trip');

const r = await v.motorTest(2, 7, 1);
check(r === 0, 'motor test accepted');
await sleep(500);
check(v.servo.value[3] === 1070, `test order B spins motor 4 on quad X (${v.servo.value[3]})`);

await v.startAccelCal();
for (let pos = 1; pos <= 6; pos++) {
  for (let i = 0; i < 20 && v.accelCal.value.position !== pos; i++) await sleep(100);
  if (v.accelCal.value.position !== pos) break;
  v.accelCalConfirm();
}
for (let i = 0; i < 30 && v.accelCal.value.active; i++) await sleep(100);
check(!v.accelCal.value.active && /successful/.test(v.accelCal.value.message), `accel cal 6 positions (${v.accelCal.value.message})`);
// User presses Done; the repeated SUCCESS from the FC must not bring the dialog back
v.accelCal.value = { active: false, position: null, message: '' };
await sleep(1600);
check(v.accelCal.value.message === '', `accel cal result dialog stays closed after Done (${JSON.stringify(v.accelCal.value.message)})`);

await v.startMagCal();
for (let i = 0; i < 60 && !v.magCal.value.finished; i++) await sleep(250);
check(v.magCal.value.finished && v.magCal.value.status[0] === 'Success' && v.magCal.value.status[1] === 'Success', 'onboard compass cal completes for both compasses');

const text = v.paramFileText();
check(text.includes('FS_THR_VALUE,950') && text.includes('BATT_LOW_VOLT,21.7'), 'param file export');
check(v.rxStats.value.crcErrors === 0, `no CRC errors (${v.rxStats.value.frames} frames)`);
await v.disconnect();
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
