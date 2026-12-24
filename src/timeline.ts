import type { Mark, Seg } from './session'

export const PHASE_STYLE: Record<string, { fill: string; name: string }> = {
  holding: { fill: '#64748f', name: 'Hold' },
  windup: { fill: '#dba632', name: 'Windup' },
  release: { fill: '#d5402f', name: 'Release' },
  recovery: { fill: '#333c4d', name: 'Recovery' },
  blocked: { fill: '#4a3c4e', name: 'Was blocked' },
  blocking: { fill: '#3f78c9', name: 'Holding block' },
  stunned: { fill: '#8a4fa8', name: 'Stunned' },
  dodge: { fill: '#3c9d86', name: 'Dodge' },
  down: { fill: '#6b1c1c', name: 'Down' },
}
const GUARD = '#8fc4ff'

export interface TimelineData { lanes: [Seg[], Seg[]]; marks: Mark[] }

/** Two lanes, them above you, sharing one time axis. */
export function drawTimeline(canvas: HTMLCanvasElement, d: TimelineData, from: number, to: number, cursor?: number) {
  const dpr = Math.min(devicePixelRatio, 2)
  const W = canvas.clientWidth, H = canvas.clientHeight
  if (!W || !H) return
  if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
    canvas.width = W * dpr
    canvas.height = H * dpr
  }
  const g = canvas.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, W, H)
  const left = 44, x = (t: number) => left + ((t - from) / (to - from)) * (W - left - 4)
  const laneH = 24, top = [18, H - 18 - laneH - 14]
  g.font = '500 12px "Barlow", sans-serif'
  g.textBaseline = 'middle'

  // One tick per 500 ms, so bar lengths can be read as times.
  g.strokeStyle = 'rgba(255,255,255,.09)'
  g.beginPath()
  for (let t = Math.ceil(from / 500) * 500; t <= to; t += 500) {
    g.moveTo(x(t) + 0.5, 10)
    g.lineTo(x(t) + 0.5, H - 12)
  }
  g.stroke()

  for (const i of [1, 0]) {
    const y = i === 1 ? top[0] : top[1]
    g.fillStyle = 'rgba(241,237,226,.75)'
    g.textAlign = 'left'
    g.fillText(i === 1 ? 'Them' : 'You', 0, y + laneH / 2)
    g.fillStyle = 'rgba(255,255,255,.05)'
    g.fillRect(left, y, W - left - 4, laneH)
    for (const s of d.lanes[i]) {
      if (s.to < from || s.from > to) continue
      const a = Math.max(left, x(s.from)), b = Math.min(W - 4, x(s.to))
      const st = PHASE_STYLE[s.phase]
      if (st) {
        g.fillStyle = st.fill
        g.fillRect(a, y, Math.max(1, b - a), laneH)
        if (s.phase === 'windup' && g.measureText(s.label).width < b - a - 6) {
          g.fillStyle = '#17130a'
          g.save()
          g.beginPath()
          g.rect(a, y, b - a, laneH)
          g.clip()
          g.fillText(s.label, a + 4, y + laneH / 2 + 0.5)
          g.restore()
        }
      }
      if (s.guard) {
        g.fillStyle = GUARD
        g.fillRect(a, i === 1 ? y - 4 : y + laneH + 1, Math.max(1, b - a), 3)
      }
    }
  }
  let lastX = -99
  for (const m of d.marks) {
    if (m.t < from || m.t > to) continue
    const y = m.who === 1 ? top[0] : top[1]
    const px = x(m.t)
    if (m.kind === 'press') {
      g.fillStyle = '#f1ede2'
      g.beginPath()
      g.moveTo(px, y + laneH + 5)
      g.lineTo(px - 4, y + laneH + 12)
      g.lineTo(px + 4, y + laneH + 12)
      g.fill()
      if (px - lastX > 58) {
        g.textAlign = px > W - 60 ? 'right' : 'center'
        g.fillText(m.label, px, y + laneH + 20)
        lastX = px
      }
    } else {
      g.fillStyle = m.kind === 'bad' ? '#ff6f5e' : '#a9d3ff'
      g.fillRect(px - 1.5, y - 6, 3, laneH + 6)
      g.textAlign = px > W - 50 ? 'right' : 'center'
      g.fillText(m.label, px, y - 11)
    }
  }
  if (cursor !== undefined) {
    g.fillStyle = '#f1ede2'
    g.fillRect(x(cursor) - 1, 4, 2, H - 8)
  }
}

export const legendHtml = (keys = ['holding', 'windup', 'release', 'recovery', 'blocking', 'stunned']) =>
  `<ul class="legend">${keys.map((k) => `<li><i style="background:${PHASE_STYLE[k].fill}"></i>${PHASE_STYLE[k].name}</li>`).join('')}<li><i class="thin" style="background:${GUARD}"></i>Riposte or counter protection</li></ul>`
