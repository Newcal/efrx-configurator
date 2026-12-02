export interface Transport {
  readonly label: string;
  open(): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  onData: (chunk: Uint8Array) => void;
  onClose: (reason?: string) => void;
}

export function webSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

/** USB or UART flight controller through the Web Serial API (Chrome, Edge, ChromeOS). */
export class WebSerialTransport implements Transport {
  onData: (chunk: Uint8Array) => void = () => {};
  onClose: (reason?: string) => void = () => {};
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private closing = false;

  constructor(readonly port: SerialPort, private readonly baudRate: number) {}

  get label(): string {
    const info = this.port.getInfo();
    const vid = info.usbVendorId?.toString(16).padStart(4, '0');
    const pid = info.usbProductId?.toString(16).padStart(4, '0');
    return vid ? `USB ${vid}:${pid} · ${this.baudRate}` : `Serial · ${this.baudRate}`;
  }

  static async request(baudRate: number): Promise<WebSerialTransport> {
    const port = await navigator.serial.requestPort();
    return new WebSerialTransport(port, baudRate);
  }

  static async known(): Promise<SerialPort[]> {
    return webSerialSupported() ? navigator.serial.getPorts() : [];
  }

  async open(): Promise<void> {
    await this.port.open({ baudRate: this.baudRate, bufferSize: 65536 });
    this.writer = this.port.writable!.getWriter();
    void this.readLoop();
  }

  private async readLoop(): Promise<void> {
    while (this.port.readable && !this.closing) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value) this.onData(value);
        }
      } catch (err) {
        if (!this.closing) {
          this.onClose(err instanceof Error ? err.message : String(err));
          return;
        }
      } finally {
        this.reader.releaseLock();
        this.reader = null;
      }
    }
    if (!this.closing) this.onClose('Port closed');
  }

  async write(data: Uint8Array): Promise<void> {
    await this.writer?.write(data);
  }

  async close(): Promise<void> {
    this.closing = true;
    try { await this.reader?.cancel(); } catch { /* already closed */ }
    try { this.writer?.releaseLock(); } catch { /* already released */ }
    try { await this.port.close(); } catch { /* unplugged */ }
  }
}

/**
 * MAVLink over a WebSocket, one binary message per chunk of the MAVLink byte stream.
 * EFRX GCS (the SIYI remote app) serves the configurator and this bridge at ws://127.0.0.1:5761/mavlink
 * in engineer mode, sharing the vehicle link it already has.
 */
export class WebSocketTransport implements Transport {
  onData: (chunk: Uint8Array) => void = () => {};
  onClose: (reason?: string) => void = () => {};
  private ws: WebSocket | null = null;
  private closing = false;

  constructor(readonly url: string, readonly name = 'EFRX GCS link') {}

  get label(): string { return this.name; }

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      ws.binaryType = 'arraybuffer';
      let opened = false;
      ws.onopen = () => { opened = true; resolve(); };
      ws.onmessage = e => { if (e.data instanceof ArrayBuffer) this.onData(new Uint8Array(e.data)); };
      ws.onerror = () => { if (!opened) reject(new Error(`Could not reach ${this.url}. Is EFRX GCS open and in engineer mode?`)); };
      ws.onclose = e => {
        this.ws = null;
        if (opened && !this.closing) this.onClose(e.reason || 'The EFRX GCS link closed');
        if (!opened) reject(new Error(`Could not reach ${this.url}.`));
      };
      this.ws = ws;
    });
  }

  async write(data: Uint8Array): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(new Uint8Array(data));
  }

  async close(): Promise<void> {
    this.closing = true;
    this.ws?.close();
    this.ws = null;
  }
}
