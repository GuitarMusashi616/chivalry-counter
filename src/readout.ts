// The text, shield and hit marks around the crosshair, laid out like the game's:
// shield on the crosshair, the name of your move under it, damage under a hit
// mark, kill points off to the right.
import type { Move, SimEvent, World } from './engine/sim'
import { attacking, isLive, isRunning, kickNow, shieldInHand, specialNow } from './engine/sim'
import { rules } from './engine/rules'
import { KILL_POINTS } from './session'

const TYPE: Record<string, string> = { throw: 'throw', special: 'special', jab: 'jab', kick: 'kick', slash: 'slash', overhead: 'overhead', stab: 'stab', leap: 'leaping strike', charge: 'sprint charge', tackle: 'tackle' }
export const moveName = (m: Pick<Move, 'type' | 'heavy'>) => (m.heavy ? 'heavy ' : '') + TYPE[m.type]

/** A shield whose fill is stamina, 0 to 1. */
export function shield(id: string, fill: number, extra = ''): string {
  const pct = Math.round(Math.max(0, Math.min(1, fill)) * 50) / 50
  const top = 3 + (1 - pct) * 34
  const path = 'M18 2 L33 7 V19 C33 29 26 35 18 39 C10 35 3 29 3 19 V7 Z'
  return `<svg class="shield ${pct <= 0.25 ? 'low' : ''}" viewBox="0 0 36 41" role="img" aria-label="Stamina ${Math.round(pct * 100)}%">
    <defs><clipPath id="sh-${id}"><path d="${path}"/></clipPath></defs>
    <path class="back" d="${path}"/><rect class="fill" x="0" y="${top.toFixed(1)}" width="36" height="41" clip-path="url(#sh-${id})"/>
    <path class="edge" d="${path}"/>${extra}</svg>`
}
const SWORD = '<path class="sword" d="M4 37 L30 5 L33 3 L32 7 L7 39 Z M3 31 L11 38 L9 40 L1 33 Z"/>'

interface Line { main: string; sub: string; tone: 'plain' | 'gold' | 'bad'; until: number }

export class Readout {
  private line: Line | null = null
  private ring = { kind: '', until: 0 }
  private mark = { damage: 0, kill: false, until: 0 }
  private points = { until: 0 }
  private stamina = { amount: 0, until: 0 }
  /** Your attack was just stopped: show their shield, with a sword through it. */
  private stoppedUntil = 0

  private say(now: number, main: string, sub = '', tone: Line['tone'] = 'plain', ms = 1200) {
    this.line = { main, sub, tone, until: now + ms }
  }

  feed(events: SimEvent[], now: number) {
    for (const e of events) {
      if (e.k === 'dodge' && e.who === 0) this.say(now, 'Dodge')
      if (e.k === 'shieldBreak') this.say(now, e.who === 0 ? 'Shield broken' : 'Their shield broke', '', e.who === 0 ? 'bad' : 'gold', 1800)
      if (e.k === 'stamina' && e.who === 0) this.stamina = { amount: Math.round(e.amount), until: now + 1100 }
      if (e.k === 'stunned') {
        if (e.who === 0 && e.cause === 'kick') this.say(now, 'Kicked', 'your block was up', 'bad', 1600)
        else if (e.cause === 'tackle') this.say(now, e.who === 0 ? 'Knocked down' : 'Tackle', e.who === 0 ? 'hold block against a tackle' : 'they are on the ground', e.who === 0 ? 'bad' : 'gold', 1700)
        else if (e.cause === 'exhausted') this.say(now, e.who === 0 ? 'Out of stamina' : 'Block broken', '', e.who === 0 ? 'bad' : 'gold', 1600)
        else if (e.who === 1 && e.cause === 'kick') this.say(now, 'Kick', 'they are stunned', 'gold', 1600)
      }
      if (!('move' in e)) continue
      const m = e.move
      const name = moveName(m)
      if (e.who === 0) {
        switch (e.k) {
          case 'start':
            if (m.feinted) this.say(now, 'Feint', `to ${name}`)
            else if (m.origin === 'counter') this.say(now, 'Counter', name)
            else if (m.origin === 'riposte') this.say(now, 'Riposte', name, 'gold')
            else this.say(now, name)
            break
          case 'windup':
            // Holding the button has just turned it into a heavy.
            if (m.heavy && this.line) {
              const named = this.line.main === 'Counter' || this.line.main === 'Counter success' || this.line.main === 'Riposte'
              if (named) this.line = { ...this.line, sub: name, until: Math.max(this.line.until, now + 900) }
              else this.say(now, name)
            }
            break
          case 'cancel': this.say(now, 'Feint', 'cancelled'); break
          case 'whiff': this.say(now, 'Missed', name); break
          case 'blocked': case 'guarded': this.say(now, 'Blocked', name); this.stoppedUntil = now + 1100; break
          case 'countered': this.say(now, 'Countered', name); this.stoppedUntil = now + 1100; break
          case 'hit':
            this.mark = { damage: e.damage, kill: false, until: now + 900 }
            if (e.shrugged) this.say(now, 'Shrugged off', rules.jabStopsHeavy ? 'the heavy had already released' : 'a jab cannot stop a heavy', 'bad', 1500)
            break
          case 'kill':
            this.mark = { ...this.mark, kill: true, until: now + 1400 }
            this.points.until = now + 2200
            break
        }
      } else if (e.k === 'countered') {
        const sub = this.line?.main === 'Counter' ? this.line.sub : name
        this.say(now, 'Counter success', sub, 'gold', 1500)
        this.ring = { kind: 'counter', until: now + 900 }
      } else if (e.k === 'blocked') {
        this.say(now, 'Block', 'riposte now', 'gold')
        this.ring = { kind: 'riposte', until: now + 550 }
      } else if (e.k === 'guarded') this.ring = { kind: e.guard, until: now + 550 }
      else if (e.k === 'hit') this.ring = { kind: 'hurt', until: now + 450 }
    }
  }

  /** The last sudden change to your stamina, shown beside its bar. */
  staminaChange(now: number): number {
    return now < this.stamina.until ? this.stamina.amount : 0
  }

  html(w: World, now: number, keys: { special: string; kick: string }): string {
    const [me, them] = w.f
    const ring = now < this.ring.until ? this.ring.kind : ''
    const theirs = now < this.stoppedUntil
    const mine = me.blocking || !!me.guard || ring === 'counter' || ring === 'riposte'
    const icon = theirs ? shield('c', them.stamina / them.maxStamina, SWORD) : mine ? shield('c', me.stamina / me.maxStamina) : '<i class="dot"></i>'
    const l = this.line && now < this.line.until ? this.line : null
    const hit = now < this.mark.until
    // Your follow-up window: a ring that empties clockwise, gone once you swing.
    const left = Math.round(Math.max(0, (me.initiativeUntil - w.t) / rules.initiativeMs) * 100)
    const follow = left > 0 ? `<svg class="follow" viewBox="0 0 72 72" role="img" aria-label="Follow up now"><circle cx="36" cy="36" r="31" class="bed"/><circle cx="36" cy="36" r="31" pathLength="100" stroke-dasharray="${left} 100" transform="rotate(-90 36 36)"/></svg><span class="followword">Follow up</span>` : ''
    // One chevron while you build up speed, two at a full run.
    const run = me.runFor / rules.sprintMs
    const chev = '<path d="M4 13 L16 4 L28 13"/>'
    const RUN: Record<string, string> = { leap: 'Leap', charge: 'Charge', tackle: 'Tackle' }
    const moves = isRunning(me) ? [[specialNow(me), keys.special], [kickNow(me), keys.kick]].filter(([m]) => RUN[m]).map(([m, k]) => `<kbd>${k}</kbd> ${RUN[m]}`).join(' ') : ''
    const sprint = run > 0.35 ? `<svg class="chevrons" viewBox="0 0 32 28" role="img" aria-label="${isRunning(me) ? 'Running' : 'Building up speed'}">${isRunning(me) ? `<g>${chev}</g>` : ''}<g transform="translate(0 11)">${chev}</g></svg>${moves ? `<span class="runmoves">${moves}</span>` : ''}` : ''
    return `<div class="icon ${ring}">${icon}${follow}${sprint}${hit ? `<span class="hitmark ${this.mark.kill ? 'kill' : ''}"><i></i><i></i><i></i><i></i></span>` : ''}</div>
      ${hit ? `<div class="damage">${this.mark.damage}</div>` : ''}
      ${l ? `<div class="move ${l.tone}">${l.main}${l.sub ? `<small>${l.sub}</small>` : ''}</div>` : ''}
      ${now < this.points.until ? `<div class="points"><b>+${KILL_POINTS}</b> Kill</div>` : ''}`
  }
}

/** What the opponent is doing, in words, or null when there is nothing to name. */
export function foeAction(w: World, feintedFrom: string | null): { text: string; sub: string; tone: 'threat' | 'live' | 'calm' } | null {
  const f = w.f[1]
  if (w.projectiles.some((p) => p.owner === 1)) return { text: 'Knife', sub: '', tone: 'live' }
  if (isLive(f)) {
    return { text: moveName(f.move!), sub: feintedFrom ? `feinted from ${feintedFrom}` : '', tone: f.phase === 'release' ? 'live' : 'threat' }
  }
  if (f.blocking) return { text: 'Blocking', sub: shieldInHand(f) ? 'with a shield' : '', tone: 'calm' }
  if (isRunning(f)) return { text: 'Running at you', sub: '', tone: 'calm' }
  if (f.phase === 'stunned') return { text: f.floored ? 'On the ground' : 'Stunned', sub: '', tone: 'calm' }
  if (f.phase === 'blocked' || f.phase === 'recovery' || attacking(f)) return { text: 'Recovering', sub: '', tone: 'calm' }
  return null
}
