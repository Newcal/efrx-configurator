// RTK, battery and frame flow against the demo vehicle: corrections manager -> GPS_RTCM_DATA -> simulated receiver.
import { vehicle } from '../src/vehicle/vehicle';
import { DemoTransport } from '../src/link/demo';
import { baselineKm, corr, corrStats, loadMountpoints, mountpoints, setDemoMode, settings, startNtrip, stopCorrections } from '../src/gnss/corrections';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails++; };

const demo = new DemoTransport();
setDemoMode(true);
await vehicle.connect(demo);
for (let i = 0; i < 40 && !vehicle.paramsLoaded.value; i++) await sleep(250);
await sleep(800);
check(vehicle.gpsDetail.value[0]?.fix === 3, `starts with a 3D fix (${vehicle.gpsDetail.value[0]?.fix})`);

await loadMountpoints();
check(mountpoints.value.length === 3 && mountpoints.value[0].name === 'DEMO_FREO', `demo source table (${mountpoints.value.map(m => m.name).join(', ')})`);

settings.value = { ...settings.value, mountpoint: 'DEMO_FREO', sendGga: true, ggaIntervalS: 5 };
startNtrip();
await sleep(5000);
check(corr.value.state === 'streaming', `streaming (${corr.value.state} ${corr.value.message})`);
check(vehicle.gpsDetail.value[0]?.fix === 5, `RTK float after a few seconds (${vehicle.gpsDetail.value[0]?.fix})`);
await sleep(10000);
const g = vehicle.gpsDetail.value[0]!;
check(g.fix === 6 && g.hAcc! < 0.05, `RTK fixed, h_acc ${g.hAcc} m`);
const st = corrStats.value;
check(demo.rtcm.frames > 50 && demo.rtcm.bad === 0, `vehicle received ${demo.rtcm.frames} frames intact in ${demo.rtcm.packets} packets`);
check(demo.rtcm.types.get(1124)! > 0 && st.types[1124] === demo.rtcm.types.get(1124), 'fragmented 1124 frames delivered (two packets each)');
check(st.base?.station === 2107 && Math.abs((baselineKm.value ?? 0) - 3.2) < 0.3, `base 2107 decoded, baseline ${baselineKm.value?.toFixed(2)} km`);
check(st.ggaSent >= 2, `GGA sent ${st.ggaSent} times`);
check(st.systems.join() === 'BeiDou,GLONASS,GPS,Galileo', `constellations ${st.systems.join(', ')}`);

stopCorrections();
check(corr.value.state === 'idle', 'stop returns to idle');
await sleep(7500);
check(vehicle.gpsDetail.value[0]?.fix === 3, `fix drops back to 3D without corrections (${vehicle.gpsDetail.value[0]?.fix})`);

settings.value = { ...settings.value, mountpoint: 'NOPE' };
startNtrip();
await sleep(1500);
check(corr.value.state === 'error' && /404/.test(corr.value.message), `bad mountpoint is a hard error, no retry loop (${corr.value.message})`);
stopCorrections();

// Battery: calibrate voltage the way the Battery tab does
const b0 = vehicle.batteries.value[0]!;
check(b0 && b0.voltage > 23.5 && b0.voltage < 24.3 && b0.cells.length === 0, `analog BATTERY_STATUS ${b0.voltage.toFixed(2)} V, no cell data`);
const mult = vehicle.param('BATT_VOLT_MULT')!;
const newMult = Number((mult * (24.61 / b0.voltage)).toFixed(4));
check(await vehicle.setParam('BATT_VOLT_MULT', newMult), `BATT_VOLT_MULT ${mult} -> ${newMult}`);
await sleep(1200);
const b1 = vehicle.batteries.value[0]!;
check(Math.abs(b1.voltage - 24.61) < 0.03, `reading after calibration ${b1.voltage.toFixed(3)} V`);

// Frame change: motor test follows the new layout
check(await vehicle.setParam('FRAME_CLASS', 2) && await vehicle.setParam('FRAME_TYPE', 1), 'frame set to Hexa X');
await vehicle.motorTest(1, 7, 1);
await sleep(500);
check(vehicle.servo.value[4] === 1070, `Hexa X test order A spins motor 5 (${vehicle.servo.value.slice(0, 6).join(',')})`);

await vehicle.disconnect();
process.exit(fails ? 1 : 0);
