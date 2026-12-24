// Class stats, from the same community dataset as the weapons (src/all_targets.ts)
// and the Chivalry II wiki, which agree with each other.
import type { Weapon } from './weapons'

export type ClassId = 'vanguard' | 'footman' | 'knight'
export interface ClassStats {
  name: string
  hp: number
  stamina: number
  /** Multiplies walk speed: the game's speed stat over 100. */
  speed: number
  /** Damage taken from axes and from maces, as multipliers. */
  chop: number
  blunt: number
}
export const CLASSES: Record<ClassId, ClassStats> = {
  vanguard: { name: 'Vanguard', hp: 130, stamina: 100, speed: 1.2, chop: 1, blunt: 1 },
  footman: { name: 'Footman', hp: 150, stamina: 80, speed: 1, chop: 1.175, blunt: 1.35 },
  knight: { name: 'Knight', hp: 175, stamina: 80, speed: 0.8, chop: 1.25, blunt: 1.5 },
}
export const CLASS_IDS = Object.keys(CLASSES) as ClassId[]
/** Lessons and tests that do not care about class. */
export const PLAIN: ClassStats = { name: '', hp: 150, stamina: 100, speed: 1, chop: 1, blunt: 1 }
export const statsOf = (id: ClassId | null) => (id ? CLASSES[id] : PLAIN)

export const damageTo = (id: ClassId | null, base: number, type: Weapon['damageType']) => {
  const s = statsOf(id)
  return Math.round(base * (type === 'Blunt' ? s.blunt : type === 'Chop' ? s.chop : 1))
}
