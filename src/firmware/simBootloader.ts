// A simulated ArduPilot bootloader (bl_protocol.cpp behaviour) for the demo vehicle and the tests.
import type { Transport } from '../link/transport';
import { flashCrc } from './apj';

const INSYNC = 0x12, EOC = 0x20, OK = 0x10, FAILED = 0x11, INVALID = 0x13;

export class SimBootloader implements Transport {
  readonly label = 'Demo bootloader · CubeOrange+';
  onData: (chunk: Uint8Array) => void = () => {};
  onClose: (reason?: string) => void = () => {};
  readonly boardId: number;
  readonly flashSize: number;
  readonly flash: Uint8Array;
  booted = false;
  programmed = 0;
  private rx: number[] = [];
  private busy = false;
  private address = 0;
  private gotDevice = 0;
  private synced = false;
  /** Corrupts one programmed byte, to exercise the CRC failure path. */
  corrupt = false;

  constructor(opts: { boardId?: number; flashSize?: number; speed?: number } = {}) {
    this.boardId = opts.boardId ?? 1063;
    this.flashSize = opts.flashSize ?? 1966080;
    this.flash = new Uint8Array(this.flashSize).fill(0xab);
    this.speed = opts.speed ?? 1;
  }
  private speed: number;

  async open(): Promise<void> {}
  async close(): Promise<void> {}

  async write(data: Uint8Array): Promise<void> {
    for (const b of data) this.rx.push(b);
    if (!this.busy) void this.process();
  }

  private reply(...bytes: number[]): void {
    const out = new Uint8Array(bytes);
    setTimeout(() => this.onData(out), 0);
  }
  private ok(): void { this.reply(INSYNC, OK); }
  private u32(v: number): number[] { return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]; }

  /** Takes n bytes once they have arrived; null if the command is still incomplete. */
  private need(n: number): number[] | null {
    return this.rx.length >= n ? this.rx.splice(0, n) : null;
  }

  private async process(): Promise<void> {
    this.busy = true;
    try {
      for (;;) {
        const cmd = this.rx[0];
        if (cmd === undefined) break;
        const len = this.commandLength(cmd);
        if (len === null) { this.rx.shift(); continue; } // noise
        if (this.rx.length < len) break;
        const bytes = this.need(len)!;
        if (bytes[len - 1] !== EOC) { this.reply(INSYNC, INVALID); continue; }
        await this.exec(bytes);
      }
    } finally {
      this.busy = false;
    }
  }

  private commandLength(cmd: number): number | null {
    switch (cmd) {
      case 0x21: case 0x23: case 0x29: case 0x30: return 2;
      case 0x22: return 3;
      case 0x27: return this.rx.length >= 2 ? 3 + this.rx[1] : 2 + 254; // wait for the length byte
      default: return null;
    }
  }

  private async exec(b: number[]): Promise<void> {
    switch (b[0]) {
      case 0x21: this.synced = true; this.ok(); break;
      case 0x22: {
        const v = ({ 1: 5, 2: this.boardId, 3: 0, 4: this.flashSize, 6: 0 } as Record<number, number>)[b[1]];
        if (v === undefined) { this.reply(INSYNC, INVALID); break; }
        this.gotDevice |= 1 << b[1];
        this.reply(...this.u32(v), INSYNC, OK);
        break;
      }
      case 0x23:
        if (!this.synced || (this.gotDevice & 0x16) !== 0x16) { this.reply(INSYNC, INVALID); break; }
        await new Promise(r => setTimeout(r, 1500 * this.speed));
        this.flash.fill(0xff);
        this.address = 0;
        this.ok();
        break;
      case 0x27: {
        const n = b[1];
        if (n % 4 || this.address + n > this.flashSize) { this.reply(INSYNC, INVALID); break; }
        this.flash.set(b.slice(2, 2 + n), this.address);
        if (this.corrupt && this.address <= 1024 && 1024 < this.address + n) this.flash[1024] ^= 1;
        this.address += n;
        this.programmed += n;
        if (this.speed && this.programmed % (252 * 40) === 0) await new Promise(r => setTimeout(r, 1));
        this.ok();
        break;
      }
      case 0x29: {
        // The flash after the image is still 0xFF, so the image CRC padded to the flash size matches flashCrc()
        let end = this.flashSize;
        while (end > 0 && this.flash[end - 1] === 0xff) end--;
        end = Math.ceil(end / 4) * 4;
        this.reply(...this.u32(flashCrc(this.flash.subarray(0, end), this.flashSize)), INSYNC, OK);
        break;
      }
      case 0x30:
        this.booted = true;
        this.ok();
        setTimeout(() => this.onClose('Rebooted into the new firmware'), 50);
        break;
      default:
        this.reply(INSYNC, FAILED);
    }
  }
}
