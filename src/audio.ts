// Synthesised cues. The grunt on windup matters most: the game plays one at the
// same moment, and it is the best timing cue there is.
import type { SimEvent } from './engine/sim'

let ctx: AudioContext | null = null
let master: GainNode
let noise: AudioBuffer
export const audio = { volume: 0.5 }

export function unlockAudio() {
  if (!ctx) {
    ctx = new AudioContext()
    master = ctx.createGain()
    master.connect(ctx.destination)
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const d = noise.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  }
  void ctx.resume()
}

function tone(type: OscillatorType, from: number, to: number, ms: number, gain: number) {
  const t = ctx!.currentTime, o = ctx!.createOscillator(), g = ctx!.createGain()
  o.type = type
  o.frequency.setValueAtTime(from, t)
  o.frequency.exponentialRampToValueAtTime(to, t + ms / 1000)
  g.gain.setValueAtTime(gain, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000)
  o.connect(g).connect(master)
  o.start(t)
  o.stop(t + ms / 1000)
}
function hiss(freq: number, q: number, ms: number, gain: number, sweep = 1) {
  const t = ctx!.currentTime, s = ctx!.createBufferSource(), f = ctx!.createBiquadFilter(), g = ctx!.createGain()
  s.buffer = noise
  f.type = 'bandpass'
  f.frequency.setValueAtTime(freq, t)
  f.frequency.exponentialRampToValueAtTime(freq * sweep, t + ms / 1000)
  f.Q.value = q
  g.gain.setValueAtTime(gain, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000)
  s.connect(f).connect(g).connect(master)
  s.start(t, Math.random() * 0.5, ms / 1000)
}
const clang = (base: number, gain: number) =>
  [1, 2.76, 5.4, 8.9].forEach((m, i) => tone('triangle', base * m, base * m * 0.985, 420 - i * 80, gain / (i + 1)))

export function playEvents(events: SimEvent[]) {
  if (!ctx || !audio.volume) return
  master.gain.value = audio.volume
  for (const e of events) {
    switch (e.k) {
      case 'windup':
        if (e.who === 1) { tone('sawtooth', e.move.heavy ? 105 : 150, 80, e.move.heavy ? 260 : 150, 0.22); hiss(700, 1.5, 120, 0.12) }
        else hiss(900, 1, 160, 0.08, 1.8)
        break
      case 'whiff': hiss(1100, 0.8, 200, 0.14, 0.5); break
      case 'blocked': case 'guarded': clang(420, 0.2); hiss(3000, 1, 80, 0.3); break
      case 'countered': clang(690, 0.24); hiss(4200, 1, 90, 0.3); break
      case 'hit': tone('sine', 150, 45, 200, 0.7); hiss(500, 0.7, 130, 0.5); break
      case 'shieldBreak': hiss(420, 0.6, 260, 0.7, 0.5); tone('square', 190, 60, 180, 0.25); break
      case 'jump': hiss(500, 0.8, 110, 0.1, 1.5); break
      case 'crouch': hiss(300, 0.8, 90, 0.07, 0.6); break
      case 'stunned': if (e.cause === 'kick' || e.cause === 'tackle') tone('sine', 95, 38, 300, 0.8); break
    }
  }
}
