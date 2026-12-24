import { describe, expect, it } from 'vitest'
import { catalog, stats } from '../src/engine/armory'
import { CLASS_OF, LOADOUTS, WEAPONS } from '../src/engine/weapons'
import { makeWorld, noInput, step } from '../src/engine/sim'

describe('Armory', () => {
  it('covers every weapon and all nine subclasses', () => {
    const weapons = new Set(LOADOUTS.flatMap(l => l.offhand ? [...l.weapons, l.offhand.id] : l.weapons))
    expect(new Set(catalog('slash', false, 'name').map(e => e.w.id))).toEqual(weapons)
    expect(new Set(LOADOUTS.map(l => l.subclass))).toEqual(new Set(Object.keys(CLASS_OF)))
    expect(CLASS_OF.Officer).toBe('knight')
    expect(CLASS_OF.Ambusher).toBe('vanguard')
    expect(CLASS_OF.Poleman).toBe('footman')
  })

  it('keeps the selected armor when an officer switches to a mace', () => {
    const world = makeWorld(['longsword', 'mace'], ['polehammer'], 260, [{ cls: 'knight' }, { cls: 'footman' }])
    step(world, [{ ...noInput(), presses: [{ cmd: 'swap', slot: 1 }] }, noInput()])
    expect(world.f[0].slot).toBe(1)
    expect(world.f.map(f => f.cls)).toEqual(['knight', 'footman'])
  })

  it('reports base damage and full startup for the selected swing', () => {
    expect(stats(WEAPONS.longsword, 'slash', false)).toEqual({
      damage: 40, reach: 196, speed: 575, recovery: 800,
    })
    expect(stats(WEAPONS.greatsword, 'stab', true)).toMatchObject({ damage: 70, speed: 950 })
  })

  it('ranks longer and faster weapons first and separates thrown attacks', () => {
    const melee = catalog('slash', false, 'reach')
    expect(melee[0].w.id).toBe('greatsword')
    expect(melee.at(-1)?.throwOnly).toBe(true)
    const throws = catalog('throw', false, 'speed')
    expect(throws[0].w.id).toBe('throwing_knife')
    expect(throws.every(entry => entry.values.reach === undefined)).toBe(true)
    for (const sort of ['speed', 'damage', 'recovery', 'reach'] as const) {
      const values = catalog('overhead', true, sort).filter(e => !e.throwOnly).map(e => e.values[sort]!)
      expect(values).toEqual([...values].sort((a, b) => sort === 'speed' || sort === 'recovery' ? a-b : b-a))
    }
  })
})
