import * as THREE from 'three'

// Unit-sized outlines, y up, roughly within [-1, 1]. Each suit is a list of sub-paths.
export const CARD_SUIT_SCALE = Object.freeze({ s: 1, h: 1.05, c: 1.08, d: 0.99 })

export const DEFAULT_SUIT_SHAPE_TUNING = Object.freeze({
  spadeStemCurve: 0.09,
  spadeStemHeight: 0.44,
  clubStemCurve: 0.2,
  clubStemHeight: 0.88,
})

let suitShapeTuning = { ...DEFAULT_SUIT_SHAPE_TUNING }

export function setSuitShapeTuning(next = {}) {
  suitShapeTuning = Object.fromEntries(
    Object.keys(DEFAULT_SUIT_SHAPE_TUNING).map((key) => {
      const value = Number(next[key])
      return [key, Number.isFinite(value) ? value : DEFAULT_SUIT_SHAPE_TUNING[key]]
    }),
  )
  return { ...suitShapeTuning }
}

export function getSuitShapeTuning() {
  return { ...suitShapeTuning }
}

const SUIT_PATHS = {
  s: [
    [
      ['M', 0, 1],
      ['C', 0.1, 0.7, 1, 0.35, 1, -0.2],
      ['C', 1, -0.7, 0.4, -0.85, 0.08, -0.45],
      ['L', 0.19, -1],
      ['L', -0.19, -1],
      ['L', -0.08, -0.45],
      ['C', -0.4, -0.85, -1, -0.7, -1, -0.2],
      ['C', -1, 0.35, -0.1, 0.7, 0, 1],
    ],
  ],
  h: [
    [
      ['M', 0, -1],
      ['C', -0.1, -0.7, -1, -0.35, -1, 0.25],
      ['C', -1, 0.75, -0.35, 1, 0, 0.55],
      ['C', 0.35, 1, 1, 0.75, 1, 0.25],
      ['C', 1, -0.35, 0.1, -0.7, 0, -1],
    ],
  ],
  d: [
    [
      ['M', 0, 1],
      ['C', 0.08, 0.72, 0.55, 0.18, 0.72, 0],
      ['C', 0.55, -0.18, 0.08, -0.72, 0, -1],
      ['C', -0.08, -0.72, -0.55, -0.18, -0.72, 0],
      ['C', -0.55, 0.18, -0.08, 0.72, 0, 1],
    ],
  ],
  c: [
    [['O', 0, 0.5, 0.4]],
    [['O', -0.46, -0.05, 0.4]],
    [['O', 0.46, -0.05, 0.4]],
    [['O', 0, 0.12, 0.24]],
    [
      ['M', -0.07, 0.1],
      ['L', 0.07, 0.1],
      ['L', 0.3, -1],
      ['L', -0.3, -1],
      ['L', -0.07, 0.1],
    ],
  ],
}

function pathsForSuit(suit) {
  if (suit === 's') {
    const bottom = -0.45 - suitShapeTuning.spadeStemHeight
    const curve = suitShapeTuning.spadeStemCurve
    return [[
      ['M', 0, 1],
      ['C', 0.1, 0.7, 1, 0.35, 1, -0.2],
      ['C', 1, -0.7, 0.4, -0.85, 0.08, -0.45],
      ['C', 0.11, -0.62, 0.19 - curve, bottom + suitShapeTuning.spadeStemHeight * 0.18, 0.19, bottom],
      ['L', -0.19, bottom],
      ['C', -0.19 + curve, bottom + suitShapeTuning.spadeStemHeight * 0.18, -0.11, -0.62, -0.08, -0.45],
      ['C', -0.4, -0.85, -1, -0.7, -1, -0.2],
      ['C', -1, 0.35, -0.1, 0.7, 0, 1],
    ]]
  }
  if (suit === 'c') {
    const bottom = 0.1 - suitShapeTuning.clubStemHeight
    const curve = suitShapeTuning.clubStemCurve
    return [
      [['O', 0, 0.5, 0.4]],
      [['O', -0.46, -0.05, 0.4]],
      [['O', 0.46, -0.05, 0.4]],
      [['O', 0, 0.12, 0.24]],
      [
        ['M', -0.07, 0.1],
        ['L', 0.07, 0.1],
        ['C', 0.14, -0.18, 0.3 - curve, bottom + suitShapeTuning.clubStemHeight * 0.18, 0.3, bottom],
        ['L', -0.3, bottom],
        ['C', -0.3 + curve, bottom + suitShapeTuning.clubStemHeight * 0.18, -0.14, -0.18, -0.07, 0.1],
      ],
    ]
  }
  return SUIT_PATHS[suit]
}

export function suitShapes(suit) {
  return pathsForSuit(suit).map((path) => {
    const shape = new THREE.Shape()
    for (const [op, ...v] of path) {
      if (op === 'M') shape.moveTo(v[0], v[1])
      else if (op === 'L') shape.lineTo(v[0], v[1])
      else if (op === 'C') shape.bezierCurveTo(...v)
      else if (op === 'O') shape.absarc(v[0], v[1], v[2], 0, Math.PI * 2, false)
    }
    return shape
  })
}

function traceSuitPath(ctx, path) {
  for (const [op, ...v] of path) {
    if (op === 'M') ctx.moveTo(v[0], v[1])
    else if (op === 'L') ctx.lineTo(v[0], v[1])
    else if (op === 'C') ctx.bezierCurveTo(...v)
    else if (op === 'O') {
      ctx.moveTo(v[0] + v[2], v[1])
      ctx.arc(v[0], v[1], v[2], 0, Math.PI * 2)
    }
  }
  ctx.closePath()
}

/** Fills a suit centred at (x, y) on a 2D canvas; `size` is half the glyph height in px. */
export function drawSuit(ctx, suit, x, y, size, scale = CARD_SUIT_SCALE[suit] ?? 1) {
  ctx.save()
  ctx.translate(x, y)
  const scaledSize = size * scale
  ctx.scale(scaledSize, -scaledSize)
  // Clubs are several overlapping disks — fill each subpath alone so the
  // junction stays solid (one compound path can leave a hole in the middle).
  const paths = pathsForSuit(suit)
  if (suit === 'c') {
    for (const path of paths) {
      ctx.beginPath()
      traceSuitPath(ctx, path)
      ctx.fill()
    }
  } else {
    ctx.beginPath()
    for (const path of paths) traceSuitPath(ctx, path)
    ctx.fill()
  }
  ctx.restore()
}
