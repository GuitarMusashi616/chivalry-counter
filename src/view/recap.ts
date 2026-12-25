// The replay screen: the moments of a fight, one line each, and the one you picked played back.
import { buildBeats, summarise, type Beat, type ReplayFrame, type Summary } from '../engine/recap'
import { DRILLS } from '../engine/drills'
import { DT } from '../engine/sim'
import { TIME_LEFT, TIME_RIGHT, drawMoment } from '../timeline'
import { playEvents } from '../audio'
import type { Session } from '../session'
import type { Scene } from './scene'

const EXIT = '<button class="quiet exit" data-do="exit">Exit replay</button>'

interface Actions { again: () => void; exit: () => void; drill: (id: string) => void }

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
  /** Keeps the explanation open from one moment to the next. */
  private why = false

  constructor(private s: Session, private scene: Scene, private go: Actions) {
    this.work = buildBeats(s.log, s.tracker.s.exchanges)
    this.frames = s.log.replay(Math.max(0, s.world.t - 1500), s.world.t)
    this.el.id = 'recap'
    this.el.innerHTML = `<section class="story"><header><h1>Replay</h1>${EXIT}</header><p class="lead" role="status">Going back over the fight</p></section>`
    document.body.append(this.el)
    this.el.addEventListener('click', (e) => this.click(e))
    this.el.addEventListener('change', (e) => {
      const t = e.target as HTMLSelectElement
      if (t.id === 'rate') this.rate = Number(t.value)
    })
    this.el.addEventListener('toggle', (e) => { this.why = (e.target as HTMLDetailsElement).open }, true)
    this.el.addEventListener('pointerdown', (e) => this.scrub(e))
    this.el.addEventListener('pointermove', (e) => { if (e.buttons) this.scrub(e) })
  }
  close() { this.el.remove() }

  key(code: string): boolean {
    if (code === 'Escape') { this.go.exit(); return true }
    if (!this.beats.length) return false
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
          this.sum = summarise(this.beats)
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
    if (c) drawMoment(c, this.s.rec.lanes, this.frames[0].w.t, this.frames.at(-1)!.w.t, w.t)
  }

  private click(e: Event) {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button')
    if (!b) return
    const d = b.dataset
    if (d.beat) this.select(Number(d.beat))
    else if (d.drill) this.go.drill(d.drill)
    else if (d.do === 'again') this.go.again()
    else if (d.do === 'exit') this.go.exit()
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
    this.pos = Math.max(0, Math.min(1, (e.clientX - r.left - TIME_LEFT) / (r.width - TIME_LEFT - TIME_RIGHT))) * (this.frames.length - 1)
    this.playing = false
    this.el.querySelector('[data-do="play"]')!.textContent = 'Play'
  }

  private build() {
    const { s, beats } = this, sum = this.sum!
    const down = s.world.f[0].phase === 'down'
    this.el.innerHTML = `
      <section class="story">
        <header><h1>${s.passed ? (s.bout ? 'You won' : 'Passed') : down || s.bout ? 'You lost' : 'Not yet'}</h1>${EXIT}</header>
        ${beats.length ? `<p class="score"><b>${sum.best}</b> of ${sum.graded} best choices</p>
        ${sum.fixes.length ? `<section class="fixes"><h2>Work on</h2>${sum.fixes.map((f) => `<p><button class="link" data-beat="${f.beats[0]}">${f.title}</button><button class="quiet" data-drill="${f.drill}" aria-label="Practise: ${DRILLS.find((d) => d.id === f.drill)!.name}">Practise</button></p>`).join('')}</section>` : ''}
        <ol class="beats">${beats.map((b) => `<li><button data-beat="${b.n}"><b>${b.title}</b><span class="${b.tone}">${b.outcome}</span>${b.grade === 'poor' ? '<i role="img" aria-label="Poor choice" title="Poor choice"></i>' : '<i class="none"></i>'}</button></li>`).join('')}</ol>` : '<p class="score">Nobody attacked, so there is nothing to replay.</p>'}
        <button class="go" data-do="again">Fight again</button>
      </section>
      ${beats.length ? `<section class="call" aria-live="polite"></section>
      <section class="stage"><canvas id="lane" role="img" aria-label="Timeline of this moment. They are the upper bar, you are the lower."></canvas>
        <div class="controls"><button class="quiet" data-do="prev">Previous</button><button class="quiet" data-do="play">Pause</button><button class="quiet" data-do="next">Next</button><span id="now"></span>
        <label>Speed <select id="rate">${[1, 0.4, 0.2, 0.1].map((r) => `<option value="${r}" ${r === this.rate ? 'selected' : ''}>${Math.round(r * 100)}%</option>`).join('')}</select></label></div></section>` : ''}`
    if (beats.length) this.select(1, false)
  }

  select(n: number, scroll = true) {
    n = Math.max(1, Math.min(this.beats.length, n))
    this.at = n
    const b = this.beats[n - 1]
    const rows = this.el.querySelectorAll<HTMLElement>('.beats button')
    rows.forEach((x, i) => (i === n - 1 ? x.setAttribute('aria-current', 'true') : x.removeAttribute('aria-current')))
    this.el.querySelector('#now')!.textContent = `${n} of ${this.beats.length}`
    const why = [b.verdict, b.note, b.timing].filter(Boolean).join(' ')
    this.el.querySelector('.call')!.innerHTML = `<h2>${b.title}</h2>${b.outcome ? `<p class="outcome ${b.tone}">${b.outcome}</p>` : ''}
      ${b.better ? `<p class="better">Better: <b>${b.better}</b></p>` : ''}${why ? `<details ${this.why ? 'open' : ''}><summary>Why</summary><p>${why}</p></details>` : ''}`
    // Start just before their attack, and stay long enough to see how it was answered.
    this.frames = this.s.log.replay(Math.max(0, b.t - 600), Math.max(b.end + 500, b.t + 1700))
    this.pos = 0
    this.playing = true
    this.el.querySelector('[data-do="play"]')!.textContent = 'Pause'
    if (scroll) rows[n - 1].scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
}
