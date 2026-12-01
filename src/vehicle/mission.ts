import { vehicle } from './vehicle';
import type { MavMessage } from '../mavlink/types';

export interface MissionItem {
  command: number;
  frame: number;
  p1: number; p2: number; p3: number; p4: number;
  lat: number; lon: number; alt: number;
  autocontinue: number;
}

export const FRAME_ABS = 0;
export const FRAME_REL = 3;
export const FRAME_TERRAIN = 10;
export const FRAME_NAME: Record<number, string> = { 0: 'Absolute (AMSL)', 3: 'Relative to home', 10: 'Above terrain', 5: 'Absolute', 6: 'Relative to home', 11: 'Above terrain', 2: 'Mission' };

/** Commands the editor offers, with labels for their four params. Empty label = unused. */
export const COMMANDS: Record<number, { name: string; nav: boolean; params: [string, string, string, string] }> = {
  16: { name: 'Waypoint', nav: true, params: ['Hold (s)', 'Accept radius (m)', 'Pass radius (m)', 'Yaw (deg)'] },
  82: { name: 'Spline waypoint', nav: true, params: ['Hold (s)', '', '', ''] },
  22: { name: 'Takeoff', nav: true, params: ['Pitch (deg, plane)', '', '', 'Yaw (deg)'] },
  21: { name: 'Land', nav: true, params: ['Abort alt (m)', 'Precision land', '', 'Yaw (deg)'] },
  20: { name: 'Return to launch', nav: false, params: ['', '', '', ''] },
  17: { name: 'Loiter unlimited', nav: true, params: ['', '', 'Radius (m)', 'Yaw (deg)'] },
  19: { name: 'Loiter time', nav: true, params: ['Time (s)', '', 'Radius (m)', 'Exit at heading'] },
  18: { name: 'Loiter turns', nav: true, params: ['Turns', '', 'Radius (m)', 'Exit at heading'] },
  93: { name: 'Delay', nav: false, params: ['Seconds (-1 = use time)', 'Hour UTC', 'Minute UTC', 'Second UTC'] },
  178: { name: 'Change speed', nav: false, params: ['Type (0 air, 1 ground)', 'Speed (m/s)', 'Throttle (%)', ''] },
  201: { name: 'Region of interest', nav: true, params: ['Mode', 'WP index', 'ROI index', ''] },
  197: { name: 'ROI none', nav: false, params: ['', '', '', ''] },
  206: { name: 'Camera trigger distance', nav: false, params: ['Distance (m)', 'Shutter', 'Trigger now', ''] },
  203: { name: 'Camera shutter', nav: false, params: ['Session', 'Zoom', 'Zoom step', 'Focus lock'] },
  183: { name: 'Set servo', nav: false, params: ['Servo', 'PWM', '', ''] },
  181: { name: 'Set relay', nav: false, params: ['Relay', 'On/off', '', ''] },
  177: { name: 'Jump', nav: false, params: ['To item', 'Repeat', '', ''] },
  205: { name: 'Gimbal angle', nav: false, params: ['Pitch (deg)', 'Roll (deg)', 'Yaw (deg)', ''] },
  84: { name: 'VTOL takeoff', nav: true, params: ['', 'Transition heading', '', 'Yaw (deg)'] },
  85: { name: 'VTOL land', nav: true, params: ['Options', '', 'Approach alt (m)', 'Yaw (deg)'] },
  3000: { name: 'VTOL transition', nav: false, params: ['State (3 MC, 4 FW)', '', '', ''] },
};

/** True when the item has a position worth drawing on the map. */
export function hasPosition(it: MissionItem): boolean {
  const c = COMMANDS[it.command];
  return (c ? c.nav : true) && (it.lat !== 0 || it.lon !== 0) && it.command !== 20;
}

export function newItem(command: number, lat = 0, lon = 0, alt = 30): MissionItem {
  return { command, frame: FRAME_REL, p1: 0, p2: 0, p3: 0, p4: 0, lat, lon, alt, autocontinue: 1 };
}

function toWire(it: MissionItem, seq: number) {
  return {
    ...vehicle.target(), seq, frame: it.frame, command: it.command, current: 0, autocontinue: it.autocontinue,
    param1: it.p1, param2: it.p2, param3: it.p3, param4: it.p4,
    x: Math.round(it.lat * 1e7), y: Math.round(it.lon * 1e7), z: it.alt, mission_type: 0,
  };
}

function fromWire(f: Record<string, number>): MissionItem {
  return {
    command: f.command, frame: f.frame, p1: f.param1, p2: f.param2, p3: f.param3, p4: f.param4,
    lat: f.x / 1e7, lon: f.y / 1e7, alt: f.z, autocontinue: f.autocontinue,
  };
}

const ACK_ERR: Record<number, string> = {
  1: 'error', 2: 'unsupported frame', 3: 'unsupported command', 4: 'no space', 5: 'invalid', 6: 'bad param1', 7: 'bad param2',
  8: 'bad param3', 9: 'bad param4', 10: 'bad latitude', 11: 'bad longitude', 12: 'bad altitude', 13: 'invalid sequence', 14: 'denied',
  15: 'cancelled',
};

/** Download the whole mission. Item 0 is home, as ArduPilot stores it. */
export function downloadMission(onProgress?: (n: number, total: number) => void): Promise<MissionItem[]> {
  return new Promise((resolve, reject) => {
    let total = -1;
    const items: (MissionItem | undefined)[] = [];
    let retries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const done = (err?: Error) => { clearTimeout(timer); off(); err ? reject(err) : resolve(items as MissionItem[]); };
    const next = () => {
      const seq = items.findIndex(x => !x);
      const want = seq === -1 ? items.length : seq;
      if (want >= total) {
        vehicle.send('MISSION_ACK', { ...vehicle.target(), type: 0, mission_type: 0 });
        done();
        return;
      }
      vehicle.send('MISSION_REQUEST_INT', { ...vehicle.target(), seq: want, mission_type: 0 });
      arm(() => next());
    };
    const arm = (again: () => void) => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (++retries > 8) done(new Error('The flight controller stopped answering the mission download.')); else again(); }, 800);
    };
    const off = vehicle.onMessage((m: MavMessage) => {
      const f = m.fields as Record<string, number>;
      if (m.name === 'MISSION_COUNT' && total < 0 && (f.mission_type ?? 0) === 0) {
        total = f.count;
        items.length = total;
        retries = 0;
        onProgress?.(0, total);
        next();
      } else if (m.name === 'MISSION_ITEM_INT' && total >= 0 && (f.mission_type ?? 0) === 0) {
        if (f.seq < total && !items[f.seq]) {
          items[f.seq] = fromWire(f);
          retries = 0;
          onProgress?.(items.filter(Boolean).length, total);
        }
        next();
      }
    });
    vehicle.send('MISSION_REQUEST_LIST', { ...vehicle.target(), mission_type: 0 });
    arm(() => vehicle.send('MISSION_REQUEST_LIST', { ...vehicle.target(), mission_type: 0 }));
  });
}

/** Upload a mission. items[0] must be home; ArduPilot keeps its own home and ignores it. */
export function uploadMission(items: MissionItem[], onProgress?: (n: number, total: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    let retries = 0;
    let highest = -1;
    const done = (err?: Error) => { clearTimeout(timer); off(); err ? reject(err) : resolve(); };
    const sendCount = () => vehicle.send('MISSION_COUNT', { ...vehicle.target(), count: items.length, mission_type: 0 });
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (++retries > 6) { done(new Error('The flight controller stopped asking for mission items.')); return; }
        if (highest < 0) sendCount();
        else arm();
      }, 1500);
    };
    const off = vehicle.onMessage((m: MavMessage) => {
      const f = m.fields as Record<string, number>;
      if ((m.name === 'MISSION_REQUEST_INT' || m.name === 'MISSION_REQUEST') && (f.mission_type ?? 0) === 0) {
        if (f.seq >= items.length) return;
        vehicle.send('MISSION_ITEM_INT', toWire(items[f.seq], f.seq));
        highest = Math.max(highest, f.seq);
        retries = 0;
        onProgress?.(highest + 1, items.length);
        arm();
      } else if (m.name === 'MISSION_ACK' && (f.mission_type ?? 0) === 0) {
        if (f.type === 0) done();
        else done(new Error(`Mission rejected: ${ACK_ERR[f.type] ?? `code ${f.type}`}${highest >= 0 ? ` at item ${highest}` : ''}.`));
      }
    });
    sendCount();
    arm();
  });
}

export function clearMission(): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error('No reply to mission clear.')); }, 3000);
    const off = vehicle.onMessage(m => {
      if (m.name !== 'MISSION_ACK') return;
      clearTimeout(timer);
      off();
      const t = (m.fields as Record<string, number>).type;
      t === 0 ? resolve() : reject(new Error(`Clear rejected: ${ACK_ERR[t] ?? t}`));
    });
    vehicle.send('MISSION_CLEAR_ALL', { ...vehicle.target(), mission_type: 0 });
  });
}

// ---------------------------------------------------------------- files

/** Mission Planner / QGC "QGC WPL 110" text format. */
export function toWaypointsFile(items: MissionItem[]): string {
  const lines = ['QGC WPL 110'];
  items.forEach((it, i) => {
    lines.push([i, i === 0 ? 1 : 0, it.frame, it.command, it.p1, it.p2, it.p3, it.p4, it.lat.toFixed(8), it.lon.toFixed(8), it.alt.toFixed(3), it.autocontinue].join('\t'));
  });
  return lines.join('\n') + '\n';
}

export function parseWaypointsFile(text: string): MissionItem[] {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (!/^QGC WPL 1[12]0/.test(lines[0] ?? '')) throw new Error('Not a QGC WPL waypoint file.');
  return lines.slice(1).map(l => {
    const f = l.trim().split(/\s+/).map(Number);
    if (f.length < 12 || f.some(n => Number.isNaN(n))) throw new Error(`Bad line: ${l.slice(0, 60)}`);
    return { frame: f[2], command: f[3], p1: f[4], p2: f[5], p3: f[6], p4: f[7], lat: f[8], lon: f[9], alt: f[10], autocontinue: f[11] };
  });
}

/** Path length in metres through the items with positions, starting at home. */
export function missionDistance(items: MissionItem[]): number {
  const pts = items.filter((it, i) => i === 0 ? it.lat || it.lon : hasPosition(it));
  let d = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const r = 6371008.8, dLat = ((b.lat - a.lat) * Math.PI) / 180, dLon = ((b.lon - a.lon) * Math.PI) / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    d += 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return d;
}
