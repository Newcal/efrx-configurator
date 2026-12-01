// Client for the ArduPilot / PX4 serial bootloader (Tools/AP_Bootloader/bl_protocol.cpp), as uploader.py drives it.
import type { Transport } from '../link/transport';
import { COMPATIBLE, flashCrc, crc32 } from './apj';
import type { Apj } from './apj';

const INSYNC = 0x12, EOC = 0x20, OK = 0x10, FAILED = 0x11, INVALID = 0x13, BAD_SILICON = 0x14;
const GET_SYNC = 0x21, GET_DEVICE = 0x22, CHIP_ERASE = 0x23, PROG_MULTI = 0x27, GET_CRC = 0x29, BOOT = 0x30;
const EXTF_ERASE = 0x34, EXTF_PROG_MULTI = 0x35, EXTF_GET_CRC = 0x37;
const INFO_BL_REV = 1, INFO_BOARD_ID = 2, INFO_BOARD_REV = 3, INFO_FLASH_SIZE = 4, INFO_EXTF_SIZE = 6;
export const PROG_MULTI_MAX = 252;

export interface BoardInfo { blRev: number; boardId: number; boardRev: number; flashSize: number; extfSize: number }

export class BootloaderError extends Error {}

export class Bootloader {
  private buf = new Uint8Array(0);
  private waiter: (() => void) | null = null;

  constructor(private readonly link: Transport) {
    link.onData = chunk => {
      const next = new Uint8Array(this.buf.length + chunk.length);
      next.set(this.buf);
      next.set(chunk, this.buf.length);
      this.buf = next;
      this.waiter?.();
    };
  }

  private flush(): void { this.buf = new Uint8Array(0); }

  private async read(n: number, timeoutMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    while (this.buf.length < n) {
      const left = deadline - Date.now();
      if (left <= 0) throw new BootloaderError('timeout');
      await new Promise<void>(resolve => {
        const t = setTimeout(() => { this.waiter = null; resolve(); }, left);
        this.waiter = () => { clearTimeout(t); this.waiter = null; resolve(); };
      });
    }
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return out;
  }

  private send(...parts: (number | Uint8Array)[]): Promise<void> {
    let len = 0;
    for (const p of parts) len += typeof p === 'number' ? 1 : p.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) {
      if (typeof p === 'number') out[o++] = p;
      else { out.set(p, o); o += p.length; }
    }
    return this.link.write(out);
  }

  private async getSync(timeoutMs = 1000): Promise<void> {
    const [a, b] = await this.read(2, timeoutMs);
    if (a !== INSYNC) throw new BootloaderError(`Out of sync (0x${a.toString(16)} instead of INSYNC).`);
    if (b === INVALID) throw new BootloaderError('Bootloader reports an invalid operation.');
    if (b === FAILED) throw new BootloaderError('Bootloader reports the operation failed.');
    if (b === BAD_SILICON) throw new BootloaderError('This chip revision cannot be programmed (F4 silicon errata).');
    if (b !== OK) throw new BootloaderError(`Unexpected reply 0x${b.toString(16)}.`);
  }

  private async u32(timeoutMs = 1000): Promise<number> {
    const b = await this.read(4, timeoutMs);
    return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  }

  /** Sends GET_SYNC until the bootloader answers. */
  async sync(timeoutMs = 8000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      this.flush();
      await this.send(GET_SYNC, EOC);
      try {
        await this.getSync(250);
        // A slow first reply can leave extra INSYNC/OK pairs queued from earlier attempts: let them land, then drop them
        await new Promise(r => setTimeout(r, 120));
        this.flush();
        return;
      } catch (e) {
        if (Date.now() > deadline) throw new BootloaderError('No reply from a bootloader on this port. Check the board rebooted into the bootloader (fast blinking LED) and that you picked its port.');
      }
    }
  }

  async info(param: number): Promise<number> {
    this.flush();
    await this.send(GET_DEVICE, param, EOC);
    const v = await this.u32();
    await this.getSync();
    return v;
  }

  async identify(): Promise<BoardInfo> {
    await this.sync();
    const blRev = await this.info(INFO_BL_REV);
    if (blRev < 2 || blRev > 5) throw new BootloaderError(`Unsupported bootloader protocol ${blRev}.`);
    let extfSize = 0;
    try { extfSize = await this.info(INFO_EXTF_SIZE); } catch { await this.sync(2000); }
    const boardId = await this.info(INFO_BOARD_ID);
    const boardRev = await this.info(INFO_BOARD_REV);
    const flashSize = await this.info(INFO_FLASH_SIZE);
    return { blRev, boardId, boardRev, flashSize, extfSize };
  }

  async erase(onTick?: (s: number) => void): Promise<void> {
    this.flush();
    await this.send(CHIP_ERASE, EOC);
    const start = Date.now();
    const tick = setInterval(() => onTick?.((Date.now() - start) / 1000), 200);
    try { await this.getSync(30000); } finally { clearInterval(tick); }
  }

  async program(image: Uint8Array, onProgress: (done: number) => void, extf = false): Promise<void> {
    for (let o = 0; o < image.length; o += PROG_MULTI_MAX) {
      const chunk = image.subarray(o, Math.min(image.length, o + PROG_MULTI_MAX));
      await this.send(extf ? EXTF_PROG_MULTI : PROG_MULTI, chunk.length, chunk, EOC);
      await this.getSync(2000);
      if ((o / PROG_MULTI_MAX) % 32 === 0) onProgress(Math.min(image.length, o + chunk.length));
    }
    onProgress(image.length);
  }

  async crc(): Promise<number> {
    this.flush();
    await this.send(GET_CRC, EOC);
    const v = await this.u32(10000);
    await this.getSync();
    return v;
  }

  async extfErase(size: number, onPct: (pct: number) => void): Promise<void> {
    await this.send(EXTF_ERASE, new Uint8Array(new Uint32Array([size]).buffer), EOC);
    await this.getSync();
    // Progress bytes until 90 %, then INSYNC/OK when the erase finishes
    let pct = 0;
    while (pct < 90) { pct = (await this.read(1, 30000))[0]; onPct(pct); }
    await this.getSync(30000);
  }

  async extfCrc(size: number): Promise<number> {
    await this.send(EXTF_GET_CRC, new Uint8Array(new Uint32Array([size]).buffer), EOC);
    const v = await this.u32(10000);
    await this.getSync();
    return v;
  }

  /** True if a bootloader still answers on this link (used to tell whether the board started its firmware). */
  async alive(timeoutMs = 600): Promise<boolean> {
    try { this.flush(); await this.send(GET_SYNC, EOC); await this.getSync(timeoutMs); return true; } catch { return false; }
  }

  async reboot(blRev: number): Promise<void> {
    this.flush();
    await this.send(BOOT, EOC);
    if (blRev >= 3) {
      try { await this.getSync(1500); } catch { /* the port can drop as the board resets */ }
    }
  }
}

export type FlashStep = 'sync' | 'start' | 'identify' | 'erase-extf' | 'program-extf' | 'verify-extf' | 'erase' | 'program' | 'verify' | 'reboot' | 'done';
export interface FlashProgress { step: FlashStep; done: number; total: number; message: string }

/** Board id check as uploader.py does it. Returns an error message or null. */
export function checkBoard(info: BoardInfo, apj: Apj): string | null {
  if (info.boardId !== apj.boardId && COMPATIBLE[info.boardId] !== apj.boardId) {
    return `This firmware is for board id ${apj.boardId}, the connected board is id ${info.boardId}.`;
  }
  if (apj.image.length > info.flashSize) return `The image (${apj.image.length} bytes) is larger than the board's flash (${info.flashSize} bytes).`;
  if (apj.extfSize > info.extfSize) return `The image needs ${apj.extfSize} bytes of external flash, the board has ${info.extfSize}.`;
  return null;
}

/** The whole uploader.py sequence: identify, check, (external flash), erase, program, CRC verify, reboot. */
export async function flashFirmware(bl: Bootloader, apj: Apj, onProgress: (p: FlashProgress) => void, opts: { force?: boolean; info?: BoardInfo } = {}): Promise<BoardInfo> {
  onProgress({ step: 'identify', done: 0, total: 1, message: 'Talking to the bootloader' });
  const info = opts.info ?? await bl.identify();
  const problem = checkBoard(info, apj);
  if (problem && !(opts.force && info.boardId !== apj.boardId && apj.image.length <= info.flashSize)) throw new BootloaderError(problem);

  if (apj.extf && apj.extfSize > 0) {
    onProgress({ step: 'erase-extf', done: 0, total: 100, message: 'Erasing external flash' });
    await bl.extfErase(apj.extfSize, pct => onProgress({ step: 'erase-extf', done: pct, total: 100, message: 'Erasing external flash' }));
    onProgress({ step: 'program-extf', done: 0, total: apj.extf.length, message: 'Writing external flash' });
    await bl.program(apj.extf, done => onProgress({ step: 'program-extf', done, total: apj.extf!.length, message: 'Writing external flash' }), true);
    onProgress({ step: 'verify-extf', done: 0, total: 1, message: 'Checking external flash' });
    const got = await bl.extfCrc(apj.extfSize);
    const want = crc32(apj.extf.subarray(0, apj.extfSize));
    if (got !== want) throw new BootloaderError(`External flash CRC mismatch (board 0x${got.toString(16)}, file 0x${want.toString(16)}).`);
  }

  onProgress({ step: 'erase', done: 0, total: 1, message: 'Erasing flash (about 10 s)' });
  await bl.erase(s => onProgress({ step: 'erase', done: Math.min(s, 12), total: 12, message: 'Erasing flash (about 10 s)' }));
  onProgress({ step: 'program', done: 0, total: apj.image.length, message: 'Writing firmware' });
  await bl.program(apj.image, done => onProgress({ step: 'program', done, total: apj.image.length, message: 'Writing firmware' }));
  onProgress({ step: 'verify', done: 0, total: 1, message: 'Verifying CRC' });
  const got = await bl.crc();
  const want = flashCrc(apj.image, info.flashSize);
  if (got !== want) throw new BootloaderError(`Verify failed: flash CRC 0x${got.toString(16)}, expected 0x${want.toString(16)}. Flash again before flying.`);
  onProgress({ step: 'reboot', done: 0, total: 1, message: 'Starting the new firmware' });
  await bl.reboot(info.blRev);
  onProgress({ step: 'done', done: 1, total: 1, message: 'Done' });
  return info;
}
