// The recap after a fight: every decision you faced, what you did, what it led
// to, and how it ranked against the alternatives. A beat stores the world as it
// was, and every input is kept, so any beat can be replayed exactly.
import { DT, attacking, cloneWorld, moveTiming, step, weaponOf, type Input, type Move, type SimEvent, type World } from './sim'
import { cloneBrain, type Brain } from './brain'
import { gradeOf, rankWith, situationOf, type Grade, type PlanId, type Ranked, type Situation } from './coach'
import { isStrike, rangeOf, type MoveType } from './weapons'
import { dist } from './geometry'
import { rules } from './rules'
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
  situation: Situation
  title: string
  they: string
  you: string
  timing: string
  result: string
  tone: 'good' | 'bad' | 'plain'
  response: string
  /** Null when you had no choice to make. */
  grade: Grade | null
  chosen: PlanId | null
  place: number
  ranked: Ranked[]
  verdict: string
  /** The trainer's explanation of a hit you took. */
  note: string
  dealt: number
  taken: number
  hp: [number, number]
  stamina: [number, number]
  /** What kind of mistake or success it was, for the summary. */
  tag: Tag | null
  reaction: number | null
}
type Tag =
  | 'wrongType' | 'feinted' | 'mistimed' | 'frozen' | 'gamble' | 'kicked' | 'caught' | 'tackled' | 'noRiposte' | 'noFollow' | 'missed' | 'blockedOff' | 'evadeFail'
  | 'countered' | 'riposted' | 'evaded' | 'followed' | 'stopped' | 'blocked'

const named = (type: string, heavy: boolean) => {
  const n: Record<string, string> = { leap: 'leaping strike', charge: 'sprint charge', throw: 'throw' }
  return (heavy ? 'heavy ' : '') + (n[type] ?? type)
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const PAST: Record<string, string> = { hit: 'It landed', blocked: 'It was blocked', countered: 'It was countered', guarded: 'Their protection caught it', whiff: 'It missed', cancel: 'It was cancelled', interrupted: 'It was stopped' }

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
    const after = next?.world ?? log.last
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
    // How it looked at the moment you had to choose: a later feint is not yet known.
    const shown = raw.world.f[1].move
    const types = foe ? (changed ? foe.types.slice(0, raw.step) : foe.types) : []
    const type = types.at(-1) ?? ''
    const from = types.at(-2) ?? null

    // --- Words ---
    const e = raw.world.f[1], me = raw.world.f[0]
    const swing = foe ? `${cap(named(type, foe.heavy))}${from && from !== type ? `, feinted from ${from}` : ''}` : ''
    const they = foe ? `${swing}.${shown && attacking(e) ? ` ${Math.round(moveTiming(e, shown).holding + moveTiming(e, shown).windup)} ms from start to release.` : ''}${ended ? ` It reached its end ${ended.t - foe.start} ms after it began.` : ''}`
      : raw.situation === 'riposte' ? 'Their attack was stopped by your block.'
        : raw.situation === 'initiative' ? 'They were staggered by your hit.'
          : raw.situation === 'theyBlock' ? `They raised their block against your ${me.move?.type ?? 'attack'}.`
            : raw.situation === 'opening' ? (e.phase === 'stunned' ? `They were stunned, with ${e.dur - e.t} ms left.` : `They were recovering, with ${e.dur - e.t} ms left.`)
              : 'Neither of you was attacking.'
    const plan = ranked.find((r) => r.plan.id === chosen)?.plan
    const you = raw.busy ? `You could not answer: you were ${doing(raw.world)}.` : plan ? `${plan.label}.` : raw.situation === 'riposte' ? 'You let the riposte go.' : 'No answer.'
    const lead = resolvedAt - act.at
    const since = foe ? act.at - foe.start : act.at - raw.t
    const acted = !!chosen && chosen !== 'wait' && chosen !== 'continue' && act.at > raw.t
    const timing = raw.picked ? `${(raw.picked.ms / 1000).toFixed(1)} s to decide.`
      : raw.busy || !chosen ? ''
        : foe ? (chosen === 'block' && !acted ? 'Your block was already up.' : acted ? `${since} ms after it began, ${Math.max(0, lead)} ms before it ended.` : '')
          : !acted ? '' : raw.situation === 'riposte' ? `${since} ms into the ${rules.riposteWindow} ms riposte window.`
            : raw.situation === 'initiative' ? `${since} ms into the ${rules.initiativeMs} ms follow-up window.` : `${since} ms after the chance opened.`
    const results: string[] = []
    if (ended) {
      results.push(ended.k === 'hit' ? (type === 'kick' ? (floored ? 'The kick stunned you through your block.' : `The kick did ${taken} damage and nothing else.`) : `It hit you for ${taken}.`)
        : ended.k === 'blocked' ? 'You blocked it.' : ended.k === 'countered' ? 'You countered it.' : ended.k === 'guarded' ? 'Your protection caught it.'
          : ended.k === 'whiff' ? 'It missed you.' : ended.k === 'cancel' ? 'They cancelled it.' : 'You stopped it.')
    }
    if (raw.mine.length > 1 && myEnd) results.push(`You feinted into ${named(myEnd.move.type, myEnd.move.heavy)}.`)
    if (myEnd && act.move) results.push(myEnd.k === 'hit' ? `Your ${named(myEnd.move.type, myEnd.move.heavy)} hit for ${landed}.` : myEnd.k === 'feint' ? `You feinted out of your ${act.move.type}.` : `Your ${named(myEnd.move.type, myEnd.move.heavy)}: ${PAST[myEnd.k].replace('It was ', '').replace('It ', '').toLowerCase()}.`)
    const stun = log.events.find((v) => v.k === 'stunned' && v.who === 1 && v.cause === 'kick' && myEnd && v.t === myEnd.t)
    if (stun) results.push('They were stunned.')
    if (log.events.some((v) => v.k === 'shieldBreak' && v.who === 0 && ended && v.t === ended.t)) results.push('Your shield broke.')
    if (changed) results.push(`They feinted into ${foe!.types[raw.step] ?? 'something else'}.`)
    if (!results.length) results.push(chosen === 'wait' ? 'Nothing happened until the next moment.' : 'No contact.')

    const since2 = Math.max(act.at, foe ? resolvedAt : raw.t)
    const reply = log.events.find((v) => v.who === 1 && v.t > since2 && v.t <= since2 + 1500 && !(isMove(v) && foe?.ids.includes(v.move.id)) && (v.k === 'start' || v.k === 'blockUp' || v.k === 'dodge'))
    const response = !reply ? 'They did nothing in the next second and a half.'
      : reply.k === 'blockUp' ? `They raised block ${reply.t - since2} ms later.`
        : isMove(reply) ? `They ${reply.move.origin === 'riposte' ? 'riposted' : reply.move.origin === 'counter' ? 'countered' : reply.move.origin === 'combo' ? 'chained on' : 'attacked'} with ${/^[aeiou]/.test(named(reply.move.type, false)) ? 'an' : 'a'} ${named(reply.move.type, false)} ${reply.t - since2} ms later.` : 'They dodged.'

    // --- Judgement ---
    const missedYou = ended && ended.k !== 'hit'
    // The coach assumes you walk into range first. If you did not, say so.
    const reach = act.move ? rangeOf(weaponOf(me), act.move.type, act.move.alt) : 0
    const gap = Math.round(dist(me, e))
    const short = myEnd?.k === 'whiff' && !foe && gap > reach + 45
    const grade = raw.busy ? null : short ? 'poor' : !chosen && missedYou && raw.situation === 'incoming' ? 'fine' : gradeOf(ranked, chosen)
    const place = ranked.findIndex((r) => r.plan.id === chosen) + 1
    const top = ranked[0]
    const own = ranked[place - 1]
    const hurt = taken > 0 && type !== 'kick' || !!floored
    const verdict = raw.busy ? 'There was nothing to choose here. It follows from the moment before.'
      : short ? `You were ${gap} cm away and your ${act.move!.type} reaches about ${reach}. Step in first.`
      : grade === 'best' ? (hurt ? 'Right choice, wrong timing.' : own.why)
        : own && top ? `${top.plan.label} was stronger. ${top.why}` : top ? `Best was: ${top.plan.label}. ${top.why}` : ''
    const [verb, kind] = (chosen ?? '').split(':')
    const evade = ['duck', 'matrix', 'jump', 'dodgeBack', 'dodgeLeft', 'dodgeRight', 'stepBack'].includes(verb)
    let tag: Tag | null = null
    if (raw.situation === 'incoming') {
      if (hurt) tag = raw.busy ? 'caught' : type === 'tackle' ? 'tackled' : type === 'kick' ? 'kicked' : verb === 'counter' ? (kind === type ? 'mistimed' : from ? 'feinted' : 'wrongType') : !chosen ? 'frozen' : evade ? 'evadeFail' : verb === 'block' ? 'mistimed' : 'gamble'
      else if (ended?.k === 'countered') tag = 'countered'
      else if (ended?.k === 'interrupted') tag = 'stopped'
      else if (ended?.k === 'whiff' && evade) tag = 'evaded'
      else if (ended?.k === 'blocked') tag = 'blocked'
    } else if (raw.situation === 'riposte') tag = verb === 'attack' ? (myEnd?.k === 'hit' ? 'riposted' : null) : 'noRiposte'
    else if (dealt && raw.situation !== 'neutral') tag = 'followed'
    else if (chosen === 'wait' && raw.situation !== 'neutral') tag = 'noFollow'
    else if (myEnd?.k === 'whiff') tag = 'missed'
    else if (myEnd && ['blocked', 'countered'].includes(myEnd.k)) tag = 'blockedOff'

    const title = foe ? swing : { riposte: 'Your riposte', initiative: 'Your follow-up', opening: 'An opening', theyBlock: 'They blocked early', neutral: 'Your attack', incoming: '' }[raw.situation]
    out.push({
      n: out.length + 1, t: raw.t, end, situation: raw.situation, title, they, you, timing, result: results.join(' '), tone: hurt ? 'bad' : dealt || (ended && missedYou) ? 'good' : 'plain',
      response, grade, chosen, place, ranked, verdict, note: hurt && x ? x.note : '', dealt, taken,
      hp: [me.hp, Math.max(0, after.f[0].hp)], stamina: [Math.round(me.stamina), Math.round(after.f[0].stamina)], tag,
      reaction: foe && acted && !raw.picked ? since : null,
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

export interface Point { title: string; text: string; beats: number[]; damage: number; drill?: string }
export interface Summary {
  headline: string
  best: number
  fine: number
  poor: number
  dealt: number
  taken: number
  reaction: number | null
  strengths: Point[]
  fixes: Point[]
  /** The beats that mattered most, in order. */
  moments: { beat: number; text: string }[]
}
const GOOD: Partial<Record<Tag, [string, string]>> = {
  countered: ['Countering', 'You read the type and matched it in time.'],
  riposted: ['Riposting', 'You took the riposte your block earned, and it landed.'],
  evaded: ['Making them miss', 'You got out of the way instead of spending stamina on a block.'],
  followed: ['Pressing the advantage', 'You hit them while it was still your turn.'],
  stopped: ['Stopping swings early', 'You hit them before their attack came out.'],
  blocked: ['Blocking', 'Your block was up when it needed to be.'],
}
const BAD: Partial<Record<Tag, [string, string, string]>> = {
  wrongType: ['Reading the type', 'You countered with a different type from the one coming. If you are not sure, hold block and riposte instead.', 'counter'],
  feinted: ['Falling for feints', 'They switched after you had committed. Start the counter later, or feint your own counter to the new type.', 'feints'],
  mistimed: ['Timing', 'The answer was right but the protection was not up at the moment of impact. Heavies and drags land later than they look.', 'tempo'],
  frozen: ['No answer', 'Nothing was up when it landed. Holding block is always better than nothing.', 'pressure'],
  gamble: ['Swinging into their attack', 'Your swing did not beat theirs. Block first, then attack.', 'counter'],
  kicked: ['Sitting behind block', 'Your block was up long enough to be kicked. Raise it later, and attack out of it.', 'feints'],
  tackled: ['Tackles', 'Hold block when a knight comes at a run, or step off the line.', 'pressure'],
  caught: ['Caught while recovering', 'You were still tied up when it came. The swing before it was one too many, or out of range.', 'pressure'],
  evadeFail: ['Dodging into trouble', 'Crouching does not beat overheads or low aim, and stepping back needs an early start.', 'whiff'],
  noRiposte: ['Ripostes left behind', 'You blocked, then gave the turn back. Any attack within half a second is protected.', 'riposte'],
  noFollow: ['Chances not taken', 'It was your turn and you waited.', 'whiff'],
  missed: ['Swings that missed', 'You were out of reach or looking the wrong way.', 'whiff'],
  blockedOff: ['Predictable attacks', 'They saw these coming. Feint, or wait for them to swing first.', 'feintkick'],
}

export function summarise(beats: Beat[], won: boolean): Summary {
  const graded = beats.filter((b) => b.grade)
  const count = (g: Grade) => graded.filter((b) => b.grade === g).length
  const dealt = beats.reduce((s, b) => s + b.dealt, 0), taken = beats.reduce((s, b) => s + b.taken, 0)
  const group = (tag: string) => beats.filter((b) => b.tag === tag)
  const point = ([tag, [title, text, drill]]: [string, string[]]): Point => {
    const xs = group(tag)
    return { title, text, drill, beats: xs.map((b) => b.n), damage: xs.reduce((s, b) => s + b.taken, 0) }
  }
  const strengths = Object.entries(GOOD).map(point).filter((p) => p.beats.length).sort((a, b) => b.beats.length - a.beats.length).slice(0, 3)
  const fixes = Object.entries(BAD).map(point).filter((p) => p.beats.length).sort((a, b) => b.damage - a.damage || b.beats.length - a.beats.length).slice(0, 4)
  const times = beats.flatMap((b) => (b.reaction === null ? [] : [b.reaction])).sort((a, b) => a - b)
  const most = (f: (b: Beat) => number) => beats.reduce<Beat | null>((m, b) => (f(b) > (m ? f(m) : 0) ? b : m), null)
  const worst = most((b) => b.taken), finest = most((b) => b.dealt)
  const fatal = won ? beats.findLast((b) => b.dealt > 0) : beats.findLast((b) => b.taken > 0)
  const moments = [
    finest && { beat: finest.n, text: `Your best hit, for ${finest.dealt}` },
    worst && { beat: worst.n, text: `The hit that cost you most, ${worst.taken}` },
    fatal && { beat: fatal.n, text: won ? 'The hit that won it' : 'The hit that ended it' },
  ].filter((m) => !!m).sort((a, b) => a.beat - b.beat)
  const share = graded.length ? count('best') / graded.length : 0
  const lead = fixes[0]
  const headline = `${share >= 0.6 ? 'Mostly good decisions' : share >= 0.35 ? 'Mixed decisions' : 'Most choices had a better option'}: ${count('best')} of ${graded.length} were the best available.${lead ? ` ${lead.damage ? `The most damage, ${lead.damage}, came from one thing: ${lead.title.toLowerCase()}.` : `The clearest thing to work on: ${lead.title.toLowerCase()}.`}` : ''}`
  return { headline, best: count('best'), fine: count('fine'), poor: count('poor'), dealt, taken, reaction: times.length ? times[Math.floor(times.length / 2)] : null, strengths, fixes, moments }
}

/** Distance between the two of you at a beat, for the stats line. */
export const gapAt = (log: BoutLog, b: Beat) => {
  const raw = log.beats.find((r) => r.t === b.t)
  return raw ? Math.round(dist(raw.world.f[0], raw.world.f[1])) : 0
}
