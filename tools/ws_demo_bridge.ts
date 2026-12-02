// Stand-in for the EFRX GCS bridge, for testing the embedded build on a desktop:
// serves dist-embed/index.html at http://127.0.0.1:5761/ and bridges ws://127.0.0.1:5761/mavlink to the demo vehicle.
// Same protocol as the C++ bridge in gcs/custom/src/EfrxBridge.cc: plain RFC 6455, binary frames carry raw MAVLink bytes.
//   npm run build:embed && npx tsx tools/ws_demo_bridge.ts
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { DemoTransport } from '../src/link/demo';

const PORT = Number(process.env.PORT ?? 5761);
const html = readFileSync(process.argv[2] ?? 'dist-embed/index.html');

function frame(payload: Uint8Array, opcode = 2): Buffer {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : (() => {
    const b = Buffer.alloc(10); b[0] = 0x80 | opcode; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b;
  })();
  return Buffer.concat([head, Buffer.from(payload)]);
}

const server = createServer((req, res) => {
  if (req.url === '/' || req.url?.startsWith('/index.html')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(html);
  } else { res.writeHead(404); res.end(); }
});

server.on('upgrade', (req, socket: Socket) => {
  const key = req.headers['sec-websocket-key'];
  if (req.url !== '/mavlink' || typeof key !== 'string') { socket.destroy(); return; }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const fc = new DemoTransport();
  fc.onData = chunk => { if (!socket.destroyed) socket.write(frame(chunk)); };
  void fc.open();
  let buf = Buffer.alloc(0);
  socket.on('data', d => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 15;
      let len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const masked = (buf[1] & 128) !== 0;
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      const mask = masked ? buf.subarray(off, off + 4) : null;
      const data = Buffer.from(buf.subarray(need - len, need));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(need);
      if (op === 8) { socket.end(frame(new Uint8Array(0), 8)); void fc.close(); return; }
      if (op === 9) socket.write(frame(data, 10));
      else if (op === 2 || op === 0) void fc.write(data);
    }
  });
  socket.on('error', () => void fc.close());
  socket.on('close', () => void fc.close());
});

server.listen(PORT, '127.0.0.1', () => console.log(`EFRX GCS bridge stand-in on http://127.0.0.1:${PORT}/`));
