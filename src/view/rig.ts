// A knight built from primitives and posed straight from simulation state.
// During the release phase the weapon is placed by swingAt(), the same function
// the hit test uses, so the drawn blade and the hitbox cannot drift apart.
import * as THREE from 'three'
import { swingAt, PIVOT_Y, type V3 } from '../engine/geometry'
import { CONTACT, rangeOf, type MoveType, type Weapon } from '../engine/weapons'
import { weaponOf, type Fighter } from '../engine/sim'

export interface Colours { cloth: number; trim: number }
const RAD = Math.PI / 180
const Y = new THREE.Vector3(0, 1, 0)
const v = (a: V3) => new THREE.Vector3(a[0], a[1], -a[2]) // (right, up, forward) to three axes
const ease = (x: number) => 1 - (1 - x) ** 3
const smooth = (x: number) => x * x * (3 - 2 * x)

const mat = (color: number, metalness = 0, roughness = 0.85) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness, flatShading: metalness > 0.3 })

function bone(r1: number, r2: number, m: THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, 1, 10), m)
  mesh.castShadow = true
  return mesh
}
const tmp = new THREE.Vector3()
function between(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) {
  tmp.subVectors(b, a)
  const len = Math.max(0.01, tmp.length())
  mesh.position.copy(a).addScaledVector(tmp, 0.5)
  mesh.scale.set(1, len, 1)
  mesh.quaternion.setFromUnitVectors(Y, tmp.divideScalar(len))
}
/** Elbow or knee position for a two-bone limb bending toward `pole`. */
function bend(a: THREE.Vector3, b: THREE.Vector3, upper: number, lower: number, pole: THREE.Vector3) {
  const d = new THREE.Vector3().subVectors(b, a)
  const len = Math.min(d.length(), upper + lower - 0.5)
  d.normalize()
  const along = (upper * upper - lower * lower + len * len) / (2 * len)
  const out = Math.sqrt(Math.max(0, upper * upper - along * along))
  const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize()
  return a.clone().addScaledVector(d, along).addScaledVector(p, out)
}

/** Weapon mesh pointing up +Y from the grip, cutting edge toward +X. */
function buildWeapon(w: Weapon): { mesh: THREE.Group; length: number } {
  const g = new THREE.Group()
  const steel = mat(0xc9d0d4, 0.85, 0.32), wood = mat(0x5d4027), dark = mat(0x2a2522), brass = mat(0xb08a3e, 0.7, 0.4)
  const reach = w.slash ? rangeOf(w, 'slash') : 60
  const length = w.slash ? reach - 48 : 26
  const box = (sx: number, sy: number, sz: number, m: THREE.Material, y: number, x = 0) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m)
    b.position.set(x, y, 0)
    b.castShadow = true
    g.add(b)
    return b
  }
  const plate = (pts: [number, number][], depth: number, y: number) => {
    const s = new THREE.Shape(pts.map(([x, yy]) => new THREE.Vector2(x, yy)))
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }), steel)
    m.position.set(0, y, -depth / 2)
    m.castShadow = true
    g.add(m)
  }
  const id = w.id
  if (id.includes('axe')) {
    box(3.4, length + 28, 3.4, wood, length / 2 - 14)
    const big = id === 'executioners_axe' ? 1.25 : 1
    plate([[0, -7], [9 * big, -9], [21 * big, -19 * big], [24 * big, 0], [20 * big, 17 * big], [9 * big, 8], [0, 7]], 2.4, length - 13)
  } else if (id.includes('mace')) {
    box(3.4, length + 14, 3.4, wood, length / 2 - 12)
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(id === 'heavy_mace' ? 11 : 8, 0), steel)
    head.position.y = length - 8
    head.castShadow = true
    g.add(head)
    for (let i = 0; i < 6; i++) {
      const f = box(3, 13, id === 'heavy_mace' ? 26 : 20, steel, length - 8)
      f.rotation.y = (i * Math.PI) / 6
      f.scale.x = 0.5
    }
  } else {
    const tail = w.twoHanded ? 26 : 10
    const wide = id === 'messer' ? 7.5 : id === 'throwing_knife' ? 3 : 4.8
    const tip = length
    plate(id === 'messer'
      ? [[-2, 6], [wide - 2, 6], [wide + 1, tip * 0.7], [wide - 2, tip * 0.9], [-1, tip], [-3, tip * 0.6]]
      : [[-wide / 2, 5], [wide / 2, 5], [wide / 2.6, tip - 9], [0, tip], [-wide / 2.6, tip - 9]], 1.3, 0)
    if (id !== 'throwing_knife') box(id === 'short_sword' ? 16 : 24, 2.6, 3, brass, 5)
    box(2.8, tail, 2.8, dark, 4 - tail / 2)
    if (id !== 'throwing_knife') box(5, 5, 5, brass, 3 - tail)
  }
  return { mesh: g, length }
}

interface Pose { grip: THREE.Vector3; dir: THREE.Vector3; edge: 'side' | 'fwd' }
const dirOf = (a: number, e: number): V3 => [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]

export class Rig {
  root = new THREE.Group()
  private upper = new THREE.Group()
  private body = new THREE.Group()
  private weapon!: { mesh: THREE.Group; length: number }
  private weaponId = ''
  private arms: THREE.Mesh[][] = []
  private legs: THREE.Mesh[][] = []
  private hands: THREE.Mesh[] = []
  private boots: THREE.Mesh[] = []
  private head = new THREE.Group()
  private trail: THREE.Mesh
  private trailMat: THREE.MeshBasicMaterial
  private hitLine: THREE.Line
  private capsules = new THREE.Group()
  private shown: Pose | null = null
  private walk = 0
  private lastX = 0
  private lastZ = 0
  private lean = 0

  constructor(c: Colours, private firstPerson = false) {
    const cloth = mat(c.cloth), trim = mat(c.trim), mail = mat(0x6d7478, 0.6, 0.5), steel = mat(0xaab2b6, 0.8, 0.38), leather = mat(0x3a2c22)
    this.root.add(this.body, this.upper)
    this.upper.position.y = PIVOT_Y

    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = this.body) => {
      const mesh = new THREE.Mesh(geo, m)
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      to.add(mesh)
      return mesh
    }
    const torso = add(new THREE.CylinderGeometry(23, 18, 50, 12), cloth, 0, 122, 0)
    torso.scale.z = 0.68
    const stripe = add(new THREE.CylinderGeometry(23.4, 18.4, 50.2, 12, 1, true, Math.PI * 0.86, Math.PI * 0.28), trim, 0, 122, 0)
    stripe.scale.z = 0.69
    add(new THREE.CylinderGeometry(19, 19, 6, 12), leather, 0, 96, 0).scale.z = 0.75
    const skirt = add(new THREE.CylinderGeometry(18, 25, 32, 12, 1, true), cloth, 0, 79, 0)
    skirt.scale.z = 0.75
    ;(skirt.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide
    add(new THREE.CylinderGeometry(9, 14, 10, 10), mail, 0, 149, 0)
    for (const s of [-1, 1]) add(new THREE.SphereGeometry(10.5, 10, 8), steel, s * 23, 141, 0)

    add(new THREE.CylinderGeometry(11.5, 12.5, 25, 12), steel, 0, 12, 0, this.head)
    add(new THREE.CylinderGeometry(8, 11.5, 4, 12), steel, 0, 26, 0, this.head)
    add(new THREE.BoxGeometry(19, 2.2, 3), mat(0x0b0c0d), 0, 15, -11, this.head)
    add(new THREE.BoxGeometry(2.4, 23, 2), trim, 0, 11, -12.2, this.head)
    this.head.position.y = 154
    this.body.add(this.head)

    for (let i = 0; i < 2; i++) {
      const arm = [bone(7, 6, mail), bone(6, 4.8, firstPerson ? steel : mail)]
      const leg = [bone(10, 8, mail), bone(8, 6, steel)]
      this.arms.push(arm)
      this.legs.push(leg)
      this.upper.add(...arm)
      this.body.add(...leg)
      this.hands.push(add(new THREE.SphereGeometry(5.6, 8, 6), leather, 0, 0, 0, this.upper))
      this.boots.push(add(new THREE.BoxGeometry(10, 9, 25), leather, 0, 5, 0))
    }

    this.trailMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false, vertexColors: true, blending: THREE.AdditiveBlending })
    const tg = new THREE.BufferGeometry()
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3))
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3))
    const idx: number[] = []
    for (let i = 0; i < TRAIL - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
    tg.setIndex(idx)
    this.trail = new THREE.Mesh(tg, this.trailMat)
    this.trail.frustumCulled = false
    this.upper.add(this.trail)

    this.hitLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]),
      new THREE.LineBasicMaterial({ color: 0xff4438, depthTest: false }),
    )
    this.hitLine.frustumCulled = false
    this.upper.add(this.hitLine)
    const wire = new THREE.MeshBasicMaterial({ color: 0x7fe0c0, wireframe: true, transparent: true, opacity: 0.35 })
    for (const [lo, hi, r] of [[158, 176, 13], [92, 146, 24], [12, 88, 19]]) {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, hi - lo, 4, 10), wire)
      m.position.y = (lo + hi) / 2
      this.capsules.add(m)
    }
    this.root.add(this.capsules)
    if (firstPerson) this.setFirstPerson(true)
  }

  setFirstPerson(on: boolean) {
    this.firstPerson = on
    this.body.children.forEach((c) => (c.visible = !on))
  }

  /** dt in seconds; pass Infinity to snap (scrubbing). */
  apply(f: Fighter, dt: number, hitboxes = false) {
    const wpn = weaponOf(f)
    if (this.weaponId !== wpn.id) {
      if (this.weapon) this.upper.remove(this.weapon.mesh)
      this.weapon = buildWeapon(wpn)
      this.weaponId = wpn.id
      this.upper.add(this.weapon.mesh)
    }
    this.root.position.set(f.x, 0, f.z)
    this.root.rotation.order = 'YXZ'
    // Knocked down: topple backwards.
    const fall = f.phase === 'down' ? Math.min(1, f.t / 420) ** 2 : 0
    this.root.rotation.set((fall * Math.PI) / 2, f.yaw, 0)
    this.root.position.y = fall * 18
    const drop = f.crouch ? 45 : 0
    this.upper.position.y = PIVOT_Y - drop
    this.upper.rotation.x = f.pitch
    this.head.rotation.x = f.pitch * 0.6

    const target = this.poseFor(f, wpn)
    const live = f.phase === 'release'
    if (!this.shown || live || dt === Infinity) this.shown = target
    else {
      const k = 1 - Math.exp(-dt * 26)
      this.shown = { grip: this.shown.grip.clone().lerp(target.grip, k), dir: this.shown.dir.clone().lerp(target.dir, k).normalize(), edge: target.edge }
    }
    this.place(f, wpn, this.shown)
    this.legsFor(f, dt)
    this.trailFor(f, wpn)

    const lean = f.phase === 'stunned' ? 0.3 : f.phase === 'blocked' ? 0.12 : attackLean(f)
    this.lean = dt === Infinity ? lean : this.lean + (lean - this.lean) * (1 - Math.exp(-dt * 12))
    this.body.rotation.x = this.firstPerson ? 0 : this.lean
    this.capsules.visible = hitboxes
    this.capsules.position.y = -drop
    this.hitLine.visible = hitboxes && live && !!f.move && f.move.type !== 'throw'
    if (this.hitLine.visible) {
      const s = swingAt(f.move!.type, f.move!.alt, f.t / f.dur, rangeOf(wpn, f.move!.type, f.move!.alt))
      const y = f.move!.type === 'kick' ? 100 - PIVOT_Y : 0
      const pos = this.hitLine.geometry.getAttribute('position') as THREE.BufferAttribute
      const a = v(s.dir).multiplyScalar(s.inner), b = v(s.dir).multiplyScalar(s.outer)
      pos.setXYZ(0, a.x, a.y + y, a.z)
      pos.setXYZ(1, b.x, b.y + y, b.z)
      pos.needsUpdate = true
    }
  }

  private swingPose(type: MoveType, alt: boolean, p: number, wpn: Weapon): Pose {
    const range = rangeOf(wpn, type, alt)
    const s = swingAt(type, alt, p, range)
    const dir = v(s.dir)
    const grip = dir.clone().multiplyScalar(s.outer - this.weapon.length)
    if (type === 'stab') {
      const back = 1 - Math.min(1, p / 0.35)
      grip.x += (alt ? -20 : 20) * back
      grip.y -= 10 * back
    }
    return { grip, dir, edge: type === 'slash' ? 'side' : 'fwd' }
  }

  private poseFor(f: Fighter, wpn: Weapon): Pose {
    // In first person, hold the weapon clear of the crosshair.
    const idle: Pose = this.firstPerson ? { grip: v([30, -34, 44]), dir: v([0.12, 0.84, 0.52]).normalize(), edge: 'fwd' } : { grip: v([17, -30, 36]), dir: v([-0.22, 0.86, 0.46]).normalize(), edge: 'fwd' }
    if (f.blocking) return { grip: v([30, -12, 40]), dir: v([-0.86, 0.48, 0.16]).normalize(), edge: 'fwd' }
    if (f.phase === 'stunned' || f.phase === 'down') return { grip: v([30, -48, 22]), dir: v([0.5, -0.25, 0.8]).normalize(), edge: 'fwd' }
    const m = f.move
    if (!m || m.type === 'jab' || m.type === 'kick') return idle
    const type: MoveType = m.type === 'throw' || m.type === 'special' ? 'overhead' : m.type
    const side = m.alt ? -1 : 1
    const cocked: Pose = type === 'slash'
      ? { dir: v(dirOf(side * 138 * RAD, 28 * RAD)), grip: v([side * 34, 6, -4]), edge: 'side' }
      : type === 'overhead'
        ? { dir: v(dirOf(side * 0.3, 142 * RAD)), grip: v([side * 13, 40, -4]), edge: 'fwd' }
        : { dir: v([side * -0.06, 0.02, 1]).normalize(), grip: v([side * 25, -6, -18]), edge: 'fwd' }
    const mix = (a: Pose, b: Pose, k: number): Pose => ({ grip: a.grip.clone().lerp(b.grip, k), dir: a.dir.clone().lerp(b.dir, k).normalize(), edge: b.edge })
    const k = f.dur ? Math.min(1, f.t / f.dur) : 1
    switch (f.phase) {
      case 'holding': return mix(idle, cocked, ease(k))
      case 'windup': return mix(cocked, this.swingPose(type, m.alt, 0, wpn), smooth(k))
      case 'release': return this.swingPose(type, m.alt, k, wpn)
      case 'blocked': return mix(this.swingPose(type, m.alt, CONTACT[type] * 0.8, wpn), idle, smooth(k))
      default: return mix(this.swingPose(type, m.alt, 1, wpn), idle, smooth(k))
    }
  }

  private place(f: Fighter, wpn: Weapon, p: Pose) {
    const { mesh } = this.weapon
    mesh.position.copy(p.grip)
    const x = p.edge === 'side' ? new THREE.Vector3().crossVectors(Y, p.dir) : new THREE.Vector3().crossVectors(p.dir, new THREE.Vector3(1, 0, 0))
    if (x.lengthSq() < 0.01) x.set(1, 0, 0)
    // Lead with the edge: mirrored slashes cut the other way.
    if (f.move && p.edge === 'side' && f.move.alt) x.negate()
    x.addScaledVector(p.dir, -x.dot(p.dir)).normalize()
    if (p.edge === 'fwd') x.negate()
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, p.dir, new THREE.Vector3().crossVectors(x, p.dir)))
    const thrown = f.move?.type === 'throw' && (f.phase === 'release' || f.phase === 'recovery')
    mesh.visible = !thrown

    const right = p.grip.clone()
    let left = wpn.twoHanded ? p.grip.clone().addScaledVector(p.dir, -17) : v([-19, -26, 30])
    if (f.move?.type === 'jab') {
      const k = f.t / f.dur
      if (f.phase === 'windup') left = v([-22, -4, 26 - 24 * k])
      else if (f.phase === 'release') {
        const s = swingAt('jab', false, k, rangeOf(wpn, 'jab'))
        left = v([-8 * (1 - k), 0, Math.min(s.outer, 74)])
      }
    }
    const poles = [new THREE.Vector3(0.7, -1, 0.25), new THREE.Vector3(-0.7, -1, 0.25)]
    ;[right, left].forEach((hand, i) => {
      const shoulder = new THREE.Vector3(i ? -22 : 22, 0, 0)
      const reach = hand.clone().sub(shoulder)
      const stretch = Math.max(1, reach.length() / 63)
      const elbow = bend(shoulder, hand, 32 * stretch, 32 * stretch, poles[i])
      between(this.arms[i][0], shoulder, elbow)
      between(this.arms[i][1], elbow, hand)
      this.hands[i].position.copy(hand)
      if (this.firstPerson) this.arms[i][0].visible = false
      else this.arms[i][0].visible = true
    })
  }

  private legsFor(f: Fighter, dt: number) {
    const moved = Math.hypot(f.x - this.lastX, f.z - this.lastZ)
    this.lastX = f.x
    this.lastZ = f.z
    if (dt !== Infinity) this.walk += moved * 0.055
    const stride = dt === Infinity ? 0 : Math.min(1, moved / Math.max(1, dt * 260))
    const drop = f.crouch ? 32 : 0
    const kicking = f.move?.type === 'kick' && f.phase !== 'recovery'
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1
      const ph = Math.sin(this.walk + i * Math.PI)
      const hip = new THREE.Vector3(s * 10, 90 - drop, 0)
      let foot = new THREE.Vector3(s * 14, 8 + Math.max(0, ph) * 9 * stride, -s * 13 - ph * 20 * stride)
      if (kicking && i === 0) {
        const k = f.t / f.dur
        if (f.phase === 'windup') foot.lerp(new THREE.Vector3(10, 62, 8), smooth(k))
        else foot = new THREE.Vector3(4, 72, -Math.min(82, 40 + 160 * k))
      }
      const knee = bend(hip, foot, 45, 45, new THREE.Vector3(0, 0, -1))
      between(this.legs[i][0], hip, knee)
      between(this.legs[i][1], knee, foot)
      this.boots[i].position.copy(foot).add(new THREE.Vector3(0, -3, -5))
      this.boots[i].rotation.x = kicking && i === 0 ? 1.1 : 0
      const show = !this.firstPerson || (kicking && i === 0)
      this.legs[i].forEach((l) => (l.visible = show))
      this.boots[i].visible = show
    }
  }

  private trailFor(f: Fighter, wpn: Weapon) {
    const m = f.move
    const on = f.phase === 'release' && !!m && m.type !== 'throw' && m.type !== 'kick' && m.type !== 'jab'
    this.trail.visible = on
    if (!on || !m) return
    const range = rangeOf(wpn, m.type, m.alt)
    const pos = this.trail.geometry.getAttribute('position') as THREE.BufferAttribute
    const col = this.trail.geometry.getAttribute('color') as THREE.BufferAttribute
    const p = f.t / f.dur
    for (let i = 0; i < TRAIL; i++) {
      const q = Math.max(0, p - (i / TRAIL) * 0.2)
      const s = swingAt(m.type, m.alt, q, range)
      const d = v(s.dir)
      const a = s.outer * 0.55, b = s.outer
      pos.setXYZ(i * 2, d.x * a, d.y * a, d.z * a)
      pos.setXYZ(i * 2 + 1, d.x * b, d.y * b, d.z * b)
      const c = (1 - i / TRAIL) ** 2 * 0.5
      col.setXYZ(i * 2, 0, 0, 0)
      col.setXYZ(i * 2 + 1, c, c, c)
    }
    pos.needsUpdate = col.needsUpdate = true
  }
}
const TRAIL = 14
const attackLean = (f: Fighter) =>
  f.phase === 'holding' ? 0.05 : f.phase === 'windup' ? 0.02 : f.phase === 'release' ? -0.14 : 0
