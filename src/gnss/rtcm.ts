// RTCM 3 framing, decoding of the few messages the RTK tab shows, and GPS_RTCM_DATA packing.

const CRC24Q = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i << 16;
    for (let j = 0; j < 8; j++) {
      crc <<= 1;
      if (crc & 0x1000000) crc ^= 0x1864cfb;
    }
    table[i] = crc & 0xffffff;
  }
  return table;
})();

export function crc24q(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0;
  for (let i = start; i < end; i++) crc = ((crc << 8) & 0xffffff) ^ CRC24Q[((crc >> 16) ^ bytes[i]) & 0xff];
  return crc;
}

/** Read `len` bits (up to 53) starting at bit `pos` of the payload, MSB first. */
export function getBits(buf: Uint8Array, pos: number, len: number): number {
  let v = 0;
  for (let i = 0; i < len; i++) {
    const bit = (buf[(pos + i) >> 3] >> (7 - ((pos + i) & 7))) & 1;
    v = v * 2 + bit;
  }
  return v;
}

export function getSignedBits(buf: Uint8Array, pos: number, len: number): number {
  const v = getBits(buf, pos, len);
  return v >= 2 ** (len - 1) ? v - 2 ** len : v;
}

export interface RtcmFrame {
  type: number;
  /** Complete frame including preamble, header and CRC: what gets injected. */
  bytes: Uint8Array;
}

export interface FramerStats { frames: number; crcErrors: number; bytes: number; discarded: number }

/** Streaming RTCM 3 framer. Bytes that are not part of a valid frame (NMEA, UBX, noise) are skipped. */
export class RtcmFramer {
  private buf = new Uint8Array(0);
  readonly stats: FramerStats = { frames: 0, crcErrors: 0, bytes: 0, discarded: 0 };

  push(chunk: Uint8Array): RtcmFrame[] {
    this.stats.bytes += chunk.length;
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf);
    merged.set(chunk, this.buf.length);
    const out: RtcmFrame[] = [];
    let i = 0;
    while (i < merged.length) {
      if (merged[i] !== 0xd3) { i++; this.stats.discarded++; continue; }
      if (merged.length - i < 3) break;
      if ((merged[i + 1] & 0xfc) !== 0) { i++; this.stats.discarded++; continue; }
      const len = ((merged[i + 1] & 0x03) << 8) | merged[i + 2];
      const total = 3 + len + 3;
      if (merged.length - i < total) break;
      const crc = (merged[i + 3 + len] << 16) | (merged[i + 4 + len] << 8) | merged[i + 5 + len];
      if (crc24q(merged, i, i + 3 + len) !== crc) {
        this.stats.crcErrors++;
        i++;
        continue;
      }
      const bytes = merged.slice(i, i + total);
      out.push({ type: len >= 2 ? getBits(bytes, 24, 12) : 0, bytes });
      this.stats.frames++;
      i += total;
    }
    this.buf = merged.slice(i);
    if (this.buf.length > 2048) { this.stats.discarded += this.buf.length; this.buf = new Uint8Array(0); }
    return out;
  }
}

/** Build a frame around a payload (used by the demo caster and tests). */
export function buildRtcmFrame(payload: Uint8Array): Uint8Array {
  const f = new Uint8Array(payload.length + 6);
  f[0] = 0xd3;
  f[1] = (payload.length >> 8) & 0x03;
  f[2] = payload.length & 0xff;
  f.set(payload, 3);
  const crc = crc24q(f, 0, payload.length + 3);
  f[payload.length + 3] = crc >> 16;
  f[payload.length + 4] = (crc >> 8) & 0xff;
  f[payload.length + 5] = crc & 0xff;
  return f;
}

export interface BaseStation { station: number; x: number; y: number; z: number; lat: number; lon: number; height: number; antennaHeight: number | null }

/** Decode message 1005 or 1006 (stationary reference station ECEF position). */
export function decodeBase(frame: Uint8Array): BaseStation | null {
  const p = frame.subarray(3, frame.length - 3);
  const type = getBits(p, 0, 12);
  if (type !== 1005 && type !== 1006) return null;
  const station = getBits(p, 12, 12);
  const x = getSignedBits(p, 34, 38) * 1e-4;
  const y = getSignedBits(p, 74, 38) * 1e-4;
  const z = getSignedBits(p, 114, 38) * 1e-4;
  const antennaHeight = type === 1006 ? getBits(p, 152, 16) * 1e-4 : null;
  const { lat, lon, height } = ecefToGeodetic(x, y, z);
  return { station, x, y, z, lat, lon, height, antennaHeight };
}

export function ecefToGeodetic(x: number, y: number, z: number): { lat: number; lon: number; height: number } {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - e2));
  let h = 0;
  for (let i = 0; i < 8; i++) {
    const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    h = p / Math.cos(lat) - n;
    lat = Math.atan2(z, p * (1 - (e2 * n) / (n + h)));
  }
  return { lat: (lat * 180) / Math.PI, lon: (lon * 180) / Math.PI, height: h };
}

export function geodeticToEcef(latDeg: number, lonDeg: number, h: number): [number, number, number] {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [(n + h) * Math.cos(lat) * Math.cos(lon), (n + h) * Math.cos(lat) * Math.sin(lon), (n * (1 - e2) + h) * Math.sin(lat)];
}

/** Great circle distance in metres. */
export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371008.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

const MSM_SYSTEM: [number, string][] = [
  [1070, 'GPS'], [1080, 'GLONASS'], [1090, 'Galileo'], [1100, 'SBAS'], [1110, 'QZSS'], [1120, 'BeiDou'], [1130, 'NavIC'],
];
const NAMED: Record<number, string> = {
  1001: 'GPS L1', 1002: 'GPS L1', 1003: 'GPS L1/L2', 1004: 'GPS L1/L2', 1005: 'Base position', 1006: 'Base position + height',
  1007: 'Antenna', 1008: 'Antenna', 1009: 'GLONASS L1', 1010: 'GLONASS L1', 1011: 'GLONASS L1/L2', 1012: 'GLONASS L1/L2',
  1013: 'System parameters', 1019: 'GPS ephemeris', 1020: 'GLONASS ephemeris', 1033: 'Receiver and antenna',
  1042: 'BeiDou ephemeris', 1044: 'QZSS ephemeris', 1045: 'Galileo F/NAV eph', 1046: 'Galileo I/NAV eph',
  1230: 'GLONASS biases', 4072: 'u-blox proprietary',
};

export function rtcmTypeName(type: number): string {
  if (NAMED[type]) return NAMED[type];
  for (const [base, sys] of MSM_SYSTEM) if (type > base && type <= base + 7) return `${sys} MSM${type - base}`;
  return 'Other';
}

/** Constellation of an observation message, for the coverage chips. */
export function rtcmSystem(type: number): string | null {
  for (const [base, sys] of MSM_SYSTEM) if (type > base && type <= base + 7) return sys;
  if (type >= 1001 && type <= 1004) return 'GPS';
  if (type >= 1009 && type <= 1012) return 'GLONASS';
  return null;
}

// ---------------------------------------------------------------- GPS_RTCM_DATA

export const RTCM_FRAGMENT_LEN = 180;
const MAX_FRAGMENTS = 4;

export interface RtcmPacket { flags: number; data: Uint8Array }

function flags(fragmented: boolean, fragmentId: number, seq: number): number {
  let f = (seq & 0x1f) << 3;
  if (fragmented) f |= 0x01 | ((fragmentId & 0x03) << 1);
  return f;
}

/**
 * Split one RTCM frame into GPS_RTCM_DATA packets. Same rules as QGroundControl's RTCMMAVLinkPacket:
 * frames up to 180 bytes go unfragmented, up to 720 bytes in up to 4 fragments sharing one sequence id,
 * with an empty terminating fragment when the last one is exactly full and fewer than 4 were sent.
 */
export function packRtcm(data: Uint8Array, sequence: number): { packets: RtcmPacket[]; nextSequence: number } {
  const packets: RtcmPacket[] = [];
  let seq = sequence;
  if (!data.length) return { packets, nextSequence: seq };
  const fragmented = data.length > RTCM_FRAGMENT_LEN && data.length <= RTCM_FRAGMENT_LEN * MAX_FRAGMENTS;
  let fragmentId = 0;
  for (let start = 0; start < data.length; start += RTCM_FRAGMENT_LEN) {
    packets.push({ flags: flags(fragmented, fragmentId, seq), data: data.subarray(start, Math.min(data.length, start + RTCM_FRAGMENT_LEN)) });
    if (fragmented) fragmentId++;
    else seq++;
  }
  if (fragmented) {
    if (data.length % RTCM_FRAGMENT_LEN === 0 && fragmentId < MAX_FRAGMENTS) packets.push({ flags: flags(true, fragmentId, seq), data: new Uint8Array(0) });
    seq++;
  }
  return { packets, nextSequence: seq & 0x1f };
}

/** Reassembles GPS_RTCM_DATA packets back into frames (used by the demo vehicle and tests). */
export class RtcmReassembler {
  private seq = -1;
  private parts: (Uint8Array | null)[] = [];

  push(flagsByte: number, data: Uint8Array): Uint8Array | null {
    if (!(flagsByte & 1)) { this.seq = -1; return data.slice(); }
    const seq = flagsByte >> 3;
    const id = (flagsByte >> 1) & 3;
    if (seq !== this.seq) { this.seq = seq; this.parts = [null, null, null, null]; }
    this.parts[id] = data.slice();
    // Complete when a short (or empty) fragment arrived and all before it are present, or 4 full ones
    const last = this.parts.findIndex(p => p !== null && p.length < RTCM_FRAGMENT_LEN);
    const end = last >= 0 ? last : this.parts.every(p => p && p.length === RTCM_FRAGMENT_LEN) ? 3 : -1;
    if (end < 0 || this.parts.slice(0, end + 1).some(p => p === null)) return null;
    const total = this.parts.slice(0, end + 1).reduce((n, p) => n + p!.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of this.parts.slice(0, end + 1)) { out.set(p!, off); off += p!.length; }
    this.seq = -1;
    return out;
  }
}
