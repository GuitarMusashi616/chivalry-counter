export type Action =
  | 'slash' | 'overhead' | 'stab' | 'special' | 'jab' | 'kick' | 'throw' | 'block' | 'feint' | 'alt'
  | 'altSlash' | 'altOverhead' | 'dodge' | 'crouch' | 'forward' | 'back' | 'left' | 'right' | 'slot1' | 'slot2' | 'slot3' | 'camera'

export const ACTION_NAMES: Record<Action, string> = {
  slash: 'Slash', overhead: 'Overhead', stab: 'Stab', special: 'Special', jab: 'Jab', kick: 'Kick', throw: 'Throw',
  block: 'Block', feint: 'Feint (cancel)', alt: 'Alternate (hold)', altSlash: 'Alternate slash', altOverhead: 'Alternate overhead',
  dodge: 'Dodge', crouch: 'Crouch', forward: 'Forward', back: 'Back', left: 'Left', right: 'Right',
  slot1: 'Weapon 1', slot2: 'Weapon 2', slot3: 'Weapon 3', camera: 'First / third person',
}
export const DEFAULT_BINDS: Record<Action, string> = {
  slash: 'Mouse0', overhead: 'WheelDown', stab: 'WheelUp', special: 'KeyQ', jab: 'KeyR', kick: 'KeyF', throw: 'KeyG',
  block: 'Mouse2', feint: 'KeyV', alt: 'AltLeft', altSlash: 'Mouse4', altOverhead: 'Mouse3',
  dodge: 'Space', crouch: 'ControlLeft', forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD',
  slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3', camera: 'KeyP',
}
const NAMES: Record<string, string> = {
  Mouse0: 'Left click', Mouse1: 'Middle click', Mouse2: 'Right click', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  WheelUp: 'Wheel up', WheelDown: 'Wheel down', AltLeft: 'Alt', ControlLeft: 'Ctrl', ShiftLeft: 'Shift', Space: 'Space',
}
export const keyName = (code: string) => NAMES[code] ?? code.replace(/^(Key|Digit)/, '')

export class Controls {
  binds: Record<Action, string> = { ...DEFAULT_BINDS }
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
  private lastWheel = 0

  constructor() {
    try {
      Object.assign(this.binds, JSON.parse(localStorage.getItem('cc.binds') ?? '{}'))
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
      if (this.take(e, `Mouse${e.button}`) || !this.active) return
      if ((e.target as HTMLElement).closest?.('button, input, select, a')) return
      e.preventDefault()
      this.onClick()
      this.down(`Mouse${e.button}`)
    })
    addEventListener('mouseup', (e) => {
      if (this.active && e.button > 2) e.preventDefault() // side buttons would navigate
      this.held.delete(`Mouse${e.button}`)
    })
    addEventListener('contextmenu', (e) => { if (this.active || this.capture) e.preventDefault() })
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
    for (const a of Object.keys(this.binds) as Action[]) if (this.binds[a] === code) this.onAction(a)
  }
  is(a: Action) {
    return this.held.has(this.binds[a])
  }
  rebind(a: Action): Promise<void> {
    return new Promise((ok) => {
      this.capture = (code) => {
        if (code !== 'Escape') {
          // Swap, so no two actions end up on one key.
          const clash = (Object.keys(this.binds) as Action[]).find((x) => x !== a && this.binds[x] === code)
          if (clash) this.binds[clash] = this.binds[a]
          this.binds[a] = code
          this.save()
        }
        ok()
      }
    })
  }
  reset() {
    this.binds = { ...DEFAULT_BINDS }
    this.save()
  }
  private save() {
    try {
      localStorage.setItem('cc.binds', JSON.stringify(this.binds))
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
/** Fullscreen with keyboard lock is the only way a page can receive Ctrl+W. */
export async function goFullscreen() {
  try {
    await document.documentElement.requestFullscreen()
    await (navigator as unknown as { keyboard?: { lock(k: string[]): Promise<void> } }).keyboard?.lock([
      'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyR', 'KeyF', 'KeyG', 'KeyV', 'AltLeft', 'ControlLeft', 'Space', 'Digit1', 'Digit2', 'Digit3', 'KeyP',
    ])
  } catch {
    /* denied or unsupported: windowed play still works */
  }
}
