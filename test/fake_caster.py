"""Fake NTRIP caster for tests: v1 (ICY), v2 (HTTP chunked), auth, source table, optional TLS.

    python3 fake_caster.py <port> <frames.json> <gga.log> [tls_port cert key]
"""
import asyncio, base64, json, ssl, sys

def crc24q(data):
    crc = 0
    for b in data:
        crc ^= b << 16
        for _ in range(8):
            crc <<= 1
            if crc & 0x1000000:
                crc ^= 0x1864CFB
    return crc & 0xFFFFFF

def frame(payload):
    f = bytes([0xD3, (len(payload) >> 8) & 3, len(payload) & 0xFF]) + payload
    c = crc24q(f)
    return f + bytes([c >> 16, (c >> 8) & 0xFF, c & 0xFF])

def payload(n, msg_type, seed):
    p = bytearray((i * 31 + seed) & 0xFF for i in range(n))
    p[0] = msg_type >> 4
    p[1] = ((msg_type & 0xF) << 4) | (p[1] & 0x0F)
    return bytes(p)

FRAMES = [frame(payload(n, t, k)) for k, (n, t) in enumerate([(19, 1005), (50, 1074), (200, 1084), (400, 1127), (180 - 6, 1094), (720 - 6, 1097)])]
AUTH = 'Basic ' + base64.b64encode(b'efr:s3cret').decode()
TABLE = ('STR;MP1;Fremantle;RTCM 3.3;1005(10);2;GPS;TEST;AUS;-32.05;115.75;0;0;fake;none;B;N;9600;\r\n'
         'STR;VRS1;Network;RTCM 3.3;1005(10);2;GPS;TEST;AUS;-31.95;115.86;1;1;fake;none;B;N;9600;\r\nENDSOURCETABLE\r\n')

async def handle(reader, writer):
    try:
        head = await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), 10)
    except Exception:
        writer.close(); return
    text = head.decode('latin1')
    first = text.split('\r\n')[0]
    path = first.split(' ')[1]
    v2 = 'Ntrip-Version: Ntrip/2.0' in text
    auth_ok = f'Authorization: {AUTH}' in text
    if 'Ntrip-GGA: $GPGGA' in text:
        open(sys.argv[3], 'a').write('header ' + text.split('Ntrip-GGA: ')[1].split('\r\n')[0] + '\n')
    if path == '/':
        if v2:
            body = TABLE.encode()
            writer.write(b'HTTP/1.1 200 OK\r\nNtrip-Version: Ntrip/2.0\r\nContent-Type: gnss/sourcetable\r\nContent-Length: %d\r\n\r\n' % len(body) + body)
        else:
            writer.write(b'SOURCETABLE 200 OK\r\nContent-Type: text/plain\r\n\r\n' + TABLE.encode())
        await writer.drain(); writer.close(); return
    if path not in ('/MP1', '/VRS1'):
        writer.write(b'SOURCETABLE 200 OK\r\n\r\n' + TABLE.encode()); await writer.drain(); writer.close(); return
    if not auth_ok:
        writer.write(b'HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm="/MP1"\r\n\r\n' if v2 else b'ICY 401 Unauthorized\r\n\r\n')
        await writer.drain(); writer.close(); return

    async def read_gga():
        buf = b''
        while True:
            d = await reader.read(1024)
            if not d: return
            buf += d
            while b'\r\n' in buf:
                line, buf = buf.split(b'\r\n', 1)
                if line.startswith(b'$GPGGA'):
                    open(sys.argv[3], 'a').write('line ' + line.decode() + '\n')
    gga_task = asyncio.ensure_future(read_gga())
    if v2:
        writer.write(b'HTTP/1.1 200 OK\r\nNtrip-Version: Ntrip/2.0\r\nTransfer-Encoding: chunked\r\nContent-Type: gnss/data\r\n\r\n')
    else:
        writer.write(b'ICY 200 OK\r\n')
    try:
        for rnd in range(3):
            blob = b''.join(FRAMES)
            if v2:
                # chunk boundaries deliberately cut through frames
                for i in range(0, len(blob), 333):
                    part = blob[i:i + 333]
                    writer.write(b'%x\r\n' % len(part) + part + b'\r\n')
            else:
                writer.write(blob)
            await writer.drain()
            await asyncio.sleep(0.4)
        await asyncio.sleep(1.5)
    finally:
        gga_task.cancel()
        writer.close()

async def main():
    port = int(sys.argv[1])
    json.dump([f.hex() for f in FRAMES], open(sys.argv[2], 'w'))
    servers = [await asyncio.start_server(handle, '127.0.0.1', port)]
    if len(sys.argv) > 6:
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.load_cert_chain(sys.argv[5], sys.argv[6])
        servers.append(await asyncio.start_server(handle, '127.0.0.1', int(sys.argv[4]), ssl=ctx))
    print('caster ready', flush=True)
    await asyncio.gather(*(s.serve_forever() for s in servers))

asyncio.run(main())
