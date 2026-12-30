import { MavParser, encodeFrame } from '../mavlink/codec';
import { MAV_CMD } from '../mavlink/enums';
import type { FieldValue } from '../mavlink/types';
import type { Transport } from './transport';
import { motorLayout } from '../vehicle/frames';
import { RtcmReassembler, RtcmFramer } from '../gnss/rtcm';
import { buildDemoLog } from './demoLog';

/** Home of the demo vehicle: a paddock south of Perth. */
const HOME: [number, number] = [-32.056, 115.748];

interface MissionWire { seq: number; command: number; frame: number; lat: number; lon: number; alt: number; p1: number; p2?: number; p3?: number; p4?: number }
const DEMO_KNOWN_CMDS: Record<number, true> = Object.fromEntries([16, 17, 18, 19, 20, 21, 22, 82, 84, 85, 93, 177, 178, 181, 183, 197, 201, 203, 205, 206, 3000].map(c => [c, true]));
/** [command, frame, lat, lon, alt, param1] */
const DEMO_MISSION: [number, number, number, number, number, number][] = [
  [16, 0, HOME[0], HOME[1], 12, 0],
  [22, 3, 0, 0, 25, 0],
  [16, 3, -32.0551, 115.7492, 30, 0],
  [16, 3, -32.0546, 115.7511, 30, 2],
  [16, 3, -32.0562, 115.7520, 35, 0],
  [16, 3, -32.0571, 115.7499, 30, 0],
  [20, 0, 0, 0, 0, 0],
];

type P = [string, number, number];
const I8 = 2, I16 = 4, I32 = 6, F = 9;

/** Parameters of a simulated ArduCopter 4.6 quad on a CubeOrange+. */
const DEMO_PARAMS: P[] = [
  ['SYSID_THISMAV', 1, I8], ['FRAME_CLASS', 1, I8], ['FRAME_TYPE', 1, I8], ['FORMAT_VERSION', 120, I16],
  ['SERIAL0_PROTOCOL', 2, I8], ['SERIAL0_BAUD', 115, I32],
  ['SERIAL1_PROTOCOL', 2, I8], ['SERIAL1_BAUD', 57, I32], ['SERIAL1_OPTIONS', 0, I16],
  ['SERIAL2_PROTOCOL', 2, I8], ['SERIAL2_BAUD', 57, I32], ['SERIAL2_OPTIONS', 0, I16],
  ['SERIAL3_PROTOCOL', 5, I8], ['SERIAL3_BAUD', 230, I32], ['SERIAL3_OPTIONS', 0, I16],
  ['SERIAL4_PROTOCOL', 5, I8], ['SERIAL4_BAUD', 230, I32], ['SERIAL4_OPTIONS', 0, I16],
  ['SERIAL5_PROTOCOL', 23, I8], ['SERIAL5_BAUD', 115, I32], ['SERIAL5_OPTIONS', 0, I16],
  ['SERIAL6_PROTOCOL', -1, I8], ['SERIAL6_BAUD', 57, I32], ['SERIAL6_OPTIONS', 0, I16],
  ['RCMAP_ROLL', 1, I8], ['RCMAP_PITCH', 2, I8], ['RCMAP_THROTTLE', 3, I8], ['RCMAP_YAW', 4, I8],
  ['RC_PROTOCOLS', 1, I32], ['FLTMODE_CH', 5, I8],
  ['FLTMODE1', 0, I8], ['FLTMODE2', 2, I8], ['FLTMODE3', 5, I8], ['FLTMODE4', 16, I8], ['FLTMODE5', 6, I8], ['FLTMODE6', 9, I8],
  ['RC1_MIN', 988, I16], ['RC1_MAX', 2012, I16], ['RC1_TRIM', 1500, I16],
  ['RC2_MIN', 988, I16], ['RC2_MAX', 2012, I16], ['RC2_TRIM', 1500, I16],
  ['RC3_MIN', 988, I16], ['RC3_MAX', 2012, I16], ['RC3_TRIM', 988, I16],
  ['RC4_MIN', 988, I16], ['RC4_MAX', 2012, I16], ['RC4_TRIM', 1500, I16],
  ['RC1_REVERSED', 0, I8], ['RC1_DZ', 30, I16],
  ['RC2_REVERSED', 0, I8], ['RC2_DZ', 30, I16],
  ['RC3_REVERSED', 0, I8], ['RC3_DZ', 30, I16],
  ['RC4_REVERSED', 0, I8], ['RC4_DZ', 30, I16],
  ['RC5_MIN', 1100, I16], ['RC5_MAX', 1900, I16], ['RC5_TRIM', 1500, I16], ['RC5_REVERSED', 0, I8], ['RC5_DZ', 0, I16],
  ['RC6_MIN', 1100, I16], ['RC6_MAX', 1900, I16], ['RC6_TRIM', 1500, I16], ['RC6_REVERSED', 0, I8], ['RC6_DZ', 0, I16],
  ['RC7_MIN', 1100, I16], ['RC7_MAX', 1900, I16], ['RC7_TRIM', 1500, I16], ['RC7_REVERSED', 0, I8], ['RC7_DZ', 0, I16],
  ['RC8_MIN', 1100, I16], ['RC8_MAX', 1900, I16], ['RC8_TRIM', 1500, I16], ['RC8_REVERSED', 0, I8], ['RC8_DZ', 0, I16],
  ['RC5_OPTION', 0, I16], ['RC6_OPTION', 0, I16], ['RC7_OPTION', 0, I16], ['RC8_OPTION', 0, I16], ['RC9_OPTION', 0, I16],
  ['FS_THR_ENABLE', 1, I8], ['FS_THR_VALUE', 975, I16], ['FS_GCS_ENABLE', 0, I8], ['FS_EKF_ACTION', 1, I8],
  ['FS_EKF_THRESH', 0.8, F], ['FS_CRASH_CHECK', 1, I8], ['FS_OPTIONS', 16, I32],
  ['BATT_MONITOR', 4, I8], ['BATT_CAPACITY', 10000, I32], ['BATT_VOLT_PIN', 14, I8], ['BATT_CURR_PIN', 15, I8],
  ['BATT_VOLT_MULT', 12.02, F], ['BATT_AMP_PERVLT', 17, F], ['BATT_AMP_OFFSET', 0, F], ['BATT_SERIAL_NUM', -1, I32],
  ['BATT2_MONITOR', 0, I8], ['BATT2_CAPACITY', 3300, I32], ['BATT_FS_LOW_ACT', 2, I8], ['BATT_FS_CRT_ACT', 1, I8],
  ['BATT_LOW_VOLT', 21.6, F], ['BATT_CRT_VOLT', 21.0, F], ['BATT_LOW_MAH', 2500, F], ['BATT_CRT_MAH', 1000, F],
  ['BATT_FS_VOLTSRC', 0, I8], ['BATT_LOW_TIMER', 10, I8], ['BATT_ARM_VOLT', 23.5, F],
  ['FENCE_ENABLE', 1, I8], ['FENCE_TYPE', 7, I8], ['FENCE_ACTION', 1, I8], ['FENCE_ALT_MAX', 120, F], ['FENCE_RADIUS', 500, F],
  ['RTL_ALT', 3000, I32], ['RTL_ALT_FINAL', 0, I16], ['RTL_LOIT_TIME', 5000, I32], ['LAND_SPEED', 50, I16],
  ['COMPASS_USE', 1, I8], ['COMPASS_USE2', 1, I8], ['COMPASS_USE3', 0, I8],
  ['COMPASS_DEV_ID', 658945, I32], ['COMPASS_DEV_ID2', 590114, I32], ['COMPASS_DEV_ID3', 0, I32],
  ['COMPASS_PRIO1_ID', 658945, I32], ['COMPASS_PRIO2_ID', 590114, I32], ['COMPASS_PRIO3_ID', 0, I32],
  ['COMPASS_ORIENT', 4, I8], ['COMPASS_ORIENT2', 0, I8], ['COMPASS_EXTERNAL', 1, I8], ['COMPASS_EXTERN2', 0, I8],
  ['COMPASS_OFS_X', 42, F], ['COMPASS_OFS_Y', -18, F], ['COMPASS_OFS_Z', 65, F],
  ['COMPASS_OFS2_X', 312, F], ['COMPASS_OFS2_Y', -418, F], ['COMPASS_OFS2_Z', 205, F],
  ['COMPASS_DIA_X', 1, F], ['COMPASS_DIA_Y', 1, F], ['COMPASS_DIA_Z', 1, F],
  ['COMPASS_DIA2_X', 1, F], ['COMPASS_DIA2_Y', 1, F], ['COMPASS_DIA2_Z', 1, F],
  ['COMPASS_MOT_X', 0, F], ['COMPASS_MOT_Y', 0, F], ['COMPASS_MOT_Z', 0, F], ['COMPASS_MOTCT', 0, I8],
  ['COMPASS_LEARN', 0, I8], ['COMPASS_AUTODEC', 1, I8],
  ['MOT_PWM_TYPE', 6, I8], ['MOT_PWM_MIN', 1000, I16], ['MOT_PWM_MAX', 2000, I16], ['ESC_CALIBRATION', 0, I8], ['MOT_SPIN_ARM', 0.08, F], ['MOT_SPIN_MIN', 0.12, F], ['MOT_SPIN_MAX', 0.95, F],
  ['MOT_THST_EXPO', 0.65, F], ['MOT_THST_HOVER', 0.32, F], ['MOT_BAT_VOLT_MAX', 25.2, F], ['MOT_BAT_VOLT_MIN', 19.8, F],
  ['SERVO1_FUNCTION', 33, I16], ['SERVO2_FUNCTION', 34, I16], ['SERVO3_FUNCTION', 35, I16], ['SERVO4_FUNCTION', 36, I16],
  ['SERVO5_FUNCTION', 0, I16], ['SERVO6_FUNCTION', 0, I16], ['SERVO7_FUNCTION', 0, I16], ['SERVO8_FUNCTION', 0, I16],
  ['SERVO9_FUNCTION', 0, I16], ['SERVO10_FUNCTION', 0, I16], ['SERVO11_FUNCTION', 0, I16], ['SERVO12_FUNCTION', 0, I16],
  ['SERVO13_FUNCTION', 0, I16], ['SERVO14_FUNCTION', 0, I16], ['SERVO15_FUNCTION', 0, I16], ['SERVO16_FUNCTION', 0, I16],
  ...Array.from({ length: 16 }, (_, i) => [[`SERVO${i + 1}_MIN`, 1100, I16], [`SERVO${i + 1}_TRIM`, 1500, I16], [`SERVO${i + 1}_MAX`, 1900, I16], [`SERVO${i + 1}_REVERSED`, 0, I8]]).flat() as [string, number, number][],
  ['AHRS_ORIENTATION', 0, I8],   ['SERVO_RATE', 50, I16], ['SERVO_DSHOT_RATE', 0, I8], ['SERVO_DSHOT_ESC', 0, I8], ['SERVO_BLH_AUTO', 0, I8],
  ['INS_ACCOFFS_X', 0.012, F], ['INS_ACCOFFS_Y', -0.034, F], ['INS_ACCOFFS_Z', 0.05, F],
  ['INS_GYRO_FILTER', 40, I16], ['INS_HNTCH_ENABLE', 1, I8], ['INS_HNTCH_FREQ', 80, F],
  ['AHRS_EKF_TYPE', 3, I8], ['AHRS_ORIENTATION', 0, I8], ['AHRS_TRIM_X', 0.002, F], ['AHRS_TRIM_Y', -0.004, F],
  ['EK3_ENABLE', 1, I8], ['EK3_SRC1_POSXY', 3, I8], ['EK3_SRC1_YAW', 3, I8],
  ['GPS1_TYPE', 2, I8], ['GPS2_TYPE', 0, I8], ['GPS_AUTO_SWITCH', 1, I8], ['GPS_AUTO_CONFIG', 1, I8], ['GPS_INJECT_TO', 127, I8],
  ['GPS_PRIMARY', 0, I8], ['GPS1_GNSS_MODE', 0, I8], ['GPS1_RATE_MS', 200, I16], ['GPS1_POS_X', 0.08, F], ['GPS1_POS_Y', 0, F],
  ['GPS1_POS_Z', -0.12, F], ['GPS2_GNSS_MODE', 0, I8], ['GPS2_RATE_MS', 200, I16],
  ['ATC_RAT_RLL_P', 0.135, F], ['ATC_RAT_RLL_I', 0.135, F], ['ATC_RAT_RLL_D', 0.0036, F],
  ['ATC_RAT_PIT_P', 0.135, F], ['ATC_RAT_PIT_I', 0.135, F], ['ATC_RAT_PIT_D', 0.0036, F],
  ['ATC_RAT_YAW_P', 0.18, F], ['ATC_RAT_YAW_I', 0.018, F], ['ATC_ANG_RLL_P', 4.5, F], ['ATC_ANG_PIT_P', 4.5, F],
  ['ATC_RAT_RLL_FF', 0, F], ['ATC_RAT_RLL_IMAX', 0.5, F], ['ATC_RAT_RLL_FLTT', 20, F], ['ATC_RAT_RLL_FLTD', 20, F], ['ATC_RAT_RLL_FLTE', 0, F], ['ATC_RAT_RLL_SMAX', 0, F],
  ['ATC_RAT_PIT_FF', 0, F], ['ATC_RAT_PIT_IMAX', 0.5, F], ['ATC_RAT_PIT_FLTT', 20, F], ['ATC_RAT_PIT_FLTD', 20, F], ['ATC_RAT_PIT_FLTE', 0, F], ['ATC_RAT_PIT_SMAX', 0, F],
  ['ATC_RAT_YAW_D', 0, F], ['ATC_RAT_YAW_FF', 0, F], ['ATC_RAT_YAW_IMAX', 0.5, F], ['ATC_RAT_YAW_FLTT', 20, F], ['ATC_RAT_YAW_FLTD', 0, F], ['ATC_RAT_YAW_FLTE', 2.5, F], ['ATC_RAT_YAW_SMAX', 0, F],
  ['ATC_ANG_YAW_P', 4.5, F], ['ATC_INPUT_TC', 0.15, F], ['ATC_ACCEL_R_MAX', 110000, F], ['ATC_ACCEL_P_MAX', 110000, F], ['ATC_ACCEL_Y_MAX', 27000, F],
  ['ATC_RATE_R_MAX', 0, F], ['ATC_RATE_P_MAX', 0, F], ['ATC_RATE_Y_MAX', 0, F],
  ['INS_ACCEL_FILTER', 20, I16], ['INS_HNTCH_MODE', 1, I8], ['INS_HNTCH_REF', 0.32, F], ['INS_HNTCH_BW', 40, F], ['INS_HNTCH_ATT', 40, F],
  ['INS_HNTCH_HMNCS', 3, I8], ['INS_HNTCH_OPTS', 0, I16], ['INS_HNTC2_ENABLE', 0, I8],
  ['AUTOTUNE_AXES', 7, I8], ['AUTOTUNE_AGGR', 0.1, F], ['AUTOTUNE_MIN_D', 0.001, F], ['GCS_PID_MASK', 0, I16],
  ['RC10_OPTION', 0, I16], ['RC11_OPTION', 0, I16], ['RC12_OPTION', 0, I16],
  ['WPNAV_SPEED', 1000, F], ['WPNAV_SPEED_UP', 250, F], ['WPNAV_SPEED_DN', 150, F], ['LOIT_SPEED', 1250, F],
  ['PILOT_SPEED_UP', 250, I16], ['ANGLE_MAX', 3000, I16], ['ARMING_CHECK', 1, I32], ['LOG_BITMASK', 176126, I32],
  ['BRD_SAFETY_DEFLT', 0, I8], ['NTF_LED_BRIGHT', 3, I8], ['TERRAIN_ENABLE', 1, I8],
];

interface Spin { until: number; pct: number }

/** A simulated ArduCopter that answers the protocol the configurator uses. */
export class DemoTransport implements Transport {
  readonly label = 'Demo vehicle · simulated';
  onData: (chunk: Uint8Array) => void = () => {};
  onClose: (reason?: string) => void = () => {};

  private params = new Map<string, { value: number; type: number; index: number }>();
  private parser = new MavParser();
  private timers: ReturnType<typeof setInterval>[] = [];
  private seq = 0;
  private t0 = Date.now();
  private spins = new Map<number, Spin>();
  private servoHold = new Map<number, number>();
  private accelStep = 0;
  private magCal: { start: number; ids: number[] } | null = null;
  private compassFixed = false;
  private open_ = false;

  constructor() {
    DEMO_PARAMS.forEach(([name, value, type], index) => this.params.set(name, { value, type, index }));
  }

  async open(): Promise<void> {
    this.open_ = true;
    this.t0 = Date.now();
    const every = (ms: number, fn: () => void) => this.timers.push(setInterval(fn, ms));
    every(1000, () => this.heartbeat());
    every(66, () => this.attitude());
    every(500, () => this.status());
    every(250, () => this.hud());
    every(200, () => this.rcAndServo());
    every(500, () => this.vibration());
    every(15000, () => this.prearmText());
    every(333, () => this.position());
    every(10, () => this.pumpLog());
    setTimeout(() => this.text(6, 'ArduCopter V4.6.2 (a8d29b1c)'), 300);
    setTimeout(() => this.text(6, 'CubeOrange+ 00320024 31335111 37373731'), 350);
    setTimeout(() => this.prearmText(), 2500);
  }

  async close(): Promise<void> {
    this.open_ = false;
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  async write(data: Uint8Array): Promise<void> {
    for (const msg of this.parser.push(data)) {
      const f = msg.fields as Record<string, any>;
      // Simulated serial latency
      setTimeout(() => this.handle(msg.name, f), 15);
    }
  }

  private emit(name: string, fields: Record<string, FieldValue>): void {
    if (!this.open_) return;
    this.onData(encodeFrame(name, fields, { sysid: 1, compid: 1, seq: this.seq++ & 0xff }));
  }

  private text(severity: number, text: string): void {
    this.emit('STATUSTEXT', { severity, text });
  }

  private ack(command: number, result: number): void {
    this.emit('COMMAND_ACK', { command, result });
  }

  private paramValue(name: string, index?: number): void {
    const p = this.params.get(name);
    if (!p) return;
    this.emit('PARAM_VALUE', {
      param_id: name, param_value: p.value, param_type: p.type,
      param_count: this.params.size, param_index: index ?? p.index,
    });
  }

  private handle(name: string, f: Record<string, any>): void {
    switch (name) {
      case 'PARAM_REQUEST_LIST': {
        const names = [...this.params.keys()];
        let i = 0;
        const t = setInterval(() => {
          for (let k = 0; k < 25 && i < names.length; k++, i++) {
            // Drop one parameter on the first pass so the gap filler gets exercised
            if (names[i] === 'ATC_RAT_YAW_I' && !this.droppedOnce) { this.droppedOnce = true; continue; }
            this.paramValue(names[i]);
          }
          if (i >= names.length) clearInterval(t);
        }, 30);
        break;
      }
      case 'PARAM_REQUEST_READ': {
        const entry = f.param_index >= 0 && f.param_index !== 65535
          ? [...this.params.entries()].find(([, p]) => p.index === f.param_index)
          : [f.param_id, this.params.get(f.param_id)];
        if (entry && entry[1]) this.paramValue(entry[0] as string);
        break;
      }
      case 'PARAM_SET': {
        const p = this.params.get(f.param_id);
        if (!p) return;
        p.value = p.type === F ? Math.fround(f.param_value) : Math.round(f.param_value);
        this.paramValue(f.param_id, 65535);
        break;
      }
      case 'COMMAND_LONG':
        this.command(f);
        break;
      case 'GPS_RTCM_DATA':
        this.onRtcm(f);
        break;
      case 'LOG_REQUEST_LIST':
        this.logList();
        break;
      case 'LOG_REQUEST_DATA':
        this.logRequest(f);
        break;
      case 'LOG_REQUEST_END':
        this.logStream = null;
        break;
      case 'LOG_ERASE':
        this.logs = [];
        this.logStream = null;
        break;
      case 'MISSION_REQUEST_LIST':
        if ((f.mission_type ?? 0) === 0) this.emit('MISSION_COUNT', { target_system: 255, target_component: 190, count: this.mission.length, mission_type: 0 });
        break;
      case 'MISSION_REQUEST_INT':
      case 'MISSION_REQUEST':
        this.sendMissionItem(f.seq);
        break;
      case 'MISSION_COUNT':
        this.missionUploadStart(f.count);
        break;
      case 'MISSION_ITEM_INT':
        this.missionUploadItem(f);
        break;
      case 'MISSION_CLEAR_ALL':
        this.mission = this.mission.slice(0, 1);
        this.emit('MISSION_ACK', { target_system: 255, target_component: 190, type: 0, mission_type: 0 });
        break;
    }
  }

  private droppedOnce = false;

  private command(f: Record<string, any>): void {
    const cmd = f.command;
    switch (cmd) {
      case MAV_CMD.REQUEST_MESSAGE:
        this.ack(cmd, 0);
        if (Math.round(f.param1) === 242) this.emit('HOME_POSITION', { latitude: HOME[0] * 1e7, longitude: HOME[1] * 1e7, altitude: 12000, x: 0, y: 0, z: 0, q: [1, 0, 0, 0], approach_x: 0, approach_y: 0, approach_z: 0 });
        if (Math.round(f.param1) === 148) {
          this.emit('AUTOPILOT_VERSION', {
            capabilities: 0xfbefn, flight_sw_version: (4 << 24) | (6 << 16) | (2 << 8) | 255,
            board_version: 1063 * 65536, vendor_id: 0x2dae, product_id: 0x1058,
          });
        }
        break;
      case MAV_CMD.PREFLIGHT_REBOOT_SHUTDOWN:
        this.ack(cmd, 0);
        this.text(6, 'Rebooting (simulated)');
        if (Math.round(f.param1) === 1) this.silentUntil = Date.now() + 4000;
        // Like ArduPilot: FORMAT_VERSION 0 wipes every parameter to its default at boot
        if (this.params.get('FORMAT_VERSION')?.value === 0) {
          DEMO_PARAMS.forEach(([name, value, type], index) => this.params.set(name, { value, type, index }));
          setTimeout(() => this.text(6, 'Parameters reset to defaults (simulated)'), 4200);
        }
        break;
      case MAV_CMD.RUN_PREARM_CHECKS:
        this.ack(cmd, 0);
        this.prearmText();
        break;
      case MAV_CMD.DO_SET_MODE:
        this.ack(cmd, 0);
        this.mode = Math.round(f.param2);
        break;
      case MAV_CMD.DO_MOTOR_TEST: {
        // param1 is the test order (1 = A); map it to the motor output like ArduPilot does
        const order = Math.round(f.param1);
        const count = Math.max(1, Math.round(f.param5));
        const secs = Math.min(f.param4, 10);
        const layout = motorLayout(this.params.get('FRAME_CLASS')?.value, this.params.get('FRAME_TYPE')?.value) ?? [];
        const motorFor = (o: number) => layout.find(m => m.order === o)?.motor ?? o;
        this.ack(cmd, 0);
        for (let k = 0; k < count; k++) {
          setTimeout(() => this.spins.set(motorFor(order + k), { until: Date.now() + secs * 1000, pct: f.param3 }), k * secs * 1000);
        }
        break;
      }
      case MAV_CMD.DO_SET_SERVO: {
        // Like ArduPilot: only outputs that no function is using (disabled, RC passthrough, RC input n)
        const out = Math.round(f.param1);
        const fn = this.params.get(`SERVO${out}_FUNCTION`)?.value;
        const free = fn !== undefined && (fn === 0 || fn === 1 || (fn >= 51 && fn <= 66));
        if (free) this.servoHold.set(out, Math.round(f.param2));
        else this.text(4, `ServoRelayEvent: Channel ${out} is already in use`);
        this.ack(cmd, free ? 0 : 4);
        break;
      }
      case MAV_CMD.PREFLIGHT_CALIBRATION:
        if (Math.round(f.param1) === 1) {
          // ArduPilot answers once the gyros have settled, about 1 to 2 s
          setTimeout(() => { this.ack(cmd, 0); this.text(6, 'Gyro calibration complete'); }, 1200);
        } else if (Math.round(f.param5) === 1) {
          this.ack(cmd, 0);
          this.accelStep = 1;
          setTimeout(() => this.emit('COMMAND_LONG', { command: MAV_CMD.ACCELCAL_VEHICLE_POS, param1: 1, target_system: 255, target_component: 190 }), 400);
        } else if (Math.round(f.param5) === 2) {
          this.ack(cmd, 0);
          this.text(6, 'Trim OK: roll=0.002 pitch=-0.004');
        } else {
          this.ack(cmd, 3);
        }
        break;
      case MAV_CMD.ACCELCAL_VEHICLE_POS:
        if (this.accelStep >= 1 && Math.round(f.param1) === this.accelStep) {
          this.accelStep++;
          setTimeout(() => {
            if (this.accelStep > 6) {
              this.accelStep = 0;
              // ArduPilot sends the result several times
              for (let k = 0; k < 4; k++) setTimeout(() => this.emit('COMMAND_LONG', { command: MAV_CMD.ACCELCAL_VEHICLE_POS, param1: 16777215, target_system: 255, target_component: 190 }), k * 400);
              this.text(6, 'Calibration successful');
            } else {
              this.emit('COMMAND_LONG', { command: MAV_CMD.ACCELCAL_VEHICLE_POS, param1: this.accelStep, target_system: 255, target_component: 190 });
            }
          }, 1200);
        }
        break;
      case MAV_CMD.DO_START_MAG_CAL:
        this.ack(cmd, 0);
        this.magCal = { start: Date.now(), ids: [0, 1] };
        this.runMagCal();
        break;
      case MAV_CMD.DO_CANCEL_MAG_CAL:
        this.ack(cmd, 0);
        this.magCal = null;
        break;
      default:
        this.ack(cmd, 3);
    }
  }

  private mode = 0;

  private runMagCal(): void {
    const tick = setInterval(() => {
      const cal = this.magCal;
      if (!cal) { clearInterval(tick); return; }
      const elapsed = (Date.now() - cal.start) / 1000;
      cal.ids.forEach((id, k) => {
        const pct = Math.min(100, Math.round(elapsed * (14 - k * 2)));
        if (pct < 100) {
          this.emit('MAG_CAL_PROGRESS', { compass_id: id, cal_mask: 3, cal_status: pct < 50 ? 2 : 3, attempt: 1, completion_pct: pct, completion_mask: [] });
        }
      });
      if (elapsed > 100 / 10) {
        clearInterval(tick);
        cal.ids.forEach((id, k) => this.emit('MAG_CAL_REPORT', {
          compass_id: id, cal_mask: 3, cal_status: 4, autosaved: 1, fitness: 4.2 + k * 3.1,
          ofs_x: k ? 96 : 40, ofs_y: k ? -131 : -20, ofs_z: k ? 61 : 63, diag_x: 1, diag_y: 1, diag_z: 1,
        }));
        const set = (n: string, v: number) => { const p = this.params.get(n); if (p) p.value = v; };
        set('COMPASS_OFS2_X', 96); set('COMPASS_OFS2_Y', -131); set('COMPASS_OFS2_Z', 61);
        this.compassFixed = true;
        this.magCal = null;
        this.text(6, 'Mag calibration successful, reboot to apply');
      }
    }, 250);
  }

  private prearmText(): void {
    if (!this.compassFixed) this.text(4, 'PreArm: Compass offsets too high');
    this.text(4, 'PreArm: Throttle below failsafe');
  }

  /** Simulated reboot: no heartbeat for a few seconds, like a real board restarting. */
  private silentUntil = 0;

  private heartbeat(): void {
    if (Date.now() < this.silentUntil) return;
    this.emit('HEARTBEAT', { type: 2, autopilot: 3, base_mode: 0x51, custom_mode: this.mode, system_status: 3, mavlink_version: 3 });
    this.emit('MISSION_CURRENT', { seq: this.mission.length > 1 ? 1 : 0, total: Math.max(0, this.mission.length - 1), mission_state: this.mission.length > 1 ? 2 : 1, mission_mode: 0 });
  }

  private t(): number { return (Date.now() - this.t0) / 1000; }

  private attitude(): void {
    const t = this.t();
    this.emit('ATTITUDE', {
      time_boot_ms: Math.round(t * 1000),
      roll: 0.03 * Math.sin(t * 0.9), pitch: -0.02 + 0.025 * Math.sin(t * 0.7 + 1),
      yaw: ((271 + 25 * Math.sin(t * 0.15)) * Math.PI) / 180 - 2 * Math.PI,
      rollspeed: 0, pitchspeed: 0, yawspeed: 0,
    });
    const mask = this.params.get('GCS_PID_MASK')?.value ?? 0;
    for (let axis = 1; axis <= 4; axis++) {
      if (!(mask & (1 << (axis - 1)))) continue;
      // Stick doublets through the rate loop: achieved lags desired with a little overshoot and noise
      const ph = axis * 0.7;
      const desired = axis === 4 ? 0.3 * Math.sin(t * 1.1) : (axis === 3 ? 30 : 60) * Math.sin(t * 2.2 + ph) * (Math.sin(t * 0.35 + ph) > 0 ? 1 : 0.15);
      const lag = axis === 4 ? 0.3 * Math.sin(t * 1.1 - 0.2) : (axis === 3 ? 30 : 60) * 1.06 * Math.sin(t * 2.2 + ph - 0.18) * (Math.sin(t * 0.35 + ph - 0.05) > 0 ? 1 : 0.15);
      const achieved = lag + (Math.random() - 0.5) * (axis === 4 ? 0.05 : 3);
      const err = desired - achieved;
      const kp = axis === 3 ? 0.18 : 0.135;
      this.emit('PID_TUNING', {
        axis, desired, achieved, FF: 0, P: err * kp * 0.02, I: 0.02 * Math.sin(t * 0.2 + ph), D: -err * 0.0036 * 0.5, SRate: 0, PDmod: 1,
      });
    }
  }

  private position(): void {
    const t = this.t();
    this.emit('GLOBAL_POSITION_INT', {
      time_boot_ms: Math.round(t * 1000), lat: Math.round(HOME[0] * 1e7), lon: Math.round(HOME[1] * 1e7), alt: 12000, relative_alt: 100,
      vx: 0, vy: 0, vz: 0, hdg: Math.round((((271 + 25 * Math.sin(t * 0.15)) + 360) % 360) * 100),
    });
  }

  // ------------------------------------------------------------ onboard logs

  private logs: { id: number; seconds: number; timeUtc: number; data?: Uint8Array }[] = [
    { id: 1, seconds: 45, timeUtc: 1795500000 },
    { id: 2, seconds: 90, timeUtc: 1795586400 },
    { id: 3, seconds: 70, timeUtc: 1795672800 },
  ];
  private logStream: { log: Uint8Array; id: number; ofs: number; end: number; firstPass: boolean } | null = null;
  private droppedLogs = new Set<number>();

  private logBytes(id: number): Uint8Array | undefined {
    const l = this.logs.find(x => x.id === id);
    if (!l) return undefined;
    if (!l.data) {
      const params: [string, number][] = [...this.params.entries()].map(([n, p]) => [n, p.value]);
      l.data = buildDemoLog(l.seconds, id * 7919, params);
    }
    return l.data;
  }

  private logList(): void {
    if (!this.logs.length) {
      this.emit('LOG_ENTRY', { id: 0, num_logs: 0, last_log_num: 0, time_utc: 0, size: 0 });
      return;
    }
    const last = this.logs[this.logs.length - 1].id;
    this.logs.forEach((l, k) => setTimeout(() => {
      this.emit('LOG_ENTRY', { id: l.id, num_logs: this.logs.length, last_log_num: last, time_utc: l.timeUtc, size: this.logBytes(l.id)!.length });
    }, k * 20));
  }

  private logRequest(f: Record<string, any>): void {
    // ArduPilot ignores a new request while it is still streaming the previous one
    if (this.logStream) return;
    const log = this.logBytes(f.id);
    if (!log) return;
    const end = Math.min(log.length, f.ofs + Math.min(f.count, 0xffffffff - f.ofs));
    const firstPass = !this.droppedLogs.has(f.id);
    this.droppedLogs.add(f.id);
    this.logStream = { log, id: f.id, ofs: f.ofs, end, firstPass };
  }

  /** About 90 kB/s, like a USB link with other streams running. Drops a few packets on the first pass. */
  private pumpLog(): void {
    const s = this.logStream;
    if (!s) return;
    for (let k = 0; k < 10 && s.ofs < s.end; k++) {
      const count = Math.min(90, s.end - s.ofs);
      const chunk = Array.from(s.log.subarray(s.ofs, s.ofs + count));
      while (chunk.length < 90) chunk.push(0);
      const idx = s.ofs / 90;
      if (!(s.firstPass && (idx % 157 === 37 || idx % 401 === 3))) this.emit('LOG_DATA', { id: s.id, ofs: s.ofs, count, data: chunk });
      s.ofs += count;
    }
    if (s.ofs >= s.end) this.logStream = null;
  }

  // ------------------------------------------------------------ mission

  private mission: MissionWire[] = DEMO_MISSION.map(([command, frame, lat, lon, alt, p1], seq) => ({ seq, command, frame, lat, lon, alt, p1 }));
  private upload: { count: number; items: MissionWire[]; next: number; timer: ReturnType<typeof setTimeout> | null; dropped: boolean } | null = null;
  private uploadsDone = 0;

  private sendMissionItem(seq: number): void {
    const it = this.mission[seq];
    if (!it) {
      this.emit('MISSION_ACK', { target_system: 255, target_component: 190, type: 13, mission_type: 0 });
      return;
    }
    this.emit('MISSION_ITEM_INT', {
      target_system: 255, target_component: 190, seq, frame: it.frame, command: it.command, current: seq === 0 ? 1 : 0, autocontinue: 1,
      param1: it.p1, param2: it.p2 ?? 0, param3: it.p3 ?? 0, param4: it.p4 ?? 0, x: Math.round(it.lat * 1e7), y: Math.round(it.lon * 1e7), z: it.alt, mission_type: 0,
    });
  }

  private missionUploadStart(count: number): void {
    if (this.upload?.timer) clearTimeout(this.upload.timer);
    if (count > 700) { this.emit('MISSION_ACK', { target_system: 255, target_component: 190, type: 4, mission_type: 0 }); return; }
    this.upload = { count, items: [], next: 0, timer: null, dropped: this.uploadsDone > 0 };
    if (count === 0) { this.mission = this.mission.slice(0, 1); this.missionAck(); return; }
    this.requestNext();
  }

  private requestNext(): void {
    const u = this.upload;
    if (!u) return;
    this.emit('MISSION_REQUEST_INT', { target_system: 255, target_component: 190, seq: u.next, mission_type: 0 });
    if (u.timer) clearTimeout(u.timer);
    // Re-request after a timeout, like ArduPilot does when an item goes missing
    u.timer = setTimeout(() => this.requestNext(), 600);
  }

  private missionUploadItem(f: Record<string, any>): void {
    const u = this.upload;
    if (!u || f.seq !== u.next) return;
    // Lose one item on the first upload so the retry path runs
    if (!u.dropped && f.seq === 2) { u.dropped = true; return; }
    if (!(f.command in DEMO_KNOWN_CMDS)) {
      if (u.timer) clearTimeout(u.timer);
      this.upload = null;
      this.emit('MISSION_ACK', { target_system: 255, target_component: 190, type: 3, mission_type: 0 });
      return;
    }
    u.items[f.seq] = { seq: f.seq, command: f.command, frame: f.frame, lat: f.x / 1e7, lon: f.y / 1e7, alt: f.z, p1: f.param1, p2: f.param2, p3: f.param3, p4: f.param4 };
    u.next++;
    if (u.next < u.count) { this.requestNext(); return; }
    if (u.timer) clearTimeout(u.timer);
    // ArduPilot keeps its own home in slot 0
    this.mission = [this.mission[0], ...u.items.slice(1)];
    this.missionAck();
  }

  private missionAck(): void {
    this.upload = null;
    this.uploadsDone++;
    this.emit('MISSION_ACK', { target_system: 255, target_component: 190, type: 0, mission_type: 0 });
  }

  /** Pack truth for the battery simulation; the FC's reading depends on VOLT_MULT and AMP_PERVLT. */
  private battery(): { volts: number; amps: number; mah: number } {
    const p = (n: string) => this.params.get(n)?.value ?? 0;
    const spinning = [...this.spins.values()].filter(s => s.until > Date.now()).length;
    const trueAmps = 1.6 + spinning * 3.2;
    const trueVolts = 24.62 - (Date.now() - this.t0) / 1e6 - trueAmps * 0.012;
    this.mah += (trueAmps * 1000 * 0.5) / 3600;
    return { volts: trueVolts * p('BATT_VOLT_MULT') / 12.32, amps: trueAmps * p('BATT_AMP_PERVLT') / 17.9, mah: this.mah };
  }

  private mah = 0;

  // RTCM received from the GCS
  readonly rtcm = { packets: 0, frames: 0, bad: 0, lastAt: 0, firstAt: 0, types: new Map<number, number>() };
  private reassembler = new RtcmReassembler();
  private rtcmFramer = new RtcmFramer();

  private onRtcm(f: Record<string, any>): void {
    this.rtcm.packets++;
    const data = Uint8Array.from((f.data as number[]).slice(0, f.len));
    const frame = this.reassembler.push(f.flags, data);
    if (!frame) return;
    // A real receiver frames the bytes itself; CRC errors here would mean the GCS split them wrong
    const frames = this.rtcmFramer.push(frame);
    this.rtcm.bad = this.rtcmFramer.stats.crcErrors;
    for (const fr of frames) {
      this.rtcm.frames++;
      this.rtcm.types.set(fr.type, (this.rtcm.types.get(fr.type) ?? 0) + 1);
      const now = Date.now();
      if (!this.rtcm.lastAt || now - this.rtcm.lastAt > 6000) this.rtcm.firstAt = now;
      this.rtcm.lastAt = now;
    }
  }

  /** 3D fix without corrections, float after 3 s of corrections, fixed after 12 s. */
  private gpsState(): { fix: number; hAcc: number; vAcc: number; sats: number } {
    const now = Date.now();
    const live = this.rtcm.lastAt && now - this.rtcm.lastAt < 6000;
    const streamed = live ? (now - this.rtcm.firstAt) / 1000 : 0;
    if (streamed > 12) return { fix: 6, hAcc: 0.014, vAcc: 0.021, sats: 24 };
    if (streamed > 3) return { fix: 5, hAcc: 0.32, vAcc: 0.48, sats: 23 };
    return { fix: 3, hAcc: 1.4, vAcc: 2.1, sats: 19 };
  }

  private status(): void {
    const t = this.t();
    const bat = this.battery();
    const present = 0x01 | 0x02 | 0x04 | 0x08 | 0x20 | 0x10000 | 0x20000 | 0x40000 | 0x80000 | 0x200000 | 0x1000000 | 0x2000000 | 0x10000000;
    const health = present & ~(this.compassFixed ? 0x10000000 : 0x80000 | 0x10000000);
    this.emit('SYS_STATUS', {
      onboard_control_sensors_present: present, onboard_control_sensors_enabled: present,
      onboard_control_sensors_health: health, load: 312, voltage_battery: Math.round(bat.volts * 1000),
      current_battery: Math.round(bat.amps * 100), battery_remaining: 97,
    });
    const voltages = [Math.round(bat.volts * 1000), ...Array(9).fill(65535)];
    this.emit('BATTERY_STATUS', {
      id: 0, battery_function: 0, type: 1, temperature: 32767, voltages, current_battery: Math.round(bat.amps * 100),
      current_consumed: Math.round(bat.mah), energy_consumed: -1, battery_remaining: 97, voltages_ext: [0, 0, 0, 0],
    });
    const g = this.gpsState();
    const noise = (m: number) => (Math.random() - 0.5) * 2 * m * 1e7 / 111320;
    this.emit('GPS_RAW_INT', {
      time_usec: Math.round(t * 1e6), fix_type: g.fix, satellites_visible: g.sats, eph: g.fix >= 5 ? 58 : 82, epv: g.fix >= 5 ? 90 : 130,
      lat: Math.round(-320560000 + noise(g.hAcc)), lon: Math.round(1157480000 + noise(g.hAcc)), alt: 12000,
      h_acc: Math.round(g.hAcc * 1000), v_acc: Math.round(g.vAcc * 1000), alt_ellipsoid: 42000,
    });
  }

  private hud(): void {
    this.emit('VFR_HUD', { airspeed: 0, groundspeed: 0.02, heading: 271, throttle: 0, alt: 0.1, climb: 0 });
  }

  private rcAndServo(): void {
    const t = this.t();
    // A pilot moving the sticks to the ends for 10 s, then leaving them centred with throttle down for 10 s
    const sweeping = t % 20 < 10;
    const stick = (phase: number) => Math.round(1500 + (sweeping ? 512 : 0) * Math.sin(t * 1.6 + phase) + (sweeping ? 0 : Math.round(Math.sin(t * 7 + phase) * 2)));
    const thr = sweeping ? Math.round(1500 + 512 * Math.sin(t * 1.1)) : 988;
    const ch = [stick(0), stick(1.3), thr, stick(2.1), 1165, 1000, 1500, 1000, 1000, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 0, 0];
    const fields: Record<string, FieldValue> = { time_boot_ms: Math.round(t * 1000), chancount: 16, rssi: 214 };
    ch.forEach((v, i) => { fields[`chan${i + 1}_raw`] = v; });
    this.emit('RC_CHANNELS', fields);

    const now = Date.now();
    const out: Record<string, FieldValue> = { time_usec: Math.round(t * 1e6), port: 0 };
    for (let m = 1; m <= 16; m++) {
      const spin = this.spins.get(m);
      let v = m <= 4 ? 1000 : this.servoHold.get(m) ?? 0;
      if (spin && spin.until > now) v = Math.round(1000 + spin.pct * 10);
      else if (spin) this.spins.delete(m);
      out[`servo${m}_raw`] = v;
    }
    this.emit('SERVO_OUTPUT_RAW', out);
  }

  private vibration(): void {
    const t = this.t();
    this.emit('VIBRATION', {
      time_usec: Math.round(t * 1e6), vibration_x: 5.2 + Math.sin(t) * 0.6, vibration_y: 6.1 + Math.cos(t) * 0.7,
      vibration_z: 10.4 + Math.sin(t * 1.3) * 1.2, clipping_0: 0, clipping_1: 0, clipping_2: 0,
    });
  }
}
