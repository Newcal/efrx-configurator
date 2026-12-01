// NTRIP client. Browsers cannot open TCP sockets, so the bytes go through a small WebSocket bridge
// (tools/ntrip_bridge.py) that connects to the caster. The NTRIP protocol itself runs here.

export interface ByteSocket {
  send(data: Uint8Array | string): void;
  close(): void;
  onOpen: () => void;
  onData: (data: Uint8Array) => void;
  onClose: (reason: string) => void;
}

export interface CasterAddress { host: string; port: number; tls: boolean }

/** WebSocket to the bridge. Binary frames carry the TCP stream; text frames carry bridge events as JSON. */
export class BridgeSocket implements ByteSocket {
  onOpen = () => {};
  onData: (data: Uint8Array) => void = () => {};
  onClose: (reason: string) => void = () => {};
  private ws: WebSocket;
  private closed = false;

  constructor(bridgeUrl: string, target: CasterAddress) {
    const url = new URL(bridgeUrl);
    url.searchParams.set('host', target.host);
    url.searchParams.set('port', String(target.port));
    url.searchParams.set('tls', target.tls ? '1' : '0');
    this.ws = new WebSocket(url.toString());
    this.ws.binaryType = 'arraybuffer';
    this.ws.onmessage = ev => {
      if (typeof ev.data === 'string') {
        let msg: { event?: string; message?: string } = {};
        try { msg = JSON.parse(ev.data); } catch { /* ignore */ }
        if (msg.event === 'open') this.onOpen();
        else if (msg.event === 'error') this.finish(msg.message ?? 'Bridge error');
        return;
      }
      this.onData(new Uint8Array(ev.data as ArrayBuffer));
    };
    this.ws.onerror = () => this.finish(`Cannot reach the NTRIP bridge at ${bridgeUrl}. Is ntrip_bridge.py running?`);
    this.ws.onclose = ev => this.finish(ev.reason || 'Connection closed');
  }

  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.onClose(reason);
    try { this.ws.close(); } catch { /* closed */ }
  }

  send(data: Uint8Array | string): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data));
  }

  close(): void {
    this.closed = true;
    try { this.ws.close(); } catch { /* closed */ }
  }
}

export interface NtripConfig {
  caster: CasterAddress;
  mountpoint: string;
  username: string;
  password: string;
  version: 1 | 2;
}

export interface MountPoint {
  name: string; identifier: string; format: string; formatDetails: string; carrier: number; navSystem: string;
  network: string; country: string; lat: number; lon: number; nmea: boolean; authentication: string; bitrate: number;
}

function basicAuth(user: string, pass: string): string {
  if (!user && !pass) return '';
  const bytes = new TextEncoder().encode(`${user}:${pass}`);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return `Authorization: Basic ${btoa(bin)}\r\n`;
}

export function buildRequest(cfg: NtripConfig, path: string, gga?: string): string {
  const agent = 'User-Agent: NTRIP EFRXConfigurator/0.2\r\n';
  if (cfg.version === 2) {
    return `GET /${path} HTTP/1.1\r\nHost: ${cfg.caster.host}:${cfg.caster.port}\r\nNtrip-Version: Ntrip/2.0\r\n${agent}`
      + `${basicAuth(cfg.username, cfg.password)}${gga ? `Ntrip-GGA: ${gga}\r\n` : ''}Connection: close\r\n\r\n`;
  }
  return `GET /${path} HTTP/1.0\r\n${agent}Accept: */*\r\n${basicAuth(cfg.username, cfg.password)}Connection: close\r\n\r\n`;
}

/** NMEA GGA sentence for VRS and nearest base selection. */
export function buildGga(lat: number, lon: number, altM: number, sats = 12, hdop = 1.0, date = new Date()): string {
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = (date.getUTCSeconds() + date.getUTCMilliseconds() / 1000).toFixed(2).padStart(5, '0');
  const dm = (v: number, degDigits: number) => {
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = (a - d) * 60;
    return `${String(d).padStart(degDigits, '0')}${m.toFixed(5).padStart(8, '0')}`;
  };
  const body = `GPGGA,${hh}${mm}${ss},${dm(lat, 2)},${lat >= 0 ? 'N' : 'S'},${dm(lon, 3)},${lon >= 0 ? 'E' : 'W'},1,`
    + `${String(Math.min(99, sats)).padStart(2, '0')},${hdop.toFixed(1)},${altM.toFixed(1)},M,0.0,M,,`;
  let cs = 0;
  for (let i = 0; i < body.length; i++) cs ^= body.charCodeAt(i);
  return `$${body}*${cs.toString(16).toUpperCase().padStart(2, '0')}`;
}

export function parseSourceTable(text: string): MountPoint[] {
  const out: MountPoint[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('STR;')) continue;
    const f = line.split(';');
    out.push({
      name: f[1] ?? '', identifier: f[2] ?? '', format: f[3] ?? '', formatDetails: f[4] ?? '', carrier: Number(f[5]) || 0,
      navSystem: f[6] ?? '', network: f[7] ?? '', country: f[8] ?? '', lat: Number(f[9]) || 0, lon: Number(f[10]) || 0,
      nmea: f[11] === '1', authentication: f[15] ?? '', bitrate: Number(f[17]) || 0,
    });
  }
  return out;
}

type ParseState = 'header' | 'stream' | 'chunk-size' | 'chunk-data' | 'chunk-crlf';

/** Parses the caster's reply: ICY 200 OK (v1), HTTP/1.x 200 with optional chunked body (v2), or an error. */
export class NtripResponseParser {
  private state: ParseState = 'header';
  private head = '';
  private chunked = false;
  private chunkLeft = 0;
  private sizeLine = '';
  status = '';
  /** True once a 200 stream header was accepted. */
  ok = false;

  constructor(
    private readonly onBody: (data: Uint8Array) => void,
    private readonly onError: (message: string) => void,
    private readonly onSourceTable?: (text: string) => void,
  ) {}

  push(data: Uint8Array): void {
    if (this.state === 'header') {
      for (let i = 0; i < data.length; i++) this.head += String.fromCharCode(data[i]);
      const icy = this.head.startsWith('ICY 200 OK');
      const end = this.head.indexOf('\r\n\r\n');
      let bodyStart = -1;
      if (icy) {
        // Many v1 casters send "ICY 200 OK\r\n" and start the stream without a blank line
        const lineEnd = this.head.indexOf('\r\n');
        if (lineEnd < 0) return;
        bodyStart = this.head.startsWith('ICY 200 OK\r\n\r\n') ? lineEnd + 4 : lineEnd + 2;
        this.status = 'ICY 200 OK';
      } else if (end >= 0) {
        bodyStart = end + 4;
        const header = this.head.slice(0, end);
        this.status = header.split('\r\n')[0];
        if (/^SOURCETABLE 200/i.test(this.status) || /content-type:\s*gnss\/sourcetable/i.test(header)) {
          this.state = 'stream';
          this.sourceTableText = this.head.slice(bodyStart);
          this.collectingTable = true;
          this.checkTable();
          return;
        }
        if (!/^HTTP\/1\.[01] 200/.test(this.status)) {
          this.onError(describeStatus(this.status));
          return;
        }
        this.chunked = /transfer-encoding:\s*chunked/i.test(header);
      } else if (/^ERROR/.test(this.head) && this.head.includes('\r\n')) {
        this.onError(`Caster replied: ${this.head.split('\r\n')[0]}`);
        this.head = '';
        return;
      } else {
        if (this.head.length > 8192) this.onError('Caster sent an invalid reply');
        else if (/^(SOURCETABLE|HTTP|ICY|ERROR)/.test(this.head) || this.head.length < 16) return;
        else this.onError(`Unexpected reply from caster: ${this.head.slice(0, 40)}`);
        return;
      }
      const rest = data.subarray(data.length - (this.head.length - bodyStart));
      this.head = '';
      this.ok = true;
      this.state = this.chunked ? 'chunk-size' : 'stream';
      if (rest.length) this.feedBody(rest);
      return;
    }
    if (this.collectingTable) {
      for (let i = 0; i < data.length; i++) this.sourceTableText += String.fromCharCode(data[i]);
      this.checkTable();
      return;
    }
    this.feedBody(data);
  }

  private collectingTable = false;
  private sourceTableText = '';

  private checkTable(): void {
    if (/ENDSOURCETABLE/.test(this.sourceTableText)) {
      this.collectingTable = false;
      if (this.onSourceTable) this.onSourceTable(this.sourceTableText);
      else this.onError('Mountpoint not found. The caster returned its source table.');
    }
  }

  /** Call when the connection closes, so a table without ENDSOURCETABLE is still delivered. */
  end(): void {
    if (this.collectingTable && this.onSourceTable) {
      this.collectingTable = false;
      this.onSourceTable(this.sourceTableText);
    }
  }

  private feedBody(data: Uint8Array): void {
    if (!this.chunked) { this.onBody(data); return; }
    let i = 0;
    while (i < data.length) {
      if (this.state === 'chunk-size') {
        const c = data[i++];
        if (c === 0x0a) {
          this.chunkLeft = parseInt(this.sizeLine.split(';')[0].trim(), 16);
          this.sizeLine = '';
          if (Number.isNaN(this.chunkLeft)) { this.onError('Bad chunked encoding from caster'); return; }
          if (this.chunkLeft === 0) { this.onError('Caster ended the stream'); return; }
          this.state = 'chunk-data';
        } else if (c !== 0x0d) {
          this.sizeLine += String.fromCharCode(c);
        }
      } else if (this.state === 'chunk-data') {
        const n = Math.min(this.chunkLeft, data.length - i);
        this.onBody(data.subarray(i, i + n));
        i += n;
        this.chunkLeft -= n;
        if (this.chunkLeft === 0) this.state = 'chunk-crlf';
      } else {
        const c = data[i++];
        if (c === 0x0a) this.state = 'chunk-size';
      }
    }
  }
}

function describeStatus(status: string): string {
  if (/ 401/.test(status)) return 'Caster refused the username or password (401).';
  if (/ 403/.test(status)) return 'Caster refused access to this mountpoint (403).';
  if (/ 404/.test(status)) return 'Mountpoint not found (404).';
  if (/ 409/.test(status)) return 'This account is already connected elsewhere (409).';
  return `Caster replied: ${status}`;
}

/** Fetch and parse the caster's source table. */
export function fetchSourceTable(socket: ByteSocket, cfg: NtripConfig, timeoutMs = 10000): Promise<MountPoint[]> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => { if (!done) { done = true; clearTimeout(timer); socket.close(); fn(); } };
    const timer = setTimeout(() => finish(() => reject(new Error('Caster did not send a source table in time'))), timeoutMs);
    const parser = new NtripResponseParser(
      () => {},
      msg => finish(() => reject(new Error(msg))),
      text => finish(() => resolve(parseSourceTable(text))),
    );
    socket.onOpen = () => socket.send(buildRequest(cfg, ''));
    socket.onData = d => parser.push(d);
    socket.onClose = reason => { parser.end(); finish(() => reject(new Error(reason))); };
  });
}

export interface StreamHandlers {
  onStreaming: () => void;
  onData: (data: Uint8Array) => void;
  onError: (message: string) => void;
}

/** Open a correction stream. Returns a function that sends a GGA line to the caster. */
export function openStream(socket: ByteSocket, cfg: NtripConfig, h: StreamHandlers, initialGga?: string): (gga: string) => void {
  let streaming = false;
  let failed = false;
  const parser = new NtripResponseParser(
    data => {
      if (!streaming) { streaming = true; h.onStreaming(); }
      h.onData(data);
    },
    msg => { failed = true; h.onError(msg); socket.close(); },
  );
  socket.onOpen = () => {
    socket.send(buildRequest(cfg, encodeURI(cfg.mountpoint), cfg.version === 2 ? initialGga : undefined));
    if (initialGga && cfg.version === 1) socket.send(`${initialGga}\r\n`);
  };
  socket.onData = d => {
    const wasHeader = !streaming;
    parser.push(d);
    // A 200 with an empty first packet still counts as streaming once the header is past
    if (wasHeader && !streaming && !failed && parser.ok) { streaming = true; h.onStreaming(); }
  };
  socket.onClose = reason => { if (!failed) h.onError(reason); };
  return gga => socket.send(`${gga}\r\n`);
}

// ---------------------------------------------------------------- presets

export interface CasterPreset { id: string; label: string; host: string; port: number; tls: boolean; version: 1 | 2; note: string }

export const CASTER_PRESETS: CasterPreset[] = [
  {
    id: 'auscors', label: 'AUSCORS (Geoscience Australia)', host: 'ntrip.data.gnss.ga.gov.au', port: 2101, tls: false, version: 2,
    note: 'Free with a Geoscience Australia account. Load mountpoints to pick the nearest CORS. Port 443 also works on their caster.',
  },
  { id: 'rtk2go', label: 'RTK2go (community)', host: 'rtk2go.com', port: 2101, tls: false, version: 1, note: 'Community bases. Username is your email, password "none".' },
  { id: 'custom', label: 'Custom caster', host: '', port: 2101, tls: false, version: 2, note: 'Your own base, a state network or a commercial service.' },
];
