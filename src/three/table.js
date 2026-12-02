import * as THREE from 'three'
import { drawSuit } from './suitShapes.js'

/**
 * Stadium (racetrack) table: straight long sides + semicircle ends.
 * `dealerNotch` is how far the dealer-side scoop cuts inward.
 */
export const TABLE = { a: 2.05, b: 1.05, height: 0.78, rail: 0.2, dealerNotch: 0.28 }

/** Inset from felt edge + stroke width for the gold betting ring. */
export const BETTING_LINE = { margin: 0.28, band: 0.012 }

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

  const glow = ctx.createRadialGradient(width / 2, height / 2, 80, width / 2, height / 2, width / 2)
  glow.addColorStop(0, '#16704a')
  glow.addColorStop(1, '#0a3d27')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  for (let i = 0; i < 26000; i++) {
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.random() * 0.08})`
    ctx.fillRect(Math.random() * width, Math.random() * height, 2, 2)
  }

  // Decoration sit in UV space matching ShapeGeometry.
  const { a, b } = TABLE
  const X = (x) => (x / (2 * a) + 0.5) * width
  const Y = (y) => (0.5 - y / (2 * b)) * height
  ctx.fillStyle = 'rgba(232, 200, 120, 0.22)'
  const suits = ['s', 'h', 'c', 'd']
  suits.forEach((suit, i) => drawSuit(ctx, suit, X((i - 1.5) * 0.12), Y(-0.28), 26))
  ctx.font = '600 52px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('德州扑克 · 练习桌', X(0), Y(-0.42))

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  texture.repeat.set(1 / (TABLE.a * 2), 1 / (TABLE.b * 2))
  texture.offset.set(0.5, 0.5)
  return texture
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
      color: 0xf0d070,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = height + 0.0025
  mesh.renderOrder = 2
  return mesh
}

export function createTable() {
  const group = new THREE.Group()
  const { a, b, height, rail } = TABLE
  const curveSegments = 64

  const felt = new THREE.Mesh(
    new THREE.ShapeGeometry(stadiumShape(a, b), curveSegments),
    new THREE.MeshStandardMaterial({ map: createFeltTexture(), roughness: 0.92 }),
  )
  felt.rotation.x = -Math.PI / 2
  felt.position.y = height
  felt.receiveShadow = true
  group.add(felt)

  group.add(createBettingLine(height))

  const railShape = stadiumShape(a + rail, b + rail)
  railShape.holes.push(stadiumPath(a, b))
  const railMesh = new THREE.Mesh(
    new THREE.ExtrudeGeometry(railShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelSegments: 5,
      curveSegments,
    }),
    new THREE.MeshStandardMaterial({ color: 0x2a1812, roughness: 0.38, metalness: 0.05 }),
  )
  railMesh.rotation.x = -Math.PI / 2
  railMesh.position.y = height - 0.03
  railMesh.castShadow = true
  railMesh.receiveShadow = true
  group.add(railMesh)

  // Wood fascia under the padded rail only — flush with the rail outer edge,
  // no raised lip beyond/above the cushion.
  const woodMaterial = new THREE.MeshStandardMaterial({ color: 0x3b2417, roughness: 0.55 })
  const apronOuter = a + rail
  const apronInner = a + rail - 0.06
  const apronShape = stadiumShape(apronOuter, b + rail)
  apronShape.holes.push(stadiumPath(apronInner, b + rail - 0.06))
  const apron = new THREE.Mesh(
    new THREE.ExtrudeGeometry(apronShape, {
      depth: 0.14,
      bevelEnabled: false,
      curveSegments,
    }),
    woodMaterial,
  )
  apron.rotation.x = -Math.PI / 2
  // Extrude goes up in world Y; start at underside so the band fills under the rail.
  apron.position.y = height - 0.16
  apron.castShadow = true
  group.add(apron)

  const underside = new THREE.Mesh(
    new THREE.ShapeGeometry(stadiumShape(apronOuter, b + rail), curveSegments),
    woodMaterial,
  )
  underside.rotation.x = Math.PI / 2
  underside.position.y = height - 0.16
  group.add(underside)

  const metal = new THREE.MeshStandardMaterial({ color: 0x1c1d21, roughness: 0.3, metalness: 0.85 })
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, height - 0.16, 32), metal)
  pedestal.position.y = (height - 0.16) / 2
  pedestal.castShadow = true
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.8, 0.05, 48), metal)
  base.position.y = 0.025
  base.receiveShadow = true
  group.add(pedestal, base)

  return group
}
