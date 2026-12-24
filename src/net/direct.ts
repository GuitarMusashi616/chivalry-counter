// A direct WebRTC connection between the two players, introduced over the room
// channel. Optional: when it cannot be made (strict firewalls) or breaks, the
// room keeps using the relay.
export type DirectSignal = { sdp: RTCSessionDescriptionInit } | { ice: RTCIceCandidateInit };

/** Larger messages (whole-match snapshots) go over the relay. */
const MAX_BYTES = 60_000;

export class Direct {
  private pc: RTCPeerConnection;
  private ch: RTCDataChannel | null = null;
  private early: RTCIceCandidateInit[] = [];

  constructor(offer: boolean, ice: RTCIceServer[], private signal: (s: DirectSignal) => void, private onData: (d: string) => void, private onChange: () => void) {
    this.pc = new RTCPeerConnection({ iceServers: ice });
    this.pc.onicecandidate = (e) => e.candidate && signal({ ice: e.candidate.toJSON() });
    this.pc.onconnectionstatechange = () => this.onChange();
    this.pc.ondatachannel = (e) => this.use(e.channel);
    if (offer) {
      this.use(this.pc.createDataChannel('room'));
      void this.describe();
    }
  }

  get open(): boolean {
    return this.ch?.readyState === 'open' && this.pc.connectionState === 'connected';
  }

  private use(ch: RTCDataChannel): void {
    this.ch = ch;
    ch.onopen = ch.onclose = () => this.onChange();
    ch.onmessage = (e) => typeof e.data === 'string' && this.onData(e.data);
  }

  private async describe(): Promise<void> {
    await this.pc.setLocalDescription();
    if (this.pc.localDescription) this.signal({ sdp: this.pc.localDescription.toJSON() as RTCSessionDescriptionInit });
  }

  async onSignal(s: DirectSignal): Promise<void> {
    try {
      if ('sdp' in s) {
        await this.pc.setRemoteDescription(s.sdp);
        for (const c of this.early.splice(0)) await this.pc.addIceCandidate(c);
        if (s.sdp.type === 'offer') await this.describe();
      } else if (this.pc.remoteDescription) await this.pc.addIceCandidate(s.ice);
      else this.early.push(s.ice);
    } catch (err) {
      console.warn('Direct connection failed, staying on the relay', err);
    }
  }

  /** False when it has to go over the relay instead. */
  send(data: string): boolean {
    if (!this.open || data.length > MAX_BYTES) return false;
    try {
      this.ch!.send(data);
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    this.onChange = () => {};
    this.pc.close();
  }
}
