export type Action =
  | 'slash' | 'overhead' | 'stab' | 'special' | 'jab' | 'kick' | 'throw' | 'knife' | 'block' | 'feint' | 'alt'
  | 'altSlash' | 'altOverhead' | 'dodge' | 'crouch' | 'forward' | 'back' | 'left' | 'right' | 'slot1' | 'slot2' | 'slot3' | 'camera' | 'wait' | 'analysis'

export const ACTION_NAMES: Record<Action, string> = {
  slash: 'Slash', overhead: 'Overhead', stab: 'Stab', special: 'Special (running: leap or charge)', jab: 'Jab', kick: 'Kick (running: tackle)', throw: 'Throw (a knife if you have one, else your weapon)', knife: 'Throw a knife',
  block: 'Block', feint: 'Feint (cancel)', alt: 'Alternate (hold)', altSlash: 'Alternate slash', altOverhead: 'Alternate overhead',
  dodge: 'Jump (with a direction: dodge)', crouch: 'Crouch (hold)', forward: 'Forward', back: 'Back', left: 'Left', right: 'Right',
  slot1: 'Weapon 1', slot2: 'Weapon 2', slot3: 'Weapon 3', camera: 'First / third person',
  wait: 'Wait (Decide)', analysis: 'Pause on analysis (Decide)',
}
/** A main key and an alternative for each control. Either may be empty. */
export type Bind = [string, string]
export const DEFAULT_BINDS: Record<Action, Bind> = {
  slash: ['Mouse0', ''], overhead: ['WheelDown', ''], stab: ['WheelUp', ''], special: ['KeyQ', ''], jab: ['KeyR', ''], kick: ['KeyF', ''], throw: ['Mouse1', ''], knife: ['KeyG', 'Mouse3'],
  block: ['Mouse2', ''], feint: ['KeyV', ''], alt: ['AltLeft', ''], altSlash: ['Mouse4', ''], altOverhead: ['', ''],
  dodge: ['Space', ''], crouch: ['ControlLeft', ''], forward: ['KeyW', ''], back: ['KeyS', ''], left: ['KeyA', ''], right: ['KeyD', ''],
  slot1: ['Digit1', ''], slot2: ['Digit2', ''], slot3: ['Digit3', ''], camera: ['Tab', 'KeyP'], wait: ['KeyE', ''], analysis: ['KeyT', ''],
}
export const BIND_GROUPS: [string, Action[]][] = [
  ['Fighting', ['slash', 'overhead', 'stab', 'alt', 'altSlash', 'altOverhead', 'special', 'jab', 'kick', 'knife', 'throw', 'block', 'feint']],
  ['Moving', ['forward', 'back', 'left', 'right', 'crouch', 'dodge']],
  ['Everything else', ['slot1', 'slot2', 'slot3', 'camera', 'wait', 'analysis']],
]
/** What earlier versions saved in full, so that only real changes are carried over. */
const OLD_DEFAULTS: Partial<Record<Action, string>> = {
  slash: 'Mouse0', overhead: 'WheelDown', stab: 'WheelUp', special: 'KeyQ', jab: 'KeyR', kick: 'KeyF', throw: 'KeyG', knife: 'Mouse1',
  block: 'Mouse2', feint: 'KeyV', alt: 'AltLeft', altSlash: 'Mouse4', altOverhead: 'Mouse3',
  dodge: 'Space', crouch: 'ControlLeft', forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD',
  slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3', camera: 'Tab', wait: 'KeyE', analysis: 'KeyT',
}
export const ACTIONS = Object.keys(DEFAULT_BINDS) as Action[]
const defaults = () => Object.fromEntries(ACTIONS.map((a) => [a, [...DEFAULT_BINDS[a]]])) as Record<Action, Bind>
/** Lays your own choices over the defaults. A default never takes a key you have given to something else. */
export function mergeBinds(mine: Partial<Record<Action, Bind>>): Record<Action, Bind> {
  const out = defaults()
  const used = new Set(Object.values(mine).flat().filter(Boolean))
  for (const a of ACTIONS) out[a] = mine[a] ? [...mine[a]] : (out[a].map((k) => (used.has(k) ? '' : k)) as Bind)
  return out
}
export function migrateBinds(old: Partial<Record<Action, string>>): Partial<Record<Action, Bind>> {
  return Object.fromEntries(Object.entries(old).filter(([a, k]) => k && k !== OLD_DEFAULTS[a as Action] && !(a === 'camera' && k === 'KeyP') && a in DEFAULT_BINDS).map(([a, k]) => [a, [k, '']]))
}
const NAMES: Record<string, string> = {
  Mouse0: 'Left click', Mouse1: 'Middle click', Mouse2: 'Right click', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  WheelUp: 'Wheel up', WheelDown: 'Wheel down', ControlRight: 'Right Ctrl', ShiftRight: 'Right Shift', AltRight: 'Right Alt', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow', AltLeft: 'Alt', ControlLeft: 'Ctrl', ShiftLeft: 'Shift', Space: 'Space',
}
export const mainKey = (b: Bind) => b.find(Boolean) ?? ''
export const keyName = (code: string) => NAMES[code] ?? (code || 'Not set').replace(/^(Key|Digit)/, '')

export class Controls {
  binds: Record<Action, Bind> = defaults()
  held = new Set<string>()
  dx = 0
  dy = 0
  /** Is the game listening? When false, the page behaves normally. */
  active = false
  onAction: (a: Action) => void = () => {}
  onKey: (code: string) => boolean = () => false
  /** Any click while playing: a chance to recapture a mouse the browser let go. */
  onClick: () => void = () => {}
  private capture: ((code: string) => void) | null = null
  /** The mouse button just captured for a control: its release must not click or navigate. */
  private swallow = -1
  private lastWheel = 0

  constructor() {
    try {
      const saved = localStorage.getItem('cc.binds2')
      this.binds = mergeBinds(saved ? JSON.parse(saved) : migrateBinds(JSON.parse(localStorage.getItem('cc.binds') ?? '{}')))
    } catch {
      /* storage unavailable */
    }
    addEventListener('keydown', (e) => {
      if (this.take(e, e.code)) return
      if (!e.repeat && this.onKey(e.code)) return void e.preventDefault()
      if (!this.active || e.code === 'Escape' || e.code.startsWith('F1')) return
      e.preventDefault()
      if (!e.repeat) this.down(e.code)
    })
    addEventListener('keyup', (e) => {
      if (this.active) e.preventDefault()
      this.held.delete(e.code)
    })
    addEventListener('mousedown', (e) => {
      this.swallow = -1
      if (this.take(e, `Mouse${e.button}`)) return void (this.swallow = e.button)
      if (!this.active) return
      if ((e.target as HTMLElement).closest?.('button, input, select, a')) return
      e.preventDefault()
      this.onClick()
      this.down(`Mouse${e.button}`)
    })
    addEventListener('mouseup', (e) => {
      if (e.button > 2 && (this.active || this.swallow === e.button)) e.preventDefault() // side buttons would navigate
      this.held.delete(`Mouse${e.button}`)
    })
    for (const k of ['click', 'auxclick'] as const) addEventListener(k, (e) => {
      if (e.button !== this.swallow) return
      this.swallow = -1
      e.preventDefault()
      e.stopPropagation()
    }, { capture: true })
    addEventListener('contextmenu', (e) => { if (this.active || this.capture || this.swallow === 2) e.preventDefault() })
    addEventListener('wheel', (e) => {
      const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown'
      if (this.take(e, code) || !this.active) return
      e.preventDefault()
      // One notch can arrive as several events.
      if (e.timeStamp - this.lastWheel > 60) this.fire(code)
      this.lastWheel = e.timeStamp
    }, { passive: false })
    addEventListener('mousemove', (e) => {
      if (!this.active) return
      this.dx += e.movementX
      this.dy += e.movementY
    })
    addEventListener('blur', () => this.held.clear())
  }

  private take(e: Event, code: string): boolean {
    if (!this.capture) return false
    e.preventDefault()
    const done = this.capture
    this.capture = null
    done(code)
    return true
  }
  private down(code: string) {
    this.held.add(code)
    this.fire(code)
  }
  private fire(code: string) {
    for (const a of ACTIONS) if (this.binds[a].includes(code)) this.onAction(a)
  }
  external: (a: Action) => boolean = () => false
  is(a: Action) {
    return this.external(a) || this.binds[a].some((k) => !!k && this.held.has(k))
  }
  /** Waits for a key. Esc leaves things alone, Backspace or Delete clears the slot. Returns the control that lost the key, if any. */
  rebind(a: Action, slot: 0 | 1): Promise<Action | null> {
    return new Promise((ok) => {
      this.capture = (code) => {
        if (code === 'Escape') return ok(null)
        const lost = this.assign(a, slot, code === 'Backspace' || code === 'Delete' ? '' : code)
        this.save()
        ok(lost)
      }
    })
  }
  /** One key does one thing, so taking a key gives its old owner the one you had here. */
  assign(a: Action, slot: 0 | 1, code: string): Action | null {
    const had = this.binds[a][slot]
    if (code && this.binds[a].includes(code)) return null
    let lost: Action | null = null
    if (code) for (const x of ACTIONS) for (const n of [0, 1] as const) {
      if ((x === a && n === slot) || this.binds[x][n] !== code) continue
      this.binds[x][n] = had
      if (x !== a) lost = x
    }
    this.binds[a][slot] = code
    return lost
  }
  reset() {
    this.binds = defaults()
    this.save()
  }
  private save() {
    try {
      // Only what differs, so new defaults still reach you.
      const mine = Object.fromEntries(ACTIONS.filter((a) => this.binds[a].join() !== DEFAULT_BINDS[a].join()).map((a) => [a, this.binds[a]]))
      localStorage.setItem('cc.binds2', JSON.stringify(mine))
    } catch {
      /* storage unavailable */
    }
  }
}

/** Raw mouse input where the browser supports it, so OS acceleration does not apply. */
export async function lockPointer(el: HTMLElement): Promise<boolean> {
  try {
    await el.requestPointerLock({ unadjustedMovement: true })
    return true
  } catch {
    try {
      await el.requestPointerLock()
      return true
    } catch {
      return false
    }
  }
}
/** Only on request. Fullscreen with keyboard lock is the only way a page can receive Ctrl+W. */
export async function toggleFullscreen(binds: Record<Action, Bind>) {
  try {
    if (document.fullscreenElement) return await document.exitFullscreen()
    await document.documentElement.requestFullscreen()
    await (navigator as unknown as { keyboard?: { lock(k: string[]): Promise<void> } }).keyboard?.lock(Object.values(binds).flat().filter((k) => k && !/^(Mouse|Wheel)/.test(k)))
  } catch {
    /* denied or unsupported: windowed play still works */
  }
}
