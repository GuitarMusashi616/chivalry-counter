import { WEAPONS, type Weapon, type Strike } from './weapons'

export type Sort = 'name' | 'damage' | 'reach' | 'speed' | 'recovery'
export type Attack = Strike | 'throw'

export function stats(w: Weapon, attack: Attack, heavy: boolean) {
  const swing = attack === 'throw' ? undefined : w[attack]
  const t = swing ? swing[heavy ? 'heavy' : 'light'] : w.throw
  return {
    damage: t.damage,
    reach: swing?.range,
    speed: t.holding + t.windup,
    recovery: t.recovery,
  }
}

export function catalog(attack: Attack, heavy: boolean, sort: Sort) {
  return Object.values(WEAPONS).map(w => ({
    w, values: stats(w, attack, heavy), throwOnly: !w.slash && attack !== 'throw',
  })).sort((a, b) => {
    // Keep the throwing knife visible without ranking it as a melee attack.
    const group = Number(a.throwOnly) - Number(b.throwOnly)
    const delta = sort === 'name' ? 0 : (a.values[sort] ?? 0) - (b.values[sort] ?? 0)
    return group || (sort === 'damage' || sort === 'reach' ? -delta : delta) || a.w.name.localeCompare(b.w.name)
  })
}
