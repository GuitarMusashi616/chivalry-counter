<img src="assets/icon.svg" width="64" height="64" alt="">

# Chivalry counter

A browser trainer for Chivalry 2 melee: counters, ripostes, feints, kicks, jabs, dodges and throwing knives, against strings of attacks.

**[Play it in your browser](https://guitarmusashi616.github.io/chivalry-counter/)** (Chrome or Edge, with a mouse)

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
- **Decide**: the same strings, frozen at every choice, with your answer graded.
- **Spar**: full bouts against four kinds of opponent.
- **Armory** lets you inspect every trainer weapon and compare attacks. Damage is the base value before class modifiers. Reach uses the community measurements for the standard swing, rounded to centimeters. Speed measures time to release (hold plus windup). Throws have no fixed melee reach.

## Where the numbers come from

Attack timings, damage and reach are the game's own, via [Chiv2-Community/chivalry2-weapons](https://github.com/Chiv2-Community/chivalry2-weapons) (GPL-3.0, [license text](src/data/LICENSE)). `scripts/import-weapons.mjs` pins the commit; bump it after a patch and run `npm run import-weapons`.

Everything else is in `src/engine/rules.ts`, where each value is labelled game data, wiki, player, video or estimate. Settings > Calibration shows and edits them.

## Layout

- `src/engine`: the simulation, opponent, coach, drills and lessons. Deterministic, with no rendering.
- `src/view`: three.js scene. Weapons are drawn from the same function the hit test uses.
- `src/session.ts`: runs a practice session. `src/main.ts`: menus, HUD and the frame loop.

The on-screen layout in `src/readout.ts` follows the game's: shield and move name at the crosshair, hit marks with damage, and health and stamina at the bottom left. Blocks, ripostes and counters only protect where you look.

The code avoids the word "parry", which players use for several different things. A fighter is blocking, riposting or countering, and only blocking can be kick-stunned.

Not affiliated with Torn Banner Studios.

## Blender models

The [subclass groups](https://chivalry2.com/2021/06/08/chivalry-2-launches-june-8-2021-buy-it-now/) determine the armor shown throughout a round. Knight uses the original helmet and cuirass. Footman and Vanguard use their own armor with the same articulated limbs. Class selection is cosmetic apart from the weapons in each trainer loadout.

The trainer loads `assets/yard.glb`. To rebuild the kit from the repository root, run
`blender --background --factory-startup --python scripts/forge.py` with Blender 5.3,
then move the resulting `yard.glb` into `assets/`. Use a fresh background process
because the generator clears its scene. The export contains separate named parts
at a shared origin for assembly by the trainer. Regenerate after changing weapon
reach in the data file.
