import { describe, expect, it } from 'vitest'
import { DT, faceInput, makeWorld, noInput, step, type Input, type Kit, type SimEvent, type World } from '../src/engine/sim'
import { DRILLS, LEVELS, STYLES, attackAt, defenceAt } from '../src/engine/drills'
import { LOADOUTS, isStrike, shieldStats, type Strike } from '../src/engine/weapons'
import { SUBCLASS_IDS, resolveClass, type Subclass } from '../src/engine/classes'
import { buildBeats, summarise, type Beat } from '../src/engine/recap'
import { rules } from '../src/engine/rules'
import { Session, type Live, type Options } from '../src/session'
import { makeBrain, think } from '../src/engine/brain'
import { ACTIONS, DEFAULT_BINDS, mergeBinds, migrateBinds } from '../src/input'
import type { PlanId } from '../src/engine/coach'

type Script = (t: number, w: World) => Partial<Input>
const play = (w: World, a: Script, b: Script, ms: number) => {
  const log: SimEvent[] = []
  for (let t = 0; t < ms; t += DT) {
    const mk = (i: 0 | 1, s: Script): Input => ({ ...noInput(), dyaw: faceInput(w.f[i], w.f[1 - i]), ...s(t, w) })
    log.push(...step(w, [mk(0, a), mk(1, b)]))
  }
  return log
}
const idle: Script = () => ({})
const at = (when: number, cmd: Input['presses'][number]['cmd']): Script => (t) => (t === when ? { presses: [{ cmd }] } : {})
const has = (log: SimEvent[], k: SimEvent['k'], who: number) => log.some((e) => e.k === k && e.who === who)
const duel = (gap = 185, kits: [Kit?, Kit?] = [], mine = 'longsword', theirs = 'longsword') => makeWorld([mine], [theirs], gap, kits)
const sub = (s: Subclass): Kit => resolveClass(s)

describe('crouching, the matrix and jumping', () => {
  const under = (cmd: Strike, back: boolean, gap = 185, from = 500) => has(play(duel(gap), (t) => (t >= from ? { crouch: true, forward: back ? -1 : 0 } : {}), at(0, cmd), 1500), 'hit', 1)
  it('a slash passes over someone crouching, and nothing else does', () => {
    expect(under('slash', false)).toBe(false)
    expect(under('overhead', false)).toBe(true)
    expect(under('stab', false)).toBe(true)
  })
  it('the matrix also slips a stab at the edge of its reach, but not up close', () => {
    expect(under('stab', true, 195, 600)).toBe(false)
    expect(under('overhead', true, 110, 700)).toBe(true)
  })
  it('leans back faster than it crouches', () => {
    const w = duel()
    play(w, () => ({ crouch: true, forward: -1 }), idle, 100)
    expect(w.f[0].lean).toBe(1)
    expect(w.f[0].duck).toBe(1)
    const v = duel()
    play(v, () => ({ crouch: true }), idle, 100)
    expect(v.f[0].lean).toBe(0)
    expect(v.f[0].duck).toBeLessThan(0.7)
  })
  it('stops stamina coming back', () => {
    const w = duel(600)
    w.f[0].stamina = 40
    play(w, () => ({ crouch: true }), idle, 3000)
    expect(w.f[0].stamina).toBeLessThan(40)
  })
  it('space jumps, or dodges with a direction', () => {
    expect(has(play(duel(), at(0, 'dodge'), idle, 200), 'jump', 0)).toBe(true)
    for (const dir of [{ strafe: 1 }, { forward: -1 }]) {
      const log = play(duel(), (t) => ({ ...dir, ...at(0, 'dodge')(t, null!) }), idle, 200)
      expect(has(log, 'dodge', 0)).toBe(true)
      expect(has(log, 'jump', 0)).toBe(false)
    }
  })
  it('lands again, having cleared a kick', () => {
    const w = duel(150)
    const log = play(w, at(280, 'jump'), at(0, 'kick'), 1500)
    expect(has(log, 'hit', 1)).toBe(false)
    expect(w.f[0].y).toBe(0)
  })
})

describe('running attacks', () => {
  const run = (s: Subclass, cmd: 'special' | 'kick', block = false, gap = 900) => {
    const w = duel(gap, [sub(s), {}])
    let done = false
    const log = play(w, (_, w) => {
      if (done || w.f[0].runFor < rules.sprintMs) return { forward: 1 }
      done = true
      return { presses: [{ cmd }] }
    }, () => ({ block }), 4200)
    const start = log.find((e) => e.k === 'start' && e.who === 0) as { move: { type: string } } | undefined
    return { type: start?.move.type, log }
  }
  it.each(SUBCLASS_IDS)('%s has the right Q and F at a run', (s) => {
    const { cls } = resolveClass(s)
    const start = cls === 'vanguard' ? 1300 : 900
    expect(run(s, 'special', false, start).type).toBe({ vanguard: 'leap', footman: 'charge', knight: 'special' }[cls])
    expect(run(s, 'kick', false, start).type).toBe(cls === 'knight' || s === 'Poleman' ? 'tackle' : 'kick')
  })
  it('Q and F are ordinary when not running', () => {
    const types = (['special', 'kick'] as const).map((c) => (play(duel(185, [sub('Poleman')]), at(0, c), idle, 100).find((e) => e.k === 'start') as { move: { type: string } }).move.type)
    expect(types).toEqual(['special', 'kick'])
  })
  it('a tackle floors an open opponent and is stopped by a block', () => {
    const open = run('Officer', 'kick').log
    expect(open.some((e) => e.k === 'stunned' && e.who === 1 && e.cause === 'tackle')).toBe(true)
    const shut = run('Officer', 'kick', true).log
    expect(has(shut, 'blocked', 0)).toBe(true)
    expect(shut.some((e) => e.k === 'stunned' && e.who === 1)).toBe(false)
  })
})

describe('subclass traits', () => {
  it('knights wait longer between dodges, the man-at-arms less', () => {
    const count = (s: Subclass) => play(duel(600, [sub(s)]), (t) => ({ strafe: 1, presses: t % 50 === 0 ? [{ cmd: 'dodge' }] : [] }), idle, 6000).filter((e) => e.k === 'dodge').length
    expect(count('Man-at-Arms')).toBeGreaterThan(count('Raider'))
    expect(count('Raider')).toBeGreaterThan(count('Officer'))
  })
  it('the man-at-arms is quicker with one hand only', () => {
    const walked = (s: Subclass, wpn: string) => { const w = duel(900, [sub(s)], wpn); play(w, () => ({ strafe: 1 }), idle, 1000); return w.f[0].x }
    expect(walked('Man-at-Arms', 'sword') / walked('Field Engineer', 'sword')).toBeCloseTo(1.1)
    expect(walked('Man-at-Arms', 'longsword') / walked('Field Engineer', 'longsword')).toBeCloseTo(1)
  })
  it('the ambusher hurts more from behind', () => {
    const hit = (s: Subclass) => {
      const w = duel(150, [sub(s)], 'short_sword')
      const log = play(w, at(0, 'overhead'), (_, w) => ({ dyaw: faceInput(w.f[1], w.f[0], Math.PI) }), 1500)
      return (log.find((e) => e.k === 'hit') as { damage: number }).damage
    }
    expect(hit('Ambusher') / hit('Raider')).toBeCloseTo(1.5, 1)
  })
})

describe('shields', () => {
  const block = (kit: Kit, mine = 'sword') => {
    const w = duel(170, [kit], mine, 'longsword')
    const log = play(w, () => ({ block: true }), at(0, 'overhead'), 1500)
    return { w, cost: (log.find((e) => e.k === 'stamina' && e.who === 0) as { amount: number }).amount }
  }
  it('make a block cheaper, more so the heavier they are, and wear out', () => {
    const none = block({}).cost
    let last = none
    for (const id of ['light', 'medium', 'heavy'] as const) {
      const { w, cost } = block({ shield: id })
      expect(cost).toBeCloseTo(none * shieldStats(id).stamina)
      expect(cost).toBeGreaterThan(last)
      last = cost
      expect(w.f[0].shield!.hp).toBe(shieldStats(id).hp - 50)
    }
  })
  it('stay on your back with a two-handed weapon', () => {
    const { w, cost } = block({ shield: 'heavy' }, 'longsword')
    expect(cost).toBeCloseTo(block({}, 'longsword').cost)
    expect(w.f[0].shield!.hp).toBe(shieldStats('heavy').hp)
  })
  it('break and stun you', () => {
    const w = duel(170, [{ shield: 'light' }], 'sword', 'longsword')
    w.f[0].shield!.hp = 20
    const log = play(w, () => ({ block: true }), at(0, 'overhead'), 1500)
    expect(has(log, 'shieldBreak', 0)).toBe(true)
    expect(log.some((e) => e.k === 'stunned' && e.who === 0 && e.cause === 'shield')).toBe(true)
    expect(w.f[0].shield).toBeNull()
  })
  it('do not stop a kick', () => {
    const log = play(duel(150, [{ shield: 'heavy' }], 'sword'), () => ({ block: true }), at(300, 'kick'), 1500)
    expect(log.some((e) => e.k === 'stunned' && e.who === 0 && e.cause === 'kick')).toBe(true)
  })
})

describe('feinting and heavies', () => {
  const swing = (hold: Script) => play(duel(), (t, w) => ({ presses: t === 0 ? [{ cmd: 'slash' }] : t === 480 ? [{ cmd: 'overhead' }] : [], ...hold(t, w) }), idle, 1700)
  it('a light can be feinted into a heavy', () => {
    const log = swing((t) => ({ hold: t > 480 }))
    expect(has(log, 'feint', 0)).toBe(true)
    expect(log.some((e) => e.k === 'hit' && e.who === 0 && e.move.type === 'overhead' && e.move.heavy)).toBe(true)
  })
  it('a charging heavy cannot be feinted, unless calibrated to', () => {
    const log = () => swing((t) => ({ hold: t < 480 }))
    expect(has(log(), 'feint', 0)).toBe(false)
    rules.heavyFeint = 1
    expect(has(log(), 'feint', 0)).toBe(true)
    rules.heavyFeint = 0
  })
})

describe('bouts and their recap', () => {
  const opts = (o: Partial<Options> = {}): Options => ({
    mode: 'decide', drill: DRILLS[0], style: STYLES[0], useStyle: true, untilDeath: true, loadout: LOADOUTS[0], enemyWeapon: 'longsword', enemyClass: 'Officer',
    length: 3, speed: 1, adapt: false, hints: 'off', limit: 0, autoFace: true, pauseReview: false, ...o,
  })
  const live = (block = false, forward = 0): Live => ({ input: { forward, strafe: 0, dyaw: 0, dpitch: 0, block, crouch: false }, holding: () => false })
  const decide = (s: Session, pick: (s: Session) => PlanId) => {
    for (let t = 0; t < 400000 && s.state !== 'review'; t += DT) {
      if (s.state === 'frozen') s.choose(pick(s))
      s.update(DT, live())
    }
  }
  const recapOf = (s: Session): Beat[] => {
    const g = buildBeats(s.log, s.tracker.s.exchanges)
    for (;;) { const r = g.next(); if (r.done) return r.value }
  }
  it.each([true, false])('Decide runs until someone is down (style: %s)', (useStyle) => {
    let heavies = 0
    for (let i = 0; i < 4; i++) {
      const s = new Session(opts({ useStyle }))
      decide(s, (s) => {
        if (s.choices.some((c) => c.id.endsWith(':heavy'))) heavies++
        const m = s.world.f[1].move
        return s.situation === 'incoming' && m && isStrike(m.type) ? `counter:${m.type}` : s.choices[0].id
      })
      expect(s.state).toBe('review')
      expect(s.world.f.some((f) => f.phase === 'down')).toBe(true)
    }
    expect(heavies).toBeGreaterThan(0)
  })
  it('a chosen heavy comes out heavy', () => {
    // One bout may end before the heavy gets a chance to charge.
    const events = Array.from({ length: 6 }, () => {
      const s = new Session(opts())
      decide(s, (s) => s.choices.find((c) => c.id === 'attack:slash:heavy')?.id ?? 'block')
      return s.log.events
    }).flat()
    expect(events.some((e) => e.k === 'windup' && e.who === 0 && e.move.heavy && e.move.type === 'slash')).toBe(true)
  })
  it('replays the fight exactly, even if you looked around while it was frozen', () => {
    const s = new Session(opts({ autoFace: false }))
    for (let t = 0; t < 400000 && s.state !== 'review'; t += DT) {
      if (s.state === 'frozen') { s.update(DT, { ...live(), input: { ...live().input, dyaw: 0.05 } }); s.choose(s.choices[t % s.choices.length].id) }
      s.update(DT, live())
    }
    const end = s.log.replay(0, Infinity).at(-1)!.w
    expect(end.f.map((f) => [f.hp, f.x, f.z, f.stamina])).toEqual(s.world.f.map((f) => [f.hp, f.x, f.z, f.stamina]))
  })
  it('accounts for every hit, and only points at moments that exist', () => {
    const cmds = ['slash', 'stab', 'jab', 'overhead', 'kick', 'special', 'knife'] as const
    for (let k = 0; k < 24; k++) {
      const s = new Session(opts({ mode: 'spar', style: STYLES[k % 4], loadout: LOADOUTS[k % LOADOUTS.length], enemyClass: 'random', enemyWeapon: 'random', farStart: k % 3 === 0 }))
      let n = 0
      for (let t = 0; t < 200000 && s.state !== 'review'; t += DT) {
        const [me, foe] = s.world.f
        if (foe.phase === 'idle' && ++n % 90 === 0) s.press({ cmd: cmds[(n / 90) % 7] }, 'x')
        s.update(DT, live(!!foe.move && n % 3 !== 0, Math.hypot(me.x - foe.x, me.z - foe.z) > 180 ? 1 : 0))
      }
      expect(s.state).toBe('review')
      const beats = recapOf(s)
      expect(beats.reduce((x, b) => x + b.taken, 0)).toBe(s.tracker.s.taken)
      expect(beats.reduce((x, b) => x + b.dealt, 0)).toBe(s.tracker.s.dealt)
      expect(beats.map((b) => b.n)).toEqual(beats.map((_, i) => i + 1))
      const sum = summarise(beats)
      for (const n of sum.fixes.flatMap((p) => p.beats)) expect(beats[n - 1]).toBeDefined()
    }
  }, 30000)
})

describe('difficulty', () => {
  it.each(STYLES.map((s) => [s.id, s] as const))('%s: every chance stays a chance, and each level defends more', (_, style) => {
    const ds = LEVELS.map((l) => defenceAt(style.defence, l))
    for (const d of ds) {
      for (const p of [d.block, d.counter, d.rally!, d.kickHeld!, d.holdKick ?? 0, d.fooled ?? 0, d.block + d.counter]) {
        expect(p).toBeGreaterThanOrEqual(0)
        expect(p).toBeLessThanOrEqual(1)
      }
    }
    for (let i = 1; i < ds.length; i++) {
      expect(ds[i].block + ds[i].counter).toBeGreaterThan(ds[i - 1].block + ds[i - 1].counter)
      expect(ds[i].reaction).toBeLessThan(ds[i - 1].reaction)
    }
  })
  it('a higher level does better against the same fighter', () => {
    const margin = LEVELS.map((level) => {
      let sum = 0
      for (const [k, style] of STYLES.entries()) for (let seed = 1; seed <= 40; seed++) {
        const r = { rng: seed * 77 + k }
        const line = (l: typeof level) => Array.from({ length: 60 }, () => attackAt(r, style.next(r), l))
        const w = makeWorld(['longsword'], ['longsword'], 260)
        const mine = makeBrain(line('normal'), STYLES[3].defence, seed + 900), theirs = makeBrain(line(level), defenceAt(style.defence, level), seed)
        while (w.t < 60000 && w.f.every((f) => f.phase !== 'down')) step(w, [think(w, mine, 0), think(w, theirs, 1)])
        sum += w.f[1].hp - w.f[0].hp
      }
      return Math.round(sum / 160)
    })
    for (let i = 1; i < margin.length; i++) expect(margin[i]).toBeGreaterThan(margin[i - 1])
  }, 30000)
})

describe('controls', () => {
  it('has the asked-for defaults, with no key doing two things', () => {
    expect(DEFAULT_BINDS.knife).toEqual(['KeyG', 'Mouse3'])
    expect(DEFAULT_BINDS.camera).toEqual(['Tab', 'KeyP'])
    const keys = ACTIONS.flatMap((a) => DEFAULT_BINDS[a]).filter(Boolean)
    expect(new Set(keys).size).toBe(keys.length)
  })
  it('keeps what you had changed, and never gives your key to a new default', () => {
    const b = mergeBinds(migrateBinds({ slash: 'Mouse0', knife: 'Mouse1', throw: 'KeyG', camera: 'KeyP', jab: 'KeyG', crouch: 'KeyC' }))
    expect(b.jab[0]).toBe('KeyG')
    expect(b.crouch[0]).toBe('KeyC')
    expect(b.knife).toEqual(['', 'Mouse3'])
    expect(b.camera).toEqual(['Tab', 'KeyP'])
  })
})
