import type { Action, Controls } from './input'

export const touch = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches)
const buttons: Record<number, Action> = {
  0: 'dodge', 1: 'kick', 2: 'feint', 3: 'special', 6: 'block', 7: 'slash',
  8: 'camera', 10: 'alt', 12: 'wait', 13: 'knife', 17: 'camera',
}
const STRIKES: Action[] = ['slash', 'stab', 'overhead']
/** Thumbs landing this close together, in ms, mean one move: a counter or riposte. */
const TOGETHER = 100
const axis = (v = 0) => Math.sign(v) * Math.max(0, Math.abs(v) - .16) / .84

export class Devices {
  x = 0
  y = 0
  yaw = 0
  pitch = 0
  private gamepadsAllowed = true
  private pad = new Set<Action>()
  private previous: boolean[] = []
  private stickAt = 0
  private bumper?: { action: Action; at: number }
  private chord = false
  /** The last attack tapped without block. */
  private strike?: { action: Action; at: number }
  private fingers = new Map<number, { action?: Action; x: number; y: number; el: HTMLElement }>()
  constructor(private controls: Pick<Controls, 'active' | 'onKey' | 'onAction' | 'external'>, private cycle: (delta: number) => void) {
    controls.external = a => this.pad.has(a) || [...this.fingers.values()].some(f => f.action === a)
  }

  reset() {
    this.fingers.clear()
    this.strike = undefined
    this.pad.clear()
    this.bumper = undefined
    this.chord = false
    this.stickAt = 0
    this.x = this.y = this.yaw = this.pitch = 0
    document.querySelectorAll('.pressed').forEach(el => el.classList.remove('pressed'))
    document.querySelector<HTMLElement>('.stick i')?.removeAttribute('style')
  }

  /** A finger landed on a button. Block just after an attack would only cancel it, so the attack is pressed again behind the block. */
  private tap(action: Action, now: number) {
    const last = this.strike
    this.strike = STRIKES.includes(action) && !this.controls.external('block') ? { action, at: now } : undefined
    this.controls.onAction(action)
    if (action === 'block' && last && now - last.at <= TOGETHER) this.controls.onAction(last.action)
  }

  poll(now: number, ms: number) {
    if (!this.gamepadsAllowed) return
    let pad: Gamepad | null | undefined
    try {
      pad = Array.from(navigator.getGamepads?.() ?? []).find(p => p?.mapping === 'standard')
    } catch {
      // Embedded pages can disable Gamepad access through Permissions Policy.
      this.reset()
      this.gamepadsAllowed = false
      return
    }
    const down = pad?.buttons.map(b => b.pressed) ?? []
    const edge = (i: number) => down[i] && !this.previous[i]
    const c = this.controls
    this.pad.clear()
    if (edge(9)) c.onKey('Escape')
    if (c.active && pad) {
      if (!this.fingers.size) {
        this.x = axis(pad.axes[0])
        this.y = axis(pad.axes[1])
      }
      this.yaw += axis(pad.axes[2]) * ms * .0038
      this.pitch += axis(pad.axes[3]) * ms * .0026
      for (const [i, a] of Object.entries(buttons)) if (down[+i]) this.pad.add(a)
      if (edge(11)) this.stickAt = now
      if (down[11] && this.stickAt && now - this.stickAt >= 200) this.pad.add('crouch')
      if (!down[11] && this.stickAt) {
        if (now - this.stickAt < 200) c.onAction('jab')
        this.stickAt = 0
      }
      if (edge(14) || edge(15)) this.cycle(edge(14) ? -1 : 1)
      if (!down[4] && !down[5]) this.chord = false
      if (down[4] && down[5] && !this.chord) {
        this.chord = true
        this.bumper = undefined
        c.onAction('throw')
      }
      if (!this.chord) {
        if (edge(4) || edge(5)) this.bumper = { action: edge(4) ? 'overhead' : 'stab', at: now }
        if (down[4]) this.pad.add('overhead')
        if (down[5]) this.pad.add('stab')
        if (this.bumper && (!this.pad.has(this.bumper.action) || now - this.bumper.at >= 55)) {
          c.onAction(this.bumper.action)
          this.bumper = undefined
        }
      }
      for (const [i, a] of Object.entries(buttons)) {
        if (edge(+i) && !(+i === 0 && c.onKey('Space'))) c.onAction(a)
      }
    } else if (!pad && this.previous.length) this.reset()
    this.previous = down
  }

  mount(hud: HTMLElement, decide: boolean) {
    if (!touch) return
    const layer = document.createElement('div')
    layer.className = 'touch'
    const keys = (list: string) => list.split(' ').map(item => {
      const [a, label] = item.split('/')
      return `<button data-action="${a}">${label ?? a}</button>`
    }).join('')
    layer.innerHTML = `<div class="tools">${keys('camera/View cycle/Swap knife throw pause/Ⅱ')}</div>
      <div class="stick"><i></i></div><div class="guard">${keys('alt block crouch')}</div>
      <div class="attacks">${keys('jab kick special overhead/Over stab slash feint/Cancel dodge' + (decide ? ' wait' : ''))}</div>`
    hud.append(layer)
    const move = (e: PointerEvent) => {
      const f = this.fingers.get(e.pointerId)
      if (!f) return
      if (f.el.classList.contains('stick')) {
        const r = f.el.getBoundingClientRect()
        const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2
        const scale = Math.max(r.width * .32, Math.hypot(x, y))
        this.x = Math.hypot(x, y) < 5 ? 0 : x / scale
        this.y = Math.hypot(x, y) < 5 ? 0 : y / scale
        f.el.firstElementChild!.setAttribute('style', `transform:translate(${this.x * 80}%,${this.y * 80}%)`)
      } else if (!f.action || f.action === 'block' || STRIKES.includes(f.action)) {
        this.yaw += (e.clientX - f.x) * .007
        this.pitch += (e.clientY - f.y) * .005
        f.x = e.clientX
        f.y = e.clientY
      }
    }
    layer.onpointerdown = e => {
      if (!this.controls.active) return
      e.preventDefault()
      const el = (e.target as HTMLElement).closest<HTMLElement>('button,.stick') ?? layer
      const a = el.dataset.action
      if (a === 'pause') return void this.controls.onKey('Escape')
      if (a === 'cycle') return this.cycle(1)
      el.setPointerCapture(e.pointerId)
      const action = a as Action | undefined
      this.fingers.set(e.pointerId, { action, el, x: e.clientX, y: e.clientY })
      if (action) {
        el.classList.add('pressed')
        this.tap(action, e.timeStamp)
      }
      move(e)
    }
    layer.onpointermove = move
    layer.onlostpointercapture = layer.onpointerup = layer.onpointercancel = e => {
      const f = this.fingers.get(e.pointerId)
      if (f?.el.classList.contains('stick')) {
        this.x = this.y = 0
        f.el.firstElementChild!.removeAttribute('style')
      }
      f?.el.classList.remove('pressed')
      this.fingers.delete(e.pointerId)
    }
  }
}
