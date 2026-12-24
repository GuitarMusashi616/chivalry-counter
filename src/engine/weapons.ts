import data from '../data/weapons.json'
import { rules } from './rules'

export type Strike = 'slash' | 'overhead' | 'stab'
export type MoveType = Strike | 'jab' | 'kick' | 'special' | 'throw'
export const STRIKES: Strike[] = ['slash', 'overhead', 'stab']
export const isStrike = (m: MoveType): m is Strike => m === 'slash' || m === 'overhead' || m === 'stab'

export interface Timing {
  holding: number
  windup: number
  release: number
  recovery: number
  combo: number
  riposte: number
  thwack: number
  damage: number
  staminaDamage: number
  staminaCost: number
}
export interface Swing {
  range: number
  altRange: number
  light: Timing
  heavy: Timing
}
export interface Weapon {
  id: string
  name: string
  damageType: string
  twoHanded: boolean
  slash?: Swing
  overhead?: Swing
  stab?: Swing
  special?: Timing
  throw: Timing
}

export const WEAPONS = data.weapons as unknown as Record<string, Weapon>
export const DATA_COMMIT = data.commit
export const MELEE_IDS = Object.keys(WEAPONS).filter((id) => WEAPONS[id].slash)

export interface Loadout {
  id: string
  name: string
  weapons: string[]
}
export const LOADOUTS: Loadout[] = [
  { id: 'officer', name: 'Officer: longsword', weapons: ['longsword', 'mace', 'throwing_knife'] },
  { id: 'officer-hm', name: 'Officer: heavy mace', weapons: ['heavy_mace', 'mace', 'throwing_knife'] },
  { id: 'ambusher', name: 'Ambusher: short sword', weapons: ['short_sword', 'throwing_knife'] },
  { id: 'crusader-m', name: 'Crusader: messer', weapons: ['messer'] },
  { id: 'crusader-x', name: "Crusader: executioner's axe", weapons: ['executioners_axe'] },
  { id: 'raider', name: 'Raider: two dane axes', weapons: ['dane_axe', 'dane_axe'] },
]

/** Timings for any move. Jab and kick come from the shared defaults and have no hold phase. */
export function timingOf(weapon: Weapon, type: MoveType, heavy = false): Timing {
  if (type === 'jab')
    return {
      holding: 0, windup: rules.jabWindup, release: rules.jabRelease, recovery: rules.jabRecovery,
      combo: 150, riposte: rules.jabWindup, thwack: 600, damage: 10, staminaDamage: 5, staminaCost: rules.jabCost,
    }
  if (type === 'kick')
    return {
      holding: 0, windup: rules.kickWindup, release: rules.kickRelease, recovery: rules.kickRecovery,
      combo: 100, riposte: rules.kickWindup, thwack: 900, damage: 5, staminaDamage: 0, staminaCost: rules.kickCost,
    }
  if (type === 'throw') return weapon.throw
  if (type === 'special') return weapon.special ?? weapon.throw
  const s = weapon[type]
  return s ? s[heavy ? 'heavy' : 'light'] : weapon.throw
}

export function rangeOf(weapon: Weapon, type: MoveType, alt = false): number {
  if (type === 'jab') return rules.jabRange
  if (type === 'kick') return rules.kickRange
  const s = weapon[isStrike(type) ? type : 'overhead']
  return s ? (alt ? s.altRange : s.range) : 0
}

/** Quickest strike to land from a riposte. */
export function fastestStrike(weapon: Weapon): Strike {
  const cost = (s: Strike) => {
    const t = timingOf(weapon, s)
    return t.riposte + t.release * CONTACT[s]
  }
  return [...STRIKES].sort((a, b) => cost(a) - cost(b))[0]
}

/** Typical fraction of the release phase at which a centred swing touches its target. */
export const CONTACT: Record<MoveType, number> = {
  slash: 0.44, overhead: 0.62, stab: 0.25, jab: 0.3, kick: 0.3, special: 0.6, throw: 0,
}
