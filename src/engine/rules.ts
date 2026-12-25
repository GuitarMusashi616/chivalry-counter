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
  jabStopsHeavy: r('Jab stops a heavy before its release (1 yes, 0 no)', 1, '', 'wiki', 'The wiki says a jab interrupts an attack that is still in its windup, and lists no exception for heavies. Once the heavy has released, the jab hurts but does not stop it.'),
  heavyHoldMs: r('Hold the button this long for a heavy', 200, 'ms', 'estimate', 'A shorter left click during an overhead or stab feints into a slash instead.'),
  knifeWindup: r('Off-hand knife windup', 300, 'ms', 'game', 'The table has a "QuickThrow" row with this windup and no hold. That it is the off-hand throw is my reading.'),
  initiativeMs: r('Follow-up window after landing a hit', 1100, 'ms', 'estimate', 'Counted from the hit. A follow-up skips the 350 ms hold and only waits for the combo time in the game data.'),
  hitStun: r('Stagger when hit', 400, 'ms', 'estimate', 'Short enough that a quick jab can answer a hit, as the footage shows. The attacker still goes first through the follow-up.'),
  dodgeCooldown: r('Dodge cooldown', 1000, 'ms', 'game'),
  dodgeMs: r('Dodge duration', 350, 'ms', 'estimate'),
  dodgeDistance: r('Dodge distance', 200, 'cm', 'estimate'),
  dodgeCost: r('Dodge stamina', 15, '', 'estimate'),
  feintCost: r('Feint stamina', 10, '', 'estimate'),
  comboCost: r('Combo stamina', 8, '', 'estimate'),
  counterCost: r('Stamina to start a counter', 8, '', 'video', 'The bar drops 14 px (100-stamina class) or 18 px (80-stamina class) of 174 as each counter starts: about 8 either way. Lost if the counter catches nothing.'),
  counterRefund: r('Stamina returned when a counter catches', 8, '', 'video', 'The same amount comes straight back on "Counter success".'),
  hitGain: r('Stamina gained when your swing connects', 8, '', 'video', 'Seen on hits, and also when the swing is blocked or countered. This is what puts a good counter ahead of where it started.'),
  blockDrain: r('Stamina drained by holding block', 8, '/s', 'video', 'Steady falls run at about 14 px a second on 100-stamina classes and 16 to 18 on 80-stamina ones, of 174. The button is not visible, so that these are held blocks is inferred.'),
  blockRaise: r('Stamina to raise a block', 3, '', 'estimate', 'The wiki says raising block costs stamina, without a figure.'),
  staminaRegen: r('Stamina regeneration', 7, '/s', 'video', 'Median rise of the on-screen stamina bar.'),
  heavyFeint: r('A heavy can be feinted (1 yes, 0 no)', 0, '', 'estimate', 'Sources disagree. A player guide says a heavy is committed and cannot be feinted. The developers write that you can feint between normal and heavy attacks, which may mean only into a heavy. Check it in game.'),
  kickHoldFresh: r('Keeps blocking into a kick: block just raised', 35, '%', 'estimate', 'A kick takes about half a second and cannot be cancelled, so an alert player lets go and swings through it. Drives both the opponent and the advice.'),
  kickHoldLong: r('Keeps blocking into a kick: block up a while', 70, '%', 'estimate', 'The same, once the block has been up for 0.6 s.'),
  sprintMs: r('Running forward before you count as running', 1800, 'ms', 'estimate', 'You say a few seconds. The second chevron at the crosshair marks it.'),
  sprintSpeed: r('Speed at a full run, against walking', 135, '%', 'estimate'),
  leapDistance: r('Leaping strike distance', 380, 'cm', 'estimate'),
  chargeWindup: r('Sprint charge windup', 300, 'ms', 'estimate', 'The game table has its damage and stamina cost but no timings.'),
  chargeMs: r('Sprint charge duration', 900, 'ms', 'estimate'),
  chargeRecovery: r('Sprint charge recovery', 900, 'ms', 'estimate'),
  tackleWindup: r('Tackle windup', 200, 'ms', 'estimate'),
  tackleMs: r('Tackle duration', 550, 'ms', 'estimate'),
  tackleRecovery: r('Tackle recovery', 1400, 'ms', 'game'),
  tackleCost: r('Tackle stamina', 30, '', 'game'),
  tackleStun: r('Time on the ground after a tackle', 1700, 'ms', 'estimate'),
  crouchMs: r('Time to crouch', 180, 'ms', 'estimate'),
  matrixMs: r('Time to lean back while crouching', 80, 'ms', 'estimate', 'Crouch and back together. Close to instant, as you describe it.'),
  crouchCost: r('Crouch stamina', 3, '', 'estimate', 'Patch 2.1 made crouching cost stamina and pause its recovery. The amount is not given.'),
  jumpMs: r('Time in the air', 550, 'ms', 'estimate'),
  jumpHeight: r('Jump height', 60, 'cm', 'estimate'),
  jumpCost: r('Jump stamina', 8, '', 'estimate'),
  shieldLightHp: r('Light shield durability', 180, 'damage', 'estimate', 'Nobody publishes these. One player reports about four hits, and heavier shields last longer. Each block takes the damage it stopped.'),
  shieldMediumHp: r('Medium shield durability', 280, 'damage', 'estimate'),
  shieldHeavyHp: r('Heavy shield durability', 420, 'damage', 'estimate'),
  shieldLightCost: r('Light shield: block stamina you still pay', 70, '%', 'estimate', 'The developers say a shield uses much less stamina than a weapon, without a figure.'),
  shieldMediumCost: r('Medium shield: block stamina you still pay', 55, '%', 'estimate'),
  shieldHeavyCost: r('Heavy shield: block stamina you still pay', 40, '%', 'estimate'),
  shieldAngle: r('Extra coverage with a shield', 15, '°', 'estimate'),
  shieldBreakStun: r('Stun when your shield breaks', 1000, 'ms', 'estimate'),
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
