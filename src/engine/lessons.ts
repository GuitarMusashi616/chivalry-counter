// Each lesson plays a scripted exchange through the real simulation, so the
// timeline you scrub is produced by the same rules you practise against.
import { cloneWorld, faceInput, makeWorld, noInput, step, DT, type Kit, type Press, type SimEvent, type World } from './sim'

export interface Cue {
  t: number
  who: 0 | 1
  press?: Press['cmd']
  alt?: boolean
  block?: boolean
  hold?: boolean
  crouch?: boolean
  forward?: number
  /** Look this many degrees left of the opponent. */
  look?: number
  /** Look this many degrees up. */
  lookUp?: number
}
export interface Lesson {
  id: string
  title: string
  body: string[]
  keys: string
  cues: Cue[]
  length: number
  gap?: number
  weapons?: [string[], string[]]
  kits?: [Kit?, Kit?]
  /** Events the demo must produce; checked by the tests. */
  expect: [SimEvent['k'], 0 | 1][]
}
export interface Frame { w: World; events: SimEvent[] }

const YOU = 0, THEM = 1

export const LESSONS: Lesson[] = [
  {
    id: 'phases', title: 'How an attack works', keys: 'Left click / wheel down / wheel up',
    body: [
      'Every weapon swing has four parts. Hold: the weapon is drawn back, always 350 ms. Windup: it is committed to a type but cannot hit yet. Release: the blade is live. Recovery: you can do nothing else.',
      'The type shows during the hold and windup. That is your reading time: about half a second with a longsword, less with a short sword.',
      'Slash comes across, overhead comes down, stab comes straight in. The swing hits when the weapon actually reaches you, so turning into or away from your swing makes it land sooner or later.',
    ],
    cues: [{ t: 200, who: THEM, press: 'slash' }], length: 2400, expect: [['hit', 1]],
  },
  {
    id: 'heavy', title: 'Lights and heavies', keys: 'Hold left click, whichever attack you started',
    body: [
      'Keep the button held and the attack becomes a heavy: about a quarter of a second slower, with more damage.',
      'For an overhead or a stab, start it with the wheel and then hold left click. A quick click instead of a hold feints into a slash.',
      'You can feint a light into a heavy: switch type, then hold. Whether you can feint back out of a swing that is already charging is disputed, so here you cannot. Settings > Calibration changes that.',
      'The opening looks identical, which is the point. If you answer a heavy on light timing, your counter protection runs out before the hit arrives.',
    ],
    cues: [{ t: 200, who: THEM, press: 'overhead' }, { t: 200, who: THEM, hold: true }], length: 2600, expect: [['hit', 1]],
  },
  {
    id: 'block', title: 'Block', keys: 'Right mouse, held',
    body: [
      'Holding block stops any slash, overhead or stab from the front, whatever its type. It drains stamina while held, and each hit you block takes a bite as big as the weapon is heavy.',
      'Its weaknesses are kicks, attacks from the side, and running out of stamina.',
    ],
    cues: [{ t: 200, who: THEM, press: 'slash' }, { t: 600, who: YOU, block: true }, { t: 1400, who: YOU, block: false }],
    length: 2000, expect: [['blocked', 1]],
  },
  {
    id: 'riposte', title: 'Riposte', keys: 'Block, then any attack within half a second',
    body: [
      'After your block stops a hit, attack within 0.5 s. It can be any type: you do not have to match theirs.',
      'For about half a second from the start of the riposte you are protected from the front, against anything. A kick does not stun you during it.',
      'Many weapons also wind up faster on a riposte than on any other attack. The price is the stamina the block took.',
      'Use a riposte whenever you were not sure what was coming.',
    ],
    cues: [
      { t: 200, who: THEM, press: 'overhead' }, { t: 600, who: YOU, block: true },
      { t: 1130, who: YOU, press: 'stab' }, { t: 1150, who: YOU, block: false },
    ],
    length: 2600, expect: [['blocked', 1], ['hit', 0]],
  },
  {
    id: 'counter', title: 'Counter', keys: 'Hold block, then the same attack type just before impact',
    body: [
      'From block, throw the same type that is coming at you: slash for slash, overhead for overhead, stab for stab. Alternate side and heavy do not matter.',
      'Your protection lasts about 0.5 s from the press, so too early fails, and so does the wrong type. Press once their swing is clearly on its way.',
      'Starting a counter costs 8 stamina. Catch the attack and you get it straight back, plus 8 more when your own swing connects, even if they block it. Miss the counter and the 8 is gone.',
      'A block never pays you back, so if you keep running out of stamina, counter more. A kick cannot stun you during a counter.',
    ],
    cues: [
      { t: 200, who: THEM, press: 'slash' }, { t: 500, who: YOU, block: true },
      { t: 800, who: YOU, press: 'slash' }, { t: 820, who: YOU, block: false },
    ],
    length: 2400, expect: [['countered', 1], ['hit', 0]],
  },
  {
    id: 'rally', title: 'Counter their counter', keys: 'Block again, then match the new swing',
    body: [
      'A counter or riposte is still an attack, so it can be blocked, riposted or countered like any other. Two good players can trade counters for a long time.',
      'When yours is stopped you cannot swing, but your block comes back in about a third of a second, just before their answer lands. Raise it and match the type they are throwing, which is normally the one you just threw.',
      'Each counter that catches pays for itself, so whoever only blocks and ripostes runs out of stamina first. To break the rhythm, feint your counter to another type, or drag it so their protection runs out.',
    ],
    cues: [
      { t: 200, who: THEM, press: 'stab' }, { t: 480, who: YOU, block: true }, { t: 700, who: YOU, press: 'stab' }, { t: 720, who: YOU, block: false },
      { t: 1100, who: THEM, block: true }, { t: 1240, who: THEM, press: 'stab' }, { t: 1260, who: THEM, block: false },
      { t: 1600, who: YOU, block: true }, { t: 1760, who: YOU, press: 'stab' }, { t: 1780, who: YOU, block: false },
    ],
    length: 3000, expect: [['countered', 1], ['countered', 0], ['countered', 1], ['hit', 0]],
  },
  {
    id: 'early', title: 'Why counters fail', keys: 'The same input, pressed too soon',
    body: [
      'The type is right here, but the press comes at the start of a heavy. The protection has gone by the time the hit arrives.',
      'If you catch yourself pressing on the first movement, wait for the arm to start coming forward.',
    ],
    cues: [
      { t: 200, who: THEM, press: 'slash' }, { t: 200, who: THEM, hold: true }, { t: 250, who: YOU, block: true },
      { t: 580, who: YOU, press: 'slash' }, { t: 600, who: YOU, block: false },
    ],
    length: 2400, expect: [['hit', 1]],
  },
  {
    id: 'feint', title: 'Feint', keys: 'Another attack during your windup, or V to cancel',
    body: [
      'Until your swing is released you can switch it to another type once. It costs stamina, and the new attack comes out sooner than a fresh one.',
      'This beats a counter: they matched the slash, and an overhead arrived.',
    ],
    cues: [
      { t: 200, who: YOU, press: 'slash' }, { t: 300, who: THEM, block: true },
      { t: 740, who: THEM, press: 'slash' }, { t: 760, who: THEM, block: false }, { t: 750, who: YOU, press: 'overhead' },
    ],
    length: 2400, expect: [['feint', 0], ['hit', 0]],
  },
  {
    id: 'counterfeint', title: 'Feint your counter', keys: 'Press the new type',
    body: [
      'If they feint after you have started a counter, you can feint too. Your counter re-aims at the new type.',
      'You only get one switch, and so do they, so the second type is always real.',
    ],
    cues: [
      { t: 200, who: THEM, press: 'slash' }, { t: 400, who: YOU, block: true },
      { t: 640, who: YOU, press: 'slash' }, { t: 660, who: YOU, block: false },
      { t: 700, who: THEM, press: 'overhead' }, { t: 930, who: YOU, press: 'overhead' },
    ],
    length: 2600, expect: [['feint', 1], ['feint', 0], ['countered', 1]],
  },
  {
    id: 'kick', title: 'Kick a held block', keys: 'F, or feint an attack into F',
    body: [
      'A kick goes through a held block and stuns. Show a slash, wait for the block to come up, feint into the kick, then take the free hit.',
      'It is a gamble. A kick takes 450 ms, cannot be cancelled, and leaves you open for 900 ms. Someone who has only just raised their block will usually let go and swing through it.',
      'So save it for people who sit behind their block. Against everyone else, feint to another attack or cancel.',
    ],
    cues: [
      { t: 200, who: YOU, press: 'slash' }, { t: 420, who: THEM, block: true }, { t: 620, who: YOU, press: 'kick' },
      { t: 1320, who: YOU, press: 'overhead' }, { t: 1500, who: THEM, block: false },
    ],
    length: 3000, gap: 180, expect: [['stunned', 1], ['hit', 0]],
  },
  {
    id: 'kickfail', title: 'When a kick does nothing', keys: 'Kick against a counter or riposte',
    body: [
      'A kick only stuns someone holding block. Against someone who is riposting or countering it does 5 damage, and their swing carries on into you.',
      'So kick the player who sits behind a block, not the one who answers every attack.',
    ],
    cues: [
      { t: 200, who: YOU, press: 'slash' }, { t: 400, who: THEM, block: true }, { t: 640, who: THEM, press: 'slash' },
      { t: 660, who: THEM, block: false }, { t: 720, who: YOU, press: 'kick' },
    ],
    length: 2600, gap: 180, expect: [['feint', 0], ['hit', 0], ['hit', 1]],
  },
  {
    id: 'jab', title: 'Jab', keys: 'R',
    body: [
      'A jab has no hold phase: 300 ms and it is out. If it lands before their swing does, it stops the attack. That goes for heavies too, but once a heavy has released, a jab no longer stops it.',
      'It is short-ranged and does 10 damage. Use it after a miss, or right after you are hit, when they are about to chain another swing.',
      'A blocked jab hands them the turn, so do not make it a habit after every hit.',
    ],
    cues: [{ t: 200, who: THEM, press: 'overhead' }, { t: 420, who: YOU, press: 'jab' }],
    length: 2000, gap: 150, expect: [['interrupted', 1]],
  },
  {
    id: 'accel', title: 'Accel', keys: 'Turn into the swing, or look down on an overhead',
    body: [
      'The blade is live for its whole arc, so it hits when it reaches them. Turn in the direction that brings the blade round sooner and it lands early.',
      'Slow weapons depend on this, especially against someone who likes to swing out of turn.',
    ],
    cues: [{ t: 200, who: YOU, press: 'slash' }, { t: 600, who: YOU, look: 60 }, { t: 1100, who: YOU, look: 0 }],
    length: 2200, expect: [['hit', 0]],
  },
  {
    id: 'drag', title: 'Drag', keys: 'Look away from the swing, or up on an overhead',
    body: [
      'Start the swing looking straight at them, then turn away at the last moment. The blade takes longer to arrive, and their counter runs out before it does.',
      'It works best after a few quick attacks have set their rhythm. When you face one, wait for the weapon itself.',
    ],
    cues: [
      { t: 200, who: YOU, press: 'slash' }, { t: 200, who: YOU, hold: true }, { t: 780, who: YOU, look: -60 },
      { t: 300, who: THEM, block: true }, { t: 700, who: THEM, press: 'slash' }, { t: 720, who: THEM, block: false }, { t: 1700, who: YOU, look: 0 },
    ],
    length: 2600, expect: [['hit', 0]],
  },
  {
    id: 'double', title: 'Double feint', keys: 'V to cancel, then attack and feint',
    body: [
      'You get one feint per attack, but cancelling with V clears the slate. Overhead, cancel, stab, feint to overhead looks like two feints in a row.',
      'You cannot cancel out of a riposte or a counter. Use it from neutral, or after landing a hit.',
    ],
    cues: [
      { t: 200, who: YOU, press: 'overhead' }, { t: 500, who: YOU, press: 'feint' }, { t: 520, who: YOU, press: 'stab' },
      { t: 620, who: THEM, block: true }, { t: 1100, who: YOU, press: 'overhead' }, { t: 1120, who: THEM, press: 'stab' }, { t: 1140, who: THEM, block: false },
    ],
    length: 2800, expect: [['cancel', 0], ['feint', 0], ['hit', 0]],
  },
  {
    id: 'initiative', title: 'Follow-ups and initiative', keys: 'Attack again while the ring around the crosshair is up',
    body: [
      'Landing a hit gives you the initiative: a ring around the crosshair counts it down. Attack before it runs out and the swing skips its hold phase.',
      'If they swing back at the same moment, yours lands first and stops theirs. Only a much faster weapon gets through. Swinging anyway is called gambling.',
      'You lose it by waiting, by dodging, by being blocked, or by taking a jab. When they have it, block, counter or jab instead of swinging.',
    ],
    cues: [{ t: 200, who: YOU, press: 'slash' }, { t: 1450, who: YOU, press: 'overhead' }, { t: 1450, who: THEM, press: 'slash' }],
    length: 3000, expect: [['hit', 0], ['interrupted', 1], ['hit', 0]],
  },
  {
    id: 'combo', title: 'Combos', keys: 'Attack again as a swing ends',
    body: [
      'If your attack was not blocked, whether it hit or missed, press again and the next one replaces your recovery. After a hit it comes out faster still.',
      'This is what makes strings hard to face. A blocked or countered attack cannot be chained, so stopping the first swing stops the string.',
    ],
    cues: [{ t: 200, who: THEM, press: 'slash' }, { t: 1300, who: THEM, press: 'stab' }],
    length: 3400, expect: [['hit', 1], ['hit', 1]],
  },
  {
    id: 'dodge', title: 'Dodge', keys: 'Space with a direction',
    body: [
      'A dodge carries you out of reach. It costs stamina and has a one-second cooldown, but it avoids everything, kicks included.',
      'Dodge back as the swing starts to come around, then step in while they recover.',
    ],
    cues: [
      { t: 200, who: THEM, press: 'slash' }, { t: 660, who: YOU, forward: -1, press: 'dodge' }, { t: 1050, who: YOU, forward: 1 },
      { t: 1150, who: YOU, press: 'stab' }, { t: 1850, who: YOU, forward: 0 },
    ],
    length: 2600, expect: [['whiff', 1], ['hit', 0]],
  },
  {
    id: 'duck', title: 'Crouch under a slash', keys: 'Hold Ctrl as the slash comes round',
    body: [
      'A level slash passes over someone who is crouching. Overheads and stabs do not care, and a slash aimed low still catches you, so it is a read, not a default.',
      'Go down late. If you are already crouched when they swing, they aim lower.',
      'Crouching costs a little stamina and stops it recovering for as long as you stay down.',
    ],
    cues: [
      { t: 200, who: THEM, press: 'slash' }, { t: 720, who: YOU, crouch: true }, { t: 1200, who: YOU, crouch: false }, { t: 1260, who: YOU, press: 'stab' },
    ],
    length: 2600, expect: [['whiff', 1], ['hit', 0]],
  },
  {
    id: 'matrix', title: 'The matrix', keys: 'Ctrl and S together',
    body: [
      'Crouching while moving back whips your upper body backwards almost at once. The community calls it the matrix. It is not a dodge: no cooldown, and you stay close enough to hit back.',
      'It beats slashes that crouching alone would not, because your head leaves their reach as well as their line. A stab from close in still finds you.',
    ],
    cues: [
      { t: 200, who: THEM, press: 'slash' }, { t: 760, who: YOU, crouch: true }, { t: 760, who: YOU, forward: -1 }, { t: 1200, who: YOU, crouch: false }, { t: 1200, who: YOU, forward: 1 },
      { t: 1300, who: YOU, press: 'stab' }, { t: 1700, who: YOU, forward: 0 },
    ],
    length: 2600, expect: [['whiff', 1], ['hit', 0]],
  },
  {
    id: 'jump', title: 'Jump', keys: 'Space, without a direction',
    body: [
      'Space on its own jumps. With left, right or back held it dodges, as in the game.',
      'A jump clears kicks and low swings. Anything at chest height still hits you, and you cannot change direction quickly in the air.',
    ],
    cues: [{ t: 200, who: THEM, press: 'kick' }, { t: 480, who: YOU, press: 'jump' }, { t: 1050, who: YOU, press: 'overhead' }],
    length: 2600, gap: 160, expect: [['whiff', 1], ['hit', 0]],
  },
  {
    id: 'running', title: 'Running attacks', keys: 'Run until two chevrons show, then Q or F',
    body: [
      'Go forward for a couple of seconds and a second chevron appears at the crosshair. Now Q and F do something else, depending on your class.',
      'Vanguards leap with Q. Footmen charge with Q. Knights, and the poleman, tackle with F. Anyone else just kicks.',
      'A tackle knocks down an opponent who is not blocking and does nothing to one who is. If it misses you are open for 1.4 s.',
    ],
    cues: [{ t: 0, who: YOU, forward: 1 }, { t: 1900, who: YOU, press: 'kick' }, { t: 2500, who: YOU, forward: 0 }, { t: 3100, who: YOU, press: 'overhead' }],
    length: 4600, gap: 860, kits: [{ cls: 'knight' }, {}], expect: [['stunned', 1], ['hit', 0]],
  },
  {
    id: 'shield', title: 'Shields', keys: 'Block as usual, with a one-handed weapon',
    body: [
      'A shield makes every block cheaper and covers a little more to the sides. In exchange it wears out: each block takes the damage it stopped, and when the shield breaks you are stunned.',
      'Light, medium and heavy shields last longer in that order, and the heavier ones save more stamina. Lighter ones bash harder with a jab.',
      'Counters do not wear the shield. A kick still goes straight through.',
    ],
    cues: [
      { t: 0, who: YOU, block: true }, { t: 200, who: THEM, press: 'overhead' }, { t: 2300, who: THEM, press: 'overhead' }, { t: 4400, who: THEM, press: 'overhead' }, { t: 5600, who: YOU, block: false },
    ],
    length: 7000, weapons: [['sword'], ['executioners_axe']], kits: [{ cls: 'footman', shield: 'light' }, {}], expect: [['blocked', 1], ['blocked', 1], ['shieldBreak', 0]],
  },
  {
    id: 'alt', title: 'Alternate attacks', keys: 'Hold Alt while attacking',
    body: [
      'Alt mirrors the swing: an alternate slash comes from the other side. Type and timing are unchanged, and reach shifts by a few centimetres.',
      'Mirroring changes where the weapon arrives first, which helps you catch someone who has turned away. To counter one, match the base type as usual.',
    ],
    cues: [{ t: 200, who: YOU, press: 'slash' }, { t: 1300, who: YOU, press: 'slash', alt: true }],
    length: 3400, expect: [['hit', 0], ['hit', 0]],
  },
  {
    id: 'throw', title: 'Throwing knives', keys: 'G or Mouse 4, with a one-handed weapon out',
    body: [
      'Knives sit in your free hand whenever your weapon is one-handed, so you never put the weapon away. The ambusher carries 7. The officer carries 4, and has to switch to the mace first.',
      'Knives can be blocked, and any attack type counters one. Throw at someone who is mid-swing or recovering, and aim slightly high at range.',
    ],
    cues: [{ t: 200, who: YOU, press: 'knife' }, { t: 1700, who: YOU, press: 'knife' }, { t: 1800, who: THEM, block: true }],
    length: 3000, gap: 600, weapons: [['short_sword'], ['longsword']], kits: [{ offhand: { id: 'throwing_knife', count: 7 } }], expect: [['hit', 0], ['blocked', 0]],
  },
]

/** Runs a lesson and records every tick. */
export function record(l: Lesson): Frame[] {
  const [a, b] = l.weapons ?? [['longsword'], ['longsword']]
  let w = makeWorld(a, b, l.gap ?? 185, l.kits)
  const held = [noInput(), noInput()]
  const look = [0, 0], up = [0, 0]
  const RAD = Math.PI / 180
  const frames: Frame[] = [{ w: cloneWorld(w), events: [] }]
  for (let t = 0; t < l.length; t += DT) {
    const inputs = held.map((h, i) => ({ ...h, presses: [] as Press[], dyaw: faceInput(w.f[i], w.f[1 - i], look[i] * RAD, 340), dpitch: (up[i] * RAD - w.f[i].pitch) * 0.12 }))
    for (const c of l.cues) {
      if (c.t !== t) continue
      if (c.look !== undefined) look[c.who] = c.look
      if (c.lookUp !== undefined) up[c.who] = c.lookUp
      const h = held[c.who], now = inputs[c.who]
      if (c.block !== undefined) h.block = now.block = c.block
      if (c.hold !== undefined) h.hold = now.hold = c.hold
      if (c.crouch !== undefined) h.crouch = now.crouch = c.crouch
      if (c.forward !== undefined) h.forward = now.forward = c.forward
      if (c.press) now.presses.push({ cmd: c.press, alt: c.alt })
    }
    const events = step(w, [inputs[0], inputs[1]])
    frames.push({ w: cloneWorld(w), events })
  }
  return frames
}
