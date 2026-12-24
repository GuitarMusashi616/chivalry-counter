import data from '../data/weapons.json'
import { rules } from './rules'
import type { ClassId } from './classes'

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
  cls: ClassId
  weapons: string[]
  /** Thrown from the free hand whenever a one-handed weapon is out. */
  offhand?: { id: string; count: number }
}
const knives = (count: number) => ({ id: 'throwing_knife', count })
export const LOADOUTS: Loadout[] = [
  { id: 'officer', name: 'Officer: longsword', cls: 'knight', weapons: ['longsword', 'mace'], offhand: knives(4) },
  { id: 'officer-hm', name: 'Officer: heavy mace', cls: 'knight', weapons: ['heavy_mace', 'mace'], offhand: knives(4) },
  { id: 'ambusher', name: 'Ambusher: short sword', cls: 'vanguard', weapons: ['short_sword'], offhand: knives(7) },
  { id: 'crusader-m', name: 'Crusader: messer', cls: 'knight', weapons: ['messer'] },
  { id: 'crusader-x', name: "Crusader: executioner's axe", cls: 'knight', weapons: ['executioners_axe'] },
  { id: 'raider', name: 'Raider: two dane axes', cls: 'vanguard', weapons: ['dane_axe', 'dane_axe'] },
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

/** A knife from the free hand: no hold phase, and the main weapon stays out. */
export const offhandTiming = (id: string): Timing => ({ ...WEAPONS[id].throw, holding: 0, windup: rules.knifeWindup })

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
