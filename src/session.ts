// Runs one practice session: Drill, Decide or Spar. Knows nothing about the DOM.
import { DT, canFeint, cloneWorld, faceInput, isLive, makeWorld, noInput, step, weaponOf, attacking, type Input, type Phase, type Press, type SimEvent, type World } from './engine/sim'
import { finished, makeBrain, random, think, type Brain, type Intent } from './engine/brain'
import { decisionKey, gradeOf, optionsFor, rank, rankWith, runPlan, situationOf, type Grade, type Plan, type PlanId, type PlanState, type Ranked, type Situation } from './engine/coach'
import { Tracker, type Exchange } from './engine/tracker'
import { attackAt, defenceAt, type Drill, type Level, type Style } from './engine/drills'
import { isStrike, MELEE_IDS, WEAPONS, type Loadout, type ShieldId } from './engine/weapons'
import { rules } from './engine/rules'
import { CLASSES, SUBCLASS_IDS, resolveClass, type ClassId, type Subclass } from './engine/classes'
import { BoutLog } from './engine/recap'

export interface Seg { phase: Phase | 'blocking'; from: number; to: number; guard: boolean; label: string }
export interface Mark { t: number; who: number; label: string; kind: 'press' | 'good' | 'bad' }

/** Compresses the fight into the coloured bars shown in reviews and lessons. */
export class Recorder {
  lanes: [Seg[], Seg[]] = [[], []]
  marks: Mark[] = []
  push(w: World, events: SimEvent[]) {
    w.f.forEach((f, i) => {
      const lane = this.lanes[i]
      const phase = f.blocking ? 'blocking' : f.phase
      const label = f.move ? (f.move.heavy ? 'heavy ' : '') + f.move.type : ''
      const last = lane.at(-1)
      if (last && last.phase === phase && last.guard === !!f.guard && last.label === label) last.to = w.t
      else lane.push({ phase, from: last?.to ?? w.t, to: w.t, guard: !!f.guard, label })
    })
    for (const e of events) {
      if (e.k === 'hit') this.marks.push({ t: e.t, who: 1 - e.who, label: 'hit', kind: 'bad' })
      else if (e.k === 'blocked') this.marks.push({ t: e.t, who: 1 - e.who, label: 'blocked', kind: 'good' })
      else if (e.k === 'countered') this.marks.push({ t: e.t, who: 1 - e.who, label: 'countered', kind: 'good' })
      else if (e.k === 'shieldBreak') this.marks.push({ t: e.t, who: e.who, label: 'shield broke', kind: 'bad' })
      else if (e.k === 'jump' || e.k === 'crouch') { if (e.who === 1) this.marks.push({ t: e.t, who: 1, label: e.k, kind: 'press' }) }
      else if (e.k === 'guarded') this.marks.push({ t: e.t, who: 1 - e.who, label: 'protected', kind: 'good' })
    }
  }
}

export const KILL_POINTS = 100

export type Mode = 'drill' | 'decide' | 'spar'
export interface Options {
  opponent?: Loadout
  mode: Mode
  drill: Drill
  style: Style
  loadout: Loadout
  enemyWeapon: string
  enemyClass: ClassId | Subclass | 'random'
  /** Only used with a one-handed weapon. */
  enemyShield?: ShieldId | null
  /** Fight a style of opponent rather than a drill's attack pattern. Always so in Spar. */
  useStyle?: boolean
  /** How well a style of opponent fights. Drills set their own difficulty. */
  level?: Level
  /** Decide: keep going until someone goes down, instead of for one string. */
  untilDeath?: boolean
  /** Start far enough apart to reach a full run. */
  farStart?: boolean
  length: number
  speed: number
  /** Drill: raise speed, then string length, as you succeed. */
  adapt: boolean
  hints: 'always' | 'fade' | 'off'
  /** Decide: seconds allowed per decision; 0 is unlimited. */
  limit: number
  autoFace: boolean
  /** Stop on every analysis until you continue, instead of showing it beside the fight. */
  pauseReview: boolean
}
export type { Grade } from './engine/coach'
export interface Decision {
  situation: Situation
  chosen: Plan | null
  grade: Grade
  ranked: Ranked[]
  ms: number
}
export type State = 'fighting' | 'frozen' | 'feedback' | 'review'

export interface Live {
  input: Omit<Input, 'presses' | 'hold'>
  /** Is the button for this attack still down? */
  holding: (type: string) => boolean
}

const MASTER = 5
const FAR = 1500
/** The last string played, so restarting from the menu does not repeat it either. */
let lastShape = ''

export class Session {
  remote?: Input
  world!: World
  brain!: Brain
  tracker!: Tracker
  rec!: Recorder
  log!: BoutLog
  /** Set while a key is held down to tell a light from a heavy, so the clock waits. */
  choosing = false
  state: State = 'fighting'
  speed: number
  length: number
  streak = 0
  best = 0
  reps = 0
  passes = 0
  passed = false
  mastered = false
  hint: Ranked | null = null
  choices: Plan[] = []
  situation: Situation = 'neutral'
  decisions: Decision[] = []
  /** The latest analysis. Outlives the string, so there is time to read it. */
  lastDecision: Decision | null = null
  /** Set when speed or length just changed, for the review screen. */
  progress = ''
  score = { you: 0, them: 0 }
  points = 0
  settled: Exchange[] = []
  private intents: Intent[] = []
  private rng = { rng: (Math.random() * 2 ** 31) | 0 }
  private seed = 1
  private presses: Press[] = []
  private lastPress = ''
  /** Left click during an overhead or stab: a feint if you let go quickly, a heavy if you hold. */
  private tap: { press: Press; label: string; id: number; at: number } | null = null
  /** Attacks begun when you last chose your own move, so the same opening is not offered twice. */
  private askedAt = -1
  /** How many attacks they had made when you were last asked from neutral. */
  private askedAfter = -1
  private acc = 0
  private quiet = 0
  private wait = 0
  private lastKey = ''
  private frozenFor = 0
  private ranked: Ranked[] = []
  /** A held block may lapse this long after a choice, while you get back on the button. */
  private graceUntil = 0
  private plan: { id: PlanId; st: PlanState } | null = null
  /** The plan was tapped on a list, so there is no button to keep holding. */
  private tapped = false

  constructor(public o: Options) {
    this.speed = o.speed
    this.length = o.length
    this.start(false)
  }

  get drill() { return this.o.drill }
  get auto() { return this.o.mode === 'decide' }
  get styled() { return this.o.mode === 'spar' || !!this.o.useStyle }
  /** Goes on until someone is down. */
  get bout() { return this.o.mode === 'spar' || !!this.o.untilDeath }

  private nextOf(r: { rng: number }) { return attackAt(r, this.o.style.next(r), this.o.level ?? 'normal') }

  start(same: boolean) {
    const { o } = this
    if (!same && !o.opponent) {
      const shape = () => this.intents.map((x) => `${x.type}${x.heavy ? '+' : ''}${x.feintTo ?? ''}`).join()
      // Never the same string twice running, unless the drill only has one.
      for (let n = 0; n < 12 && (!n || shape() === lastShape); n++) {
        this.seed = (random(this.rng) * 2 ** 31) | 0
        const r = { rng: this.seed }
        this.intents = this.styled ? Array.from({ length: 6 }, (_, i) => ({ ...this.nextOf(r), ...(i === 0 && { delay: 900 }) })) : o.drill.build(r, this.bout ? 6 : this.length)
      }
      lastShape = shape()
    }
    const knives = !this.styled && o.drill.knives
    const foe = o.enemyWeapon === 'random' ? MELEE_IDS[this.seed % MELEE_IDS.length] : o.enemyWeapon
    const kit = resolveClass(o.enemyClass === 'random' ? SUBCLASS_IDS[(this.seed >>> 8) % SUBCLASS_IDS.length] : o.enemyClass)
    const gap = this.styled ? null : o.drill.gap ?? null
    if (o.opponent) {
      this.world = makeWorld([...o.loadout.weapons], [...o.opponent.weapons], 300, [o.loadout, o.opponent])
    } else {
      this.world = makeWorld([...o.loadout.weapons], [knives ? 'throwing_knife' : foe], gap ?? (o.farStart ? FAR : 260), [
        { cls: o.loadout.cls, subclass: o.loadout.subclass, offhand: o.loadout.offhand, shield: o.loadout.shield },
        { ...kit, shield: knives ? undefined : o.enemyShield ?? undefined },
      ])
      this.world.f[1].ammo = 99
    }
    // A knife duel starts with the weapon that leaves a hand free, if you carry one.
    if (knives && o.loadout.offhand) this.world.f[0].slot = Math.max(0, o.loadout.weapons.findIndex((x) => !WEAPONS[x].twoHanded))
    this.brain = makeBrain([...this.intents], this.styled ? defenceAt(o.style.defence, o.level ?? 'normal') : o.drill.defence, this.seed, gap)
    this.tracker = new Tracker()
    this.rec = new Recorder()
    this.log = new BoutLog(this.world, this.brain)
    this.choosing = false
    this.state = 'fighting'
    this.decisions = []
    this.presses = []
    this.hint = null
    this.settled = []
    this.plan = null
    this.tap = null
    this.askedAt = this.askedAfter = -1
    this.quiet = this.acc = 0
    this.lastKey = ''
    this.progress = ''
  }

  press(p: Press, label: string) {
    if (this.state !== 'fighting' || this.auto) return
    const me = this.world.f[0]
    if (p.cmd === 'slash' && canFeint(me) && me.move!.type !== 'slash') {
      this.tap = { press: p, label, id: me.move!.id, at: this.world.t }
      return
    }
    this.commit(p, label)
  }
  private commit(p: Press, label: string) {
    this.presses.push(p)
    this.lastPress = p.cmd
    this.tracker.press(this.world.t, label)
    this.rec.marks.push({ t: this.world.t, who: 0, label, kind: 'press' })
  }

  /** Advance by real milliseconds. Returns what happened, for sound and effects. */
  update(realMs: number, live: Live): SimEvent[] {
    // Time can be stopped while you still look around.
    if (this.state !== 'fighting' && !this.o.autoFace) {
      const me = this.world.f[0]
      me.yaw += live.input.dyaw
      me.pitch = Math.max(-1.2, Math.min(1.2, me.pitch + live.input.dpitch))
    }
    if (this.state === 'frozen') {
      if (this.choosing) return []
      this.frozenFor += realMs
      if (this.o.limit && this.frozenFor > this.o.limit * 1000) this.choose(null)
      return []
    }
    if (this.state === 'feedback') {
      if (this.wait <= 0 || !this.o.pauseReview) this.state = 'fighting'
      return []
    }
    if (this.state === 'review') {
      this.wait -= realMs
      if (this.passed && this.wait <= 0) this.start(false)
      return []
    }

    this.acc += Math.min(realMs, 60) * (this.auto ? 0.6 : this.speed)
    const ticks = Math.floor(this.acc / DT)
    this.acc -= ticks * DT
    // Spread the guest's accumulated look input across the same ticks as the host's.
    if (this.remote && ticks) {
      this.remote.dyaw /= ticks
      this.remote.dpitch /= ticks
    }
    const all: SimEvent[] = []
    for (let n = 0; n < ticks && this.state === 'fighting'; n++) all.push(...this.tick(live, ticks))
    if (this.remote && ticks) this.remote.dyaw = this.remote.dpitch = 0
    return all
  }

  playerInput(live: Live, ticks: number): Input {
    const w = this.world, me = w.f[0]
    if (this.tap && !live.holding('slash')) {
      // Let go quickly, with the swing still to come: that was a feint.
      if (me.move?.id === this.tap.id && w.t - this.tap.at < rules.heavyHoldMs && canFeint(me)) this.commit(this.tap.press, this.tap.label)
      this.tap = null
    }
    const held = live.holding(me.move && isStrike(me.move.type) ? me.move.type : this.lastPress) || live.holding('slash')
    const inp: Input = { ...live.input, dyaw: live.input.dyaw / ticks, dpitch: live.input.dpitch / ticks, hold: held, presses: this.presses }
    this.presses = []
    if (this.o.autoFace) inp.dyaw = faceInput(me, w.f[1])
    return inp
  }

  private tick(live: Live, ticks: number): SimEvent[] {
    const { world: w } = this
    const me = w.f[0]
    let inp: Input
    if (this.auto) {
      inp = this.plan ? runPlan(w, this.plan.id, this.plan.st, 0, false) : { ...noInput(), dyaw: faceInput(me, w.f[1]) }
      // The choice is made for you in time, but aim and holding block stay yours.
      if (!this.o.autoFace) {
        inp.dyaw = live.input.dyaw / ticks
        inp.dpitch = live.input.dpitch / ticks
      }
      const footwork = ['stepBack', 'matrix', 'duck', 'dodgeBack', 'dodgeLeft', 'dodgeRight'].includes(this.plan?.id ?? '') && isLive(w.f[1])
      if ((live.input.forward || live.input.strafe) && !inp.presses.length && !footwork) {
        inp.forward = live.input.forward
        inp.strafe = live.input.strafe
      }
      if (this.plan?.id === 'block') inp.block = live.input.block || (this.tapped ? inp.block : w.t < this.graceUntil)
    } else {
      inp = this.playerInput(live, ticks)
    }
    const inputs: [Input, Input] = [inp, this.remote ?? think(w, this.brain)]
    const before = inp.presses.length || me.buffer ? cloneWorld(w) : null
    if (!this.o.opponent) this.log.input(w, inputs)
    const events = step(w, inputs)
    if (this.remote) this.remote.presses = []
    if (!this.o.opponent) this.log.feed(w, before, events)
    this.rec.push(w, events)
    const settled = this.tracker.feed(events)
    if (settled.length) this.settled = settled
    for (const e of events) {
      if (e.k !== 'kill' || e.who !== 0) continue
      this.points += KILL_POINTS
      // The attack they were about to make dies with them, so a string always ends.
      if (!this.bout && this.brain.next < this.brain.intents.length) {
        this.brain.next++
        this.brain.pending = false
      }
    }
    if (this.bout) this.boutUpkeep()
    if (this.state !== 'fighting') return events

    if (this.o.opponent) return events

    // Once they have attacked, Decide also asks what you want to start yourself.
    const key = decisionKey(w, this.auto && (this.drill.id === 'feintkick' || w.nextId > 1))
    const spent = !this.bout && finished(w, this.brain) && situationOf(w) === 'neutral' && this.askedAfter === this.tracker.s.exchanges.length
    const yours = key && ['initiative', 'opening', 'neutral'].includes(situationOf(w))
    if (key && key !== this.lastKey && !(this.auto && yours && (spent || this.askedAt === w.nextId))) {
      this.lastKey = key
      this.log.open(w, situationOf(w), this.auto)
      if (this.auto) this.freeze()
      else this.updateHint()
    } else if (!key && this.hint && !isLive(w.f[1]) && w.t > me.riposteUntil && !attacking(me)) this.hint = null

    if (this.bout) return events
    if (this.drill.done?.(this.tracker.s, this.length)) this.brain.next = this.brain.intents.length
    if (me.phase === 'down') {
      // Running out of health ends the round, once the fall has played.
      if (me.t >= 1100) this.finish()
    } else if (finished(w, this.brain)) {
      this.quiet += DT
      const busy = attacking(me) || w.projectiles.length > 0 || w.f[1].phase === 'stunned' || w.f[1].phase === 'down'
      if (this.quiet > (busy ? 2600 : 900)) this.finish()
    } else this.quiet = 0
    return events
  }

  private boutUpkeep() {
    const { world: w, brain: b } = this
    if (!this.o.opponent && b.next > b.intents.length - 4) b.intents.push(...(this.styled ? [this.nextOf(b)] : this.o.drill.build(b, 3)))
    // Let the fall play before calling it.
    const fallen = w.f.findIndex((f) => f.phase === 'down' && f.t >= 1100)
    if (fallen < 0) return
    this.passed = fallen === 1
    if (this.passed) this.score.you++
    else this.score.them++
    this.reps++
    this.hint = null
    this.state = 'review'
    this.wait = 1e9
  }

  // ---- Drill ----

  showAids() {
    return this.o.hints === 'always' || (this.o.hints === 'fade' && this.speed < 0.8)
  }
  private updateHint() {
    this.situation = situationOf(this.world)
    this.hint = this.showAids() && this.o.mode !== 'decide' ? rank(this.world, this.brain)[0] : null
  }

  private finish() {
    this.reps++
    this.state = 'review'
    this.hint = null
    const s = this.tracker.s
    this.passed = this.auto ? this.decisions.every((d) => d.grade !== 'poor') && s.exchanges.every((x) => x.result !== 'hit' && x.result !== 'kicked') : this.drill.passed(s)
    if (this.world.f[0].phase === 'down') this.passed = false
    this.wait = this.passed && !this.o.pauseReview ? 1900 : 1e9
    if (this.passed) {
      this.passes++
      this.streak++
      this.best = Math.max(this.best, this.streak)
    } else this.streak = 0
    if (this.auto || !this.o.adapt) return
    if (this.passed && this.speed >= 1 && this.streak >= MASTER) this.mastered = true
    if (!this.passed) {
      const slower = Math.max(0.3, round(this.speed - 0.05))
      if (slower !== this.speed) this.progress = `Slowing to ${pct(slower)}`
      this.speed = slower
    } else if (this.speed < 1.1) {
      this.speed = round(this.speed + 0.05)
      this.progress = `Speeding up to ${pct(this.speed)}`
    } else if (this.length < 8) {
      this.length++
      this.speed = 0.85
      this.progress = `Now ${this.length} attacks in a row, at ${pct(this.speed)}`
    }
  }

  // ---- Decide ----

  private freeze() {
    this.state = 'frozen'
    this.frozenFor = 0
    this.situation = situationOf(this.world)
    this.ranked = rank(this.world, this.brain)
    this.choices = optionsFor(this.world)
  }

  /** Turns the real controls into a plan, so Decide trains the same keys you fight with. */
  planFor(cmd: Press['cmd'] | 'block' | 'wait' | 'crouch', blocking: boolean, back: boolean, side: number, heavy = false): PlanId | null {
    const mine = this.world.f[0].move
    if (cmd === 'block') return this.choices.some((c) => c.id === 'wait') ? 'wait' : 'block'
    if (cmd === 'wait') return this.choices.some((c) => c.id === 'wait') ? 'wait' : null
    if (cmd === 'crouch') return this.situation !== 'incoming' ? null : back ? 'matrix' : 'duck'
    if (cmd === 'jump' || (cmd === 'dodge' && !side && !back)) return this.situation === 'incoming' ? 'jump' : null
    if (cmd === 'dodge') return back || !side ? 'dodgeBack' : side < 0 ? 'dodgeLeft' : 'dodgeRight'
    if (cmd === 'special') return this.choices.some((c) => c.id === 'special') ? 'special' : null
    if (cmd === 'feint') return this.situation === 'theyBlock' ? 'cancel' : null
    if (cmd === 'jab' || cmd === 'kick') return cmd
    if (cmd === 'knife') return this.choices.some((c) => c.id === 'knife') ? 'knife' : null
    if (cmd === 'swap' || cmd === 'throw' || !isStrike(cmd)) return null
    if (this.situation === 'theyBlock') return mine?.type === cmd ? 'continue' : heavy ? `feint:${cmd}:heavy` : `feint:${cmd}`
    const already = attacking(this.world.f[0])
    // Thrown weapons can be countered with anything, and thrown knives have only one attack.
    const only = (kind: string) => this.choices.filter((c) => c.id.startsWith(kind))
    const pickOne = (kind: 'counter' | 'attack') => (only(kind).length === 1 ? only(kind)[0].id : (`${kind}:${cmd}${heavy ? ':heavy' : ''}` as PlanId))
    return pickOne(this.situation === 'incoming' && (blocking || already) ? 'counter' : 'attack')
  }

  choose(id: PlanId | null, tapped = false) {
    if (this.state !== 'frozen') return
    this.tapped = tapped
    // On your own turn, running out of time just means you waited.
    if (!id && this.choices.some((c) => c.id === 'wait')) id = 'wait'
    const ranked = rankWith(this.world, this.brain, id, this.ranked)
    const mine = ranked.find((r) => r.plan.id === id)
    const grade = gradeOf(ranked, id)
    this.log.choose(id, ranked, this.frozenFor)
    this.lastDecision = { situation: this.situation, chosen: mine?.plan ?? null, grade, ranked, ms: this.frozenFor }
    this.decisions.push(this.lastDecision)
    if (this.situation !== 'incoming') this.askedAt = this.world.nextId
    if (this.situation === 'neutral') this.askedAfter = this.tracker.s.exchanges.length
    this.plan = id ? { id, st: { acted: false, at: 0 } } : null
    if (id) this.rec.marks.push({ t: this.world.t, who: 0, label: mine!.plan.label, kind: 'press' })
    this.graceUntil = this.world.t + 400
    this.state = this.o.pauseReview ? 'feedback' : 'fighting'
    this.wait = 1e9
  }

  /** On a review screen that waits for you, rather than one that moves on by itself. */
  get waiting() { return this.state === 'review' && this.wait > 1e6 }

  /** Opening the replay stops a review from moving on by itself. */
  hold() { if (this.state === 'review') this.wait = 1e9 }

  /** Skip feedback, or move on from a review. */
  proceed(same = false) {
    if (this.state === 'feedback') this.wait = 0
    else if (this.state === 'review') this.start(same)
  }

  enemyName() { return weaponOf(this.world.f[1]).name }
  enemyClass() { return this.world.f[1].sub ?? CLASSES[this.world.f[1].cls!].name }
}

const round = (x: number) => Math.round(x * 100) / 100
export const pct = (x: number) => `${Math.round(x * 100)}%`
