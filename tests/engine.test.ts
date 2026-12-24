import { describe, expect, it } from 'vitest'
import { DT, cloneWorld, faceInput, impactEta, makeWorld, noInput, step, type Input, type SimEvent, type World } from '../src/engine/sim'
import { MELEE_IDS, STRIKES, WEAPONS, timingOf, rangeOf, type Strike } from '../src/engine/weapons'
import { finished, makeBrain, think, type Defence, type Intent } from '../src/engine/brain'
import { LESSONS, record } from '../src/engine/lessons'
import { DRILLS } from '../src/engine/drills'
import { Tracker } from '../src/engine/tracker'
import { plansFor, rank, runPlan, situationOf, type PlanId, type PlanState } from '../src/engine/coach'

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
  it('runs you out of stamina within about ten seconds', () => {
    const w = duel(600)
    play(w, () => ({ block: true }), idle, 5000)
    expect(w.f[0].stamina).toBeLessThan(55)
    play(w, () => ({ block: true }), idle, 5500)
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
    w.f[0].move = { id: 99, type, heavy: false, alt: false, origin, feinted: false, resolved: false, startedAt: 0 }
    w.f[0].guard = { kind: origin, type, until: 500, proven: origin === 'riposte' }
    w.f[1].phase = 'release'
    w.f[1].dur = 200
    w.f[1].move = { id: 98, type: 'kick', heavy: false, alt: false, origin: 'opener', feinted: false, resolved: false, startedAt: 0 }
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
  it('recommends feinting into a kick when they block', () => {
    const w = duel(165)
    play(w, at(0, 'slash'), (t) => ({ block: t > 200 }), 380)
    expect(situationOf(w)).toBe('theyBlock')
    expect(rank(w, brainOf())[0].plan.id).toBe('kick')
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
