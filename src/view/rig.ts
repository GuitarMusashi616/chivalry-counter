// A fighter assembled from Blender meshes and posed straight from simulation state.
// During the release phase the weapon is placed by swingAt(), the same function
// the hit test uses, so the drawn blade and the hitbox cannot drift apart.
import * as THREE from 'three'
import { capsules, swingAt, DROP, PIVOT_Y, type V3 } from '../engine/geometry'
import { CONTACT, rangeOf, type MoveType, type Weapon } from '../engine/weapons'
import { canThrowKnife, shieldInHand, weaponOf, type Fighter } from '../engine/sim'

import { model } from './models'
const RAD = Math.PI / 180
const Y = new THREE.Vector3(0, 1, 0)
const v = (a: V3) => new THREE.Vector3(a[0], a[1], -a[2]) // (right, up, forward) to three axes
const ease = (x: number) => 1 - (1 - x) ** 3
const smooth = (x: number) => x * x * (3 - 2 * x)

const tmp = new THREE.Vector3()
function between(mesh: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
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

interface Pose { grip: THREE.Vector3; dir: THREE.Vector3; edge: 'side' | 'fwd' }
const dirOf = (a: number, e: number): V3 => [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]

export class Rig {
  root = new THREE.Group()
  private upper = new THREE.Group()
  private body = new THREE.Group()
  private torso = new THREE.Group()
  private weapon!: { mesh: THREE.Object3D; length: number }
  private weaponId = ''
  private knife = model('throwing_knife')
  private shield = new THREE.Group()
  private stowed = new THREE.Group()
  private arms: THREE.Object3D[][] = []
  private legs: THREE.Object3D[][] = []
  private hands: THREE.Object3D[] = []
  private boots: THREE.Object3D[] = []
  private armor = new THREE.Group()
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

  constructor(private color: number, private firstPerson = false) {
    this.root.add(this.body, this.upper)
    this.upper.position.y = PIVOT_Y
    this.upper.add(this.knife, this.shield)
    this.torso.add(this.stowed)
    this.stowed.position.set(0, 24, 25)
    this.stowed.rotation.y = Math.PI
    this.head.position.y = 54
    this.torso.add(this.armor, this.head)
    this.body.add(this.torso)
    for (let i = 0; i < 2; i++) {
      const arm = [model('sleeve', color), model('bracer')]
      const leg = [model('thigh'), model('greave')]
      const hand = model('fist'), boot = model('boot')
      this.arms.push(arm)
      this.legs.push(leg)
      this.hands.push(hand)
      this.boots.push(boot)
      this.upper.add(...arm, hand)
      this.body.add(...leg, boot)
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
    for (const { lo, hi, r } of capsules({ duck: 0, lean: 0, y: 0 })) this.capsules.add(new THREE.Mesh(new THREE.CapsuleGeometry(r, hi[1] - lo[1], 4, 10), wire))
    this.root.add(this.capsules)
    if (firstPerson) this.setFirstPerson(true)
  }

  setFirstPerson(on: boolean) {
    this.firstPerson = on
    this.body.children.forEach((c) => (c.visible = !on))
  }

  /** dt in seconds; pass Infinity to snap (scrubbing). */
  apply(f: Fighter, dt: number, hitboxes = false) {
    const armor = f.cls ?? 'knight'
    if (this.armor.name !== armor) {
      const prefix = armor === 'knight' ? '' : armor + '_'
      this.head.clear().add(model(prefix + 'helm'))
      this.armor.clear().add(model(prefix + 'cuirass', this.color))
      this.armor.position.y = -100
      this.armor.name = armor
    }
    const wpn = weaponOf(f)
    if (this.weaponId !== wpn.id) {
      if (this.weapon) this.upper.remove(this.weapon.mesh)
      this.weapon = { mesh: model(wpn.id), length: wpn.slash ? rangeOf(wpn, 'slash') - 48 : 26 }
      this.weaponId = wpn.id
      this.upper.add(this.weapon.mesh)
    }
    this.root.position.set(f.x, 0, f.z)
    this.root.rotation.order = 'YXZ'
    // Knocked down: topple backwards.
    const fall = f.phase === 'down' ? Math.min(1, f.t / 420) ** 2 : f.floored ? Math.min(1, f.t / 260, (f.dur - f.t) / 520) ** 2 : 0
    this.root.rotation.set((fall * Math.PI) / 2, f.yaw, 0)
    this.root.position.y = fall * 18 + f.y
    const drop = f.duck * DROP
    this.upper.position.set(0, PIVOT_Y - drop - 9 * f.lean, 34 * f.lean)
    this.carry(f)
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
    this.torso.position.y = 100 - drop
    this.torso.rotation.x = 0.85 * f.lean - this.lean
    this.head.rotation.x += 0.35 * f.lean
    this.capsules.visible = hitboxes
    if (hitboxes) capsules(f).forEach(({ lo, hi }, i) => {
      const m = this.capsules.children[i]
      m.position.set(0, (lo[1] + hi[1]) / 2 - f.y, -(lo[0] + hi[0]) / 2)
      m.rotation.x = Math.atan2(lo[0] - hi[0], hi[1] - lo[1])
    })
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

  /** A shield on the arm with a one-handed weapon, on the back otherwise. */
  private carry(f: Fighter) {
    const id = f.shield?.id ?? ''
    if (this.shield.name !== id) {
      for (const g of [this.shield, this.stowed]) {
        g.clear()
        if (id) g.add(model(`${id}_shield`, this.color))
        g.name = id
      }
    }
    this.shield.visible = !!shieldInHand(f)
    this.stowed.visible = !!id && !this.shield.visible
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
    if (f.blocking && !shieldInHand(f)) return { grip: v([30, -12, 40]), dir: v([-0.86, 0.48, 0.16]).normalize(), edge: 'fwd' }
    if (f.phase === 'stunned' || f.phase === 'down') return { grip: v([30, -48, 22]), dir: v([0.5, -0.25, 0.8]).normalize(), edge: 'fwd' }
    const m = f.move
    if (!m || m.type === 'jab' || m.type === 'kick' || m.type === 'tackle' || m.offhand) return idle
    const type: MoveType = m.type === 'throw' || m.type === 'special' || m.type === 'leap' ? 'overhead' : m.type === 'charge' ? 'stab' : m.type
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
    const thrown = f.move?.type === 'throw' && !f.move.offhand && (f.phase === 'release' || f.phase === 'recovery')
    mesh.visible = !thrown

    const right = p.grip.clone()
    let left = wpn.twoHanded ? p.grip.clone().addScaledVector(p.dir, -17) : v([-19, -26, 30])
    const shield = shieldInHand(f)
    if (shield) left = f.blocking ? v([-6, -8, 44]) : v([-27, -22, 30])
    if (f.move?.type === 'tackle' && f.phase !== 'recovery') left = v([-8, -6, 46])
    if (f.move?.type === 'jab') {
      const k = f.t / f.dur
      if (f.phase === 'windup') left = v([-22, -4, 26 - 24 * k])
      else if (f.phase === 'release') {
        const s = swingAt('jab', false, k, rangeOf(wpn, 'jab'))
        left = v([-8 * (1 - k), 0, Math.min(s.outer, 74)])
      }
    }
    const loosed = !!f.move?.offhand && f.phase !== 'windup'
    if (f.move?.offhand) {
      const k = smooth(Math.min(1, f.t / f.dur))
      const back = v([-26, 26, -8]), out = v([-6, 4, 58])
      left = f.phase === 'windup' ? left.lerp(back, k) : f.phase === 'release' ? back.lerp(out, Math.min(1, k * 2.5)) : out.lerp(left, k)
    }
    this.knife.visible = canThrowKnife(f) && !loosed && f.phase !== 'down'
    this.knife.position.copy(left)
    if (shield) {
      this.shield.position.copy(left).add(v([0, 0, 5]))
      this.shield.rotation.set(0, f.blocking || f.move?.type === 'jab' || f.move?.type === 'tackle' ? 0 : 0.45, 0)
      // In first person a raised shield would hide the fight.
      if (this.firstPerson && f.blocking) this.shield.position.y -= 22
    }
    this.knife.quaternion.setFromUnitVectors(Y, v([-0.1, 0.8, 0.6]).normalize())
    const poles = [new THREE.Vector3(0.7, -1, 0.25), new THREE.Vector3(-0.7, -1, 0.25)]
    ;[right, left].forEach((hand, i) => {
      const shoulder = new THREE.Vector3(i ? -22 : 22, 0, 0)
      const reach = hand.clone().sub(shoulder)
      const stretch = Math.max(1, reach.length() / 63)
      const elbow = bend(shoulder, hand, 32 * stretch, 32 * stretch, poles[i])
      between(this.arms[i][0], shoulder, elbow)
      between(this.arms[i][1], elbow, hand)
      this.hands[i].position.copy(hand)
      this.hands[i].quaternion.copy(mesh.quaternion)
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
    const drop = 32 * f.duck
    const tuck = f.y > 0 ? Math.min(1, f.y / 25) : 0
    const kicking = f.move?.type === 'kick' && f.phase !== 'recovery'
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1
      const ph = Math.sin(this.walk + i * Math.PI)
      const hip = new THREE.Vector3(s * 10, 90 - drop, 0)
      let foot = new THREE.Vector3(s * 14, 8 + Math.max(0, ph) * 9 * stride + 24 * tuck, -s * 13 - ph * 20 * stride + 12 * tuck)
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
    const on = f.phase === 'release' && !!m && m.type !== 'throw' && m.type !== 'kick' && m.type !== 'jab' && m.type !== 'tackle'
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
  f.move?.type === 'tackle' && f.phase !== 'recovery' ? 0.6 : f.move?.type === 'charge' && f.phase !== 'recovery' ? 0.32 :
  f.phase === 'holding' ? 0.05 : f.phase === 'windup' ? 0.02 : f.phase === 'release' ? -0.14 : 0
