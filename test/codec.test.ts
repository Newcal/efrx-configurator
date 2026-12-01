// Cross test of the TypeScript MAVLink codec against pymavlink.
// 1. Decode frames encoded by pymavlink and compare every field.
// 2. Encode the same messages in TypeScript and write them out for pymavlink to decode.
import { readFileSync, writeFileSync } from 'node:fs';
import { MavParser, encodeFrame } from '../src/mavlink/codec';
import { MESSAGES } from '../src/mavlink/defs';

const vectors = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const bytes = Uint8Array.from(Buffer.from(vectors.hex, 'hex'));

function norm(v: unknown): unknown {
  if (typeof v === 'bigint') return v.toString();
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object' && 'big' in (v as any)) return (v as any).big;
  return v;
}
function close(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isInteger(a) && Number.isInteger(b)) return a === b;
    return Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 1e-6);
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => close(x, b[i]));
  return String(a) === String(b);
}

// Feed in odd sized chunks to exercise frame reassembly
const parser = new MavParser();
const decoded = [];
for (let i = 0; i < bytes.length; i += 37) decoded.push(...parser.push(bytes.subarray(i, i + 37)));

let failures = 0;
if (decoded.length !== vectors.messages.length) {
  console.error(`decoded ${decoded.length} of ${vectors.messages.length} frames`, parser.stats);
  failures++;
}
vectors.messages.forEach((exp: any, k: number) => {
  const got = decoded[k];
  if (!got || got.msgid !== exp.id) { failures++; console.error('id mismatch at', k, exp.name); return; }
  for (const [f, v] of Object.entries(exp.fields)) {
    let want = norm(v);
    const def = MESSAGES[exp.id].fields.find(x => x[0] === f)!;
    // single char fields are numbers in TS when not an array
    if (def[1] === 'char' && typeof want === 'string' && def[2] === 0) want = want.charCodeAt(0) || 0;
    const have = norm(got.fields[f]);
    if (def[1] === 'char' && def[2] === 0 && typeof have === 'string') {
      if ((have.charCodeAt(0) || 0) !== want) { failures++; console.error(exp.name, f, have, want); }
      continue;
    }
    if (!close(have, want)) { failures++; if (failures < 20) console.error(exp.name, f, 'got', have, 'want', want); }
  }
});
console.log(`decode: ${decoded.length} frames, ${failures} failures, stats`, parser.stats);

// Encode with TS for pymavlink to check
const chunks: Uint8Array[] = [];
vectors.messages.forEach((exp: any, k: number) => {
  const fields: Record<string, any> = {};
  for (const [f, v] of Object.entries(exp.fields)) {
    const n = norm(v);
    const def = MESSAGES[exp.id].fields.find(x => x[0] === f)!;
    fields[f] = def[1] === 'u64' || def[1] === 'i64'
      ? (Array.isArray(n) ? n.map((x: any) => BigInt(x)) : BigInt(n as any))
      : n;
  }
  chunks.push(encodeFrame(exp.name, fields, { sysid: 255, compid: 190, seq: k & 0xff }));
});
writeFileSync(process.argv[3], Buffer.concat(chunks.map(c => Buffer.from(c))).toString('hex'));
process.exit(failures ? 1 : 0);
