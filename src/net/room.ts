import { createBus, DIRECT, ICE_SERVERS } from './config'
import { Direct, type DirectSignal } from './direct'
import { createSeal, randomId, type Seal } from './seal'
import { LOADOUTS, type Loadout } from '../engine/weapons'
import { noInput, type Input, type SimEvent, type World } from '../engine/sim'
import { KILL_POINTS, type Live, type Session } from '../session'

type Message =
  | { kind: 'hello'; kit: string }
  | { kind: 'signal'; signal: DirectSignal }
  | { kind: 'full' | 'bye' }
  | { kind: 'input'; input: Input; ready: boolean; round: number }
  | { kind: 'state'; world: World; events: SimEvent[]; score: Session['score']; review: boolean; round: number }
type Packet = Message & { from: string; to: string; host: boolean; seq: number }

export class Room {
  private bus = createBus()
  private id = randomId()
  private peer = ''
  private seq = 0
  private last = 0
  private seen = performance.now()
  private direct?: Direct
  /** When something last arrived over the direct connection. */
  private directAt = -Infinity
  private signals = new Set<number>()
  private timer: number
  private closed = false
  private closing = false
  private round = 1
  private remoteReady = false
  private pending = noInput()
  private events: SimEvent[] = []
  private elapsed = 0
  private game?: Session
  ready = false

  constructor(readonly host: boolean, private seal: Seal, private kit: string,
    private start: (kit: Loadout) => Session, private leave: (reason: string) => void,
    status: (text: string) => void) {
    this.bus.subscribe(seal.topic, async data => {
      const raw = await seal.open(data)
      if (raw && !this.closing) this.receive(raw)
    })
    const heartbeat = () => {
      if (performance.now() - this.seen > (this.peer ? 12000 : host ? 600000 : 30000))
        return this.leave('Connection timed out. Check the code and try again.')
      if (!this.peer) status(this.bus.status !== 'open' ? 'Connecting to test servers…' : host ? 'Waiting for a challenger…' : 'Looking for host…')
      if (!host && !this.peer) this.send({ kind: 'hello', kit })
      if (host && this.peer && !this.last) this.send({ kind: 'hello', kit })
    }
    this.timer = window.setInterval(heartbeat, 900)
    heartbeat()
  }

  private send(message: Message, to = this.peer) {
    const raw = JSON.stringify({ ...message, from: this.id, to, host: this.host, seq: ++this.seq })
    // Until the direct connection has shown it carries anything, use the relay as well. Copies are ignored.
    if (message.kind !== 'signal' && message.kind !== 'bye' && to === this.peer && this.direct?.send(raw) && this.fast) return
    void this.seal.seal(raw).then(data => {
      if (!this.closed) this.bus.publish(this.seal.topic, data)
    })
  }

  private get fast() { return !!this.direct?.open && performance.now() - this.directAt < 1500 }
  /** How long ago the other player was last heard from, in ms. */
  get silence() { return this.peer ? performance.now() - this.seen : 0 }

  private receive(raw: string) {
    if (this.closing || raw.length > 60000) return
    let p: Packet
    try { p = JSON.parse(raw) } catch { return }
    if (!p || !Number.isSafeInteger(p.seq) || typeof p.from !== 'string' || p.host === this.host || (p.to && p.to !== this.id)) return
    if (p.kind === 'full' && !this.peer) return this.leave('Room is full.')
    if (p.kind === 'hello' && !this.peer) {
      const kit = LOADOUTS.find(k => k.id === p.kit)
      if (!kit) return
      this.peer = p.from
      this.game = this.start(kit)
      if (DIRECT && typeof RTCPeerConnection !== 'undefined') {
        this.direct = new Direct(this.host, ICE_SERVERS, signal => this.send({ kind: 'signal', signal }),
          data => { this.directAt = performance.now(); this.receive(data) }, () => {})
      }
    }
    if (!this.game || p.from !== this.peer) {
      if (this.host && p.kind === 'hello') this.send({ kind: 'full' }, p.from)
      return
    }
    const s = this.game
    this.seen = performance.now()
    if (p.kind === 'bye') return this.leave('Opponent left the room.')
    if (p.kind === 'hello' && this.host) this.send({ kind: 'hello', kit: this.kit })
    if (p.kind === 'signal' && !this.signals.has(p.seq)) {
      this.signals.add(p.seq)
      void this.direct?.onSignal(p.signal)
    }
    if (p.seq <= this.last) return
    if (p.kind === 'input' && this.host && p.round === this.round) {
      const i = p.input
      if (!i || ![i.forward, i.strafe, i.dyaw, i.dpitch].every(Number.isFinite) ||
          Math.abs(i.forward) > 1 || Math.abs(i.strafe) > 1 || !Array.isArray(i.presses) ||
          !i.presses.every(q => q && ['slash', 'stab', 'overhead', 'jab', 'kick', 'dodge', 'feint', 'special', 'throw', 'knife', 'swap'].includes(q.cmd)
            && (q.cmd !== 'swap' || [0, 1, 2].includes(q.slot!)))) return
      this.last = p.seq
      this.remoteReady = p.ready
      this.merge(p.input)
    }
    if (p.kind === 'state' && !this.host) {
      if (!Number.isSafeInteger(p.score?.you) || !Number.isSafeInteger(p.score?.them) ||
          !Array.isArray(p.world?.f) || p.world.f.length !== 2 || !Array.isArray(p.events) ||
          !Array.isArray(p.world.projectiles) || /[<>]/.test(raw)) return
      this.last = p.seq
      if (p.round !== this.round) {
        this.round = p.round
        this.ready = false
        this.pending = noInput()
        s.start(false)
      }
      // The renderer, HUD and tracker always treat fighter zero as local.
      p.world.f.reverse()
      for (const shot of p.world.projectiles) shot.owner = 1 - shot.owner
      for (const event of p.events) event.who = 1 - event.who
      s.world = p.world
      s.score = { you: p.score.them, them: p.score.you }
      s.points = s.score.you * KILL_POINTS
      s.state = p.review ? 'review' : 'fighting'
      s.passed = s.world.f[1].phase === 'down'
      s.rec.push(s.world, p.events)
      s.tracker.feed(p.events)
      this.events.push(...p.events)
    }
  }

  private merge(input: Input) {
    input.dyaw += this.pending.dyaw
    input.dpitch += this.pending.dpitch
    input.presses = this.pending.presses.concat(input.presses).slice(0, 8)
    this.pending = input
  }

  update(ms: number, live: Live) {
    const s = this.game!
    this.elapsed += ms
    const every = this.fast ? 1000 / 60 : 65
    const send = this.elapsed >= every
    if (send) this.elapsed %= every
    if (!this.host) {
      if (s.state === 'fighting') this.merge(s.playerInput(live, 1))
      if (send) {
        this.send({ kind: 'input', input: this.pending, ready: this.ready, round: this.round })
        this.pending = noInput()
      }
      return this.events.splice(0)
    }
    if (!this.last) return []
    if (this.ready && this.remoteReady && s.state === 'review') {
      this.round++
      this.ready = this.remoteReady = false
      this.pending = noInput()
      s.start(false)
    }
    // Nobody keeps walking or blocking on input that stopped arriving.
    if (this.silence > 1000) this.pending = noInput()
    s.remote = this.pending
    const events = s.update(ms, live)
    this.events.push(...events)
    if (send) this.send({ kind: 'state', world: s.world, events: this.events.splice(0),
      score: s.score, review: s.state === 'review', round: this.round })
    return events
  }

  close() {
    clearInterval(this.timer)
    this.closing = true
    if (this.peer) this.send({ kind: 'bye' })
    this.direct?.close()
    window.setTimeout(() => { this.closed = true; this.bus.close() }, 150)
    this.game = undefined
  }
}

export { createSeal }
