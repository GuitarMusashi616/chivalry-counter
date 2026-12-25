<img src="assets/icon.svg" width="64" height="64" alt="">

# Chivalry counter

A browser trainer for Chivalry 2 melee: counters, ripostes, feints, kicks, jabs, dodges and throwing knives, against strings of attacks.

**[Play it in your browser](https://guitarmusashi616.github.io/chivalry-counter/)** (mouse and keyboard, standard gamepad, or touchscreen)

To run it locally:

```sh
npm install
npm run dev     # then open the printed address in Chrome or Edge
npm test
npm run build
```

## Modes

- **Learn**: each mechanic as a short exchange you can scrub through.
- **Drill**: strings of 1 to 8 attacks in real time. Speeds up, then lengthens, as you pass.
- **Decide**: the fight freezes at every choice and your answer is graded. Goes on until one of you is down, or for one string. Tap an attack for a light, hold it for a heavy. The analysis stays beside the fight, or pauses it if you turn that on (`T`).
- **Spar**: full bouts against four kinds of opponent, at four difficulties. The trainer opens here, against a turtle knight at full speed. Start far apart to use running attacks.
- **1v1** lets two players choose their own kits and duel online. Choose Host room and share the six-character code. The other player enters it and selects Join room. Both players can request a rematch.
- **Replay** (`R` after a round): every moment of the fight played back, with how it ended and what would have been better. `Esc` or Exit replay returns to the result.
- **Armory** lets you inspect every trainer weapon, class and shield. Damage is the base value before class modifiers. Reach uses the community measurements for the standard swing, rounded to centimeters. Speed measures time to release (hold plus windup). Throws have no fixed melee reach.

In Drill, Decide and Spar you pick the opponent's weapon, subclass and shield, and your own shield. Every control can be changed in Settings, with two keys each.

## Playing on a phone or controller

Drag the left stick to move and swipe open space to aim. Slide your thumb on Slash, Over or Stab to aim during a swing. Hold an attack for a heavy, or hold Block and tap Slash, Over or Stab to counter: the buttons change to show it. After a block they turn gold, and any of them ripostes. In Decide, tap your answer from the list. Landscape gives you more room.

Press a button on a connected standard gamepad to activate it. Settings lists the [Chivalry 2 console bindings](https://outsidergaming.com/chivalry-2-complete-controls-guide-for-ps4-ps5-xbox-one-and-xbox-series-xs/) for supported actions. D-pad down throws a knife and D-pad up waits in Decide.

## Online setup

Use HTTPS or localhost. Rooms use Silo Rush’s public MQTT test brokers and encrypted room messages. WebRTC carries gameplay when available and can expose peer IPs. Public brokers are best effort. The host simulates combat at normal speed with their calibration. The host's window can be hidden or covered on a computer, but a phone that is hosting has to keep the page open. The menu does not pause an online match.

For local testing open two windows with `?net=local`. Set `VITE_MQTT_BROKERS` or `VITE_STUN` to comma-separated URLs, or `VITE_NET_DIRECT=off` to disable WebRTC.

## Where the numbers come from

Attack timings, damage and reach are the game's own, via [Chiv2-Community/chivalry2-weapons](https://github.com/Chiv2-Community/chivalry2-weapons) (GPL-3.0, [license text](src/data/LICENSE)). `scripts/import-weapons.mjs` pins the commit; bump it after a patch and run `npm run import-weapons`.

Class health, stamina, speed and damage bonuses are in `src/engine/classes.ts`, from the same dataset and the [Chivalry II wiki](https://chivalry.wiki.gg/wiki/Combat_(Chivalry_II)). Subclass traits come from the wiki pages for the [knight](https://chivalry.wiki.gg/wiki/Knight_(Chivalry_II)) and [vanguard](https://chivalry.wiki.gg/wiki/Vanguard_(Chivalry_II)) and this [class guide](https://www.dualshockers.com/chivalry-2-best-class-subclass/). Traits the trainer does not act on are marked in the Armory.

Leaping strike, sprint charge and tackle damage and stamina are game data. The table does not name the leap, so matching its `SprintAttack` row to the vanguard and `SprintCharge` to the footman is a reading of the [patch notes](https://chivalry2.com/2021/08/10/update-house-galencourt/). Charge and tackle timings, crouch, jump, sprint build-up and all shield durability and stamina figures are estimates: nobody publishes them.

Crouching under slashes and the backwards "matrix" lean are described by the [developers](https://chivalry2.com/2022/03/24/advanced-combat-twitch-stream-recap/). The [wiki](https://chivalry.wiki.gg/wiki/Combat_(Chivalry_II)) says ripostes and counters can still be blocked, and does not say whether a counter can be countered. A [2026 combat guide](https://www.youtube.com/watch?v=3WyuBlugHpg&t=138s) shows it: a stab is countered with a stab, and that counter is countered with another. The opponents here do the same. How often they do it is an estimate.

Whether a swing already charging as a heavy can be feinted is disputed; the trainer says no, and Calibration changes it.

The [wiki](https://chivalry.wiki.gg/wiki/Combat_(Chivalry_II)) says a jab interrupts an attack that is still in its windup, with no exception for heavies. The trainer does the same: a heavy can be jabbed until it releases.

Difficulty changes how often a style defends, how fast it reacts, how long it pauses and how easily feints and kicks catch it. Those amounts are estimates, in `src/engine/drills.ts`.

Everything else is in `src/engine/rules.ts`, where each value is labelled game data, wiki, player, video or estimate. Settings > Calibration shows and edits them.

## Layout

- `src/engine`: the simulation, opponent, coach, drills and lessons. Deterministic, with no rendering.
- `src/view`: three.js scene. Weapons are drawn from the same function the hit test uses.
- `src/session.ts`: runs a practice session. `src/main.ts`: menus, HUD and the frame loop.

The on-screen layout in `src/readout.ts` follows the game's: shield and move name at the crosshair, hit marks with damage, and health and stamina at the bottom left. Blocks, ripostes and counters only protect where you look.

The code avoids the word "parry", which players use for several different things. A fighter is blocking, riposting or countering, and only blocking can be kick-stunned.

Not affiliated with Torn Banner Studios.

## Blender models

The [subclass groups](https://chivalry2.com/2021/06/08/chivalry-2-launches-june-8-2021-buy-it-now/) determine the armor shown throughout a round. Knight uses the original helmet and cuirass. Footman and Vanguard use their own armor with the same articulated limbs. The selected class also determines health, stamina, movement speed and damage modifiers.

The trainer loads `assets/yard.glb`. To rebuild the kit from the repository root, run
`blender --background --factory-startup --python scripts/forge.py` with Blender 5.3,
then move the resulting `yard.glb` into `assets/`. Use a fresh background process
because the generator clears its scene. The export contains separate named parts
at a shared origin for assembly by the trainer. Regenerate after changing weapon
reach in the data file.
