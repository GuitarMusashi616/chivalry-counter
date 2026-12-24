import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow-condensed/500.css'
import '@fontsource/barlow-condensed/600.css'
import './style.css'
import { Scene } from './view/scene'
import { ACTION_NAMES, Controls, goFullscreen, keyName, lockPointer, type Action } from './input'
import { audio, playEvents, unlockAudio } from './audio'
import { Session, Recorder, pct, type Decision, type Live, type Mode, type Options } from './session'
import { DRILLS, STYLES } from './engine/drills'
import { LESSONS, record, type Frame, type Lesson } from './engine/lessons'
import { LOADOUTS, MELEE_IDS, WEAPONS, DATA_COMMIT, type MoveType } from './engine/weapons'
import { RULE_DEFS, RULE_KEYS, loadRules, rules, setRule, type RuleKey } from './engine/rules'
import { DT, impactEta, isLive, makeWorld, step, type Press, type SimEvent, type World } from './engine/sim'
import { makeBrain, think } from './engine/brain'
import type { PlanId, Situation } from './engine/coach'
import type { Exchange } from './engine/tracker'
import { drawTimeline, legendHtml } from './timeline'

loadRules()
const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!
const menu = $('#menu'), hud = $('#hud'), canvas = $<HTMLCanvasElement>('#view')
const scene = new Scene(canvas)
const controls = new Controls()

// ---------- Saved preferences ----------

const prefs = {
  tab: 'learn' as Tab, lesson: 'phases', drill: 'counter', style: 'aggressive', loadout: 'officer', enemy: 'longsword',
  length: 3, speed: 0.5, sparSpeed: 0.8, adapt: true, hints: 'fade' as Options['hints'], limit: 0, autoFace: false,
  view: 'third' as 'first' | 'third', dpi: 800, cm360: 30, invert: false, fov: 100, volume: 0.5, hitboxes: false,
  mastered: [] as string[], best: {} as Record<string, number>,
}
type Tab = 'learn' | 'drill' | 'decide' | 'spar' | 'settings'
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
let flash = { kind: '', until: 0 }

const key = (a: Action) => `<kbd>${keyName(controls.binds[a])}</kbd>`
const kbd = (s: string) => `<kbd>${s}</kbd>`

/** Which real keys perform a plan. */
function keysFor(id: PlanId, situation: Situation): string {
  const [verb, type] = id.split(':') as [string, Action]
  switch (verb) {
    case 'counter': return `hold ${key('block')} then ${key(type)}`
    case 'attack': case 'feint': return key(type)
    case 'continue': return 'let it go'
    case 'cancel': return key('feint')
    case 'stepBack': return key('back')
    case 'dodgeBack': return `${key('back')} + ${key('dodge')}`
    case 'dodgeSide': return `${key('right')} + ${key('dodge')}`
    case 'block': return `${key('block')}${situation === 'incoming' ? ' held' : ''}`
    default: return key(verb as Action)
  }
}

// ---------- Menu ----------

const TABS: [Tab, string][] = [['learn', 'Learn'], ['drill', 'Drill'], ['decide', 'Decide'], ['spar', 'Spar'], ['settings', 'Settings']]

function renderMenu() {
  menu.innerHTML = `
    <div class="brand"><h1>Chivalry counter</h1></div>
    <div class="tabs" role="tablist">${TABS.map(([id, n]) => `<button role="tab" data-tab="${id}" aria-selected="${prefs.tab === id}">${n}</button>`).join('')}</div>
    <div class="page">${page()}</div>
    ${foot()}`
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
const gear = () =>
  select('loadout', 'Your class', LOADOUTS.map((l) => [l.id, l.name])) +
  select('enemy', 'Their weapon', [['random', 'Random each time'], ...MELEE_IDS.map((id): [string, string] => [id, WEAPONS[id].name])])

function drillList() {
  return `<ul class="rows">${DRILLS.map((d) => {
    const done = prefs.mastered.includes(d.id)
    const best = prefs.best[d.id]
    return choice('drill', d.id, prefs.drill === d.id, d.name, d.blurb, done ? 'Mastered' : best ? `Best streak ${best}` : '', done)
  }).join('')}</ul>`
}

function page(): string {
  switch (prefs.tab) {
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
      return `<p class="lead">The fight freezes at every choice, all the way through the string. Press the move you would make; it plays out, then stops at the next one.</p>
        <div class="fields">${gear()}
          ${slider('length', 'Attacks in a row', 1, 8, 1, SHOW.length!)}
          ${select('limit', 'Time to decide', [['0', 'No limit'], ['3', '3 seconds'], ['1.5', '1.5 seconds'], ['0.8', '0.8 seconds'], ['0.5', '0.5 seconds']])}
        </div>${drillList()}`
    case 'spar':
      return `<p class="lead">A full bout against one kind of opponent.</p>
        <div class="fields">${gear()}
          ${slider('sparSpeed', 'Speed', 0.3, 1.2, 0.05, pct)}
          ${select('hints', 'Hints and timing bar', [['fade', 'Below 80% speed'], ['always', 'Always'], ['off', 'Never']])}
        </div><ul class="rows">${STYLES.map((s) => choice('style', s.id, prefs.style === s.id, s.name, s.blurb)).join('')}</ul>`
    case 'settings':
      return settingsPage()
  }
}

function settingsPage() {
  const src = { game: 'Game data', wiki: 'Wiki', player: 'You', video: 'Footage', estimate: 'Estimate' }
  return `
    <h2>Mouse and display</h2>
    <div class="fields">
      <label class="field">Mouse DPI<input type="number" data-pref="dpi" min="100" max="32000" value="${prefs.dpi}"></label>
      <label class="field">Centimetres per full turn<input type="number" data-pref="cm360" min="3" max="300" step="0.1" value="${prefs.cm360}"></label>
      ${select('view', 'Camera', [['third', 'Third person'], ['first', 'First person']])}
      ${slider('fov', 'Horizontal field of view', 70, 130, 1, SHOW.fov!)}
      ${slider('volume', 'Volume', 0, 1, 0.05, pct)}
    </div>
    <p class="lead">To match the game, measure how far you move the mouse there to turn all the way round, and enter it here.</p>
    ${check('invert', 'Invert vertical look')}
    ${check('hitboxes', 'Show hitboxes')}
    <h2>Controls</h2>
    <div class="binds">${(Object.keys(ACTION_NAMES) as Action[]).map((a) => `<div>${ACTION_NAMES[a]}<button data-bind="${a}">${keyName(controls.binds[a])}</button></div>`).join('')}</div>
    <div class="controls"><button class="quiet" data-act="resetbinds">Reset controls</button></div>
    <p class="lead">The wheel cannot be held down, so it only throws light attacks. To practise heavy overheads and stabs, bind them to keys or side buttons.</p>
    <h2>Calibration</h2>
    <p class="lead">Attack timings come from the game's own data. The numbers below fill in the rest. Change any that feel wrong against the real game.</p>
    <table><thead><tr><th>Rule</th><th>Value</th><th>Source</th></tr></thead><tbody>
      ${RULE_KEYS.map((k) => { const d = RULE_DEFS[k]; return `<tr><td>${d.label}${'note' in d && d.note ? `<small>${d.note}</small>` : ''}</td><td><input type="number" step="any" aria-label="${d.label}" data-rule="${k}" value="${rules[k]}"> ${d.unit}</td><td class="src-${d.source}">${src[d.source]}</td></tr>` }).join('')}
    </tbody></table>
    <div class="controls"><button class="quiet" data-act="resetrules">Reset calibration</button></div>
    <p class="lead">Weapon data: Chiv2-Community/chivalry2-weapons, GPL-3.0, commit ${DATA_COMMIT.slice(0, 7)}. Not affiliated with Torn Banner Studios.</p>`
}

function foot() {
  if (prefs.tab === 'learn' || prefs.tab === 'settings') return ''
  const chrome = 'keyboard' in navigator
  return `<div class="foot"><button class="go" data-act="start">Start</button><p>${chrome ? 'Goes fullscreen so Ctrl+W crouches instead of closing the tab. Esc pauses, and ' + keyName(controls.binds.camera) + ' switches between first and third person.' : 'This browser cannot capture Ctrl+W, which would close the tab. Use Chrome or Edge, or rebind crouch.'}</p></div>`
}

menu.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button')
  if (!b) return
  const d = b.dataset
  unlockAudio()
  if (d.tab) { prefs.tab = d.tab as Tab; save(); renderMenu(); $(`[data-tab="${d.tab}"]`).focus() }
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
  const out = el.parentElement!.querySelector('output')
  if (out) out.textContent = SHOW[k]!(v as number)
  save()
})

// ---------- Learn ----------

const TRY: Record<string, string> = {
  block: 'pressure', riposte: 'riposte', counter: 'counter', early: 'pressure', heavy: 'pressure', feint: 'feintkick', counterfeint: 'feints',
  kick: 'feintkick', kickfail: 'feints', jab: 'jab', combo: 'pressure', dodge: 'whiff', throw: 'knives', accel: 'tempo', drag: 'tempo', double: 'feints', phases: 'counter', alt: 'counter',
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

async function begin() {
  const mode = prefs.tab as Mode
  session = new Session({
    mode, drill: DRILLS.find((d) => d.id === prefs.drill) ?? DRILLS[0], style: STYLES.find((s) => s.id === prefs.style) ?? STYLES[0],
    loadout: (LOADOUTS.find((l) => l.id === prefs.loadout) ?? LOADOUTS[0]).weapons, enemyWeapon: prefs.enemy,
    length: prefs.length, speed: mode === 'spar' ? prefs.sparSpeed : prefs.speed, adapt: prefs.adapt, hints: prefs.hints, limit: Number(prefs.limit), autoFace: prefs.autoFace,
  })
  menu.hidden = true
  hud.hidden = false
  sheetKey = ''
  buildHud()
  await goFullscreen()
  await resume()
}
async function resume() {
  paused = false
  $('.paused', hud)?.remove()
  controls.active = true
  controls.held.clear()
  canvas.focus()
  await lockPointer(canvas)
}
function pause() {
  if (!session || paused) return
  paused = true
  controls.active = false
  document.exitPointerLock?.()
  const el = document.createElement('div')
  el.className = 'paused'
  el.innerHTML = `<div><h2>Paused</h2><p>${session.o.mode === 'spar' ? session.o.style.name : session.drill.name}. ${session.o.mode === 'drill' ? session.drill.goal + '.' : ''}</p>
    <div class="controls"><button class="go" data-hud="resume">Resume</button><button class="quiet" data-hud="quit">Back to menu</button></div></div>`
  hud.append(el)
  $<HTMLElement>('[data-hud="resume"]', el).focus()
}
function quit() {
  session = null
  paused = false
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
  if (act === 'quit') quit()
  else if (act === 'resume' || (e.target as HTMLElement).classList.contains('paused')) void resume()
})
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && session && !paused) pause() })
addEventListener('blur', () => { if (session) pause() })

controls.onKey = (code) => {
  if (!session) return false
  if (code === 'Escape') { if (paused) void resume(); else pause(); return true }
  if (paused) return false
  if (session.state === 'feedback' || session.state === 'review') {
    if (code === 'Space') { session.proceed(session.state === 'review' && !session.passed && session.o.mode !== 'spar'); return true }
    if (code === 'Enter') { session.proceed(false); return true }
  }
  return false
}

let blockTap = false
let backTap = false
controls.onAction = (a) => {
  if (!session || paused) return
  if (a === 'camera') {
    prefs.view = prefs.view === 'first' ? 'third' : 'first'
    return save()
  }
  const alt = controls.is('alt')
  let p: Press | null = null
  if (a === 'altSlash') p = { cmd: 'slash', alt: true }
  else if (a === 'altOverhead') p = { cmd: 'overhead', alt: true }
  else if (a.startsWith('slot')) p = { cmd: 'swap', slot: Number(a.slice(4)) - 1 }
  else if (['slash', 'overhead', 'stab', 'special', 'jab', 'kick', 'throw', 'feint', 'dodge'].includes(a)) p = { cmd: a as MoveType, alt }

  if (session.auto) {
    if (session.state !== 'frozen') return
    if (a === 'block') return void (blockTap = true)
    if (a === 'back') return void (backTap = true)
    if (!p) return
    const id = session.planFor(p.cmd, controls.is('block'), controls.is('back'), controls.is('left') || controls.is('right'))
    blockTap = backTap = false
    if (id) session.choose(id)
  } else if (p) session.press(p, ACTION_NAMES[a])
}
/** In Decide, tapping block means block; holding it and attacking means counter. */
function pollBlockTap() {
  if (blockTap && !controls.is('block')) {
    blockTap = false
    session?.choose('block')
  }
  if (backTap && !controls.is('back')) {
    backTap = false
    if (session?.situation === 'incoming') session.choose('stepBack')
  }
}

function liveInput(): Live {
  const rad = (Math.PI * 2 * 2.54) / (prefs.cm360 * prefs.dpi)
  const axis = (p: Action, n: Action) => (controls.is(p) ? 1 : 0) - (controls.is(n) ? 1 : 0)
  return {
    input: {
      forward: axis('forward', 'back'), strafe: axis('right', 'left'), block: controls.is('block'), crouch: controls.is('crouch'),
      dyaw: -controls.dx * rad, dpitch: -controls.dy * rad * (prefs.invert ? -1 : 1),
    },
    holding: (t) => (t in controls.binds && controls.is(t as Action)) || (t === 'slash' && controls.is('altSlash')) || (t === 'overhead' && controls.is('altOverhead')),
  }
}

// ---------- HUD ----------

function buildHud() {
  hud.innerHTML = `<div class="topbar"><div class="l"></div><div class="pips"></div><div class="r"></div></div>
    <div class="cross"></div><div class="toast" aria-live="polite"></div><div class="aid"></div>
    <div class="vitals you"></div><div class="vitals them"></div><div id="sheet"></div>`
}
const set = (el: HTMLElement, html: string) => {
  // Compare against the source string: innerHTML is normalised by the browser.
  if ((el as HTMLElement & { src?: string }).src !== html) {
    ;(el as HTMLElement & { src?: string }).src = html
    el.innerHTML = html
  }
}
const TONE: Record<string, string> = { countered: 'top', blocked: 'good', guarded: 'good', avoided: 'good', stopped: 'good', hit: 'bad', kicked: 'bad' }
const WORD: Record<string, string> = { countered: 'countered', blocked: 'blocked', guarded: 'protected', avoided: 'avoided', stopped: 'stopped', hit: 'hit you', kicked: 'kick-stunned you' }

function updateHud(now: number) {
  const s = session!
  const w = s.world
  const spar = s.o.mode === 'spar'
  const xs = s.tracker.s.exchanges
  set($('.topbar .l', hud), `${spar ? s.o.style.name : s.drill.name}<small>${spar ? `Against ${s.enemyName().toLowerCase()}` : s.auto ? `Against ${s.enemyName().toLowerCase()}` : s.drill.goal}</small>`)
  set($('.topbar .r', hud), spar
    ? `${s.score.you} : ${s.score.them}<small>${pct(s.speed)} speed</small>`
    : s.auto ? `${s.decisions.filter((d) => d.grade === 'best').length} of ${s.decisions.length} best<small>this string</small>`
      : `${pct(s.speed)} speed<small>${s.streak ? `${s.streak} in a row` : `${s.passes} of ${s.reps} passed`}</small>`)
  const pips = spar ? '' : s.auto
    ? s.decisions.map((d) => `<i class="${d.grade === 'best' ? 'top' : d.grade === 'fine' ? 'good' : 'bad'}"></i>`).join('')
    : Array.from({ length: Math.max(s.length, xs.length) }, (_, i) => `<i class="${xs[i] ? (xs[i].result ? TONE[xs[i].result!] : 'now') : ''}"></i>`).join('')
  set($('.pips', hud), pips)
  $('.cross', hud).className = `cross ${now < flash.until ? flash.kind : ''}`
  const t = $('.toast', hud)
  const showToast = toast && now < toast.until && s.state === 'fighting'
  t.className = `toast ${showToast ? toast!.tone : ''}`
  if (t.textContent !== (showToast ? toast!.text : '')) t.textContent = showToast ? toast!.text : ''

  const bars = (i: number) => {
    const f = w.f[i]
    const wpn = WEAPONS[f.loadout[f.slot]]
    return `<div>${wpn.name}${wpn.slash || !spar ? '' : `, ${f.ammo} left`}</div>${spar ? `<div class="bar"><i style="transform:scaleX(${Math.max(0, f.hp / 150).toFixed(3)})"></i></div>` : ''}<div class="bar st"><i style="transform:scaleX(${(f.stamina / 100).toFixed(2)})"></i></div>`
  }
  const quiet = s.state === 'fighting'
  $('.vitals.you', hud).hidden = $('.vitals.them', hud).hidden = !quiet
  if (quiet) { set($('.vitals.you', hud), bars(0)); set($('.vitals.them', hud), bars(1)) }

  // Coaching aids
  let aid = ''
  if (quiet && !s.auto && s.showAids()) {
    const e = w.f[1]
    if (isLive(e) && e.move!.type !== 'kick' && e.move!.type !== 'throw') {
      const span = 900, eta = Math.min(span, impactEta(e, w.f[0]))
      const win = (rules.guardMs / span) * 100
      aid += `<div class="swing"><div class="track"><div class="win" style="width:${win}%"></div><div class="dot" style="left:${(100 - (eta / span) * 100).toFixed(1)}%"></div></div><p><span>Too early to counter</span><span>Counter now</span></p></div>`
    }
    if (s.hint) aid += `<div class="hint"><b>${s.hint.plan.label}</b><span>${keysFor(s.hint.plan.id, s.situation)}</span></div>`
  }
  set($('.aid', hud), aid)
  updateSheet()
}

let sheetKey = ''
function updateSheet() {
  const s = session!
  const k = s.state === 'fighting' ? '' : `${s.state}${s.reps}.${s.decisions.length}.${s.score.you}.${s.score.them}`
  if (k === sheetKey) return
  sheetKey = k
  const el = $('#sheet', hud)
  el.innerHTML = s.state === 'frozen' ? frozenSheet(s) : s.state === 'feedback' ? feedbackSheet(s.decisions.at(-1)!) : s.state === 'review' ? reviewSheet(s) : ''
  const c = el.querySelector('canvas')
  if (c) {
    const lanes = s.rec.lanes
    const first = Math.max(0, (lanes[1].find((x) => x.phase !== 'idle')?.from ?? 0) - 250)
    drawTimeline(c, s.rec, first, Math.max(first + 1500, s.world.t - 500))
  }
}
const ASK: Record<Situation, string> = {
  incoming: 'They are swinging. What do you do?', riposte: 'You blocked it. What now?', opening: 'They are open. What do you do?',
  theyBlock: 'They raised their block. What now?', neutral: 'Nobody has the initiative. How do you start?',
}
function frozenSheet(s: Session) {
  return `<div class="sheet"><header><h2>${ASK[s.situation]}</h2></header>
    <ul class="opts">${s.choices.map((p) => `<li>${p.label}<span>${s.situation === 'incoming' && p.id === 'block' ? `tap ${key('block')}` : p.id === 'continue' ? key((s.world.f[0].move?.type ?? 'slash') as Action) + ' again' : keysFor(p.id, s.situation)}</span></li>`).join('')}</ul></div>`
}
const GRADE = { best: ['Best choice', 'good'], fine: ['That works', 'good'], poor: ['Not here', 'bad'] } as const
function feedbackSheet(d: Decision) {
  const rows = d.ranked.slice(0, 3)
  const mine = d.ranked.find((r) => r.plan === d.chosen)
  if (mine && !rows.includes(mine)) rows.push(mine)
  const [title, tone] = d.chosen ? GRADE[d.grade] : ['Out of time', 'bad']
  return `<div class="sheet"><header><h2 class="${tone}">${title}</h2><p>${(d.ms / 1000).toFixed(1)} s to decide</p></header>
    <ol class="log ranked">${rows.map((r) => `<li class="${r === mine ? 'mine' : ''}"><span class="n">${d.ranked.indexOf(r) + 1}</span><span>${r.plan.label}${r === mine ? ' (you)' : ''}</span><span>${r.why}</span></li>`).join('')}</ol>
    ${d.grade === 'best' ? '' : `<p class="keysline">${kbd('Space')} play it out</p>`}</div>`
}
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
  const head = `<header><h2 class="${s.passed ? 'good' : 'bad'}">${s.passed ? (s.mastered ? 'Passed. Drill mastered' : 'Passed') : 'Not yet'}</h2><p>${s.progress || (s.passed ? '' : s.auto ? 'At least one choice cost you' : s.drill.goal)}</p></header>`
  const rows = s.auto
    ? s.decisions.map((d, i) => `<li><span class="n">${i + 1}</span><span>${d.chosen?.label ?? 'No answer'}</span><span class="${d.grade === 'poor' ? 'bad' : d.grade === 'best' ? 'top' : 'good'}">${d.grade === 'best' ? 'Best choice' : `${d.ranked[0].plan.label} was better. ${d.ranked[0].why}`}</span></li>`).join('')
    : s.tracker.s.exchanges.map((x, i) => `<li><span class="n">${i + 1}</span><span>${describe(x)}: <span class="${TONE[x.result ?? 'avoided']}">${WORD[x.result ?? 'avoided']}</span></span><span>${x.note}</span></li>`).join('')
  return `<div class="sheet">${head}<canvas role="img" aria-label="Timeline of the string"></canvas>${s.passed ? '' : legendHtml()}
    <ol class="log">${rows}</ol>
    <p class="keysline">${s.passed ? `Next string coming up. ${kbd('Space')} skip` : `${kbd('Space')} same string again &nbsp; ${kbd('Enter')} new string`} &nbsp; ${kbd('Esc')} pause or leave</p></div>`
}

function react(events: SimEvent[], now: number) {
  const s = session!
  for (const e of events) {
    if (e.k === 'countered' && e.who === 1) flash = { kind: 'counter', until: now + 550 }
    else if ((e.k === 'blocked' || e.k === 'guarded') && e.who === 1) flash = { kind: 'block', until: now + 550 }
    else if (e.k === 'hit' && e.who === 1) flash = { kind: 'hurt', until: now + 550 }
  }
  for (const x of s.settled) {
    const bad = TONE[x.result!] === 'bad'
    if (bad || x.result === 'countered' || x.result === 'stopped') toast = { text: x.note, tone: bad ? 'bad' : 'good', until: now + (bad ? 2200 : 1000) }
  }
  s.settled = []
}

// ---------- Loop ----------

function freshDemo() {
  const w = makeWorld(['messer'], ['dane_axe'], 260)
  const r = { rng: 11 }
  const mk = (n: number) => makeBrain(Array.from({ length: 60 }, () => STYLES[n].next(r)), { block: 0.6, counter: 0.3, reaction: 220 }, 40 + n)
  w.f.forEach((f) => (f.hp = 1e6))
  demo = { w, brains: [mk(1), mk(3)] }
}

let last = performance.now()
let demoAcc = 0
function frame(now: number) {
  requestAnimationFrame(frame)
  const ms = Math.max(0, Math.min(100, now - last))
  last = now
  if (session) {
    pollBlockTap()
    let events: SimEvent[] = []
    const before = session.world.t
    if (!paused) {
      events = session.update(ms, liveInput())
      // Keep unused mouse movement for the next tick when time is slowed.
      if (session.world.t !== before || session.state !== 'fighting') controls.dx = controls.dy = 0
    }
    const passed = session.state === 'review' && session.passed && session.o.mode === 'drill'
    if (passed && (prefs.best[session.drill.id] ?? 0) < session.streak) { prefs.best[session.drill.id] = session.streak; save() }
    if (passed && session.mastered && !prefs.mastered.includes(session.drill.id)) { prefs.mastered.push(session.drill.id); save() }
    playEvents(events)
    scene.effects(session.world, events)
    react(events, now)
    scene.setFirstPerson(prefs.view === 'first')
    scene.render(session.world, Math.max(0, session.world.t - before) / 1000, ms / 1000, prefs.view, prefs.hitboxes)
    updateHud(now)
    return
  }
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
