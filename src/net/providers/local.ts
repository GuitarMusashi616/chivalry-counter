// Two tabs of the same browser, no network at all: for trying things out.
import { BaseBus } from '../bus';

export class LocalBus extends BaseBus {
  private ch = new BroadcastChannel('chivalry-counter');

  constructor() {
    super();
    this.status = 'open';
    this.ch.onmessage = (e: MessageEvent<{ t: string; d: string }>) => this.deliver(e.data.t, e.data.d);
  }

  publish(topic: string, data: string): void {
    this.ch.postMessage({ t: topic, d: data });
  }

  protected join(): void {}
  protected part(): void {}

  close(): void {
    this.ch.close();
    this.setStatus('closed');
  }
}
