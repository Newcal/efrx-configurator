// v0.4: .apj parsing, bootloader CRC, flashing against the simulated bootloader, board names, parameter docs.
import { deflateSync } from 'node:zlib';
import { boardNames, crc32, firmwareUrl, flashCrc, parseApj } from '../src/firmware/apj';
import { Bootloader, flashFirmware } from '../src/firmware/bootloader';
import type { FlashProgress } from '../src/firmware/bootloader';
import { SimBootloader } from '../src/firmware/simBootloader';
import { loadParamMeta, paramInfo } from '../src/vehicle/paramMeta';
import { compareVersions } from '../src/firmware/mirror';

const fails: string[] = [];
const check = (ok: boolean, what: string) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails.push(what); };

// Reference values from ArduPilot uploader.py crc32() and firmware.crc()
check(crc32(new TextEncoder().encode('123456789')) === 0x2dfd2d88, 'crc32 matches uploader.py');
const ramp = new Uint8Array(768).map((_, i) => i & 0xff);
check(flashCrc(ramp, 1024) === 0x8f13c75a, 'flash CRC with 0xFF padding matches uploader.py');

const image = new Uint8Array(300_001).map((_, i) => (i * 7 + (i >> 9)) & 0xff);
const apjText = (boardId: number, img = image) => JSON.stringify({
  board_id: boardId, magic: 'APJFWv1', description: 'Firmware for a STM32H757 board', image: deflateSync(img).toString('base64'),
  summary: 'CubeOrangePlus', version: '0.1', image_size: img.length, git_identity: 'a8d29b1c', board_revision: 0, build_time: 1795500000,
});
const apj = await parseApj(apjText(1063), 'arducopter.apj');
check(apj.boardId === 1063 && apj.image.length === 300_004 && apj.image[300_000] === image[300_000] && apj.image[300_003] === 0xff, 'apj decoded and padded to 4 bytes');
let bad = '';
try { await parseApj('{"nope":1}'); } catch (e) { bad = String(e); }
check(/no image/.test(bad), 'rejects JSON without an image');

const sim = new SimBootloader({ boardId: 1063, speed: 0 });
const steps: string[] = [];
let last: FlashProgress | null = null;
const t0 = Date.now();
const info = await flashFirmware(new Bootloader(sim), apj, p => { last = p; if (!steps.includes(p.step)) steps.push(p.step); });
check(info.boardId === 1063 && info.blRev === 5 && info.flashSize === 1966080, `identify (${JSON.stringify(info)})`);
check(steps.join(',') === 'identify,erase,program,verify,reboot,done' && last!.step === 'done', `steps in order (${steps.join(',')})`);
check(sim.booted && sim.flash.subarray(0, image.length).every((b, i) => b === image[i]) && sim.flash[apj.image.length] === 0xff, `image in flash, ${((Date.now() - t0) / 1000).toFixed(1)} s`);

let mismatch = '';
try { await flashFirmware(new Bootloader(new SimBootloader({ boardId: 140, speed: 0 })), apj, () => {}); } catch (e) { mismatch = String(e); }
check(/board id 1063.*id 140/.test(mismatch), `board id mismatch refused (${mismatch})`);
const forced = new SimBootloader({ boardId: 140, speed: 0 });
await flashFirmware(new Bootloader(forced), apj, () => {}, { force: true });
check(forced.booted, 'force flashes a mismatched board');

const corrupt = new SimBootloader({ boardId: 1063, speed: 0 });
corrupt.corrupt = true;
let crcErr = '';
try { await flashFirmware(new Bootloader(corrupt), apj, () => {}); } catch (e) { crcErr = String(e); }
check(/Verify failed/.test(crcErr) && !corrupt.booted, 'CRC mismatch stops before reboot');

const big = await parseApj(apjText(1063, new Uint8Array(2_000_000)));
let tooBig = '';
try { await flashFirmware(new Bootloader(new SimBootloader({ speed: 0 })), big, () => {}); } catch (e) { tooBig = String(e); }
check(/larger than the board/.test(tooBig), 'oversized image refused');

let silent = '';
const dead = { label: 'dead', onData: () => {}, onClose: () => {}, open: async () => {}, close: async () => {}, write: async () => {} };
try { await new Bootloader(dead).sync(600); } catch (e) { silent = String(e); }
check(/No reply from a bootloader/.test(silent), 'no bootloader times out with a clear message');

check(boardNames(1063)[0] === 'CubeOrangePlus' && boardNames(140)[0] === 'CubeOrange' && boardNames(1013)[0] === 'MatekH743', `board names (${boardNames(1063).join(',')})`);
check(firmwareUrl('Copter', 'stable', 'CubeOrangePlus') === 'https://firmware.ardupilot.org/Copter/stable/CubeOrangePlus/arducopter.apj', 'copter URL');
check(firmwareUrl('Heli', 'beta', 'CubeOrange') === 'https://firmware.ardupilot.org/Copter/beta/CubeOrange-heli/arducopter-heli.apj', 'heli URL');
check(firmwareUrl('Plane', 'latest', 'MatekH743') === 'https://firmware.ardupilot.org/Plane/latest/MatekH743/arduplane.apj', 'plane URL');

check(compareVersions('V4.6.0', '4.7.3') < 0 && compareVersions('V4.7.3', '4.7.3') === 0 && compareVersions('V4.10.0', '4.9.9') > 0 && compareVersions('V4.6.2-dev', '4.6.1') > 0, 'firmware version compare');

await loadParamMeta();
const esc = paramInfo('ESC_CALIBRATION', 'copter');
check(!!esc && esc.display === 'ESC Calibration' && esc.values!.some(([k, l]) => k === 3 && /automatically calibrate/.test(l)), 'ESC_CALIBRATION documented with values');
const batt = paramInfo('BATT2_MONITOR', 'copter');
check(!!batt && batt.reboot && batt.values!.length > 10, 'instance params (BATT2_) documented, reboot flag');
const q = paramInfo('Q_A_RAT_RLL_P', 'plane');
check(!!q && !!q.description && paramInfo('Q_A_RAT_RLL_P', 'copter') !== null, 'plane only params resolve');
const mask = paramInfo('LOG_BITMASK', 'copter');
check(!!mask?.bitmask && mask.bitmask.length > 10, 'bitmask params');
const r = paramInfo('MOT_SPIN_MIN', 'copter');
check(!!r?.range && r.range[0] === 0 && r.range[1] > 0, `ranges (${JSON.stringify(r?.range)})`);
const s1 = paramInfo('SERVO1_FUNCTION', 'plane')!, s1c = paramInfo('SERVO1_FUNCTION', 'copter')!;
check(s1.values!.some(([k]) => k === 70) && s1c.values!.some(([k]) => k === 33), 'per vehicle variants');

console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
