import { MESSAGES } from './defs';
import type { FieldDef, FieldType, FieldValue, MavMessage, MessageDef } from './types';

const SIZE: Record<FieldType, number> = {
  u8: 1, i8: 1, char: 1, u16: 2, i16: 2, u32: 4, i32: 4, f32: 4, u64: 8, i64: 8, f64: 8,
};

const NAME_TO_ID = new Map<string, number>();
for (const [id, def] of Object.entries(MESSAGES)) NAME_TO_ID.set(def.name, Number(id));

export function messageId(name: string): number {
  const id = NAME_TO_ID.get(name);
  if (id === undefined) throw new Error(`Unknown MAVLink message ${name}`);
  return id;
}

export function payloadLength(def: MessageDef): number {
  return def.fields.reduce((n, [, t, len]) => n + SIZE[t] * Math.max(1, len), 0);
}

/** CRC-16/MCRF4XX as used by MAVLink. */
export function crcAccumulate(byte: number, crc: number): number {
  let tmp = (byte ^ (crc & 0xff)) & 0xff;
  tmp = (tmp ^ (tmp << 4)) & 0xff;
  return ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
}

export function crc16(bytes: Uint8Array, start: number, end: number, crc = 0xffff): number {
  for (let i = start; i < end; i++) crc = crcAccumulate(bytes[i], crc);
  return crc;
}

function readValue(view: DataView, off: number, t: FieldType): number | bigint {
  switch (t) {
    case 'u8': case 'char': return view.getUint8(off);
    case 'i8': return view.getInt8(off);
    case 'u16': return view.getUint16(off, true);
    case 'i16': return view.getInt16(off, true);
    case 'u32': return view.getUint32(off, true);
    case 'i32': return view.getInt32(off, true);
    case 'f32': return view.getFloat32(off, true);
    case 'f64': return view.getFloat64(off, true);
    case 'u64': return view.getBigUint64(off, true);
    case 'i64': return view.getBigInt64(off, true);
  }
}

function writeValue(view: DataView, off: number, t: FieldType, v: number | bigint): void {
  switch (t) {
    case 'u8': case 'char': view.setUint8(off, Number(v) & 0xff); break;
    case 'i8': view.setInt8(off, Number(v)); break;
    case 'u16': view.setUint16(off, Number(v), true); break;
    case 'i16': view.setInt16(off, Number(v), true); break;
    case 'u32': view.setUint32(off, Number(v) >>> 0, true); break;
    case 'i32': view.setInt32(off, Number(v), true); break;
    case 'f32': view.setFloat32(off, Number(v), true); break;
    case 'f64': view.setFloat64(off, Number(v), true); break;
    case 'u64': view.setBigUint64(off, BigInt(v), true); break;
    case 'i64': view.setBigInt64(off, BigInt(v), true); break;
  }
}

/** Decode a payload; MAVLink 2 trailing zero truncation is undone by zero padding. */
export function decodePayload(def: MessageDef, payload: Uint8Array): Record<string, FieldValue> {
  const full = new Uint8Array(Math.max(payloadLength(def), payload.length));
  full.set(payload);
  const view = new DataView(full.buffer);
  const out: Record<string, FieldValue> = {};
  let off = 0;
  for (const [name, t, len] of def.fields) {
    const size = SIZE[t];
    if (t === 'char') {
      const n = Math.max(1, len);
      let s = '';
      for (let i = 0; i < n; i++) {
        const c = full[off + i];
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      out[name] = s;
      off += n;
    } else if (len > 0) {
      const arr: (number | bigint)[] = [];
      for (let i = 0; i < len; i++) arr.push(readValue(view, off + i * size, t));
      out[name] = arr as number[] | bigint[];
      off += size * len;
    } else {
      out[name] = readValue(view, off, t);
      off += size;
    }
  }
  return out;
}

export function encodePayload(def: MessageDef, fields: Record<string, FieldValue | undefined>): Uint8Array {
  const buf = new Uint8Array(payloadLength(def));
  const view = new DataView(buf.buffer);
  let off = 0;
  for (const [name, t, len] of def.fields as FieldDef[]) {
    const size = SIZE[t];
    const v = fields[name];
    if (t === 'char') {
      const n = Math.max(1, len);
      const s = typeof v === 'string' ? v : '';
      for (let i = 0; i < Math.min(n, s.length); i++) buf[off + i] = s.charCodeAt(i) & 0xff;
      off += n;
    } else if (len > 0) {
      const arr = Array.isArray(v) ? v : [];
      for (let i = 0; i < len; i++) writeValue(view, off + i * size, t, (arr[i] as number | bigint | undefined) ?? 0);
      off += size * len;
    } else {
      if (v !== undefined) writeValue(view, off, t, v as number | bigint);
      off += size;
    }
  }
  return buf;
}

export interface EncodeOptions {
  sysid: number;
  compid: number;
  seq: number;
}

/** Build a MAVLink 2 frame (unsigned, trailing zeros truncated). */
export function encodeFrame(name: string, fields: Record<string, FieldValue | undefined>, opts: EncodeOptions): Uint8Array {
  const id = messageId(name);
  const def = MESSAGES[id];
  const payload = encodePayload(def, fields);
  let len = payload.length;
  while (len > 1 && payload[len - 1] === 0) len--;
  const frame = new Uint8Array(10 + len + 2);
  frame[0] = 0xfd;
  frame[1] = len;
  frame[2] = 0;
  frame[3] = 0;
  frame[4] = opts.seq & 0xff;
  frame[5] = opts.sysid;
  frame[6] = opts.compid;
  frame[7] = id & 0xff;
  frame[8] = (id >> 8) & 0xff;
  frame[9] = (id >> 16) & 0xff;
  frame.set(payload.subarray(0, len), 10);
  let crc = crc16(frame, 1, 10 + len);
  crc = crcAccumulate(def.crc, crc);
  frame[10 + len] = crc & 0xff;
  frame[11 + len] = crc >> 8;
  return frame;
}

export interface ParserStats {
  frames: number;
  crcErrors: number;
  unknown: number;
  lost: number;
}

/** Streaming parser for MAVLink 1 and 2 frames. Signed frames are accepted without checking the signature. */
export class MavParser {
  private buf = new Uint8Array(0);
  private lastSeq = new Map<number, number>();
  readonly stats: ParserStats = { frames: 0, crcErrors: 0, unknown: 0, lost: 0 };

  push(chunk: Uint8Array): MavMessage[] {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf);
    merged.set(chunk, this.buf.length);
    const out: MavMessage[] = [];
    let i = 0;

    while (i < merged.length) {
      const stx = merged[i];
      if (stx !== 0xfd && stx !== 0xfe) { i++; continue; }
      const v2 = stx === 0xfd;
      const headerLen = v2 ? 10 : 6;
      if (merged.length - i < headerLen) break;
      const len = merged[i + 1];
      const signed = v2 && (merged[i + 2] & 0x01) !== 0;
      const total = headerLen + len + 2 + (signed ? 13 : 0);
      if (merged.length - i < total) break;

      const seq = merged[i + (v2 ? 4 : 2)];
      const sysid = merged[i + (v2 ? 5 : 3)];
      const compid = merged[i + (v2 ? 6 : 4)];
      const msgid = v2
        ? merged[i + 7] | (merged[i + 8] << 8) | (merged[i + 9] << 16)
        : merged[i + 5];
      const def = MESSAGES[msgid];
      if (!def) {
        // Unknown message: CRC cannot be checked, so only skip it when the next byte looks like a frame start.
        const next = merged[i + total];
        if (next === undefined || next === 0xfd || next === 0xfe) {
          this.stats.unknown++;
          i += total;
        } else {
          i++;
        }
        continue;
      }
      let crc = crc16(merged, i + 1, i + headerLen + len);
      crc = crcAccumulate(def.crc, crc);
      const got = merged[i + headerLen + len] | (merged[i + headerLen + len + 1] << 8);
      if (crc !== got) {
        this.stats.crcErrors++;
        i++;
        continue;
      }
      const key = (sysid << 8) | compid;
      const prev = this.lastSeq.get(key);
      if (prev !== undefined) this.stats.lost += (seq - prev - 1 + 256) % 256;
      this.lastSeq.set(key, seq);
      this.stats.frames++;
      const payload = merged.subarray(i + headerLen, i + headerLen + len);
      out.push({ msgid, name: def.name, sysid, compid, seq, fields: decodePayload(def, payload) });
      i += total;
    }

    this.buf = merged.slice(i);
    if (this.buf.length > 4096) this.buf = this.buf.slice(-280);
    return out;
  }
}
