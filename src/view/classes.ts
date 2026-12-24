// The Armory's class and shield pages. Portraits are the same rigs you fight with.
import * as THREE from 'three'
import { CLASSES, CLASS_IDS, RUN_SPECIAL, SUBCLASSES, SUBCLASS_IDS, type Subclass } from '../engine/classes'
import { LOADOUTS, SHIELD_IDS, WEAPONS, shieldStats, timingOf, type MoveType, type ShieldId } from '../engine/weapons'
import { canTackle, makeFighter } from '../engine/sim'
import { rules } from '../engine/rules'
import { model } from './models'
import { Rig } from './rig'

const shots = new Map<string, string>()
let studio: { scene: THREE.Scene; draw: (key: string, w: number, h: number, camera: THREE.Camera) => void } | null = null

function openStudio(environment: THREE.Texture | null) {
  if (studio) return studio
  const scene = new THREE.Scene()
  scene.environment = environment
  scene.environmentIntensity = 1.3
  const key = new THREE.DirectionalLight(0xffedce, 3.2)
  key.position.set(-200, 420, -400)
  const rim = new THREE.DirectionalLight(0xbcdcff, 3.6)
  rim.position.set(300, 250, 320)
  scene.add(key, rim, new THREE.HemisphereLight(0xffffff, 0x887466, 1.1))
  studio = {
    scene,
    draw(id, w, h, camera) {
      // A renderer per sheet would run out of contexts, so each shot opens one and lets it go.
      const renderer = (shared ??= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }))
      renderer.setSize(w, h)
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.render(scene, camera)
      shots.set(id, renderer.domElement.toDataURL())
    },
  }
  return studio
}
let shared: THREE.WebGLRenderer | null = null
function closeStudio() {
  shared?.dispose()
  shared?.forceContextLoss()
  shared = null
}

const kitOf = (sub: Subclass) => LOADOUTS.find((l) => l.subclass === sub)!
const LIVERY = { vanguard: 0x7a1c24, footman: 0x2f5a3c, knight: 0x244579 }

function portraits(environment: THREE.Texture | null) {
  if (shots.has('Officer')) return
  const s = openStudio(environment)
  for (const sub of SUBCLASS_IDS) {
    const kit = kitOf(sub)
    const f = makeFighter([...kit.weapons], 0, 0, 0, kit)
    const rig = new Rig(LIVERY[kit.cls])
    rig.apply(f, Infinity)
    s.scene.add(rig.root)
    for (const [side, angle] of [['', -0.42], [' back', Math.PI - 0.5]] as const) {
      const camera = new THREE.PerspectiveCamera(24, 0.8, 10, 2000)
      camera.position.set(Math.sin(angle) * -700, 180, Math.cos(angle) * -700)
      camera.lookAt(0, 138, 0)
      s.draw(sub + side, 480, 600, camera)
    }
    s.scene.remove(rig.root)
  }
  closeStudio()
}

const sec = (ms: number) => `${(ms / 1000).toFixed(ms % 1000 ? 1 : 0)} s`
function movesOf(sub: Subclass) {
  const kit = kitOf(sub), wpn = WEAPONS[kit.weapons[0]], traits = SUBCLASSES[sub]
  const f = makeFighter([...kit.weapons], 0, 0, 0, kit)
  const line = (type: MoveType, boost = 1) => {
    const t = timingOf(wpn, type)
    return `${Math.round(t.damage * boost)} damage, ${t.staminaCost} stamina, out in ${t.holding + t.windup} ms`
  }
  const run = RUN_SPECIAL[kit.cls]
  return [
    ['Q', 'Special', `${line('special')}. Slow, and it cannot be riposted.`],
    ['Q running', run === 'leap' ? 'Leaping strike' : run === 'charge' ? 'Sprint charge' : 'Special', run === 'leap' ? `${line('leap', traits.sprintDamage)}. Covers about ${rules.leapDistance / 100} m.` : run === 'charge' ? `${line('charge', traits.sprintDamage)}. Runs them through for up to ${sec(rules.chargeMs)}.` : 'Knights have no running attack on Q.'],
    ['F', 'Kick', `${line('kick')}. Stuns a held block and cannot be cancelled.`],
    ['F running', canTackle(f) ? 'Tackle' : 'Kick', canTackle(f) ? `${line('tackle')}. Knocks down anyone not blocking.` : 'No tackle, so F kicks as usual.'],
    ['Space + direction', 'Dodge', `Ready again after ${sec(rules.dodgeCooldown * (traits.dodge ?? 1))}.`],
  ]
}

export function mountClasses(root: HTMLElement, environment: THREE.Texture | null) {
  portraits(environment)
  let selected: Subclass = 'Officer'
  root.innerHTML = `<div class="arsenal">${CLASS_IDS.map((c) => {
    const s = CLASSES[c]
    return `<section class="muster"><header><h2>${s.name}</h2><p>${s.hp} health, ${s.stamina} stamina, speed ${Math.round(s.speed * 100)}</p></header>
      <div class="rack trio">${SUBCLASS_IDS.filter((id) => SUBCLASSES[id].cls === c).map((id) => `<button data-item="${id}"><img alt="" src="${shots.get(id)}"><b>${id}</b></button>`).join('')}</div></section>`
  }).join('')}</div><aside class="specs" aria-live="polite"></aside>`
  const panel = root.querySelector<HTMLElement>('.specs')!
  const show = () => {
    const t = SUBCLASSES[selected], c = CLASSES[t.cls], kits = LOADOUTS.filter((l) => l.subclass === selected)
    root.querySelectorAll<HTMLElement>('[data-item]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.item === selected)))
    const bar = (label: string, value: number, max: number, shown: string) => `<div class="metric">${label}<strong>${shown}</strong><div><i style="width:${(100 * value) / max}%"></i></div></div>`
    const speed = c.speed * (t.oneHandSpeed ?? 1)
    const pc = (x: number) => (x === 1 ? 'no extra' : `+${Math.round((x - 1) * 1000) / 10}%`)
    panel.innerHTML = `<small>${c.name}</small><h2>${selected}</h2><p>${t.blurb}</p>
      <div class="views"><img alt="${selected}, front" src="${shots.get(selected)}"><img alt="${selected}, back" src="${shots.get(selected + ' back')}"></div>
      ${bar('Health', c.hp, 175, String(c.hp))}${bar('Stamina', c.stamina, 100, String(c.stamina))}${bar('Speed', speed, 1.2, String(Math.round(speed * 100)))}
      <p>Axes do ${pc(c.chop)} damage to this armour, blunt weapons ${pc(c.blunt)}.</p>
      <h3>Traits</h3><ul class="perks">${t.perks.map((p) => `<li class="${p.live ? '' : 'off'}">${p.text}${p.live ? '' : '<em>Not in the trainer</em>'}</li>`).join('')}<li class="off">${t.item}<em>Not in the trainer</em></li></ul>
      <h3>Moves with the ${WEAPONS[kits[0].weapons[0]].name.toLowerCase()}</h3>
      <dl class="moves">${movesOf(selected).map(([k, n, d]) => `<dt><kbd>${k}</kbd> ${n}</dt><dd>${d}</dd>`).join('')}</dl>
      <h3>Trainer loadouts</h3>${kits.map((k) => `<p>${[...k.weapons.map((w) => WEAPONS[w].name), ...(k.offhand ? [`${k.offhand.count} throwing knives`] : []), ...(k.shield ? [shieldStats(k.shield).name] : [])].join(', ')}</p>`).join('')}`
    panel.scrollTop = 0
  }
  root.onclick = (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-item]')
    if (!b) return
    selected = b.dataset.item as Subclass
    show()
    if (matchMedia('(max-width: 700px)').matches) panel.scrollIntoView({ block: 'start' })
  }
  show()
}

export function mountShields(root: HTMLElement, environment: THREE.Texture | null) {
  if (!shots.has('light')) {
    const s = openStudio(environment)
    for (const id of SHIELD_IDS) {
      const item = model(`${id}_shield`, LIVERY.knight)
      s.scene.add(item)
      const camera = new THREE.PerspectiveCamera(24, 0.9, 10, 2000)
      camera.position.set(110, 30, -330)
      camera.lookAt(0, id === 'light' ? 0 : -6, 0)
      s.draw(id, 540, 600, camera)
      s.scene.remove(item)
    }
    closeStudio()
  }
  const users: Record<ShieldId, string> = { light: 'Man-at-Arms', medium: 'Man-at-Arms', heavy: 'Guardian' }
  root.innerHTML = `<div class="arsenal wide"><div class="rack trio shields">${SHIELD_IDS.map((id) => {
    const s = shieldStats(id)
    return `<article><img alt="${s.name}" src="${shots.get(id)}"><h2>${s.name}</h2>
      <div class="metric">Durability<strong>${s.hp} damage</strong><div><i style="width:${(100 * s.hp) / Math.max(...SHIELD_IDS.map((x) => shieldStats(x).hp))}%"></i></div></div>
      <div class="metric">Block stamina saved<strong>${Math.round((1 - s.stamina) * 100)}%</strong><div><i style="width:${(1 - s.stamina) * 100}%"></i></div></div>
      <div class="metric">Bash (jab) damage<strong>${s.bash}</strong><div><i style="width:${(100 * s.bash) / 20}%"></i></div></div>
      <p>Carried by the ${users[id]}.</p></article>`
  }).join('')}</div>
    <p class="lead">Every block takes the damage it stopped off the shield. When nothing is left it breaks and stuns you. Counters do not wear it. Only one-handed weapons leave an arm free, so with a two-handed weapon the shield stays on your back.</p>
    <p class="lead">Bash damage is from the game's own table. Durability and stamina savings are not published anywhere, so those are estimates you can change under Settings, Calibration.</p></div>`
}
