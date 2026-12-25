import { afterEach, expect, it, vi } from 'vitest'
import type { Action } from '../src/input'

afterEach(() => vi.unstubAllGlobals())

async function controller() {
  const pad = { mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false })) }
  vi.stubGlobal('navigator', { getGamepads: () => [pad] })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const { Devices } = await import('../src/devices')
  const actions: Action[] = []
  const controls = { active: true, onAction: (a: Action) => actions.push(a), onKey: () => false, external: (_a: Action) => false }
  const devices = new Devices(controls, () => {})
  function poll(time: number, ...held: number[]) {
    pad.buttons.forEach((button, i) => button.pressed = held.includes(i))
    devices.poll(time, 16)
  }
  return { controls, devices, actions, pad, poll }
}

it('distinguishes a right stick jab from a held crouch', async () => {
  const { controls, actions, poll } = await controller()
  poll(10, 11)
  poll(80)
  poll(100, 11)
  poll(350, 11)
  expect(controls.external('crouch')).toBe(true)
  poll(400)
  expect(controls.external('crouch')).toBe(false)
  expect(actions).toEqual(['jab'])
})

it('recognizes a staggered throw chord and single bumper taps', async () => {
  const { actions, poll } = await controller()
  poll(10, 4)
  poll(40, 4, 5)
  poll(100, 4, 5)
  poll(150)
  poll(200, 5)
  poll(230)
  poll(300, 4)
  poll(370, 4)
  expect(actions).toEqual(['throw', 'stab', 'overhead'])
})

it('supports simultaneous movement, aiming, blocking and alternate strikes', async () => {
  const { pad, devices, controls, actions, poll } = await controller()
  pad.axes = [.05, -1, .6, 0]
  poll(10, 6, 10)
  poll(20, 6, 7, 10)
  poll(30, 6, 7, 10)
  expect(devices.x).toBe(0)
  expect(devices.y).toBe(-1)
  expect(devices.yaw).toBeGreaterThan(0)
  expect(controls.external('block')).toBe(true)
  expect(controls.external('alt')).toBe(true)
  expect(actions).toEqual(['block', 'alt', 'slash'])
})

/** A phone's fighting buttons, without a page. */
async function phone() {
  vi.resetModules()
  let now = 0
  const layer = { innerHTML: '', className: '' } as unknown as HTMLElement
  vi.stubGlobal('navigator', { getGamepads: () => [], maxTouchPoints: 5 })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('document', { createElement: () => layer })
  const { Devices } = await import('../src/devices')
  const actions: Action[] = []
  const controls = { active: true, onAction: (a: Action) => actions.push(a), onKey: () => false, external: (_a: Action) => false }
  const devices = new Devices(controls, () => {})
  devices.mount({ append() {} } as unknown as HTMLElement, false)
  const ids: Partial<Record<Action, number>> = {}
  let next = 1
  const event = (a: Action) => {
    const el = { dataset: { action: a }, classList: { add() {}, remove() {}, contains: () => false }, setPointerCapture() {}, closest: () => el }
    return { timeStamp: now, pointerId: ids[a] ??= next++, clientX: 0, clientY: 0, target: el, preventDefault() {} } as unknown as PointerEvent
  }
  const at = (time: number) => { now = time; devices.poll(time, 16) }
  return { actions, at, down: (a: Action) => layer.onpointerdown!(event(a)) }
}

it('presses the attack once when Block is already held', async () => {
  const { actions, at, down } = await phone()
  down('block')
  at(300)
  down('overhead')
  at(400)
  expect(actions).toEqual(['block', 'overhead'])
})

it('presses the attack again when Block lands just after it', async () => {
  const { actions, at, down } = await phone()
  down('stab')
  at(60)
  down('block')
  expect(actions).toEqual(['stab', 'block', 'stab'])
})

it('leaves a later block as a cancel', async () => {
  const { actions, at, down } = await phone()
  down('slash')
  at(300)
  down('block')
  expect(actions).toEqual(['slash', 'block'])
})
