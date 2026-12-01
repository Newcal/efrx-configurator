import { MATRIX, PLANE_ONLY } from './frames.gen';

// ArduPilot frame classes and types. Motor layouts come from frames.gen.ts, generated from
// AP_MotorsMatrix.cpp. Test order is what MAV_CMD_DO_MOTOR_TEST param1 selects: 1 = A, 2 = B...

export type Spin = 'CW' | 'CCW' | '';
export interface MotorPos { motor: number; x: number; y: number; spin: Spin; order: number }

export const FRAME_CLASS: Record<number, string> = {
  0: 'Undefined', 1: 'Quad', 2: 'Hexa', 3: 'Octa', 4: 'OctaQuad', 5: 'Y6', 6: 'Heli', 7: 'Tri', 8: 'SingleCopter',
  9: 'CoaxCopter', 10: 'BiCopter', 11: 'Heli dual', 12: 'DodecaHexa', 13: 'Heli quad', 14: 'Deca',
  15: 'Scripting matrix', 17: 'Dynamic scripting matrix',
};

/** Quadplane Q_FRAME_CLASS values (10 is tailsitter there). */
export const Q_FRAME_CLASS: Record<number, string> = {
  0: 'Undefined', 1: 'Quad', 2: 'Hexa', 3: 'Octa', 4: 'OctaQuad', 5: 'Y6', 7: 'Tri', 10: 'Tailsitter', 12: 'DodecaHexa',
  14: 'Deca', 15: 'Scripting matrix', 17: 'Dynamic scripting matrix',
};

export const FRAME_TYPE: Record<number, string> = {
  0: 'Plus', 1: 'X', 2: 'V', 3: 'H', 4: 'V-Tail', 5: 'A-Tail', 6: 'Plus reversed', 10: 'Y6B', 11: 'Y6F', 12: 'BetaFlight X',
  13: 'DJI X', 14: 'Clockwise X', 15: 'I', 16: 'Plus, no yaw torque', 17: 'X, no yaw torque', 18: 'BetaFlight X reversed',
  19: 'Y4', 20: 'X co-rotating', 21: 'Clockwise X co-rotating',
};

export const FRAME_TYPE_NOTE: Record<number, string> = {
  1: 'Standard ArduPilot X order', 3: 'X with motors spinning the other way', 12: 'Betaflight motor numbering',
  13: 'DJI motor numbering', 14: 'Motors numbered clockwise from front right', 18: 'Betaflight numbering, props out',
  20: 'Coaxial pairs spinning the same way', 21: 'Coaxial pairs, clockwise numbering', 15: 'Sideways H',
};

/** Classes without a motor matrix: their layout comes from the class itself. */
export const NON_MATRIX_NOTE: Record<number, string> = {
  6: 'Traditional helicopter. Set up swashplate and rotor speed in the H_ parameters.',
  7: 'Tricopter: motors 1, 2 and 4 plus a yaw servo on output 7.',
  8: 'Single copter with four control flaps.',
  9: 'Coaxial copter with two motors and four flaps.',
  10: 'Bicopter with tilting motors.',
  11: 'Dual rotor helicopter. Set up in the H_ parameters.',
  13: 'Quad rotor helicopter with collective pitch.',
};

export function isPlaneOnly(frameClass: number, frameType: number): boolean {
  return PLANE_ONLY.includes(`${frameClass}/${frameType}`);
}

/** Frame types ArduPilot accepts for a class. Y6 takes any type and uses its default layout for the others. */
export function frameTypes(frameClass: number, plane: boolean): number[] {
  const m = MATRIX[frameClass];
  if (!m) return [];
  return Object.keys(m)
    .filter(k => k !== 'default')
    .map(Number)
    .filter(t => plane || !isPlaneOnly(frameClass, t))
    .sort((a, b) => a - b);
}

export function motorLayout(frameClass?: number, frameType?: number): MotorPos[] | null {
  if (frameClass === undefined) return null;
  const m = MATRIX[frameClass];
  if (!m) return null;
  const rows = (frameType !== undefined ? m[String(frameType)] : undefined) ?? m.default;
  if (!rows) return null;
  const out = rows.map(([motor, x, y, spin, order]) => ({ motor, x, y, spin, order }));
  // V-tail and A-tail rear motors have no roll authority, so ArduPilot puts them on the centre line.
  // Physically they sit rear left (test order C) and rear right (test order B).
  if (frameClass === 1 && (frameType === 4 || frameType === 5)) {
    for (const m of out) if (m.y < -0.5) m.x = m.order === 3 ? -0.4 : 0.4;
  }
  return out;
}

/** Number of outputs assigned as motors in SERVOn_FUNCTION (Motor1..8 = 33..40, Motor9..12 = 82..85). */
export function countMotorOutputs(param: (name: string) => number | undefined): number {
  let n = 0;
  for (let i = 1; i <= 32; i++) {
    const f = param(`SERVO${i}_FUNCTION`);
    if (f !== undefined && ((f >= 33 && f <= 40) || (f >= 82 && f <= 85))) n++;
  }
  return n;
}

export function motorFunction(motor: number): number {
  return motor <= 8 ? 32 + motor : 81 + (motor - 8);
}

/** Output channel index (0 based) driving motor number `motor`, or -1. */
export function motorOutputIndex(param: (name: string) => number | undefined, motor: number): number {
  const fn = motorFunction(motor);
  for (let i = 1; i <= 32; i++) if (param(`SERVO${i}_FUNCTION`) === fn) return i - 1;
  return -1;
}

export const letter = (order: number) => String.fromCharCode(64 + order);

/** Screen positions for a layout. Motors sharing an arm (coaxial pairs) get the same spot and a layer index. */
export function placeMotors(layout: MotorPos[], size: number, margin: number): (MotorPos & { px: number; py: number; layer: number })[] {
  const key = (m: MotorPos) => `${m.x.toFixed(2)},${m.y.toFixed(2)}`;
  const maxR = Math.max(...layout.map(m => Math.hypot(m.x, m.y)), 0.01);
  const scale = (size / 2 - margin) / maxR;
  const seen = new Map<string, number>();
  return layout.map(m => {
    const k = key(m);
    const layer = seen.get(k) ?? 0;
    seen.set(k, layer + 1);
    return { ...m, px: size / 2 + m.x * scale, py: size / 2 - m.y * scale, layer };
  });
}

/** Copter uses FRAME_CLASS/FRAME_TYPE, a quadplane uses Q_FRAME_CLASS/Q_FRAME_TYPE (visible once Q_ENABLE is 1). */
export function frameParamNames(has: (name: string) => boolean): { cls: string; type: string; quadplane: boolean } | null {
  if (has('FRAME_CLASS')) return { cls: 'FRAME_CLASS', type: 'FRAME_TYPE', quadplane: false };
  if (has('Q_FRAME_CLASS')) return { cls: 'Q_FRAME_CLASS', type: 'Q_FRAME_TYPE', quadplane: true };
  return null;
}
