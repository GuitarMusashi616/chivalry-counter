// Every number the simulation uses that is not a per-weapon timing.
// `source` says how far to trust it, and the Calibration screen shows it:
//   game     - read from the game's own ability table
//   wiki     - stated by the Chivalry II wiki
//   player   - confirmed from play
//   video    - measured from, or stated in, 60 fps footage
//   estimate - a placeholder until measured from footage

export type Source = 'game' | 'wiki' | 'player' | 'video' | 'estimate'
export interface Rule {
  label: string
  value: number
  unit: string
  source: Source
  note?: string
}

const r = (label: string, value: number, unit: string, source: Source, note?: string): Rule => ({
  label,
  value,
  unit,
  source,
  note,
})

export const RULE_DEFS = {
  riposteWindow: r('Riposte window after a block', 500, 'ms', 'wiki'),
  guardMs: r('Riposte / counter protection', 500, 'ms', 'wiki', 'Counted from the start of the swing. Front only. In footage the on-screen indicator lasts about 550 ms.'),
  feintLead: r('Hold time after a feint', 175, 'ms', 'game', 'The table lists 0.175 s as "Feint". That it replaces the 350 ms hold is my reading.'),
  blockedMs: r('Recovery when your attack is blocked', 750, 'ms', 'game'),
  blockedGuardMs: r('Time before a blocked attacker can block', 300, 'ms', 'estimate', 'A riposte can be blocked in the real game, so this must be shorter than the full recovery.'),
  jabWindup: r('Jab windup', 300, 'ms', 'game'),
  jabRelease: r('Jab release', 250, 'ms', 'game'),
  jabRecovery: r('Jab recovery', 700, 'ms', 'game'),
  jabCooldown: r('Jab cooldown', 1200, 'ms', 'game'),
  jabCost: r('Jab stamina', 10, '', 'game'),
  jabRange: r('Jab reach', 165, 'cm', 'estimate'),
  jabStun: r('Stun when a jab interrupts', 700, 'ms', 'estimate'),
  kickWindup: r('Kick windup', 450, 'ms', 'game'),
  kickRelease: r('Kick release', 200, 'ms', 'estimate', 'Not listed in the table.'),
  kickRecovery: r('Kick recovery', 900, 'ms', 'game'),
  kickCooldown: r('Kick cooldown', 1500, 'ms', 'game'),
  kickCost: r('Kick stamina', 10, '', 'game'),
  kickRange: r('Kick reach', 185, 'cm', 'estimate'),
  kickStun: r('Stun when a kick hits a held block', 1300, 'ms', 'estimate', 'That it stuns only a held block, never a riposte or counter, is confirmed from play. The length is not.'),
  hitStun: r('Stagger when hit', 650, 'ms', 'estimate', 'Long enough that landing a hit gives you the next turn, as the footage describes.'),
  dodgeCooldown: r('Dodge cooldown', 1000, 'ms', 'game'),
  dodgeMs: r('Dodge duration', 350, 'ms', 'estimate'),
  dodgeDistance: r('Dodge distance', 200, 'cm', 'estimate'),
  dodgeCost: r('Dodge stamina', 15, '', 'estimate'),
  feintCost: r('Feint stamina', 10, '', 'estimate'),
  comboCost: r('Combo stamina', 8, '', 'estimate'),
  counterRefund: r('Stamina returned by a counter', 10, '', 'estimate', 'Players report a refund; no figure found.'),
  blockDrain: r('Stamina drained by holding block', 10, '/s', 'video', 'Steady falls in the on-screen stamina bar run at about 10% a second. The button itself is not visible, so that they are held blocks is inferred.'),
  blockRaise: r('Stamina to raise a block', 3, '', 'estimate', 'The wiki says raising block costs stamina, without a figure.'),
  staminaRegen: r('Stamina regeneration', 7, '/s', 'video', 'Median rise of the on-screen stamina bar.'),
  slashArc: r('Slash arc, each side of centre', 110, '°', 'estimate'),
  overheadStart: r('Overhead start angle', 120, '°', 'estimate'),
  overheadEnd: r('Overhead end angle', -50, '°', 'estimate'),
  guardAngle: r('Block coverage around where you look', 60, '°', 'estimate', 'Applies to blocks, ripostes and counters, up and down as well as sideways.'),
  turnCap: r('Turn speed limit while swinging', 360, '°/s', 'estimate', 'Footage shows a full spin during a swing in a little over a second. The table has per-weapon limits, in unknown units.'),
  walkSpeed: r('Walk speed', 300, 'cm/s', 'estimate'),
  throwSpeed: r('Thrown knife speed', 2600, 'cm/s', 'estimate'),
} satisfies Record<string, Rule>

export type RuleKey = keyof typeof RULE_DEFS
export const RULE_KEYS = Object.keys(RULE_DEFS) as RuleKey[]

/** Live values. Mutated only by the Calibration screen. */
export const rules = Object.fromEntries(RULE_KEYS.map((k) => [k, RULE_DEFS[k].value])) as Record<RuleKey, number>

const STORE = 'cc.rules'
export function loadRules() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}')
    for (const k of RULE_KEYS) if (Number.isFinite(saved[k])) rules[k] = saved[k]
  } catch {
    /* storage unavailable: defaults stand */
  }
}
export function setRule(k: RuleKey, v: number) {
  rules[k] = v
  const changed = Object.fromEntries(RULE_KEYS.filter((x) => rules[x] !== RULE_DEFS[x].value).map((x) => [x, rules[x]]))
  try {
    localStorage.setItem(STORE, JSON.stringify(changed))
  } catch {
    /* storage unavailable */
  }
}
