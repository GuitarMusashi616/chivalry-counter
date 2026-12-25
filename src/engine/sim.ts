// Deterministic combat simulation. No rendering, no clock, no randomness, so
// slow motion, replays, tests and the coach all run exactly these rules.
//
// Vocabulary: players use "parry" for several different things, so this code
// never does. A fighter is protected in exactly one of three ways:
//   blocking      - holding block. A kick stuns this, and only this.
//   riposte guard - brief protection after starting a riposte.
//   counter guard - brief protection after starting a counter. Until it has
//                   caught something, it only stops the attack type it matches.
import { rules } from './rules'
import { WEAPONS, isStrike, offhandTiming, rangeOf, shieldStats, timingOf, CONTACT, type MoveType, type ShieldId, type Strike, type Timing } from './weapons'
import { RUN_SPECIAL, damageTo, statsOf, traitsOf, type ClassId, type Subclass } from './classes'
import { PIVOT_Y, aimOff, dist, partHit, segmentHitsBody, swingSegment, wrap, yawTo, type Body, type V3 } from './geometry'

export const DT = 5
const RAD = Math.PI / 180

export type Phase = 'idle' | 'holding' | 'windup' | 'release' | 'recovery' | 'blocked' | 'stunned' | 'dodge' | 'down'
export type Origin = 'opener' | 'combo' | 'riposte' | 'counter'
export interface Move {
  id: number
  type: MoveType
  heavy: boolean
  alt: boolean
  origin: Origin
  feinted: boolean
  /** Thrown from the free hand, leaving the main weapon where it is. */
  offhand: boolean
  /** Has it touched, or been stopped? */
  resolved: boolean
  /** Did it do damage? */
  landed?: boolean
  startedAt: number
}
export interface Guard {
  kind: 'riposte' | 'counter'
  type: Strike
  until: number
  /** A counter guard is unproven until it catches the matching attack. */
  proven: boolean
}
export interface Press {
  cmd: MoveType | 'knife' | 'feint' | 'dodge' | 'jump' | 'swap'
  alt?: boolean
  slot?: number
}
export interface Input {
  forward: number
  strafe: number
  dyaw: number
  dpitch: number
  block: boolean
  crouch: boolean
  /** Attack button still held: turns a light into a heavy, any time before the release. */
  hold: boolean
  presses: Press[]
}
export const noInput = (): Input => ({
  forward: 0, strafe: 0, dyaw: 0, dpitch: 0, block: false, crouch: false, hold: false, presses: [],
})

/** What a fighter brings besides weapons. */
export interface Kit { cls?: ClassId; subclass?: Subclass; offhand?: { id: string; count: number }; shield?: ShieldId }
export interface Fighter extends Body {
  cls: ClassId | null
  sub: Subclass | null
  /** Carried whatever is in hand, but only used with a one-handed weapon. Gone once it breaks. */
  shield: { id: ShieldId; hp: number; max: number } | null
  /** How long they have been running forward, up to the full sprint time. */
  runFor: number
  /** Upward speed while in the air. */
  vy: number
  jumpReady: number
  /** On the ground after a tackle. */
  floored: boolean
  maxHp: number
  maxStamina: number
  hp: number
  stamina: number
  loadout: string[]
  slot: number
  offhand: string | null
  ammo: number
  phase: Phase
  t: number
  dur: number
  move: Move | null
  blocking: boolean
  /** When the current block went up. */
  blockSince: number
  /** Raw state of the block button, to detect a fresh press. */
  blockHeld: boolean
  guard: Guard | null
  riposteUntil: number
  /** You landed a hit: until then, your next swing is a fast follow-up. */
  initiativeUntil: number
  /** How long the attack button has been down during this move. */
  holdFor: number
  buffer: { press: Press; at: number } | null
  jabReady: number
  kickReady: number
  specialReady: number
  dodgeReady: number
  dodgeX: number
  dodgeZ: number
  spentAt: number
  speed: number
}
export interface Projectile {
  owner: number
  moveId: number
  pos: V3
  vel: V3
  damage: number
  damageType: string
  born: number
}
export interface World {
  t: number
  f: [Fighter, Fighter]
  projectiles: Projectile[]
  nextId: number
}

export type StunCause = 'kick' | 'jab' | 'hit' | 'exhausted' | 'tackle' | 'shield'
export type SimEvent =
  | { k: 'start' | 'feint' | 'whiff' | 'cancel' | 'windup'; who: number; t: number; move: Move }
  /**
   * `aimOff` is set when the victim was protected but looking this many degrees away,
   * `shrugged` when a jab failed to stop a heavy.
   */
  | { k: 'hit'; who: number; t: number; move: Move; damage: number; aimOff?: number; shrugged?: boolean }
  | { k: 'kill'; who: number; t: number; move: Move }
  | { k: 'blocked' | 'countered'; who: number; t: number; move: Move }
  | { k: 'guarded'; who: number; t: number; move: Move; guard: 'riposte' | 'counter' }
  | { k: 'interrupted'; who: number; t: number; move: Move }
  | { k: 'stunned'; who: number; t: number; cause: StunCause }
  | { k: 'blockUp' | 'blockDown' | 'dodge' | 'jump' | 'crouch' | 'shieldBreak'; who: number; t: number }
  /** A sudden change worth showing: a blocked hit, a counter, a landed swing. */
  | { k: 'stamina'; who: number; t: number; amount: number }
/** In every attack event, `who` is the attacker. In stunned/block/dodge/stamina it is the fighter it happens to. */

const DOWN_MS = 1700

export function makeFighter(loadout: string[], x: number, z: number, yaw: number, kit: Kit = {}): Fighter {
  const cls = kit.cls ?? null
  const { hp, stamina } = statsOf(cls)
  const max = kit.shield ? shieldStats(kit.shield).hp : 0
  return {
    x, z, yaw, pitch: 0, crouch: false, duck: 0, lean: 0, y: 0, vy: 0, jumpReady: 0, runFor: 0, floored: false,
    sub: kit.subclass ?? null, shield: kit.shield ? { id: kit.shield, hp: max, max } : null, cls, maxHp: hp, maxStamina: stamina, hp, stamina, loadout, slot: 0,
    offhand: kit.offhand?.id ?? null, ammo: kit.offhand?.count ?? 6,
    phase: 'idle', t: 0, dur: 0, move: null, blocking: false, blockSince: 0, blockHeld: false, guard: null, riposteUntil: -1, initiativeUntil: -1, holdFor: 0, buffer: null,
    jabReady: 0, kickReady: 0, specialReady: 0, dodgeReady: 0, dodgeX: 0, dodgeZ: 0, spentAt: -9999, speed: 0,
  }
}
export function makeWorld(a: string[], b: string[], gap = 230, kits: [Kit?, Kit?] = []): World {
  return { t: 0, f: [makeFighter(a, 0, gap / 2, 0, kits[0]), makeFighter(b, 0, -gap / 2, Math.PI, kits[1])], projectiles: [], nextId: 1 }
}
const cloneFighter = (f: Fighter): Fighter => ({
  ...f, move: f.move && { ...f.move }, guard: f.guard && { ...f.guard }, buffer: f.buffer && { ...f.buffer }, shield: f.shield && { ...f.shield },
})
export const cloneWorld = (w: World): World => ({
  t: w.t, nextId: w.nextId, f: [cloneFighter(w.f[0]), cloneFighter(w.f[1])],
  projectiles: w.projectiles.map((p) => ({ ...p, pos: [...p.pos] as V3 })),
})

export const weaponOf = (f: Fighter) => WEAPONS[f.loadout[f.slot]]
export const moveTiming = (f: Fighter, m: Move): Timing => (m.offhand ? offhandTiming(f.offhand!) : timingOf(weaponOf(f), m.type, m.heavy))
/** Knives come out by themselves with a one-handed weapon. */
export const canThrowKnife = (f: Fighter) => !!f.offhand && f.ammo > 0 && !weaponOf(f).twoHanded && !f.shield
/** The shield in hand, if there is one: a two-handed weapon leaves it on your back. */
export const shieldInHand = (f: Fighter) => (f.shield && !weaponOf(f).twoHanded ? f.shield : null)
/** Has been going forward long enough for the running attacks. */
export const isRunning = (f: Fighter) => f.runFor >= rules.sprintMs
export const canTackle = (f: Fighter) => f.cls === 'knight' || !!traitsOf(f.sub).tackle
/** What Q and F would do this instant. */
export const specialNow = (f: Fighter): MoveType => (isRunning(f) && f.cls && RUN_SPECIAL[f.cls]) || 'special'
export const kickNow = (f: Fighter): MoveType => (isRunning(f) && canTackle(f) ? 'tackle' : 'kick')
const RUNNING: MoveType[] = ['leap', 'charge', 'tackle']
export const isRunMove = (t: MoveType) => RUNNING.includes(t)
/** How fast a running attack carries you, in cm/s. */
function runMoveSpeed(f: Fighter, type: MoveType) {
  if (type === 'leap') { const t = timingOf(weaponOf(f), 'leap'); return (rules.leapDistance / (t.windup + t.release)) * 1000 }
  return paceOf(f) * (rules.sprintSpeed / 100) * (type === 'tackle' ? 1.35 : 1.15)
}
const paceOf = (f: Fighter) => rules.walkSpeed * statsOf(f.cls).speed * (weaponOf(f).twoHanded ? 1 : traitsOf(f.sub).oneHandSpeed ?? 1)
export const hasInitiative = (w: World, i: number) => w.t <= w.f[i].initiativeUntil
export const attacking = (f: Fighter) =>
  !!f.move && (f.phase === 'holding' || f.phase === 'windup' || f.phase === 'release')
/** An attack that can still land. */
export const isLive = (f: Fighter) => attacking(f) && !f.move!.resolved
/** A riposte or counter can be feinted into another attack, but not cancelled outright. */
export const canCancel = (f: Fighter) => canFeint(f) && f.move!.origin !== 'riposte' && f.move!.origin !== 'counter'
export const canFeint = (f: Fighter) =>
  !!f.move && (f.phase === 'holding' || f.phase === 'windup') && !f.move.feinted && isStrike(f.move.type) && !(f.move.heavy && !rules.heavyFeint)
/** Only ripostes get the faster windup. Footage shows counters at neutral speed. */
export const windupMs = (t: Timing, o: Origin) => (o === 'riposte' ? t.riposte : t.windup)

/** Fraction of the release at which this swing meets `target`, given where the attacker is looking. */
function contactAt(f: Fighter, m: Move, target?: Fighter): number {
  if (!target || (m.type !== 'slash' && m.type !== 'overhead')) return CONTACT[m.type]
  const d = Math.max(80, dist(f, target))
  let p: number
  if (m.type === 'slash') {
    const side = m.alt ? -1 : 1
    const rel = wrap(yawTo(f, target) - f.yaw) // positive: target is to the left
    p = (1 - (-rel * side + Math.atan(26 / d)) / (rules.slashArc * RAD)) / 2
  } else {
    const head = Math.atan2(185 - PIVOT_Y, d) / RAD
    p = (rules.overheadStart - head + f.pitch / RAD) / (rules.overheadStart - rules.overheadEnd)
  }
  return Math.max(0, Math.min(1, p))
}

/** Estimated ms until a live attack touches its target. */
export function impactEta(f: Fighter, target?: Fighter): number {
  if (!isLive(f)) return Infinity
  const m = f.move!
  const t = moveTiming(f, m)
  if (target && (m.type === 'charge' || m.type === 'tackle')) {
    const travel = ((dist(f, target) - rangeOf(weaponOf(f), m.type) - 15) / runMoveSpeed(f, m.type)) * 1000
    return Math.max(f.phase === 'windup' ? f.dur - f.t + 5 : 0, travel)
  }
  const contact = t.release * contactAt(f, m, target)
  if (f.phase === 'release') return Math.max(0, contact - f.t)
  if (f.phase === 'windup') return f.dur - f.t + contact
  return f.dur - f.t + windupMs(t, m.origin) + contact
}

/** What a strike pressed now would be, if it answers one of theirs. */
export function answerNow(w: World, i: number, block: boolean): 'riposte' | 'counter' | null {
  const f = w.f[i]
  if (f.phase !== 'idle' && !(f.phase === 'blocked' && canGuard(f))) return null
  const guarding = f.blocking || (block && canGuard(f) && f.stamina > 0)
  if (f.phase === 'blocked' && !guarding) return null
  if (w.t <= f.riposteUntil) return 'riposte'
  return guarding && (isLive(w.f[1 - i]) || w.projectiles.some((q) => q.owner !== i)) ? 'counter' : null
}

export function step(w: World, inputs: [Input, Input]): SimEvent[] {
  const ev: SimEvent[] = []
  w.t += DT
  for (const i of [0, 1]) advance(w, i, inputs[i], ev)
  separate(w)
  // Find all contacts before resolving any, so simultaneous hits trade.
  const contacts = [0, 1].filter((i) => touches(w, i))
  for (const i of contacts) resolveContact(w, i, contacts.length === 2, ev)
  stepProjectiles(w, ev)
  return ev
}

function setPhase(f: Fighter, phase: Phase, dur: number) {
  f.phase = phase
  f.t = 0
  f.dur = dur
}
function spend(w: World, f: Fighter, n: number) {
  if (n <= 0) return
  f.stamina = Math.max(0, f.stamina - n)
  f.spentAt = w.t
}

function gain(w: World, i: number, n: number, ev: SimEvent[]) {
  const f = w.f[i]
  f.stamina = Math.min(f.maxStamina, f.stamina + n)
  ev.push({ k: 'stamina', who: i, t: w.t, amount: n })
}
function pay(w: World, i: number, n: number, ev: SimEvent[]) {
  spend(w, w.f[i], n)
  ev.push({ k: 'stamina', who: i, t: w.t, amount: -n })
}

function advance(w: World, i: number, inp: Input, ev: SimEvent[]) {
  const f = w.f[i]
  posture(w, i, inp, ev)
  const cap = attacking(f) ? (rules.turnCap * RAD * DT) / 1000 : Infinity
  f.yaw = wrap(f.yaw + Math.max(-cap, Math.min(cap, inp.dyaw)))
  f.pitch = Math.max(-1.2, Math.min(1.2, f.pitch + Math.max(-cap, Math.min(cap, inp.dpitch))))

  // Phase clock
  f.holdFor = inp.hold ? f.holdFor + DT : 0
  f.t += DT
  if (f.t >= f.dur && f.phase !== 'idle') endPhase(w, i, inp, ev)

  // Raising block cancels an attack that has not been released yet.
  // Only a fresh press counts, so attacking with block still held is safe.
  // It comes before the presses, so an attack pressed along with block is a counter, not a cancel.
  if (inp.block && !f.blockHeld && canCancel(f)) cancelMove(w, i, ev)
  f.blockHeld = inp.block

  // Presses, newest wins, with a short buffer so slightly early inputs still register.
  for (const p of inp.presses) f.buffer = { press: p, at: w.t }
  if (f.buffer) {
    if (tryPress(w, i, f.buffer.press, inp, ev)) f.buffer = null
    else if (w.t - f.buffer.at > 400) f.buffer = null
  }

  // Keeping the button down makes it a heavy, even if you only pressed it once the swing had begun.
  // At the last moment of the windup, still being down is enough.
  const held = f.holdFor >= rules.heavyHoldMs || (inp.hold && f.dur - f.t <= DT)
  if (f.phase === 'windup' && f.move && !f.move.heavy && held && isStrike(f.move.type)) {
    f.move.heavy = true
    f.dur = windupMs(moveTiming(f, f.move), f.move.origin)
    ev.push({ k: 'windup', who: i, t: w.t, move: { ...f.move } })
  }

  const was = f.blocking
  f.blocking = inp.block && canGuard(f) && f.stamina > 0
  if (f.blocking && !was) {
    f.blockSince = w.t
    spend(w, f, rules.blockRaise)
  }
  if (f.blocking !== was) ev.push({ k: f.blocking ? 'blockUp' : 'blockDown', who: i, t: w.t })

  if (f.blocking) spend(w, f, (rules.blockDrain * blockShare(f) * DT) / 1000)
  else if (!f.crouch && w.t - f.spentAt > 800) f.stamina = Math.min(f.maxStamina, f.stamina + (rules.staminaRegen * DT) / 1000)
  if (f.guard && w.t > f.guard.until) f.guard = null

  walk(f, inp)
}
/** The share of a block's usual stamina cost this fighter pays. */
const blockShare = (f: Fighter) => { const s = shieldInHand(f); return s ? shieldStats(s.id).stamina : 1 }

/** Crouching, the backwards "matrix" lean, and jumping. */
function posture(w: World, i: number, inp: Input, ev: SimEvent[]) {
  const f = w.f[i]
  const upright = f.phase === 'down' || f.phase === 'stunned' || f.phase === 'dodge'
  const down = inp.crouch && !upright
  if (down && !f.crouch) {
    spend(w, f, rules.crouchCost)
    ev.push({ k: 'crouch', who: i, t: w.t })
  }
  f.crouch = down
  const back = down && inp.forward < 0
  const to = (x: number, on: boolean, ms: number) => Math.max(0, Math.min(1, x + (on ? 1 : -1) * (DT / ms)))
  f.duck = to(f.duck, down, back ? rules.matrixMs : rules.crouchMs)
  f.lean = to(f.lean, back, rules.matrixMs)
  if (f.move?.type === 'leap' && attacking(f)) {
    const t = moveTiming(f, f.move)
    f.y = 45 * Math.sin((Math.PI * Math.min(t.windup + t.release, f.t + (f.phase === 'release' ? t.windup : 0))) / (t.windup + t.release))
    f.vy = 0
  } else if (f.y > 0 || f.vy > 0) {
    f.vy -= ((8 * rules.jumpHeight) / rules.jumpMs ** 2) * DT
    f.y = Math.max(0, f.y + f.vy * DT)
    if (f.y === 0) f.vy = 0
  }
}

/** After being blocked you can raise your own block well before you can swing again. */
const canGuard = (f: Fighter) => f.phase === 'idle' || (f.phase === 'blocked' && f.t >= rules.blockedGuardMs)

function cancelMove(w: World, i: number, ev: SimEvent[]) {
  const f = w.f[i]
  ev.push({ k: 'cancel', who: i, t: w.t, move: { ...f.move! } })
  spend(w, f, rules.feintCost)
  f.move = null
  f.guard = null
  setPhase(f, 'idle', 0)
}

/** The lists: nobody leaves them. */
const ARENA = 1150
function walk(f: Fighter, inp: Input) {
  move(f, inp)
  const r = Math.hypot(f.x, f.z)
  if (r > ARENA) { f.x *= ARENA / r; f.z *= ARENA / r }
}
function move(f: Fighter, inp: Input) {
  const running = f.phase === 'idle' && inp.forward > 0 && !f.blocking && !f.crouch
  f.runFor = running ? Math.min(rules.sprintMs, f.runFor + DT) : 0
  if (f.phase === 'down' || f.floored) {
    f.speed = 0
    return
  }
  if (f.move && isRunMove(f.move.type) && attacking(f)) {
    // Carried forward by the attack itself, until it connects.
    f.speed = f.move.resolved ? 0 : runMoveSpeed(f, f.move.type)
    f.x -= (Math.sin(f.yaw) * f.speed * DT) / 1000
    f.z -= (Math.cos(f.yaw) * f.speed * DT) / 1000
    return
  }
  if (f.phase === 'dodge') {
    const v = rules.dodgeDistance / rules.dodgeMs
    f.x += f.dodgeX * v * DT
    f.z += f.dodgeZ * v * DT
    f.speed = v * 1000
    return
  }
  const mag = Math.hypot(inp.forward, inp.strafe)
  const slow = f.phase === 'stunned' ? 0.25 : f.blocking || f.crouch ? 0.6 : attacking(f) ? 0.8 : 1
  const sprint = 1 + ((rules.sprintSpeed / 100 - 1) * f.runFor) / rules.sprintMs
  f.speed = mag ? Math.min(1, mag) * paceOf(f) * sprint * slow * (inp.forward < 0 ? 0.75 : 1) : 0
  if (!mag) return
  const d = (f.speed * DT) / 1000
  const [dx, dz] = heading(f.yaw, inp.forward / mag, inp.strafe / mag)
  f.x += dx * d
  f.z += dz * d
}
const heading = (yaw: number, fwd: number, right: number): [number, number] => [
  -Math.sin(yaw) * fwd + Math.cos(yaw) * right,
  -Math.cos(yaw) * fwd - Math.sin(yaw) * right,
]

function separate(w: World) {
  const [a, b] = w.f
  const d = dist(a, b)
  if (d < 75 && d > 0.01) {
    const push = (75 - d) / 2
    const ux = (b.x - a.x) / d, uz = (b.z - a.z) / d
    a.x -= ux * push; a.z -= uz * push
    b.x += ux * push; b.z += uz * push
  }
}

function endPhase(w: World, i: number, inp: Input, ev: SimEvent[]) {
  const f = w.f[i]
  const m = f.move
  if (m && f.phase === 'holding') {
    if (f.holdFor >= rules.heavyHoldMs && isStrike(m.type)) m.heavy = true
    setPhase(f, 'windup', windupMs(moveTiming(f, m), m.origin))
    ev.push({ k: 'windup', who: i, t: w.t, move: { ...m } })
  } else if (m && f.phase === 'windup') {
    setPhase(f, 'release', moveTiming(f, m).release)
    if (m.type === 'throw') launch(w, i)
  } else if (m && f.phase === 'release') {
    if (!m.resolved && m.type !== 'throw') ev.push({ k: 'whiff', who: i, t: w.t, move: { ...m } })
    m.resolved = true
    setPhase(f, 'recovery', moveTiming(f, m).recovery)
    if (m.type === 'throw' && !m.offhand && weaponOf(f).slash) {
      // The weapon is gone: draw whatever is left.
      f.loadout = f.loadout.filter((_, n) => n !== f.slot)
      f.slot = 0
    }
  } else {
    // Knocked down: a fresh opponent takes their place.
    if (f.phase === 'down') {
      f.hp = f.maxHp
      f.stamina = f.maxStamina
      if (f.shield) f.shield.hp = f.shield.max
    }
    f.move = null
    f.floored = false
    setPhase(f, 'idle', 0)
  }
}

/** Returns true when the press was used (or can never be used). */
function tryPress(w: World, i: number, p: Press, inp: Input, ev: SimEvent[]): boolean {
  const f = w.f[i]
  if (p.cmd === 'swap') {
    if (f.phase !== 'idle') return false
    if (p.slot !== undefined && p.slot < f.loadout.length && p.slot !== f.slot) {
      f.slot = p.slot
      f.initiativeUntil = -1
      setPhase(f, 'recovery', 400)
    }
    return true
  }
  // One key, as in the game: with left, right or back it dodges, otherwise it jumps.
  if (p.cmd === 'jump' || (p.cmd === 'dodge' && !inp.strafe && inp.forward >= 0)) {
    if (f.phase !== 'idle' || f.y > 0 || w.t < f.jumpReady || f.stamina < rules.jumpCost) return false
    spend(w, f, rules.jumpCost)
    f.vy = (4 * rules.jumpHeight) / rules.jumpMs
    f.jumpReady = w.t + rules.jumpMs + 250
    ev.push({ k: 'jump', who: i, t: w.t })
    return true
  }
  if (p.cmd === 'dodge') {
    if (w.t < f.dodgeReady) return false
    if (f.phase !== 'idle' && !canFeint(f)) return false
    // There is no forward dodge.
    const fwd = Math.min(0, inp.forward)
    const mag = Math.hypot(fwd, inp.strafe)
    ;[f.dodgeX, f.dodgeZ] = heading(f.yaw, fwd / mag, inp.strafe / mag)
    if (f.move) ev.push({ k: 'cancel', who: i, t: w.t, move: f.move })
    f.move = null
    f.guard = null
    f.blocking = false
    f.initiativeUntil = -1
    f.dodgeReady = w.t + rules.dodgeCooldown * (traitsOf(f.sub).dodge ?? 1)
    spend(w, f, rules.dodgeCost)
    setPhase(f, 'dodge', rules.dodgeMs)
    ev.push({ k: 'dodge', who: i, t: w.t })
    return true
  }
  if (p.cmd === 'feint') {
    if (!canCancel(f)) return true
    cancelMove(w, i, ev)
    return true
  }

  const offhand = p.cmd === 'knife'
  if (offhand && !canThrowKnife(f)) return true
  let type: MoveType = p.cmd === 'knife' ? 'throw' : p.cmd
  const wpn = weaponOf(f)
  if (isStrike(type) && !wpn.slash) type = 'throw' // thrown weapons: attacking throws
  if (f.phase === 'idle') type = type === 'special' ? specialNow(f) : type === 'kick' ? kickNow(f) : type
  if (type === 'jab' && w.t < f.jabReady) return false
  if ((type === 'kick' || type === 'tackle') && w.t < f.kickReady) return false
  if ((type === 'special' || type === 'leap' || type === 'charge') && (w.t < f.specialReady || !wpn.special)) return false
  if (type === 'throw' && !offhand && (wpn.slash ? f.loadout.length < 2 : f.ammo <= 0)) return true
  const alt = !!p.alt
  const timing = offhand ? offhandTiming(f.offhand!) : timingOf(wpn, type)
  // Having just landed a hit, you skip the hold phase and wait only for the combo time.
  const followUp = isStrike(type) && hasInitiative(w, i)

  // The block goes up with the press, so block and attack together, or an attack buffered with block held, still counter.
  const guarding = f.blocking || (inp.block && canGuard(f) && f.stamina > 0)
  if (f.phase === 'idle' || (f.phase === 'blocked' && guarding)) {
    let origin: Origin = 'opener'
    if (isStrike(type)) origin = answerNow(w, i, inp.block) ?? 'opener'
    const quick = followUp && origin === 'opener'
    if (quick) spend(w, f, rules.comboCost)
    begin(w, i, type, alt, quick ? 'combo' : origin, false, quick ? timing.combo : timing.holding, ev, offhand)
    return true
  }
  if (canFeint(f)) {
    const m = f.move!
    if (m.type === type && m.alt === alt) return true
    // A feinted counter stays a counter and re-aims its guard at the new type.
    const origin = isStrike(type) ? m.origin : 'opener'
    spend(w, f, rules.feintCost)
    ev.push({ k: 'feint', who: i, t: w.t, move: { ...m } })
    begin(w, i, type, alt, origin, true, type === 'jab' || type === 'kick' ? 0 : rules.feintLead, ev, offhand)
    return true
  }
  if (f.move && f.phase === 'recovery') {
    // A tackle that catches nobody leaves you on your own for the full recovery.
    if (f.move.type === 'tackle' && !f.move.landed) return false
    // A finished swing flows into the next one: the combo time replaces the recovery.
    const prev = moveTiming(f, f.move)
    spend(w, f, rules.comboCost)
    begin(w, i, type, alt, 'combo', false, (followUp ? 0 : timing.holding) + prev.combo, ev, offhand)
    return true
  }
  return false
}

function begin(w: World, i: number, type: MoveType, alt: boolean, origin: Origin, feinted: boolean, lead: number, ev: SimEvent[], offhand = false) {
  const f = w.f[i]
  f.move = { id: w.nextId++, type, heavy: false, alt, origin, feinted, offhand, resolved: false, startedAt: w.t }
  const t = moveTiming(f, f.move)
  f.holdFor = 0
  f.initiativeUntil = -1
  f.blocking = false
  if (type === 'jab') f.jabReady = w.t + rules.jabCooldown
  if (type === 'kick') f.kickReady = w.t + rules.kickCooldown
  if (type === 'tackle') f.kickReady = w.t + 1000
  if (type === 'special') f.specialReady = w.t + 2750
  if (type === 'leap') f.specialReady = w.t + 2250
  spend(w, f, t.staminaCost)
  if (origin === 'riposte') {
    if (!feinted) f.guard = { kind: 'riposte', type: type as Strike, until: w.t + rules.guardMs, proven: true }
    f.riposteUntil = -1
  } else if (origin === 'counter') {
    const proven = !!f.guard?.proven
    if (!feinted) pay(w, i, rules.counterCost, ev)
    f.guard = { kind: 'counter', type: type as Strike, until: proven ? f.guard!.until : w.t + rules.guardMs, proven }
  } else f.guard = null
  setPhase(f, lead > 0 ? 'holding' : 'windup', lead > 0 ? lead : windupMs(t, origin))
  ev.push({ k: 'start', who: i, t: w.t, move: { ...f.move } })
  if (lead <= 0) ev.push({ k: 'windup', who: i, t: w.t, move: { ...f.move } })
}

function touches(w: World, i: number): boolean {
  const f = w.f[i]
  if (f.phase !== 'release' || !f.move || f.move.resolved || f.move.type === 'throw') return false
  if (w.f[1 - i].phase === 'down') return false
  const range = rangeOf(weaponOf(f), f.move.type, f.move.alt)
  if (dist(f, w.f[1 - i]) > range + 40) return false
  const [a, b] = swingSegment(f, f.move.type, f.move.alt, f.t / f.dur, range)
  return segmentHitsBody(a, b, w.f[1 - i])
}

interface Hit { who: number; t: number; move: Move; shrugged?: boolean }
function resolveContact(w: World, i: number, trade: boolean, ev: SimEvent[]) {
  const att = w.f[i], def = w.f[1 - i]
  const m = att.move
  if (!m || m.resolved) return // interrupted by the other side of a trade
  m.resolved = true
  const inHand = shieldInHand(att)
  const at: Hit = { who: i, t: w.t, move: { ...m } }
  const t = moveTiming(att, m)
  if (isStrike(m.type)) gain(w, i, rules.hitGain, ev)
  const stopped = () => {
    att.guard = null
    att.initiativeUntil = -1
    setPhase(att, 'blocked', rules.blockedMs)
  }

  // You protect what you look at: compare the view with the weapon as it comes in.
  const [grip, tip] = swingSegment(att, m.type, m.alt, att.t / att.dur, rangeOf(weaponOf(att), m.type, m.alt))
  const along = Math.min(1, (0.55 * dist(att, def)) / Math.max(1, Math.hypot(tip[0] - grip[0], tip[2] - grip[2])))
  const off = aimOff(def, [grip[0] + (tip[0] - grip[0]) * along, PIVOT_Y, grip[2] + (tip[2] - grip[2]) * along])
  const covered = off <= rules.guardAngle + (def.blocking && shieldInHand(def) ? rules.shieldAngle : 0)
  const missedCover = !covered && (def.blocking || guards(def, m.type)) ? Math.round(off) : undefined

  if (m.type === 'kick') {
    // Only a held block is stunned. Riposting, countering and attacking are not.
    const stun = def.blocking && covered
    m.landed = true
    if (hurt(w, 1 - i, t.damage, at, ev)) return
    def.runFor = 0
    if (stun) stagger(w, 1 - i, rules.kickStun, 'kick', ev)
    return
  }
  if (covered) {
    if (guards(def, m.type)) {
      catchWithGuard(w, 1 - i, at, ev)
      stopped()
      return
    }
    if (def.blocking) {
      pay(w, 1 - i, t.staminaDamage * blockShare(def), ev)
      ev.push({ k: 'blocked', ...at })
      stopped()
      if (wearShield(w, 1 - i, t.damage, ev)) return
      if (def.stamina <= 0) {
        def.stamina = 30
        def.initiativeUntil = -1
        stagger(w, 1 - i, 1000, 'exhausted', ev)
      } else if (m.type !== 'special' && !isRunMove(m.type)) def.riposteUntil = w.t + rules.riposteWindow
      return
    }
  }
  // A heavy can be jabbed until it releases. After that the jab hurts, but does not stop it.
  const shrugged = m.type === 'jab' && isLive(def) && def.move!.heavy && (def.phase === 'release' || !rules.jabStopsHeavy)
  if (shrugged) at.shrugged = true
  const traits = traitsOf(att.sub)
  const behind = Math.abs(wrap(yawTo(def, att) - def.yaw)) > 120 * RAD
  const bonus = (behind ? traits.behind ?? 1 : 1) * (m.type === 'leap' || m.type === 'charge' ? traits.sprintDamage ?? 1 : 1)
  // Fists, shields and shoulders ignore armour.
  const flat = m.type === 'jab' ? (inHand ? shieldStats(inHand.id).bash : t.damage) : m.type === 'tackle' ? t.damage : null
  m.landed = true
  const dead = hurt(w, 1 - i, flat ?? damageTo(def.cls, t.damage * bonus, weaponOf(att).damageType), at, ev, missedCover)
  if (isStrike(m.type)) att.initiativeUntil = trade ? -1 : w.t + rules.initiativeMs
  def.initiativeUntil = -1
  if (weaponOf(att).damageType === 'Blunt' && isStrike(m.type)) setPhase(att, 'recovery', t.thwack)
  // Two swings landing in the same instant trade. Otherwise the first to land stops the other.
  if (dead || shrugged) return
  if (m.type === 'tackle') return stagger(w, 1 - i, rules.tackleStun, 'tackle', ev)
  if (trade) return
  stagger(w, 1 - i, m.type === 'jab' && attacking(def) ? rules.jabStun : rules.hitStun, m.type === 'jab' ? 'jab' : 'hit', ev)
}

/** A shield takes the damage it stops. Returns true if that broke it. */
function wearShield(w: World, d: number, damage: number, ev: SimEvent[]): boolean {
  const def = w.f[d], s = shieldInHand(def)
  if (!s) return false
  s.hp -= damage
  if (s.hp > 0) return false
  def.shield = null
  ev.push({ k: 'shieldBreak', who: d, t: w.t })
  stagger(w, d, rules.shieldBreakStun, 'shield', ev)
  return true
}

/** Applies damage. Returns true if it killed. */
function hurt(w: World, d: number, damage: number, at: Hit, ev: SimEvent[], off?: number): boolean {
  const def = w.f[d]
  def.hp -= damage
  ev.push({ k: 'hit', ...at, damage, ...(off !== undefined && { aimOff: off }) })
  if (def.hp > 0) return false
  if (isLive(def)) ev.push({ k: 'interrupted', who: d, t: w.t, move: { ...def.move! } })
  def.move = null
  def.guard = null
  def.blocking = def.floored = false
  def.buffer = null
  def.riposteUntil = def.initiativeUntil = -1
  setPhase(def, 'down', DOWN_MS)
  ev.push({ k: 'kill', ...at })
  return true
}

function guards(def: Fighter, type: MoveType) {
  const g = def.guard
  return !!g && (g.proven || g.type === type || type === 'throw')
}
function catchWithGuard(w: World, d: number, at: { who: number; t: number; move: Move }, ev: SimEvent[]) {
  const def = w.f[d]
  const g = def.guard!
  if (g.kind === 'counter' && !g.proven) {
    g.proven = true
    gain(w, d, rules.counterRefund, ev)
    ev.push({ k: 'countered', ...at })
  } else ev.push({ k: 'guarded', ...at, guard: g.kind })
  g.until = w.t + rules.guardMs
}

function stagger(w: World, i: number, ms: number, cause: StunCause, ev: SimEvent[]) {
  const f = w.f[i]
  if (f.move && attacking(f) && !f.move.resolved) ev.push({ k: 'interrupted', who: i, t: w.t, move: { ...f.move } })
  const left = f.phase === 'stunned' ? f.dur - f.t : 0
  f.move = null
  f.guard = null
  f.blocking = false
  f.riposteUntil = f.initiativeUntil = -1
  f.runFor = 0
  f.floored = cause === 'tackle' || (f.floored && left > 0)
  setPhase(f, 'stunned', Math.max(ms, left))
  ev.push({ k: 'stunned', who: i, t: w.t, cause })
}

function launch(w: World, i: number) {
  const f = w.f[i]
  const speed = rules.throwSpeed
  const cp = Math.cos(f.pitch)
  // Aim converges on the crosshair, which sits at eye height.
  const dir: V3 = [-Math.sin(f.yaw) * cp, Math.sin(f.pitch), -Math.cos(f.yaw) * cp]
  w.projectiles.push({
    owner: i, moveId: f.move!.id, pos: [f.x + dir[0] * 30, 160, f.z + dir[2] * 30],
    vel: [dir[0] * speed, dir[1] * speed + 40, dir[2] * speed], damage: moveTiming(f, f.move!).damage,
    damageType: (f.move!.offhand ? WEAPONS[f.offhand!] : weaponOf(f)).damageType, born: w.t,
  })
  if (f.move!.offhand || !weaponOf(f).slash) f.ammo--
}

function stepProjectiles(w: World, ev: SimEvent[]) {
  const dt = DT / 1000
  w.projectiles = w.projectiles.filter((p) => {
    const from: V3 = [...p.pos]
    p.vel[1] -= 980 * dt * 0.6
    p.pos = [p.pos[0] + p.vel[0] * dt, p.pos[1] + p.vel[1] * dt, p.pos[2] + p.vel[2] * dt]
    const d = 1 - p.owner
    const def = w.f[d]
    const move: Move = { id: p.moveId, type: 'throw', heavy: false, alt: false, origin: 'opener', feinted: false, offhand: false, resolved: true, startedAt: p.born }
    const part = def.phase === 'down' ? -1 : partHit(from, p.pos, def)
    if (part >= 0) {
      const at = { who: p.owner, t: w.t, move }
      const thrower = w.f[p.owner]
      const off = aimOff(def, [thrower.x, PIVOT_Y, thrower.z])
      const s = shieldInHand(def)
      // A shield on your back stops what comes from behind.
      if (def.shield && !s && off > 120) { ev.push({ k: 'blocked', ...at }); return false }
      if (s && def.blocking && off <= rules.guardAngle + rules.shieldAngle) {
        ev.push({ k: 'blocked', ...at })
        wearShield(w, d, p.damage, ev)
        return false
      }
      if (off <= rules.guardAngle) {
        if (guards(def, 'throw')) { catchWithGuard(w, d, at, ev); return false }
        if (def.blocking) { pay(w, d, 8, ev); ev.push({ k: 'blocked', ...at }); return false }
      }
      const missed = off > rules.guardAngle && (def.blocking || guards(def, 'throw')) ? Math.round(off) : undefined
      if (hurt(w, d, damageTo(def.cls, p.damage * (part === 0 ? traitsOf(thrower.sub).headshot ?? 1 : 1), p.damageType), at, ev, missed)) return false
      if (def.phase !== 'release') stagger(w, d, rules.hitStun, 'hit', ev)
      return false
    }
    if (p.pos[1] < 0 || w.t - p.born > 2000) { ev.push({ k: 'whiff', who: p.owner, t: w.t, move }); return false }
    return true
  })
}

/** Turn input that faces the opponent, as the AI and auto-aim use it. */
export function faceInput(me: Fighter, them: Fighter, bias = 0, degPerSec = 420): number {
  const max = (degPerSec * RAD * DT) / 1000
  return Math.max(-max, Math.min(max, wrap(yawTo(me, them) + bias - me.yaw)))
}
