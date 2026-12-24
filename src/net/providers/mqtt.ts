// MQTT 3.1.1 over WebSocket: just enough of it (QoS 0 publish/subscribe) to use
// the free public brokers, which need no account.
import { BaseBus, Socket } from '../bus';

const enc = new TextEncoder();
const dec = new TextDecoder();
const KEEPALIVE_S = 50;

const str = (s: string): number[] => {
  const b = enc.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
};

export function packet(head: number, ...body: Array<ArrayLike<number>>): Uint8Array<ArrayBuffer> {
  let n = body.reduce((sum, b) => sum + b.length, 0);
  const out = new Uint8Array(n + 5);
  let i = 0;
  out[i++] = head;
  do {
    const digit = n % 128;
    n = Math.floor(n / 128);
    out[i++] = digit | (n > 0 ? 128 : 0);
  } while (n > 0);
  for (const b of body) {
    out.set(b, i);
    i += b.length;
  }
  return out.slice(0, i);
}

/** Cuts a byte stream into packets: they need not line up with WebSocket frames. */
export class PacketReader {
  private buf = new Uint8Array(0);

  push(chunk: Uint8Array): Array<{ type: number; body: Uint8Array }> {
    const joined = new Uint8Array(this.buf.length + chunk.length);
    joined.set(this.buf);
    joined.set(chunk, this.buf.length);
    const out: Array<{ type: number; body: Uint8Array }> = [];
    let at = 0;
    for (;;) {
      let len = 0;
      let i = at + 1;
      let shift = 0;
      let complete = false;
      while (i < joined.length && shift < 28) {
        const b = joined[i++]!;
        len += (b & 127) * 2 ** shift;
        shift += 7;
        if (!(b & 128)) {
          complete = true;
          break;
        }
      }
      if (!complete || i + len > joined.length) break;
      out.push({ type: joined[at]!, body: joined.slice(i, i + len) });
      at = i + len;
    }
    this.buf = joined.slice(at);
    return out;
  }
}

export class MqttBus extends BaseBus {
  private socket: Socket;
  private reader = new PacketReader();
  private ping: ReturnType<typeof setInterval>;
  private packetId = 1;

  constructor(url: string) {
    super();
    const client = `cc${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
    this.socket = new Socket(
      url,
      {
        open: () => {
          this.reader = new PacketReader();
          this.socket.send(packet(0x10, str('MQTT'), [4, 2, 0, KEEPALIVE_S + 10], str(client)));
        },
        message: (data) => {
          if (typeof data === 'string') return;
          for (const p of this.reader.push(new Uint8Array(data))) this.onPacket(p.type, p.body);
        },
        down: () => this.setStatus('connecting'),
      },
      ['mqtt'],
    );
    this.ping = setInterval(() => this.socket.send(packet(0xc0)), KEEPALIVE_S * 1000);
  }

  private onPacket(type: number, body: Uint8Array): void {
    if (type >> 4 === 2 && body[1] === 0) {
      this.socket.healthy();
      for (const t of this.topics.keys()) this.sub(t);
      this.setStatus('open');
    } else if (type >> 4 === 3) {
      const n = (body[0]! << 8) | body[1]!;
      const payload = 2 + n + (type & 6 ? 2 : 0);
      this.deliver(dec.decode(body.subarray(2, 2 + n)), dec.decode(body.subarray(payload)));
    }
  }

  private id(): number[] {
    this.packetId = (this.packetId % 65_535) + 1;
    return [this.packetId >> 8, this.packetId & 255];
  }

  private sub(topic: string): void {
    this.socket.send(packet(0x82, this.id(), str(topic), [0]));
  }

  publish(topic: string, data: string): void {
    if (this.status === 'open') this.socket.send(packet(0x30, str(topic), enc.encode(data)));
  }

  protected join(topic: string): void {
    if (this.status === 'open') this.sub(topic);
  }

  protected part(topic: string): void {
    if (this.status === 'open') this.socket.send(packet(0xa2, this.id(), str(topic)));
  }

  close(): void {
    clearInterval(this.ping);
    this.socket.close();
    this.setStatus('closed');
  }
}
