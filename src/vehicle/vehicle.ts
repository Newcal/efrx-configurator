import { batch, computed, signal } from '@preact/signals';
import { MavParser, encodeFrame } from '../mavlink/codec';
import {
  ACCELCAL_POS, MAV_AUTOPILOT_ARDUPILOTMEGA, MAV_CMD, MAV_MODE_FLAG_CUSTOM_MODE_ENABLED,
  MAV_MODE_FLAG_SAFETY_ARMED, MAV_RESULT, MAV_TYPE_GCS, REQUEST_STREAMS, vehicleFamily,
} from '../mavlink/enums';
import type { FieldValue, MavMessage } from '../mavlink/types';
import type { Transport } from '../link/transport';
import { packRtcm } from '../gnss/rtcm';

const GCS_SYSID = 255;
const GCS_COMPID = 190;
const RAD = 180 / Math.PI;

export interface Param { name: string; value: number; type: number; index: number }
export interface GpsDetail {
  time: number; fix: number; sats: number; lat: number; lon: number; alt: number; eph: number; epv: number;
  hAcc: number | null; vAcc: number | null; yaw: number | null; dgpsAge: number | null;
}
export interface RtkBaseline {
  time: number; health: number; rate: number; nsats: number; coords: number; a: number; b: number; c: number;
  accuracy: number; hypotheses: number; ageMs: number;
}
export interface BatteryState {
  time: number; id: number; voltage: number; cells: number[]; current: number | null; consumed: number | null;
  remaining: number | null; temperature: number | null; timeRemaining: number | null;
}
export interface StatusText { time: number; severity: number; text: string }
export interface AccelCalState { active: boolean; position: number | null; message: string }
export interface MagCalState {
  active: boolean;
  progress: Record<number, number>;
  status: Record<number, string>;
  fitness: Record<number, number>;
  finished: boolean;
}

const MAG_CAL_STATUS = ['Not started', 'Waiting to start', 'Running step 1', 'Running step 2', 'Success', 'Failed',
  'Bad orientation', 'Bad radius'];

interface PendingCommand { resolve: (result: number) => void; timer: ReturnType<typeof setTimeout> }
interface PendingParam { resolve: (ok: boolean) => void; value: number }

export class Vehicle {
  // Link
  readonly connected = signal(false);
  readonly linkLabel = signal('');
  readonly linkError = signal('');
  readonly lastHeartbeat = signal(0);
  readonly now = signal(Date.now());
  readonly linkOk = computed(() => this.connected.value && this.now.value - this.lastHeartbeat.value < 3000);
  readonly rxStats = signal({ frames: 0, lost: 0, crcErrors: 0 });

  // Identity
  readonly sysid = signal(0);
  readonly compid = signal(0);
  readonly mavType = signal(0);
  readonly family = computed(() => vehicleFamily(this.mavType.value));
  readonly baseMode = signal(0);
  readonly customMode = signal(0);
  readonly armed = computed(() => (this.baseMode.value & MAV_MODE_FLAG_SAFETY_ARMED) !== 0);
  readonly version = signal('');
  readonly boardVersion = signal(0);

  // Telemetry
  readonly attitude = signal({ roll: 0, pitch: 0, yaw: 0 });
  readonly sys = signal({ present: 0, enabled: 0, health: 0, voltage: 0, current: -1, remaining: -1, load: 0 });
  readonly gps = signal({ fix: 0, sats: 0, hdop: 0 });
  /** Full GPS_RAW_INT / GPS2_RAW per receiver: [0] = GPS1, [1] = GPS2. */
  readonly gpsDetail = signal<(GpsDetail | null)[]>([null, null]);
  readonly gpsRtk = signal<(RtkBaseline | null)[]>([null, null]);
  readonly batteries = signal<Record<number, BatteryState>>({});
  readonly vfr = signal({ alt: 0, groundspeed: 0, throttle: 0, heading: 0, climb: 0 });
  /** EKF position from GLOBAL_POSITION_INT (null until the first one). */
  readonly position = signal<{ lat: number; lon: number; relAlt: number; heading: number } | null>(null);
  readonly home = signal<{ lat: number; lon: number; alt: number } | null>(null);
  readonly missionSeq = signal(-1);
  readonly rc = signal({ channels: [] as number[], count: 0, rssi: 255 });
  readonly servo = signal([] as number[]);
  readonly vibe = signal({ x: 0, y: 0, z: 0, clip: [0, 0, 0] });
  readonly statusTexts = signal([] as StatusText[]);
  readonly prearm = computed(() => {
    const cutoff = this.now.value - 40000;
    const seen = new Map<string, StatusText>();
    for (const s of this.statusTexts.value) {
      if (s.time >= cutoff && /^(PreArm|Arm):/i.test(s.text)) seen.set(s.text, s);
    }
    return [...seen.values()];
  });

  // Parameters
  readonly params = signal(new Map<string, Param>());
  readonly paramCount = signal(0);
  readonly paramsLoaded = signal(false);
  readonly paramProgress = computed(() => this.paramCount.value ? this.params.value.size / this.paramCount.value : 0);

  // Calibration
  readonly accelCal = signal<AccelCalState>({ active: false, position: null, message: '' });
  readonly magCal = signal<MagCalState>({ active: false, progress: {}, status: {}, fitness: {}, finished: false });

  private transport: Transport | null = null;
  /** The open link, for code that needs the underlying port (firmware update reconnect). */
  get link(): Transport | null { return this.transport; }
  private parser = new MavParser();
  private seq = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private paramTimer: ReturnType<typeof setTimeout> | null = null;
  private paramRetryRounds = 0;
  private pendingCommands = new Map<number, PendingCommand>();
  private pendingParams = new Map<string, PendingParam>();
  private initialised = false;
  private paramBuffer = new Map<string, Param>();
  private paramFlush: ReturnType<typeof setTimeout> | null = null;

  async connect(transport: Transport): Promise<void> {
    await this.disconnect();
    this.parser = new MavParser();
    this.initialised = false;
    this.transport = transport;
    transport.onData = chunk => this.onData(chunk);
    transport.onClose = reason => {
      this.linkError.value = reason ?? '';
      void this.disconnect();
    };
    await transport.open();
    batch(() => {
      this.connected.value = true;
      this.linkLabel.value = transport.label;
      this.linkError.value = '';
      this.sysid.value = 0;
      this.compid.value = 0;
      this.params.value = new Map();
      this.paramCount.value = 0;
      this.paramsLoaded.value = false;
      this.statusTexts.value = [];
      this.version.value = '';
      this.gpsDetail.value = [null, null];
      this.gpsRtk.value = [null, null];
      this.batteries.value = {};
    });
    this.heartbeatTimer = setInterval(() => this.sendHeartbeat(), 1000);
    this.tickTimer = setInterval(() => {
      this.now.value = Date.now();
      this.rxStats.value = { ...this.parser.stats };
    }, 500);
    this.sendHeartbeat();
  }

  async disconnect(): Promise<void> {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.paramTimer) clearTimeout(this.paramTimer);
    this.heartbeatTimer = this.tickTimer = this.paramTimer = null;
    for (const p of this.pendingCommands.values()) { clearTimeout(p.timer); p.resolve(-1); }
    this.pendingCommands.clear();
    for (const p of this.pendingParams.values()) p.resolve(false);
    this.pendingParams.clear();
    const t = this.transport;
    this.transport = null;
    this.connected.value = false;
    this.lastHeartbeat.value = 0;
    this.position.value = null;
    this.home.value = null;
    this.missionSeq.value = -1;
    if (t) await t.close();
  }

  // ---------------------------------------------------------------- sending

  send(name: string, fields: Record<string, FieldValue | undefined>): void {
    if (!this.transport) return;
    const frame = encodeFrame(name, fields, { sysid: GCS_SYSID, compid: GCS_COMPID, seq: this.seq++ & 0xff });
    void this.transport.write(frame).catch(err => { this.linkError.value = String(err); });
  }

  private sendHeartbeat(): void {
    this.send('HEARTBEAT', { type: MAV_TYPE_GCS, autopilot: 8, base_mode: 0, custom_mode: 0, system_status: 4, mavlink_version: 3 });
  }

  target() {
    return { target_system: this.sysid.value, target_component: this.compid.value };
  }

  /** COMMAND_LONG with retries. Resolves with MAV_RESULT, or -1 on timeout. */
  command(cmd: number, p: number[] = [], timeoutMs = 1500, retries = 2): Promise<number> {
    const prev = this.pendingCommands.get(cmd);
    if (prev) { clearTimeout(prev.timer); prev.resolve(-1); }
    return new Promise(resolve => {
      let attempt = 0;
      const fire = () => {
        this.send('COMMAND_LONG', {
          ...this.target(), command: cmd, confirmation: attempt,
          param1: p[0] ?? 0, param2: p[1] ?? 0, param3: p[2] ?? 0, param4: p[3] ?? 0,
          param5: p[4] ?? 0, param6: p[5] ?? 0, param7: p[6] ?? 0,
        });
        const timer = setTimeout(() => {
          if (attempt++ < retries) fire();
          else { this.pendingCommands.delete(cmd); resolve(-1); }
        }, timeoutMs);
        this.pendingCommands.set(cmd, { resolve, timer });
      };
      fire();
    });
  }

  static resultText(result: number): string {
    return result === -1 ? 'No response' : (MAV_RESULT[result] ?? `Result ${result}`);
  }

  // ---------------------------------------------------------------- params

  requestParams(): void {
    this.paramRetryRounds = 0;
    this.paramBuffer.clear();
    batch(() => {
      this.params.value = new Map();
      this.paramCount.value = 0;
      this.paramsLoaded.value = false;
    });
    this.send('PARAM_REQUEST_LIST', this.target());
    this.armParamTimer();
  }

  private armParamTimer(): void {
    if (this.paramTimer) clearTimeout(this.paramTimer);
    this.paramTimer = setTimeout(() => this.checkParamGaps(), 1500);
  }

  private checkParamGaps(): void {
    this.flushParams();
    const count = this.paramCount.value;
    if (!count) {
      if (this.paramRetryRounds++ < 3) { this.send('PARAM_REQUEST_LIST', this.target()); this.armParamTimer(); }
      return;
    }
    const have = new Set([...this.params.value.values()].map(p => p.index));
    const missing: number[] = [];
    for (let i = 0; i < count; i++) if (!have.has(i)) missing.push(i);
    if (!missing.length) { this.paramsLoaded.value = true; return; }
    if (this.paramRetryRounds++ > 6) { this.paramsLoaded.value = true; return; }
    for (const idx of missing.slice(0, 40)) {
      this.send('PARAM_REQUEST_READ', { ...this.target(), param_id: '', param_index: idx });
    }
    this.armParamTimer();
  }

  private flushParams(): void {
    if (this.paramFlush) { clearTimeout(this.paramFlush); this.paramFlush = null; }
    if (!this.paramBuffer.size) return;
    const next = new Map(this.params.value);
    for (const [k, v] of this.paramBuffer) next.set(k, v);
    this.paramBuffer.clear();
    this.params.value = next;
  }

  param(name: string): number | undefined {
    return this.params.value.get(name)?.value;
  }

  /** Write one parameter and wait for the PARAM_VALUE echo. */
  setParam(name: string, value: number): Promise<boolean> {
    const p = this.params.value.get(name);
    const type = p?.type ?? 9;
    return new Promise(resolve => {
      let attempt = 0;
      const fire = () => {
        this.send('PARAM_SET', { ...this.target(), param_id: name, param_value: value, param_type: type });
        setTimeout(() => {
          if (!this.pendingParams.has(name)) return;
          if (attempt++ < 3) fire();
          else { this.pendingParams.delete(name); resolve(false); }
        }, 800);
      };
      this.pendingParams.set(name, { resolve, value });
      fire();
    });
  }

  async setParams(changes: Record<string, number>): Promise<string[]> {
    const failed: string[] = [];
    for (const [name, value] of Object.entries(changes)) {
      if (!(await this.setParam(name, value))) failed.push(name);
    }
    return failed;
  }

  paramFileText(): string {
    const lines = [...this.params.value.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(p => `${p.name},${formatParamValue(p.value, p.type)}`);
    return `# EFRX Configurator parameter backup\n# ${new Date().toISOString()} ${this.version.value}\n${lines.join('\n')}\n`;
  }

  // ---------------------------------------------------------------- actions

  reboot(): Promise<number> {
    return this.command(MAV_CMD.PREFLIGHT_REBOOT_SHUTDOWN, [1]);
  }

  runPrearmChecks(): Promise<number> {
    return this.command(MAV_CMD.RUN_PREARM_CHECKS);
  }

  setMode(customMode: number): Promise<number> {
    return this.command(MAV_CMD.DO_SET_MODE, [MAV_MODE_FLAG_CUSTOM_MODE_ENABLED, customMode]);
  }

  async startAccelCal(): Promise<number> {
    this.accelCal.value = { active: true, position: null, message: 'Starting accelerometer calibration' };
    const r = await this.command(MAV_CMD.PREFLIGHT_CALIBRATION, [0, 0, 0, 0, 1]);
    if (r !== 0 && r !== 5) this.accelCal.value = { active: false, position: null, message: `Could not start: ${Vehicle.resultText(r)}` };
    return r;
  }

  /** Tell the autopilot the vehicle is in the position it asked for. */
  accelCalConfirm(): void {
    const pos = this.accelCal.value.position;
    if (pos === null) return;
    this.send('COMMAND_LONG', { ...this.target(), command: MAV_CMD.ACCELCAL_VEHICLE_POS, param1: pos });
    this.accelCal.value = { ...this.accelCal.value, message: 'Sampling, hold still' };
  }

  cancelAccelCal(): void {
    this.accelCal.value = { active: false, position: null, message: 'Cancelled' };
  }

  /** Gyro offset calibration; the vehicle must be completely still. */
  gyroCal(): Promise<number> {
    return this.command(MAV_CMD.PREFLIGHT_CALIBRATION, [1, 0, 0, 0, 0], 10000, 0);
  }

  levelCal(): Promise<number> {
    return this.command(MAV_CMD.PREFLIGHT_CALIBRATION, [0, 0, 0, 0, 2]);
  }

  async startMagCal(): Promise<number> {
    this.magCal.value = { active: true, progress: {}, status: {}, fitness: {}, finished: false };
    // mag mask 0 = all, retry on failure, autosave, no delay, no autoreboot
    const r = await this.command(MAV_CMD.DO_START_MAG_CAL, [0, 1, 1, 0, 0]);
    if (r !== 0) this.magCal.value = { ...this.magCal.value, active: false };
    return r;
  }

  cancelMagCal(): Promise<number> {
    this.magCal.value = { ...this.magCal.value, active: false };
    return this.command(MAV_CMD.DO_CANCEL_MAG_CAL, [0]);
  }

  /** ArduPilot motor test. motor is 1 based in test order (A, B, C...). */
  /** Drive one output to a PWM value (MAV_CMD_DO_SET_SERVO). ArduPilot only accepts outputs not in use by a function. */
  setServo(output: number, pwm: number): Promise<number> {
    return this.command(MAV_CMD.DO_SET_SERVO, [output, pwm], 1500, 1);
  }

  motorTest(motor: number, throttlePct: number, seconds: number, count = 1): Promise<number> {
    return this.command(MAV_CMD.DO_MOTOR_TEST, [motor, 0, throttlePct, seconds, count, 0], 1500, 1);
  }

  // ---------------------------------------------------------------- receiving

  private onData(chunk: Uint8Array): void {
    for (const msg of this.parser.push(chunk)) this.handle(msg);
  }

  private listeners = new Set<(msg: MavMessage) => void>();

  /** Subscribe to every message from the connected vehicle. Returns the unsubscribe function. */
  onMessage(fn: (msg: MavMessage) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private handle(msg: MavMessage): void {
    const f = msg.fields as Record<string, any>;
    if (this.listeners.size && (!this.sysid.value || msg.sysid === this.sysid.value)) {
      for (const l of this.listeners) {
        try { l(msg); } catch (err) { console.error(err); }
      }
    }

    if (msg.name === 'HEARTBEAT') {
      if (f.autopilot !== MAV_AUTOPILOT_ARDUPILOTMEGA || f.type === MAV_TYPE_GCS) return;
      if (!this.sysid.value || (this.sysid.value === msg.sysid && this.compid.value === msg.compid) || !this.initialised) {
        batch(() => {
          this.sysid.value = msg.sysid;
          this.compid.value = msg.compid;
          this.mavType.value = f.type;
          this.baseMode.value = f.base_mode;
          this.customMode.value = f.custom_mode;
          this.lastHeartbeat.value = Date.now();
        });
        if (!this.initialised) {
          this.initialised = true;
          this.onFirstHeartbeat();
        }
      }
      return;
    }
    if (this.sysid.value && msg.sysid !== this.sysid.value) return;

    switch (msg.name) {
      case 'ATTITUDE':
        this.attitude.value = { roll: f.roll * RAD, pitch: f.pitch * RAD, yaw: ((f.yaw * RAD) + 360) % 360 };
        break;
      case 'SYS_STATUS':
        this.sys.value = {
          present: f.onboard_control_sensors_present, enabled: f.onboard_control_sensors_enabled,
          health: f.onboard_control_sensors_health, voltage: f.voltage_battery / 1000,
          current: f.current_battery / 100, remaining: f.battery_remaining, load: f.load / 10,
        };
        break;
      case 'GPS_RAW_INT':
        this.gps.value = { fix: f.fix_type, sats: f.satellites_visible, hdop: f.eph / 100 };
        this.setGps(0, f);
        break;
      case 'GPS2_RAW':
        this.setGps(1, f);
        break;
      case 'GPS_RTK':
      case 'GPS2_RTK': {
        const i = msg.name === 'GPS_RTK' ? 0 : 1;
        const next = this.gpsRtk.value.slice();
        next[i] = {
          time: Date.now(), health: f.rtk_health, rate: f.rtk_rate, nsats: f.nsats, coords: f.baseline_coords_type,
          a: f.baseline_a_mm / 1000, b: f.baseline_b_mm / 1000, c: f.baseline_c_mm / 1000, accuracy: f.accuracy,
          hypotheses: f.iar_num_hypotheses, ageMs: f.time_last_baseline_ms,
        };
        this.gpsRtk.value = next;
        break;
      }
      case 'BATTERY_STATUS':
        this.onBatteryStatus(f);
        break;
      case 'GLOBAL_POSITION_INT':
        if (f.lat || f.lon) this.position.value = { lat: f.lat / 1e7, lon: f.lon / 1e7, relAlt: f.relative_alt / 1000, heading: f.hdg === 65535 ? this.vfr.value.heading : f.hdg / 100 };
        break;
      case 'HOME_POSITION':
        this.home.value = { lat: f.latitude / 1e7, lon: f.longitude / 1e7, alt: f.altitude / 1000 };
        break;
      case 'MISSION_CURRENT':
        if (f.seq !== this.missionSeq.value) this.missionSeq.value = f.seq;
        break;
      case 'VFR_HUD':
        this.vfr.value = { alt: f.alt, groundspeed: f.groundspeed, throttle: f.throttle, heading: f.heading, climb: f.climb };
        break;
      case 'RC_CHANNELS': {
        const ch: number[] = [];
        for (let i = 1; i <= 18; i++) ch.push(f[`chan${i}_raw`]);
        this.rc.value = { channels: ch, count: f.chancount, rssi: f.rssi };
        break;
      }
      case 'SERVO_OUTPUT_RAW': {
        const out: number[] = [];
        for (let i = 1; i <= 16; i++) out.push(f[`servo${i}_raw`]);
        this.servo.value = out;
        break;
      }
      case 'VIBRATION':
        this.vibe.value = { x: f.vibration_x, y: f.vibration_y, z: f.vibration_z, clip: [f.clipping_0, f.clipping_1, f.clipping_2] };
        break;
      case 'STATUSTEXT':
        this.onStatusText(f.severity, f.text);
        break;
      case 'PARAM_VALUE':
        this.onParamValue(f);
        break;
      case 'COMMAND_ACK': {
        const pending = this.pendingCommands.get(f.command);
        if (pending && f.result !== 5) {
          clearTimeout(pending.timer);
          this.pendingCommands.delete(f.command);
          pending.resolve(f.result);
        }
        break;
      }
      case 'COMMAND_LONG':
        if (f.command === MAV_CMD.ACCELCAL_VEHICLE_POS) this.onAccelCalPos(Math.round(f.param1));
        break;
      case 'AUTOPILOT_VERSION': {
        const v = Number(f.flight_sw_version);
        const t = v & 0xff;
        const type = t === 255 ? '' : t >= 192 ? ' rc' : t >= 128 ? ' beta' : t >= 64 ? ' alpha' : ' dev';
        this.version.value = `V${(v >>> 24) & 0xff}.${(v >>> 16) & 0xff}.${(v >>> 8) & 0xff}${type}`;
        this.boardVersion.value = f.board_version;
        break;
      }
      case 'MAG_CAL_PROGRESS': {
        const s = this.magCal.value;
        this.magCal.value = {
          ...s, active: true,
          progress: { ...s.progress, [f.compass_id]: f.completion_pct },
          status: { ...s.status, [f.compass_id]: MAG_CAL_STATUS[f.cal_status] ?? String(f.cal_status) },
        };
        break;
      }
      case 'MAG_CAL_REPORT': {
        const s = this.magCal.value;
        const status = { ...s.status, [f.compass_id]: MAG_CAL_STATUS[f.cal_status] ?? String(f.cal_status) };
        const fitness = { ...s.fitness, [f.compass_id]: f.fitness };
        const progress = { ...s.progress, [f.compass_id]: 100 };
        const ids = Object.keys(progress);
        const finished = ids.every(id => ['Success', 'Failed', 'Bad orientation', 'Bad radius'].includes(status[Number(id)]));
        this.magCal.value = { active: !finished, progress, status, fitness, finished };
        break;
      }
    }
  }

  private setGps(i: number, f: Record<string, any>): void {
    const next = this.gpsDetail.value.slice();
    const u16 = (v: number | undefined) => (v === undefined || v === 65535 ? null : v);
    next[i] = {
      time: Date.now(), fix: f.fix_type, sats: f.satellites_visible === 255 ? 0 : f.satellites_visible,
      lat: f.lat / 1e7, lon: f.lon / 1e7, alt: f.alt / 1000, eph: f.eph / 100, epv: f.epv / 100,
      hAcc: f.h_acc ? f.h_acc / 1000 : null, vAcc: f.v_acc ? f.v_acc / 1000 : null,
      yaw: f.yaw ? (f.yaw === 36000 ? 0 : f.yaw / 100) : null,
      dgpsAge: i === 1 ? u16(f.dgps_age) : null,
    };
    this.gpsDetail.value = next;
  }

  private onBatteryStatus(f: Record<string, any>): void {
    const raw: number[] = [...(f.voltages ?? []), ...(f.voltages_ext ?? [])];
    const valid = raw.filter(v => v !== 65535 && v !== 0);
    // ArduPilot fills only voltages[0] (split above 65.534 V) when per cell voltages are unknown
    const perCell = raw.length > 1 && raw[1] !== 65535 && raw[1] !== 0 && raw[1] < 5000;
    const cells = perCell ? valid.map(v => v / 1000) : [];
    const voltage = perCell ? cells.reduce((a, b) => a + b, 0) : valid.reduce((a, b) => a + b, 0) / 1000;
    const state: BatteryState = {
      time: Date.now(), id: f.id, voltage, cells,
      current: f.current_battery === -1 ? null : f.current_battery / 100,
      consumed: f.current_consumed === -1 ? null : f.current_consumed,
      remaining: f.battery_remaining === -1 ? null : f.battery_remaining,
      temperature: f.temperature === 32767 ? null : f.temperature / 100,
      timeRemaining: f.time_remaining ? f.time_remaining : null,
    };
    this.batteries.value = { ...this.batteries.value, [f.id]: state };
  }

  private rtcmSeq = 0;

  /** Send one RTCM3 frame to the autopilot as GPS_RTCM_DATA, fragmented like QGroundControl. */
  injectRtcm(frame: Uint8Array): number {
    const packed = packRtcm(frame, this.rtcmSeq);
    this.rtcmSeq = packed.nextSequence;
    for (const p of packed.packets) this.send('GPS_RTCM_DATA', { flags: p.flags, len: p.data.length, data: Array.from(p.data) });
    return packed.packets.length;
  }

  private onFirstHeartbeat(): void {
    for (const [stream, rate] of REQUEST_STREAMS) {
      this.send('REQUEST_DATA_STREAM', { ...this.target(), req_stream_id: stream, req_message_rate: rate, start_stop: 1 });
    }
    void this.command(MAV_CMD.REQUEST_MESSAGE, [148]);
    void this.command(MAV_CMD.REQUEST_MESSAGE, [242]);
    this.requestParams();
  }

  private onStatusText(severity: number, text: string): void {
    const list = this.statusTexts.value;
    const next = list.length > 300 ? list.slice(-250) : list.slice();
    next.push({ time: Date.now(), severity, text });
    this.statusTexts.value = next;
    if (this.accelCal.value.active) {
      if (/calibration successful/i.test(text)) this.accelCal.value = { active: false, position: null, message: 'Calibration successful' };
      else if (/calibration failed|FAILED/i.test(text)) this.accelCal.value = { active: false, position: null, message: text };
    }
  }

  private onAccelCalPos(pos: number): void {
    // ArduPilot repeats the final SUCCESS/FAILED command several times: only the first one counts,
    // otherwise the result dialog comes back after the user closed it
    if ((pos === 16777215 || pos === 16777216) && !this.accelCal.value.active) return;
    if (pos === 16777215) this.accelCal.value = { active: false, position: null, message: 'Calibration successful' };
    else if (pos === 16777216) this.accelCal.value = { active: false, position: null, message: 'Calibration failed, try again' };
    else this.accelCal.value = { active: true, position: pos, message: `Place the vehicle ${ACCELCAL_POS[pos] ?? pos}` };
  }

  private onParamValue(f: Record<string, any>): void {
    const name: string = f.param_id;
    const p: Param = { name, value: f.param_value, type: f.param_type, index: f.param_index };
    if (f.param_count && f.param_count !== this.paramCount.value && f.param_index !== 65535) {
      this.paramCount.value = f.param_count;
    }
    const pending = this.pendingParams.get(name);
    if (pending) {
      this.pendingParams.delete(name);
      pending.resolve(Math.abs(p.value - pending.value) <= Math.max(1e-6, Math.abs(pending.value) * 1e-6));
    }
    if (p.index === 65535) {
      // Reply to PARAM_SET or a read by name: keep the known index
      const known = this.params.value.get(name);
      if (known) p.index = known.index;
      const next = new Map(this.params.value);
      next.set(name, p);
      this.params.value = next;
      return;
    }
    this.paramBuffer.set(name, p);
    if (!this.paramFlush) this.paramFlush = setTimeout(() => this.flushParams(), 150);
    if (!this.paramsLoaded.value) this.armParamTimer();
    if (this.paramCount.value && this.params.value.size + this.paramBuffer.size >= this.paramCount.value && !this.paramsLoaded.value) {
      this.flushParams();
      this.paramsLoaded.value = true;
      if (this.paramTimer) clearTimeout(this.paramTimer);
    }
  }
}

/** Integer types print without decimals; floats keep enough digits to round trip. */
export function formatParamValue(value: number, type: number): string {
  if (type >= 1 && type <= 8) return String(Math.round(value));
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toPrecision(7)));
}

export const vehicle = new Vehicle();
