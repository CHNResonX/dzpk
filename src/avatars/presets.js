import { AVATAR_CANVAS } from '../../shared/avatars.js'

const { width: W, height: H } = AVATAR_CANVAS
const INK = '#2a2230'
const LINE = 5
const HEAD = { x: 256, y: 228, r: 118 }
const EYE_Y = 220
const HANDS = { left: { x: 168, y: 574 }, right: { x: 348, y: 558 } }

const BASE_ANCHORS = {
  eyes: { x: HEAD.x / W, y: EYE_Y / H, w: 0.38 },
  mouth: { x: 268 / W, y: 286 / H, dir: 1 },
  neck: { x: 256 / W, y: 360 / H, w: 0.28 },
  wrist: { x: HANDS.right.x / W, y: (HANDS.right.y - 34) / H },
  finger: { x: (HANDS.left.x + 6) / W, y: (HANDS.left.y + 8) / H },
}

/** Skin / hair / outfit palettes by look id. */
const LOOKS = {
  // male white
  'm-jack': {
    gender: 'm',
    skin: '#f0c7a8',
    hair: '#3a2a1c',
    hairStyle: 'short',
    shirt: '#2d4a7a',
    accent: '#c9a24a',
    brow: '#2a1c12',
    lip: '#c48a78',
    beard: '#3a2a1c',
  },
  'm-luke': {
    gender: 'm',
    skin: '#f3d0b4',
    hair: '#c8b089',
    hairStyle: 'side',
    shirt: '#1f6b55',
    accent: '#e8e2d6',
    brow: '#8a7458',
    lip: '#c99584',
  },
  // male black
  'm-marcus': {
    gender: 'm',
    skin: '#6b3d2a',
    hair: '#1a1210',
    hairStyle: 'fade',
    shirt: '#1a1a22',
    accent: '#d4af37',
    brow: '#120e0c',
    lip: '#8a5a48',
  },
  'm-devon': {
    gender: 'm',
    skin: '#4e2d20',
    hair: '#14100e',
    hairStyle: 'afro',
    shirt: '#7a2434',
    accent: '#f0e6d2',
    brow: '#100c0a',
    lip: '#7a4e40',
  },
  // male asian
  'm-chen': {
    gender: 'm',
    skin: '#e8b994',
    hair: '#1c1614',
    hairStyle: 'messy',
    shirt: '#2a3550',
    accent: '#c45c48',
    brow: '#1a1412',
    lip: '#b87a68',
  },
  'm-sato': {
    gender: 'm',
    skin: '#efc4a2',
    hair: '#222018',
    hairStyle: 'part',
    shirt: '#3d3a48',
    accent: '#8ab0c8',
    brow: '#1e1a16',
    lip: '#c08a78',
  },
  'm-han': {
    gender: 'm',
    skin: '#e2b089',
    hair: '#151210',
    hairStyle: 'short',
    shirt: '#5a2c2c',
    accent: '#e8c96a',
    brow: '#14110f',
    lip: '#b07868',
  },
  'm-lin': {
    gender: 'm',
    skin: '#ecc0a0',
    hair: '#1a1614',
    hairStyle: 'slick',
    shirt: '#1e3a4a',
    accent: '#d8d2c4',
    brow: '#161210',
    lip: '#bc8474',
  },
  'm-ming': {
    gender: 'm',
    skin: '#e6b890',
    hair: '#201c18',
    hairStyle: 'bowl',
    shirt: '#355a3a',
    accent: '#f2e6c8',
    brow: '#1a1612',
    lip: '#b88070',
  },
  // male dubai
  'm-hassan': {
    gender: 'm',
    skin: '#c99268',
    hair: '#1a1410',
    hairStyle: 'dubai',
    shirt: '#f4efe6',
    accent: '#b8963a',
    brow: '#1a1410',
    lip: '#a87460',
    beard: '#1a1410',
    keffiyeh: true,
  },
  // female white
  'f-ava': {
    gender: 'f',
    skin: '#f3c9ad',
    hair: '#c45a2a',
    hairStyle: 'waves',
    shirt: '#6b2d4a',
    accent: '#e8c96a',
    brow: '#8a3a1c',
    lip: '#c45a5a',
  },
  'f-sophie': {
    gender: 'f',
    skin: '#f6d2b8',
    hair: '#d8c090',
    hairStyle: 'bob',
    shirt: '#3a4a6a',
    accent: '#f0e6d8',
    brow: '#a89068',
    lip: '#d07070',
  },
  // female black
  'f-naya': {
    gender: 'f',
    skin: '#6e402c',
    hair: '#1a1210',
    hairStyle: 'curls',
    shirt: '#8a2040',
    accent: '#e8c878',
    brow: '#120e0c',
    lip: '#a04848',
  },
  'f-zoe': {
    gender: 'f',
    skin: '#553024',
    hair: '#14100e',
    hairStyle: 'braids',
    shirt: '#1e2a48',
    accent: '#d4a84a',
    brow: '#100c0a',
    lip: '#984848',
  },
  // female asian
  'f-misaki': {
    gender: 'f',
    skin: '#f0c4a6',
    hair: '#1a1412',
    hairStyle: 'long',
    shirt: '#c43858',
    accent: '#f2e6e8',
    brow: '#1a1412',
    lip: '#d06070',
  },
  'f-yuki': {
    gender: 'f',
    skin: '#efc8aa',
    hair: '#2a2420',
    hairStyle: 'twin',
    shirt: '#5a6ab0',
    accent: '#f4e8f0',
    brow: '#222018',
    lip: '#d07080',
  },
  'f-qing': {
    gender: 'f',
    skin: '#e8bc98',
    hair: '#1c1614',
    hairStyle: 'ponytail',
    shirt: '#2a6a5a',
    accent: '#e8d8a8',
    brow: '#1a1412',
    lip: '#c06068',
  },
  'f-shizuka': {
    gender: 'f',
    skin: '#f2c8a8',
    hair: '#181412',
    hairStyle: 'straight',
    shirt: '#4a2a5a',
    accent: '#d8c8e0',
    brow: '#181412',
    lip: '#c85868',
  },
  'f-aya': {
    gender: 'f',
    skin: '#ebc09e',
    hair: '#201c18',
    hairStyle: 'bob',
    shirt: '#c86828',
    accent: '#f4e8d0',
    brow: '#1e1a16',
    lip: '#cc6870',
  },
  // female dubai
  'f-layla': {
    gender: 'f',
    skin: '#d0a078',
    hair: '#1a1410',
    hairStyle: 'hijab',
    shirt: '#1a3a4a',
    accent: '#c9a24a',
    brow: '#1a1410',
    lip: '#b05858',
  },
}

export function presetAnchors(_look) {
  return BASE_ANCHORS
}

function outlined(ctx, fill, draw, width = LINE) {
  ctx.beginPath()
  draw()
  ctx.fillStyle = fill
  ctx.fill()
  if (width > 0) {
    ctx.lineWidth = width
    ctx.strokeStyle = INK
    ctx.stroke()
  }
}

function ellipse(ctx, x, y, rx, ry, rotation = 0) {
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2)
}

function drawTorso(ctx, look) {
  const female = look.gender === 'f'
  outlined(ctx, look.shirt, () => {
    if (female) {
      ctx.moveTo(120, H + 10)
      ctx.bezierCurveTo(118, 480, 150, 400, 256, 372)
      ctx.bezierCurveTo(362, 400, 394, 480, 392, H + 10)
      ctx.closePath()
    } else {
      ctx.moveTo(108, H + 10)
      ctx.bezierCurveTo(112, 470, 150, 392, 256, 388)
      ctx.bezierCurveTo(362, 392, 400, 470, 404, H + 10)
      ctx.closePath()
    }
  })

  // Collar / neckline accent
  ctx.beginPath()
  if (female) {
    ctx.moveTo(210, 384)
    ctx.quadraticCurveTo(256, 430, 302, 384)
  } else {
    ctx.moveTo(214, 398)
    ctx.quadraticCurveTo(256, 440, 298, 398)
  }
  ctx.lineWidth = 5
  ctx.strokeStyle = 'rgba(255,255,255,0.4)'
  ctx.stroke()

  if (look.accent) {
    outlined(
      ctx,
      look.accent,
      () => {
        ellipse(ctx, 256, female ? 430 : 448, 10, 10)
      },
      3,
    )
  }

  if (look.keffiyeh) {
    outlined(ctx, '#1a1a1e', () => {
      ctx.moveTo(170, 360)
      ctx.quadraticCurveTo(256, 390, 342, 360)
      ctx.lineTo(330, 420)
      ctx.quadraticCurveTo(256, 450, 182, 420)
      ctx.closePath()
    })
  }
}

function drawArm(ctx, look, shoulder, hand) {
  ctx.lineCap = 'round'
  const midX = shoulder.x + (hand.x - shoulder.x) * 0.35
  const midY = shoulder.y + (hand.y - shoulder.y) * 0.45
  // Sleeve
  ctx.beginPath()
  ctx.moveTo(shoulder.x, shoulder.y)
  ctx.quadraticCurveTo(midX, midY - 20, midX + (hand.x - midX) * 0.15, midY + 10)
  ctx.lineWidth = 58 + LINE * 2
  ctx.strokeStyle = INK
  ctx.stroke()
  ctx.lineWidth = 58
  ctx.strokeStyle = look.shirt
  ctx.stroke()
  // Bare forearm
  ctx.beginPath()
  ctx.moveTo(midX, midY)
  ctx.quadraticCurveTo(midX + (hand.x - midX) * 0.4, hand.y - 40, hand.x, hand.y - 28)
  ctx.lineWidth = 42 + LINE * 2
  ctx.strokeStyle = INK
  ctx.stroke()
  ctx.lineWidth = 42
  ctx.strokeStyle = look.skin
  ctx.stroke()
  // Hand + simple fingers
  outlined(ctx, look.skin, () => ellipse(ctx, hand.x, hand.y, 30, 26))
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  for (const dx of [-12, -4, 4, 12]) {
    ctx.beginPath()
    ctx.moveTo(hand.x + dx * 0.6, hand.y - 8)
    ctx.lineTo(hand.x + dx, hand.y + 18)
    ctx.stroke()
  }
}

function drawHair(ctx, look) {
  const { hair, hairStyle } = look
  const hx = HEAD.x
  const hy = HEAD.y

  switch (hairStyle) {
    case 'short':
    case 'fade':
    case 'part':
    case 'slick':
    case 'messy':
    case 'bowl':
    case 'side':
    case 'dubai': {
      outlined(ctx, hair, () => ellipse(ctx, hx, hy - 40, 122, 90), 0)
      outlined(ctx, hair, () => {
        ctx.moveTo(hx - 118, hy - 20)
        ctx.quadraticCurveTo(hx - 130, hy - 100, hx - 40, hy - 128)
        ctx.quadraticCurveTo(hx, hy - 142, hx + 40, hy - 128)
        ctx.quadraticCurveTo(hx + 130, hy - 100, hx + 118, hy - 20)
        ctx.quadraticCurveTo(hx + 110, hy - 70, hx, hy - 78)
        ctx.quadraticCurveTo(hx - 110, hy - 70, hx - 118, hy - 20)
      })
      if (hairStyle === 'side' || hairStyle === 'part') {
        ctx.beginPath()
        ctx.moveTo(hx - 10, hy - 118)
        ctx.quadraticCurveTo(hx + 40, hy - 90, hx + 90, hy - 40)
        ctx.lineWidth = 8
        ctx.strokeStyle = INK
        ctx.globalAlpha = 0.25
        ctx.stroke()
        ctx.globalAlpha = 1
      }
      if (hairStyle === 'messy') {
        for (const [dx, dy] of [
          [-50, -120],
          [-10, -132],
          [40, -124],
        ]) {
          outlined(ctx, hair, () => ellipse(ctx, hx + dx, hy + dy, 22, 16), 3)
        }
      }
      if (hairStyle === 'dubai') {
        outlined(ctx, hair, () => ellipse(ctx, hx, hy - 50, 110, 70), 0)
      }
      break
    }
    case 'afro':
      for (const [dx, dy, r] of [
        [0, -90, 90],
        [-70, -60, 70],
        [70, -60, 70],
        [-40, -110, 55],
        [40, -110, 55],
        [0, -40, 50],
      ]) {
        outlined(ctx, hair, () => ellipse(ctx, hx + dx, hy + dy, r, r * 0.9), 3)
      }
      break
    case 'waves':
    case 'long':
    case 'straight':
    case 'ponytail': {
      outlined(ctx, hair, () => {
        ctx.moveTo(hx - 120, hy - 10)
        ctx.quadraticCurveTo(hx - 150, hy + 120, hx - 100, hy + 200)
        ctx.quadraticCurveTo(hx - 70, hy + 120, hx - 90, hy)
        ctx.closePath()
      }, 0)
      outlined(ctx, hair, () => {
        ctx.moveTo(hx + 120, hy - 10)
        ctx.quadraticCurveTo(hx + 150, hy + 120, hx + 100, hy + 200)
        ctx.quadraticCurveTo(hx + 70, hy + 120, hx + 90, hy)
        ctx.closePath()
      }, 0)
      outlined(ctx, hair, () => ellipse(ctx, hx, hy - 50, 125, 95))
      if (hairStyle === 'ponytail') {
        outlined(ctx, hair, () => ellipse(ctx, hx + 90, hy + 40, 36, 90, 0.4))
        outlined(ctx, look.accent ?? hair, () => ellipse(ctx, hx + 70, hy - 20, 14, 14), 3)
      }
      break
    }
    case 'bob':
      outlined(ctx, hair, () => ellipse(ctx, hx, hy - 20, 128, 110))
      outlined(ctx, hair, () => {
        ctx.moveTo(hx - 125, hy + 10)
        ctx.quadraticCurveTo(hx - 130, hy + 90, hx - 70, hy + 100)
        ctx.lineTo(hx + 70, hy + 100)
        ctx.quadraticCurveTo(hx + 130, hy + 90, hx + 125, hy + 10)
        ctx.closePath()
      }, 0)
      break
    case 'curls':
      for (const [dx, dy, r] of [
        [-90, -20, 48],
        [90, -20, 48],
        [-60, -90, 50],
        [60, -90, 50],
        [0, -110, 55],
        [-110, 40, 42],
        [110, 40, 42],
        [-40, 70, 40],
        [40, 70, 40],
      ]) {
        outlined(ctx, hair, () => ellipse(ctx, hx + dx, hy + dy, r, r * 0.95), 3)
      }
      break
    case 'braids':
      outlined(ctx, hair, () => ellipse(ctx, hx, hy - 45, 118, 85))
      for (const side of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          outlined(
            ctx,
            hair,
            () => ellipse(ctx, hx + side * (70 + i * 4), hy + 20 + i * 36, 18 - i, 22),
            3,
          )
        }
      }
      break
    case 'twin':
      outlined(ctx, hair, () => ellipse(ctx, hx, hy - 45, 120, 80))
      for (const side of [-1, 1]) {
        outlined(ctx, hair, () => ellipse(ctx, hx + side * 95, hy + 60, 28, 80), 4)
        outlined(ctx, look.accent ?? '#e8a0b0', () => ellipse(ctx, hx + side * 80, hy - 10, 12, 12), 3)
      }
      break
    case 'hijab':
      outlined(ctx, look.shirt, () => ellipse(ctx, hx, hy + 10, 145, 150), 0)
      outlined(ctx, look.shirt, () => {
        ctx.moveTo(hx - 145, hy + 40)
        ctx.quadraticCurveTo(hx, hy + 210, hx + 145, hy + 40)
        ctx.lineTo(hx + 130, hy - 40)
        ctx.quadraticCurveTo(hx, hy - 150, hx - 130, hy - 40)
        ctx.closePath()
      })
      outlined(ctx, look.accent, () => {
        ctx.moveTo(hx - 100, hy + 30)
        ctx.quadraticCurveTo(hx, hy + 10, hx + 100, hy + 30)
        ctx.lineWidth = 8
      }, 0)
      ctx.beginPath()
      ctx.moveTo(hx - 100, hy + 36)
      ctx.quadraticCurveTo(hx, hy + 16, hx + 100, hy + 36)
      ctx.lineWidth = 8
      ctx.strokeStyle = look.accent
      ctx.stroke()
      break
    default:
      outlined(ctx, hair, () => ellipse(ctx, hx, hy - 40, 120, 85))
  }
}

function drawFace(ctx, look) {
  const female = look.gender === 'f'
  outlined(ctx, look.skin, () => ellipse(ctx, HEAD.x, HEAD.y, HEAD.r, HEAD.r * (female ? 1.05 : 1.0)))

  // Ears
  for (const side of [-1, 1]) {
    outlined(ctx, look.skin, () => ellipse(ctx, HEAD.x + side * 112, HEAD.y + 10, 18, 28), 4)
  }

  // Brows
  ctx.lineCap = 'round'
  ctx.lineWidth = female ? 5 : 7
  ctx.strokeStyle = look.brow
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(HEAD.x + side * 22, EYE_Y - 28)
    ctx.quadraticCurveTo(HEAD.x + side * 48, EYE_Y - 38, HEAD.x + side * 74, EYE_Y - 24)
    ctx.stroke()
  }

  // Eyes — slightly narrower for East-Asian looks.
  const asian = ['m-chen', 'm-sato', 'm-han', 'm-lin', 'm-ming', 'f-misaki', 'f-yuki', 'f-qing', 'f-shizuka', 'f-aya'].includes(
    look._id,
  )
  for (const side of [-1, 1]) {
    const x = HEAD.x + side * 42
    const rx = asian ? (female ? 24 : 22) : female ? 22 : 24
    const ry = asian ? (female ? 20 : 22) : female ? 26 : 28
    outlined(ctx, '#ffffff', () => ellipse(ctx, x, EYE_Y, rx, ry), 4)
    ctx.fillStyle = '#1c1720'
    ctx.beginPath()
    ellipse(ctx, x + 2, EYE_Y + 2, asian ? 11 : female ? 12 : 14, asian ? 13 : female ? 16 : 18)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ellipse(ctx, x - 4, EYE_Y - 6, 5, 6)
    ctx.fill()
  }

  // Nose
  ctx.beginPath()
  ctx.moveTo(HEAD.x, EYE_Y + 18)
  ctx.quadraticCurveTo(HEAD.x + 10, EYE_Y + 42, HEAD.x, EYE_Y + 48)
  ctx.lineWidth = 4
  ctx.strokeStyle = 'rgba(42,34,48,0.45)'
  ctx.stroke()

  // Blush
  ctx.fillStyle = 'rgba(255,120,140,0.28)'
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ellipse(ctx, HEAD.x + side * 78, EYE_Y + 48, 22, 12)
    ctx.fill()
  }

  // Mouth
  ctx.beginPath()
  if (female) {
    ctx.moveTo(HEAD.x - 22, EYE_Y + 68)
    ctx.quadraticCurveTo(HEAD.x, EYE_Y + 86, HEAD.x + 22, EYE_Y + 68)
    ctx.quadraticCurveTo(HEAD.x, EYE_Y + 78, HEAD.x - 22, EYE_Y + 68)
    ctx.fillStyle = look.lip
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = INK
    ctx.stroke()
  } else {
    ctx.moveTo(HEAD.x - 20, EYE_Y + 70)
    ctx.quadraticCurveTo(HEAD.x, EYE_Y + 82, HEAD.x + 20, EYE_Y + 70)
    ctx.lineWidth = 4
    ctx.strokeStyle = INK
    ctx.stroke()
  }

  if (look.beard) {
    outlined(ctx, look.beard, () => {
      ctx.moveTo(HEAD.x - 70, EYE_Y + 50)
      ctx.quadraticCurveTo(HEAD.x, EYE_Y + 130, HEAD.x + 70, EYE_Y + 50)
      ctx.quadraticCurveTo(HEAD.x + 40, EYE_Y + 70, HEAD.x, EYE_Y + 78)
      ctx.quadraticCurveTo(HEAD.x - 40, EYE_Y + 70, HEAD.x - 70, EYE_Y + 50)
    }, 3)
  }
}

function drawNeck(ctx, look) {
  outlined(ctx, look.skin, () => {
    ctx.moveTo(HEAD.x - 36, HEAD.y + 95)
    ctx.lineTo(HEAD.x - 48, HEAD.y + 150)
    ctx.lineTo(HEAD.x + 48, HEAD.y + 150)
    ctx.lineTo(HEAD.x + 36, HEAD.y + 95)
    ctx.closePath()
  }, 4)
}

/** Draws a human preset onto a fresh avatar-sized canvas. */
export function drawPreset(lookId) {
  const base = LOOKS[lookId] ?? LOOKS['m-chen']
  const look = { ...base, _id: lookId }
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  drawTorso(ctx, look)
  drawNeck(ctx, look)
  drawArm(ctx, look, { x: 158, y: look.gender === 'f' ? 410 : 420 }, HANDS.left)
  drawArm(ctx, look, { x: 354, y: look.gender === 'f' ? 410 : 420 }, HANDS.right)

  const hairBehind = ['waves', 'long', 'straight', 'ponytail', 'curls', 'braids', 'twin', 'hijab', 'afro', 'bob']
  if (hairBehind.includes(look.hairStyle)) {
    drawHair(ctx, look)
    drawFace(ctx, look)
    if (look.hairStyle === 'bob' || look.hairStyle === 'straight' || look.hairStyle === 'long') {
      outlined(ctx, look.hair, () => {
        ctx.moveTo(HEAD.x - 100, HEAD.y - 40)
        ctx.quadraticCurveTo(HEAD.x, HEAD.y - 8, HEAD.x + 100, HEAD.y - 40)
        ctx.quadraticCurveTo(HEAD.x, HEAD.y - 72, HEAD.x - 100, HEAD.y - 40)
      }, 0)
    }
  } else {
    drawFace(ctx, look)
    drawHair(ctx, look)
  }
  return canvas
}
