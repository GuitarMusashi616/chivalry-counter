import { describe, expect, it } from 'vitest'
import { DT, cloneWorld, faceInput, impactEta, isLive, makeWorld, noInput, step, type Input, type SimEvent, type World } from '../src/engine/sim'
import { LOADOUTS, MELEE_IDS, STRIKES, WEAPONS, timingOf, rangeOf, type Strike } from '../src/engine/weapons'
import { finished, makeBrain, think, type Defence, type Intent } from '../src/engine/brain'
import { LESSONS, record } from '../src/engine/lessons'
import { DRILLS, STYLES } from '../src/engine/drills'
import { rules } from '../src/engine/rules'
import { CLASS_IDS, CLASSES } from '../src/engine/classes'
import { Session, type Live, type Options } from '../src/session'
import { Tracker } from '../src/engine/tracker'
import { optionsFor, plansFor, rank, runPlan, situationOf, type PlanId, type PlanState } from '../src/engine/coach'

type Script = (t: number, w: World) => Partial<Input>
function play(w: World, a: Script, b: Script, ms: number) {
  const log: SimEvent[] = []
  for (let t = 0; t < ms; t += DT) {
    const mk = (i: 0 | 1, s: Script): Input => ({ ...noInput(), dyaw: faceInput(w.f[i], w.f[1 - i]), ...s(t, w) })
    log.push(...step(w, [mk(0, a), mk(1, b)]))
  }
  return log
}
const idle: Script = () => ({})
const at = (when: number, cmd: Strike | 'kick' | 'jab'): Script => (t) => (t === when ? { presses: [{ cmd }] } : {})
const has = (log: SimEvent[], k: SimEvent['k'], who: number) => log.some((e) => e.k === k && e.who === who)
const duel = (gap = 185) => makeWorld(['longsword'], ['longsword'], gap)

describe('timing comes from the game data', () => {
  it.each(MELEE_IDS.flatMap((id) => STRIKES.map((s) => [id, s] as const)))('%s %s', (id, s) => {
    const w = makeWorld([id], [id], rangeOf(WEAPONS[id], s) - 25)
    const t = timingOf(WEAPONS[id], s)
    const log = play(w, at(0, s), idle, 2500)
    const windup = log.find((e) => e.k === 'windup')!
    const hit = log.find((e) => e.k === 'hit')!
    expect(windup.t - DT).toBeCloseTo(t.holding, -1)
    expect(hit).toBeDefined()
    // Contact falls inside the release phase, never before it.
    expect(hit.t).toBeGreaterThanOrEqual(t.holding + t.windup)
    expect(hit.t).toBeLessThanOrEqual(t.holding + t.windup + t.release + 10)
  })
  it('predicts contact closely enough to coach with', () => {
    for (const s of STRIKES) {
      const w = duel()
      play(w, at(0, s), idle, 400)
      const eta = w.t + impactEta(w.f[0])
      const hit = play(w, idle, idle, 1500).find((e) => e.k === 'hit')!
      expect(Math.abs(hit.t - eta)).toBeLessThan(75)
    }
  })
  it('misses out of range', () => {
    expect(has(play(duel(290), at(0, 'slash'), idle, 2000), 'whiff', 0)).toBe(true)
  })
})

describe('counter', () => {
  const counter = (enemy: Strike, mine: Strike, when: number, heavy = false) =>
    play(duel(), (t) => ({ block: t >= 200 && t < when + 10, presses: t === when ? [{ cmd: mine }] : [] }),
      (t) => ({ presses: t === 0 ? [{ cmd: enemy }] : [], hold: heavy }), 1800)
  it.each(STRIKES)('matching %s works', (s) => expect(has(counter(s, s, 560), 'countered', 1)).toBe(true))
  it('wrong type gets hit', () => expect(has(counter('slash', 'stab', 560), 'hit', 1)).toBe(true))
  it('light timing is too early for a heavy', () => {
    expect(has(counter('slash', 'slash', 400), 'countered', 1)).toBe(true)
    expect(has(counter('slash', 'slash', 400, true), 'countered', 1)).toBe(false)
    expect(has(counter('slash', 'slash', 800, true), 'countered', 1)).toBe(true)
  })
  it('needs block first', () => {
    const log = play(duel(), at(560, 'slash'), at(0, 'slash'), 1800)
    expect(has(log, 'countered', 1)).toBe(false)
  })
})

describe('matches the reference footage', () => {
  it('a turn into the swing lands early and a turn away lands late', () => {
    const land = (look: number) => {
      const w = duel()
      return play(w, (t, w) => ({
        presses: t === 0 ? [{ cmd: 'slash' }] : [],
        dyaw: faceInput(w.f[0], w.f[1], t > 420 ? look : 0, 340),
      }), idle, 1800).find((e) => e.k === 'hit' && e.who === 0)?.t ?? Infinity
    }
    const [accel, normal, drag] = [land(1), land(0), land(-1)]
    expect(accel).toBeLessThan(normal - 60)
    expect(drag).toBeGreaterThan(normal + 60)
    expect(drag).toBeLessThan(Infinity)
  })
  it.each(['messer', 'executioners_axe'])('%s ripostes faster than it counters', (id) => {
    const released = (origin: 'riposte' | 'counter') => {
      const w = makeWorld([id], ['longsword'], 185)
      const log = play(w, (t, w) => ({
        block: t >= 200 && !w.f[0].move,
        presses: origin === 'counter' ? (t === 600 ? [{ cmd: 'slash' as const }] : []) : w.f[0].riposteUntil >= w.t && !w.f[0].move ? [{ cmd: 'slash' as const }] : [],
      }), at(0, 'slash'), 1300)
      const start = log.find((e) => e.k === 'start' && e.who === 0)!
      const up = log.find((e) => e.k === 'windup' && e.who === 0)!
      expect('move' in start && start.move.origin).toBe(origin)
      return up.t - start.t + timingOf(WEAPONS[id], 'slash')[origin === 'riposte' ? 'riposte' : 'windup']
    }
    expect(released('riposte')).toBeLessThan(released('counter'))
  })
  it('counters when block and attack are pressed together', () => {
    const log = play(duel(), (t) => ({ block: t >= 600 && t < 700, presses: t === 600 ? [{ cmd: 'slash' }] : [] }), at(0, 'slash'), 1500)
    expect(has(log, 'countered', 1)).toBe(true)
    expect(has(log, 'cancel', 0)).toBe(false)
  })
  it('counters when block lands just after the attack and the attack is pressed again with it', () => {
    const log = play(duel(), (t) => ({ block: t >= 600 && t < 700, presses: t === 540 || t === 600 ? [{ cmd: 'slash' }] : [] }), at(0, 'slash'), 1500)
    expect(has(log, 'countered', 1)).toBe(true)
  })
  it('counters with an attack buffered while block is held through a stun', () => {
    const w = duel()
    w.f[0].phase = 'stunned'
    w.f[0].dur = 650
    const log = play(w, (t) => ({ block: t < 700, presses: t === 500 ? [{ cmd: 'slash' }] : [] }), at(0, 'slash'), 1500)
    expect(has(log, 'countered', 1)).toBe(true)
  })
  it('V cancels an opener but not a counter', () => {
    const cancel = (enemy: Script) => play(duel(), (t) => ({ block: t >= 200 && t < 610, presses: t === 600 ? [{ cmd: 'slash' }] : t === 700 ? [{ cmd: 'feint' }] : [] }), enemy, 1500)
    expect(has(cancel(idle), 'cancel', 0)).toBe(true)
    expect(has(cancel(at(0, 'slash')), 'cancel', 0)).toBe(false)
  })
})

describe('where you look matters', () => {
  const defend = (look: number, mode: 'block' | 'counter' | 'riposte') => {
    const w = duel()
    return play(w, (t, w) => ({
      block: t >= 200 && (mode !== 'counter' || t < 610),
      dyaw: faceInput(w.f[0], w.f[1], (look * Math.PI) / 180),
      presses: mode === 'counter' && t === 600 ? [{ cmd: 'slash' }] : [],
    }), at(0, 'slash'), 1500)
  }
  it.each(['block', 'counter'] as const)('%s works facing them and fails facing away', (mode) => {
    const good = mode === 'block' ? 'blocked' : 'countered'
    expect(has(defend(0, mode), good, 1)).toBe(true)
    expect(has(defend(30, mode), good, 1)).toBe(true)
    const away = defend(100, mode)
    expect(has(away, good, 1)).toBe(false)
    expect(away.some((e) => e.k === 'hit' && e.who === 1 && (e.aimOff ?? 0) > 60)).toBe(true)
  })
  it('looking at the sky does not protect you', () => {
    const w = duel()
    w.f[0].pitch = 1.2
    expect(has(play(w, () => ({ block: true }), at(0, 'slash'), 1500), 'hit', 1)).toBe(true)
  })
  it.each(STRIKES)('your %s only lands where the weapon goes', (s) => {
    const swing = (look: number) => play(duel(), (t, w) => ({
      presses: t === 0 ? [{ cmd: s }] : [], dyaw: faceInput(w.f[0], w.f[1], (look * Math.PI) / 180),
    }), idle, 1600)
    expect(has(swing(0), 'hit', 0)).toBe(true)
    expect(has(swing(180), 'hit', 0)).toBe(false)
  })
})

describe('holding block', () => {
  it('runs you out of stamina within about twelve seconds', () => {
    const w = duel(600)
    play(w, () => ({ block: true }), idle, 5000)
    expect(w.f[0].stamina).toBeLessThan(60)
    play(w, () => ({ block: true }), idle, 7000)
    expect(w.f[0].stamina).toBeLessThan(5)
  })
  it('gets you kicked if you sit behind it', () => {
    let kicked = 0
    for (let seed = 1; seed <= 10; seed++) {
      const w = makeWorld(['longsword'], ['longsword'], 180)
      const d = DRILLS[0]
      const brain = makeBrain(d.build({ rng: seed * 31 }, 4), d.defence, seed)
      for (let t = 0; t < 12000 && !finished(w, brain); t += DT) {
        const ev = step(w, [{ ...noInput(), block: true, dyaw: faceInput(w.f[0], w.f[1]) }, think(w, brain)])
        if (ev.some((e) => e.k === 'stunned' && e.who === 0 && e.cause === 'kick')) { kicked++; break }
      }
    }
    expect(kicked).toBeGreaterThanOrEqual(5)
  })
})

describe('takedowns', () => {
  it('knocks them down at zero health, then brings a fresh opponent', () => {
    const w = duel()
    w.f[1].hp = 30
    const log = play(w, at(0, 'slash'), idle, 1500)
    expect(has(log, 'kill', 0)).toBe(true)
    expect(w.f[1].phase).toBe('down')
    play(w, idle, idle, 2000)
    expect(w.f[1].phase).toBe('idle')
    expect(w.f[1].hp).toBe(150)
  })
})

describe('initiative', () => {
  it.each(MELEE_IDS)('%s: after a hit, your combo beats their fresh swing', (id) => {
    const w = makeWorld([id], [id], 160)
    const log = play(w, (t, w) => ({ presses: t === 0 || (w.f[0].phase === 'recovery' && w.f[0].move?.origin === 'opener') ? [{ cmd: 'stab' }] : [] }),
      (t, w) => ({ presses: t > 300 && w.f[1].phase === 'idle' ? [{ cmd: 'stab' }] : [] }), 2600)
    const hits = log.filter((e) => e.k === 'hit').map((e) => e.k === 'hit' && e.who)
    expect(hits.slice(0, 1)).toEqual([0])
    expect(hits[1]).toBe(0)
  })
})

describe('kick (rule confirmed by the player)', () => {
  const kicked = (def: Script) => play(duel(150), def, at(600, 'kick'), 1600)
  it('stuns a held block', () => {
    expect(kicked(() => ({ block: true })).some((e) => e.k === 'stunned' && e.who === 0 && e.cause === 'kick')).toBe(true)
  })
  it('does not stun someone not blocking', () => expect(has(kicked(idle), 'stunned', 0)).toBe(false))
  it.each(['riposte', 'counter'] as const)('does not stun a %s', (origin) => {
    const w = duel(150)
    const type = 'overhead' as const
    w.f[0].phase = 'holding'
    w.f[0].dur = 350
    w.f[0].move = { id: 99, type, heavy: false, alt: false, origin, feinted: false, offhand: false, resolved: false, startedAt: 0 }
    w.f[0].guard = { kind: origin, type, until: 500, proven: origin === 'riposte' }
    w.f[1].phase = 'release'
    w.f[1].dur = 200
    w.f[1].move = { id: 98, type: 'kick', heavy: false, alt: false, origin: 'opener', feinted: false, offhand: false, resolved: false, startedAt: 0 }
    const log = play(w, idle, idle, 1500)
    expect(has(log, 'hit', 1)).toBe(true)
    expect(has(log, 'stunned', 0)).toBe(false)
    expect(has(log, 'hit', 0)).toBe(true)
  })
})

describe('block', () => {
  it('holding block does not cancel your own attack', () => {
    const log = play(duel(), (t) => ({ block: true, presses: t === 100 ? [{ cmd: 'slash' }] : [] }), idle, 1500)
    expect(has(log, 'cancel', 0)).toBe(false)
    expect(has(log, 'hit', 0)).toBe(true)
  })
  it('a fresh block press cancels a windup', () => {
    const log = play(duel(), (t) => ({ block: t > 300, presses: t === 0 ? [{ cmd: 'slash' }] : [] }), idle, 1500)
    expect(has(log, 'cancel', 0)).toBe(true)
  })
  it('stops the combo', () => {
    const log = play(duel(), () => ({ block: true }), (t) => ({ presses: t === 0 || t === 900 ? [{ cmd: 'slash' }] : [] }), 1500)
    expect(log.some((e) => e.k === 'start' && e.who === 1 && e.move.origin === 'combo')).toBe(false)
  })
})

describe('lessons show what they claim', () => {
  it.each(LESSONS.map((l) => [l.id, l] as const))('%s', (_, l) => {
    const log = record(l).flatMap((f) => f.events)
    const left = log.map((e) => `${e.k}:${e.who}`)
    for (const [k, who] of l.expect) {
      const n = left.indexOf(`${k}:${who}`)
      expect(n, `${k} by ${who} in ${left.join(' ')}`).toBeGreaterThanOrEqual(0)
      left.splice(n, 1)
    }
  })
  it('failed-counter lesson never counters', () => {
    const log = record(LESSONS.find((l) => l.id === 'early')!).flatMap((f) => f.events)
    expect(has(log, 'countered', 1)).toBe(false)
  })
})

/** A bot that reads each attack after a reaction delay and picks the coach's kind of answer. */
function perfect(intents: Intent[], defence: Defence, gap: number | undefined, knives = false) {
  const w = makeWorld(['longsword'], [knives ? 'throwing_knife' : 'longsword'], gap ?? 230)
  const brain = makeBrain(intents, defence, 5, gap ?? null)
  const tr = new Tracker()
  let st: PlanState = { acted: false, at: 0 }
  let seen = -1
  let plan: PlanId = 'block'
  for (let t = 0; t < 40000; t += DT) {
    const m = w.f[1].move
    if (m && m.id !== seen && w.t - m.startedAt > 200) {
      seen = m.id
      plan = STRIKES.includes(m.type as Strike) ? `counter:${m.type as Strike}` : m.type === 'throw' ? 'block' : 'dodgeBack'
      st = { acted: false, at: 0 }
    }
    tr.feed(step(w, [runPlan(w, plan, st), think(w, brain)]))
    if (finished(w, brain) && t > 1000) break
  }
  return { tr, w, brain }
}

describe('strings of attacks', () => {
  it.each(DRILLS.map((d) => [d.id, d] as const))('%s runs to the end and is survivable', (_, d) => {
    let taken = 0, total = 0
    for (let seed = 1; seed <= 12; seed++) {
      const r = { rng: seed * 977 }
      const { tr, brain, w } = perfect(d.build(r, 5), d.defence, d.gap, d.knives)
      expect(finished(w, brain)).toBe(true)
      expect(tr.s.exchanges.length).toBeGreaterThanOrEqual(5)
      expect(tr.s.exchanges.every((x) => x.result)).toBe(true)
      total += tr.s.exchanges.length
      taken += tr.s.exchanges.filter((x) => x.result === 'hit' || x.result === 'kicked').length
    }
    expect(taken / total).toBeLessThan(0.25)
  })
  it('doing nothing gets you hit repeatedly', () => {
    const w = makeWorld(['longsword'], ['longsword'])
    const brain = makeBrain(DRILLS[2].build({ rng: 3 }, 4), DRILLS[2].defence, 1)
    const tr = new Tracker()
    for (let t = 0; t < 15000 && !finished(w, brain); t += DT) tr.feed(step(w, [noInput(), think(w, brain)]))
    expect(tr.s.exchanges.length).toBe(4)
    expect(tr.s.exchanges.filter((x) => x.result === 'hit').length).toBeGreaterThanOrEqual(3)
  })
})

describe('coach', () => {
  const brainOf = () => makeBrain([], { block: 0, counter: 0, reaction: 200 }, 1)
  it.each(STRIKES)('recommends matching a %s', (s) => {
    const w = duel()
    play(w, idle, at(0, s), 430)
    expect(situationOf(w)).toBe('incoming')
    expect(rank(w, brainOf())[0].plan.id).toBe(`counter:${s}`)
  })
  it('saves the kick for someone who sits behind their block', () => {
    const place = (holdKick?: number) => {
      const w = duel(165)
      play(w, at(0, 'slash'), (t) => ({ block: t > 200 }), 380)
      expect(situationOf(w)).toBe('theyBlock')
      const brain = makeBrain([], { block: 0, counter: 0, reaction: 200, holdKick }, 1)
      return rank(w, brain).findIndex((r) => r.plan.id === 'kick')
    }
    expect(place()).toBeGreaterThan(2)
    expect(place(0.85)).toBe(0)
  })
  it('leaves the real fight untouched and is fast enough to run live', () => {
    const w = duel()
    play(w, idle, at(0, 'slash'), 430)
    const before = cloneWorld(w)
    const t0 = performance.now()
    for (let i = 0; i < 5; i++) rank(w, brainOf(), plansFor('incoming'))
    expect((performance.now() - t0) / 5).toBeLessThan(80)
    expect(w).toEqual(before)
  })
})

describe('stamina, as measured from the footage', () => {
  const run = (enemy: Strike, mine: Strike) => {
    const w = duel()
    const log = play(w, (t) => ({ block: t >= 500 && t < 570, presses: t === 560 ? [{ cmd: mine }] : [] }), at(0, enemy), 1500)
    return { w, log, mine: log.flatMap((e) => (e.k === 'stamina' && e.who === 0 ? [e.amount] : [])) }
  }
  it('a counter costs, refunds, then pays when the swing connects', () => {
    const r = run('slash', 'slash')
    expect(r.mine).toEqual([-8, 8, 8])
  })
  it('a counter that catches nothing is not refunded', () => expect(run('slash', 'stab').mine).toEqual([-8]))
  it('a good counter leaves you with more than you had', () => {
    const w = duel()
    w.f[0].stamina = 50
    play(w, (t) => ({ block: t >= 500 && t < 570, presses: t === 560 ? [{ cmd: 'slash' }] : [] }), at(0, 'slash'), 1400)
    expect(w.f[0].stamina).toBeGreaterThan(50)
  })
  it('a blocked hit costs what the weapon does', () => {
    for (const id of MELEE_IDS) {
      const w = makeWorld(['longsword'], [id], 170)
      const log = play(w, () => ({ block: true }), at(0, 'overhead'), 1500)
      const cost = log.find((e) => e.k === 'stamina' && e.who === 0)
      expect(cost?.k === 'stamina' && cost.amount).toBeCloseTo(-WEAPONS[id].overhead!.light.staminaDamage)
    }
  })
})

describe('follow-ups', () => {
  /** You land a stab, then both swing at the same moment. */
  const race = (mine: string, theirs: string) => {
    const w = makeWorld([mine], [theirs], 150)
    let go = -1
    const log = play(w, (t, w) => {
      if (go < 0 && w.f[0].phase === 'recovery' && w.f[1].phase === 'idle') go = t
      return { presses: t === 0 || t === go ? [{ cmd: 'stab' }] : [] }
    }, (t) => ({ presses: t === go ? [{ cmd: 'stab' }] : [] }), 3000)
    return log.filter((e) => e.k === 'hit')
  }
  it.each(MELEE_IDS)('%s beats an equal weapon that swings at the same time', (id) => {
    const hits = race(id, id)
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(hits.slice(0, 2).map((e) => e.who)).toEqual([0, 0])
  })
  it('is faster than a combo after a miss, and runs out', () => {
    const lead = (gap: number, when: number) => {
      const w = duel(gap)
      const log = play(w, (t) => ({ presses: t === 0 || t === when ? [{ cmd: 'slash' }] : [] }), idle, when + 900)
      const [, start] = log.filter((e) => e.k === 'start')
      return log.filter((e) => e.k === 'windup')[1].t - start.t
    }
    expect(lead(185, 1100)).toBe(150)
    expect(lead(320, 1100)).toBe(500)
    expect(lead(185, 2600)).toBe(350)
  })
})

describe('jabs and kicks against a swing', () => {
  const versus = (cmd: 'jab' | 'kick', when: number, hold: boolean) =>
    play(duel(140), at(when, cmd), (t) => ({ presses: t === 0 ? [{ cmd: 'overhead' }] : [], hold }), 1800)
  it('a jab stops a light in its windup', () => expect(has(versus('jab', 50, false), 'interrupted', 1)).toBe(true))
  it('a jab stops a light already released but not landed', () => {
    const log = versus('jab', 230, false)
    const jab = log.find((e) => e.k === 'hit' && e.who === 0)!
    expect(jab.t).toBeGreaterThan(550)
    expect(has(log, 'interrupted', 1)).toBe(true)
    expect(has(log, 'hit', 1)).toBe(false)
  })
  it('a jab stops a heavy right up to its release, and not after', () => {
    let before = 0, after = 0
    for (let when = 0; when < 1000; when += DT * 2) {
      const log = versus('jab', when, true)
      const jab = log.find((e) => e.k === 'hit' && e.who === 0)
      if (!jab || jab.k !== 'hit' || jab.move.type !== 'jab') continue
      if (has(log, 'interrupted', 1)) before = Math.max(before, jab.t)
      else if (jab.shrugged) {
        after ||= jab.t
        expect(has(log, 'hit', 1)).toBe(true)
      }
    }
    expect(before).toBeGreaterThan(0)
    expect(after).toBeGreaterThan(before)
  })
  it('a heavy can be calibrated to shrug off every jab', () => {
    rules.jabStopsHeavy = 0
    const log = versus('jab', 200, true)
    rules.jabStopsHeavy = 1
    expect(has(log, 'interrupted', 1)).toBe(false)
    expect(has(log, 'hit', 1)).toBe(true)
  })
  it.each([false, true])('a kick never stops a swing (heavy: %s)', (hold) => {
    const log = versus('kick', 0, hold)
    expect(has(log, 'hit', 0)).toBe(true)
    expect(has(log, 'interrupted', 1)).toBe(false)
  })
})

describe('classes', () => {
  it.each(CLASS_IDS)('%s has its own health and weaknesses', (cls) => {
    const c = CLASSES[cls]
    const hurt = (id: string) => {
      const w = makeWorld([id], ['longsword'], 160, [{}, { cls }])
      expect(w.f[1].hp).toBe(c.hp)
      play(w, at(0, 'overhead'), idle, 1500)
      return c.hp - w.f[1].hp
    }
    expect(hurt('longsword')).toBe(50)
    expect(hurt('mace')).toBe(Math.round(40 * c.blunt))
    expect(hurt('dane_axe')).toBe(Math.round(60 * c.chop))
  })
  it('walks at its own speed', () => {
    const walked = (cls: 'vanguard' | 'knight') => {
      const w = makeWorld(['longsword'], ['longsword'], 900, [{ cls }])
      play(w, () => ({ forward: 1 }), idle, 1000)
      return 450 - w.f[0].z
    }
    expect(walked('vanguard') / walked('knight')).toBeCloseTo(1.5)
  })
})

describe('knives in the free hand', () => {
  const kit = (id: string) => LOADOUTS.find((l) => l.id === id)!
  const arm = (id: string, slot = 0) => {
    const l = kit(id)
    const w = makeWorld([...l.weapons], ['longsword'], 400, [{ cls: l.cls, offhand: l.offhand }])
    w.f[0].slot = slot
    return w
  }
  const spam: Script = (t) => ({ presses: t % 100 === 0 ? [{ cmd: 'knife' }] : [] })
  const thrown = (w: World) => play(w, spam, idle, 20000).filter((e) => e.k === 'start' && e.who === 0).length
  it('the ambusher has seven and keeps the sword', () => {
    const w = arm('ambusher')
    expect(thrown(w)).toBe(7)
    expect(w.f[0].loadout[w.f[0].slot]).toBe('short_sword')
  })
  it('the officer has four, only with the mace out', () => {
    expect(thrown(arm('officer', 0))).toBe(0)
    expect(thrown(arm('officer', 1))).toBe(4)
  })
})

describe('the opponent', () => {
  it.each(MELEE_IDS)('%s walks close enough for every attack it plans', (id) => {
    for (const type of STRIKES) for (const alt of [false, true]) {
      const w = makeWorld(['longsword'], [id], 260)
      const brain = makeBrain([{ type, alt, delay: 0 }], DRILLS[0].defence, 1)
      for (let t = 0; t < 6000 && !finished(w, brain); t += DT) step(w, [noInput(), think(w, brain)])
      expect(finished(w, brain), `${id} ${type} ${alt}`).toBe(true)
    }
  })
})

describe('exchanges', () => {
  /** You counter everything; how do they answer your counters? */
  const answers = (style: (typeof STYLES)[number]) => {
    const n = { countered: 0, blocked: 0, hit: 0, riposte: 0 }
    let longest = 0, chain = 0
    for (let seed = 1; seed <= 12; seed++) {
      const w = makeWorld(['longsword'], ['longsword'], 200)
      w.f[0].hp = w.f[1].hp = 1e6
      const r = { rng: seed * 99 }
      const brain = makeBrain(Array.from({ length: 40 }, () => style.next(r)), style.defence, seed)
      let id: PlanId = 'block', st: PlanState = { acted: false, at: 0 }, seen = -1
      for (let t = 0; t < 30000; t += DT) {
        const m = w.f[1].move
        if (m && isLive(w.f[1]) && m.id !== seen && w.t - m.startedAt > 200) {
          seen = m.id
          id = STRIKES.includes(m.type as Strike) ? `counter:${m.type as Strike}` : 'dodgeBack'
          st = { acted: false, at: 0 }
        }
        for (const e of step(w, [runPlan(w, id, st), think(w, brain)])) {
          if (e.k === 'start' && e.who === 1 && e.move.origin === 'riposte') n.riposte++
          if (!('move' in e) || e.who !== 0 || e.move.origin !== 'counter') continue
          if (e.k === 'countered' || e.k === 'blocked' || e.k === 'hit') n[e.k]++
          if (e.k === 'countered') longest = Math.max(longest, ++chain)
          if (e.k === 'hit') chain = 0
        }
      }
    }
    return { ...n, longest, total: n.countered + n.blocked + n.hit }
  }
  it.each(STYLES.map((s) => [s.id, s] as const))('%s counters your counters, ripostes, and sometimes slips', (_, s) => {
    const n = answers(s)
    expect(n.countered / n.total).toBeGreaterThan(0.12)
    expect(n.riposte).toBeGreaterThan(n.blocked * 0.6)
    expect(n.hit / n.total).toBeGreaterThan(0.05)
    expect(n.hit / n.total).toBeLessThan(0.35)
  })
  it('a duellist can trade several counters in a row', () => expect(answers(STYLES.find((s) => s.id === 'counter')!).longest).toBeGreaterThan(3))
})

describe('sidestepping', () => {
  it.each(['longsword', 'dane_axe', 'short_sword', 'messer'])('either side beats an overhead from a %s', (id) => {
    for (const plan of ['dodgeLeft', 'dodgeRight'] as const) for (const heavy of [false, true]) {
      const w = makeWorld(['longsword'], [id], 190)
      const brain = makeBrain([{ type: 'overhead', heavy, delay: 0 }], { block: 0, counter: 0, reaction: 250 }, 3)
      const st: PlanState = { acted: false, at: 0 }
      const log: SimEvent[] = []
      for (let t = 0; t < 2500; t += DT) log.push(...step(w, [w.f[1].move ? runPlan(w, plan, st) : noInput(), think(w, brain)]))
      expect(has(log, 'whiff', 1), `${plan} ${heavy}`).toBe(true)
    }
  })
})

describe('session', () => {
  const opts = (o: Partial<Options> = {}): Options => ({
    mode: 'drill', drill: DRILLS[0], style: null as never, loadout: LOADOUTS[0], enemyWeapon: 'longsword', enemyClass: 'knight',
    length: 3, speed: 1, adapt: false, hints: 'off', limit: 0, autoFace: true, pauseReview: false, ...o,
  })
  const live = (held: string[] = []): Live => ({
    input: { forward: 0, strafe: 0, dyaw: 0, dpitch: 0, block: false, crouch: false }, holding: (t) => held.includes(t),
  })
  const run = (s: Session, ms: number, l = live()) => {
    const log: SimEvent[] = []
    for (let t = 0; t < ms; t += DT) log.push(...s.update(DT, l))
    return log
  }
  it('uses the second player’s kit and consumes remote presses once per duel', () => {
    const opponent = LOADOUTS.at(-1)!
    const s = new Session(opts({ mode: 'spar', style: STYLES[0], opponent }))
    s.remote = noInput()
    expect(s.world.f[1].loadout).toEqual(opponent.weapons)
    expect(s.world.f[1].cls).toBe(opponent.cls)
    expect(run(s, 3000).some(e => e.k === 'start')).toBe(false)
    s.remote.presses.push({ cmd: 'slash' })
    expect(run(s, 2500).filter(e => e.k === 'start' && e.who === 1)).toHaveLength(1)
    Object.assign(s.world.f[1], { phase: 'down', t: 1095, dur: 1700 })
    run(s, 20)
    expect(s.state).toBe('review')
    expect(s.score.you).toBe(1)
    s.proceed()
    expect(s.world.f[1].phase).toBe('idle')
    expect(s.score.you).toBe(1)
  })
  it('never repeats a string when restarted', () => {
    const seen = new Set<string>()
    let last = ''
    for (let i = 0; i < 40; i++) {
      const s = new Session(opts())
      const now = s.brain.intents.map((x) => x.type).join()
      expect(now).not.toBe(last)
      seen.add((last = now))
    }
    expect(seen.size).toBeGreaterThan(10)
  })
  describe.each(['overhead', 'stab'] as const)('left click during your %s', (cmd) => {
    const swing = (downFor: number, when = 200) => {
      const s = new Session(opts())
      const log = [...run(s, DT)]
      s.press({ cmd }, cmd)
      log.push(...run(s, when))
      s.press({ cmd: 'slash' }, 'slash')
      log.push(...run(s, downFor, live(['slash'])), ...run(s, 500))
      return log.filter((e) => e.who === 0)
    }
    const heavy = (log: SimEvent[]) => log.some((e) => e.k === 'windup' && e.move.heavy && e.move.type === cmd)
    it('held makes it heavy', () => {
      const log = swing(400)
      expect(heavy(log)).toBe(true)
      expect(has(log, 'feint', 0)).toBe(false)
    })
    it('clicked feints into a light slash', () => {
      const log = swing(90)
      expect(log.some((e) => e.k === 'start' && e.move.feinted && e.move.type === 'slash')).toBe(true)
      expect(log.some((e) => e.k === 'windup' && e.move.type === 'slash' && e.move.heavy)).toBe(false)
    })
    it('held late in the windup still makes it heavy', () => expect(heavy(swing(400, 480))).toBe(true))
  })
  /** Answers every freeze with `pick`, and logs what was asked. */
  const decide = (s: Session, pick: (s: Session) => PlanId, ms = 30000) => {
    const asked: string[] = []
    for (let t = 0; t < ms && s.state !== 'review'; t += DT) {
      s.update(DT, live())
      if (s.state === 'frozen') { asked.push(s.situation); s.choose(pick(s)) }
      if (s.state === 'feedback') s.proceed()
    }
    return asked
  }
  it('a sideways dodge goes the way you hold, and a tapped block needs no button', () => {
    const s = new Session(opts({ mode: 'decide' }))
    for (let t = 0; t < 8000 && s.state === 'fighting'; t += DT) s.update(DT, live())
    expect(s.planFor('dodge', false, false, -1)).toBe('dodgeLeft')
    expect(s.planFor('dodge', false, false, 1)).toBe('dodgeRight')
    expect(s.planFor('dodge', false, true, 0)).toBe('dodgeBack')
    expect(s.choices.map((c) => c.id)).toEqual(expect.arrayContaining(['dodgeLeft', 'dodgeRight', 'dodgeBack']))
    const { type } = s.world.f[1].move!
    s.choose('block', true)
    expect(has(run(s, 1500), type === 'kick' ? 'hit' : 'blocked', 1)).toBe(true)
  })
  it('Decide gives you a turn after their attacks, with the option to wait', () => {
    for (let i = 0; i < 12; i++) {
      const s = new Session(opts({ mode: 'decide', drill: DRILLS[2] }))
      let offered = 0
      const asked = decide(s, (s) => {
        if (s.situation === 'incoming') return `counter:${s.world.f[1].move!.type as Strike}`
        if (s.choices.some((c) => c.id === 'wait')) { offered++; return 'wait' }
        return s.choices[0].id
      })
      expect(s.state).toBe('review')
      expect(offered).toBeGreaterThanOrEqual(2)
      expect(asked.length).toBeLessThan(16)
    }
  })
  it('Decide always ends, even if you never stop attacking', () => {
    for (let i = 0; i < 12; i++) {
      const s = new Session(opts({ mode: 'decide' }))
      decide(s, (s) => (s.situation === 'incoming' ? `counter:${s.world.f[1].move!.type as Strike}` : s.choices.find((c) => c.id.startsWith('attack'))?.id ?? s.choices[0].id), 60000)
      expect(s.state).toBe('review')
    }
  })
  it('the analysis pauses only when asked to', () => {
    for (const pauseReview of [false, true]) {
      const s = new Session(opts({ mode: 'decide', pauseReview }))
      for (let t = 0; t < 8000 && s.state === 'fighting'; t += DT) s.update(DT, live())
      s.choose('block')
      expect(s.lastDecision?.chosen?.id).toBe('block')
      expect(s.state).toBe(pauseReview ? 'feedback' : 'fighting')
      run(s, 100)
      if (pauseReview) { expect(s.state).toBe('feedback'); s.proceed(); s.update(DT, live()) }
      expect(s.state).toBe('fighting')
    }
  })
  it('offers a knife only with a free hand', () => {
    const w = makeWorld(['longsword', 'mace'], ['longsword'], 300, [{ offhand: { id: 'throwing_knife', count: 4 } }])
    expect(optionsFor(w).some((p) => p.id === 'knife')).toBe(false)
    w.f[0].slot = 1
    expect(optionsFor(w).some((p) => p.id === 'knife')).toBe(true)
  })
})
