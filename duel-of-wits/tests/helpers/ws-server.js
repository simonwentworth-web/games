'use strict';

// A tiny WebSocket server for tests: just enough of RFC 6455 (handshake, text frames, close) to
// stand in for OpenAI's Realtime API, so the real WebSocket client in Node is what gets tested.

const http = require('http');
const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(opcode, payload) {
  const body = Buffer.from(payload);
  let head;
  if (body.length < 126) head = Buffer.from([0x80 | opcode, body.length]);
  else if (body.length < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x80 | opcode;
    head[1] = 126;
    head.writeUInt16BE(body.length, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(body.length), 2);
  }
  return Buffer.concat([head, body]);
}

/** onConnection(conn, req): conn.send(obj), conn.close(), conn.onMessage = (obj) => {} */
function startWsServer(onConnection) {
  const server = http.createServer((req, res) => {
    res.writeHead(426);
    res.end();
  });
  server.on('upgrade', (req, socket) => {
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'));
    let buf = Buffer.alloc(0);
    const conn = {
      onMessage: () => {},
      send: (obj) => socket.writable && socket.write(frame(1, JSON.stringify(obj))),
      close: () => {
        if (socket.writable) socket.end(frame(8, Buffer.from([0x03, 0xe8])));
      },
      destroy: () => socket.destroy()
    };
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (buf.length < 2) return;
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const masked = buf[1] & 0x80;
        const maskAt = offset;
        if (masked) offset += 4;
        if (buf.length < offset + len) return;
        const payload = Buffer.from(buf.subarray(offset, offset + len));
        if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= buf[maskAt + (i % 4)];
        buf = buf.subarray(offset + len);
        if (opcode === 1) conn.onMessage(JSON.parse(payload.toString('utf8')));
        else if (opcode === 8) conn.close();
      }
    });
    socket.on('error', () => {});
    onConnection(conn, req);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)), server });
    })
  );
}

module.exports = { startWsServer };
