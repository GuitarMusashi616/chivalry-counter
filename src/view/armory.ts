import * as THREE from 'three'
import { model } from './models'
import { catalog, type Attack, type Sort } from '../engine/armory'
import { DATA_COMMIT, LOADOUTS, WEAPONS } from '../engine/weapons'
import { mountClasses, mountShields } from './classes'

const images = new Map<string, string>()

// Photograph each Blender mesh once. A shared orthographic framing keeps
// the grip and tip inside the card, including asymmetric axe heads.
function photograph(environment: THREE.Texture | null) {
  if (images.size) return
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setSize(720, 420)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  const studio = new THREE.Scene()
  studio.environment = environment
  studio.environmentIntensity = 1.6
  const key = new THREE.DirectionalLight(0xffedce, 3)
  key.position.set(-3, 4, 6)
  const rim = new THREE.DirectionalLight(0xbcdcff, 4)
  rim.position.set(3, -2, 4)
  studio.add(key, rim, new THREE.HemisphereLight(0xffffff, 0x887466, 1.4))
  const camera = new THREE.OrthographicCamera(-12, 12, 7, -7, .1, 800)
  camera.position.z = 400
  for (const id of Object.keys(WEAPONS)) {
    const item = model(id)
    item.rotation.set(.08, -.32, -1.14, 'ZXY')
    studio.add(item)
    const box = new THREE.Box3().setFromObject(item, true)
    item.position.sub(box.getCenter(new THREE.Vector3()))
    const size = box.getSize(new THREE.Vector3())
    camera.zoom = .88 * Math.min(24 / size.x, 14 / size.y)
    camera.updateProjectionMatrix()
    renderer.render(studio, camera)
    images.set(id, renderer.domElement.toDataURL())
    studio.remove(item)
  }
  renderer.dispose()
}

const labels = { name: 'Name', speed: 'Speed', damage: 'Damage', reach: 'Reach', recovery: 'Recovery' }
const attacks = { slash: 'Slash', overhead: 'Overhead', stab: 'Stab', throw: 'Throw' }

type Shelf = 'weapons' | 'classes' | 'shields'
const SHELVES: [Shelf, string][] = [['weapons', 'Weapons'], ['classes', 'Classes'], ['shields', 'Shields']]
export function mountArmory(page: HTMLElement, environment: THREE.Texture | null, shelf: Shelf, remember: (s: Shelf) => void) {
  const open = (id: Shelf) => {
    page.innerHTML = `<nav class="shelves" aria-label="Armory">${SHELVES.map(([s, n]) => `<button data-shelf="${s}" aria-pressed="${s === id}">${n}</button>`).join('')}</nav><div class="hall"></div>`
    page.scrollTop = 0
    const hall = page.querySelector<HTMLElement>('.hall')!
    if (id === 'weapons') mountWeapons(hall, environment)
    else if (id === 'classes') mountClasses(hall, environment)
    else mountShields(hall, environment)
    page.querySelector<HTMLElement>('.shelves')!.onclick = (e) => {
      const next = (e.target as HTMLElement).closest<HTMLElement>('[data-shelf]')?.dataset.shelf as Shelf | undefined
      if (!next) return
      remember(next)
      open(next)
      page.querySelector<HTMLElement>(`[data-shelf="${next}"]`)!.focus()
    }
  }
  open(shelf)
}

function mountWeapons(root: HTMLElement, environment: THREE.Texture | null) {
  photograph(environment)
  let selected = 'longsword'
  const options = (items: Record<string, string>) => Object.entries(items)
    .map(([value, label]) => `<option value="${value}">${label}</option>`).join('')
  root.innerHTML = `
    <div class="arsenal">
      <div class="filters">
        <label class="field">Attack<select id="attack">${options(attacks)}</select></label>
        <label class="field">Weight<select id="weight"><option>Light</option><option>Heavy</option></select></label>
        <label class="field">Sort by<select id="order">${options(labels)}</select></label>
      </div>
      <div class="rack"></div>
    </div>
    <aside class="specs" aria-live="polite"></aside>`
  const rack = root.querySelector<HTMLElement>('.rack')!
  const panel = root.querySelector<HTMLElement>('.specs')!
  const attack = root.querySelector<HTMLSelectElement>('#attack')!
  const weight = root.querySelector<HTMLSelectElement>('#weight')!
  const order = root.querySelector<HTMLSelectElement>('#order')!
  function update() {
    const move = attack.value as Attack
    const throwing = move === 'throw'
    weight.disabled = throwing
    order.querySelector<HTMLOptionElement>('[value=reach]')!.disabled = throwing
    if (throwing && order.value === 'reach') order.value = 'damage'
    const sort = order.value as Sort
    const heavy = weight.value === 'Heavy'
    const entries = catalog(move, heavy, sort)
    const units = { damage: '', reach: ' cm', speed: ' ms', recovery: ' ms' }
    rack.innerHTML = entries.map(({w, values, throwOnly}) => `
      <button data-item="${w.id}" aria-pressed="${selected === w.id}">
        <img alt="" src="${images.get(w.id)}"><b>${w.name}</b>
        <small>${throwOnly ? 'Throw only' : sort === 'name' ? w.damageType : values[sort] + units[sort]}</small>
      </button>`).join('')
    function inspect() {
      const { w, values, throwOnly } = entries.find(e => e.w.id === selected)!
      const isThrow = throwing || throwOnly
      const classes = [...new Set(LOADOUTS.filter(l => l.weapons.includes(w.id) || l.offhand?.id === w.id).map(l => l.subclass))]
      panel.innerHTML = `
        <small>${w.twoHanded ? 'Two-handed' : 'One-handed'} · ${w.damageType}</small>
        <h2>${w.name}</h2><img src="${images.get(w.id)}" alt="">
        <h3>${isThrow ? 'Throw' : weight.value + ' ' + attacks[move].toLowerCase()}</h3>
        ${(['damage', 'reach', 'speed', 'recovery'] as const).map(k => {
          const value = values[k]
          if (value === undefined) return ''
          const pool = isThrow ? catalog('throw', false, 'name') : entries.filter(e => !e.throwOnly)
          const samples = pool.map(e => e.values[k] ?? 0)
          const inverse = k === 'speed' || k === 'recovery'
          const ratio = inverse ? Math.min(...samples) / value : value / Math.max(...samples)
          return `<div class="metric">${labels[k]}<strong>${value}${units[k]}</strong>
            <div><i style="width:${100 * ratio}%"></i></div></div>`
        }).join('')}
        <p>Speed includes hold and windup. Shorter times give longer bars.${isThrow ? ' Throws have no fixed melee reach.' : ''}</p>
        <h3>Trainer loadouts</h3><p>${classes.join(' · ')}</p>
        <a href="https://github.com/Chiv2-Community/chivalry2-weapons/blob/${DATA_COMMIT}/src/weapons/${w.id}.json" target="_blank" rel="noopener">View weapon data ↗</a>`
    }
    rack.onclick = e => {
      const button = (e.target as Element).closest('button')
      if (!button) return
      selected = button.dataset.item!
      for (const card of rack.children) card.setAttribute('aria-pressed', String(card === button))
      inspect()
      if (matchMedia('(max-width: 700px)').matches) panel.scrollIntoView({ block: 'start' })
    }
    inspect()
  }
  for (const control of [order, attack, weight]) control.onchange = update
  update()
}
