import * as THREE from 'three'
import { Rig } from './rig'
import type { SimEvent, World } from '../engine/sim'

export type CameraMode = 'first' | 'third' | 'side' | 'orbit'

/** Procedural ground so the app ships no image files. */
function groundTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#6b6650'
  g.fillRect(0, 0, 512, 512)
  let s = 7
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 5200; i++) {
    const r = rnd()
    g.fillStyle = r < 0.45 ? 'rgba(74,82,48,.35)' : r < 0.8 ? 'rgba(92,78,58,.4)' : 'rgba(150,142,118,.25)'
    const w = 2 + rnd() * 9
    g.fillRect(rnd() * 512, rnd() * 512, w, 1 + rnd() * 4)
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
  private knives: THREE.Mesh[] = []
  private sparks: { p: THREE.Points; vel: Float32Array; life: number }[] = []
  private shake = 0
  private orbit = 0
  private sun: THREE.DirectionalLight
  private sideEye = new THREE.Vector3()

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.scene.background = new THREE.Color(0xb4c0c6)
    this.scene.fog = new THREE.Fog(0xb4c0c6, 1400, 5200)

    this.scene.add(new THREE.HemisphereLight(0xdfe9f0, 0x5a5240, 1.7))
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.6)
    this.sun.position.set(500, 900, 350)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    const cam = this.sun.shadow.camera
    cam.left = cam.bottom = -600
    cam.right = cam.top = 600
    cam.far = 2200
    this.sun.shadow.bias = -0.0006
    this.scene.add(this.sun, this.sun.target)
    this.arena()
    this.you = new Rig({ cloth: 0x274b8f, trim: 0xe0b53a }, true)
    this.them = new Rig({ cloth: 0xa3211d, trim: 0x17130f })
    this.scene.add(this.you.root, this.them.root)
    addEventListener('resize', () => this.resize())
    this.resize()
  }

  private arena() {
    const ground = new THREE.Mesh(new THREE.CircleGeometry(6000, 64), new THREE.MeshStandardMaterial({ map: groundTexture(), roughness: 1 }))
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    this.scene.add(ground)
    const N = 150
    const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(13, 17, 230, 7), new THREE.MeshStandardMaterial({ color: 0x5b4632, roughness: 1 }), N)
    const tips = new THREE.InstancedMesh(new THREE.ConeGeometry(13, 34, 7), new THREE.MeshStandardMaterial({ color: 0x8a7050, roughness: 1 }), N)
    const m = new THREE.Matrix4()
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2
      const h = Math.sin(i * 12.9) * 14
      m.makeTranslation(Math.cos(a) * 1150, 100 + h, Math.sin(a) * 1150)
      posts.setMatrixAt(i, m)
      m.makeTranslation(Math.cos(a) * 1150, 232 + h, Math.sin(a) * 1150)
      tips.setMatrixAt(i, m)
    }
    this.scene.add(posts, tips)
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3
      const red = i % 2 === 0
      const g = new THREE.Group()
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(4, 5, 520, 6), new THREE.MeshStandardMaterial({ color: 0x3c2f24 }))
      pole.position.y = 260
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(90, 210, 1, 1), new THREE.MeshStandardMaterial({ color: red ? 0x9c2320 : 0x2b509a, side: THREE.DoubleSide, roughness: 1 }))
      flag.position.set(0, 400, 8)
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(18, 210), new THREE.MeshStandardMaterial({ color: red ? 0x17130f : 0xe0b53a, side: THREE.DoubleSide, roughness: 1 }))
      bar.position.set(0, 400, 9)
      g.add(pole, flag, bar)
      g.position.set(Math.cos(a) * 1230, 0, Math.sin(a) * 1230)
      g.lookAt(0, 0, 0)
      this.scene.add(g)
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
    this.sun.position.set(mid.x + 500, 900, mid.z + 350)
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
      const k = new THREE.Mesh(new THREE.BoxGeometry(3, 1.2, 26), new THREE.MeshStandardMaterial({ color: 0xdfe5e8, metalness: 0.8, roughness: 0.3 }))
      k.castShadow = true
      this.scene.add(k)
      this.knives.push(k)
    }
    this.knives.forEach((k, i) => {
      const p = w.projectiles[i]
      k.visible = !!p
      if (!p) return
      k.position.set(...p.pos)
      k.lookAt(p.pos[0] + p.vel[0], p.pos[1] + p.vel[1], p.pos[2] + p.vel[2])
      k.rotateX((w.t - p.born) * 0.03)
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
