// The recap after a fight: every decision you faced, what you did, what it led
// to, and how it ranked against the alternatives. A beat stores the world as it
// was, and every input is kept, so any beat can be replayed exactly.
import { DT, attacking, cloneWorld, step, weaponOf, type Input, type Move, type SimEvent, type World } from './sim'
import { cloneBrain, type Brain } from './brain'
import { gradeOf, rankWith, situationOf, type Grade, type PlanId, type Ranked, type Situation } from './coach'
import { isStrike, rangeOf, type MoveType } from './weapons'
import { dist } from './geometry'
import type { Exchange } from './tracker'

/** One attack of theirs, followed through its feints. */
interface FoeAttack { ids: number[]; types: MoveType[]; heavy: boolean; start: number; seen: World | null; claimed: boolean; done: boolean }
interface RawBeat {
  t: number
  situation: Situation
  world: World
  foe: FoeAttack | null
  /** How many times their attack had changed type when this beat began, plus one. */
  step: number
  /** Your first move since the beat began. */
  acted: boolean
  /** Your moves that belong to this beat: the first, then whatever it was feinted into. */
  mine: number[]
  /** You were not free to act when this attack came. */
  busy: boolean
  picked?: { id: PlanId | null; ranked: Ranked[]; ms: number }
}
export interface ReplayFrame { w: World; events: SimEvent[] }
interface Frame { inputs: [Input, Input]; yaw: number; pitch: number }

type MoveEvent = Extract<SimEvent, { move: Move }>
const RESOLVED = ['hit', 'blocked', 'countered', 'guarded', 'whiff', 'cancel', 'interrupted']
const isMove = (e: SimEvent): e is MoveEvent => 'move' in e

export class BoutLog {
  beats: RawBeat[] = []
  events: SimEvent[] = []
  frames: Frame[] = []
  brain: Brain
  start: World
  private foe: FoeAttack | null = null

  constructor(public last: World, brain: Brain) {
    this.start = cloneWorld(last)
    this.brain = cloneBrain({ ...brain, intents: [] })
  }
  /** Call before each step. Yaw is stored because Decide lets you look around while time is stopped. */
  input(w: World, inputs: [Input, Input]) {
    this.frames.push({ inputs, yaw: w.f[0].yaw, pitch: w.f[0].pitch })
  }
  /** Call after each step. `before` is the world as it was, when you were pressing something. */
  feed(w: World, before: World | null, events: SimEvent[]) {
    this.last = w
    this.events.push(...events)
    for (const e of events) {
      if (!isMove(e)) continue
      if (e.who === 0) {
        if (e.k !== 'start') continue
        const cur = this.beats.at(-1)
        // Pressing before the attack was even readable still counts as your answer to it.
        const answer = !!before && situationOf(before) === 'incoming' && !!this.foe && !this.foe.claimed
        if (cur && (e.move.feinted || (!answer && !cur.acted && !cur.foe?.done && e.t - cur.t < 1600))) cur.acted = true
        else if (before) this.add(before, situationOf(before), true)
        this.beats.at(-1)?.mine.push(e.move.id)
      } else if (e.k === 'start') {
        if (e.move.feinted && this.foe) {
          this.foe.ids.push(e.move.id)
          this.foe.types.push(e.move.type)
        } else this.foe = { ids: [e.move.id], types: [e.move.type], heavy: e.move.heavy, start: e.t, seen: null, claimed: false, done: false }
      } else if (this.foe?.ids.includes(e.move.id)) {
        this.foe.heavy = e.move.heavy
        if (e.k === 'windup') this.foe.seen ??= cloneWorld(w)
        // It arrived without you ever being free to answer it.
        if (RESOLVED.includes(e.k)) this.foe.done = true
        if (e.k === 'hit' && !this.foe.claimed && this.foe.seen) this.add(this.foe.seen, 'incoming', true, true)
      }
    }
  }
  /** A choice has just opened up. */
  open(w: World, situation: Situation, asked: boolean) {
    // Once you have answered an attack, only a feint makes it a new question.
    if (!asked && situation === 'incoming' && this.foe?.claimed && this.beats.findLast((b) => b.foe === this.foe)?.step === this.foe.types.length) return
    this.add(cloneWorld(w), situation)
  }
  choose(id: PlanId | null, ranked: Ranked[], ms: number) {
    const cur = this.beats.at(-1)
    if (cur) cur.picked = { id, ranked, ms }
  }
  private add(world: World, situation: Situation, acted = false, busy = false) {
    const foe = situation === 'incoming' ? this.foe : null
    if (foe) foe.claimed = true
    this.beats.push({ t: world.t, situation, world, foe, step: foe?.types.length ?? 0, acted, mine: [], busy })
  }

  /** The fight from one beat onward, one world per tick. */
  replay(from: number, to: number): ReplayFrame[] {
    const base = [...this.beats].sort((a, b) => a.t - b.t).findLast((b) => b.t <= from)?.world ?? this.start
    const w = cloneWorld(base), out: ReplayFrame[] = []
    if (w.t >= from) out.push({ w: cloneWorld(w), events: [] })
    for (let n = Math.round(w.t / DT); n < this.frames.length && w.t < to; n++) {
      const f = this.frames[n]
      w.f[0].yaw = f.yaw
      w.f[0].pitch = f.pitch
      const events = step(w, f.inputs)
      if (w.t >= from) out.push({ w: cloneWorld(w), events })
    }
    return out
  }
}

export interface Beat {
  n: number
  t: number
  end: number
  /** Whose move it was and which: "Their overhead", "Your slash". */
  title: string
  /** How it ended, in a word or two. */
  outcome: string
  tone: 'good' | 'bad' | 'plain'
  /** Null when you had no choice to make. */
  grade: Grade | null
  /** The stronger option, if yours was not the best. */
  better: string | null
  /** What you did and when, and why it was right or wrong. */
  timing: string
  verdict: string
  /** The trainer's explanation of a hit you took. */
  note: string
  dealt: number
  taken: number
  /** What kind of mistake it was, for the summary. */
  tag: Tag | null
}
type Tag =
  | 'wrongType' | 'feinted' | 'mistimed' | 'frozen' | 'gamble' | 'kicked' | 'caught' | 'tackled' | 'noRiposte' | 'noFollow' | 'missed' | 'blockedOff' | 'evadeFail'

const named = (type: string, heavy: boolean) => {
  const n: Record<string, string> = { leap: 'leaping strike', charge: 'sprint charge', throw: 'throw' }
  return (heavy ? 'heavy ' : '') + (n[type] ?? type)
}
/** How an attack ended, for the one who threw it. */
const MINE: Record<string, string> = { hit: 'Landed', blocked: 'They blocked', countered: 'They countered', guarded: 'They were protected', whiff: 'Missed', cancel: 'Cancelled', feint: 'Feinted', interrupted: 'They stopped it' }
/** And for the one it was aimed at. */
const THEIRS: Record<string, string> = { hit: 'Hit you', blocked: 'You blocked', countered: 'You countered', guarded: 'You were protected', whiff: 'Missed you', cancel: 'Only a bait', interrupted: 'You stopped it' }
/** Choices that are not an attack. */
const PASSIVE: Partial<Record<string, string>> = { wait: 'You waited', block: 'You kept blocking', cancel: 'You cancelled', special: 'Your special' }

export function rankBeat(log: BoutLog, raw: RawBeat, id: PlanId | null): Ranked[] {
  if (raw.busy) return []
  if (raw.picked) return raw.picked.ranked
  return rankWith(raw.world, { ...cloneBrain(log.brain), next: 0, current: null }, id)
}

/** What you did in answer to a beat, as one of the coach's plans. */
function actionIn(log: BoutLog, raw: RawBeat, until: number, resolvedAt: number): { id: PlanId | null; at: number; move: Move | null } {
  const mine = log.events.filter((e) => e.who === 0 && e.t > raw.t && e.t <= until)
  const start = log.events.find((e): e is MoveEvent => e.who === 0 && e.k === 'start' && e.move.id === raw.mine[0])
  const me = raw.world.f[0]
  if (raw.situation === 'theyBlock' && !start) {
    const cancel = mine.find((e) => e.k === 'cancel')
    return cancel ? { id: 'cancel', at: cancel.t, move: null } : { id: 'continue', at: raw.t, move: me.move }
  }
  if (start) {
    const m = start.move
    const heavy = log.events.some((e) => isMove(e) && e.move.id === m.id && e.move.heavy)
    const verb = m.origin === 'counter' ? 'counter' : raw.situation === 'theyBlock' ? 'feint' : 'attack'
    const id = isStrike(m.type) ? (`${verb}:${m.type}${heavy ? ':heavy' : ''}` as PlanId)
      : m.type === 'throw' ? 'knife' : m.type === 'jab' ? 'jab' : m.type === 'kick' || m.type === 'tackle' ? 'kick' : 'special'
    return { id, at: start.t, move: m }
  }
  const input = (t: number) => log.frames[Math.max(0, Math.round(t / DT) - 1)]?.inputs[0]
  const first = (k: SimEvent['k']) => mine.find((e) => e.k === k && e.t <= resolvedAt)
  const dodge = first('dodge')
  if (dodge) return { id: (input(dodge.t)?.strafe ?? 0) < 0 ? 'dodgeLeft' : input(dodge.t)?.strafe ? 'dodgeRight' : 'dodgeBack', at: dodge.t, move: null }
  const jump = first('jump')
  if (jump) return { id: 'jump', at: jump.t, move: null }
  if (raw.situation === 'incoming') {
    const block = first('blockUp')
    if (block || me.blocking) return { id: 'block', at: block?.t ?? raw.t, move: null }
    const crouch = first('crouch')
    if (crouch) return { id: (input(crouch.t)?.forward ?? 0) < 0 ? 'matrix' : 'duck', at: crouch.t, move: null }
    const steps = log.frames.slice(Math.round(raw.t / DT), Math.round(Math.min(until, resolvedAt) / DT))
    if (steps.filter((f) => f.inputs[0].forward < 0).length * DT > 120) return { id: 'stepBack', at: raw.t, move: null }
    return { id: null, at: raw.t, move: null }
  }
  if (raw.situation === 'riposte') return { id: me.blocking ? 'block' : null, at: raw.t, move: null }
  return { id: 'wait', at: raw.t, move: null }
}

/** Turns the log into readable beats. A generator, so the page can stay responsive while the coach works. */
export function* buildBeats(log: BoutLog, exchanges: Exchange[]): Generator<{ done: number; of: number }, Beat[]> {
  const raws = [...log.beats].sort((a, b) => a.t - b.t)
  const out: Beat[] = []
  for (const [i, raw] of raws.entries()) {
    yield { done: i, of: raws.length }
    const next = raws[i + 1]
    const free = raws.slice(i + 1).find((r) => !r.busy)
    // They feinted and you were asked again: how it ended belongs to that beat.
    const changed = !!raw.foe && raws.slice(i + 1).some((r) => r.foe === raw.foe)
    const end = next?.t ?? log.last.t
    const foe = raw.foe
    const ended = foe && !changed && log.events.find((e): e is MoveEvent => isMove(e) && e.who === 1 && foe.ids.includes(e.move.id) && RESOLVED.includes(e.k)) || undefined
    const resolvedAt = ended?.t ?? free?.t ?? log.last.t
    // The next beat can open before you answer this one, but never belongs to it.
    const act = raw.busy ? { id: null, at: raw.t, move: null } : actionIn(log, raw, Math.max(free?.t ?? log.last.t, raw.t + DT), resolvedAt)
    const chosen = raw.picked ? raw.picked.id : act.id
    // Standing around in neutral is not a decision worth reading about.
    if (raw.situation === 'neutral' && chosen === 'wait' && !raw.picked) continue
    const ranked = rankBeat(log, raw, chosen)
    const chain = raw.mine.length ? raw.mine : act.move ? [act.move.id] : []
    const ends = log.events.filter((e): e is MoveEvent => isMove(e) && e.who === 0 && chain.includes(e.move.id) && (RESOLVED.includes(e.k) || e.k === 'feint'))
    const myEnd = ends.at(-1)
    // Letting a swing carry on is a choice, but its damage belongs to the beat that started it.
    const landed = myEnd?.k === 'hit' ? myEnd.damage : 0
    const dealt = raw.mine.length ? landed : 0
    const taken = ended?.k === 'hit' ? ended.damage : 0
    const floored = log.events.find((e) => e.k === 'stunned' && e.who === 0 && ended && e.t === ended.t)
    const x = foe && exchanges.find((e) => e.start === foe.start)
    const types = foe ? (changed ? foe.types.slice(0, raw.step) : foe.types) : []
    const type = types.at(-1) ?? ''
    const from = types.at(-2) ?? null

    // --- Words ---
    const e = raw.world.f[1], me = raw.world.f[0]
    const since = foe ? act.at - foe.start : act.at - raw.t
    const acted = !!chosen && chosen !== 'wait' && chosen !== 'continue' && act.at > raw.t
    const timing = raw.picked ? `You took ${(raw.picked.ms / 1000).toFixed(1)} s to decide.`
      : raw.busy ? `You were ${doing(raw.world)}.`
        : foe && chosen === 'block' && !acted ? 'Your block was already up.'
          : !acted ? ''
            : foe ? `You answered ${since} ms in, ${Math.max(0, resolvedAt - act.at)} ms before it ended.`
              : `You went ${since} ms after the chance opened.`
    const stunned = log.events.some((v) => v.k === 'stunned' && v.who === 1 && v.cause === 'kick' && myEnd && v.t === myEnd.t)
    const [verb, kind] = (chosen ?? '').split(':')
    const evade = ['duck', 'matrix', 'jump', 'dodgeBack', 'dodgeLeft', 'dodgeRight', 'stepBack'].includes(verb)
    const own = myEnd?.move ?? act.move
    const title = foe ? `Their ${named(type, foe.heavy && !changed)}` : own ? `Your ${named(own.type, own.heavy)}` : !raw.picked && raw.situation === 'riposte' ? 'No riposte' : PASSIVE[verb] ?? 'No answer'
    const outcome = !foe ? (stunned ? 'Stunned them' : myEnd ? MINE[myEnd.k] : '')
      : changed ? `Feinted to ${named(foe.types[raw.step] ?? 'another attack', false)}`
        : dealt && ended?.k === 'hit' ? 'Traded hits'
          : `${!ended ? 'No contact' : floored && type === 'kick' ? 'Stunned you' : ended.k === 'whiff' && evade ? 'You dodged' : THEIRS[ended.k]}${dealt ? ' and hit back' : ''}`

    // --- Judgement ---
    const missedYou = ended && ended.k !== 'hit'
    // The coach assumes you walk into range first. If you did not, say so.
    const reach = act.move ? rangeOf(weaponOf(me), act.move.type, act.move.alt) : 0
    const gap = Math.round(dist(me, e))
    const short = myEnd?.k === 'whiff' && !foe && gap > reach + 45
    const grade = raw.busy ? null : short ? 'poor' : !chosen && missedYou && raw.situation === 'incoming' ? 'fine' : gradeOf(ranked, chosen)
    const top = ranked[0]
    // Holding still between attacks is only worth a line when it cost you something, or you chose it.
    if (!foe && !own && !raw.picked && grade !== 'poor') continue
    const choice = ranked.find((r) => r.plan.id === chosen)
    const hurt = taken > 0 && type !== 'kick' || !!floored
    const verdict = raw.busy ? 'There was nothing to choose here. It follows from the moment before.'
      : short ? `You were ${gap} cm away and your ${act.move!.type} reaches about ${reach}. Step in first.`
      : grade === 'best' ? (hurt ? 'Right idea, wrong timing.' : choice!.why)
        : top?.why ?? ''
    let tag: Tag | null = null
    if (raw.situation === 'incoming') {
      if (hurt) tag = raw.busy ? 'caught' : type === 'tackle' ? 'tackled' : type === 'kick' ? 'kicked' : verb === 'counter' ? (kind === type ? 'mistimed' : from ? 'feinted' : 'wrongType') : !chosen ? 'frozen' : evade ? 'evadeFail' : verb === 'block' ? 'mistimed' : 'gamble'
    } else if (raw.situation === 'riposte') tag = verb === 'attack' ? null : 'noRiposte'
    else if (chosen === 'wait' && raw.situation !== 'neutral') tag = 'noFollow'
    else if (myEnd?.k === 'whiff') tag = 'missed'
    else if (myEnd && ['blocked', 'countered'].includes(myEnd.k)) tag = 'blockedOff'

    out.push({
      n: out.length + 1, t: raw.t, end, title, outcome, tone: hurt ? 'bad' : dealt || (ended && missedYou) ? 'good' : 'plain',
      grade, better: grade && grade !== 'best' && !short && top && top !== choice ? top.plan.label : null, timing, verdict, note: hurt && x ? x.note : '', dealt, taken, tag,
    })
  }
  return out
}
function doing(w: World): string {
  const f = w.f[0]
  if (f.floored) return 'on the ground'
  if (f.phase === 'stunned') return 'stunned'
  if (f.phase === 'recovery') return `still recovering from your ${f.move?.type ?? 'swing'}`
  if (f.phase === 'blocked') return 'recovering from being blocked'
  if (f.phase === 'dodge') return 'mid-dodge'
  return attacking(f) ? `committed to your own ${f.move!.type}` : 'not in a position to act'
}

/** A mistake you made more than any other, and the drill for it. */
export interface Fix { title: string; drill: string; beats: number[]; damage: number }
export interface Summary { best: number; graded: number; fixes: Fix[] }
const FIXES: Record<Tag, [string, string]> = {
  wrongType: ['Reading the attack type', 'counter'],
  feinted: ['Falling for feints', 'feints'],
  mistimed: ['Timing your defence', 'tempo'],
  frozen: ['No answer to their attack', 'pressure'],
  gamble: ['Swinging into their attack', 'counter'],
  kicked: ['Sitting behind block', 'feints'],
  tackled: ['Getting tackled', 'pressure'],
  caught: ['Caught while recovering', 'pressure'],
  evadeFail: ['Dodging into trouble', 'whiff'],
  noRiposte: ['Missing the riposte', 'riposte'],
  noFollow: ['Waiting on your turn', 'whiff'],
  missed: ['Swinging out of reach', 'whiff'],
  blockedOff: ['Predictable attacks', 'feintkick'],
}

export function summarise(beats: Beat[]): Summary {
  const graded = beats.filter((b) => b.grade)
  const fixes = (Object.keys(FIXES) as Tag[]).map((tag): Fix => {
    const xs = beats.filter((b) => b.tag === tag), [title, drill] = FIXES[tag]
    return { title, drill, beats: xs.map((b) => b.n), damage: xs.reduce((s, b) => s + b.taken, 0) }
  }).filter((f) => f.beats.length).sort((a, b) => b.damage - a.damage || b.beats.length - a.beats.length).slice(0, 2)
  return { best: graded.filter((b) => b.grade === 'best').length, graded: graded.length, fixes }
}
