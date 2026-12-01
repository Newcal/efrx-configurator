// ArduPilot .apj firmware files and the bootloader CRC.
import { BOARDS } from './boards.gen';

export interface Apj {
  boardId: number;
  boardRevision: number;
  image: Uint8Array;
  extf: Uint8Array | null;
  imageSize: number;
  extfSize: number;
  summary: string;
  version: string;
  gitIdentity: string;
  buildTime: number;
  imageMaxSize: number;
  fileName: string;
}

function b64(s: string): Uint8Array {
  const bin = atob(s.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** zlib inflate with the browser's DecompressionStream ('deflate' is the zlib wrapped format). */
async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function pad4(a: Uint8Array): Uint8Array {
  if (a.length % 4 === 0) return a;
  const out = new Uint8Array(a.length + (4 - (a.length % 4))).fill(0xff);
  out.set(a);
  return out;
}

export async function parseApj(text: string, fileName = 'firmware.apj'): Promise<Apj> {
  let d: Record<string, any>;
  try { d = JSON.parse(text); } catch { throw new Error('Not an .apj file (it should be JSON from firmware.ardupilot.org or a waf build).'); }
  if (typeof d.image !== 'string' || typeof d.board_id !== 'number') throw new Error('The .apj file has no image or board_id.');
  const image = pad4(await inflate(b64(d.image)));
  const extf = typeof d.extf_image === 'string' ? pad4(await inflate(b64(d.extf_image))) : null;
  if (d.image_size && Math.abs(image.length - d.image_size) > 3) throw new Error(`Image size ${image.length} does not match the header (${d.image_size}). The file may be damaged.`);
  return {
    boardId: d.board_id, boardRevision: d.board_revision ?? 0, image, extf, imageSize: d.image_size ?? image.length,
    extfSize: d.extf_image_size ?? (extf?.length ?? 0), summary: d.summary ?? '', version: d.version ?? '', gitIdentity: d.git_identity ?? '',
    buildTime: d.build_time ?? 0, imageMaxSize: d.image_maxsize ?? 0, fileName,
  };
}

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC32 as the ArduPilot bootloader computes it: reflected table, state starts at 0, no final xor. */
export function crc32(data: Uint8Array, state = 0): number {
  let s = state >>> 0;
  for (let i = 0; i < data.length; i++) s = (TABLE[(s ^ data[i]) & 0xff] ^ (s >>> 8)) >>> 0;
  return s;
}

/** CRC of the whole flash area after programming: image then 0xFF up to the flash size. */
export function flashCrc(image: Uint8Array, flashSize: number): number {
  let s = crc32(image);
  const pad = new Uint8Array([0xff, 0xff, 0xff, 0xff]);
  for (let i = image.length; i < flashSize - 1; i += 4) s = crc32(pad, s);
  return s;
}

/** Board ids that accept firmware built for another id (from uploader.py). */
export const COMPATIBLE: Record<number, number> = { 33: 9 };

export function boardNames(id: number): string[] {
  const list = BOARDS[id] ?? [];
  // Plain board first, variants after, AP_Periph and test builds last
  const rank = (n: string) => (/periph|SimOnHardWare|-bl$/i.test(n) ? 3 : /-(bdshot|ODID|heli)/.test(n) ? 2 : 0) + n.length / 100;
  return [...list].sort((a, b) => rank(a) - rank(b));
}

export function boardLabel(id: number): string {
  const n = boardNames(id);
  return n.length ? n[0] : `board id ${id}`;
}

export type FwVehicle = 'Copter' | 'Heli' | 'Plane' | 'Rover' | 'Sub';
export type FwRelease = 'stable' | 'beta' | 'latest';

/** firmware.ardupilot.org layout: Copter/stable/CubeOrangePlus/arducopter.apj, heli builds in a -heli folder. */
export function firmwareUrl(vehicle: FwVehicle, release: FwRelease, board: string): string {
  const dir = vehicle === 'Heli' ? 'Copter' : vehicle;
  const folder = vehicle === 'Heli' ? `${board}-heli` : board;
  const file = { Copter: 'arducopter', Heli: 'arducopter-heli', Plane: 'arduplane', Rover: 'ardurover', Sub: 'ardusub' }[vehicle];
  return `https://firmware.ardupilot.org/${dir}/${release}/${folder}/${file}.apj`;
}
