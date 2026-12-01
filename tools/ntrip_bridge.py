#!/usr/bin/env python3
"""EFRX NTRIP bridge: lets the EFRX Configurator (a web app) reach an NTRIP caster.

Browsers cannot open raw TCP connections, so the configurator opens a WebSocket to this
bridge, which opens the TCP (optionally TLS) connection to the caster and passes bytes
both ways. The NTRIP protocol itself (request, login, GGA) runs in the configurator.

    python3 ntrip_bridge.py                 # listen on ws://localhost:2102
    python3 ntrip_bridge.py --port 2102 --allow-port 2101 --allow-port 443

Only Python 3.8+ standard library. Listens on localhost only unless --host is given.
The configurator asks for the target with ?host=...&port=...&tls=0|1.
"""

import argparse
import asyncio
import base64
import hashlib
import json
import logging
import ssl
import struct
import urllib.parse

GUID = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
log = logging.getLogger("ntrip_bridge")


class WsClosed(Exception):
    pass


async def ws_read_frame(reader):
    """Read one WebSocket frame from the browser. Returns (opcode, payload)."""
    head = await reader.readexactly(2)
    fin_op, mask_len = head
    opcode = fin_op & 0x0F
    length = mask_len & 0x7F
    if length == 126:
        length = struct.unpack(">H", await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack(">Q", await reader.readexactly(8))[0]
    if length > 1 << 20:
        raise WsClosed("frame too large")
    mask = await reader.readexactly(4) if mask_len & 0x80 else b"\0\0\0\0"
    data = bytearray(await reader.readexactly(length))
    for i in range(length):
        data[i] ^= mask[i & 3]
    return opcode, bytes(data)


def ws_frame(opcode, payload=b""):
    n = len(payload)
    if n < 126:
        head = struct.pack(">BB", 0x80 | opcode, n)
    elif n < 1 << 16:
        head = struct.pack(">BBH", 0x80 | opcode, 126, n)
    else:
        head = struct.pack(">BBQ", 0x80 | opcode, 127, n)
    return head + payload


async def ws_send_json(writer, obj):
    writer.write(ws_frame(0x1, json.dumps(obj).encode()))
    await writer.drain()


async def handshake(reader, writer):
    request = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 10)
    lines = request.decode("latin1").split("\r\n")
    method, target, _ = lines[0].split(" ", 2)
    headers = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    if method != "GET" or headers.get("upgrade", "").lower() != "websocket" or "sec-websocket-key" not in headers:
        writer.write(b"HTTP/1.1 426 Upgrade Required\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n"
                     b"EFRX NTRIP bridge is running. Connect from the EFRX Configurator RTK tab.\n")
        await writer.drain()
        return None
    accept = base64.b64encode(hashlib.sha1(headers["sec-websocket-key"].encode() + GUID).digest()).decode()
    writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                  f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode())
    await writer.drain()
    return urllib.parse.parse_qs(urllib.parse.urlparse(target).query)


async def pump_caster_to_ws(c_reader, writer):
    while True:
        data = await c_reader.read(4096)
        if not data:
            return "Caster closed the connection"
        writer.write(ws_frame(0x2, data))
        await writer.drain()


async def pump_ws_to_caster(reader, writer, c_writer):
    while True:
        opcode, payload = await ws_read_frame(reader)
        if opcode == 0x8:
            return "Browser closed the connection"
        if opcode == 0x9:
            writer.write(ws_frame(0xA, payload))
            await writer.drain()
        elif opcode in (0x1, 0x2, 0x0):
            c_writer.write(payload)
            await c_writer.drain()


async def handle(reader, writer, args):
    peer = writer.get_extra_info("peername")
    try:
        query = await handshake(reader, writer)
    except (asyncio.TimeoutError, asyncio.IncompleteReadError, ValueError, asyncio.LimitOverrunError):
        writer.close()
        return
    if query is None:
        writer.close()
        return

    host = (query.get("host") or [""])[0]
    try:
        port = int((query.get("port") or ["2101"])[0])
    except ValueError:
        port = 0
    tls = (query.get("tls") or ["0"])[0] == "1"

    if not host or not (0 < port < 65536):
        await ws_send_json(writer, {"event": "error", "message": "Bridge needs a caster host and port"})
        writer.close()
        return
    if args.allow_port and port not in args.allow_port:
        await ws_send_json(writer, {"event": "error", "message": f"Bridge does not allow port {port}"})
        writer.close()
        return

    log.info("%s -> %s:%d%s", peer, host, port, " (TLS)" if tls else "")
    try:
        ctx = ssl.create_default_context() if tls else None
        c_reader, c_writer = await asyncio.wait_for(asyncio.open_connection(host, port, ssl=ctx, server_hostname=host if tls else None), 15)
    except asyncio.TimeoutError:
        await ws_send_json(writer, {"event": "error", "message": f"Timed out connecting to {host}:{port}"})
        writer.close()
        return
    except (OSError, ssl.SSLError) as err:
        await ws_send_json(writer, {"event": "error", "message": f"Cannot connect to {host}:{port}: {err.strerror or err}"})
        writer.close()
        return

    await ws_send_json(writer, {"event": "open"})
    tasks = [asyncio.ensure_future(pump_caster_to_ws(c_reader, writer)), asyncio.ensure_future(pump_ws_to_caster(reader, writer, c_writer))]
    reason = "closed"
    try:
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in pending:
            t.cancel()
        for t in done:
            exc = t.exception()
            reason = str(exc) if exc else t.result()
    finally:
        try:
            if reason.startswith("Caster"):
                await ws_send_json(writer, {"event": "error", "message": reason})
            writer.write(ws_frame(0x8, struct.pack(">H", 1000)))
            await writer.drain()
        except (ConnectionError, RuntimeError):
            pass
        c_writer.close()
        writer.close()
        log.info("%s closed: %s", peer, reason)


async def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default="127.0.0.1", help="interface to listen on (default 127.0.0.1)")
    ap.add_argument("--port", type=int, default=2102, help="WebSocket port (default 2102)")
    ap.add_argument("--allow-port", type=int, action="append", help="only allow these caster ports (repeatable)")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO if args.verbose else logging.WARNING, format="%(asctime)s %(message)s")
    server = await asyncio.start_server(lambda r, w: handle(r, w, args), args.host, args.port)
    print(f"EFRX NTRIP bridge listening on ws://{'localhost' if args.host == '127.0.0.1' else args.host}:{args.port}  (Ctrl+C to stop)", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
