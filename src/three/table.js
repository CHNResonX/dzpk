import * as THREE from 'three'
import { drawSuit } from './suitShapes.js'

/**
 * Stadium (racetrack) table: straight long sides + semicircle ends.
 * `dealerNotch` is how far the dealer-side scoop cuts inward.
 */
/** Tuned in seat-layout lab → poseLab/saved-seat-layout.json */
export const TABLE = { a: 1.95, b: 1.05, height: 0.7, rail: 0.17, dealerNotch: 0.32 }

/** Inset from felt edge + stroke width for the gold betting ring. */
export const BETTING_LINE = { margin: 0.22, band: 0.008 }

/**
 * Dealer scoop on shape +Y. Two cubics leave the straight rail horizontally
 * and meet at the bottom with a horizontal tangent, so the cut is a round U.
 */
function notchMetrics(a, b, notch) {
  const straight = Math.max(0.05, a - b)
  const depth = Math.min(Math.max(notch, 0.05), b * 0.36, straight * 0.5)
  // Span the whole dealer straight edge; depth stays the same, only the bay gets wider.
  const half = straight
  return { straight, depth, half, hx: half * 0.55, kx: half * 0.42 }
}

function appendStadium(path, a, b, notch) {
  const { straight, depth, half, hx, kx } = notchMetrics(a, b, notch)
  const yTop = b
  const yDeep = b - depth
  path.moveTo(-straight, -b)
  path.lineTo(straight, -b)
  path.absarc(straight, 0, b, -Math.PI / 2, Math.PI / 2, false)
  path.lineTo(half, yTop)
  path.bezierCurveTo(half - hx, yTop, kx, yDeep, 0, yDeep)
  path.bezierCurveTo(-kx, yDeep, -(half - hx), yTop, -half, yTop)
  path.lineTo(-straight, yTop)
  path.absarc(-straight, 0, b, Math.PI / 2, (Math.PI * 3) / 2, false)
}

/** Distance from origin to the felt edge along a horizontal direction. */
export function tableEdgeDistance(dirX, dirZ) {
  const len = Math.hypot(dirX, dirZ) || 1
  const dx = dirX / len
  const dz = dirZ / len
  const pts = feltOutline()
  let best = TABLE.a
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    const sx = b.x - a.x
    const sz = b.z - a.z
    const det = dx * sz - dz * sx
    if (Math.abs(det) < 1e-9) continue
    const t = (a.x * sz - a.z * sx) / det
    const u = (a.x * dz - a.z * dx) / det
    if (t > 0.05 && u >= -0.001 && u <= 1.001 && t < best) best = t
  }
  return best
}

/** Sample stadium outline in world XZ (dealer scoop on −Z). */
function sampleOutline(a, b, notch, capSteps = 28, curveSteps = 18) {
  const { straight, depth, half, hx, kx } = notchMetrics(a, b, notch)
  const pts = []
  const add = (x, y) => {
    const z = -y
    const last = pts[pts.length - 1]
    if (last && Math.hypot(last.x - x, last.z - z) < 1e-4) return
    pts.push({ x, z })
  }
  const cubic = (p0, p1, p2, p3, steps) => {
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const u = 1 - t
      const c0 = u * u * u
      const c1 = 3 * u * u * t
      const c2 = 3 * u * t * t
      const c3 = t * t * t
      add(
        c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x,
        c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y,
      )
    }
  }
  add(-straight, -b)
  add(straight, -b)
  for (let i = 1; i <= capSteps; i++) {
    const t = -Math.PI / 2 + (Math.PI * i) / capSteps
    add(straight + Math.cos(t) * b, Math.sin(t) * b)
  }
  const yDeep = b - depth
  add(half, b)
  cubic({ x: half, y: b }, { x: half - hx, y: b }, { x: kx, y: yDeep }, { x: 0, y: yDeep }, curveSteps)
  cubic({ x: 0, y: yDeep }, { x: -kx, y: yDeep }, { x: -(half - hx), y: b }, { x: -half, y: b }, curveSteps)
  add(-straight, b)
  for (let i = 1; i <= capSteps; i++) {
    const t = Math.PI / 2 + (Math.PI * i) / capSteps
    add(-straight + Math.cos(t) * b, Math.sin(t) * b)
  }
  return pts
}

function bettingLineMetrics() {
  const { a, b, dealerNotch } = TABLE
  const { margin } = BETTING_LINE
  const ia = a - margin
  const ib = b - margin
  const { depth: tableDepth } = notchMetrics(a, b, dealerNotch)
  const notch = Math.min(tableDepth, ib * 0.5, Math.max(0.05, ia - ib) * 0.5)
  return { ia, ib, notch }
}

let feltOutlineCache = null
function feltOutline() {
  if (!feltOutlineCache) {
    const { a, b, dealerNotch } = TABLE
    feltOutlineCache = sampleOutline(a, b, dealerNotch)
  }
  return feltOutlineCache
}

let bettingOutlineCache = null
/** Outer edge of the gold betting ring (world XZ). */
export function getBettingLineOutline() {
  if (!bettingOutlineCache) {
    const { ia, ib, notch } = bettingLineMetrics()
    bettingOutlineCache = sampleOutline(ia, ib, notch, 36, 22)
  }
  return bettingOutlineCache
}

export function getFeltOutline() {
  return feltOutline()
}

/** Drop outline caches after mutating `TABLE` / `BETTING_LINE` (layout lab). */
export function invalidateTableCaches() {
  feltOutlineCache = null
  bettingOutlineCache = null
}

/**
 * Shape XY → table XZ after rotation.x = -π/2: (x,y) → (x, −y).
 * Dealer sits at world −Z ⇒ shape +Y.
 */
function stadiumShape(a, b, notch = TABLE.dealerNotch) {
  const shape = new THREE.Shape()
  appendStadium(shape, a, b, notch)
  return shape
}

function stadiumPath(a, b, notch = TABLE.dealerNotch) {
  const path = new THREE.Path()
  appendStadium(path, a, b, notch)
  return path
}

function createFeltTexture() {
  const width = 2048
  const height = Math.round((width * TABLE.b) / TABLE.a)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  // Light blue felt with a gentle edge falloff so the table stays readable.
  const glow = ctx.createRadialGradient(width / 2, height / 2, 60, width / 2, height / 2, width * 0.58)
  glow.addColorStop(0, '#4385a5')
  glow.addColorStop(0.45, '#2c6b8a')
  glow.addColorStop(1, '#1b4964')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  // Fine cloth grain.
  for (let i = 0; i < 42000; i++) {
    const n = Math.random()
    ctx.fillStyle = n > 0.55 ? `rgba(255,255,255,${n * 0.035})` : `rgba(0,0,0,${(1 - n) * 0.07})`
    ctx.fillRect(Math.random() * width, Math.random() * height, 1 + (n > 0.8 ? 1 : 0), 1)
  }
  // Soft weave streaks.
  ctx.globalAlpha = 0.04
  for (let y = 0; y < height; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? '#ffffff' : '#000000'
    ctx.fillRect(0, y, width, 1)
  }
  ctx.globalAlpha = 1

  // Decrations sit in UV space matching ShapeGeometry.
  const { a, b } = TABLE
  const X = (x) => (x / (2 * a) + 0.5) * width
  const Y = (y) => (0.5 - y / (2 * b)) * height
  ctx.fillStyle = 'rgba(238, 219, 174, 0.7)'
  const suits = ['s', 'h', 'c', 'd']
  suits.forEach((suit, i) => drawSuit(ctx, suit, X((i - 1.5) * 0.12), Y(-0.28), 30))
  ctx.font = '600 52px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.fillStyle = 'rgba(238, 219, 174, 0.76)'
  ctx.fillText('德州扑克 · 练习桌', X(0), Y(-0.42))

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  texture.repeat.set(1 / (TABLE.a * 2), 1 / (TABLE.b * 2))
  texture.offset.set(0.5, 0.5)
  return texture
}

/** Procedural padded-leather map for the rail / skirt. */
function createLeatherTextures(baseHex = '#4a2a24') {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = baseHex
  ctx.fillRect(0, 0, size, size)

  for (let i = 0; i < 28000; i++) {
    const x = Math.random() * size
    const y = Math.random() * size
    const light = Math.random() > 0.5
    ctx.fillStyle = light
      ? `rgba(255,230,200,${0.015 + Math.random() * 0.04})`
      : `rgba(20,8,4,${0.03 + Math.random() * 0.07})`
    ctx.beginPath()
    ctx.ellipse(x, y, 0.6 + Math.random() * 2.2, 0.4 + Math.random() * 1.4, Math.random() * Math.PI, 0, Math.PI * 2)
    ctx.fill()
  }
  // Soft pore clusters.
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * size
    const y = Math.random() * size
    ctx.fillStyle = `rgba(0,0,0,${0.08 + Math.random() * 0.12})`
    ctx.beginPath()
    ctx.arc(x, y, 0.4 + Math.random() * 0.9, 0, Math.PI * 2)
    ctx.fill()
  }

  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.repeat.set(6, 2)
  map.anisotropy = 8

  // Roughness variation from the same canvas (desaturated).
  const roughCanvas = document.createElement('canvas')
  roughCanvas.width = size
  roughCanvas.height = size
  const rctx = roughCanvas.getContext('2d')
  rctx.drawImage(canvas, 0, 0)
  const img = rctx.getImageData(0, 0, size, size)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = (img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3
    const g = Math.min(255, Math.max(40, v * 0.9 + 30))
    img.data[i] = img.data[i + 1] = img.data[i + 2] = g
  }
  rctx.putImageData(img, 0, 0)
  const roughnessMap = new THREE.CanvasTexture(roughCanvas)
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping
  roughnessMap.repeat.copy(map.repeat)

  return { map, roughnessMap }
}

function createLeatherMaterial(colorHex = 0x5a322c) {
  const { map, roughnessMap } = createLeatherTextures(
    `#${colorHex.toString(16).padStart(6, '0')}`,
  )
  return new THREE.MeshStandardMaterial({
    color: colorHex,
    map,
    roughnessMap,
    roughness: 0.78,
    metalness: 0.02,
  })
}

/**
 * Flat gold betting ring: same stadium+scoop as the felt, inset by a constant margin.
 * Absolute notch depth is preserved so the U stays parallel to the rail from above.
 */
function createBettingLine(height) {
  const { band } = BETTING_LINE
  const { ia, ib, notch } = bettingLineMetrics()
  const ring = stadiumShape(ia, ib, notch)
  ring.holes.push(stadiumPath(ia - band, ib - band, Math.min(notch, (ib - band) * 0.5)))
  const mesh = new THREE.Mesh(
    new THREE.ShapeGeometry(ring, 96),
    new THREE.MeshBasicMaterial({
      color: 0xe6a957,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  )
  mesh.rotation.x = -Math.PI / 2
  // Barely above felt — must stay under hole-card centres (CARD_Y ≈ height+0.004).
  mesh.position.y = height + 0.0004
  mesh.renderOrder = 1
  return mesh
}

/**
 * Padded rail cross-section. Extrude + dual-end bevel;
 * crown ≈ height + yOffset + depth + 2×bevelThickness.
 */
export const RAIL_PROFILE = {
  depth: 0.02,
  bevelThickness: 0.006,
  bevelSize: 0.01,
  bevelSegments: 4,
  /** Extrude origin relative to felt Y (world). */
  yOffset: -0.008,
  /** Light gray padded rail and table skirt. */
  color: 0xc8c9ca,
  skirtColor: 0xc8c9ca,
  /** Thin leather fascia under the cushion (m). 0 = none. */
  skirtDepth: 0.055,
  skirtThickness: 0.045,
}

/** Central metal column + floor plate under the stadium. */
export const PEDESTAL = {
  topR: 0.32,
  botR: 0.4,
  baseTopR: 0.62,
  baseBotR: 0.6,
  baseH: 0.1,
}

/**
 * Cup-well look (read by createRailCupWells). Tuned in table lab.
 * Mouth disc + open cylinder fake a recess without CSG into the rail.
 */
export const CUP_WELL = {
  enabled: true,
  /** Recess depth — must read clearly below the leather crown. */
  depth: 0.09,
  mouthR: 0.056,
  wallTopR: 0.052,
  wallBotR: 0.042,
  lipTube: 0.007,
  /** Fraction of TABLE.rail outward from felt edge (0.5 ≈ mid-rail). */
  railInset: 0.46,
}

/** World Y of the rail cushion top (cup-well lip sits here). */
export function railCrownY(height = TABLE.height) {
  const { depth, bevelThickness, yOffset } = RAIL_PROFILE
  return height + yOffset + depth + 2 * bevelThickness
}

/** World Y where the rail underside meets the pedestal. */
export function railUndersideY(height = TABLE.height) {
  return height + RAIL_PROFILE.yOffset
}

/**
 * Punch cup-well circles into a stadium Shape.
 * Shape XY maps to world XZ via rotation.x=-π/2: (x,y)→(x,-y) so y_shape = -z_world.
 */
function addCupHolesToShape(shape, cupHoles, radius) {
  if (!cupHoles?.length || !(radius > 0)) return
  for (const p of cupHoles) {
    const hole = new THREE.Path()
    hole.absarc(p.x, -p.z, radius, 0, Math.PI * 2, true)
    shape.holes.push(hole)
  }
}

/**
 * @param {{ cupHoles?: Array<{ x: number, z: number }> }} [options]
 * `cupHoles` — world XZ anchors from getCupWellAnchors(); cuts open the leather rail/skirt.
 */
export function createTable(options = {}) {
  const group = new THREE.Group()
  const { a, b, height, rail } = TABLE
  const curveSegments = 64
  const {
    depth,
    bevelThickness,
    bevelSize,
    bevelSegments,
    yOffset,
    color: railColor,
    skirtColor,
    skirtDepth = 0.055,
    skirtThickness = 0.045,
  } = RAIL_PROFILE

  const leather = createLeatherMaterial(railColor ?? 0x5c342e)
  const cupHoles = options.cupHoles || []
  // Cut slightly larger than the brass mouth so the insert sleeve is visible.
  const holeR = Math.max(0.04, (CUP_WELL.mouthR ?? 0.056) + (CUP_WELL.lipTube ?? 0.007) * 0.5)

  const felt = new THREE.Mesh(
    new THREE.ShapeGeometry(stadiumShape(a, b), curveSegments),
    new THREE.MeshStandardMaterial({ map: createFeltTexture(), roughness: 0.9, metalness: 0 }),
  )
  felt.rotation.x = -Math.PI / 2
  felt.position.y = height
  felt.receiveShadow = true
  group.add(felt)

  group.add(createBettingLine(height))

  const railShape = stadiumShape(a + rail, b + rail)
  railShape.holes.push(stadiumPath(a, b))
  addCupHolesToShape(railShape, cupHoles, holeR)
  const railMesh = new THREE.Mesh(
    new THREE.ExtrudeGeometry(railShape, {
      depth,
      bevelEnabled: true,
      bevelThickness,
      bevelSize,
      bevelSegments,
      curveSegments,
    }),
    leather,
  )
  railMesh.rotation.x = -Math.PI / 2
  railMesh.position.y = height + yOffset
  railMesh.castShadow = true
  railMesh.receiveShadow = true
  group.add(railMesh)

  // Thin leather-wrapped fascia under the cushion (reads as padded skirt, not thick wood).
  if (skirtDepth > 0.01 && skirtThickness > 0.01) {
    const outer = a + rail
    const inner = Math.max(a + rail - skirtThickness, a + 0.02)
    const skirtShape = stadiumShape(outer, b + rail)
    skirtShape.holes.push(stadiumPath(inner, b + rail - skirtThickness))
    addCupHolesToShape(skirtShape, cupHoles, holeR)
    const skirt = new THREE.Mesh(
      new THREE.ExtrudeGeometry(skirtShape, {
        depth: skirtDepth,
        bevelEnabled: false,
        curveSegments,
      }),
      createLeatherMaterial(skirtColor ?? 0x777777),
    )
    skirt.rotation.x = -Math.PI / 2
    skirt.position.y = height + yOffset - skirtDepth
    skirt.castShadow = true
    skirt.receiveShadow = true
    group.add(skirt)
  }

  // Pedestal meets the leather skirt / rail underside.
  const railBottom = Math.max(0.05, height + yOffset - Math.max(0, skirtDepth))
  const metal = new THREE.MeshStandardMaterial({ color: 0x1c1d21, roughness: 0.3, metalness: 0.85 })
  const pedH = Math.max(0.05, railBottom)
  const pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(PEDESTAL.topR, PEDESTAL.botR, pedH, 32),
    metal,
  )
  pedestal.position.y = pedH / 2
  pedestal.castShadow = true
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(PEDESTAL.baseTopR, PEDESTAL.baseBotR, PEDESTAL.baseH, 48),
    metal,
  )
  base.position.y = PEDESTAL.baseH / 2
  base.receiveShadow = true
  group.add(pedestal, base)

  return group
}
