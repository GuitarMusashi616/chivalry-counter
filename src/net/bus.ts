// Shared publish/subscribe transport adapted from Silo Rush. Messages may arrive more than once or out of order.
export type BusStatus = 'connecting' | 'open' | 'closed';

export interface Bus {
  readonly status: BusStatus;
  /** Send to every other subscriber of the topic. Dropped while not connected. */
  publish(topic: string, data: string): void;
  /** Returns the unsubscribe function. Subscriptions survive reconnects. */
  subscribe(topic: string, fn: (data: string) => void): () => void;
  onStatus(fn: () => void): () => void;
  close(): void;
}

/** Bookkeeping shared by every provider. */
export abstract class BaseBus implements Bus {
  status: BusStatus = 'connecting';
  protected topics = new Map<string, Set<(data: string) => void>>();
  private watchers = new Set<() => void>();

  abstract publish(topic: string, data: string): void;
  abstract close(): void;
  /** Called for the first subscriber of a topic, and after the last one left. */
  protected abstract join(topic: string): void;
  protected abstract part(topic: string): void;

  subscribe(topic: string, fn: (data: string) => void): () => void {
    let set = this.topics.get(topic);
    if (!set) {
      this.topics.set(topic, (set = new Set()));
      this.join(topic);
    }
    set.add(fn);
    return () => {
      const s = this.topics.get(topic);
      if (!s?.delete(fn) || s.size > 0) return;
      this.topics.delete(topic);
      this.part(topic);
    };
  }

  onStatus(fn: () => void): () => void {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  }

  protected setStatus(s: BusStatus): void {
    if (s === this.status) return;
    this.status = s;
    for (const w of [...this.watchers]) w();
  }

  protected deliver(topic: string, data: string): void {
    for (const fn of [...(this.topics.get(topic) ?? [])]) fn(data);
  }
}

/**
 * Several buses used as one: everything goes out on all of them, so two players
 * meet as long as one service works for both. Receivers ignore the duplicates.
 */
export class MultiBus extends BaseBus {
  private offs: Array<() => void> = [];
  private parts = new Map<string, Array<() => void>>();

  constructor(private buses: Bus[]) {
    super();
    const update = () =>
      this.setStatus(buses.some((b) => b.status === 'open') ? 'open' : buses.every((b) => b.status === 'closed') ? 'closed' : 'connecting');
    for (const b of buses) this.offs.push(b.onStatus(update));
    update();
  }

  publish(topic: string, data: string): void {
    for (const b of this.buses) b.publish(topic, data);
  }

  protected join(topic: string): void {
    this.parts.set(topic, this.buses.map((b) => b.subscribe(topic, (d) => this.deliver(topic, d))));
  }

  protected part(topic: string): void {
    for (const off of this.parts.get(topic) ?? []) off();
    this.parts.delete(topic);
  }

  close(): void {
    for (const off of this.offs) off();
    for (const b of this.buses) b.close();
    this.setStatus('closed');
  }
}

/** A WebSocket that reconnects (1 s, 2 s, 4 s ... 15 s) until it is closed. */
export class Socket {
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private done = false;

  constructor(
    private url: string,
    private on: { open: () => void; message: (data: string | ArrayBuffer) => void; down: () => void },
    private protocols: string[] = [],
  ) {
    this.connect();
  }

  private connect(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url, this.protocols);
    } catch {
      return; // a malformed address never works: stay down
    }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => this.on.open();
    ws.onmessage = (e) => this.on.message(e.data as string | ArrayBuffer);
    ws.onclose = () => {
      if (this.done) return;
      this.on.down();
      this.timer = setTimeout(() => this.connect(), Math.min(15_000, 1000 * 2 ** this.tries++));
    };
  }

  /** Call once the service accepted us, so the next drop retries quickly again. */
  healthy(): void {
    this.tries = 0;
  }

  send(data: string | Uint8Array<ArrayBuffer>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(data);
  }

  close(): void {
    this.done = true;
    clearTimeout(this.timer);
    this.ws?.close();
  }
}
