// ArduPilot and MAVLink constants used by the configurator.

export const MAV_CMD = {
  DO_SET_MODE: 176,
  DO_SET_SERVO: 183,
  DO_MOTOR_TEST: 209,
  PREFLIGHT_CALIBRATION: 241,
  PREFLIGHT_REBOOT_SHUTDOWN: 246,
  COMPONENT_ARM_DISARM: 400,
  RUN_PREARM_CHECKS: 401,
  REQUEST_MESSAGE: 512,
  DO_START_MAG_CAL: 42424,
  DO_ACCEPT_MAG_CAL: 42425,
  DO_CANCEL_MAG_CAL: 42426,
  ACCELCAL_VEHICLE_POS: 42429,
} as const;

export const MAV_RESULT: Record<number, string> = {
  0: 'Accepted', 1: 'Temporarily rejected', 2: 'Denied', 3: 'Unsupported', 4: 'Failed', 5: 'In progress', 6: 'Cancelled',
};

export const MAV_SEVERITY = ['EMERGENCY', 'ALERT', 'CRITICAL', 'ERROR', 'WARNING', 'NOTICE', 'INFO', 'DEBUG'];

export const MAV_AUTOPILOT_ARDUPILOTMEGA = 3;
export const MAV_TYPE_GCS = 6;
export const MAV_MODE_FLAG_SAFETY_ARMED = 128;
export const MAV_MODE_FLAG_CUSTOM_MODE_ENABLED = 1;

/** ArduPilot accel cal positions sent with ACCELCAL_VEHICLE_POS. */
export const ACCELCAL_POS: Record<number, string> = {
  1: 'level', 2: 'on its LEFT side', 3: 'on its RIGHT side', 4: 'nose DOWN', 5: 'nose UP', 6: 'on its BACK',
  16777215: 'Success', 16777216: 'Failed',
};

export type VehicleFamily = 'copter' | 'plane' | 'rover' | 'sub' | 'other';

export function vehicleFamily(mavType: number): VehicleFamily {
  if ([2, 3, 4, 13, 14, 15, 29].includes(mavType)) return 'copter';
  if ([1, 16, 19, 20, 21, 22, 23, 24, 25].includes(mavType)) return 'plane';
  if ([10, 11].includes(mavType)) return 'rover';
  if (mavType === 12) return 'sub';
  return 'other';
}

export const MAV_TYPE_NAME: Record<number, string> = {
  1: 'Fixed wing', 2: 'Quad', 3: 'Coaxial', 4: 'Heli', 10: 'Rover', 11: 'Boat', 12: 'Sub', 13: 'Hexa', 14: 'Octo',
  15: 'Tricopter', 19: 'VTOL tailsitter duo', 20: 'VTOL tailsitter quad', 21: 'VTOL tiltrotor', 22: 'VTOL',
  23: 'VTOL', 24: 'VTOL', 25: 'VTOL', 29: 'Dodecarotor',
};

export const FIRMWARE_NAME: Record<VehicleFamily, string> = {
  copter: 'ArduCopter', plane: 'ArduPlane', rover: 'ArduRover', sub: 'ArduSub', other: 'ArduPilot',
};

export const COPTER_MODES: Record<number, string> = {
  0: 'Stabilize', 1: 'Acro', 2: 'AltHold', 3: 'Auto', 4: 'Guided', 5: 'Loiter', 6: 'RTL', 7: 'Circle', 9: 'Land',
  11: 'Drift', 13: 'Sport', 14: 'Flip', 15: 'AutoTune', 16: 'PosHold', 17: 'Brake', 18: 'Throw', 19: 'Avoid_ADSB',
  20: 'Guided_NoGPS', 21: 'Smart_RTL', 22: 'FlowHold', 23: 'Follow', 24: 'ZigZag', 25: 'SystemID',
  26: 'Heli_Autorotate', 27: 'Auto RTL', 28: 'Turtle',
};

export const PLANE_MODES: Record<number, string> = {
  0: 'Manual', 1: 'Circle', 2: 'Stabilize', 3: 'Training', 4: 'Acro', 5: 'FBWA', 6: 'FBWB', 7: 'Cruise', 8: 'Autotune',
  10: 'Auto', 11: 'RTL', 12: 'Loiter', 13: 'Takeoff', 14: 'Avoid_ADSB', 15: 'Guided', 17: 'QStabilize', 18: 'QHover',
  19: 'QLoiter', 20: 'QLand', 21: 'QRTL', 22: 'QAutotune', 23: 'QAcro', 24: 'Thermal', 25: 'Loiter to QLand',
  26: 'Autoland',
};

export const ROVER_MODES: Record<number, string> = {
  0: 'Manual', 1: 'Acro', 3: 'Steering', 4: 'Hold', 5: 'Loiter', 6: 'Follow', 7: 'Simple', 8: 'Dock', 9: 'Circle',
  10: 'Auto', 11: 'RTL', 12: 'SmartRTL', 15: 'Guided',
};

export function modeTable(family: VehicleFamily): Record<number, string> {
  return family === 'plane' ? PLANE_MODES : family === 'rover' ? ROVER_MODES : COPTER_MODES;
}

export const SERIAL_PROTOCOLS: Record<number, string> = {
  [-1]: 'None', 1: 'MAVLink1', 2: 'MAVLink2', 3: 'FrSky D', 4: 'FrSky SPort', 5: 'GPS', 7: 'Alexmos gimbal',
  8: 'SToRM32 gimbal', 9: 'Rangefinder', 10: 'FrSky passthrough', 11: 'Lidar360', 13: 'Beacon', 14: 'Volz servo',
  15: 'SBus servo', 16: 'ESC telemetry', 17: 'Devo telemetry', 18: 'Optical flow', 19: 'Robotis servo',
  20: 'NMEA output', 21: 'Wind vane', 22: 'SLCAN', 23: 'RCIN', 24: 'EFI', 25: 'LTM', 26: 'RunCam', 27: 'HoTT telem',
  28: 'Scripting', 29: 'Crossfire VTX', 30: 'Generator', 31: 'Winch', 32: 'MSP', 33: 'DJI FPV', 34: 'Airspeed',
  35: 'ADSB', 36: 'AHRS', 37: 'SmartAudio', 38: 'FETtec OneWire', 39: 'Torqeedo', 40: 'AIS', 41: 'CoDev ESC',
  42: 'DisplayPort', 43: 'MAVLink high latency', 44: 'IRC Tramp', 45: 'DDS XRCE', 46: 'IMU data',
};

export const SERIAL_BAUDS: Record<number, string> = {
  1: '1200', 2: '2400', 4: '4800', 9: '9600', 19: '19200', 38: '38400', 57: '57600', 111: '111100', 115: '115200',
  230: '230400', 256: '256000', 460: '460800', 500: '500000', 921: '921600', 1500: '1500000', 2000: '2000000',
};

/** SYS_STATUS onboard_control_sensors bits shown on the Setup tab. */
export const SENSOR_BITS: [number, string][] = [
  [0x01, 'GYRO'], [0x02, 'ACCEL'], [0x04, 'MAG'], [0x08, 'BARO'], [0x10, 'AIRSPEED'], [0x20, 'GPS'],
  [0x40, 'FLOW'], [0x20000, 'GYRO2'], [0x40000, 'ACCEL2'], [0x80000, 'MAG2'], [0x10000, 'RC'],
  [0x200000, 'AHRS'], [0x1000000, 'LOGGING'], [0x2000000, 'BATTERY'], [0x10000000, 'PREARM'],
];

export const GPS_FIX: Record<number, string> = {
  0: 'No GPS', 1: 'No fix', 2: '2D', 3: '3D', 4: 'DGPS', 5: 'RTK Float', 6: 'RTK Fixed', 7: 'Static', 8: 'PPP',
};

export const REQUEST_STREAMS: [number, number][] = [
  // [MAV_DATA_STREAM id, rate Hz]
  [1, 2],   // RAW_SENSORS
  [2, 2],   // EXTENDED_STATUS: SYS_STATUS, GPS_RAW_INT
  [3, 5],   // RC_CHANNELS, SERVO_OUTPUT_RAW
  [6, 3],   // POSITION
  [10, 15], // EXTRA1: ATTITUDE
  [11, 4],  // EXTRA2: VFR_HUD
  [12, 2],  // EXTRA3: VIBRATION, BATTERY_STATUS
];
