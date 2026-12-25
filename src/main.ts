import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/cinzel/600.css'
import './style.css'
import { mountArmory } from './view/armory'
import { Scene } from './view/scene'
import { ACTION_NAMES, BIND_GROUPS, Controls, toggleFullscreen, keyName, mainKey, lockPointer, type Action } from './input'
import { RecapView } from './view/recap'
import { audio, playEvents, unlockAudio } from './audio'
import { Session, Recorder, pct, type Decision, type Live, type Mode, type Options } from './session'
import { DRILLS, LEVELS, STYLES, type Level } from './engine/drills'
import { LESSONS, record, type Frame, type Lesson } from './engine/lessons'
import { LOADOUTS, MELEE_IDS, SHIELD_IDS, WEAPONS, DATA_COMMIT, isStrike, shieldStats, type MoveType, type ShieldId, type Strike } from './engine/weapons'
import { CLASSES, CLASS_IDS, SUBCLASSES, SUBCLASS_IDS, resolveClass, type Subclass } from './engine/classes'
import { RULE_DEFS, RULE_KEYS, loadRules, rules, setRule, type RuleKey } from './engine/rules'
import { answerNow, DT, canThrowKnife, shieldInHand, impactEta, isLive, makeWorld, step, type Press, type SimEvent, type World } from './engine/sim'
import { makeBrain, think } from './engine/brain'
import { isHeavy, type PlanId } from './engine/coach'
import type { Exchange } from './engine/tracker'
import { drawTimeline, legendHtml } from './timeline'
import { Readout, foeAction, moveName, shield } from './readout'

import { Devices, touch } from './devices'
import { Room, createSeal } from './net/room'
import { startTicker } from './net/ticker'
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
let stopTicker: (() => void) | undefined
function leaveRoom(reason = '') {
  attempt++
  stopTicker?.()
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
    stopTicker?.()
    stopTicker = startTicker(background)
    room = new Room(host, seal, prefs.loadout, begin, leaveRoom, text => status.textContent = text)
  } catch (err) {
    if (id === attempt) leaveRoom(String(err))
  }
}

// ---------- Saved preferences ----------

const prefs = {
  tab: 'spar' as Tab, lesson: 'phases', drill: 'counter', style: 'turtle', level: 'normal' as Level, loadout: 'officer', enemy: 'longsword', enemyClass: 'Officer' as Subclass | 'random', enemyShield: 'none' as ShieldId | 'none', myShield: 'kit' as ShieldId | 'none' | 'kit', pauseReview: touch,
  decideVs: 'style' as 'style' | 'drill', until: 'death' as 'death' | 'string', start: 'close' as 'close' | 'far', armory: 'weapons' as 'weapons' | 'classes' | 'shields',
  length: 3, speed: 0.5, sparSpeed: 1, adapt: true, hints: 'fade' as Options['hints'], limit: 0, autoFace: false,
  names: 'always' as 'always' | 'decide' | 'off',
  view: 'third' as 'first' | 'third', dpi: 800, cm360: 30, invert: false, fov: 100, volume: 0.5, hitboxes: false,
  mastered: [] as string[], best: {} as Record<string, number>,
}
type Tab = 'learn' | 'drill' | 'decide' | 'spar' | 'online' | 'armory' | 'settings'
try {
  const saved = JSON.parse(localStorage.getItem('cc.prefs') ?? '{}')
  // Preferences from before the turtle became the starting opponent would hide it.
  if (!saved.level) for (const k of ['style', 'enemyClass', 'sparSpeed']) delete saved[k]
  // Every visit opens on Spar, wherever you left off.
  Object.assign(prefs, saved, { tab: 'spar' })
} catch { /* storage unavailable */ }
// The class picker used to list only the three classes.
prefs.enemyClass = ({ knight: 'Officer', footman: 'Man-at-Arms', vanguard: 'Devastator' } as Record<string, Subclass>)[prefs.enemyClass] ?? prefs.enemyClass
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
let recap: RecapView | null = null
let lesson: { l: Lesson; frames: Frame[]; rec: Recorder; at: number; playing: boolean; rate: number } | null = null
let demo: { w: World; brains: ReturnType<typeof makeBrain>[] } | null = null
let toast: { text: string; tone: string; until: number } | null = null
let readout = new Readout()
/** Set while the browser is switching to or from fullscreen, which can briefly drop the mouse. */
let starting = false
/** A finished round has given the mouse back so you can click its buttons. */
let released = false

const key = (a: Action) => `<kbd>${keyOf(a)}</kbd>`
const keyOf = (a: Action) => touch ? ACTION_NAMES[a].split(' (')[0] : keyName(mainKey(controls.binds[a]))
/** The wheel cannot be held, so a heavy from it needs left click as well. */
const heavyKey = (a: Action) => (!touch && mainKey(controls.binds[a]).startsWith('Wheel') ? `${key(a)} and hold ${key('slash')}` : `hold ${key(a)}`)
const kbd = (s: string) => `<kbd>${s}</kbd>`

/** Which real keys perform a plan. */
function keysFor(id: PlanId): string {
  const [verb, type] = id.split(':') as [string, Action]
  const press = !type ? '' : isHeavy(id) ? heavyKey(type) : key(type)
  switch (verb) {
    case 'counter': return `hold ${key('block')} then ${press}`
    case 'attack': case 'feint': return press
    case 'duck': return key('crouch')
    case 'matrix': return `${key('crouch')} + ${key('back')}`
    case 'jump': return key('dodge')
    case 'continue': return 'let it go'
    case 'cancel': return key('feint')
    case 'stepBack': return key('back')
    case 'dodgeBack': return `${key('back')} + ${key('dodge')}`
    case 'dodgeLeft': return `${key('left')} + ${key('dodge')}`
    case 'dodgeRight': return `${key('right')} + ${key('dodge')}`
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
  if (prefs.tab === 'armory') mountArmory($('.page'), scene.scene.environment, prefs.armory, (t) => { prefs.armory = t; save() })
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
  const sub = SUBCLASSES[prefs.enemyClass], c = CLASSES[sub.cls]
  const shield = prefs.enemyShield !== 'none' && prefs.enemy !== 'random' && WEAPONS[prefs.enemy].twoHanded ? ` ${WEAPONS[prefs.enemy].name} needs both hands, so the shield stays on their back.` : ''
  return `${c.name}: ${c.hp} health, ${c.stamina} stamina, ${pct(c.speed)} speed. Axes do ${pc(c.chop)} damage to them, maces ${pc(c.blunt)}.${shield}`
}
const SHIELD_OPTIONS = SHIELD_IDS.map((id): [string, string] => [id, shieldStats(id).name])
/** Your loadout, with the shield you picked. */
function myKit() {
  const kit = LOADOUTS.find(l => l.id === prefs.loadout) ?? LOADOUTS[0]
  return prefs.myShield === 'kit' ? kit : { ...kit, shield: prefs.myShield === 'none' ? undefined : prefs.myShield }
}
function shieldNote() {
  const kit = myKit()
  if (!kit.shield) return ''
  const one = kit.weapons.filter((w) => !WEAPONS[w].twoHanded)
  return one.length ? `You hold the ${shieldStats(kit.shield).name.toLowerCase()} with ${one.map((w) => WEAPONS[w].name.toLowerCase()).join(' or ')}.${kit.offhand ? ' It takes the hand you throw knives with.' : ''}` : 'Your weapons need both hands, so the shield stays on your back.'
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
  select('myShield', 'Your shield', [['kit', 'From the loadout'], ['none', 'None'], ...SHIELD_OPTIONS]) +
  select('enemyShield', 'Their shield', [['none', 'None'], ...SHIELD_OPTIONS]) +
  `<p class="classnote" id="shieldnote">${shieldNote()}</p>` +
  select('enemyClass', 'Their class', [['random', 'Random each time'], ...SUBCLASS_IDS.map((id): [string, string] => [id, `${CLASSES[SUBCLASSES[id].cls].name} · ${id}`])]) +
  select('enemy', 'Their weapon', [['random', 'Random each time'], ...MELEE_IDS.map((id): [string, string] => [id, WEAPONS[id].name])]) +
  `<p class="classnote" id="classnote">${classNote()}</p>` +
  select('names', 'Name their attacks', NAMES)

const levelPicker = () => select('level', 'Difficulty', LEVELS.map((l): [string, string] => [l, cap(l)]))
const startPicker = () => select('start', 'Starting distance', [['close', 'Within reach'], ['far', 'Far enough to run']])
const styleNote = () => STYLES.find((s) => s.id === prefs.style)?.blurb ?? ''
const styleList = (pressed: boolean) => `<ul class="rows">${STYLES.map((s) => choice('style', s.id, pressed && prefs.style === s.id, s.name, s.blurb)).join('')}</ul>`
function drillList(pressed = true) {
  return `<ul class="rows">${DRILLS.map((d) => {
    const done = prefs.mastered.includes(d.id)
    const best = prefs.best[d.id]
    return choice('drill', d.id, pressed && prefs.drill === d.id, d.name, d.blurb, done ? 'Mastered' : best ? `Best streak ${best}` : '', done)
  }).join('')}</ul>`
}

function page(): string {
  switch (prefs.tab) {
    case 'online':
      return `<h2>Online duel</h2><p>Choose your class, then host a private room or enter a friend's code. The duel starts when both players connect.</p>
        <div id="lobby">${myGear()}<button class="go" data-act="host">Host room</button>
        <label class="field">Room code<input id="code" maxlength="7" autocomplete="off" autocapitalize="characters" placeholder="ABC123"></label>
        <button class="quiet" data-act="join">Join room</button></div>
        <p id="status" role="status"></p><p class="lead">Uses public test servers. Direct connections can reveal your IP to your opponent. The host's combat rules apply. Opening the menu leaves the duel running. The host can switch windows, but on a phone the host has to keep the page open.</p>`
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
      return `<p class="lead">A fight that freezes at every choice. Press the move you would make; it plays out, then stops at the next one. ${touch ? 'Tap your answer from the list. Swipe to aim, even while it is frozen.' : 'Tap an attack for a light, hold it for a heavy. You still aim with the mouse, even while it is frozen.'}</p>
        <div class="fields">${gear()}
          ${select('until', 'Keep going until', [['death', 'One of you goes down'], ['string', 'Their string of attacks ends']])}
          ${prefs.until === 'string' ? slider('length', 'Attacks in a row', 1, 8, 1, SHOW.length!) : startPicker()}
          ${select('limit', 'Time to decide', [['0', 'No limit'], ['3', '3 seconds'], ['1.5', '1.5 seconds'], ['0.8', '0.8 seconds'], ['0.5', '0.5 seconds']])}
          <div class="field" style="justify-content:end;gap:8px">${check('pauseReview', 'Pause to show the analysis')}${check('autoFace', 'Turn toward them for me')}</div>
        </div>
        <h2>Fight an opponent</h2>${levelPicker()}${styleList(prefs.decideVs === 'style')}
        <h2>Or practise one pattern</h2>${drillList(prefs.decideVs === 'drill')}`
    case 'spar':
      return `<p class="lead">A full bout against one kind of opponent. Afterwards you can replay it swing by swing.</p>
        <div class="fields">${select('style', 'Opponent', STYLES.map((s): [string, string] => [s.id, s.name]))}${levelPicker()}<p class="classnote" id="stylenote">${styleNote()}</p>${gear()}
          ${slider('sparSpeed', 'Speed', 0.3, 1.2, 0.05, pct)}
          ${select('hints', 'Hints and timing bar', [['fade', 'Below 80% speed'], ['always', 'Always'], ['off', 'Never']])}
          ${startPicker()}
          <div class="field" style="justify-content:end">${check('autoFace', 'Turn toward them for me')}</div>
        </div>`
    case 'settings':
      return settingsPage()
  }
}

let bindNote = ''
function settingsPage() {
  const src = { game: 'Game data', wiki: 'Wiki', player: 'You', video: 'Footage', estimate: 'Estimate' }
  const slot = (a: Action, n: 0 | 1) => `<button data-bind="${a}" data-slot="${n}" aria-label="${ACTION_NAMES[a]}, ${n ? 'alternative' : 'main'} key" class="${controls.binds[a][n] ? '' : 'empty'}">${controls.binds[a][n] ? keyName(controls.binds[a][n]) : n ? 'Add' : 'Not set'}</button>`
  return `
    <h2>Controller</h2>
    <p>Left stick moves, right stick looks. Hold L3 for alternate attacks. Tap R3 to jab or hold to crouch.</p>
    <p>RT/R2 slashes, LT/L2 blocks. LB/L1 swings overhead, RB/R1 stabs. Press both bumpers to throw. Hold an attack for a heavy.</p>
    <p>A/× jumps, dodges while moving, or continues, B/○ kicks, X/□ cancels, Y/△ attacks with special. D-pad left/right cycles weapons, down throws a knife, up waits in Decide. View or touchpad changes camera. Menu pauses.</p>
    <h2>Touch</h2><p>Move with the left stick. Drag open space or slide on an attack to aim. Hold Block and tap the matching attack to counter. When the attacks turn gold, any of them ripostes. Hold an attack for a heavy. In Decide, tap your answer from the list. Rotate to landscape for more space.</p>
    <h2>Controls</h2>
    <p class="lead">Click a key, then press the new key, mouse button or wheel direction. Backspace clears it and Esc leaves it. Each control can have two.</p>
    <p class="bindnote" id="bindnote" aria-live="polite">${bindNote}</p>
    ${BIND_GROUPS.map(([name, list]) => `<div class="binds"><h3>${name}</h3>${list.map((a) => `<div><span>${ACTION_NAMES[a]}</span>${slot(a, 0)}${slot(a, 1)}</div>`).join('')}</div>`).join('')}
    <div class="controls"><button class="quiet" data-act="resetbinds">Reset controls</button></div>
    <p class="lead">The wheel cannot be held down. For a heavy overhead or stab, scroll and then hold ${key('slash')}. A quick click there feints into a slash instead.</p>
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
  return `<div class="foot"><button class="go" data-act="start">Start</button><button class="quiet" data-act="fullscreen">Fullscreen</button><p>${touch ? '' : controls.binds.crouch.includes('ControlLeft') ? 'In a window, crouching while walking forward is Ctrl+W, which closes the tab. The browser will ask first. Fullscreen in Chrome or Edge avoids it, or rebind crouch in Settings.' : `Esc pauses, and ${keyOf('camera')} switches between first and third person.`}</p></div>`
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
    if (prefs.tab === 'decide') prefs.decideVs = d.style ? 'style' : 'drill'
    save()
    menu.querySelectorAll('[aria-pressed]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
  }
  else if (d.bind) {
    b.textContent = 'Press a key'
    b.classList.add('waiting')
    const a = d.bind as Action, n = Number(d.slot) as 0 | 1
    void controls.rebind(a, n).then((lost) => {
      bindNote = lost ? `${ACTION_NAMES[lost]} was on that key. ${mainKey(controls.binds[lost]) ? `It is now on ${keyOf(lost)}.` : 'It has no key now.'}` : ''
      refreshPage()
      menu.querySelector<HTMLElement>(`[data-bind="${a}"][data-slot="${n}"]`)?.focus({ preventScroll: true })
    })
  }
  else if (d.act === 'start') void begin()
  else if (d.act === 'fullscreen') void fullscreen()
  else if (d.act === 'resetbinds') { controls.reset(); bindNote = ''; refreshPage() }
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
  if (['loadout', 'enemyClass', 'enemy', 'enemyShield', 'myShield'].includes(k)) freshDemo()
  const out = el.parentElement!.querySelector('output')
  if (out) out.textContent = SHOW[k]!(v as number)
  if (['enemyClass', 'enemy', 'enemyShield'].includes(k)) $('#classnote').textContent = classNote()
  if (k === 'style') $('#stylenote').textContent = styleNote()
  if (prefs.tab !== 'online' && (k === 'loadout' || k === 'myShield')) $('#shieldnote').textContent = shieldNote()
  save()
  if (k === 'until') { refreshPage(); $('[data-pref="until"]').focus() }
})

// ---------- Learn ----------

const TRY: Record<string, string> = {
  block: 'pressure', riposte: 'riposte', counter: 'counter', rally: 'counter', early: 'pressure', heavy: 'pressure', feint: 'feintkick', counterfeint: 'feints',
  kick: 'feintkick', kickfail: 'feints', jab: 'jab', combo: 'pressure', dodge: 'whiff', duck: 'whiff', matrix: 'whiff', jump: 'feints', running: 'mix', shield: 'pressure', throw: 'knives', initiative: 'mix', accel: 'tempo', drag: 'tempo', double: 'feints', phases: 'counter', alt: 'counter',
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
  const kit = opponent ? LOADOUTS.find(l => l.id === prefs.loadout) ?? LOADOUTS[0] : myKit()
  const untilDeath = mode === 'decide' && prefs.until === 'death'
  released = false
  session = new Session({
    mode, opponent, drill: DRILLS.find((d) => d.id === prefs.drill) ?? DRILLS[0], style: STYLES.find((s) => s.id === prefs.style) ?? STYLES[0],
    loadout: kit, enemyWeapon: prefs.enemy, enemyClass: prefs.enemyClass, enemyShield: prefs.enemyShield === 'none' ? null : prefs.enemyShield,
    level: opponent ? undefined : prefs.level,
    useStyle: mode === 'decide' && prefs.decideVs === 'style', untilDeath, farStart: prefs.start === 'far' && (mode === 'spar' || untilDeath),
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
  await toggleFullscreen(controls.binds)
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
  if (!touch && !room && !released) await lockPointer(canvas)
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
  el.innerHTML = `<div><h2>${room ? 'Duel still running' : 'Paused'}</h2><p>${title(session)}. ${session.o.mode === 'drill' ? session.drill.goal + '.' : ''}</p>
    <div class="controls"><button class="go" data-hud="resume">Resume</button>${!room && session.state === 'review' ? '<button class="quiet" data-hud="recap">Replay</button>' : ''}<button class="quiet" data-hud="fullscreen">Fullscreen</button><button class="quiet" data-hud="quit">Back to menu</button></div></div>`
  hud.append(el)
  $<HTMLElement>('[data-hud="resume"]', el).focus()
}
/** The fight you just had, beat by beat. The mouse is yours again while it is open. */
function openRecap() {
  if (!session || room || session.state !== 'review' || recap) return
  session.hold()
  recap = new RecapView(session, scene, {
    again: () => { closeRecap(); released = false; session!.start(false); sheetKey = 'recap'; readout = new Readout(); toast = null; void resume() },
    // Back to the result, with the mouse free for its buttons.
    exit: () => { closeRecap(); released = true; sheetKey = ''; void resume() },
    drill: (id) => { closeRecap(); prefs.tab = 'drill'; prefs.drill = id; save(); quit(); $(`[data-drill="${id}"]`).scrollIntoView({ block: 'center' }) },
  })
  paused = false
  controls.active = false
  controls.held.clear()
  $('.paused', hud)?.remove()
  hud.hidden = true
  document.exitPointerLock?.()
}
function closeRecap() {
  recap?.close()
  recap = null
  hud.hidden = false
}
function quit() {
  released = false
  stopTicker?.()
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
  const plan = (e.target as HTMLElement).closest<HTMLElement>('[data-plan]')?.dataset.plan
  if (plan) return void session?.choose(plan as PlanId, true)
  const act = (e.target as HTMLElement).closest<HTMLElement>('[data-hud]')?.dataset.hud
  if (act === 'next') controls.onKey('Space')
  else if (act === 'retry') controls.onKey('Enter')
  else if (act === 'quit') quit()
  else if (act === 'fullscreen') void fullscreen()
  else if (act === 'recap') openRecap()
  else if (act === 'resume' || (!touch && (e.target as HTMLElement).classList.contains('paused'))) void resume()
})
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && session && !paused && !starting && !recap && !released) pause() })
addEventListener('blur', () => { if (session && !starting && !recap && !released) pause() })
controls.onClick = () => { if (session && !paused && !starting && !released && !touch && !document.pointerLockElement) void lockPointer(canvas) }

controls.onKey = (code) => {
  if (!session) return false
  if (recap) return recap.key(code)
  // Esc also releases the mouse, which pauses: do not let the same press resume.
  if (code === 'Escape') { if (!paused) pause(); else if (performance.now() - pausedAt > 300) void resume(); return true }
  if (paused) return false
  if (session.state === 'feedback' || session.state === 'review') {
    if (room && (code === 'Space' || code === 'Enter')) {
      room.ready = true
      sheetKey = ''
      return true
    }
    if (!room && code === 'KeyR' && session.state === 'review') { openRecap(); return true }
    if (code === 'Space') { session.proceed(false); return true }
    if (code === 'Enter') { session.proceed(!session.bout); return true }
  }
  return false
}

/** How long block must be held to choose it. A counter starts with the same button. */
const HOLD_MS = 450
let blockFrom = 0
let backTap = false
/** In Decide, an attack key that is down: a tap picks the light, a hold the heavy. */
const HEAVY_MS = 260
let swing: { cmd: Strike; action: Action; at: number; heldFrom: number; blocking: boolean } | null = null
/** Crouch waits a moment for back, which makes it the matrix. */
let crouchFrom = 0
function decide(cmd: Parameters<Session['planFor']>[0], blocking = controls.is('block'), heavy = false) {
  const s = session!
  const id = s.planFor(cmd, blocking, controls.is('back') || devices.y > .3, (controls.is('right') || devices.x > .3 ? 1 : 0) - (controls.is('left') || devices.x < -.3 ? 1 : 0), heavy)
  blockFrom = crouchFrom = 0
  backTap = s.choosing = false
  swing = null
  if (id) s.choose(id)
}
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
  // The mouse stays yours to aim with here, so a click moves on instead of a button.
  if (session.state === 'feedback' && a === 'slash') return session.proceed()
  const alt = controls.is('alt')
  let p: Press | null = null
  if (a === 'altSlash') p = { cmd: 'slash', alt: true }
  else if (a === 'altOverhead') p = { cmd: 'overhead', alt: true }
  else if (a.startsWith('slot')) p = { cmd: 'swap', slot: Number(a.slice(4)) - 1 }
  else if (['slash', 'overhead', 'stab', 'special', 'jab', 'kick', 'knife', 'feint', 'dodge'].includes(a)) p = { cmd: a as MoveType | 'knife', alt }
  else if (a === 'throw') p = { cmd: canThrowKnife(session.world.f[0]) ? 'knife' : 'throw', alt }

  if (session.auto) {
    if (session.state !== 'frozen') return
    if (a === 'block') return void (blockFrom = performance.now())
    if (a === 'back') return void (backTap = true)
    if (a === 'crouch') return void (session.choosing = true, crouchFrom = performance.now())
    if (a !== 'wait' && !p) return
    const cmd = a === 'wait' ? 'wait' : p!.cmd
    if (cmd !== 'wait' && isStrike(cmd as MoveType)) {
      // Left click after a scroll is the hold that makes it heavy, not a new choice.
      if (swing && a === 'slash') return
      blockFrom = 0
      swing = { cmd: cmd as Strike, action: a, at: performance.now(), heldFrom: 0, blocking: controls.is('block') }
      session.choosing = true
      return
    }
    decide(cmd)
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
    if (session) session.choose(session.planFor('block', true, false, 0))
  }
  if (session?.state !== 'frozen') { swing = null; crouchFrom = 0 }
  if (swing) {
    const down = controls.is(swing.action) || controls.is('slash')
    if (down) swing.heldFrom ||= now
    const share = swing.heldFrom ? Math.min(1, (now - swing.heldFrom) / HEAVY_MS) : 0
    const bar = hud.querySelector<HTMLElement>('.heavybar')
    if (bar) { bar.hidden = !down; (bar.firstElementChild!.lastElementChild as HTMLElement).style.transform = `scaleX(${share})` }
    if (share >= 1) decide(swing.cmd, swing.blocking, true)
    // The wheel has no "up", so give left click a moment to follow it.
    else if (!down && (swing.heldFrom || now - swing.at > 320)) decide(swing.cmd, swing.blocking)
  } else if (crouchFrom && (controls.is('back') || now - crouchFrom > 200)) decide('crouch')
  if (session?.state === 'frozen' && devices.y > .5) backTap = true
  if (backTap && devices.y < .3 && !controls.is('back')) {
    backTap = false
    if (session?.situation === 'incoming' && !swing && !crouchFrom) session.choose('stepBack')
  }
}

function liveInput(): Live {
  if (released) controls.dx = controls.dy = 0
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

/** Who or what you are up against. */
const title = (s: Session) => room ? 'Online duel' : !s.styled ? s.drill.name : s.o.style.name + (s.o.level && s.o.level !== 'normal' ? ` (${s.o.level})` : '')
const an = (name: string) => `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name.toLowerCase()}`
function updateHud(now: number) {
  const s = session!
  const w = s.world
  const spar = s.o.mode === 'spar'
  const xs = s.tracker.s.exchanges
  set($('.topbar .l', hud), `${title(s)}<small>${spar || s.auto ? `Against ${an(s.enemyClass())} with ${an(s.enemyName())}` : s.drill.goal}</small>`)
  set($('.topbar .r', hud), spar
    ? `${s.score.you} : ${s.score.them}<small>${s.points} points, ${pct(s.speed)} speed</small>`
    : s.auto ? `${s.decisions.filter((d) => d.grade === 'best').length} of ${s.decisions.length} best<small>${s.bout ? `${s.score.you} : ${s.score.them} in bouts` : `${s.points} points`}</small>`
      : `${pct(s.speed)} speed<small>${s.streak ? `${s.streak} in a row` : `${s.passes} of ${s.reps} passed`}, ${s.points} points</small>`)
  const pips = spar ? '' : s.auto
    ? s.decisions.slice(-14).map((d) => `<i class="${d.grade === 'best' ? 'top' : d.grade === 'fine' ? 'good' : 'bad'}"></i>`).join('')
    : Array.from({ length: Math.max(s.length, xs.length) }, (_, i) => `<i class="${xs[i] ? (xs[i].result ? TONE[xs[i].result!] : 'now') : ''}"></i>`).join('')
  set($('.pips', hud), pips)
  set($('.center', hud), readout.html(w, now, { special: keyOf('special'), kick: keyOf('kick') }))
  if (touch) hud.dataset.answer = (s.state === 'fighting' && answerNow(w, 0, controls.is('block'))) || ''
  updateFoe(s)
  const t = $('.toast', hud)
  if (room && room.silence > 1500 && s.state === 'fighting') toast = { text: 'Waiting for your opponent’s connection', tone: 'bad', until: now + 300 }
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
  set($('.plate', hud), `${meter('foehp', fhp, lag('foe', fhp, dt))}<small>${s.enemyClass()}</small><b>${s.enemyName()}</b>${shieldBar(foe)}`)
  const wpn = WEAPONS[me.loadout[me.slot]]
  $('.held', hud).hidden = !quiet
  set($('.held', hud), `${wpn.name}${shieldBar(me)}${me.offhand ? `<small class="${canThrowKnife(me) ? '' : 'off'}">${WEAPONS[me.offhand].name} &times; ${me.ammo}<span>${me.ammo <= 0 ? 'none left' : canThrowKnife(me) ? keyOf('knife') : me.shield ? 'your shield is in that hand' : 'needs a one-handed weapon'}</span></small>` : ''}`)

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

/** What is left of a shield, or that it is on their back. */
function shieldBar(f: World['f'][0]) {
  if (!f.shield) return ''
  const { name } = shieldStats(f.shield.id), left = Math.max(0, f.shield.hp / f.shield.max)
  return `<small class="shieldbar ${shieldInHand(f) ? '' : 'off'}">${name}${shieldInHand(f) ? `<i role="img" aria-label="${pct(left)} left"><b style="width:${(left * 100).toFixed(0)}%"></b></i>` : ' on back'}</small>`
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
  if (touch && s.state === 'frozen') devices.reset()
  // Waiting on you: give the mouse back for the buttons, and take it again when the next round starts.
  const waiting = s.waiting || (!!room && s.state === 'review')
  if (waiting !== released) {
    released = waiting
    controls.held.clear()
    if (waiting) document.exitPointerLock?.()
    else if (!touch) void lockPointer(canvas)
  }
  hud.classList.toggle('free', released)
  if (s.state === 'review' || s.state === 'feedback') devices.reset()
  if (waiting || (touch && (s.state === 'review' || s.state === 'feedback'))) {
    el.querySelector('.sheet')?.insertAdjacentHTML('beforeend', `<div class="controls">
      <button class="go" data-hud="next">${room?.ready ? 'Waiting for opponent…' : room ? 'Rematch' : 'Continue'}</button>
      ${s.state === 'review' && !room ? '<button class="quiet" data-hud="recap">Replay</button>' : ''}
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
  const heavy = (p: { id: PlanId }) => s.choices.find((h) => h.id === `${p.id}:heavy`)
  if (touch) return `<div class="sheet picks"><h2>${question(s)}</h2><div>${s.choices.filter((p) => !isHeavy(p.id)).map((p) => `<span><button data-plan="${p.id}">${p.label}</button>${heavy(p) ? `<button data-plan="${heavy(p)!.id}" aria-label="${heavy(p)!.label}">Heavy</button>` : ''}</span>`).join('')}</div></div>`
  return `<div class="sheet"><header><h2>${question(s)}</h2></header>
    <ul class="opts">${s.choices.filter((p) => !isHeavy(p.id)).map((p) => `<li><div>${p.label}${heavy(p) ? '<small>hold for heavy</small>' : ''}</div><span>${how(p.id)}</span></li>`).join('')}</ul>
    <div class="heavybar" hidden><span>Keep holding for a heavy<i></i></span></div></div>`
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
    <p class="keysline">${d.chosen?.id === 'block' ? `Keep holding ${key('block')} and press ${kbd('Space')} or ${key('slash')} to continue` : `${kbd('Space')} or ${key('slash')} continue`} &nbsp; ${key('analysis')} ${prefs.pauseReview ? 'stop pausing here' : 'pause every time'}</p></div>`
}
const w0 = (s: Session) => s.world.f[0].phase === 'down'
function describe(x: Exchange) {
  const name = x.types.join(', then ')
  return (x.heavy ? 'heavy ' : '') + name
}
function reviewSheet(s: Session) {
  if (s.bout) {
    const xs = s.tracker.s.exchanges.filter((x) => x.result)
    const worst = (['slash', 'overhead', 'stab', 'kick', 'jab'] as const)
      .map((t) => ({ t, n: xs.filter((x) => x.types.at(-1) === t && TONE[x.result!] === 'bad').length, of: xs.filter((x) => x.types.at(-1) === t).length }))
      .filter((x) => x.n).sort((a, b) => b.n - a.n)
    const fooled = xs.filter((x) => x.types.length > 1 && TONE[x.result!] === 'bad').length
    return `<div class="sheet"><header><h2 class="${s.passed ? 'good' : 'bad'}">${s.passed ? 'You won' : 'You lost'}</h2><p>${s.score.you} : ${s.score.them}</p></header>
      <p>You dealt with ${xs.filter((x) => TONE[x.result!] !== 'bad').length} of ${xs.length} attacks, ${xs.filter((x) => x.result === 'countered').length} by counter.</p>
      ${worst.length ? `<p>What got through: ${worst.map((x) => `${x.t} (${x.n} of ${x.of})`).join(', ')}.${fooled ? ` ${fooled} of those followed a feint.` : ''}</p>` : ''}
      ${s.auto ? `<p>${s.decisions.filter((d) => d.grade === 'best').length} of your ${s.decisions.length} choices were the best available.</p>` : ''}
      ${room || touch ? '' : `<p class="recapline">${kbd('R')} <b>Watch the replay</b></p>`}
      <p class="keysline">${kbd('Space')} fight again &nbsp; ${kbd('Esc')} pause or leave</p></div>`
  }
  const head = `<header><h2 class="${s.passed ? 'good' : 'bad'}">${s.passed ? (s.mastered ? 'Passed. Drill mastered' : 'Passed') : w0(s) ? 'You were taken down' : 'Not yet'}</h2><p>${s.progress || (s.passed ? '' : s.auto ? s.decisions.some((d) => d.grade === 'poor') ? 'At least one choice cost you' : w0(s) ? 'You ran out of health' : 'Right choices, but something got through' : s.drill.goal)}</p></header>`
  const rows = s.auto
    ? s.decisions.map((d, i) => `<li><span class="n">${i + 1}</span><span>${d.chosen?.label ?? 'No answer'}</span><span class="${d.grade === 'poor' ? 'bad' : d.grade === 'best' ? 'top' : 'good'}">${d.grade === 'best' ? 'Best choice' : `${d.ranked[0].plan.label} was better. ${d.ranked[0].why}`}</span></li>`).join('') +
      s.tracker.s.exchanges.filter((x) => TONE[x.result ?? 'avoided'] === 'bad').map((x) => `<li><span class="n"></span><span>${cap(describe(x))} <span class="bad">${WORD[x.result!]}</span></span><span>${x.note}</span></li>`).join('')
    : s.tracker.s.exchanges.map((x, i) => `<li><span class="n">${i + 1}</span><span>${describe(x)}: <span class="${TONE[x.result ?? 'avoided']}">${WORD[x.result ?? 'avoided']}</span></span><span>${x.note}</span></li>`).join('')
  return `<div class="sheet">${head}<canvas role="img" aria-label="Timeline of the string"></canvas>${s.passed ? '' : legendHtml()}
    <ol class="log">${rows}</ol>
    <p class="keysline">${s.passed && !s.o.pauseReview ? 'Next string coming up. ' : ''}${kbd('Space')} new string &nbsp; ${kbd('Enter')} same string again &nbsp; ${kbd('R')} replay &nbsp; ${kbd('Esc')} pause or leave</p></div>`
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
  const kit = myKit()
  const them = resolveClass(prefs.enemyClass === 'random' ? 'Devastator' : prefs.enemyClass)
  const foe = prefs.enemy === 'random' ? 'dane_axe' : prefs.enemy
  const w = makeWorld([...kit.weapons], [foe], 260, [kit, { ...them, shield: prefs.enemyShield === 'none' ? undefined : prefs.enemyShield }])
  const r = { rng: 11 }
  const mk = (n: number) => makeBrain(Array.from({ length: 60 }, () => STYLES[n].next(r)), { block: 0.6, counter: 0.3, reaction: 220 }, 40 + n)
  w.f.forEach((f) => (f.hp = 1e6))
  demo = { w, brains: [mk(1), mk(3)] }
}

let last = performance.now()
let frameAt = last
let guestTime = 0
let demoAcc = 0
function frame(now: number) {
  requestAnimationFrame(frame)
  frameAt = now
  const ms = Math.max(0, Math.min(100, now - last))
  last = now
  if (recap) { recap.frame(ms); return }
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

/** Keeps an online duel going while this window is hidden or covered and gets no frames. */
function background() {
  const now = performance.now()
  if (!room || !session || (!document.hidden && now - frameAt < 250)) return
  for (let ms = Math.min(500, now - last); ms > 0; ms -= 50) room?.update(Math.min(50, ms), liveInput())
  controls.dx = controls.dy = devices.yaw = devices.pitch = 0
  last = now
}

// Lets automated checks read the running fight.
if (import.meta.env.DEV) Object.assign(window, { __cc: { get session() { return session }, get recap() { return recap }, controls, scene, prefs } })
