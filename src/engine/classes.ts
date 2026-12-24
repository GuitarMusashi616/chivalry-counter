// Class stats, from the same community dataset as the weapons (src/all_targets.ts)
// and the Chivalry II wiki, which agree with each other. Subclass traits come
// from the wikis and class guides listed in the README.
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

export type Subclass =
  | 'Officer' | 'Guardian' | 'Crusader' | 'Poleman' | 'Man-at-Arms' | 'Field Engineer' | 'Ambusher' | 'Devastator' | 'Raider'
export type RunSpecial = 'leap' | 'charge'
/** What each class does with Q while running. Knights have only the ordinary special. */
export const RUN_SPECIAL: Record<ClassId, RunSpecial | null> = { vanguard: 'leap', footman: 'charge', knight: null }

export interface Perk {
  text: string
  /** Does the trainer act on it, or is it only here for reference? */
  live: boolean
}
export interface Traits {
  cls: ClassId
  blurb: string
  perks: Perk[]
  item: string
  tackle?: boolean
  /** Multiplies the dodge cooldown. */
  dodge?: number
  /** Multiplies speed with a one-handed weapon. */
  oneHandSpeed?: number
  /** Multiplies leap and sprint charge damage. */
  sprintDamage?: number
  /** Multiplies melee damage from behind, and thrown damage to the head. */
  behind?: number
  headshot?: number
}
const on = (text: string): Perk => ({ text, live: true })
const off = (text: string): Perk => ({ text, live: false })
const knight = { cls: 'knight', tackle: true, dodge: 1.5 } as const
const knightPerks = [on('Tackle: F while running knocks an unguarded opponent down'), on('Dodge takes 50% longer to come back'), off('Unbreakable: damage taken charges the special item')]
const ranged = off('Weak to ranged attacks')
const leap = on('Leaping strike: Q while running')
const charge = on('Sprint charge: Q while running')

export const SUBCLASSES: Record<Subclass, Traits> = {
  Officer: { ...knight, blurb: 'Mixes melee, throwing knives and support.', item: 'Trumpet: nearby allies regain health faster for a while', perks: knightPerks },
  Guardian: { ...knight, blurb: 'The hardest to shift: a heavy shield and a one-handed weapon.', item: 'Banner: heals allies around it', perks: [on('Carries the heavy shield'), ...knightPerks] },
  Crusader: { ...knight, blurb: 'A knight with the biggest offensive loadout.', item: 'Oil pot: sets the ground or a target alight', perks: knightPerks },
  Poleman: { cls: 'footman', tackle: true, sprintDamage: 1.25, blurb: 'Reach and momentum: the most dangerous at a run.', item: 'Bandage kit: heals you or an ally', perks: [on('25% more damage with running attacks'), on('Tackle: F while running'), charge, ranged] },
  'Man-at-Arms': { cls: 'footman', oneHandSpeed: 1.1, dodge: 0.5, blurb: 'Fast feet, a one-handed weapon and a shield.', item: 'Bandage kit: heals you or an ally', perks: [on('10% faster with a one-handed weapon'), on('Dodge comes back in half the time'), on('Carries the medium shield'), charge] },
  'Field Engineer': { cls: 'footman', blurb: 'Builds and breaks. In a duel, a footman with a hammer.', item: 'Bandage kit: heals you or an ally', perks: [charge, off('Double damage to structures'), off('Reviving an ally restores 25% of your health')] },
  Ambusher: { cls: 'vanguard', behind: 1.5, headshot: 1.25, blurb: 'Light, quick, and brutal from behind.', item: 'Bandage kit or quiver: sources disagree', perks: [on('50% more damage from behind (an older wiki page says 35%)'), on('25% more damage with a thrown knife to the head'), leap, ranged] },
  Devastator: { cls: 'vanguard', blurb: 'The largest weapons on the fastest class.', item: 'Oil pot: sets the ground or a target alight', perks: [off('Large weapons do not slow you down (the trainer slows nobody for their weapon)'), leap, ranged] },
  Raider: { cls: 'vanguard', blurb: 'Two full-size weapons, so one is always free to throw.', item: 'Trumpet: nearby allies regain health faster for a while', perks: [on('Two primary weapons'), leap, ranged] },
}
export const SUBCLASS_IDS = Object.keys(SUBCLASSES) as Subclass[]
const NONE: Partial<Traits> = {}
export const traitsOf = (sub: Subclass | null): Partial<Traits> => (sub ? SUBCLASSES[sub] : NONE)

/** A class or a subclass, as picked in the menu. */
export const resolveClass = (id: ClassId | Subclass): { cls: ClassId; subclass?: Subclass } =>
  id in SUBCLASSES ? { cls: SUBCLASSES[id as Subclass].cls, subclass: id as Subclass } : { cls: id as ClassId }
