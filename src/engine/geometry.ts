// Swing paths and hit tests. The renderer draws weapons from these same
// functions, so what you see is what hits. Units are centimetres; y is up;
// yaw 0 faces -z and increases to the left (three.js convention).
import { rules } from './rules'
import type { MoveType } from './weapons'

export type V3 = [number, number, number]
const RAD = Math.PI / 180

/** Height swings rotate around. */
export const PIVOT_Y = 140
/** The hitbox starts this far from the player's centre and ends at weapon range. */
export const GRIP = 35

export interface Segment {
  dir: V3
  inner: number
  outer: number
}

/** Local (right, up, forward) weapon segment at `p` (0..1) through the release. */
export function swingAt(type: MoveType, alt: boolean, p: number, range: number): Segment {
  const side = alt ? -1 : 1
  if (type === 'slash') {
    const a = rules.slashArc * RAD * (1 - 2 * p) * side
    const e = (14 - 24 * p) * RAD
    return { dir: [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)], inner: GRIP, outer: range }
  }
  if (type === 'overhead' || type === 'special' || type === 'throw' || type === 'leap') {
    const e = (rules.overheadStart + (rules.overheadEnd - rules.overheadStart) * p) * RAD
    const lean = 0.16 * side * (1 - p)
    const c = Math.cos(lean)
    return { dir: [Math.sin(lean), Math.sin(e) * c, Math.cos(e) * c], inner: GRIP, outer: range }
  }
  const reach = Math.min(1, p / 0.35)
  if (type === 'tackle') return { dir: [0, 0, 1], inner: 10, outer: range }
  if (type === 'stab' || type === 'charge') {
    const outer = range * (0.55 + 0.45 * reach)
    return { dir: [0, 0, 1], inner: GRIP, outer }
  }
  const down = type === 'kick' ? -0.35 : 0
  return { dir: [0, Math.sin(down), Math.cos(down)], inner: 20, outer: range * (0.5 + 0.5 * reach) }
}

export function toWorld(local: V3, yaw: number, pitch: number): V3 {
  const [r, u, f] = local
  const cp = Math.cos(pitch), sp = Math.sin(pitch)
  const u2 = u * cp + f * sp
  const f2 = f * cp - u * sp
  const cy = Math.cos(yaw), sy = Math.sin(yaw)
  return [r * cy - f2 * sy, u2, -r * sy - f2 * cy]
}

/** Vertical body capsules: [bottom, top, radius]. */
const BODY: V3[] = [
  [158, 176, 13],
  [92, 146, 24],
  [12, 88, 19],
]

/** Squared distance between two segments (Ericson, Real-Time Collision Detection 5.1.9). */
function segSegSq(p1: V3, q1: V3, p2: V3, q2: V3): number {
  const d1: V3 = [q1[0] - p1[0], q1[1] - p1[1], q1[2] - p1[2]]
  const d2: V3 = [q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]]
  const r: V3 = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]]
  const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2)
  const clamp = (x: number) => Math.max(0, Math.min(1, x))
  const den = a * e - b * b
  let s = den > 1e-9 ? clamp((b * f - c * e) / den) : 0
  let t = (b * s + f) / e
  if (t < 0) { t = 0; s = clamp(-c / a) }
  else if (t > 1) { t = 1; s = clamp((b - c) / a) }
  const dx = r[0] + d1[0] * s - d2[0] * t
  const dy = r[1] + d1[1] * s - d2[1] * t
  const dz = r[2] + d1[2] * s - d2[2] * t
  return dx * dx + dy * dy + dz * dz
}

export interface Body {
  x: number
  z: number
  yaw: number
  pitch: number
  crouch: boolean
  /** How far down (0..1) and how far bent backwards (0..1) the body is right now. */
  duck: number
  lean: number
  /** Height off the ground. */
  y: number
}
export const DROP = 45

/** Body capsules relative to the feet, as [forward, height] for each end, plus a radius. */
export function capsules(b: Pick<Body, 'duck' | 'lean' | 'y'>): { lo: [number, number]; hi: [number, number]; r: number }[] {
  const drop = b.duck * DROP
  // The bend starts at the hips, so the head travels furthest and the legs stay put.
  const bent = [[52, 58], [6, 34], [0, 0]]
  return BODY.map(([lo, hi, r], i) => {
    const tuck = i === 2 && b.y > 8 ? 25 : 0
    const dip = i === 0 ? 14 * b.lean : 0
    return {
      lo: [-bent[i][0] * b.lean, Math.max(5, lo - drop - dip) + b.y + tuck],
      hi: [-bent[i][1] * b.lean, Math.max(10, hi - drop - dip) + b.y],
      r,
    }
  })
}

/** Which part a segment touches: 0 head, 1 torso, 2 legs, or -1 for a miss. */
export function partHit(a: V3, b: V3, target: Body): number {
  const fx = -Math.sin(target.yaw), fz = -Math.cos(target.yaw)
  return capsules(target).findIndex(({ lo, hi, r }) => {
    const p: V3 = [target.x + fx * lo[0], lo[1], target.z + fz * lo[0]]
    const q: V3 = [target.x + fx * hi[0], hi[1], target.z + fz * hi[0]]
    return segSegSq(a, b, p, q) <= r * r
  })
}
export const segmentHitsBody = (a: V3, b: V3, target: Body) => partHit(a, b, target) >= 0

export function swingSegment(att: Body, type: MoveType, alt: boolean, p: number, range: number): [V3, V3] {
  const s = swingAt(type, alt, p, range)
  const w = toWorld(s.dir, att.yaw, att.pitch)
  const y = (type === 'kick' ? 100 : type === 'tackle' ? 115 : PIVOT_Y) - att.duck * DROP + att.y
  return [
    [att.x + w[0] * s.inner, y + w[1] * s.inner, att.z + w[2] * s.inner],
    [att.x + w[0] * s.outer, y + w[1] * s.outer, att.z + w[2] * s.outer],
  ]
}

export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
export const yawTo = (from: { x: number; z: number }, to: { x: number; z: number }) =>
  Math.atan2(-(to.x - from.x), -(to.z - from.z))
export const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)
/** Degrees between where `f` is looking and a point in the world. */
export function aimOff(f: Body, point: V3): number {
  const look = toWorld([0, 0, 1], f.yaw, f.pitch)
  const d: V3 = [point[0] - f.x, point[1] - (160 - f.duck * DROP + f.y), point[2] - f.z]
  const len = Math.hypot(...d) || 1
  return Math.acos(Math.max(-1, Math.min(1, (look[0] * d[0] + look[1] * d[1] + look[2] * d[2]) / len))) / RAD
}
