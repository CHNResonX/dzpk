import * as THREE from 'three'

// Unit-sized outlines, y up, roughly within [-1, 1]. Each suit is a list of sub-paths.
const SUIT_PATHS = {
  s: [
    [
      ['M', 0, 1],
      ['C', 0.1, 0.7, 1, 0.35, 1, -0.2],
      ['C', 1, -0.7, 0.4, -0.85, 0.08, -0.45],
      ['L', 0.3, -1],
      ['L', -0.3, -1],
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
      ['L', 0.72, 0],
      ['L', 0, -1],
      ['L', -0.72, 0],
      ['L', 0, 1],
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

export function suitShapes(suit) {
  return SUIT_PATHS[suit].map((path) => {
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
export function drawSuit(ctx, suit, x, y, size) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size, -size)
  // Clubs are several overlapping disks — fill each subpath alone so the
  // junction stays solid (one compound path can leave a hole in the middle).
  if (suit === 'c') {
    for (const path of SUIT_PATHS.c) {
      ctx.beginPath()
      traceSuitPath(ctx, path)
      ctx.fill()
    }
  } else {
    ctx.beginPath()
    for (const path of SUIT_PATHS[suit]) traceSuitPath(ctx, path)
    ctx.fill()
  }
  ctx.restore()
}
