import * as THREE from 'three'
import { RED_SUITS } from '../../shared/cards.js'
import { drawSuit } from './suitShapes.js'

/** Bridge-size proportions (narrower / taller than poker-size). */
export const CARD_SIZE = { width: 0.074, height: 0.118 }

const TEXTURE_WIDTH = 576
const TEXTURE_HEIGHT = 896
const CORNER_RADIUS = 0.008
// How much of a card's brightness comes from its own art versus the scene lights.
const CARD_SELF_LIGHT = 0.55
const CARD_LIT_SHARE = 0.55
/** Card art is laid out in these units and scaled up to the texture size. */
const LAYOUT = { width: 288, height: 448 }
/** Classic playing-card index — serif, no outline blob. */
const RANK_FONT_STACK = "Palatino Linotype, Palatino, 'Book Antiqua', Georgia, serif"
const geometry = roundedCardGeometry()
const faceTextures = new Map()
let backMaterial = null
let anisotropy = 1

/**
 * Standard pip grids in layout space (origin = card centre).
 * y+ is toward the top index; rotated 180° for the lower half.
 */
const PIP_LAYOUTS = {
  A: [[0, 0]],
  2: [
    [0, 118],
    [0, -118],
  ],
  3: [
    [0, 118],
    [0, 0],
    [0, -118],
  ],
  4: [
    [-52, 100],
    [52, 100],
    [-52, -100],
    [52, -100],
  ],
  5: [
    [-52, 100],
    [52, 100],
    [0, 0],
    [-52, -100],
    [52, -100],
  ],
  6: [
    [-52, 110],
    [52, 110],
    [-52, 0],
    [52, 0],
    [-52, -110],
    [52, -110],
  ],
  7: [
    [-52, 110],
    [52, 110],
    [0, 55],
    [-52, 0],
    [52, 0],
    [-52, -110],
    [52, -110],
  ],
  8: [
    [-52, 118],
    [52, 118],
    [-52, 40],
    [52, 40],
    [-52, -40],
    [52, -40],
    [-52, -118],
    [52, -118],
  ],
  9: [
    [-52, 118],
    [52, 118],
    [-52, 40],
    [52, 40],
    [0, 0],
    [-52, -40],
    [52, -40],
    [-52, -118],
    [52, -118],
  ],
  T: [
    [-52, 122],
    [52, 122],
    [0, 78],
    [-52, 40],
    [52, 40],
    [-52, -40],
    [52, -40],
    [0, -78],
    [-52, -122],
    [52, -122],
  ],
}

/** Real rounded corners in the mesh, so edges get multisampled instead of alpha-cut. */
function roundedCardGeometry() {
  const { width: w, height: h } = CARD_SIZE
  const r = CORNER_RADIUS
  const shape = new THREE.Shape()
  shape.moveTo(-w / 2 + r, -h / 2)
  shape.lineTo(w / 2 - r, -h / 2)
  shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r)
  shape.lineTo(w / 2, h / 2 - r)
  shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2)
  shape.lineTo(-w / 2 + r, h / 2)
  shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r)
  shape.lineTo(-w / 2, -h / 2 + r)
  shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2)

  const geo = new THREE.ShapeGeometry(shape, 8)
  const pos = geo.attributes.position
  const uv = geo.attributes.uv
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5)
  }
  return geo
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
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT)
  const radius = (CORNER_RADIUS / CARD_SIZE.width) * TEXTURE_WIDTH
  ctx.beginPath()
  ctx.roundRect(6, 6, TEXTURE_WIDTH - 12, TEXTURE_HEIGHT - 12, radius - 4)
  ctx.lineWidth = 5
  ctx.strokeStyle = stroke
  ctx.stroke()
  ctx.scale(TEXTURE_WIDTH / LAYOUT.width, TEXTURE_HEIGHT / LAYOUT.height)
}

/** Corner index: rank stacked over a small suit, flush-left like a real deck. */
function drawCornerIndex(ctx, label, suit, ink) {
  const x = 42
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

function getFaceTexture(code) {
  if (faceTextures.has(code)) return faceTextures.get(code)

  const [rank, suit] = code
  const label = rank === 'T' ? '10' : rank
  const ink = RED_SUITS.has(suit) ? '#c41e3a' : '#1a1a1e'
  const { canvas, ctx } = createCanvas()
  paintCardBase(ctx, '#fffef9', '#c8c0b0')

  drawCornerIndex(ctx, label, suit, ink)
  ctx.save()
  ctx.translate(LAYOUT.width, LAYOUT.height)
  ctx.rotate(Math.PI)
  drawCornerIndex(ctx, label, suit, ink)
  ctx.restore()

  drawPips(ctx, rank, suit, ink)

  const texture = toTexture(canvas)
  faceTextures.set(code, texture)
  return texture
}

function getBackMaterial() {
  if (backMaterial) return backMaterial

  const { canvas, ctx } = createCanvas()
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

  backMaterial = createCardMaterial(toTexture(canvas))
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

/**
 * A card lying flat on the table. Rotate the returned holder around y to aim
 * its top edge; `userData.flip.rotation.z` is π while face down, 0 face up.
 */
export function createCard() {
  const holder = new THREE.Group()
  const flip = new THREE.Group()
  flip.rotation.z = Math.PI

  const front = new THREE.Mesh(geometry, createCardMaterial())
  front.rotation.x = -Math.PI / 2
  front.position.y = 0.0012

  // Per-card back clone so fold opacity doesn't tint every facedown card.
  const back = new THREE.Mesh(geometry, getBackMaterial().clone())
  back.rotation.x = Math.PI / 2
  back.position.y = -0.0012

  front.castShadow = true
  back.castShadow = true
  flip.add(front, back)
  holder.add(flip)
  holder.userData = { flip, front, back, code: null, faceUp: false, landed: false }
  return holder
}

export function setCardFace(card, code) {
  const { material } = card.userData.front
  material.map = getFaceTexture(code)
  material.emissiveMap = material.map
  material.needsUpdate = true
  card.userData.code = code
}

/** Fade a card (both faces). Used for the centre muck pile. */
export function setCardOpacity(card, opacity) {
  const o = THREE.MathUtils.clamp(opacity, 0, 1)
  for (const mesh of [card.userData.front, card.userData.back]) {
    if (!mesh) continue
    const mat = mesh.material
    mat.transparent = o < 0.999
    mat.opacity = o
    mat.depthWrite = o > 0.85
    mat.needsUpdate = true
  }
}

export function disposeCard(card) {
  card.userData.front.material.dispose()
  card.userData.back?.material.dispose()
}
