// Ranks what you could do right now by copying the fight and playing each
// option forward. It is not told the opponent's real plan: it tries the
// likely ones (commit, feint, block your reply) and averages them.
import {
  DT, attacking, canCancel, canFeint, canThrowKnife, cloneWorld, faceInput, hasInitiative, impactEta, isLive, noInput, step, weaponOf,
  type Input, type World,
} from './sim'
import { makeBrain, think, type Brain, type Intent } from './brain'
import { STRIKES, fastestStrike, isStrike, rangeOf, type Strike } from './weapons'
import { rules } from './rules'
import { dist } from './geometry'

export type Situation = 'incoming' | 'riposte' | 'initiative' | 'opening' | 'theyBlock' | 'neutral'
export type PlanId =
  | 'block' | `counter:${Strike}` | `attack:${Strike}` | 'jab' | 'kick'
  | 'dodgeBack' | 'dodgeSide' | 'stepBack' | 'continue' | 'cancel' | 'wait' | 'knife' | `feint:${Strike}`
export interface Plan {
  id: PlanId
  label: string
}
export interface PlanState {
  acted: boolean
  /** World time of the main action, for grading. */
  at: number
}
export interface Ranked {
  plan: Plan
  score: number
  why: string
}

export function situationOf(w: World, me = 0): Situation {
  const f = w.f[me], e = w.f[1 - me]
  if (canFeint(f) && e.blocking) return 'theyBlock'
  if (w.t <= f.riposteUntil && !attacking(f)) return 'riposte'
  if (isLive(e) || w.projectiles.some((p) => p.owner !== me)) return 'incoming'
  if (hasInitiative(w, me) && e.phase !== 'down') return 'initiative'
  if ((e.phase === 'recovery' || e.phase === 'blocked' || e.phase === 'stunned') && e.dur - e.t > 150) return 'opening'
  return 'neutral'
}

/**
 * A label for the choice you face right now, or null if there is none. It
 * changes whenever a new choice appears, which is what lets Decide mode stop at
 * every step of a string, including when an attack is feinted into another.
 */
export function decisionKey(w: World, allowNeutral = false): string | null {
  const [f, e] = w.f
  if (f.phase === 'stunned' || f.phase === 'dodge') return null
  const free = f.phase === 'idle' || (f.phase === 'blocked' && f.blocking) || (f.phase === 'recovery' && !!f.move)
  switch (situationOf(w)) {
    case 'theyBlock': return `block${f.move!.id}`
    case 'riposte': return free ? `riposte${f.riposteUntil}` : null
    case 'incoming': {
      const knife = w.projectiles.find((p) => p.owner === 1)
      if (knife) return free ? `in${knife.moveId}` : null
      const m = e.move!
      if (e.phase === 'holding' || (e.phase === 'windup' && e.t < e.dur * 0.3)) return null
      return free || (canFeint(f) && m.feinted) ? `in${m.id}` : null
    }
    case 'initiative': return free ? `init${f.initiativeUntil}` : null
    case 'opening': return free && (f.phase !== 'recovery' || (e.phase === 'stunned' && e.dur > 900)) ? `open${Math.round((w.t - e.t) / 10)}` : null
    default: return allowNeutral && free && f.phase === 'idle' && e.phase === 'idle' && w.t > 500 ? `n${w.nextId}` : null
  }
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

export function plansFor(s: Situation): Plan[] {
  const counters: Plan[] = STRIKES.map((x) => ({ id: `counter:${x}`, label: `Counter with ${x}` }))
  const attacks = (verb: string): Plan[] => STRIKES.map((x) => ({ id: `attack:${x}`, label: `${verb} ${x}` }))
  const dodge: Plan[] = [{ id: 'dodgeBack', label: 'Dodge back' }]
  const block: Plan = { id: 'block', label: 'Block' }
  const jab: Plan = { id: 'jab', label: 'Jab' }
  const kick: Plan = { id: 'kick', label: 'Kick' }
  switch (s) {
    case 'incoming': return [...counters, block, { id: 'stepBack', label: 'Step back' }, ...dodge, jab, kick]
    case 'riposte': return [...attacks('Riposte').map((p) => ({ ...p, label: p.label })), { ...block, label: 'Keep blocking' }, kick, jab]
    case 'theyBlock': return [{ id: 'kick', label: 'Feint into kick' }, { id: 'continue', label: 'Follow through' }, ...STRIKES.map((x): Plan => ({ id: `feint:${x}`, label: `Feint to ${x}` })), { id: 'cancel', label: 'Cancel' }]
    default: return [
      ...attacks(s === 'initiative' ? 'Follow up with' : '').map((p) => ({ ...p, label: cap(p.label.trim()) })), jab, kick,
      { id: 'wait', label: 'Wait for their attack' },
    ]
  }
}

/** Plays a plan one tick at a time. Used by the coach and by Decide mode. */
export function runPlan(w: World, id: PlanId, st: PlanState, me = 0, guardAfter = true): Input {
  const f = w.f[me], e = w.f[1 - me]
  const inp = noInput()
  inp.dyaw = faceInput(f, e)
  inp.dpitch = -f.pitch * 0.05
  const act = (cmd: Input['presses'][number]['cmd']) => {
    inp.presses.push({ cmd })
    st.acted = true
    st.at = w.t
  }
  if (id === 'wait') {
    st.acted = true
    return inp
  }
  const [verb, type] = id.split(':') as [string, Strike | undefined]
  const threat = isLive(e) || w.projectiles.some((p) => p.owner !== me)
  // Step into range for anything that has to connect.
  const reach = rangeOf(weaponOf(f), f.move?.type ?? (verb === 'jab' || verb === 'kick' ? verb : type ?? 'slash'))
  // Never walk into a swing you are only trying to stop: it might miss.
  const passive = verb === 'block' || verb === 'counter' || verb === 'stepBack'
  if (verb !== 'knife' && !verb.startsWith('dodge') && !(passive && isLive(e)) && (verb !== 'block' || attacking(f)) && dist(f, e) > reach - 10) inp.forward = 1
  if (st.acted) {
    // Afterwards, guard only when something is coming: a held block drains and invites kicks.
    // Never re-press block during a windup: that cancels it.
    inp.block = guardAfter && !attacking(f) && threat && e.move?.type !== 'kick'
    return inp
  }
  switch (verb) {
    case 'block':
      inp.block = threat
      break
    case 'counter':
      if (canFeint(f)) {
        act(type!) // already mid-counter: feint it to the new type
        break
      }
      inp.block = true
      // Late enough that the protection is still up on impact.
      if (f.blocking && (impactEta(e, f) <= rules.guardMs * 0.6 || w.projectiles.length)) act(type!)
      break
    case 'attack':
    case 'feint':
      act(type!)
      break
    case 'jab':
    case 'kick':
    case 'knife':
      act(verb)
      break
    case 'cancel':
      act('feint')
      break
    case 'stepBack':
      if (isLive(e)) inp.forward = -1
      else st.acted = true
      break
    case 'dodgeBack':
    case 'dodgeSide':
      if (impactEta(e, f) <= 330 || !isLive(e)) {
        if (verb === 'dodgeBack') inp.forward = -1
        else inp.strafe = 1
        act('dodge')
      }
      break
    case 'continue':
      st.acted = true
      st.at = w.t
  }
  return inp
}

interface Outcome { dealt: number; taken: number; stamina: number; tempo: number; notes: Set<string> }

function playOut(start: World, brain: Brain, id: PlanId): Outcome {
  const w = cloneWorld(start)
  const st: PlanState = { acted: false, at: 0 }
  let dealt = 0, taken = 0
  const stam = w.f[0].stamina - w.f[1].stamina
  const notes = new Set<string>()
  let riposted = false
  let punished = false
  let tempo = 0
  let refeintAt = -1
  let follow: Strike | null = null
  for (let t = 0; t < 1700; t += DT) {
    // If they feint, you follow once you have had time to see it.
    const type = w.f[1].move?.type
    if (refeintAt === t && id.startsWith('counter') && type && isStrike(type)) {
      if (st.acted) follow = canFeint(w.f[0]) ? type : null
      else id = `counter:${type}`
    }
    const inp = runPlan(w, id, st)
    // A kick stun is worth the free hit that follows it.
    if (notes.has('kickStun') && !punished && w.f[0].phase === 'recovery') {
      inp.presses.push({ cmd: fastestStrike(weaponOf(w.f[0])) })
      punished = true
    }
    if (follow) inp.presses.push({ cmd: follow })
    follow = null
    // Blocking is only half a move: assume you take the riposte it earns.
    if (id === 'block' && !riposted && w.f[0].riposteUntil >= w.t && !attacking(w.f[0]) && start.f[0].riposteUntil < start.t) {
      inp.presses.push({ cmd: fastestStrike(weaponOf(w.f[0])) })
      riposted = true
    }
    for (const e of step(w, [inp, think(w, brain)])) {
      if (e.k === 'feint' && e.who === 1) refeintAt = t + 250
      // Arriving sooner gives them less time to get a block up, whether or not
      // this particular hypothesis has them manage it.
      const arrived = e.who === 0 && (e.k === 'hit' || (e.k === 'blocked' && !start.f[1].blocking)) && isStrike(e.move.type)
      if (!tempo && arrived) tempo = 1 - t / 1700
      if (e.k === 'hit') {
        if (e.who === 0) dealt += e.damage
        else taken += e.damage
      }
      if (e.k === 'kill') e.who === 0 ? (dealt += 40) : (taken += 40)
      if (e.k === 'hit') notes.add(e.who === 0 ? 'landed' : 'gotHit')
      if (e.k === 'blocked') notes.add(e.who === 0 ? 'theyBlocked' : 'youBlocked')
      if (e.k === 'countered' && e.who === 1) notes.add('countered')
      if (e.k === 'stunned' && e.cause === 'kick') notes.add(e.who === 1 ? 'kickStun' : 'gotKicked')
      if (e.k === 'interrupted') notes.add(e.who === 1 ? 'jabbed' : 'youStopped')
    }
  }
  return {
    dealt, taken,
    stamina: w.f[0].stamina - w.f[1].stamina - stam, tempo, notes,
  }
}

function hypotheses(w: World, me: Brain): { brain: Brain; p: number }[] {
  const e = w.f[1]
  const base = (current: Intent | null, block: number): Brain => {
    const b = makeBrain([], { block, counter: 0, reaction: 200, guardFollow: block }, 7, me.gap)
    b.lastId = e.move?.id ?? -1
    b.current = current
    // Whatever it already decided about an attack in flight stands.
    if (e.blocking && w.f[0].move) b.plan = { id: w.f[0].move.id, act: 'block' }
    return b
  }
  const m = e.move
  const commit: Intent | null = m ? { type: m.type, alt: m.alt, heavy: m.heavy, delay: 0 } : null
  if (m && canFeint(e) && isStrike(m.type)) {
    const other = STRIKES[(STRIKES.indexOf(m.type) + 1) % 3]
    return [
      { brain: base(commit, 0), p: 0.5 },
      { brain: base(commit, 1), p: 0.38 },
      { brain: base({ ...commit!, feintTo: other }, 0), p: 0.12 },
    ]
  }
  if (situationOf(w) === 'neutral' && w.nextId > 1) {
    const swings = base(commit, 0)
    swings.intents = [{ type: 'slash', delay: 0 }]
    return [{ brain: base(commit, 0), p: 0.35 }, { brain: base(commit, 1), p: 0.35 }, { brain: swings, p: 0.3 }]
  }
  return [{ brain: base(commit, 0), p: 0.5 }, { brain: base(commit, 1), p: 0.5 }]
}

/** The options that make sense in this exact moment. */
export function optionsFor(w: World): Plan[] {
  const [f, e] = w.f
  let plans = plansFor(situationOf(w))
  const thrown = situationOf(w) === 'incoming' && (e.move?.type === 'throw' || w.projectiles.length > 0)
  if (situationOf(w) === 'incoming' && e.move && (e.move.type === 'kick' || e.move.type === 'jab') && !attacking(f)) {
    // Nothing to match here: a counter needs a weapon attack.
    const swing: Plan[] = STRIKES.map((x) => ({ id: `attack:${x}`, label: `Swing a${x === 'overhead' ? 'n' : ''} ${x}` }))
    const block: Plan = { id: 'block', label: 'Block' }
    return [...swing, block, { id: 'stepBack', label: 'Step back' }, { id: 'dodgeBack', label: 'Dodge back' }, { id: 'jab', label: 'Jab' }, { id: 'kick', label: 'Kick' }]
  }
  if (thrown) {
    plans = plans.filter((p) => p.id === 'block' || p.id === 'counter:slash')
      .map((p) => (p.id === 'block' ? p : { ...p, label: 'Counter with any attack' }))
    plans.push({ id: 'dodgeSide', label: 'Dodge sideways' })
  }
  const s = situationOf(w)
  if (canThrowKnife(f) && (s === 'opening' || s === 'initiative' || s === 'neutral')) plans.splice(-1, 0, { id: 'knife', label: 'Throw a knife' })
  // Cancelling is not possible out of a riposte or counter.
  return canCancel(f) ? plans : plans.filter((p) => p.id !== 'cancel')
}

export function rank(w: World, brain: Brain, plans = optionsFor(w)): Ranked[] {
  const hyps = hypotheses(w, brain)
  return plans
    .map((plan) => {
      let score = 0
      const notes = new Set<string>()
      hyps.forEach((h, n) => {
        const o = playOut(w, { ...h.brain, plan: { ...h.brain.plan } }, plan.id)
        score += h.p * (o.dealt - o.taken * 1.4 + o.stamina * 0.3 + o.tempo * 60 + (o.notes.has('kickStun') ? 15 : 0) - (o.notes.has('gotKicked') ? 45 : 0))
        if (n === 0 || o.notes.has('kickStun')) o.notes.forEach((x) => notes.add(x))
      })
      return { plan, score: Math.round(score), why: explain(w, plan, notes) }
    })
    .sort((a, b) => b.score - a.score)
}

function explain(w: World, plan: Plan, n: Set<string>): string {
  const e = w.f[1]
  const verb = plan.id.split(':')[0]
  if (plan.id === 'wait') return n.has('gotHit') ? 'You were standing still when it landed.' : hasInitiative(w, 0) ? 'Safe, but gives up the initiative you just won.' : 'Safe, and lets you answer what they do.'
  if (n.has('gotKicked')) return 'A kick goes straight through a held block and stuns you.'
  if (w.f[1].move?.type === 'kick' && isLive(w.f[1]) && n.has('landed')) return 'A kick cannot stop your swing, so you trade 5 damage for a real hit.'
  if (n.has('kickStun')) return 'They are holding block, so the kick stuns them and opens a free hit.'
  if (n.has('countered')) return 'Matches their attack type: the stamina comes straight back, with more when your swing connects.'
  if (verb === 'counter' && e.move?.type === plan.id.split(':')[1] && !n.has('gotHit')) return 'Protects you if it reaches, and your swing punishes it if it misses.'
  if (verb === 'counter' && e.move && isStrike(e.move.type)) return `They are throwing ${e.move.type}. A counter has to match the type.`
  if (verb === 'block' && n.has('youBlocked')) return 'Stops any type, then riposte. The safe answer when you cannot read it.'
  if (n.has('jabbed') && !n.has('gotHit')) return 'Lands before their swing comes out and stops it.'
  if (n.has('gotHit')) return 'Too slow: their attack lands first.'
  if (verb === 'stepBack') return 'The swing falls short, and you are free to punish it.'
  if (verb === 'dodgeSide') return 'Moves you off the line, but costs stamina.'
  if (verb.startsWith('dodge')) return 'Gets you out of reach, but costs stamina and gives up your turn.'
  if (n.has('landed') && hasInitiative(w, 0) && isStrike(plan.id.slice(7) as Strike)) return 'You have the initiative, so this lands before anything they start.'
  if (n.has('landed')) return 'Lands while they are still recovering.'
  if (n.has('theyBlocked')) return 'They have time to block this.'
  if (verb === 'kick') return dist(w.f[0], e) > rules.kickRange ? 'Out of kick range.' : 'They are not holding block, so it will not stun.'
  return 'Safe, but gains nothing.'
}
