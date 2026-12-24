import * as THREE from 'three'
import { model } from './models'
import { Rig } from './rig'
import type { SimEvent, World } from '../engine/sim'

export type CameraMode = 'first' | 'third' | 'side' | 'orbit'

/** Procedural ground so the app ships no image files. */
function groundTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const pixels = g.createImageData(512, 512)
  const noise = new Float32Array(512 * 512)
  for (let size = 4; size <= 512; size *= 2) {
    const field = Float32Array.from({ length: size * size }, () => (rnd() - .5) * (size === 512 ? 48 : 24))
    const at = (x: number, y: number) => field[(y % size) * size + x % size]
    for (let i = 0; i < noise.length; i++) {
      const u = (i % 512) * size / 512, v = Math.floor(i / 512) * size / 512
      const x = Math.floor(u), y = Math.floor(v)
      const row = (j: number) => THREE.MathUtils.lerp(at(x, j), at(x + 1, j), u - x)
      noise[i] += THREE.MathUtils.lerp(row(y), row(y + 1), v - y)
    }
  }
  noise.forEach((n, i) => pixels.data.set([148 + n, 127 + n, 106 + n, 255], i * 4))
  g.putImageData(pixels, 0, 0)
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * 512, y = rnd() * 512, r = 1 + rnd() ** 4 * 4
    g.fillStyle = 'rgba(55,41,34,.38)'
    g.fillRect(x, y, r, 1.5)
    g.fillStyle = 'rgba(246,224,197,.55)'
    g.fillRect(x, y - 1, r, 1)
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(14, 14)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

export class Scene {
  renderer: THREE.WebGLRenderer
  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(70, 1, 4, 9000)
  you: Rig
  them: Rig
  fov = 100
  private knives: THREE.Object3D[] = []
  private sparks: { p: THREE.Points; vel: Float32Array; life: number }[] = []
  private shake = 0
  private orbit = 0
  private sun: THREE.DirectionalLight
  private sideEye = new THREE.Vector3()

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    const sky = document.createElement('canvas')
    sky.width = 512
    sky.height = 256
    const ctx = sky.getContext('2d')!
    const gradient = ctx.createLinearGradient(0, 0, 0, 256)
    for (const [i, color] of ['#5688b0', '#91bad7', '#e5ded2', '#715643', '#39291f'].entries())
      gradient.addColorStop(i / 4, color)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 512, 256)
    const env = new THREE.CanvasTexture(sky)
    env.mapping = THREE.EquirectangularReflectionMapping
    env.colorSpace = THREE.SRGBColorSpace
    this.scene.background = this.scene.environment = env
    this.scene.environmentIntensity = .86
    this.scene.fog = new THREE.Fog(0xe5ded2, 1150, 5300)

    this.scene.add(new THREE.HemisphereLight(0xdfe9f0, 0x5a5240, 1.05))
    this.sun = new THREE.DirectionalLight(0xffefd9, 3.1)
    this.sun.position.set(500, 900, 350)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    const cam = this.sun.shadow.camera
    cam.left = cam.bottom = -1550
    cam.right = cam.top = 1550
    cam.far = 4200
    this.sun.shadow.bias = -0.00013
    this.sun.shadow.normalBias = .7
    this.scene.add(this.sun, this.sun.target)
    this.arena()
    this.you = new Rig(0x244579, true)
    this.them = new Rig(0x971622)
    this.scene.add(this.you.root, this.them.root)
    addEventListener('resize', () => this.resize())
    this.resize()
  }

  private arena() {
    const sand = groundTexture()
    const ground = new THREE.Mesh(new THREE.CircleGeometry(6000, 64), new THREE.MeshStandardMaterial({ map: sand, bumpMap: sand, bumpScale: 1.3, roughness: 1 }))
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    this.scene.add(ground)
    const place = (part: string, angle: number, radius: number, color?: number) => {
      const obj = model(part, color)
      obj.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius)
      obj.rotation.y = angle + Math.PI
      this.scene.add(obj)
      return obj
    }
    for (let i = 0; i < 16; i++) {
      const angle = i * Math.PI / 8
      const color = i % 4 < 2 ? 0x8c1b23 : 0x234470
      place('rail', angle, 1240, color)
      if (i % 2 === 0) place('standard', angle + Math.PI / 16, 1320, color)
      if (i % 4 === 0) place('tower', angle, 2010)
      else if (i % 4 !== 2) place('gallery', angle, 1550, color)
    }
    for (let i = 0; i < 60; i++) {
      const fir = place('fir', i * 2.4, 2600 + 700 * Math.sin(i * 8.7) ** 2)
      fir.scale.setScalar(.65 + .65 * Math.sin(i * 3.9) ** 2)
      fir.traverse(child => { child.castShadow = false })
    }
    const hill = new THREE.MeshStandardMaterial({ color: 0x5d6a52, roughness: 1 })
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7 + 0.2
      const h = new THREE.Mesh(new THREE.SphereGeometry(900 + (i % 3) * 350, 20, 12), hill)
      h.position.set(Math.cos(a) * 4200, -520, Math.sin(a) * 4200)
      this.scene.add(h)
    }
  }

  resize() {
    const w = innerWidth, h = innerHeight
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
  }

  setFirstPerson(on: boolean) {
    this.you.setFirstPerson(on)
  }

  effects(w: World, events: SimEvent[]) {
    for (const e of events) {
      if (e.k === 'blocked' || e.k === 'countered' || e.k === 'guarded') this.spark(w, e.k === 'countered' ? 0x8fc4ff : 0xffd98a, 26, 1 - e.who)
      if (e.k === 'hit') {
        this.spark(w, 0xb01810, 20, 1 - e.who)
        if (e.who === 1) this.shake = 1
      }
      if (e.k === 'stunned' && e.who === 0 && e.cause === 'kick') this.shake = 1.6
    }
  }

  private spark(w: World, color: number, n: number, near: number) {
    const a = w.f[near], b = w.f[1 - near]
    const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      pos[i * 3] = a.x + (b.x - a.x) * 0.3
      pos[i * 3 + 1] = 142
      pos[i * 3 + 2] = a.z + (b.z - a.z) * 0.3
      for (let k = 0; k < 3; k++) vel[i * 3 + k] = (Math.random() - 0.5) * 520 + (k === 1 ? 140 : 0)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 2.6, transparent: true }))
    this.scene.add(p)
    this.sparks.push({ p, vel, life: 1 })
  }

  /**
   * Where to draw a label above the opponent, in pixels. When they are out of
   * view, `side` says which way to turn and the label sits at that edge.
   */
  labelPoint(w: World): { x: number; y: number; side: -1 | 0 | 1 } {
    const [a, b] = w.f
    const up = b.phase === 'down' ? 60 : b.crouch ? 165 : 212
    const p = new THREE.Vector3(b.x, up, b.z)
    const behind = p.clone().applyMatrix4(this.camera.matrixWorldInverse).z > 0
    p.project(this.camera)
    const rel = Math.atan2(-(b.x - a.x), -(b.z - a.z)) - a.yaw
    const left = Math.sin(rel) > 0
    if (behind || Math.abs(p.x) > 1) return { x: left ? 0 : innerWidth, y: innerHeight * 0.42, side: left ? -1 : 1 }
    return { x: ((p.x + 1) / 2) * innerWidth, y: ((1 - p.y) / 2) * innerHeight, side: 0 }
  }

  /** `dt` is simulated seconds; Infinity snaps poses for scrubbing. */
  render(w: World, dt: number, real: number, mode: CameraMode, hitboxes = false) {
    this.you.apply(w.f[0], dt, hitboxes && mode !== 'first')
    this.them.apply(w.f[1], dt, hitboxes)
    this.projectiles(w)
    this.updateSparks(dt === Infinity ? 0 : dt)

    const [a, b] = w.f
    const mid = new THREE.Vector3((a.x + b.x) / 2, 105, (a.z + b.z) / 2)
    this.sun.target.position.copy(mid)
    this.sun.position.set(mid.x + 1350, 1900, mid.z + 900)
    const cam = this.camera
    if (mode === 'first') {
      this.shake *= Math.exp(-real * 9)
      const j = this.shake * 0.035
      cam.position.set(a.x, 163 - (a.crouch ? 45 : 0), a.z)
      cam.rotation.set(a.pitch + (Math.random() - 0.5) * j, a.yaw + (Math.random() - 0.5) * j, this.shake * 0.03, 'YXZ')
      cam.fov = (2 * Math.atan(Math.tan((this.fov * Math.PI) / 360) / cam.aspect) * 180) / Math.PI
    } else if (mode === 'third') {
      // Behind and slightly right, so the fighter sits left of the crosshair as in the game.
      this.shake *= Math.exp(-real * 9)
      const j = this.shake * 0.03
      cam.rotation.set(a.pitch - 0.2 + (Math.random() - 0.5) * j, a.yaw + (Math.random() - 0.5) * j, 0, 'YXZ')
      const back = new THREE.Vector3(74, 0, 225).applyEuler(cam.rotation)
      cam.position.set(a.x + back.x, Math.max(25, 176 - (a.crouch ? 45 : 0) + back.y), a.z + back.z)
      cam.fov = (2 * Math.atan(Math.tan((this.fov * Math.PI) / 360) / cam.aspect) * 180) / Math.PI
    } else {
      if (mode === 'orbit') this.orbit += real * 0.12
      const gap = Math.hypot(a.x - b.x, a.z - b.z)
      const ang = mode === 'orbit' ? this.orbit : 0.32
      // Pull back on narrow windows so both fighters stay in frame.
      const r = Math.max(330, gap * 0.95 + 190) * Math.max(1, 1.25 / cam.aspect)
      this.sideEye.set(mid.x + Math.cos(ang) * r, 165, mid.z + Math.sin(ang) * r)
      cam.position.copy(this.sideEye)
      cam.lookAt(mid)
      // Menus cover the left of the screen: shift the action right.
      cam.fov = 48
    }
    const off = mode === 'first' || mode === 'third' || innerWidth < 900 ? 0 : -Math.min(innerWidth * 0.17, 250)
    if (off) cam.setViewOffset(innerWidth, innerHeight, off, mode === 'side' ? 60 : 0, innerWidth, innerHeight)
    else cam.clearViewOffset()
    cam.updateProjectionMatrix()
    this.renderer.render(this.scene, cam)
  }

  private projectiles(w: World) {
    while (this.knives.length < w.projectiles.length) {
      const k = model('throwing_knife')
      this.scene.add(k)
      this.knives.push(k)
    }
    this.knives.forEach((k, i) => {
      const p = w.projectiles[i]
      k.visible = !!p
      if (!p) return
      k.position.set(...p.pos)
      k.lookAt(p.pos[0] + p.vel[0], p.pos[1] + p.vel[1], p.pos[2] + p.vel[2])
      k.rotateX(Math.PI / 2 + (w.t - p.born) * 0.03)
    })
  }

  private updateSparks(dt: number) {
    this.sparks = this.sparks.filter((s) => {
      s.life -= dt * 2.6
      if (s.life <= 0) {
        this.scene.remove(s.p)
        s.p.geometry.dispose()
        ;(s.p.material as THREE.Material).dispose()
        return false
      }
      const pos = s.p.geometry.getAttribute('position') as THREE.BufferAttribute
      const arr = pos.array as Float32Array
      for (let i = 0; i < arr.length; i++) {
        if (i % 3 === 1) s.vel[i] -= 900 * dt
        arr[i] += s.vel[i] * dt
      }
      pos.needsUpdate = true
      ;(s.p.material as THREE.PointsMaterial).opacity = s.life
      return true
    })
  }
}
