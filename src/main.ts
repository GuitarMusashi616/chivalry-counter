import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/cinzel/600.css'
import './style.css'
import { mountArmory } from './view/armory'
import { Scene } from './view/scene'
import { ACTION_NAMES, Controls, toggleFullscreen, keyName, lockPointer, type Action } from './input'
import { audio, playEvents, unlockAudio } from './audio'
import { Session, Recorder, pct, type Decision, type Live, type Mode, type Options } from './session'
import { DRILLS, STYLES } from './engine/drills'
import { LESSONS, record, type Frame, type Lesson } from './engine/lessons'
import { LOADOUTS, MELEE_IDS, WEAPONS, DATA_COMMIT, type MoveType } from './engine/weapons'
import { CLASSES, CLASS_IDS, type ClassId } from './engine/classes'
import { RULE_DEFS, RULE_KEYS, loadRules, rules, setRule, type RuleKey } from './engine/rules'
import { DT, canThrowKnife, impactEta, isLive, makeWorld, step, type Press, type SimEvent, type World } from './engine/sim'
import { makeBrain, think } from './engine/brain'
import type { PlanId } from './engine/coach'
import type { Exchange } from './engine/tracker'
import { drawTimeline, legendHtml } from './timeline'
import { Readout, foeAction, moveName, shield } from './readout'

import { Devices, touch } from './devices'
import { Room, createSeal } from './net/room'
import { cleanCode, isCode, newCode } from './net/seal'
import type { Loadout } from './engine/weapons'

loadRules()
const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!
const menu = $('#menu'), hud = $('#hud'), canvas = $<HTMLCanvasElement>('#view')
const scene = new Scene(canvas)
const controls = new Controls()
const devices = new Devices(controls, delta => {
  if (!session) return
  const f = session.world.f[0], n = f.loadout.length
  controls.onAction(('slot' + (1 + (f.slot + delta + n) % n)) as Action)
})
let room: Room | undefined
let attempt = 0
function leaveRoom(reason = '') {
  attempt++
  room?.close()
  room = undefined
  if (session) quit()
  else renderMenu()
  if (prefs.tab === 'online') $('#status').textContent = reason
}

async function connect(host: boolean) {
  const code = host ? newCode() : cleanCode($<HTMLInputElement>('#code').value)
  const status = $('#status')
  if (!isCode(code)) {
    status.textContent = 'Enter a six-character room code.'
    return
  }
  const id = ++attempt
  $('#lobby').innerHTML = `<h2>Room <mark>${code}</mark></h2><button class="quiet" data-act="leave">Cancel</button>`
  try {
    const seal = await createSeal(code)
    if (id !== attempt) return
    room = new Room(host, seal, prefs.loadout, begin, leaveRoom, text => status.textContent = text)
  } catch (err) {
    if (id === attempt) leaveRoom(String(err))
  }
}

// ---------- Saved preferences ----------

const prefs = {
  tab: 'learn' as Tab, lesson: 'phases', drill: 'counter', style: 'aggressive', loadout: 'officer', enemy: 'longsword', enemyClass: 'knight' as ClassId | 'random', pauseReview: touch,
  length: 3, speed: 0.5, sparSpeed: 0.8, adapt: true, hints: 'fade' as Options['hints'], limit: 0, autoFace: false,
  names: 'always' as 'always' | 'decide' | 'off',
  view: 'third' as 'first' | 'third', dpi: 800, cm360: 30, invert: false, fov: 100, volume: 0.5, hitboxes: false,
  mastered: [] as string[], best: {} as Record<string, number>,
}
type Tab = 'learn' | 'drill' | 'decide' | 'spar' | 'online' | 'armory' | 'settings'
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem('cc.prefs') ?? '{}'))
} catch { /* storage unavailable */ }
function save() {
  try {
    localStorage.setItem('cc.prefs', JSON.stringify(prefs))
  } catch { /* storage unavailable */ }
  audio.volume = prefs.volume
  scene.fov = prefs.fov
}
save()

// ---------- State ----------

let session: Session | null = null
let paused = false
let lesson: { l: Lesson; frames: Frame[]; rec: Recorder; at: number; playing: boolean; rate: number } | null = null
let demo: { w: World; brains: ReturnType<typeof makeBrain>[] } | null = null
let toast: { text: string; tone: string; until: number } | null = null
let readout = new Readout()
/** Set while the browser is switching to or from fullscreen, which can briefly drop the mouse. */
let starting = false

const key = (a: Action) => `<kbd>${touch ? ACTION_NAMES[a] : keyName(controls.binds[a])}</kbd>`
const kbd = (s: string) => `<kbd>${s}</kbd>`

/** Which real keys perform a plan. */
function keysFor(id: PlanId): string {
  const [verb, type] = id.split(':') as [string, Action]
  switch (verb) {
    case 'counter': return `hold ${key('block')} then ${key(type)}`
    case 'attack': case 'feint': return key(type)
    case 'continue': return 'let it go'
    case 'cancel': return key('feint')
    case 'stepBack': return key('back')
    case 'dodgeBack': return `${key('back')} + ${key('dodge')}`
    case 'dodgeSide': return `${key('right')} + ${key('dodge')}`
    case 'block': return `hold ${key('block')}`
    case 'wait': return key('wait')
    case 'knife': return key('knife')
    default: return key(verb as Action)
  }
}

// ---------- Menu ----------

const TABS: [Tab, string][] = [['learn', 'Learn'], ['drill', 'Drill'], ['decide', 'Decide'], ['spar', 'Spar'], ['online', '1v1'], ['armory', 'Armory'], ['settings', 'Settings']]

function renderMenu() {
  menu.classList.toggle('learning', prefs.tab === 'learn')
  menu.classList.toggle('armory', prefs.tab === 'armory')
  menu.innerHTML = `
    <div class="brand"><h1>Chivalry counter</h1></div>
    <div class="tabs" role="tablist">${TABS.map(([id, n]) => `<button role="tab" data-tab="${id}" aria-selected="${prefs.tab === id}">${n}</button>`).join('')}</div>
    <div class="page">${page()}</div>
    ${foot()}`
  if (prefs.tab === 'armory') mountArmory($('.page'), scene.scene.environment)
  if (prefs.tab === 'learn') openLesson(prefs.lesson)
  else lesson = null
}

const choice = (attr: string, id: string, on: boolean, name: string, blurb: string, note = '', done = false) =>
  `<li><button data-${attr}="${id}" aria-pressed="${on}"><b>${name}</b><em class="${done ? 'done' : ''}">${note}</em><span>${blurb}</span></button></li>`
const select = (k: keyof typeof prefs, label: string, options: [string, string][]) =>
  `<label class="field">${label}<select data-pref="${k}">${options.map(([v, n]) => `<option value="${v}" ${String(prefs[k]) === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`
const slider = (k: keyof typeof prefs, label: string, min: number, max: number, st: number, show: (n: number) => string) =>
  `<label class="field"><div>${label}<output>${show(prefs[k] as number)}</output></div><input type="range" data-pref="${k}" min="${min}" max="${max}" step="${st}" value="${prefs[k]}"></label>`
const check = (k: keyof typeof prefs, label: string) =>
  `<label class="check"><input type="checkbox" data-pref="${k}" ${prefs[k] ? 'checked' : ''}>${label}</label>`

const SHOW: Partial<Record<keyof typeof prefs, (n: number) => string>> = {
  length: (n) => (n === 1 ? '1 (isolated)' : String(n)), speed: pct, sparSpeed: pct, fov: (n) => `${n}°`, volume: pct,
}
const NAMES: [string, string][] = [['always', 'Yes'], ['decide', 'Only in Decide'], ['off', 'No, I will read the swing']]
const pc = (x: number) => (x === 1 ? 'no extra' : `+${Math.round((x - 1) * 1000) / 10}%`)
/** What the chosen class means in numbers. */
function classNote() {
  if (prefs.enemyClass === 'random') return 'A different class each string.'
  const c = CLASSES[prefs.enemyClass]
  return `${c.name}: ${c.hp} health, ${c.stamina} stamina, ${pct(c.speed)} speed. Axes do ${pc(c.chop)} damage to them, maces ${pc(c.blunt)}.`
}
const myGear = () =>
  `<label class="field" style="grid-column:1/-1">Your class<select data-pref="loadout">
    ${CLASS_IDS.map(group =>
      `<optgroup label="${CLASSES[group].name}">${LOADOUTS.filter(l => l.cls === group).map(l =>
        `<option value="${l.id}" ${l.id === prefs.loadout ? 'selected' : ''}>${CLASSES[group].name} · ${l.name}</option>`
      ).join('')}</optgroup>`
    ).join('')}
  </select></label>`
const gear = () => myGear() +
  select('enemyClass', 'Their class', [['random', 'Random each time'], ...CLASS_IDS.map((id): [string, string] => [id, CLASSES[id].name])]) +
  `<p class="classnote" id="classnote">${classNote()}</p>` +
  select('enemy', 'Their weapon', [['random', 'Random each time'], ...MELEE_IDS.map((id): [string, string] => [id, WEAPONS[id].name])]) +
  select('names', 'Name their attacks', NAMES)

function drillList() {
  return `<ul class="rows">${DRILLS.map((d) => {
    const done = prefs.mastered.includes(d.id)
    const best = prefs.best[d.id]
    return choice('drill', d.id, prefs.drill === d.id, d.name, d.blurb, done ? 'Mastered' : best ? `Best streak ${best}` : '', done)
  }).join('')}</ul>`
}

function page(): string {
  switch (prefs.tab) {
    case 'online':
      return `<h2>Online duel</h2><p>Choose your class, then host a private room or enter a friend's code. The duel starts when both players connect.</p>
        <div id="lobby">${myGear()}<button class="go" data-act="host">Host room</button>
        <label class="field">Room code<input id="code" maxlength="7" autocomplete="off" autocapitalize="characters" placeholder="ABC123"></label>
        <button class="quiet" data-act="join">Join room</button></div>
        <p id="status" role="status"></p><p class="lead">Uses public test servers. Direct connections can reveal your IP to your opponent. The host's combat rules apply. Opening the menu leaves the duel running.</p>`
    case 'armory': return ''
    case 'learn':
      return `<div class="lesson" id="lesson"></div><ul class="rows">${LESSONS.map((l) => `<li><button data-lesson="${l.id}" aria-current="${prefs.lesson === l.id}"><b>${l.title}</b></button></li>`).join('')}</ul>`
    case 'drill':
      return `<p class="lead">Real time, real controls. Each round is a string of attacks. It speeds up as you pass, then the strings get longer.</p>
        <div class="fields">${gear()}
          ${slider('length', 'Attacks in a row', 1, 8, 1, SHOW.length!)}
          ${slider('speed', 'Starting speed', 0.3, 1.1, 0.05, pct)}
          ${select('hints', 'Hints and timing bar', [['fade', 'Until 80% speed'], ['always', 'Always'], ['off', 'Never']])}
          <div class="field" style="justify-content:end;gap:8px">${check('adapt', 'Adjust difficulty for me')}${check('autoFace', 'Turn toward them for me')}</div>
        </div>${drillList()}`
    case 'decide':
      return `<p class="lead">The fight freezes at every choice, all the way through the string. Press the move you would make; it plays out, then stops at the next one. When their attack is over it is your turn: attack, or wait for the next one. You still aim with the mouse, even while it is frozen.</p>
        <div class="fields">${gear()}
          ${slider('length', 'Attacks in a row', 1, 8, 1, SHOW.length!)}
          ${select('limit', 'Time to decide', [['0', 'No limit'], ['3', '3 seconds'], ['1.5', '1.5 seconds'], ['0.8', '0.8 seconds'], ['0.5', '0.5 seconds']])}
          <div class="field" style="justify-content:end;gap:8px">${check('pauseReview', 'Pause to show the analysis')}${check('autoFace', 'Turn toward them for me')}</div>
        </div>${drillList()}`
    case 'spar':
      return `<p class="lead">A full bout against one kind of opponent.</p>
        <div class="fields">${gear()}
          ${slider('sparSpeed', 'Speed', 0.3, 1.2, 0.05, pct)}
          ${select('hints', 'Hints and timing bar', [['fade', 'Below 80% speed'], ['always', 'Always'], ['off', 'Never']])}
          <div class="field" style="justify-content:end">${check('autoFace', 'Turn toward them for me')}</div>
        </div><ul class="rows">${STYLES.map((s) => choice('style', s.id, prefs.style === s.id, s.name, s.blurb)).join('')}</ul>`
    case 'settings':
      return settingsPage()
  }
}

function settingsPage() {
  const src = { game: 'Game data', wiki: 'Wiki', player: 'You', video: 'Footage', estimate: 'Estimate' }
  return `
    <h2>Controller</h2>
    <p>Left stick moves, right stick looks. Hold L3 for alternate attacks. Tap R3 to jab or hold to crouch.</p>
    <p>RT/R2 slashes, LT/L2 blocks. LB/L1 swings overhead, RB/R1 stabs. Press both bumpers to throw. Hold an attack for a heavy.</p>
    <p>A/× dodges or continues, B/○ kicks, X/□ cancels, Y/△ attacks with special. D-pad left/right cycles weapons, down throws a knife, up waits in Decide. View or touchpad changes camera. Menu pauses.</p>
    <h2>Touch</h2><p>Move with the left stick. Drag open space or slide on an attack to aim. Hold Block and tap a matching attack to counter. Hold an attack for a heavy. Rotate to landscape for more space.</p>
    <h2>Mouse and display</h2>
    <div class="fields">
      <label class="field">Mouse DPI<input type="number" data-pref="dpi" min="100" max="32000" value="${prefs.dpi}"></label>
      <label class="field">Centimetres per full turn<input type="number" data-pref="cm360" min="3" max="300" step="0.1" value="${prefs.cm360}"></label>
      ${select('view', 'Camera', [['third', 'Third person'], ['first', 'First person']])}
      ${slider('fov', 'Horizontal field of view', 70, 130, 1, SHOW.fov!)}
      ${select('names', 'Name their attacks', NAMES)}
      ${slider('volume', 'Volume', 0, 1, 0.05, pct)}
    </div>
    <p class="lead">To match the game, measure how far you move the mouse there to turn all the way round, and enter it here.</p>
    ${check('invert', 'Invert vertical look')}
    ${check('hitboxes', 'Show hitboxes')}
    <h2>Controls</h2>
    <div class="binds">${(Object.keys(ACTION_NAMES) as Action[]).map((a) => `<div>${ACTION_NAMES[a]}<button data-bind="${a}">${keyName(controls.binds[a])}</button></div>`).join('')}</div>
    <div class="controls"><button class="quiet" data-act="resetbinds">Reset controls</button></div>
    <p class="lead">The wheel cannot be held down. For a heavy overhead or stab, scroll and then hold ${key('slash')}. A quick click there feints into a slash instead.</p>
    <h2>Calibration</h2>
    <p class="lead">Attack timings come from the game's own data. The numbers below fill in the rest. Change any that feel wrong against the real game.</p>
    <table><thead><tr><th>Rule</th><th>Value</th><th>Source</th></tr></thead><tbody>
      ${RULE_KEYS.map((k) => { const d = RULE_DEFS[k]; return `<tr><td>${d.label}${'note' in d && d.note ? `<small>${d.note}</small>` : ''}</td><td><input type="number" step="any" aria-label="${d.label}" data-rule="${k}" value="${rules[k]}"> ${d.unit}</td><td class="src-${d.source}">${src[d.source]}</td></tr>` }).join('')}
    </tbody></table>
    <div class="controls"><button class="quiet" data-act="resetrules">Reset calibration</button></div>
    <p class="lead">Weapon data: Chiv2-Community/chivalry2-weapons, GPL-3.0, commit ${DATA_COMMIT.slice(0, 7)}. Not affiliated with Torn Banner Studios.</p>`
}

function foot() {
  if (prefs.tab === 'online' || prefs.tab === 'learn' || prefs.tab === 'settings' || prefs.tab === 'armory') return ''
  return `<div class="foot"><button class="go" data-act="start">Start</button><button class="quiet" data-act="fullscreen">Fullscreen</button><p>${controls.binds.crouch === 'ControlLeft' ? 'In a window, crouching while walking forward is Ctrl+W, which closes the tab. The browser will ask first. Fullscreen in Chrome or Edge avoids it, or rebind crouch in Settings.' : `Esc pauses, and ${keyName(controls.binds.camera)} switches between first and third person.`}</p></div>`
}

menu.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button')
  if (!b) return
  const d = b.dataset
  unlockAudio()
  if (d.act === 'host' || d.act === 'join') return void connect(d.act === 'host')
  if (d.act === 'leave') return leaveRoom()
  if (d.tab) { attempt++; room?.close(); room = undefined; prefs.tab = d.tab as Tab; save(); renderMenu(); $(`[data-tab="${d.tab}"]`).focus() }
  else if (d.lesson) { prefs.lesson = d.lesson; save(); openLesson(d.lesson); $('.page').scrollTop = 0 }
  else if (d.drill || d.style) {
    if (d.drill) prefs.drill = d.drill
    if (d.style) prefs.style = d.style
    save()
    menu.querySelectorAll('[aria-pressed]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
  }
  else if (d.bind) {
    b.textContent = 'Press a key'
    b.classList.add('waiting')
    void controls.rebind(d.bind as Action).then(refreshPage)
  }
  else if (d.act === 'start') void begin()
  else if (d.act === 'fullscreen') void fullscreen()
  else if (d.act === 'resetbinds') { controls.reset(); refreshPage() }
  else if (d.act === 'resetrules') { RULE_KEYS.forEach((k) => setRule(k, RULE_DEFS[k].value)); refreshPage() }
  else if (d.act === 'play' && lesson) {
    if (lesson.at >= lesson.frames.length - 1) lesson.at = 0
    lesson.playing = !lesson.playing
    b.textContent = lesson.playing ? 'Pause' : 'Play'
  }
  else if (d.act === 'try' && lesson) {
    prefs.tab = 'drill'
    prefs.drill = TRY[lesson.l.id] ?? 'mix'
    save()
    renderMenu()
    $(`[data-drill="${prefs.drill}"]`).scrollIntoView({ block: 'center' })
  }
})
function refreshPage() {
  const p = $('.page'), top = p.scrollTop
  p.innerHTML = page()
  p.scrollTop = top
}
menu.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement
  if (el.dataset.rate && lesson) return void (lesson.rate = Number(el.value))
  if (el.dataset.rule) {
    if (el.value !== '' && Number.isFinite(Number(el.value))) setRule(el.dataset.rule as RuleKey, Number(el.value))
    return
  }
  const k = el.dataset.pref as keyof typeof prefs | undefined
  if (!k) return
  const old = prefs[k]
  const v = typeof old === 'boolean' ? el.checked : typeof old === 'number' ? Number(el.value) : el.value
  if (typeof v === 'number' && el.type === 'number' && !(v >= Number(el.min) && v <= Number(el.max))) return
  Object.assign(prefs, { [k]: v })
  if (k === 'loadout' || k === 'enemyClass' || k === 'enemy') freshDemo()
  const out = el.parentElement!.querySelector('output')
  if (out) out.textContent = SHOW[k]!(v as number)
  if (k === 'enemyClass') $('#classnote').textContent = classNote()
  save()
})

// ---------- Learn ----------

const TRY: Record<string, string> = {
  block: 'pressure', riposte: 'riposte', counter: 'counter', early: 'pressure', heavy: 'pressure', feint: 'feintkick', counterfeint: 'feints',
  kick: 'feintkick', kickfail: 'feints', jab: 'jab', combo: 'pressure', dodge: 'whiff', throw: 'knives', initiative: 'mix', accel: 'tempo', drag: 'tempo', double: 'feints', phases: 'counter', alt: 'counter',
}

function openLesson(id: string) {
  const l = LESSONS.find((x) => x.id === id) ?? LESSONS[0]
  const frames = record(l)
  const rec = new Recorder()
  frames.forEach((f) => rec.push(f.w, f.events))
  l.cues.forEach((c) => {
    if (c.press && c.who === 0) rec.marks.push({ t: c.t + DT, who: 0, label: c.press, kind: 'press' })
  })
  rec.marks.sort((a, b) => a.t - b.t)
  lesson = { l, frames, rec, at: 0, playing: true, rate: lesson?.rate ?? 0.4 }
  $('#lesson').innerHTML = `
    <div><h2>${l.title}</h2><p class="keys">${l.keys}</p></div>
    ${l.body.map((p) => `<p>${p}</p>`).join('')}
    <div class="player"><canvas id="tl" role="img" aria-label="Timeline of both fighters. You are blue, they are red."></canvas>${legendHtml()}
      <div class="controls"><button class="quiet" data-act="play">Pause</button>
        <label class="field" style="flex-direction:row;align-items:center">Speed<select data-rate="1" style="width:auto">${[1, 0.4, 0.2, 0.1].map((r) => `<option value="${r}" ${lesson!.rate === r ? 'selected' : ''}>${pct(r)}</option>`).join('')}</select></label>
        <button class="quiet" data-act="try">Practise this</button></div></div>`
  menu.querySelectorAll('[data-lesson]').forEach((x) => x.setAttribute('aria-current', String((x as HTMLElement).dataset.lesson === l.id)))
  const tl = $<HTMLCanvasElement>('#tl')
  const scrub = (e: PointerEvent) => {
    if (!lesson) return
    const r = tl.getBoundingClientRect()
    lesson.at = Math.max(0, Math.min(1, (e.clientX - r.left - 44) / (r.width - 48))) * (lesson.frames.length - 1)
    lesson.playing = false
    $('[data-act="play"]').textContent = 'Play'
  }
  tl.onpointerdown = (e) => { tl.setPointerCapture(e.pointerId); scrub(e) }
  tl.onpointermove = (e) => { if (e.buttons) scrub(e) }
}

// ---------- Playing ----------

function begin(opponent?: Loadout) {
  guestTime = 0
  const mode = opponent ? 'spar' : prefs.tab as Mode
  const kit = LOADOUTS.find(l => l.id === prefs.loadout) ?? LOADOUTS[0]
  session = new Session({
    mode, opponent, drill: DRILLS.find((d) => d.id === prefs.drill) ?? DRILLS[0], style: STYLES.find((s) => s.id === prefs.style) ?? STYLES[0],
    loadout: kit, enemyWeapon: prefs.enemy, enemyClass: prefs.enemyClass,
    length: prefs.length, speed: opponent ? 1 : mode === 'spar' ? prefs.sparSpeed : prefs.speed, adapt: prefs.adapt, hints: opponent ? 'off' : prefs.hints, limit: Number(prefs.limit), autoFace: !opponent && prefs.autoFace,
    pauseReview: mode === 'decide' && prefs.pauseReview,
  })
  menu.hidden = true
  hud.hidden = false
  sheetKey = ''
  hud.dataset.state = 'fighting'
  buildHud()
  readout = new Readout()
  devices.mount(hud, session.auto)
  void resume()
  return session
}
async function fullscreen() {
  starting = true
  await toggleFullscreen()
  starting = false
}
/** A held Ctrl plus W closes the tab in a window, so make the browser ask. */
addEventListener('beforeunload', (e) => { if (session) e.preventDefault() })
async function resume() {
  paused = false
  $('.paused', hud)?.remove()
  controls.active = true
  controls.held.clear()
  controls.dx = controls.dy = 0
  canvas.focus()
  if (!touch && !room) await lockPointer(canvas)
}
let pausedAt = 0
function pause() {
  if (!session || paused) return
  paused = true
  pausedAt = performance.now()
  devices.reset()
  controls.held.clear()
  controls.active = false
  document.exitPointerLock?.()
  const el = document.createElement('div')
  el.className = 'paused'
  el.innerHTML = `<div><h2>${room ? 'Duel still running' : 'Paused'}</h2><p>${room ? 'Online duel' : session.o.mode === 'spar' ? session.o.style.name : session.drill.name}. ${session.o.mode === 'drill' ? session.drill.goal + '.' : ''}</p>
    <div class="controls"><button class="go" data-hud="resume">Resume</button><button class="quiet" data-hud="fullscreen">Fullscreen</button><button class="quiet" data-hud="quit">Back to menu</button></div></div>`
  hud.append(el)
  $<HTMLElement>('[data-hud="resume"]', el).focus()
}
function quit() {
  room?.close()
  room = undefined
  session = null
  paused = false
  devices.reset()
  controls.held.clear()
  controls.active = false
  document.exitPointerLock?.()
  if (document.fullscreenElement) void document.exitFullscreen()
  hud.hidden = true
  hud.innerHTML = ''
  menu.hidden = false
  renderMenu()
}
hud.addEventListener('click', (e) => {
  const act = (e.target as HTMLElement).closest<HTMLElement>('[data-hud]')?.dataset.hud
  if (act === 'next') controls.onKey('Space')
  else if (act === 'retry') controls.onKey('Enter')
  else if (act === 'quit') quit()
  else if (act === 'fullscreen') void fullscreen()
  else if (act === 'resume' || (!touch && (e.target as HTMLElement).classList.contains('paused'))) void resume()
})
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && session && !paused && !starting) pause() })
addEventListener('blur', () => { if (session && !starting) pause() })
controls.onClick = () => { if (session && !paused && !starting && !document.pointerLockElement) void lockPointer(canvas) }

controls.onKey = (code) => {
  if (!session) return false
  // Esc also releases the mouse, which pauses: do not let the same press resume.
  if (code === 'Escape') { if (!paused) pause(); else if (performance.now() - pausedAt > 300) void resume(); return true }
  if (paused) return false
  if (session.state === 'feedback' || session.state === 'review') {
    if (room && (code === 'Space' || code === 'Enter')) {
      room.ready = true
      sheetKey = ''
      return true
    }
    if (code === 'Space') { session.proceed(false); return true }
    if (code === 'Enter') { session.proceed(session.o.mode !== 'spar'); return true }
  }
  return false
}

/** How long block must be held to choose it. A counter starts with the same button. */
const HOLD_MS = 450
let blockFrom = 0
let backTap = false
controls.onAction = (a) => {
  if (!session || paused) return
  if (a === 'camera') {
    prefs.view = prefs.view === 'first' ? 'third' : 'first'
    return save()
  }
  if (a === 'analysis') {
    if (!session.auto) return
    prefs.pauseReview = session.o.pauseReview = !prefs.pauseReview
    return save()
  }
  const alt = controls.is('alt')
  let p: Press | null = null
  if (a === 'altSlash') p = { cmd: 'slash', alt: true }
  else if (a === 'altOverhead') p = { cmd: 'overhead', alt: true }
  else if (a.startsWith('slot')) p = { cmd: 'swap', slot: Number(a.slice(4)) - 1 }
  else if (['slash', 'overhead', 'stab', 'special', 'jab', 'kick', 'throw', 'knife', 'feint', 'dodge'].includes(a)) p = { cmd: a as MoveType | 'knife', alt }

  if (session.auto) {
    if (session.state !== 'frozen') return
    if (a === 'block') return void (blockFrom = performance.now())
    if (a === 'back') return void (backTap = true)
    if (a !== 'wait' && !p) return
    const id = session.planFor(a === 'wait' ? 'wait' : p!.cmd, controls.is('block'), controls.is('back') || devices.y > .3, Math.abs(devices.x) > .3 || controls.is('left') || controls.is('right'))
    blockFrom = 0
    backTap = false
    if (id) session.choose(id)
  } else if (p) session.press(p, ACTION_NAMES[a])
}
/** In Decide, holding block chooses it; attacking while it is held means counter. */
function pollHeld(now: number) {
  if (blockFrom && (!controls.is('block') || session?.state !== 'frozen')) blockFrom = 0
  const held = blockFrom ? Math.min(1, (now - blockFrom) / HOLD_MS) : 0
  const bar = hud.querySelector<HTMLElement>('.holdbar i')
  if (bar) bar.style.transform = `scaleX(${held})`
  if (held >= 1) {
    blockFrom = 0
    if (session) session.choose(session.planFor('block', true, false, false))
  }
  if (session?.state === 'frozen' && devices.y > .5) backTap = true
  if (backTap && devices.y < .3 && !controls.is('back')) {
    backTap = false
    if (session?.situation === 'incoming') session.choose('stepBack')
  }
}

function liveInput(): Live {
  const rad = (Math.PI * 2 * 2.54) / (prefs.cm360 * prefs.dpi)
  const axis = (p: Action, n: Action) => (controls.is(p) ? 1 : 0) - (controls.is(n) ? 1 : 0)
  return {
    input: {
      forward: axis('forward', 'back') || -devices.y, strafe: axis('right', 'left') || devices.x, block: controls.is('block'), crouch: controls.is('crouch'),
      dyaw: -controls.dx * rad - devices.yaw, dpitch: (-controls.dy * rad - devices.pitch) * (prefs.invert ? -1 : 1),
    },
    holding: (t) => (t in controls.binds && controls.is(t as Action)) || (t === 'slash' && controls.is('altSlash')) || (t === 'overhead' && controls.is('altOverhead')),
  }
}

// ---------- HUD ----------

function buildHud() {
  hud.innerHTML = `<div class="topbar"><div class="l"></div><div class="pips"></div><div class="r"></div></div>
    <div class="foe"></div><div class="center"></div><div class="toast" aria-live="polite"></div><div class="aid"></div><div class="analysis"></div>
    <div class="plate"></div><div class="vitals"></div><div class="held"></div><div id="sheet"></div>`
}
const set = (el: HTMLElement, html: string) => {
  // Compare against the source string: innerHTML is normalised by the browser.
  if ((el as HTMLElement & { src?: string }).src !== html) {
    ;(el as HTMLElement & { src?: string }).src = html
    el.innerHTML = html
  }
}
const TONE: Record<string, string> = { shrugged: 'good', countered: 'top', blocked: 'good', guarded: 'good', avoided: 'good', stopped: 'good', hit: 'bad', kicked: 'bad' }
const WORD: Record<string, string> = { shrugged: 'did not stun you', countered: 'countered', blocked: 'blocked', guarded: 'protected', avoided: 'avoided', stopped: 'stopped', hit: 'hit you', kicked: 'kick-stunned you' }

/** Bars keep showing what was just lost for a moment, as a darker strip. */
const trail = { hp: 1, st: 1, foe: 1, last: 0 }
function lag(k: 'hp' | 'st' | 'foe', value: number, dt: number) {
  trail[k] = value >= trail[k] ? value : Math.max(value, trail[k] - dt * (0.12 + (trail[k] - value) * 1.6))
  return trail[k]
}
const meter = (cls: string, value: number, ghost: number) =>
  `<div class="${cls}"><i class="lost" style="width:${(ghost * 100).toFixed(1)}%"></i><i class="now" style="width:${(value * 100).toFixed(1)}%"></i></div>`
const BLADE = 'M31 4 L36 2 L35 7 L15 29 L11 25 Z M8 23 L17 32 L15 34 L12 32 L6 38 L2 34 L8 28 L6 25 Z'
const EMBLEM = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="${BLADE}"/><path d="${BLADE}" transform="matrix(-1 0 0 1 40 0)"/></svg>`

function updateHud(now: number) {
  const s = session!
  const w = s.world
  const spar = s.o.mode === 'spar'
  const xs = s.tracker.s.exchanges
  set($('.topbar .l', hud), `${room ? 'Online duel' : spar ? s.o.style.name : s.drill.name}<small>${spar || s.auto ? `Against a ${s.enemyClass().toLowerCase()} with ${/^[AEIOU]/.test(s.enemyName()) ? 'an' : 'a'} ${s.enemyName().toLowerCase()}` : s.drill.goal}</small>`)
  set($('.topbar .r', hud), spar
    ? `${s.score.you} : ${s.score.them}<small>${s.points} points, ${pct(s.speed)} speed</small>`
    : s.auto ? `${s.decisions.filter((d) => d.grade === 'best').length} of ${s.decisions.length} best<small>${s.points} points</small>`
      : `${pct(s.speed)} speed<small>${s.streak ? `${s.streak} in a row` : `${s.passes} of ${s.reps} passed`}, ${s.points} points</small>`)
  const pips = spar ? '' : s.auto
    ? s.decisions.map((d) => `<i class="${d.grade === 'best' ? 'top' : d.grade === 'fine' ? 'good' : 'bad'}"></i>`).join('')
    : Array.from({ length: Math.max(s.length, xs.length) }, (_, i) => `<i class="${xs[i] ? (xs[i].result ? TONE[xs[i].result!] : 'now') : ''}"></i>`).join('')
  set($('.pips', hud), pips)
  set($('.center', hud), readout.html(w, now))
  updateFoe(s)
  const t = $('.toast', hud)
  const showToast = toast && now < toast.until && s.state === 'fighting'
  t.className = `toast ${showToast ? toast!.tone : ''}`
  if (t.textContent !== (showToast ? toast!.text : '')) t.textContent = showToast ? toast!.text : ''

  const quiet = s.state === 'fighting'
  const dt = Math.min(0.1, (now - trail.last) / 1000)
  trail.last = now
  const [me, foe] = w.f
  const hp = Math.max(0, me.hp / me.maxHp), st = me.stamina / me.maxStamina, fhp = Math.max(0, foe.hp / foe.maxHp)
  const change = readout.staminaChange(now)
  set($('.vitals', hud), `<div class="badge">${EMBLEM}</div><div class="meters">${meter('hp', hp, lag('hp', hp, dt))}${meter('st', st, lag('st', st, dt))}</div>${change ? `<b class="change ${change > 0 ? 'up' : 'down'}">${change > 0 ? '+' : '&minus;'}${Math.abs(change)}</b>` : ''}`)
  $('.plate', hud).hidden = !quiet
  set($('.plate', hud), `${meter('foehp', fhp, lag('foe', fhp, dt))}<small>${s.enemyClass()}</small><b>${s.enemyName()}</b>`)
  const wpn = WEAPONS[me.loadout[me.slot]]
  $('.held', hud).hidden = !quiet
  set($('.held', hud), `${wpn.name}${me.offhand ? `<small class="${canThrowKnife(me) ? '' : 'off'}">${WEAPONS[me.offhand].name} &times; ${me.ammo}<span>${me.ammo <= 0 ? 'none left' : canThrowKnife(me) ? keyName(controls.binds.knife) : 'needs a one-handed weapon'}</span></small>` : ''}`)

  // Coaching aids
  let aid = ''
  if (quiet && !s.auto && s.showAids()) {
    const e = w.f[1]
    if (isLive(e) && e.move!.type !== 'kick' && e.move!.type !== 'throw') {
      const span = 900, eta = Math.min(span, impactEta(e, w.f[0]))
      const win = (rules.guardMs / span) * 100
      aid += `<div class="swing"><div class="track"><div class="win" style="width:${win}%"></div><div class="dot" style="left:${(100 - (eta / span) * 100).toFixed(1)}%"></div></div><p><span>Too early to counter</span><span>Counter now</span></p></div>`
    }
    if (s.hint && foe.phase !== 'down') aid += `<div class="hint"><b>${s.hint.plan.label}</b><span>${keysFor(s.hint.plan.id)}</span></div>`
  }
  set($('.aid', hud), aid)
  const beside = s.auto && s.lastDecision && s.state !== 'feedback' && s.state !== 'review'
  $('.analysis', hud).hidden = !beside
  if (beside) set($('.analysis', hud), analysis(s.lastDecision!, 'side'))
  updateSheet()
}

/** Should their attack be named right now? */
const naming = (s: Session) => prefs.names === 'always' || (prefs.names === 'decide' && s.auto)
const feintedFrom = (s: Session) => s.tracker.open?.types.at(-2) ?? null

function updateFoe(s: Session) {
  const el = $('.foe', hud)
  const w = s.world
  el.hidden = s.state === 'review' || w.f[1].phase === 'down'
  if (el.hidden) return
  const p = scene.labelPoint(w)
  const act = naming(s) ? foeAction(w, feintedFrom(s)) : null
  set(el, `${act ? `<div class="act ${act.tone}">${act.text}${act.sub ? `<small>${act.sub}</small>` : ''}</div>` : ''}
    ${p.side ? `<div class="turn">${p.side < 0 ? '&larr; Turn left' : 'Turn right &rarr;'}</div>` : shield('foe', w.f[1].stamina / w.f[1].maxStamina)}`)
  const half = el.offsetWidth / 2 + 14
  el.style.left = `${Math.max(half, Math.min(innerWidth - half, p.x))}px`
  el.style.top = `${Math.max((touch ? 58 : 130) + el.offsetHeight, p.y)}px`
}

let sheetKey = ''
function updateSheet() {
  const s = session!
  const k = s.state === 'fighting' ? '' : `${s.state}${s.reps}.${s.decisions.length}.${s.score.you}.${s.score.them}`
  if (k === sheetKey) return
  sheetKey = k
  const el = $('#sheet', hud)
  el.innerHTML = s.state === 'frozen' ? frozenSheet(s) : s.state === 'feedback' ? analysis(s.lastDecision!, 'sheet') : s.state === 'review' ? reviewSheet(s) : ''
  hud.dataset.state = s.state
  if (s.state === 'review' || s.state === 'feedback') {
    devices.reset()
    el.querySelector('.sheet')?.insertAdjacentHTML('beforeend', `<div class="controls">
      <button class="go" data-hud="next">${room?.ready ? 'Waiting for opponent…' : room ? 'Rematch' : 'Continue'}</button>
      ${s.state === 'review' && s.o.mode !== 'spar' ? '<button class="quiet" data-hud="retry">Retry</button>' : ''}
      <button class="quiet" data-hud="quit">Leave</button></div>`)
  }
  const c = el.querySelector('canvas')
  if (c) {
    const lanes = s.rec.lanes
    const first = Math.max(0, (lanes[1].find((x) => x.phase !== 'idle')?.from ?? 0) - 250)
    drawTimeline(c, s.rec, first, Math.max(first + 1500, s.world.t - 500))
  }
}
const cap = (t: string) => t[0].toUpperCase() + t.slice(1)
/** Says exactly what is happening, unless you asked to read the swing yourself. */
function question(s: Session): string {
  const e = s.world.f[1]
  const named = naming(s)
  switch (s.situation) {
    case 'incoming': {
      if (!named) return 'They are attacking. What do you do?'
      if (!e.move || s.world.projectiles.length) return 'A knife is coming. What do you do?'
      const what = e.move.type === 'throw' ? 'thrown knife' : moveName(e.move)
      const from = feintedFrom(s)
      return `<mark>${cap(what)}</mark> ${from ? `feinted from ${from}` : 'incoming'}. What do you do?`
    }
    case 'riposte': return 'You blocked it. What now?'
    case 'theyBlock': return 'They raised their block. What now?'
    case 'opening':
      if (e.phase === 'stunned') return 'They are stunned. What do you do?'
      return named && e.move ? `Their ${moveName(e.move)} ${e.phase === 'blocked' ? 'was stopped' : 'is over'}. What do you do?` : 'They are recovering. What do you do?'
    case 'initiative': return 'You landed it, so you have the initiative. Follow up?'
    default: return s.decisions.length ? 'Their attack is over. Your turn?' : 'Nobody has the initiative. How do you start?'
  }
}
function frozenSheet(s: Session) {
  const how = (id: PlanId) => {
    if (id === 'block') return `hold ${key('block')}<span class="holdbar"><i></i></span>`
    if (id === 'continue') return `${key((s.world.f[0].move?.type ?? 'slash') as Action)} again`
    return keysFor(id)
  }
  return `<div class="sheet"><header><h2>${question(s)}</h2></header>
    <ul class="opts">${s.choices.map((p) => `<li>${p.label}<span>${how(p.id)}</span></li>`).join('')}</ul></div>`
}
const GRADE = { best: ['Best choice', 'good'], fine: ['That works', 'good'], poor: ['Not here', 'bad'] } as const
/** The verdict on a choice: beside the fight, or as a sheet that waits for you. */
function analysis(d: Decision, where: 'side' | 'sheet') {
  const rows = d.ranked.slice(0, 3)
  const mine = d.ranked.find((r) => r.plan === d.chosen)
  if (mine && !rows.includes(mine)) rows.push(mine)
  const [title, tone] = d.chosen ? GRADE[d.grade] : ['Out of time', 'bad']
  const list = rows.map((r) => `<li class="${r === mine ? 'mine' : ''}"><span class="n">${d.ranked.indexOf(r) + 1}</span><span>${r.plan.label}${r === mine ? ' (you)' : ''}</span><span>${r.why}</span></li>`).join('')
  const time = `<p>${(d.ms / 1000).toFixed(1)} s to decide</p>`
  if (where === 'side' && touch) return `<b>${title} · ${rows[0]?.plan.label ?? ''}</b>`
  if (where === 'side') return `<header><h2 class="${tone}">${title}</h2>${time}</header><ol class="log">${list}</ol><p class="keysline">${key('analysis')} ${prefs.pauseReview ? 'stop pausing here' : 'pause on this every time'}</p>`
  return `<div class="sheet"><header><h2 class="${tone}">${title}</h2>${time}</header><ol class="log ranked">${list}</ol>
    <p class="keysline">${d.chosen?.id === 'block' ? `Keep holding ${key('block')} and press ${kbd('Space')} to continue` : `${kbd('Space')} continue`} &nbsp; ${key('analysis')} ${prefs.pauseReview ? 'stop pausing here' : 'pause every time'}</p></div>`
}
const w0 = (s: Session) => s.world.f[0].phase === 'down'
function describe(x: Exchange) {
  const name = x.types.join(', then ')
  return (x.heavy ? 'heavy ' : '') + name
}
function reviewSheet(s: Session) {
  if (s.o.mode === 'spar') {
    const xs = s.tracker.s.exchanges.filter((x) => x.result)
    const worst = (['slash', 'overhead', 'stab', 'kick', 'jab'] as const)
      .map((t) => ({ t, n: xs.filter((x) => x.types.at(-1) === t && TONE[x.result!] === 'bad').length, of: xs.filter((x) => x.types.at(-1) === t).length }))
      .filter((x) => x.n).sort((a, b) => b.n - a.n)
    const fooled = xs.filter((x) => x.types.length > 1 && TONE[x.result!] === 'bad').length
    return `<div class="sheet"><header><h2 class="${s.passed ? 'good' : 'bad'}">${s.passed ? 'You won' : 'You lost'}</h2><p>${s.score.you} : ${s.score.them}</p></header>
      <p>You dealt with ${xs.filter((x) => TONE[x.result!] !== 'bad').length} of ${xs.length} attacks, ${xs.filter((x) => x.result === 'countered').length} by counter.</p>
      ${worst.length ? `<p>What got through: ${worst.map((x) => `${x.t} (${x.n} of ${x.of})`).join(', ')}.${fooled ? ` ${fooled} of those followed a feint.` : ''}</p>` : ''}
      <p class="keysline">${kbd('Space')} fight again &nbsp; ${kbd('Esc')} pause or leave</p></div>`
  }
  const head = `<header><h2 class="${s.passed ? 'good' : 'bad'}">${s.passed ? (s.mastered ? 'Passed. Drill mastered' : 'Passed') : w0(s) ? 'You were taken down' : 'Not yet'}</h2><p>${s.progress || (s.passed ? '' : s.auto ? s.decisions.some((d) => d.grade === 'poor') ? 'At least one choice cost you' : w0(s) ? 'You ran out of health' : 'Right choices, but something got through' : s.drill.goal)}</p></header>`
  const rows = s.auto
    ? s.decisions.map((d, i) => `<li><span class="n">${i + 1}</span><span>${d.chosen?.label ?? 'No answer'}</span><span class="${d.grade === 'poor' ? 'bad' : d.grade === 'best' ? 'top' : 'good'}">${d.grade === 'best' ? 'Best choice' : `${d.ranked[0].plan.label} was better. ${d.ranked[0].why}`}</span></li>`).join('') +
      s.tracker.s.exchanges.filter((x) => TONE[x.result ?? 'avoided'] === 'bad').map((x) => `<li><span class="n"></span><span>${cap(describe(x))} <span class="bad">${WORD[x.result!]}</span></span><span>${x.note}</span></li>`).join('')
    : s.tracker.s.exchanges.map((x, i) => `<li><span class="n">${i + 1}</span><span>${describe(x)}: <span class="${TONE[x.result ?? 'avoided']}">${WORD[x.result ?? 'avoided']}</span></span><span>${x.note}</span></li>`).join('')
  return `<div class="sheet">${head}<canvas role="img" aria-label="Timeline of the string"></canvas>${s.passed ? '' : legendHtml()}
    <ol class="log">${rows}</ol>
    <p class="keysline">${s.passed && !s.o.pauseReview ? 'Next string coming up. ' : ''}${kbd('Space')} new string &nbsp; ${kbd('Enter')} same string again &nbsp; ${kbd('Esc')} pause or leave</p></div>`
}

function react(events: SimEvent[], now: number) {
  const s = session!
  readout.feed(events, now)
  for (const x of s.settled) {
    const bad = TONE[x.result!] === 'bad'
    // The readout already says what went right; this explains what went wrong.
    if (bad) toast = { text: x.note, tone: 'bad', until: now + 2400 }
  }
  s.settled = []
}

// ---------- Loop ----------

function freshDemo() {
  const kit = LOADOUTS.find(l => l.id === prefs.loadout) ?? LOADOUTS[0]
  const cls = prefs.enemyClass === 'random' ? 'vanguard' : prefs.enemyClass
  const foe = prefs.enemy === 'random' ? 'dane_axe' : prefs.enemy
  const w = makeWorld([...kit.weapons], [foe], 260, [kit, { cls }])
  const r = { rng: 11 }
  const mk = (n: number) => makeBrain(Array.from({ length: 60 }, () => STYLES[n].next(r)), { block: 0.6, counter: 0.3, reaction: 220 }, 40 + n)
  w.f.forEach((f) => (f.hp = 1e6))
  demo = { w, brains: [mk(1), mk(3)] }
}

let last = performance.now()
let guestTime = 0
let demoAcc = 0
function frame(now: number) {
  requestAnimationFrame(frame)
  const ms = Math.max(0, Math.min(100, now - last))
  last = now
  devices.poll(now, ms)
  if (session) {
    if (!paused) pollHeld(now)
    let events: SimEvent[] = []
    const before = room && !room.host ? guestTime : session.world.t
    if (!paused || room) {
      events = room ? room.update(ms, liveInput()) : session.update(ms, liveInput())
      // Keep unused mouse movement for the next tick when time is slowed.
      if (room || session.world.t !== before || session.state !== 'fighting') {
        controls.dx = controls.dy = devices.yaw = devices.pitch = 0
      }
    }
    const passed = session.state === 'review' && session.passed && session.o.mode === 'drill'
    if (passed && (prefs.best[session.drill.id] ?? 0) < session.streak) { prefs.best[session.drill.id] = session.streak; save() }
    if (passed && session.mastered && !prefs.mastered.includes(session.drill.id)) { prefs.mastered.push(session.drill.id); save() }
    playEvents(events)
    scene.effects(session.world, events)
    react(events, now)
    scene.setFirstPerson(prefs.view === 'first')
    scene.render(session.world, Math.max(0, session.world.t - before) / 1000, ms / 1000, prefs.view, prefs.hitboxes)
    guestTime = session.world.t
    updateHud(now)
    return
  }
  if (prefs.tab === 'armory') return
  scene.setFirstPerson(false)
  if (lesson) {
    const was = Math.floor(lesson.at)
    if (lesson.playing) {
      lesson.at += (ms * lesson.rate) / DT
      if (lesson.at >= lesson.frames.length - 1) lesson.at = 0
    }
    const i = Math.min(lesson.frames.length - 1, Math.floor(lesson.at))
    const ev = i > was ? lesson.frames.slice(was + 1, i + 1).flatMap((f) => f.events) : []
    if (lesson.playing) { playEvents(ev); scene.effects(lesson.frames[i].w, ev) }
    scene.render(lesson.frames[i].w, lesson.playing && i > was ? (ms * lesson.rate) / 1000 : Infinity, ms / 1000, 'side', prefs.hitboxes)
    const tl = document.querySelector<HTMLCanvasElement>('#tl')
    if (tl) drawTimeline(tl, lesson.rec, 0, lesson.l.length, lesson.frames[i].w.t)
    return
  }
  if (!demo || demo.w.t > 45000) freshDemo()
  demoAcc += ms * 0.6
  while (demoAcc >= DT) {
    demoAcc -= DT
    const ev = step(demo!.w, [think(demo!.w, demo!.brains[0], 0), think(demo!.w, demo!.brains[1], 1)])
    scene.effects(demo!.w, ev)
  }
  scene.render(demo!.w, (ms * 0.6) / 1000, ms / 1000, 'orbit', prefs.hitboxes)
}
renderMenu()
requestAnimationFrame(frame)

// Lets automated checks read the running fight.
if (import.meta.env.DEV) Object.assign(window, { __cc: { get session() { return session }, controls, scene, prefs } })
