// The opponent. It plays a queue of intents (the "string") as fast as the rules
// allow: chaining combos when unblocked, riposting when it blocks you, and
// starting fresh otherwise. State is plain data so it can be cloned and replayed.
import {
  DT, attacking, canFeint, canTackle, isRunning, faceInput, hasInitiative, impactEta, isLive, noInput, weaponOf,
  type Input, type World,
} from './sim'
import { dist } from './geometry'
import { rules } from './rules'
import { STRIKES, rangeOf, isStrike, type MoveType, type Strike } from './weapons'

export interface Intent {
  type: MoveType
  heavy?: boolean
  alt?: boolean
  /** Switch to this during the windup, or cancel outright. */
  feintTo?: Strike | 'kick' | 'jab' | 'cancel'
  /** Looks away (above 0) to land late, or into the swing (below 0) to land early. */
  drag?: number
  /** Pause before this attack. 0 chains as fast as the rules allow. */
  delay: number
}
export interface Defence {
  /** Chances, 0..1, rolled once per attack the opponent sees. */
  block: number
  counter: number
  reaction: number
  /**
   * Chance to counter a riposte or counter of yours, if higher than `counter`. Set, it also means the
   * opponent keeps an exchange going: it rarely leaves one of those undefended, and ripostes what it blocks.
   */
  rally?: number
  /** Chance to answer a block you have been sitting behind with a kick. */
  kickHeld?: number
  /** Chance to block the follow-up after you land a hit, if higher than `block`. */
  guardFollow?: number
  /** Chance to keep holding block into a kick. Unset: the calibrated chances. */
  holdKick?: number
  /** Chance that a feint catches it still countering the old attack. */
  fooled?: number
}
export interface Brain {
  rng: number
  intents: Intent[]
  next: number
  current: Intent | null
  pending: boolean
  lastId: number
  busyAt: number
  defence: Defence
  /** Preferred distance; null means just inside its own reach. */
  gap: number | null
  strafe: number
  plan: { id: number; act: 'block' | 'counter' | 'none'; type?: Strike }
  /** Block (by start time) it has already decided whether to kick. */
  judged: number
  /** What it does when you have the initiative, decided once per hit you land. */
  yielded: number
  reply: 'wait' | 'jab' | 'gamble'
  /** How long you have been crouched: it lowers its aim once it has noticed. */
  low: number
  /** Has it decided what to do with this run-up? */
  rushed: boolean
}

/** Share of your ripostes and counters that an opponent who keeps exchanges going defends, one way or another. */
const RALLY = 0.88

export function makeBrain(intents: Intent[], defence: Defence, seed: number, gap: number | null = null): Brain {
  return {
    rng: seed >>> 0, intents, next: 0, current: null, pending: false, lastId: -1, busyAt: 0,
    defence, gap, strafe: 0, plan: { id: -1, act: 'none' }, judged: -1, yielded: -1, reply: 'wait', low: 0, rushed: false,
  }
}
export const cloneBrain = (b: Brain): Brain => ({
  ...b, defence: { ...b.defence }, plan: { ...b.plan }, current: b.current && { ...b.current },
})

/** mulberry32 over state held by the caller. */
export function random(s: { rng: number }): number {
  s.rng = (s.rng + 0x6d2b79f5) >>> 0
  let t = s.rng
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
export const pick = <T>(s: { rng: number }, xs: readonly T[]): T => xs[Math.floor(random(s) * xs.length)]

export const finished = (w: World, b: Brain) =>
  b.next >= b.intents.length && !b.pending && !attacking(w.f[1]) && !w.projectiles.some((p) => p.owner === 1)

export function think(w: World, b: Brain, i = 1): Input {
  const me = w.f[i], them = w.f[1 - i]
  const inp = noInput()
  const press = (cmd: MoveType | 'feint', alt = false) => inp.presses.push({ cmd, alt })

  // Notice when a queued press turned into a real attack.
  if (me.move && me.move.id !== b.lastId) {
    b.lastId = me.move.id
    if (b.pending) {
      // It may have kicked instead of throwing what was planned.
      const planned = b.intents[b.next++]
      b.current = me.move.type === 'kick' && planned.type !== 'kick' ? null : planned
      b.pending = false
    } else if (!me.move.feinted) b.current = null
  }

  // Drags and accels start late in the windup, once the swing looks normal.
  const drag = attacking(me) && b.current?.drag && me.move!.type === b.current.type &&
    (me.phase === 'release' || (me.phase === 'windup' && me.t > me.dur * 0.4)) ? b.current.drag : 0
  const yawBias = me.move?.type === 'slash' ? -drag * 0.95 * (me.move.alt ? -1 : 1) : 0
  b.low = them.duck > 0.5 ? b.low + DT : 0
  const down = b.low > 300 ? -Math.atan2(42, Math.max(80, dist(me, them))) : 0
  const pitch = (me.move?.type === 'overhead' ? drag * 0.42 : 0) + down
  // Mid-swing it cannot follow a sidestep it has only just seen: that is what makes one worth doing.
  const lost = attacking(me) && them.phase === 'dodge'
  inp.dyaw = faceInput(me, them, yawBias, lost ? 40 : drag ? 340 : attacking(me) ? 200 : 420)
  inp.dpitch = (pitch - me.pitch) * (drag ? 0.12 : 0.05)
  footwork(w, b, inp, i)

  if (attacking(me)) {
    b.busyAt = w.t
    const c = b.current
    if (c) {
      inp.hold = !!c.heavy && me.move!.type === c.type
      if (c.feintTo && canFeint(me) && me.phase === 'windup' && me.t >= me.dur * 0.35) {
        press(c.feintTo === 'cancel' ? 'feint' : c.feintTo, c.alt)
      }
    }
    return inp
  }

  // Defend against what it has had time to see.
  if (isLive(them)) {
    const m = them.move!
    if (b.plan.id !== m.id) {
      const roll = random(b)
      const d = b.defence
      // Someone already behind a block tends to stay there when the attack changes,
      // and only sometimes recognises a kick in time to let go.
      if (m.type === 'kick') b.plan = { id: m.id, act: me.blocking && roll < (d.holdKick ?? holdChance(w, i)) ? 'block' : 'none' }
      else if (me.blocking && m.feinted) {
        const old = b.plan.type
        b.plan = b.plan.act === 'counter' && old && old !== m.type && roll < (d.fooled ?? 0.5) ? { id: m.id, act: 'counter', type: old } : { id: m.id, act: 'block' }
      } else {
        const answering = d.rally !== undefined && (m.origin === 'riposte' || m.origin === 'counter')
        const counter = answering ? Math.max(d.counter, d.rally!) : d.counter
        const guarded = answering ? RALLY : counter + Math.max(d.block, m.origin === 'combo' ? d.guardFollow ?? 0.8 : 0)
        b.plan = { id: m.id, type: isStrike(m.type) ? m.type : undefined, act: roll < counter && isStrike(m.type) ? 'counter' : roll < guarded ? 'block' : 'none' }
      }
    }
    // Letting go of a block takes as long to decide as raising one.
    const seen = w.t - m.startedAt >= b.defence.reaction
    if (me.blocking && !seen) {
      inp.block = true
      return inp
    }
    if (b.plan.act !== 'none' && (me.blocking || seen)) {
      inp.block = true
      if (b.plan.act === 'counter' && me.blocking && impactEta(them, me) <= 260) press(b.plan.type ?? m.type)
      return inp
    }
  }

  if (rush(w, b, inp, i)) return inp
  const want = b.intents[b.next]
  // A fresh opponent squares up before swinging.
  if (me.phase === 'down') b.busyAt = w.t + 500
  if (!want) {
    // The string is over, but a blocked hit still earns its riposte.
    if (b.defence.rally !== undefined && w.t <= me.riposteUntil && me.phase === 'idle' && weaponOf(me).slash && !me.buffer) press(pick(b, STRIKES))
    return inp
  }
  // Nobody answers a kick before they have had time to see it.
  if (isLive(them) && them.move!.type === 'kick' && w.t - them.move!.startedAt < b.defence.reaction) return inp
  const riposte = w.t <= me.riposteUntil
  if (!riposte && yields(w, b, inp, i)) return inp
  const free = me.phase === 'idle' || (me.phase === 'recovery' && !!me.move) || (me.phase === 'blocked' && me.blocking)
  const reach = weaponOf(me).slash ? rangeOf(weaponOf(me), want.type, want.alt) : 900
  const close = b.gap !== null || dist(me, them) <= reach + 8
  if (free && close && (riposte || w.t - b.busyAt >= want.delay)) {
    if (kickThrough(w, b, i)) press('kick')
    else press(want.type, want.alt)
    b.pending = true
  }
  return inp
}

/** How likely someone is to stay behind their block when they see a kick coming. */
export const holdChance = (w: World, i: number) =>
  (w.t - w.f[i].blockSince >= 600 ? rules.kickHoldLong : rules.kickHoldFresh) / 100

/** At a full run it sometimes opens with its class's running attack instead of a normal swing. */
function rush(w: World, b: Brain, inp: Input, i: number): boolean {
  const me = w.f[i], them = w.f[1 - i]
  if (!isRunning(me)) { b.rushed = false; return false }
  if (b.rushed || b.gap !== null || !b.intents[b.next] || !me.cls) return false
  const d = dist(me, them)
  if (d > (me.cls === 'vanguard' ? rules.leapDistance + 120 : 420)) return false
  b.rushed = true
  if (random(b) > 0.65) return false
  if (canTackle(me) && !them.blocking && (me.cls === 'knight' || random(b) < 0.5)) inp.presses.push({ cmd: 'kick' })
  else if (me.cls !== 'knight') inp.presses.push({ cmd: 'special' })
  else return false
  return true
}

/** You just hit it, so it is your turn: mostly it waits for your follow-up, sometimes it jabs or swings anyway. */
function yields(w: World, b: Brain, inp: Input, i: number): boolean {
  const me = w.f[i], them = w.f[1 - i]
  const coming = isLive(them) && them.move!.origin === 'combo'
  if (!hasInitiative(w, 1 - i) && !coming) return false
  if (!coming && b.yielded !== them.initiativeUntil) {
    b.yielded = them.initiativeUntil
    const roll = random(b)
    b.reply = roll < 0.2 ? 'gamble' : roll < 0.45 ? 'jab' : 'wait'
  }
  if (b.reply === 'gamble') return false
  if (b.reply === 'jab' && me.phase === 'idle' && w.t >= me.jabReady && weaponOf(me).slash && dist(me, them) < rules.jabRange) {
    inp.presses.push({ cmd: 'jab' })
    b.reply = 'wait'
  }
  return true
}

/** Nobody respects a block that has been up this long. */
const HELD_MS = 700
function kickThrough(w: World, b: Brain, i: number): boolean {
  const me = w.f[i], them = w.f[1 - i]
  if (!them.blocking || w.t - them.blockSince < HELD_MS || b.judged === them.blockSince) return false
  if (w.t < me.kickReady || dist(me, them) > rules.kickRange || !weaponOf(me).slash) return false
  b.judged = them.blockSince
  return random(b) < (b.defence.kickHeld ?? 0)
}

function footwork(w: World, b: Brain, inp: Input, i: number) {
  const me = w.f[i], them = w.f[1 - i]
  const d = dist(me, them)
  const wpn = weaponOf(me)
  // Close enough for the attack it means to throw: a stab may reach less far than a slash.
  const next = b.intents[b.next]
  const want = b.gap ?? (wpn.slash ? rangeOf(wpn, next?.type ?? 'slash', next?.alt) - 15 : 450)
  if (d > want + 12) inp.forward = 1
  else if (d < want - 35) inp.forward = -1
  if (w.t % 700 < DT) b.strafe = Math.round(random(b) * 2 - 1)
  inp.strafe = b.strafe * 0.2
}
