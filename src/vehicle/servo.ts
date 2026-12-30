// ArduPilot servo output functions (SERVOn_FUNCTION). The full list comes from the parameter docs when they are
// loaded; this short list is the fallback and covers what most frames use.
export const SERVO_FUNCTION: Record<number, string> = {
  [-1]: 'GPIO', 0: 'Disabled', 1: 'RC passthrough', 4: 'Aileron', 19: 'Elevator', 21: 'Rudder', 26: 'Ground steering',
  29: 'Landing gear', 33: 'Motor 1', 34: 'Motor 2', 35: 'Motor 3', 36: 'Motor 4', 37: 'Motor 5', 38: 'Motor 6',
  39: 'Motor 7', 40: 'Motor 8', 70: 'Throttle', 73: 'Throttle left', 74: 'Throttle right', 77: 'Elevon left',
  78: 'Elevon right', 79: 'V-tail left', 80: 'V-tail right', 82: 'Motor 9', 83: 'Motor 10', 84: 'Motor 11', 85: 'Motor 12',
  88: 'Winch', 120: 'NeoPixel 1', 121: 'NeoPixel 2', 129: 'ProfiLED 1', 130: 'ProfiLED 2',
};
for (let i = 1; i <= 16; i++) SERVO_FUNCTION[50 + i] = `RC input ${i}`;
for (let i = 1; i <= 16; i++) SERVO_FUNCTION[93 + i] = `Script ${i}`;

/** Motor functions: Motor1..8 = 33..40, Motor9..12 = 82..85, Motor13..32 = 160..179. */
export function isMotorFunction(fn: number): boolean {
  return (fn >= 33 && fn <= 40) || (fn >= 82 && fn <= 85) || (fn >= 160 && fn <= 179);
}

/**
 * Outputs ArduPilot lets DO_SET_SERVO drive (ServoRelayEvents::do_set_servo): disabled, RC passthrough, RC input n,
 * gripper and sprayer. Any other function is refused as "already in use".
 */
export function servoTestAllowed(fn: number): boolean {
  return fn === 0 || fn === 1 || (fn >= 51 && fn <= 66) || fn === 22 || fn === 23 || fn === 28;
}
