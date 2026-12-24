// The recap page: a summary, then every beat of the fight with a replay of it.
import { buildBeats, gapAt, summarise, type Beat, type Point, type ReplayFrame, type Summary } from '../engine/recap'
import { DRILLS } from '../engine/drills'
import { DT } from '../engine/sim'
import { drawTimeline, legendHtml } from '../timeline'
import { playEvents } from '../audio'
import type { Session } from '../session'
import type { Scene } from './scene'

const clock = (t: number) => `${Math.floor(t / 60000)}:${((t % 60000) / 1000).toFixed(1).padStart(4, '0')}`
const GRADE = { best: 'Best choice', fine: 'Worked', poor: 'Better option' } as const
const gradeOf = (b: Beat) => (b.grade === 'best' && b.tone === 'bad' ? '<em class="grade fine">Right idea, mistimed</em>' : b.grade ? `<em class="grade ${b.grade}">${GRADE[b.grade]}</em>` : '<em class="grade none">No choice</em>')
const chip = (n: number) => `<button class="chip" data-beat="${n}" aria-label="Go to moment ${n}">${n}</button>`

interface Actions { again: () => void; leave: () => void; drill: (id: string) => void }

export class RecapView {
  private el = document.createElement('main')
  private beats: Beat[] = []
  private sum: Summary | null = null
  private work: ReturnType<typeof buildBeats>
  private at = 1
  private frames: ReplayFrame[] = []
  private pos = 0
  private playing = true
  private rate = 0.4

  constructor(private s: Session, private scene: Scene, private go: Actions) {
    this.work = buildBeats(s.log, s.tracker.s.exchanges)
    this.frames = s.log.replay(Math.max(0, s.world.t - 1500), s.world.t)
    this.el.id = 'recap'
    this.el.innerHTML = '<section class="story"><h1>Recap</h1><p class="lead" role="status">Going back over the fight</p></section>'
    document.body.append(this.el)
    this.el.addEventListener('click', (e) => this.click(e))
    this.el.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement
      if (t.id === 'rate') this.rate = Number(t.value)
    })
    this.el.addEventListener('pointerdown', (e) => this.scrub(e))
    this.el.addEventListener('pointermove', (e) => { if (e.buttons) this.scrub(e) })
  }
  close() { this.el.remove() }

  key(code: string): boolean {
    if (code === 'Escape') { this.go.leave(); return true }
    if (!this.sum) return false
    if (code === 'ArrowRight' || code === 'ArrowDown') { this.select(this.at + 1); return true }
    if (code === 'ArrowLeft' || code === 'ArrowUp') { this.select(this.at - 1); return true }
    return false
  }

  frame(ms: number) {
    if (!this.sum) {
      // Ranking every choice takes a moment, so spread it over a few frames.
      const until = performance.now() + 14
      while (performance.now() < until) {
        const r = this.work.next()
        if (r.done) {
          this.beats = r.value
          this.sum = summarise(this.beats, this.s.passed)
          this.build()
          break
        }
        this.el.querySelector('.lead')!.textContent = `Going back over the fight: ${r.value.done} of ${r.value.of}`
      }
    }
    if (!this.frames.length) return
    const was = Math.floor(this.pos)
    if (this.playing) {
      this.pos += (ms * this.rate) / DT
      if (this.pos >= this.frames.length + 60) this.pos = 0
    }
    const i = Math.min(this.frames.length - 1, Math.floor(this.pos))
    const { w } = this.frames[i]
    if (this.playing && i > was) {
      const events = this.frames.slice(was + 1, i + 1).flatMap((f) => f.events)
      playEvents(events)
      this.scene.effects(w, events)
    }
    this.scene.setFirstPerson(false)
    this.scene.render(w, this.playing && i > was ? (ms * this.rate) / 1000 : Infinity, ms / 1000, 'recap')
    const c = this.el.querySelector<HTMLCanvasElement>('#lane')
    if (c) drawTimeline(c, this.s.rec, this.frames[0].w.t, this.frames.at(-1)!.w.t, w.t)
  }

  private click(e: Event) {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button')
    if (!b) return
    const d = b.dataset
    if (d.beat) this.select(Number(d.beat))
    else if (d.drill) this.go.drill(d.drill)
    else if (d.do === 'again') this.go.again()
    else if (d.do === 'leave') this.go.leave()
    else if (d.do === 'prev') this.select(this.at - 1)
    else if (d.do === 'next') this.select(this.at + 1)
    else if (d.do === 'play') {
      if (this.pos >= this.frames.length - 1) this.pos = 0
      this.playing = !this.playing
      b.textContent = this.playing ? 'Pause' : 'Play'
    }
  }
  private scrub(e: PointerEvent) {
    const c = e.target as HTMLElement
    if (c.id !== 'lane' || !this.frames.length) return
    const r = c.getBoundingClientRect()
    this.pos = Math.max(0, Math.min(1, (e.clientX - r.left - 44) / (r.width - 48))) * (this.frames.length - 1)
    this.playing = false
    this.el.querySelector('[data-do="play"]')!.textContent = 'Play'
  }

  private build() {
    const { s, beats } = this, sum = this.sum!
    const point = (p: Point, fix: boolean) => `<li><b>${p.title}</b>${p.damage && fix ? `<span class="cost">${p.damage} damage</span>` : ''}<p>${p.text}</p>
      <div class="chips"><span>See</span>${p.beats.slice(0, 8).map(chip).join('')}${p.beats.length > 8 ? `<span>and ${p.beats.length - 8} more</span>` : ''}${p.drill && fix ? `<button class="link" data-drill="${p.drill}">Practise: ${DRILLS.find((d) => d.id === p.drill)!.name}</button>` : ''}</div></li>`
    const span = Math.max(1, s.world.t)
    this.el.innerHTML = `
      <section class="story">
        <header><div><h1>${s.passed ? 'You won' : 'You lost'}</h1><p>${s.enemyClass()} with ${s.enemyName().toLowerCase()}, ${clock(s.world.t)} long</p></div>
          <div class="controls"><button class="go" data-do="again">Fight again</button><button class="quiet" data-do="leave">Menu</button></div></header>
        ${beats.length ? `<p class="headline">${sum.headline}</p>
        <dl class="tally"><div><dt>Dealt</dt><dd>${s.tracker.s.dealt}</dd></div><div><dt>Taken</dt><dd>${s.tracker.s.taken}</dd></div><div><dt>Best</dt><dd class="best">${sum.best}</dd></div><div><dt>Worked</dt><dd class="fine">${sum.fine}</dd></div><div><dt>Better option</dt><dd class="poor">${sum.poor}</dd></div>${sum.reaction === null ? '' : `<div><dt>Usual answer</dt><dd>${sum.reaction} ms</dd></div>`}</dl>
        <nav class="overview" aria-label="Moments of the fight">${beats.map((b) => `<button data-beat="${b.n}" class="${b.grade ?? 'none'} ${b.tone === 'bad' ? 'hurt' : ''}" style="left:${((b.t / span) * 100).toFixed(2)}%" aria-label="Moment ${b.n}, ${clock(b.t)}, ${b.title}" title="${b.n}. ${b.title}"></button>`).join('')}</nav>
        ${sum.moments.length ? `<ul class="moments">${sum.moments.map((m) => `<li>${chip(m.beat)} ${m.text}</li>`).join('')}</ul>` : ''}
        ${sum.fixes.length ? `<h2>What to work on</h2><ul class="lessons">${sum.fixes.map((p) => point(p, true)).join('')}</ul>` : ''}
        ${sum.strengths.length ? `<h2>What worked</h2><ul class="lessons">${sum.strengths.map((p) => point(p, false)).join('')}</ul>` : ''}
        <h2>Moment by moment</h2><ol class="beats">${beats.map((b) => `<li id="beat-${b.n}"></li>`).join('')}</ol>` : '<p class="headline">Nobody attacked, so there is nothing to go over.</p>'}
      </section>
      ${beats.length ? `<section class="stage"><canvas id="lane" role="img" aria-label="Timeline of this moment. They are the upper bar, you are the lower."></canvas>${legendHtml()}
        <div class="controls"><button class="quiet" data-do="prev">Previous</button><button class="quiet" data-do="play">Pause</button><button class="quiet" data-do="next">Next</button>
        <label>Speed <select id="rate">${[1, 0.4, 0.2, 0.1].map((r) => `<option value="${r}" ${r === this.rate ? 'selected' : ''}>${Math.round(r * 100)}%</option>`).join('')}</select></label><span id="now"></span></div></section>` : ''}`
    if (!beats.length) return
    beats.forEach((b) => this.row(b))
    this.select(1, false)
  }

  private row(b: Beat) {
    const li = this.el.querySelector<HTMLElement>(`#beat-${b.n}`)!
    const open = b.n === this.at
    li.className = open ? 'open' : ''
    li.innerHTML = `<button class="head" data-beat="${b.n}" aria-expanded="${open}"><span class="n">${b.n}</span><time>${clock(b.t)}</time><b>${b.title}</b>${gradeOf(b)}<span class="sum ${b.tone}">${b.result}</span></button>${open ? this.detail(b) : ''}`
  }
  private detail(b: Beat) {
    const next = this.beats[b.n], prev = this.beats[b.n - 2]
    const rows = b.ranked.slice(0, 4)
    const mine = b.ranked[b.place - 1]
    if (mine && !rows.includes(mine)) rows.push(mine)
    const delta = ([x, y]: [number, number]) => (x === y ? String(x) : `${x} to ${y}`)
    return `<div class="detail">
      <dl>
        <dt>They did</dt><dd>${b.they}</dd>
        <dt>You did</dt><dd>${b.you} ${b.timing}</dd>
        <dt>Result</dt><dd class="${b.tone}">${b.result}${b.note ? ` ${b.note}` : ''}</dd>
        <dt>They answered</dt><dd>${b.response}</dd>
        ${next ? `<dt>You followed up</dt><dd>${next.you} ${chip(next.n)}</dd>` : ''}
      </dl>
      <p class="stats">Health ${delta(b.hp)} &nbsp; Stamina ${delta(b.stamina)} &nbsp; ${gapAt(this.s.log, b)} cm apart</p>
      <p class="verdict">${b.verdict}${b.grade || !prev ? '' : ` ${chip(prev.n)}`}</p>
      ${rows.length ? `<ol class="options">${rows.map((r) => `<li class="${r === mine ? 'mine' : ''}"><span class="n">${b.ranked.indexOf(r) + 1}</span><div><b>${r.plan.label}${r === mine ? ' (you)' : ''}</b><span>${r.why}</span></div></li>`).join('')}</ol><p class="stats">${b.ranked.length} options compared.${mine ? '' : ' You did none of them.'}</p>` : ''}
    </div>`
  }

  select(n: number, scroll = true) {
    n = Math.max(1, Math.min(this.beats.length, n))
    const old = this.at
    this.at = n
    if (old !== n && this.beats[old - 1]) this.row(this.beats[old - 1])
    const b = this.beats[n - 1]
    this.row(b)
    this.el.querySelectorAll('.overview button').forEach((x, i) => (i === n - 1 ? x.setAttribute('aria-current', 'true') : x.removeAttribute('aria-current')))
    this.el.querySelector('#now')!.textContent = `${n} of ${this.beats.length}`
    // Start just before their attack, and stay long enough to see how it was answered.
    this.frames = this.s.log.replay(Math.max(0, b.t - 600), Math.max(b.end + 500, b.t + 1700))
    this.pos = 0
    this.playing = true
    this.el.querySelector('[data-do="play"]')!.textContent = 'Pause'
    if (scroll) {
      const li = this.el.querySelector<HTMLElement>(`#beat-${n}`)!
      li.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      li.querySelector<HTMLElement>('.head')!.focus({ preventScroll: true })
    }
  }
}
