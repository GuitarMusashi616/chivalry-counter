// Turns raw events into something you can learn from: one Exchange per enemy
// attack, with what you did, when, and why it did or did not work.
import { rules } from './rules'
import type { Move, SimEvent } from './sim'

/** `shrugged`: a kick that landed while you were not holding block, so it cost 5 health and nothing else. */
export type Result = 'shrugged' | 'countered' | 'blocked' | 'guarded' | 'hit' | 'kicked' | 'avoided' | 'stopped'
export interface Exchange {
  /** Attack type per step: more than one entry means it feinted. */
  types: string[]
  heavy: boolean
  start: number
  windupAt: number
  feintAts: number[]
  end: number
  result: Result | null
  note: string
  presses: { t: number; label: string }[]
}
export interface Summary {
  exchanges: Exchange[]
  /** What you landed on them. */
  hits: number
  ripostes: number
  kickStuns: number
  jabStops: number
  punishes: number
  taken: number
  dealt: number
}

export class Tracker {
  s: Summary = { exchanges: [], hits: 0, ripostes: 0, kickStuns: 0, jabStops: 0, punishes: 0, taken: 0, dealt: 0 }
  private mine: Move | null = null
  private blockDown = -1
  private presses: { t: number; label: string }[] = []
  private hurtAt = -1
  private enemyWhiffUntil = -1

  get open(): Exchange | undefined {
    return this.s.exchanges.find((x) => !x.result)
  }

  press(t: number, label: string) {
    this.presses.push({ t, label })
    this.open?.presses.push({ t, label })
  }

  /** Returns exchanges that were just settled. */
  feed(events: SimEvent[]): Exchange[] {
    const done: Exchange[] = []
    for (const e of events) {
      if (e.k === 'blockUp' && e.who === 0) {
        this.lateBlock(e.t)
      } else if (e.k === 'blockDown' && e.who === 0) this.blockDown = e.t
      else if (e.k === 'dodge' || e.k === 'stamina') continue
      else if (e.k === 'stunned') {
        if (e.who === 1 && e.cause === 'kick') this.s.kickStuns++
        if (e.who === 0 && e.cause === 'kick') {
          const last = this.s.exchanges.at(-1)
          if (last?.result === 'shrugged') {
            last.result = 'kicked'
            last.note = 'You were holding block when the kick landed. Raise it later, or attack out of it.'
          }
        }
      } else if ('move' in e) {
        if (e.who === 0) this.mineEvent(e)
        else this.theirs(e, done)
      }
    }
    return done
  }

  private mineEvent(e: Extract<SimEvent, { move: Move }>) {
    if (e.k === 'start') this.mine = e.move
    if (e.k === 'hit') {
      this.s.hits++
      this.s.dealt += e.damage
      if (e.move.origin === 'riposte') this.s.ripostes++
      if (e.t <= this.enemyWhiffUntil) this.s.punishes++
    }
    if ((e.k === 'blocked' || e.k === 'guarded') && e.move.origin === 'riposte') this.s.ripostes++
  }

  private theirs(e: Extract<SimEvent, { move: Move }>, done: Exchange[]) {
    if (e.k === 'start') {
      const x = this.open
      if (x && e.move.feinted) {
        x.types.push(e.move.type)
        x.windupAt = -1
        return
      }
      // Presses from just before the swing still explain what happened.
      this.s.exchanges.push({
        types: [e.move.type], heavy: false, start: e.t, windupAt: -1, feintAts: [], end: e.t, result: null, note: '',
        presses: this.presses.filter((p) => e.t - p.t < 250),
      })
      return
    }
    const x = this.open
    if (!x) return
    if (e.k === 'windup') {
      x.windupAt = e.t
      x.heavy = e.move.heavy
      return
    }
    if (e.k === 'feint') return void x.feintAts.push(e.t)
    const settle = (result: Result, note: string) => {
      x.result = result
      x.note = note
      x.end = e.t
      x.heavy = e.move.heavy
      done.push(x)
    }
    switch (e.k) {
      case 'countered': return settle('countered', 'Clean counter.')
      case 'guarded': return settle('guarded', `Caught by your ${e.guard} protection.`)
      case 'blocked': return settle('blocked', 'Blocked. You have half a second to riposte.')
      case 'whiff':
        this.enemyWhiffUntil = e.t + 900
        return settle('avoided', 'It missed. That is your opening.')
      case 'cancel': return settle('avoided', 'They cancelled the attack to bait you.')
      case 'interrupted':
        this.s.jabStops += this.mine?.type === 'jab' ? 1 : 0
        return settle('stopped', this.mine?.type === 'jab' ? 'Your jab stopped the swing.' : 'You hit them out of the swing.')
      case 'hit':
        this.s.taken += e.damage
        this.hurtAt = e.t
        if (e.move.type === 'kick') return settle('shrugged', 'A kick landed, but you were not holding block, so no stun.')
        return settle('hit', e.aimOff !== undefined
          ? `You were looking ${e.aimOff}° away from the swing. Protection only covers where you look.`
          : this.whyHit(e.move, e.t))
    }
  }

  private whyHit(enemy: Move, t: number): string {
    const m = this.mine
    if (m && m.startedAt >= enemy.startedAt - 200 && t - m.startedAt < 1500) {
      const ago = t - m.startedAt
      if (m.origin === 'counter') {
        if (m.type !== enemy.type) return `Wrong type: you countered with ${m.type}, they threw ${enemy.type}.`
        return `Right type, ${ago - rules.guardMs} ms too early. Wait until the swing is on its way.`
      }
      if (m.type === 'jab' && enemy.heavy) return rules.jabStopsHeavy ? 'Your jab came too late. It only stops a heavy that has not released yet.' : 'A jab cannot stop a heavy. Block or counter it.'
      if (m.type === 'kick') return 'A kick never stops a swing. Only a held block feels it.'
      if (m.type === 'jab') return `Your ${m.type} did not stop it: it was already on its way.`
      if (m.origin === 'opener') return `You swung without blocking first, so your ${m.type} did not count as a counter.`
      if (m.origin === 'combo') return 'You kept swinging into their turn.'
      return 'Your protection had already run out.'
    }
    if (t - this.blockDown < 400 && this.blockDown > 0) return `You let go of block ${t - this.blockDown} ms too early. Keep holding it until the hit lands.`
    return 'No answer in time.'
  }

  private lateBlock(t: number) {
    const x = this.s.exchanges.at(-1)
    if (x?.result === 'hit' && this.hurtAt > 0 && x.note === 'No answer in time.') {
      x.note = `Block came up about ${t - this.hurtAt} ms late (including the stagger).`
    }
  }
}
