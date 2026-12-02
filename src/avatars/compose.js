import { AVATAR_CANVAS } from '../../shared/avatars.js'

const { width: W, height: H } = AVATAR_CANVAS
const INK = '#2a2230'
const REFERENCE_EYE_SPAN = 220
const FADE_START = 0.93
const CIGARETTE_TILT = 0.2

function goldGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1)
  g.addColorStop(0, '#fff1a8')
  g.addColorStop(0.45, '#f2c230')
  g.addColorStop(1, '#a8740c')
  return g
}

function drawSunglasses(ctx, eyes, s) {
  const cx = eyes.x * W
  const cy = eyes.y * H
  const span = eyes.w * W
  const lens = { rx: span * 0.23, ry: span * 0.16 }
  const offset = span * 0.25

  ctx.lineCap = 'round'
  ctx.lineWidth = 7 * s
  ctx.strokeStyle = INK
  ctx.beginPath()
  ctx.moveTo(cx - offset - lens.rx, cy - lens.ry * 0.5)
  ctx.lineTo(cx - span * 0.62, cy - lens.ry * 0.8)
  ctx.moveTo(cx + offset + lens.rx, cy - lens.ry * 0.5)
  ctx.lineTo(cx + span * 0.62, cy - lens.ry * 0.8)
  ctx.moveTo(cx - offset + lens.rx * 0.7, cy - lens.ry * 0.6)
  ctx.quadraticCurveTo(cx, cy - lens.ry * 1.1, cx + offset - lens.rx * 0.7, cy - lens.ry * 0.6)
  ctx.stroke()

  for (const side of [-1, 1]) {
    const x = cx + side * offset
    ctx.beginPath()
    ctx.roundRect(x - lens.rx, cy - lens.ry, lens.rx * 2, lens.ry * 2, lens.ry * 0.9)
    const g = ctx.createLinearGradient(x, cy - lens.ry, x, cy + lens.ry)
    g.addColorStop(0, '#3b3f4a')
    g.addColorStop(1, '#0d0e12')
    ctx.fillStyle = g
    ctx.fill()
    ctx.lineWidth = 6 * s
    ctx.strokeStyle = INK
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(x - lens.rx * 0.55, cy - lens.ry * 0.2)
    ctx.lineTo(x - lens.rx * 0.1, cy - lens.ry * 0.62)
    ctx.lineWidth = 5 * s
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'
    ctx.stroke()
  }
}

function drawChain(ctx, neck, s) {
  const cx = neck.x * W
  const top = neck.y * H
  const half = (neck.w * W) / 2
  const sag = half * 0.75
  const point = (t) => {
    const u = 1 - t
    return {
      x: u * u * (cx - half) + 2 * u * t * cx + t * t * (cx + half),
      y: u * u * top + 2 * u * t * (top + sag * 2) + t * t * top,
    }
  }

  const links = 22
  for (let i = 0; i <= links; i++) {
    const t = i / links
    const p = point(t)
    const q = point(Math.min(1, t + 0.01))
    const angle = Math.atan2(q.y - p.y, q.x - p.x) + (i === links ? Math.PI : 0)
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(angle)
    ctx.beginPath()
    if (i % 2) ctx.ellipse(0, 0, 9 * s, 4 * s, 0, 0, Math.PI * 2)
    else ctx.ellipse(0, 0, 9 * s, 6.5 * s, 0, 0, Math.PI * 2)
    ctx.fillStyle = goldGradient(ctx, 0, -7 * s, 0, 7 * s)
    ctx.fill()
    ctx.lineWidth = 2.2 * s
    ctx.strokeStyle = '#6b4a06'
    ctx.stroke()
    ctx.restore()
  }

  const pendant = point(0.5)
  const r = 22 * s
  ctx.beginPath()
  ctx.arc(pendant.x, pendant.y + r * 0.9, r, 0, Math.PI * 2)
  ctx.fillStyle = goldGradient(ctx, pendant.x - r, pendant.y, pendant.x + r, pendant.y + r * 2)
  ctx.fill()
  ctx.lineWidth = 4 * s
  ctx.strokeStyle = INK
  ctx.stroke()
  ctx.fillStyle = '#7a5306'
  ctx.font = `900 ${Math.round(28 * s)}px Georgia, serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('$', pendant.x, pendant.y + r * 0.95)
}

function drawWatch(ctx, wrist, s) {
  const x = wrist.x * W
  const y = wrist.y * H
  ctx.beginPath()
  ctx.roundRect(x - 40 * s, y - 13 * s, 80 * s, 26 * s, 8 * s)
  ctx.fillStyle = '#3a2418'
  ctx.fill()
  ctx.lineWidth = 4 * s
  ctx.strokeStyle = INK
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(x, y, 22 * s, 0, Math.PI * 2)
  ctx.fillStyle = goldGradient(ctx, x - 22 * s, y - 22 * s, x + 22 * s, y + 22 * s)
  ctx.fill()
  ctx.lineWidth = 4 * s
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(x, y, 15 * s, 0, Math.PI * 2)
  ctx.fillStyle = '#fbf8ef'
  ctx.fill()

  ctx.lineCap = 'round'
  ctx.strokeStyle = INK
  ctx.lineWidth = 3 * s
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x, y - 11 * s)
  ctx.moveTo(x, y)
  ctx.lineTo(x + 8 * s, y + 3 * s)
  ctx.stroke()
}

function drawRing(ctx, finger, s) {
  const x = finger.x * W
  const y = finger.y * H
  ctx.beginPath()
  ctx.ellipse(x, y, 17 * s, 9 * s, 0, 0, Math.PI * 2)
  ctx.lineWidth = 9 * s
  ctx.strokeStyle = INK
  ctx.stroke()
  ctx.lineWidth = 6 * s
  ctx.strokeStyle = goldGradient(ctx, x - 17 * s, y, x + 17 * s, y)
  ctx.stroke()

  const gy = y - 16 * s
  ctx.beginPath()
  ctx.moveTo(x, gy - 13 * s)
  ctx.lineTo(x + 12 * s, gy)
  ctx.lineTo(x, gy + 10 * s)
  ctx.lineTo(x - 12 * s, gy)
  ctx.closePath()
  const g = ctx.createLinearGradient(x - 12 * s, gy - 13 * s, x + 12 * s, gy + 10 * s)
  g.addColorStop(0, '#e9fdff')
  g.addColorStop(0.5, '#62d8ff')
  g.addColorStop(1, '#1f7fd1')
  ctx.fillStyle = g
  ctx.fill()
  ctx.lineWidth = 3.5 * s
  ctx.strokeStyle = INK
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(x - 3 * s, gy - 4 * s, 2.6 * s, 0, Math.PI * 2)
  ctx.fill()
}

/** Returns the burning tip in normalized canvas coordinates so smoke can rise from it. */
function drawCigarette(ctx, mouth, s, progress) {
  const filter = 30 * s
  const paper = 92 * s * (1 - progress)
  const thick = 13 * s
  const ash = Math.min(paper, 7 * s)
  const length = filter + paper
  const x = mouth.x * W
  const y = mouth.y * H

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(mouth.dir, 1)
  ctx.rotate(CIGARETTE_TILT)
  ctx.lineWidth = 3.5 * s
  ctx.strokeStyle = INK

  ctx.beginPath()
  ctx.rect(0, -thick / 2, length, thick)
  ctx.stroke()
  ctx.fillStyle = '#e8963c'
  ctx.fillRect(0, -thick / 2, filter, thick)
  ctx.fillStyle = 'rgba(120, 60, 10, 0.35)'
  for (let i = 1; i < 4; i++) ctx.fillRect((filter * i) / 4, -thick / 2, 2 * s, thick)
  ctx.fillStyle = '#fbfaf6'
  ctx.fillRect(filter, -thick / 2, paper - ash, thick)
  ctx.fillStyle = '#9a9a9e'
  ctx.fillRect(length - ash, -thick / 2, ash, thick)

  const glow = ctx.createRadialGradient(length, 0, 0, length, 0, thick * 1.4)
  glow.addColorStop(0, 'rgba(255, 220, 120, 1)')
  glow.addColorStop(0.4, 'rgba(255, 90, 30, 0.9)')
  glow.addColorStop(1, 'rgba(255, 60, 20, 0)')
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(length, 0, thick * 1.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  return {
    x: (x + mouth.dir * Math.cos(CIGARETTE_TILT) * length) / W,
    y: (y + Math.sin(CIGARETTE_TILT) * length) / H,
  }
}

function fadeBottom(ctx) {
  ctx.save()
  ctx.globalCompositeOperation = 'destination-in'
  // destination-in clears everything outside the drawn shape, so it must be one full-canvas fill.
  const g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(FADE_START, 'rgba(0,0,0,1)')
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

export function cigaretteProgress(cigarette, now) {
  if (!cigarette) return null
  const t = (now - cigarette.litAt) / cigarette.duration
  return t >= 1 ? null : Math.max(0, t)
}

/**
 * Paints base art plus accessories into `canvas`.
 * Accessories sit on the same flat layer as the art, so they turn with the billboard and keep the cartoon style.
 */
export function composeAvatar(canvas, { base, anchors, accessories, progress }) {
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, W, H)
  ctx.lineJoin = 'round'
  if (base) ctx.drawImage(base, 0, 0, W, H)

  const s = (anchors.eyes.w * W) / REFERENCE_EYE_SPAN
  if (accessories.chain) drawChain(ctx, anchors.neck, s)
  if (accessories.sunglasses) drawSunglasses(ctx, anchors.eyes, s)
  const tip = progress === null ? null : drawCigarette(ctx, anchors.mouth, s, progress)
  if (accessories.watch) drawWatch(ctx, anchors.wrist, s)
  if (accessories.ring) drawRing(ctx, anchors.finger, s)

  fadeBottom(ctx)
  return { tip }
}
