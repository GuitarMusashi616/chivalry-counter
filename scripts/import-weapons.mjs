// Regenerates src/data/weapons.json from the community dataset extracted from
// the game's own ability table. Bump COMMIT after a balance patch and re-run:
//   npm run import-weapons
import { mkdir, writeFile } from 'node:fs/promises'

const COMMIT = 'e0922ef8d01d2a3f5a6caad9296510e6b907dcc1'
const BASE = `https://raw.githubusercontent.com/Chiv2-Community/chivalry2-weapons/${COMMIT}/src/weapons`
const WEAPONS = [
  'short_sword',
  'longsword',
  'heavy_mace',
  'mace',
  'messer',
  'executioners_axe',
  'dane_axe',
  'throwing_knife',
  'polehammer',
  'sledgehammer',
  'sword',
  'greatsword',
  'warhammer',
]

const timing = (a) => ({
  holding: Math.round(a.holding),
  windup: Math.round(a.windup),
  release: Math.round(a.release),
  recovery: Math.round(a.recovery),
  combo: Math.round(a.combo),
  riposte: Math.round(a.riposte),
  thwack: Math.round(a.thwack),
  damage: a.damage,
  staminaDamage: a.staminaDamage ?? 0,
  staminaCost: Math.max(0, a.staminaCost ?? 0),
})
const swing = (s) => ({
  range: Math.round(s.range),
  altRange: Math.round(s.altRange),
  light: timing(s.light),
  heavy: timing(s.heavy),
})

const out = {}
for (const id of WEAPONS) {
  const res = await fetch(`${BASE}/${id}.json`)
  if (!res.ok) throw new Error(`${id}: HTTP ${res.status}`)
  const w = await res.json()
  const a = w.attacks
  out[id] = {
    id,
    name: w.name,
    damageType: w.damageType ?? 'Cut',
    twoHanded: (w.weaponTypes ?? []).includes('Two Handed'),
    ...(a.slash?.range && {
      slash: swing(a.slash),
      overhead: swing(a.overhead),
      stab: swing(a.stab),
      special: timing(a.special),
    }),
    throw: timing(a.throw),
  }
}
await mkdir('src/data', { recursive: true })
await writeFile('src/data/weapons.json', JSON.stringify({ commit: COMMIT, weapons: out }, null, 1) + '\n')
console.log(`Wrote ${Object.keys(out).length} weapons`)
