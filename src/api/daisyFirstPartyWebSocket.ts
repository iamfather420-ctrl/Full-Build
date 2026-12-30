import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export type DaisySocket = {
  sendJson: (value: unknown) => void;
  close: (code?: number, reason?: string) => void;
  onMessage: (handler: (text: string) => void) => void;
  onClose: (handler: () => void) => void;
};

function acceptKey(key: string): string {
  return createHash("sha1").update(key + GUID).digest("base64");
}

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  let header: Buffer;
  if (length < 126) {
    header = Buffer.alloc(2);
    header[1] = length;
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  header[0] = 0x80 | opcode;
  return Buffer.concat([header, payload]);
}

export function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: application/json\r\n\r\n` +
    JSON.stringify({ success: false, status: "BLOCKED", code: message }),
  );
  socket.destroy();
}

export function acceptDaisyWebSocket(req: IncomingMessage, socket: Duplex): DaisySocket | null {
  const key = req.headers["sec-websocket-key"];
  if (typeof key !== "string" || !key.trim()) {
    rejectUpgrade(socket, 400, "WEBSOCKET_KEY_REQUIRED");
    return null;
  }
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${acceptKey(key.trim())}\r\n\r\n`,
  );

  let buffer = Buffer.alloc(0);
  let messageHandler: ((text: string) => void) | null = null;
  let closeHandler: (() => void) | null = null;
  let closed = false;

  const api: DaisySocket = {
    sendJson(value) {
      if (closed) return;
      socket.write(encodeFrame(0x1, Buffer.from(JSON.stringify(value), "utf8")));
    },
    close(code = 1000, reason = "") {
      if (closed) return;
      closed = true;
      const reasonBytes = Buffer.from(reason, "utf8");
      const payload = Buffer.alloc(2 + reasonBytes.length);
      payload.writeUInt16BE(code, 0);
      reasonBytes.copy(payload, 2);
      try {
        socket.write(encodeFrame(0x8, payload));
      } catch {
        // Socket may already be gone.
      }
      socket.end();
    },
    onMessage(handler) {
      messageHandler = handler;
    },
    onClose(handler) {
      closeHandler = handler;
    },
  };

  const fail = () => {
    if (closed) return;
    closed = true;
    closeHandler?.();
  };

  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
    while (buffer.length >= 2) {
      const opcode = buffer[0] & 0x0f;
      const masked = (buffer[1] & 0x80) !== 0;
      let length = buffer[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) return;
        const big = buffer.readBigUInt64BE(2);
        if (big > 1_000_000n) {
          api.close(1009, "frame too large");
          return;
        }
        length = Number(big);
        offset = 10;
      }
      const maskLength = masked ? 4 : 0;
      if (buffer.length < offset + maskLength + length) return;
      let payload = buffer.subarray(offset + maskLength, offset + maskLength + length);
      if (masked) {
        const mask = buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(length);
        for (let i = 0; i < length; i += 1) unmasked[i] = payload[i] ^ mask[i % 4];
        payload = unmasked;
      }
      buffer = buffer.subarray(offset + maskLength + length);
      if (opcode === 0x8) {
        api.close();
        fail();
        return;
      }
      if (opcode === 0x9) {
        socket.write(encodeFrame(0xa, payload));
        continue;
      }
      if (opcode === 0x1) messageHandler?.(payload.toString("utf8"));
    }
  });
  socket.on("close", fail);
  socket.on("error", fail);
  return api;
}

export function encodeClientTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const mask = Buffer.from([1, 2, 3, 4]);
  let header: Buffer;
  if (payload.length < 126) {
    header = Buffer.alloc(6);
    header[1] = 0x80 | payload.length;
    mask.copy(header, 2);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(8);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
    mask.copy(header, 4);
  } else {
    throw new Error("CLIENT_FRAME_TOO_LARGE");
  }
  header[0] = 0x81;
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i += 1) masked[i] = payload[i] ^ mask[i % 4];
  return Buffer.concat([header, masked]);
}
