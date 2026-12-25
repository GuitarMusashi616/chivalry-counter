import { pick, random, type Defence, type Intent } from './brain'
import { STRIKES, isStrike, type Strike } from './weapons'
import type { Summary } from './tracker'

type Rng = { rng: number }
export interface Drill {
  id: string
  name: string
  blurb: string
  goal: string
  /** Builds a string of `n` enemy attacks. */
  build: (r: Rng, n: number) => Intent[]
  defence: Defence
  /** Distance the opponent keeps; null means just inside its reach. */
  gap?: number
  /** The opponent brings throwing knives instead of its weapon. */
  knives?: boolean
  passed: (s: Summary) => boolean
  /** Ends the round early once this is true. */
  done?: (s: Summary, n: number) => boolean
}

const other = (r: Rng, s: Strike) => pick(r, STRIKES.filter((x) => x !== s))
const chance = (r: Rng, p: number) => random(r) < p
const times = (n: number, f: (i: number) => Intent) => Array.from({ length: n }, (_, i) => f(i))
const strike = (r: Rng, delay: number, extra: Partial<Intent> = {}): Intent => ({
  type: pick(r, STRIKES), alt: chance(r, 0.35), delay, ...extra,
})
/** First attack waits so you can settle; the rest vary between chained and paused. */
const beat = (r: Rng, i: number) => (i === 0 ? 700 : pick(r, [0, 0, 150, 450]))
const passive: Defence = { block: 0, counter: 0, reaction: 250, kickHeld: 0.6 }

const unhurt = (s: Summary) => s.exchanges.length > 0 && s.exchanges.every((x) => x.result !== 'hit' && x.result !== 'kicked')
const count = (s: Summary, ...rs: string[]) => s.exchanges.filter((x) => x.result && rs.includes(x.result)).length

export const DRILLS: Drill[] = [
  {
    id: 'counter', name: 'Read and counter',
    blurb: 'Slashes, overheads and stabs in random order. Raise block as they swing, read the type, answer with the same one. They may counter your counter, so be ready to go again. Sit behind it and they will kick.',
    goal: 'Counter at least half the string and take no hits',
    build: (r, n) => times(n, (i) => strike(r, beat(r, i))),
    defence: { ...passive, rally: 0.45 },
    passed: (s) => unhurt(s) && count(s, 'countered') * 2 >= s.exchanges.length,
  },
  {
    id: 'riposte', name: 'Riposte war',
    blurb: 'They block or counter your riposte and come straight back. Keep trading until the string runs out.',
    goal: 'Riposte at least twice (once on short strings) and take no hits',
    build: (r, n) => times(n, (i) => strike(r, i === 0 ? 700 : 100)),
    defence: { block: 0.8, counter: 0.2, rally: 0.4, reaction: 200, kickHeld: 0.6 },
    passed: (s) => unhurt(s) && s.ripostes >= Math.min(2, s.exchanges.length),
  },
  {
    id: 'pressure', name: 'Survive the pressure',
    blurb: 'Fast chained attacks with heavies mixed in. A heavy lands later, so an early counter fails.',
    goal: 'Take no hits',
    build: (r, n) => times(n, (i) => strike(r, i === 0 ? 700 : 0, { heavy: chance(r, 0.35) })),
    defence: passive,
    passed: unhurt,
  },
  {
    id: 'feints', name: 'See through feints',
    blurb: 'Half the attacks change type mid-swing, and some turn into a kick to punish a held block.',
    goal: 'Take no hits and do not get kick-stunned',
    build: (r, n) => times(n, (i) => {
      const a = strike(r, beat(r, i))
      if (chance(r, 0.55)) a.feintTo = chance(r, 0.25) ? 'kick' : other(r, a.type as Strike)
      return a
    }),
    defence: passive,
    passed: unhurt,
  },
  {
    id: 'tempo', name: 'Accels and drags',
    blurb: 'They turn into a swing to land it early, or look away to land it late. Watch the weapon, not the rhythm.',
    goal: 'Counter at least a third of the string and take no hits',
    build: (r, n) => times(n, (i) => strike(r, beat(r, i), { type: pick(r, ['slash', 'slash', 'overhead'] as const), drag: pick(r, [-1, 0, 1, 1]), heavy: chance(r, 0.25) })),
    defence: passive,
    passed: (s) => unhurt(s) && count(s, 'countered') * 3 >= s.exchanges.length,
  },
  {
    id: 'whiff', name: 'Punish the miss',
    blurb: 'They swing from just out of reach. Sometimes they stop, sometimes they chain another.',
    goal: 'Hit them during a recovery and take no hits',
    build: (r, n) => times(n, (i) => strike(r, i === 0 ? 700 : pick(r, [0, 1300, 1300]))),
    defence: passive, gap: 265,
    passed: (s) => unhurt(s) && s.punishes + s.jabStops >= 1,
  },
  {
    id: 'feintkick', name: 'Slash, feint, kick',
    blurb: 'Start a slash. If they raise block, feint into a kick, then hit the stunned opponent. If not, follow through.',
    goal: 'Land a kick on a held block, then a hit',
    build: (r, n) => times(n, () => strike(r, 1600)),
    defence: { block: 0.75, counter: 0, reaction: 170, holdKick: 0.85 },
    passed: (s) => s.kickStuns >= 1 && s.dealt >= 20,
    done: (s, n) => s.kickStuns >= n && s.dealt >= n * 20,
  },
  {
    id: 'jab', name: 'Jab the combo',
    blurb: 'They chain attacks nonstop. Once you have avoided one, a jab beats the next windup. Heavies wind up for longer, but jab before they release.',
    goal: 'Stop at least one swing with a jab',
    build: (r, n) => times(n, (i) => strike(r, i === 0 ? 700 : 0, { heavy: chance(r, 0.2) })),
    defence: passive,
    passed: (s) => s.jabStops >= 1,
  },
  {
    id: 'knives', name: 'Knife duel',
    blurb: 'They throw from range while sidestepping. Block or counter the knives, and throw your own.',
    goal: 'Take no hits and land one',
    build: (r, n) => times(n, (i) => ({ type: 'throw', delay: i === 0 ? 700 : pick(r, [300, 600, 1000]) })),
    defence: passive, gap: 520, knives: true,
    passed: (s) => unhurt(s) && s.hits >= 1,
  },
  {
    id: 'mix', name: 'Everything at once',
    blurb: 'Feints, heavies, kicks, chained swings, blocks and counters. This is the real fight.',
    goal: 'Take no hits and land at least one',
    build: (r, n) => times(n, (i) => mixed(r, beat(r, i))),
    defence: { block: 0.4, counter: 0.3, rally: 0.55, reaction: 230, kickHeld: 0.7 },
    passed: (s) => unhurt(s) && s.hits >= 1,
  },
]

function mixed(r: Rng, delay: number, feint = 0.3, heavy = 0.25, kick = 0.1): Intent {
  if (chance(r, kick)) return { type: 'kick', delay }
  const a = strike(r, delay, { heavy: chance(r, heavy), drag: pick(r, [0, 0, 0, -1, 1]) })
  if (chance(r, feint)) {
    a.heavy = false
    a.feintTo = chance(r, 0.25) ? 'kick' : other(r, a.type as Strike)
  }
  return a
}

export const LEVELS = ['easy', 'normal', 'hard', 'brutal'] as const
export type Level = (typeof LEVELS)[number]
interface Tuning {
  /** Share of what an opponent leaves undefended that it now defends. Below 0 it leaves more. */
  tighter: number
  /** Share of its blocks that become counters. */
  bolder: number
  reaction: number
  /** Multiplies the pauses between its attacks. */
  pause: number
  /** Chance to turn a plain light into a feint. */
  feint: number
  /** Multiplies the chance that a kick or a feint catches it. */
  gullible: number
}
const TUNING: Record<Level, Tuning> = {
  easy: { tighter: -0.5, bolder: 0, reaction: 1.35, pause: 1.5, feint: 0, gullible: 1.2 },
  normal: { tighter: 0, bolder: 0, reaction: 1, pause: 1, feint: 0, gullible: 1 },
  hard: { tighter: 0.45, bolder: 0.2, reaction: 0.8, pause: 0.6, feint: 0.15, gullible: 0.65 },
  brutal: { tighter: 0.8, bolder: 0.4, reaction: 0.65, pause: 0.3, feint: 0.3, gullible: 0.35 },
}
/** The same habits, played better or worse. */
export function defenceAt(d: Defence, level: Level): Defence {
  if (level === 'normal') return d
  const k = TUNING[level]
  const tighten = (p: number) => (k.tighter < 0 ? p * (1 + k.tighter) : p + (1 - p) * k.tighter)
  const guarded = tighten(d.block + d.counter)
  const counter = d.counter * (guarded / (d.block + d.counter || 1)) + d.block * k.bolder
  return {
    ...d, counter, block: guarded - counter, reaction: Math.round(d.reaction * k.reaction),
    rally: tighten(d.rally ?? d.counter), guardFollow: tighten(d.guardFollow ?? 0.8), kickHeld: tighten(d.kickHeld ?? 0),
    holdKick: Math.min(1, (d.holdKick ?? 0.6) * k.gullible), fooled: Math.min(1, (d.fooled ?? 0.5) * k.gullible),
  }
}
export function attackAt(r: Rng, a: Intent, level: Level): Intent {
  if (level === 'normal') return a
  const k = TUNING[level]
  const out = { ...a, delay: Math.round(a.delay * k.pause) }
  if (!a.heavy && !a.feintTo && isStrike(a.type) && chance(r, k.feint)) out.feintTo = other(r, a.type)
  return out
}

export interface Style {
  id: string
  name: string
  blurb: string
  defence: Defence
  next: (r: Rng) => Intent
}
export const STYLES: Style[] = [
  { id: 'aggressive', name: 'Aggressor', blurb: 'Never stops swinging, and counters yours to keep going.', defence: { block: 0.2, counter: 0.25, rally: 0.5, reaction: 240, kickHeld: 0.5, guardFollow: 0.4 }, next: (r) => mixed(r, pick(r, [0, 0, 100]), 0.15, 0.35, 0.05) },
  { id: 'feinter', name: 'Trickster', blurb: 'Most attacks are not what they look like.', defence: { block: 0.35, counter: 0.3, rally: 0.55, reaction: 230, kickHeld: 0.7 }, next: (r) => mixed(r, pick(r, [0, 200, 500]), 0.65, 0.1, 0.1) },
  { id: 'turtle', name: 'Turtle', blurb: 'Blocks most things and ripostes, with the odd counter. Bring kicks.', defence: { block: 0.75, counter: 0.15, rally: 0.25, reaction: 180, kickHeld: 0.5, holdKick: 0.8 }, next: (r) => mixed(r, pick(r, [900, 1500]), 0.1, 0.2, 0.1) },
  { id: 'counter', name: 'Duellist', blurb: 'Counters your attacks, your ripostes and your counters. Feint to beat it.', defence: { block: 0.3, counter: 0.55, rally: 0.72, reaction: 210, kickHeld: 0.7 }, next: (r) => mixed(r, pick(r, [200, 500, 900]), 0.35, 0.2, 0.1) },
]
