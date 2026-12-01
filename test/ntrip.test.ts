// NTRIP client through the real bridge against a fake caster: v1, v2 chunked, TLS, auth failure, source table.
import { readFileSync } from 'node:fs';
import { BridgeSocket, fetchSourceTable, openStream } from '../src/gnss/ntrip';
import type { NtripConfig } from '../src/gnss/ntrip';
import { RtcmFramer } from '../src/gnss/rtcm';

const [bridge, casterPort, tlsPort, framesFile, ggaFile] = process.argv.slice(2);
const expected: string[] = JSON.parse(readFileSync(framesFile, 'utf8'));
let fails = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) fails++; };
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

function cfg(version: 1 | 2, mount: string, tls = false, pass = 's3cret'): NtripConfig {
  return { caster: { host: tls ? 'localhost' : '127.0.0.1', port: Number(tls ? tlsPort : casterPort), tls }, mountpoint: mount, username: 'efr', password: pass, version };
}

function stream(c: NtripConfig, gga?: string): Promise<{ frames: string[]; error: string; streaming: boolean }> {
  return new Promise(resolve => {
    const framer = new RtcmFramer();
    const frames: string[] = [];
    let streaming = false;
    const sock = new BridgeSocket(bridge, c.caster);
    const send = openStream(sock, c, {
      onStreaming: () => { streaming = true; send('$GPGGA,LATER*00'); },
      onData: d => framer.push(d).forEach(f => frames.push(hex(f.bytes))),
      onError: error => resolve({ frames, error, streaming }),
    }, gga);
  });
}

for (const [label, c] of [['v1 ICY', cfg(1, 'MP1')], ['v2 chunked', cfg(2, 'MP1')], ['v2 over TLS', cfg(2, 'MP1', true)]] as const) {
  const r = await stream(c, '$GPGGA,TEST*00');
  const want = [...expected, ...expected, ...expected];
  check(r.streaming && r.frames.length === want.length && r.frames.every((f, i) => f === want[i]), `${label}: ${r.frames.length}/${want.length} frames byte exact, ended with "${r.error}"`);
}

const denied = await stream(cfg(2, 'MP1', false, 'wrong'));
check(!denied.streaming && /401/.test(denied.error), `bad password reported: ${denied.error}`);
const deniedV1 = await stream(cfg(1, 'MP1', false, 'wrong'));
check(!deniedV1.streaming && /401/.test(deniedV1.error), `bad password v1 reported: ${deniedV1.error}`);
const missing = await stream(cfg(1, 'NOPE'));
check(!missing.streaming && /source table|not found/i.test(missing.error), `unknown mountpoint reported: ${missing.error}`);

for (const v of [1, 2] as const) {
  const list = await fetchSourceTable(new BridgeSocket(bridge, cfg(v, '').caster), cfg(v, ''));
  check(list.length === 2 && list[0].name === 'MP1' && list[1].nmea, `source table v${v}: ${list.map(m => m.name).join(', ')}`);
}

const noBridge = await new Promise<string>(resolve => {
  const s = new BridgeSocket('ws://127.0.0.1:2199/', cfg(1, 'MP1').caster);
  openStream(s, cfg(1, 'MP1'), { onStreaming: () => {}, onData: () => {}, onError: resolve });
});
check(/Cannot reach the NTRIP bridge/.test(noBridge), `bridge not running reported: ${noBridge}`);
const deadCaster = await new Promise<string>(resolve => {
  const s = new BridgeSocket(bridge, { host: '127.0.0.1', port: 1, tls: false });
  openStream(s, cfg(1, 'MP1'), { onStreaming: () => {}, onData: () => {}, onError: resolve });
});
check(/Cannot connect/.test(deadCaster), `unreachable caster reported: ${deadCaster}`);

const ggaLog = readFileSync(ggaFile, 'utf8');
check(/header \$GPGGA,TEST/.test(ggaLog) && /line \$GPGGA,TEST/.test(ggaLog) && /line \$GPGGA,LATER/.test(ggaLog), 'GGA reached the caster (v2 header and stream lines)');
process.exit(fails ? 1 : 0);
