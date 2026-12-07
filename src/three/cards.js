import * as THREE from 'three'
import { HIDDEN_CARD, RED_SUITS } from '../../shared/cards.js'
import {
  bendMeshSegments as qualityBendSegments,
  enableSceneShadows,
  isLowPowerGpu,
} from './graphicsQuality.js'
import { drawSuit } from './suitShapes.js'

/** Poker-size proportions 6.2 : 8.8. */
const CARD_HEIGHT = 0.118
export const CARD_SIZE = { width: CARD_HEIGHT * (6.2 / 8.8), height: CARD_HEIGHT }

/** Layout / texture keep the same 6.2 : 8.8 aspect so face art isn’t stretched. */
const LAYOUT = { width: 310, height: 440 }
const TEXTURE_WIDTH = 620
const TEXTURE_HEIGHT = 880
/** World-space corner radius (~10% of card width — matches a real poker deck). */
const CORNER_RADIUS = CARD_SIZE.width * 0.1
/** Visible card stock thickness (front/back sit on either side of the rim). */
export const CARD_THICKNESS = 0.0002
// How much of a card's brightness comes from its own art versus the scene lights.
const CARD_SELF_LIGHT = 0.55
const CARD_LIT_SHARE = 0.55
/** Classic playing-card index — serif, no outline blob. */
const RANK_FONT_STACK = "Palatino Linotype, Palatino, 'Book Antiqua', Georgia, serif"
/** Board / HUD big ranks — even condensed figures (Oswald varied too much per glyph). */
const SIMPLE_RANK_FONT = 'Barlow Condensed'
const SIMPLE_RANK_WEIGHT = 600
const SIMPLE_RANK_FONT_STACK = `'${SIMPLE_RANK_FONT}', 'Arial Narrow', sans-serif`
const faceTextures = new Map()
let simpleRankFontReady = false
let simpleRankFontPromise = null
let backMaterial = null
let edgeMaterial = null
let anisotropy = 1
/**
 * Whole-card grid (width × height divisions).
 * Desktop stays dense; phones use a mid grid — coarse 20×28 read as mosaic.
 */
function bendMeshSegments() {
  return qualityBendSegments()
}
/**
 * Temporary: paint A/B/C/D on the card back so we can pick pivot + lift corner.
 *   A ---- B     (texture / back-art space, A = top-left)
 *   |      |
 *   D ---- C
 * Tell me: which letter is the base (hinge), which letter should tip up.
 */
const DEBUG_BACK_CORNERS = true

/**
 * Standard pip grids in layout space (origin = card centre).
 * y+ is toward the top index; rotated 180° for the lower half.
 * Scaled from 288×448 → 310×435.
 */
const PIP_X = 56
const PIP_LAYOUTS = {
  A: [[0, 0]],
  2: [
    [0, 114],
    [0, -114],
  ],
  3: [
    [0, 114],
    [0, 0],
    [0, -114],
  ],
  4: [
    [-PIP_X, 97],
    [PIP_X, 97],
    [-PIP_X, -97],
    [PIP_X, -97],
  ],
  5: [
    [-PIP_X, 97],
    [PIP_X, 97],
    [0, 0],
    [-PIP_X, -97],
    [PIP_X, -97],
  ],
  6: [
    [-PIP_X, 107],
    [PIP_X, 107],
    [-PIP_X, 0],
    [PIP_X, 0],
    [-PIP_X, -107],
    [PIP_X, -107],
  ],
  7: [
    [-PIP_X, 107],
    [PIP_X, 107],
    [0, 53],
    [-PIP_X, 0],
    [PIP_X, 0],
    [-PIP_X, -107],
    [PIP_X, -107],
  ],
  8: [
    [-PIP_X, 114],
    [PIP_X, 114],
    [-PIP_X, 39],
    [PIP_X, 39],
    [-PIP_X, -39],
    [PIP_X, -39],
    [-PIP_X, -114],
    [PIP_X, -114],
  ],
  9: [
    [-PIP_X, 114],
    [PIP_X, 114],
    [-PIP_X, 39],
    [PIP_X, 39],
    [0, 0],
    [-PIP_X, -39],
    [PIP_X, -39],
    [-PIP_X, -114],
    [PIP_X, -114],
  ],
  T: [
    [-PIP_X, 118],
    [PIP_X, 118],
    [0, 76],
    [-PIP_X, 39],
    [PIP_X, 39],
    [-PIP_X, -39],
    [PIP_X, -39],
    [0, -76],
    [-PIP_X, -118],
    [PIP_X, -118],
  ],
}

/** Pull a point onto the rounded-rect boundary (keeps the full card as one mesh). */
function projectOntoRoundedRect(x, y, w, h, r) {
  const hw = w / 2
  const hh = h / 2
  const ax = Math.abs(x)
  const ay = Math.abs(y)
  const sx = x < 0 ? -1 : 1
  const sy = y < 0 ? -1 : 1
  if (ax <= hw - r || ay <= hh - r) {
    return { x: sx * Math.min(ax, hw), y: sy * Math.min(ay, hh) }
  }
  const cx = hw - r
  const cy = hh - r
  const dx = ax - cx
  const dy = ay - cy
  const len = Math.hypot(dx, dy) || 1
  if (len <= r) return { x, y }
  return { x: sx * (cx + (dx / len) * r), y: sy * (cy + (dy / len) * r) }
}

/**
 * Dense rounded mesh for the entire card (no alpha cutout covering an edge).
 * +Y = top of the card (index), +Z lifts off the felt after front’s −90° X.
 */
function createBendableCardGeometry() {
  const { width: w, height: h } = CARD_SIZE
  const r = Math.min(CORNER_RADIUS, w / 2 - 1e-6, h / 2 - 1e-6)
  const { w: segW, h: segH } = bendMeshSegments()
  const geo = new THREE.PlaneGeometry(w, h, segW, segH)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const { x, y } = projectOntoRoundedRect(pos.getX(i), pos.getY(i), w, h, r)
    pos.setXY(i, x, y)
  }
  pos.needsUpdate = true
  geo.computeVertexNormals()
  geo.userData.bindPositions = Float32Array.from(pos.array)
  return geo
}

/** Restore undeformed bind pose (used when only one face peels). */
function resetBendGeometry(geometry) {
  const bind = geometry?.userData?.bindPositions
  if (!bind) return
  const pos = geometry.attributes.position
  pos.array.set(bind)
  finishBendGeometry(geometry, true)
}

/**
 * Bend control points — letters match the painted back (canonical physical corners):
 *   A ---- top ---- B
 *   |               |
 *  left           right
 *   |               |
 *   D --- bottom --- C
 *
 * Front mesh uses the opposite V (A↔D, B↔C); hinge/tip keys are remapped automatically.
 */
export const BEND_POINT_KEYS = Object.freeze([
  'A',
  'B',
  'C',
  'D',
  'top',
  'right',
  'bottom',
  'left',
])

export const BEND_MODES = Object.freeze([
  { id: 'idw', label: '鼓包' },
  { id: 'hinge', label: '对角铰链' },
  { id: 'cylinder', label: '边卷' },
  { id: 'pagecurl', label: '书页卷' },
])

/** Lab / deform amount range (signed). Live `setCardBend` still eases 0..1. */
export const BEND_AMOUNT_MAX = 5

const BEND_MODE_IDS = Object.freeze(BEND_MODES.map((m) => m.id))

function clampBendAmount(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return THREE.MathUtils.clamp(n, -BEND_AMOUNT_MAX, BEND_AMOUNT_MAX)
}

/** Named edge anchors → perimeter t (A→B→C→D, each side 0.25). */
export const EDGE_CORNER_T = Object.freeze({
  A: 0,
  B: 0.25,
  C: 0.5,
  D: 0.75,
  top: 0.125,
  right: 0.375,
  bottom: 0.625,
  left: 0.875,
})

/** Wrap edge parameter into [0, 1). */
export function wrapEdgeT(t) {
  const n = Number(t)
  if (!Number.isFinite(n)) return 0
  return ((n % 1) + 1) % 1
}

/**
 * Back-art UV on the card rim for perimeter t.
 *   A(0) --top-- B(0.25)
 *   |              |
 *  left          right
 *   |              |
 *   D(0.75)-bottom- C(0.5)
 */
export function edgeTToUV(t) {
  const u = wrapEdgeT(t)
  if (u < 0.25) {
    const s = u / 0.25
    return { u: s, v: 1 }
  }
  if (u < 0.5) {
    const s = (u - 0.25) / 0.25
    return { u: 1, v: 1 - s }
  }
  if (u < 0.75) {
    const s = (u - 0.5) / 0.25
    return { u: 1 - s, v: 0 }
  }
  const s = (u - 0.75) / 0.25
  return { u: 0, v: s }
}

/** Mesh-local XY on the back plane for edge t. */
export function edgeTToXY(t) {
  const { width: w, height: h } = CARD_SIZE
  const { u, v } = edgeTToUV(t)
  return { x: (u - 0.5) * w, y: (v - 0.5) * h }
}

/**
 * Same physical rim point on the front mesh (V flipped vs back).
 * Front rot.x = −π/2, back = +π/2 ⇒ shared X, opposite Y vs world Z.
 */
export function edgeTToXYFront(t) {
  const { width: w, height: h } = CARD_SIZE
  const { u, v } = edgeTToUV(t)
  return { x: (u - 0.5) * w, y: (0.5 - v) * h }
}

export function edgeKeyToT(key, fallback = 0.75) {
  if (typeof key === 'number' && Number.isFinite(key)) return wrapEdgeT(key)
  if (key != null && EDGE_CORNER_T[key] != null) return EDGE_CORNER_T[key]
  return wrapEdgeT(fallback)
}

/** Nearest corner letter for UI readout. */
export function edgeTToNearestCorner(t) {
  const u = wrapEdgeT(t)
  let best = 'A'
  let bestD = 1
  for (const [letter, ct] of Object.entries(EDGE_CORNER_T)) {
    if (letter.length !== 1) continue
    const d = Math.min(Math.abs(u - ct), 1 - Math.abs(u - ct))
    if (d < bestD) {
      bestD = d
      best = letter
    }
  }
  return best
}

function normalizeBendMode(mode) {
  return BEND_MODE_IDS.includes(mode) ? mode : 'cylinder'
}

export function emptyBendState() {
  return {
    mode: 'cylinder',
    hingeT: EDGE_CORNER_T.D,
    tipT: EDGE_CORNER_T.B,
    amount: 0,
  }
}

/** Default peek curl (matches HOLE_PEEK_BEND_KEYFRAMES[0] when not overridden). */
export function defaultPeekBendState() {
  return {
    mode: 'cylinder',
    hingeT: 0.5808927268997999,
    tipT: EDGE_CORNER_T.B,
    amount: 4,
  }
}


/**
 * Normalize any legacy / partial payload into bend state.
 * Supports hingeT/tipT, legacy hinge/tip keys, and old per-point maps.
 */
export function cloneBendState(src) {
  const out = emptyBendState()
  if (!src || typeof src !== 'object') return out

  if (
    src.mode != null ||
    src.hingeT != null ||
    src.tipT != null ||
    src.hinge != null ||
    src.tip != null ||
    src.amount != null
  ) {
    out.mode = normalizeBendMode(src.mode)
    if (src.hingeT != null) out.hingeT = wrapEdgeT(src.hingeT)
    else if (src.hinge != null) out.hingeT = edgeKeyToT(src.hinge, EDGE_CORNER_T.D)
    if (src.tipT != null) out.tipT = wrapEdgeT(src.tipT)
    else if (src.tip != null) out.tipT = edgeKeyToT(src.tip, EDGE_CORNER_T.B)
    out.amount = clampBendAmount(src.amount)
    return out
  }

  // Face-pair legacy → prefer back letter space; if back ≈ −front tip hack, keep positive tip intent.
  let raw = src
  if (src.front != null || src.back != null) {
    raw = src.back ?? src.front ?? {}
    if (src.back && src.front) {
      for (const key of BEND_POINT_KEYS) {
        const b = Number(src.back[key]) || 0
        const f = Number(src.front[key]) || 0
        if (Math.abs(b) > 1e-5 && Math.abs(b + f) < 1e-4) {
          raw = { ...src.back, [key]: Math.abs(b) }
        }
      }
    }
  }

  let bestKey = 'B'
  let bestAbs = 0
  let bestVal = 0
  let any = false
  for (const key of BEND_POINT_KEYS) {
    if (!(key in raw)) continue
    any = true
    const n = Number(raw[key]) || 0
    if (Math.abs(n) >= bestAbs) {
      bestAbs = Math.abs(n)
      bestVal = n
      bestKey = key
    }
  }
  if (any) {
    out.mode = 'idw'
    out.tipT = edgeKeyToT(bestKey, EDGE_CORNER_T.B)
    if (bestKey === 'B') out.hingeT = EDGE_CORNER_T.D
    else if (bestKey === 'A') out.hingeT = EDGE_CORNER_T.C
    else if (bestKey === 'C') out.hingeT = EDGE_CORNER_T.A
    else if (bestKey === 'D') out.hingeT = EDGE_CORNER_T.B
    else out.hingeT = EDGE_CORNER_T.D
    out.amount = clampBendAmount(bestVal)
  }
  return out
}

/** @deprecated Use cloneBendState — kept for older imports. */
export function emptyBendControls() {
  return emptyBendState()
}

/** @deprecated Use cloneBendState */
export function cloneBendControls(src) {
  return cloneBendState(src)
}

export function bendControlsMax(state) {
  return Math.abs(Number(cloneBendState(state).amount) || 0)
}

/**
 * Apply bend state to both faces as a thick shell.
 * Deform in back-art XY; front mirrors Y/Z so it stays glued (same physical curl).
 *
 * Always FrontSide. DoubleSide looks like “front printed on the back” / mutual holes
 * because the two skins sit almost on top of each other. Curl angle stays under ~90°
 * so winding never flips and the tip isn’t culled.
 */
export function setCardBendControls(card, controls, _zSign = 1) {
  const state = cloneBendState(controls)
  card.userData.bendControls = state
  const peak = Math.abs(state.amount)
  card.userData.bend = peak

  const front = card.userData.front
  const back = card.userData.back
  const faceDown = !card.userData.faceUp
  const bending = peak > 1e-5

  for (const mesh of [front, back]) {
    if (!mesh?.material) continue
    if (mesh.material.side !== THREE.FrontSide) {
      mesh.material.side = THREE.FrontSide
      mesh.material.needsUpdate = true
    }
    mesh.material.polygonOffset = true
    mesh.material.polygonOffsetFactor = -1
    mesh.material.polygonOffsetUnits = -1
    mesh.renderOrder = 1
  }

  const edge = card.userData.edge
  if (edge) edge.visible = peak < 0.02
  // Flat rim only — hide while curling, restore after.
  const outline = card.userData.winOutline
  if (outline) outline.visible = Boolean(card.userData.winOutlineOn) && peak < 0.02

  const amountScale = Math.max(1, Math.min(BEND_AMOUNT_MAX, peak))
  const maxLift = (faceDown ? 0.42 : 0.28) * CARD_SIZE.height * amountScale
  const hingePos = edgeTToXY(state.hingeT)
  const tipPos = edgeTToXY(state.tipT)
  const shellGap = bending ? CARD_THICKNESS * 1.5 : 0

  if (peak <= 1e-5) {
    if (front?.geometry) resetBendGeometry(front.geometry)
    if (back?.geometry) resetBendGeometry(back.geometry)
    return
  }

  if (front?.geometry?.userData?.bindPositions) {
    deformCardGeometry(front.geometry, {
      ...state,
      hingePos,
      tipPos,
      maxLift,
      mirrorY: true,
      shellZ: shellGap,
    })
  }
  if (back?.geometry?.userData?.bindPositions) {
    deformCardGeometry(back.geometry, {
      ...state,
      hingePos,
      tipPos,
      maxLift,
      mirrorY: false,
      shellZ: shellGap,
    })
  }
}

/** Live-table convenience: cylinder curl, hinge D → tip B. */
export function setCardBend(card, amount, _zSign = 1) {
  const a = THREE.MathUtils.clamp(Number(amount) || 0, 0, 1)
  setCardBendControls(card, {
    mode: 'cylinder',
    hingeT: EDGE_CORNER_T.D,
    tipT: EDGE_CORNER_T.B,
    amount: a,
  })
}

function deformCardGeometry(geometry, opts) {
  const mode = normalizeBendMode(opts.mode)
  if (mode === 'idw') deformIdw(geometry, opts)
  else if (mode === 'cylinder') deformCylinder(geometry, opts)
  else if (mode === 'pagecurl') deformPageCurl(geometry, opts)
  else deformHinge(geometry, opts)
}

/**
 * Front mesh shares PlaneGeometry XY with the back, but after ±90° X the same
 * physical corner is at (x, −y) on the front. Deform in back-space then mirror.
 */
function readBindXY(bind, i, mirrorY) {
  const x0 = bind[i * 3]
  const y0 = mirrorY ? -bind[i * 3 + 1] : bind[i * 3 + 1]
  return { x0, y0 }
}

function writeDeformed(pos, i, x1, y1, z1, mirrorY, shellZ = 0) {
  // shellZ pushes each skin outward along its local +Z so DoubleSide pairs don’t z-fight.
  if (mirrorY) pos.setXYZ(i, x1, -y1, -(z1 + shellZ))
  else pos.setXYZ(i, x1, y1, z1 + shellZ)
}

/** Normals are expensive; on phones recompute every other bend update. */
function finishBendGeometry(geometry, forceNormals = false) {
  geometry.attributes.position.needsUpdate = true
  const low = isLowPowerGpu()
  if (!low || forceNormals) {
    geometry.computeVertexNormals()
    geometry.userData._bendNormSkip = 0
    return
  }
  const skip = (geometry.userData._bendNormSkip || 0) + 1
  geometry.userData._bendNormSkip = skip % 2
  if (geometry.userData._bendNormSkip === 0) geometry.computeVertexNormals()
}

/** Soft Z bump: tip lifts, hinge stays; IDW falloff. */
function deformIdw(geometry, { hingePos, tipPos, amount, maxLift, mirrorY = false, shellZ = 0 }) {
  const bind = geometry.userData.bindPositions
  if (!bind) return
  const pos = geometry.attributes.position
  const hp = hingePos
  const tp = tipPos
  const span = Math.hypot(tp.x - hp.x, tp.y - hp.y) || CARD_SIZE.height
  const amp = clampBendAmount(amount)
  const mag = Math.abs(amp)
  const sign = Math.sign(amp || 1)
  if (mag <= 1e-5) {
    resetBendGeometry(geometry)
    return
  }

  for (let i = 0; i < pos.count; i++) {
    const { x0, y0 } = readBindXY(bind, i, mirrorY)
    const dh = Math.hypot(x0 - hp.x, y0 - hp.y)
    const dt = Math.hypot(x0 - tp.x, y0 - tp.y)
    const along = THREE.MathUtils.clamp(dh / span, 0, 1)
    const tipW = 1 / (dt * dt + 1e-4)
    const hinW = 1 / (dh * dh + 1e-4)
    const blend = tipW / (tipW + hinW)
    const t = along * blend * mag
    const eased = t * t * (3 - 2 * t)
    writeDeformed(pos, i, x0, y0, maxLift * eased * sign, mirrorY, shellZ)
  }
  finishBendGeometry(geometry)
}

/**
 * Diagonal hinge curl: rotate around axis through hinge, perpendicular to hinge→tip in-plane.
 * Vertices follow an arc (XY + Z), hinge side stays put.
 */
function deformHinge(geometry, { hingePos, tipPos, amount, maxLift, mirrorY = false, shellZ = 0 }) {
  const bind = geometry.userData.bindPositions
  if (!bind) return
  const pos = geometry.attributes.position
  const hp = hingePos
  const tp = tipPos
  const dx = tp.x - hp.x
  const dy = tp.y - hp.y
  const span = Math.hypot(dx, dy) || CARD_SIZE.height
  const ax = -dy / span
  const ay = dx / span
  const amp = clampBendAmount(amount)
  const sign = Math.sign(amp || 1)
  const mag = Math.abs(amp)
  if (mag <= 1e-5) {
    resetBendGeometry(geometry)
    return
  }
  const maxAngle = Math.min(Math.PI * 0.72, Math.PI * 0.42 * mag)
  const tipDirX = dx / span
  const tipDirY = dy / span
  const zScale = maxLift / (span * Math.sin(Math.PI * 0.42) || maxLift)

  for (let i = 0; i < pos.count; i++) {
    const { x0, y0 } = readBindXY(bind, i, mirrorY)
    const rx = x0 - hp.x
    const ry = y0 - hp.y
    const along = (rx * dx + ry * dy) / (span * span)
    if (along <= 1e-4) {
      writeDeformed(pos, i, x0, y0, 0, mirrorY, shellZ)
      continue
    }
    const t = Math.min(1, Math.max(0, along))
    const angle = maxAngle * t * t * (3 - 2 * t)
    const s = along * span
    const c = Math.cos(angle)
    const sn = Math.sin(angle) * sign
    const alongAxis = rx * ax + ry * ay
    const x1 = hp.x + tipDirX * (s * c) + ax * alongAxis
    const y1 = hp.y + tipDirY * (s * c) + ay * alongAxis
    const z1 = s * sn * Math.min(1.35, zScale)
    writeDeformed(pos, i, x1, y1, z1, mirrorY, shellZ)
  }
  finishBendGeometry(geometry)
}

/**
 * Isometric cylindrical roll: arc length preserved (no stretch).
 * Flat distance s from the hinge axis maps to angle φ = s/R on a cylinder;
 * in-plane chord shortens as R·sin(φ) while height is R·(1−cos(φ)).
 *
 * Do NOT clamp φ to a max for vertices beyond the tip — that collapses the far
 * rim onto one angle and looks like the card was sheared/clipped off.
 */
function deformCylinder(geometry, { hingePos, tipPos, amount, mirrorY = false, shellZ = 0 }) {
  const bind = geometry.userData.bindPositions
  if (!bind) return
  const pos = geometry.attributes.position
  const hp = hingePos
  const tp = tipPos
  const dx = tp.x - hp.x
  const dy = tp.y - hp.y
  const span = Math.hypot(dx, dy) || CARD_SIZE.height
  const tipDirX = dx / span
  const tipDirY = dy / span
  const ax = -tipDirY
  const ay = tipDirX
  const amp = clampBendAmount(amount)
  const sign = Math.sign(amp || 1)
  const mag = Math.abs(amp)
  if (mag <= 1e-5) {
    resetBendGeometry(geometry)
    return
  }
  // No safety cap — amount maps linearly (max 5 ≈ 180° tip). Past ~90° FrontSide may cull.
  const tipPhi = Math.max(1e-4, (mag / BEND_AMOUNT_MAX) * Math.PI)
  const R = span / Math.max(tipPhi, 1e-4)

  for (let i = 0; i < pos.count; i++) {
    const { x0, y0 } = readBindXY(bind, i, mirrorY)
    const rx = x0 - hp.x
    const ry = y0 - hp.y
    const along = rx * tipDirX + ry * tipDirY
    if (along <= 1e-5) {
      writeDeformed(pos, i, x0, y0, 0, mirrorY, shellZ)
      continue
    }
    const alongAxis = rx * ax + ry * ay
    const phi = Math.min(along / R, tipPhi)
    const x1 = hp.x + tipDirX * (R * Math.sin(phi)) + ax * alongAxis
    const y1 = hp.y + tipDirY * (R * Math.sin(phi)) + ay * alongAxis
    const z1 = R * (1 - Math.cos(phi)) * sign
    writeDeformed(pos, i, x1, y1, z1, mirrorY, shellZ)
  }
  finishBendGeometry(geometry)
}

/**
 * Simplified page-curl along hinge→tip: progressive cone-ish roll with tip curl bias.
 */
function deformPageCurl(geometry, { hingePos, tipPos, amount, maxLift, mirrorY = false, shellZ = 0 }) {
  const bind = geometry.userData.bindPositions
  if (!bind) return
  const pos = geometry.attributes.position
  const hp = hingePos
  const tp = tipPos
  const dx = tp.x - hp.x
  const dy = tp.y - hp.y
  const span = Math.hypot(dx, dy) || CARD_SIZE.height
  const tipDirX = dx / span
  const tipDirY = dy / span
  const ax = -tipDirY
  const ay = tipDirX
  const amp = clampBendAmount(amount)
  const sign = Math.sign(amp || 1)
  const mag = Math.abs(amp)
  if (mag <= 1e-5) {
    resetBendGeometry(geometry)
    return
  }
  const curl = Math.min(Math.PI * 1.15, mag * Math.PI * 0.85)
  const R0 = span * 0.55
  const zScale = maxLift / (R0 * (1 - Math.cos(Math.PI * 0.85)) + maxLift * 0.35 || maxLift)

  for (let i = 0; i < pos.count; i++) {
    const { x0, y0 } = readBindXY(bind, i, mirrorY)
    const rx = x0 - hp.x
    const ry = y0 - hp.y
    const along = (rx * tipDirX + ry * tipDirY) / span
    if (along <= 1e-4) {
      writeDeformed(pos, i, x0, y0, 0, mirrorY, shellZ)
      continue
    }
    const t = Math.min(1, Math.max(0, along))
    const alongAxis = rx * ax + ry * ay
    const gate = Math.pow(t, 1.35)
    const phi = curl * gate
    const R = R0 * (0.65 + 0.35 * (1 - t))
    const x1 =
      hp.x +
      tipDirX * (t * span * Math.cos(phi * 0.35) + R * Math.sin(phi) * 0.15) +
      ax * alongAxis * Math.cos(phi * 0.25)
    const y1 =
      hp.y +
      tipDirY * (t * span * Math.cos(phi * 0.35) + R * Math.sin(phi) * 0.15) +
      ay * alongAxis * Math.cos(phi * 0.25)
    const z1 = (R * (1 - Math.cos(phi)) + maxLift * 0.35 * gate) * sign * Math.min(1.2, zScale)
    writeDeformed(pos, i, x1, y1, z1, mirrorY, shellZ)
  }
  finishBendGeometry(geometry)
}

export function setCardAnisotropy(value) {
  anisotropy = value
}

function createCanvas() {
  const canvas = document.createElement('canvas')
  canvas.width = TEXTURE_WIDTH
  canvas.height = TEXTURE_HEIGHT
  return { canvas, ctx: canvas.getContext('2d') }
}

function toTexture(canvas) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = anisotropy
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  return texture
}

function paintCardBase(ctx, fill, stroke) {
  // Opaque fill — silhouette is the dense rounded mesh, not an alpha mask.
  const radius = (CORNER_RADIUS / CARD_SIZE.width) * TEXTURE_WIDTH
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT)
  ctx.beginPath()
  ctx.roundRect(6, 6, TEXTURE_WIDTH - 12, TEXTURE_HEIGHT - 12, Math.max(2, radius - 4))
  ctx.lineWidth = 5
  ctx.strokeStyle = stroke
  ctx.stroke()
  ctx.scale(TEXTURE_WIDTH / LAYOUT.width, TEXTURE_HEIGHT / LAYOUT.height)
}

/** Corner index: rank stacked over a small suit, flush-left like a real deck. */
function drawCornerIndex(ctx, label, suit, ink) {
  const x = 46
  const rankSize = label.length > 1 ? 54 : 64
  ctx.fillStyle = ink
  ctx.font = `700 ${rankSize}px ${RANK_FONT_STACK}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(label, x, 72)
  drawSuit(ctx, suit, x, 108, 18)
}

function drawPips(ctx, rank, suit, ink) {
  const spots = PIP_LAYOUTS[rank]
  const cx = LAYOUT.width / 2
  const cy = LAYOUT.height / 2
  ctx.fillStyle = ink

  if (spots) {
    const pip = rank === 'A' ? 48 : rank === 'T' ? 22 : 26
    for (const [dx, dy] of spots) {
      const upsideDown = dy < -8
      ctx.save()
      ctx.translate(cx + dx, cy - dy)
      if (upsideDown) ctx.rotate(Math.PI)
      drawSuit(ctx, suit, 0, 0, pip)
      ctx.restore()
    }
    return
  }

  // J / Q / K — big centre suit + letter badge (keeps faces readable at distance).
  drawSuit(ctx, suit, cx, cy + 8, 58)
  ctx.font = `700 52px ${RANK_FONT_STACK}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = ink
  ctx.fillText(rank, cx, cy - 78)
}

/** Classic deck face: dual corner indices + pip grid (hole cards / labs). */
function paintClassicFaceArt(ctx, code) {
  const [rank, suit] = code
  const label = rank === 'T' ? '10' : rank
  const ink = RED_SUITS.has(suit) ? '#c41e3a' : '#1a1a1e'
  paintCardBase(ctx, '#fffef9', '#c8c0b0')
  drawCornerIndex(ctx, label, suit, ink)
  ctx.save()
  ctx.translate(LAYOUT.width, LAYOUT.height)
  ctx.rotate(Math.PI)
  drawCornerIndex(ctx, label, suit, ink)
  ctx.restore()
  drawPips(ctx, rank, suit, ink)
}

const SIMPLE_RANK_SIZE = 195
const SIMPLE_SUIT_SIZE = 79

/** Draw simple-face rank — one fixed font size for every rank (no per-glyph scale). */
function drawSimpleRank(ctx, rank, cx, cy, ink) {
  ctx.fillStyle = ink
  ctx.font = `${SIMPLE_RANK_WEIGHT} ${SIMPLE_RANK_SIZE}px ${SIMPLE_RANK_FONT_STACK}`
  ctx.textBaseline = 'middle'
  if (rank === 'T') {
    const gap = SIMPLE_RANK_SIZE * 0.04
    const w1 = ctx.measureText('1').width
    const w0 = ctx.measureText('0').width
    const total = w1 + gap + w0
    ctx.textAlign = 'left'
    ctx.fillText('1', cx - total / 2, cy)
    ctx.fillText('0', cx - total / 2 + w1 + gap, cy)
    return
  }
  ctx.textAlign = 'center'
  ctx.fillText(rank, cx, cy)
}

/** Simplified face: one big rank + one big suit (board + HUD). */
function paintSimpleFaceArt(ctx, code) {
  const [rank, suit] = code
  const ink = RED_SUITS.has(suit) ? '#c41e3a' : '#1a1a1e'
  const cx = LAYOUT.width / 2
  paintCardBase(ctx, '#fffef9', '#c8c0b0')
  // Keep clear margins from the stock edge; leave air between rank and suit.
  drawSimpleRank(ctx, rank, cx, LAYOUT.height * 0.3, ink)
  drawSuit(ctx, suit, cx, LAYOUT.height * 0.7, SIMPLE_SUIT_SIZE)
}

function paintBackArt(ctx) {
  paintCardBase(ctx, '#7d1020', '#5c0b17')

  const { width: lw, height: lh } = LAYOUT
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(22, 22, lw - 44, lh - 44, 20)
  ctx.clip()
  ctx.strokeStyle = 'rgba(255, 236, 214, 0.16)'
  ctx.lineWidth = 2
  for (let offset = -lh; offset < lw + lh; offset += 26) {
    ctx.beginPath()
    ctx.moveTo(offset, 0)
    ctx.lineTo(offset + lh, lh)
    ctx.moveTo(offset, lh)
    ctx.lineTo(offset + lh, 0)
    ctx.stroke()
  }
  ctx.restore()

  ctx.beginPath()
  ctx.roundRect(22, 22, lw - 44, lh - 44, 20)
  ctx.strokeStyle = 'rgba(255, 236, 214, 0.85)'
  ctx.lineWidth = 5
  ctx.stroke()

  ctx.fillStyle = '#f3e3c8'
  const cx = lw / 2
  const cy = lh / 2
  drawSuit(ctx, 's', cx - 30, cy - 30, 22)
  drawSuit(ctx, 'h', cx + 30, cy - 30, 22)
  drawSuit(ctx, 'c', cx - 30, cy + 30, 22)
  drawSuit(ctx, 'd', cx + 30, cy + 30, 22)
}

/**
 * Face texture cache.
 * - classic: original dual-index + pip deck (hole cards)
 * - simple: big rank + suit for board / HUD
 */
function faceTextureKey(code, style) {
  // Bump when simple-face paint changes so HMR doesn't keep old rank art.
  return style === 'simple' ? `simple:v4:${code}` : `classic:v2:${code}`
}

function getFaceTexture(code, style = 'classic') {
  const key = faceTextureKey(code, style)
  if (faceTextures.has(key)) return faceTextures.get(key)

  const { canvas, ctx } = createCanvas()
  if (style === 'simple') paintSimpleFaceArt(ctx, code)
  else paintClassicFaceArt(ctx, code)

  const texture = toTexture(canvas)
  faceTextures.set(key, texture)
  return texture
}

/** Cached CSS/HUD face art — same simplified art as the board. */
const hudFaceUrls = new Map()
let hudBackUrl = null

function clearSimpleFaceCaches() {
  for (const [key, texture] of faceTextures) {
    if (!String(key).startsWith('simple:')) continue
    texture?.dispose?.()
    faceTextures.delete(key)
  }
  hudFaceUrls.clear()
}

// Drop any in-memory simple faces from a previous HMR paint pass.
clearSimpleFaceCaches()

/** Load rank font before painting board/HUD faces (canvas needs the face resident). */
export function warmCardFonts() {
  if (simpleRankFontReady) return Promise.resolve()
  if (simpleRankFontPromise) return simpleRankFontPromise
  if (typeof document === 'undefined' || !document.fonts?.load) {
    simpleRankFontReady = true
    return Promise.resolve()
  }
  const sample = 'A23456789TJQK10'
  const face = `${SIMPLE_RANK_WEIGHT} 120px ${SIMPLE_RANK_FONT}`
  simpleRankFontPromise = document.fonts
    .load(face, sample)
    .then(async () => {
      // Retry briefly — some engines report load before the face is canvas-ready.
      for (let i = 0; i < 8; i += 1) {
        if (document.fonts.check(face, sample)) break
        await new Promise((r) => setTimeout(r, 40))
      }
      simpleRankFontReady = true
      clearSimpleFaceCaches()
    })
    .catch(() => {
      simpleRankFontReady = true
    })
  return simpleRankFontPromise
}

function hudCanvas() {
  // Half texture res is enough for ~34×48 CSS pips.
  const canvas = document.createElement('canvas')
  canvas.width = TEXTURE_WIDTH / 2
  canvas.height = TEXTURE_HEIGHT / 2
  const ctx = canvas.getContext('2d')
  ctx.scale(0.5, 0.5)
  return { canvas, ctx }
}

/** Data-URL simplified face for HUD (one rank + one suit). */
export function getCardHudFaceUrl(code) {
  if (!code || code === HIDDEN_CARD) return null
  if (hudFaceUrls.has(code)) return hudFaceUrls.get(code)
  const { canvas, ctx } = hudCanvas()
  paintSimpleFaceArt(ctx, code)
  const url = canvas.toDataURL('image/png')
  hudFaceUrls.set(code, url)
  return url
}

/** Data-URL back matching table card backs (no debug corner letters). */
export function getCardHudBackUrl() {
  if (hudBackUrl) return hudBackUrl
  const { canvas, ctx } = hudCanvas()
  paintBackArt(ctx)
  hudBackUrl = canvas.toDataURL('image/png')
  return hudBackUrl
}

function paintBackCornerMarkers(ctx, lw, lh) {
  const marks = [
    { letter: 'A', x: 44, y: 52 },
    { letter: 'B', x: lw - 44, y: 52 },
    { letter: 'C', x: lw - 44, y: lh - 44 },
    { letter: 'D', x: 44, y: lh - 44 },
  ]
  for (const { letter, x, y } of marks) {
    ctx.beginPath()
    ctx.arc(x, y, 28, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#ffe7a0'
    ctx.stroke()
    ctx.fillStyle = '#ffe7a0'
    ctx.font = `800 36px ${RANK_FONT_STACK}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(letter, x, y + 1)
  }
}

function getBackMaterial() {
  if (backMaterial && backMaterial.userData?.debugCorners === DEBUG_BACK_CORNERS) {
    return backMaterial
  }
  if (backMaterial) {
    backMaterial.map?.dispose()
    backMaterial.dispose()
    backMaterial = null
  }

  const { canvas, ctx } = createCanvas()
  paintBackArt(ctx)
  if (DEBUG_BACK_CORNERS) paintBackCornerMarkers(ctx, LAYOUT.width, LAYOUT.height)

  backMaterial = createCardMaterial(toTexture(canvas))
  backMaterial.userData.debugCorners = DEBUG_BACK_CORNERS
  return backMaterial
}

/**
 * Matte card stock: Lambert has no specular term, so there is no glare. Part of the
 * brightness comes from the card's own art and tone mapping is skipped, so the paper
 * stays clean white rather than going grey under the scene lighting.
 */
function createCardMaterial(map = null) {
  return new THREE.MeshLambertMaterial({
    map,
    emissiveMap: map,
    emissive: new THREE.Color(CARD_SELF_LIGHT, CARD_SELF_LIGHT, CARD_SELF_LIGHT),
    color: new THREE.Color(CARD_LIT_SHARE, CARD_LIT_SHARE, CARD_LIT_SHARE),
    toneMapped: false,
  })
}

function getEdgeMaterial() {
  if (edgeMaterial) return edgeMaterial
  edgeMaterial = new THREE.MeshLambertMaterial({
    color: new THREE.Color('#e8e0d4'),
    emissive: new THREE.Color('#a89f90'),
    emissiveIntensity: 0.35,
    toneMapped: false,
  })
  return edgeMaterial
}

function createRoundedCardShape() {
  const { width: w, height: h } = CARD_SIZE
  const r = Math.min(CORNER_RADIUS, w / 2 - 1e-6, h / 2 - 1e-6)
  const hw = w / 2
  const hh = h / 2
  const shape = new THREE.Shape()
  shape.moveTo(-hw + r, -hh)
  shape.lineTo(hw - r, -hh)
  shape.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false)
  shape.lineTo(hw, hh - r)
  shape.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false)
  shape.lineTo(-hw + r, hh)
  shape.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false)
  shape.lineTo(-hw, -hh + r)
  shape.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false)
  return shape
}

/** Side wall so the card reads as stock, not a paper-thin plane. */
function createCardEdge() {
  const geo = new THREE.ExtrudeGeometry(createRoundedCardShape(), {
    depth: CARD_THICKNESS,
    bevelEnabled: false,
    curveSegments: 12,
  })
  // Shape is XY; extrude along +Z → after −90° X that becomes Y; center at y=0.
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, -CARD_THICKNESS / 2, 0)
  const edge = new THREE.Mesh(geo, getEdgeMaterial().clone())
  edge.castShadow = enableSceneShadows()
  edge.renderOrder = 0
  return edge
}

/** Rounded-rect path matching card stock, optionally inset/outset. */
function roundedCardPath(pad = 0) {
  const w = CARD_SIZE.width + pad * 2
  const h = CARD_SIZE.height + pad * 2
  const r = Math.min(CORNER_RADIUS + pad * 0.35, w / 2 - 1e-6, h / 2 - 1e-6)
  const hw = w / 2
  const hh = h / 2
  const shape = new THREE.Shape()
  shape.moveTo(-hw + r, -hh)
  shape.lineTo(hw - r, -hh)
  shape.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false)
  shape.lineTo(hw, hh - r)
  shape.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false)
  shape.lineTo(-hw + r, hh)
  shape.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false)
  shape.lineTo(-hw, -hh + r)
  shape.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false)
  return shape
}

/** Gold rim ring geometry (outer pad, stroke width). */
function createWinRingGeometry(outerPad, stroke) {
  const frame = roundedCardPath(outerPad)
  const hole = roundedCardPath(outerPad - stroke)
  hole.holes = []
  frame.holes.push(hole)
  const geo = new THREE.ShapeGeometry(frame, 16)
  geo.rotateX(-Math.PI / 2)
  return geo
}

/**
 * Gold rim + soft glow for category-defining showdown cards
 * (sits just above the face).
 */
function createWinOutline() {
  const group = new THREE.Group()
  group.name = 'winOutline'
  group.visible = false
  group.position.y = CARD_THICKNESS / 2 + 0.00035

  const rim = new THREE.Mesh(
    createWinRingGeometry(0.0045, 0.0032),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color('#e6c35a'),
      toneMapped: false,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  )
  rim.renderOrder = 4
  rim.name = 'winOutlineRim'

  // Wider, softer ring — additive so it reads as a gold bloom on the felt.
  const glow = new THREE.Mesh(
    createWinRingGeometry(0.012, 0.009),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffd56a'),
      toneMapped: false,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  )
  glow.position.y = -0.00012
  glow.renderOrder = 3
  glow.name = 'winOutlineGlow'

  group.add(glow, rim)
  return group
}

/**
 * A card lying flat on the table. Rotate the returned holder around y to aim
 * its top edge; `userData.flip.rotation.z` is π while face down, 0 face up.
 * Each card owns bendable geometry so 咪牌 can curl a corner without affecting peers.
 */
export function createCard() {
  const holder = new THREE.Group()
  const flip = new THREE.Group()
  flip.rotation.z = Math.PI

  const halfT = CARD_THICKNESS / 2
  const frontGeo = createBendableCardGeometry()
  const backGeo = createBendableCardGeometry()
  const front = new THREE.Mesh(frontGeo, createCardMaterial())
  front.rotation.x = -Math.PI / 2
  front.position.y = halfT

  // Per-card back clone so fold opacity doesn't tint every facedown card.
  const back = new THREE.Mesh(backGeo, getBackMaterial().clone())
  back.rotation.x = Math.PI / 2
  back.position.y = -halfT

  const edge = createCardEdge()
  const winOutline = createWinOutline()
  // Avoid depth flicker where the two faces meet the rim.
  front.renderOrder = 1
  back.renderOrder = 1
  front.material.polygonOffset = true
  front.material.polygonOffsetFactor = -1
  front.material.polygonOffsetUnits = -1
  back.material.polygonOffset = true
  back.material.polygonOffsetFactor = -1
  back.material.polygonOffsetUnits = -1

  const shadows = enableSceneShadows()
  front.castShadow = shadows
  back.castShadow = shadows
  flip.add(edge, front, back, winOutline)
  holder.add(flip)
  holder.userData = {
    flip,
    front,
    back,
    edge,
    winOutline,
    code: null,
    faceUp: false,
    landed: false,
    bend: 0,
    bendable: true,
    /** 'simple' = board big-rank art; 'classic' = original pip deck (holes / labs). */
    faceStyle: 'classic',
  }
  return holder
}

/**
 * Paint a known face on the card.
 * Board cards set `userData.faceStyle = 'simple'`; hole cards keep `'classic'`.
 */
export function setCardFace(card, code) {
  const { material } = card.userData.front
  const style = card.userData.faceStyle === 'simple' ? 'simple' : 'classic'
  material.map = getFaceTexture(code, style)
  material.emissiveMap = material.map
  material.needsUpdate = true
  card.userData.code = code
}

/** Fade a card (both faces). Used for the centre muck pile. */
export function setCardOpacity(card, opacity) {
  const o = THREE.MathUtils.clamp(opacity, 0, 1)
  for (const mesh of [card.userData.front, card.userData.back, card.userData.edge]) {
    if (!mesh) continue
    const mat = mesh.material
    mat.transparent = o < 0.999
    mat.opacity = o
    mat.depthWrite = o > 0.85
    mat.needsUpdate = true
  }
}

/** Unused showdown cards fade so the made hand stays readable. */
const SHOWDOWN_DIM_OPACITY = 0.18

function resetCardFaceTint(card) {
  for (const mesh of [card.userData.front, card.userData.back]) {
    const mat = mesh?.material
    if (!mat) continue
    mat.emissive?.setRGB(CARD_SELF_LIGHT, CARD_SELF_LIGHT, CARD_SELF_LIGHT)
    mat.color?.setRGB(CARD_LIT_SHARE, CARD_LIT_SHARE, CARD_LIT_SHARE)
    mat.needsUpdate = true
  }
}

function setWinOutlineVisible(card, on) {
  const outline = card.userData.winOutline
  if (!outline) return
  card.userData.winOutlineOn = Boolean(on)
  const bending = Math.abs(card.userData.bend || 0) >= 0.02
  outline.visible = card.userData.winOutlineOn && !bending
}

/**
 * Showdown emphasis:
 * - `win` — solid + gold rim (pair / two-pair / high card / … defining cards)
 * - `hand` — solid, no rim (kickers inside the best five)
 * - `dim` — fade unused cards
 * - null — reset
 */
export function setCardHighlight(card, mode) {
  resetCardFaceTint(card)
  setCardOpacity(card, mode === 'dim' ? SHOWDOWN_DIM_OPACITY : 1)
  setWinOutlineVisible(card, mode === 'win')
}

export function disposeCard(card) {
  card.userData.front.material.dispose()
  card.userData.back?.material.dispose()
  card.userData.edge?.material.dispose()
  card.userData.front.geometry?.dispose()
  card.userData.back?.geometry?.dispose()
  card.userData.edge?.geometry?.dispose()
  const outline = card.userData.winOutline
  if (outline) {
    outline.traverse((obj) => {
      obj.geometry?.dispose?.()
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose?.())
      else obj.material?.dispose?.()
    })
  }
}
