import * as THREE from 'three'
import {
  DEFAULT_PLAQUE_VALUE,
  MIN_CHIP_VALUE,
  ROUND_CHIP_VALUES,
  formatChipValue,
  normalizePlaqueValue,
} from '../../shared/chips.js'
import { chipAnisotropy, enableSceneShadows } from './graphicsQuality.js'

export { MIN_CHIP_VALUE, DEFAULT_PLAQUE_VALUE as PLAQUE_VALUE, formatChipValue, normalizePlaqueValue }

export const CHIP = { radius: 0.026, height: 0.0058, recess: 0.0012, inner: 0.02 }
/** Single-denomination acrylic plaque — larger than round chips. */
export const PLAQUE = { width: 0.11, depth: 0.072, height: 0.011 }

/**
 * Casino-style color ladder (low → high), same idea as $1 white / $5 red / $25 green / $100 black / $500 purple.
 * Mapped onto our faces: 1K → 5K → 10K → 50K → 100K → plaque.
 */
const ROUND_COLORS = {
  1000: 0, // cream / white — lowest
  5000: 1, // red
  10000: 2, // blue
  50000: 3, // green
  100000: 4, // black
}

const ROUND_DENOMS = ROUND_CHIP_VALUES.map((value) => ({
  value,
  color: ROUND_COLORS[value] ?? 0,
}))

/** Always try to keep a few change chips on the tray when the stack allows. */
const SMALL_TRAY = [
  { value: 1000, prefer: 5, color: 0 },
  { value: 5000, prefer: 4, color: 1 },
]

/** Plaque face-cache key only — body is clear acrylic, not this swatch. */
const PLAQUE_COLOR = 5

const COLORS = [
  { body: 0xe8e0d0, rim: 0xe8789c }, // 1k cream
  { body: 0xe8789c, rim: 0xf2ebe0 }, // 5k pink
  { body: 0x1f5fa8, rim: 0xf2ebe0 }, // 10k blue
  { body: 0x1e7d45, rim: 0xf2ebe0 }, // 50k green
  { body: 0x1b1b1f, rim: 0xd4af37 }, // 100k black / gold
  { body: 0xe8eef2, rim: 0xc0c8d0 }, // plaque acrylic (neutral, unused for body)
]

const MAX_PER_COLUMN = 10
const MAX_PLAQUE_PER_COLUMN = 6
const MAX_COLUMNS = 7

function createChipBodyGeometry() {
  const { radius: R, height: H, recess: D, inner: I } = CHIP
  const half = H / 2
  const points = [
    new THREE.Vector2(0, -half + D),
    new THREE.Vector2(I * 0.92, -half + D),
    new THREE.Vector2(I, -half + D * 0.35),
    new THREE.Vector2(I, -half),
    new THREE.Vector2(R, -half),
    new THREE.Vector2(R, half),
    new THREE.Vector2(I, half),
    new THREE.Vector2(I, half - D * 0.35),
    new THREE.Vector2(I * 0.92, half - D),
    new THREE.Vector2(0, half - D),
  ]
  return new THREE.LatheGeometry(points, 48)
}

const bodyGeometry = createChipBodyGeometry()
const wellGeometry = new THREE.CircleGeometry(CHIP.inner * 0.9, 36)
wellGeometry.rotateX(-Math.PI / 2)
const rimGeometry = new THREE.TorusGeometry(CHIP.inner + (CHIP.radius - CHIP.inner) * 0.35, CHIP.height * 0.16, 8, 40)
rimGeometry.rotateX(Math.PI / 2)
const edgeGeometry = new THREE.CylinderGeometry(
  CHIP.radius * 1.008,
  CHIP.radius * 1.008,
  CHIP.height * 0.55,
  36,
  1,
  true,
)
const pipGeometry = new THREE.BoxGeometry(CHIP.radius * 0.16, CHIP.height * 1.05, CHIP.radius * 0.07)

/** Rounded rectangle in XZ (extruded along Y for acrylic thickness). */
function roundedRectShape(width, depth, radius) {
  const hw = width / 2
  const hd = depth / 2
  const r = Math.min(radius, hw, hd)
  const shape = new THREE.Shape()
  shape.moveTo(-hw + r, -hd)
  shape.lineTo(hw - r, -hd)
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r)
  shape.lineTo(hw, hd - r)
  shape.quadraticCurveTo(hw, hd, hw - r, hd)
  shape.lineTo(-hw + r, hd)
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r)
  shape.lineTo(-hw, -hd + r)
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd)
  return shape
}

function makeRoundedPlateGeometry(width, depth, height, radius, { holeScale = 0 } = {}) {
  const shape = roundedRectShape(width, depth, radius)
  if (holeScale > 0 && holeScale < 1) {
    const hole = roundedRectShape(width * holeScale, depth * holeScale, radius * holeScale)
    shape.holes.push(hole)
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 10,
  })
  // Extrude is +Z → stand the plate on Y.
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, height / 2, 0)
  return geo
}

const PLAQUE_CORNER = 0.014
const plaqueBodyGeometry = makeRoundedPlateGeometry(PLAQUE.width, PLAQUE.depth, PLAQUE.height, PLAQUE_CORNER)
const plaqueRimGeometry = makeRoundedPlateGeometry(
  PLAQUE.width * 1.04,
  PLAQUE.depth * 1.04,
  PLAQUE.height * 0.55,
  PLAQUE_CORNER * 1.05,
  { holeScale: 0.88 },
)
const plaqueFaceGeometry = new THREE.PlaneGeometry(PLAQUE.width * 0.72, PLAQUE.depth * 0.62)
plaqueFaceGeometry.rotateX(-Math.PI / 2)

const bodyMaterials = COLORS.map(
  ({ body }) => new THREE.MeshStandardMaterial({ color: body, roughness: 0.42, metalness: 0.08 }),
)
const rimMaterials = COLORS.map(
  ({ rim }) => new THREE.MeshStandardMaterial({ color: rim, roughness: 0.35, metalness: 0.12 }),
)
const edgeMaterials = COLORS.map(
  ({ rim }) => new THREE.MeshStandardMaterial({ color: rim, roughness: 0.4, metalness: 0.05 }),
)

/** Clear acrylic slab — cool glass plate, not a coloured casino chip. */
const plaqueBodyMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xd8e4ec,
  metalness: 0.02,
  roughness: 0.08,
  transparent: true,
  opacity: 0.42,
  clearcoat: 1,
  clearcoatRoughness: 0.06,
  transmission: 0,
  side: THREE.DoubleSide,
  depthWrite: false,
})

/** Brushed aluminium frame around the acrylic. */
const plaqueRimMaterial = new THREE.MeshStandardMaterial({
  color: 0xb8c0c8,
  metalness: 0.82,
  roughness: 0.28,
})

const faceMaterialCache = new Map()

function createFaceMaterial(colorIndex, value, { plaque = false } = {}) {
  const key = `${plaque ? 'p' : 'c'}:${colorIndex}:${value}`
  if (faceMaterialCache.has(key)) return faceMaterialCache.get(key)

  const { body, rim } = COLORS[colorIndex % COLORS.length]
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')

  if (plaque) {
    // Frosted acrylic label plate: milky glass + silver frame (no purple fill).
    ctx.clearRect(0, 0, size, size)
    ctx.fillStyle = 'rgba(232, 240, 246, 0.55)'
    roundRect(ctx, 18, 28, size - 36, size - 56, 16)
    ctx.fill()
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)'
    roundRect(ctx, 32, 44, size - 64, size - 88, 12)
    ctx.fill()
    ctx.strokeStyle = 'rgba(160, 172, 184, 0.95)'
    ctx.lineWidth = 7
    roundRect(ctx, 24, 36, size - 48, size - 72, 14)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)'
    ctx.lineWidth = 2
    roundRect(ctx, 38, 50, size - 76, size - 100, 10)
    ctx.stroke()
  } else {
    const bg = new THREE.Color(body).multiplyScalar(0.78)
    ctx.fillStyle = `#${bg.getHexString()}`
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = `#${new THREE.Color(rim).getHexString()}`
    ctx.globalAlpha = 0.55
    ctx.lineWidth = 10
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size * 0.38, 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  const label = formatChipValue(value)
  // Cream + acrylic faces need dark ink; coloured faces use light ink.
  const darkInk = plaque || colorIndex === 0
  ctx.fillStyle = plaque ? '#1c2430' : darkInk ? '#1a1410' : '#f4efe6'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const fontSize = plaque
    ? label.length >= 4
      ? 58
      : label.length === 3
        ? 72
        : 88
    : label.length >= 4
      ? 72
      : label.length === 3
        ? 88
        : 108
  ctx.font = `700 ${fontSize}px "Avenir Next", "PingFang SC", "Helvetica Neue", sans-serif`
  ctx.fillText(label, size / 2, size / 2 + 4)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  const material = plaque
    ? new THREE.MeshStandardMaterial({
        map: texture,
        transparent: true,
        roughness: 0.4,
        metalness: 0.05,
        depthWrite: false,
      })
    : new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 0.5,
        metalness: 0.05,
      })
  faceMaterialCache.set(key, material)
  return material
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function pieceHeight(plaque) {
  return plaque ? PLAQUE.height : CHIP.height
}

function columnGap(plaque) {
  return plaque ? PLAQUE.width * 1.15 : CHIP.radius * 2.2
}

/**
 * Round-chip columns (bets / pot / rail loose).
 * 1) Reserve a few 1k + 5k for change when the stack is big enough.
 * 2) Break the rest with mid/large denoms; avoid a solitary top chip when smaller ones can cover it.
 */
export function planChipColumns(amount) {
  let left = Math.floor(Math.max(0, Math.floor(Number(amount) || 0)) / MIN_CHIP_VALUE) * MIN_CHIP_VALUE
  if (left <= 0) return []
  const columns = []
  const smallCols = []

  // Keep change chips on the tray (e.g. buy-in 100K → five 1K + four 5K + the rest).
  for (const slot of SMALL_TRAY) {
    if (left < slot.value) continue
    const take = Math.min(slot.prefer, Math.floor(left / slot.value))
    if (take <= 0) continue
    smallCols.push({ count: take, color: slot.color, value: slot.value, plaque: false })
    left -= take * slot.value
  }

  for (let di = 0; di < ROUND_DENOMS.length; di++) {
    const denom = ROUND_DENOMS[di]
    if (left < denom.value) continue
    // Small faces already reserved above — don't double-stack them here.
    if (denom.value <= 5000) continue
    let count = Math.floor(left / denom.value)
    const next = ROUND_DENOMS[di + 1]
    if (count === 1 && next && next.value > 5000 && left >= next.value * 3) continue
    left -= count * denom.value
    while (count > 0 && columns.length < MAX_COLUMNS) {
      const take = Math.min(count, MAX_PER_COLUMN)
      columns.push({ count: take, color: denom.color, value: denom.value, plaque: false })
      count -= take
    }
    if (columns.length >= MAX_COLUMNS) break
  }

  // Any leftover after mid/large → more 5k / 1k.
  for (const denom of [
    { value: 5000, color: 1 },
    { value: 1000, color: 0 },
  ]) {
    if (left < denom.value || columns.length + smallCols.length >= MAX_COLUMNS) continue
    let count = Math.floor(left / denom.value)
    left -= count * denom.value
    while (count > 0 && columns.length + smallCols.length < MAX_COLUMNS) {
      const take = Math.min(count, MAX_PER_COLUMN)
      smallCols.push({ count: take, color: denom.color, value: denom.value, plaque: false })
      count -= take
    }
  }

  // Large columns first, change chips on the side.
  return [...columns, ...smallCols].slice(0, MAX_COLUMNS)
}

/**
 * Rail stack: exchanged plaques + remaining loose rounds.
 * Plaques never appear just because the total is large.
 */
export function planStackColumns(stack, plaques = 0, plaqueValue = DEFAULT_PLAQUE_VALUE) {
  const unit = normalizePlaqueValue(plaqueValue)
  const plaqueCount = Math.max(0, Math.floor(Number(plaques) || 0))
  const reserved = plaqueCount * unit
  const loose = Math.max(0, Math.floor(Number(stack) || 0) - reserved)
  const columns = []

  let leftPlaques = plaqueCount
  while (leftPlaques > 0 && columns.length < MAX_COLUMNS) {
    const take = Math.min(leftPlaques, MAX_PLAQUE_PER_COLUMN)
    columns.push({ count: take, color: PLAQUE_COLOR, value: unit, plaque: true })
    leftPlaques -= take
  }

  const rounds = planChipColumns(loose)
  for (const col of rounds) {
    if (columns.length >= MAX_COLUMNS) break
    columns.push(col)
  }
  return columns
}

export function chipCount(amount) {
  const columns = planChipColumns(amount)
  const total = columns.reduce((sum, col) => sum + col.count, 0)
  return Math.min(8, Math.max(amount > 0 ? 1 : 0, total))
}

export function createChipStack() {
  const group = new THREE.Group()
  group.userData.key = ''
  group.userData.height = 0
  return group
}

function makeChip(colorIndex, value = MIN_CHIP_VALUE) {
  const index = colorIndex % COLORS.length
  const chip = new THREE.Group()
  const body = new THREE.Mesh(bodyGeometry, bodyMaterials[index])
  body.castShadow = enableSceneShadows()

  const face = createFaceMaterial(index, value)
  const topWell = new THREE.Mesh(wellGeometry, face)
  topWell.position.y = CHIP.height / 2 - CHIP.recess + 0.00015
  const bottomWell = new THREE.Mesh(wellGeometry, face)
  bottomWell.rotation.x = Math.PI
  bottomWell.position.y = -(CHIP.height / 2 - CHIP.recess + 0.00015)

  const edge = new THREE.Mesh(edgeGeometry, edgeMaterials[index])
  const topRim = new THREE.Mesh(rimGeometry, rimMaterials[index])
  topRim.position.y = CHIP.height * 0.32
  const bottomRim = topRim.clone()
  bottomRim.position.y = -CHIP.height * 0.32
  chip.add(body, topWell, bottomWell, edge, topRim, bottomRim)

  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2
    const pip = new THREE.Mesh(pipGeometry, rimMaterials[index])
    pip.position.set(Math.cos(angle) * CHIP.radius * 0.92, 0, Math.sin(angle) * CHIP.radius * 0.92)
    pip.rotation.y = -angle
    chip.add(pip)
  }
  chip.userData.pieceHeight = CHIP.height
  return chip
}

function makePlaque(value = DEFAULT_PLAQUE_VALUE) {
  const shadows = enableSceneShadows()
  const plaque = new THREE.Group()
  const body = new THREE.Mesh(plaqueBodyGeometry, plaqueBodyMaterial)
  body.castShadow = shadows
  body.receiveShadow = shadows
  body.renderOrder = 1

  const rim = new THREE.Mesh(plaqueRimGeometry, plaqueRimMaterial)
  rim.position.y = 0
  rim.castShadow = shadows

  const face = createFaceMaterial(PLAQUE_COLOR, value, { plaque: true })
  const topFace = new THREE.Mesh(plaqueFaceGeometry, face)
  topFace.position.y = PLAQUE.height / 2 + 0.00035
  topFace.renderOrder = 2
  const bottomFace = new THREE.Mesh(plaqueFaceGeometry, face)
  bottomFace.rotation.x = Math.PI
  bottomFace.position.y = -(PLAQUE.height / 2 + 0.00035)
  bottomFace.renderOrder = 2

  plaque.add(body, rim, topFace, bottomFace)
  plaque.userData.pieceHeight = PLAQUE.height
  return plaque
}

function makePiece(col) {
  return col.plaque ? makePlaque(col.value) : makeChip(col.color, col.value)
}

export function chipStackHeight(amount, _bigBlind = 20, { plaques = 0, plaqueValue = DEFAULT_PLAQUE_VALUE } = {}) {
  const columns =
    plaques > 0 ? planStackColumns(amount, plaques, plaqueValue) : planChipColumns(amount)
  if (!columns.length) return 0
  return Math.max(...columns.map((col) => pieceHeight(col.plaque) * col.count))
}

/** Half-extent of one column in the felt plane (round chip or plaque). */
function columnRadius(col) {
  return col?.plaque ? Math.max(PLAQUE.width, PLAQUE.depth) * 0.5 : CHIP.radius
}

/** Half-width / half-depth that must stay clear of a neighbouring column. */
function columnFootprint(col) {
  if (col?.plaque) return { rx: PLAQUE.width / 2, rz: PLAQUE.depth / 2 }
  return { rx: CHIP.radius, rz: CHIP.radius }
}

/** Push columns apart until their bodies no longer overlap. */
function separateColumns(places, columns) {
  const feet = columns.map(columnFootprint)
  const eps = 0.003
  for (let iter = 0; iter < 10; iter++) {
    for (let i = 0; i < places.length; i++) {
      for (let j = i + 1; j < places.length; j++) {
        const a = places[i]
        const b = places[j]
        const dx = b.x - a.x
        const dz = b.z - a.z
        const round = !columns[i].plaque && !columns[j].plaque
        if (round) {
          const need = feet[i].rx + feet[j].rx + eps
          const dist = Math.hypot(dx, dz)
          if (dist >= need) continue
          const gap = need - dist
          const ux = dist < 1e-6 ? 1 : dx / dist
          const uz = dist < 1e-6 ? 0 : dz / dist
          a.x -= ux * gap * 0.5
          a.z -= uz * gap * 0.5
          b.x += ux * gap * 0.5
          b.z += uz * gap * 0.5
          continue
        }
        const needX = feet[i].rx + feet[j].rx + eps
        const needZ = feet[i].rz + feet[j].rz + eps
        if (Math.abs(dx) >= needX || Math.abs(dz) >= needZ) continue
        const penX = needX - Math.abs(dx)
        const penZ = needZ - Math.abs(dz)
        if (penX <= penZ) {
          const s = dx >= 0 ? 1 : -1
          a.x -= s * penX * 0.5
          b.x += s * penX * 0.5
        } else {
          const s = dz >= 0 ? 1 : -1
          a.z -= s * penZ * 0.5
          b.z += s * penZ * 0.5
        }
      }
    }
  }
}

/**
 * Remaining chips: at most 2 rows, centred in the assigned slot box.
 * Columns are nudged off a grid, then pushed apart so stacks never interpenetrate.
 * The outer edge is shifted inward so bodies stay off the skirt.
 */
function clusterColumnXZ(columns, region, { rows: rowMode = 2, salt = 1 } = {}) {
  const n = columns.length
  const inset = Math.max(...columns.map((col) => columnRadius(col)))
  const ox = region?.offsetX || 0
  const oz = region?.offsetZ || 0
  const rows = n <= 1 ? 1 : rowMode === 1 ? 1 : Math.min(2, n)
  const perRow = Math.ceil(n / rows)
  const touchX = Math.max(...columns.map((col) => columnFootprint(col).rx * 2))
  const touchZ = Math.max(...columns.map((col) => columnFootprint(col).rz * 2))
  // Centres start a full body apart. Jitter may close that; separateColumns opens it again.
  const gapX = perRow <= 1 ? 0 : touchX
  const gapZ = rows <= 1 ? 0 : touchZ
  const places = columns.map((col, i) => {
    const r = Math.floor(i / perRow)
    const c = i % perRow
    const inRow = Math.min(perRow, n - r * perRow)
    const wobble = col.plaque ? 0.2 : 1
    const jx = (hashRand(i * 17 + salt * 3) - 0.5) * CHIP.radius * 0.45 * wobble
    const jz = (hashRand(i * 29 + salt * 5) - 0.5) * CHIP.radius * 0.35 * wobble
    const stagger = r === 1 ? gapX * 0.22 : 0
    return {
      x: ox + (c - (inRow - 1) / 2) * gapX + stagger + jx,
      z: oz + (r - (rows - 1) / 2) * gapZ + jz,
    }
  })
  separateColumns(places, columns)
  // maxCenterZ is the outermost local Z a round-chip centre may use.
  // Thicker plaques need to sit further in by the extra radius.
  const limit = Number(region?.maxCenterZ)
  if (Number.isFinite(limit)) {
    const outer = Math.max(...places.map((p) => p.z))
    const overflow = outer - (limit - Math.max(0, inset - CHIP.radius))
    if (overflow > 0) {
      for (const p of places) p.z -= overflow
    }
  }
  return places
}

/** Flat list of local poses for a column plan (used by tidy animation). */
export function columnLayoutPoses(columns, { cluster = false, region = null, rows = 2, salt = 1 } = {}) {
  if (!columns.length) return []
  const clustered = cluster ? clusterColumnXZ(columns, region, { rows, salt }) : null
  const gaps = columns.map((col) => columnGap(col.plaque))
  const xs = [0]
  for (let i = 1; i < columns.length; i++) {
    xs.push(xs[i - 1] + (gaps[i - 1] + gaps[i]) / 2)
  }
  const mid = xs[xs.length - 1] / 2
  const poses = []
  columns.forEach((col, columnIndex) => {
    const h = pieceHeight(col.plaque)
    const x = clustered ? clustered[columnIndex].x : xs[columnIndex] - mid
    const z0 = clustered ? clustered[columnIndex].z : 0
    for (let i = 0; i < col.count; i++) {
      // Clustered columns already sit a body apart; a sideways nudge would clip them.
      const drift = clustered ? 0 : 0.0012
      poses.push({
        x: x + Math.sin(i * 2.1 + columnIndex) * drift,
        y: h * (i + 0.5),
        z: z0 + Math.cos(i * 1.7 + columnIndex) * drift,
        rotY: col.plaque ? columnIndex * 0.02 : i * 0.15 + columnIndex * 0.4,
        plaque: Boolean(col.plaque),
        value: col.value,
        color: col.color,
      })
    }
  })
  return poses
}

function layoutColumns(group, columns) {
  if (!columns.length) {
    group.userData.height = 0
    group.visible = false
    return
  }
  const poses = columnLayoutPoses(columns)
  let tallest = 0
  columns.forEach((col) => {
    tallest = Math.max(tallest, pieceHeight(col.plaque) * col.count)
  })
  let pi = 0
  columns.forEach((col) => {
    for (let i = 0; i < col.count; i++) {
      const pose = poses[pi++]
      const piece = makePiece(col)
      piece.position.set(pose.x, pose.y, pose.z)
      piece.rotation.y = pose.rotY
      group.add(piece)
    }
  })
  group.userData.height = tallest
  group.visible = true
}

/** Deterministic 0–1 noise from an integer seed. */
function hashRand(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/**
 * Loose felt piles — uneven stacks, drifts, slight tilts (bets / pot / untidy rail).
 * Returns tallest height; appends into `group` (caller clears).
 */
function layoutMessy(group, columns, salt = 1, { offsetX = 0, offsetZ = 0 } = {}) {
  // Plaques are never scattered — caller should route them through neat layout.
  const roundColumns = columns.filter((col) => !col.plaque)
  if (!roundColumns.length) return 0
  const specs = []
  roundColumns.forEach((col) => {
    for (let i = 0; i < col.count; i++) specs.push(col)
  })
  const R = CHIP.radius
  // Keep pile centres ≥ ~1 diameter apart so neighbouring stacks don’t clip.
  const pileGap = R * 2.25
  const pileCount = Math.min(4, Math.max(1, Math.ceil(specs.length / 5)))
  const piles = Array.from({ length: pileCount }, (_, p) => {
    const r0 = hashRand(salt * 19 + p * 3)
    const r1 = hashRand(salt * 23 + p * 7)
    return {
      x: offsetX + (p - (pileCount - 1) / 2) * pileGap + (r0 - 0.5) * R * 0.2,
      z: offsetZ + (r1 - 0.5) * R * 0.35,
      h: 0,
    }
  })
  let tallest = 0
  specs.forEach((col, idx) => {
    const pile = piles[idx % pileCount]
    const h = pieceHeight(col.plaque)
    const r0 = hashRand(salt * 41 + idx * 13)
    const r1 = hashRand(salt * 43 + idx * 17)
    const r2 = hashRand(salt * 47 + idx * 19)
    const r3 = hashRand(salt * 53 + idx * 29)
    const piece = makePiece(col)
    // Tiny drift only — large offsets + tilt was causing pot chips to interpenetrate.
    piece.position.set(
      pile.x + (r0 - 0.5) * R * 0.18,
      pile.h + h * 0.5,
      pile.z + (r1 - 0.5) * R * 0.18,
    )
    piece.rotation.set((r2 - 0.5) * 0.05, r3 * Math.PI * 2, (r0 - 0.5) * 0.04)
    // Full chip thickness — never compress layers below physical height.
    pile.h += h
    tallest = Math.max(tallest, pile.h)
    group.add(piece)
  })
  return tallest
}

/** Round chips that already live on the shuffle stage keep the play-pile flag. */
function markPlayPile(group, fromIndex) {
  for (let i = fromIndex; i < group.children.length; i++) {
    const piece = group.children[i]
    if (piece.userData.pieceHeight === CHIP.height) piece.userData.playPile = true
  }
}

/** Neat columns with a local X/Z shift (used when keeping won chips apart). */
function layoutColumnsOffset(group, columns, { offsetX = 0, offsetZ = 0, cluster = false, region = null, rows = 2, salt = 1 } = {}) {
  if (!columns.length) return 0
  const poses = columnLayoutPoses(columns, { cluster, region, rows, salt })
  let tallest = 0
  let pi = 0
  columns.forEach((col) => {
    tallest = Math.max(tallest, pieceHeight(col.plaque) * col.count)
    for (let i = 0; i < col.count; i++) {
      const pose = poses[pi++]
      const piece = makePiece(col)
      piece.position.set(pose.x + offsetX, pose.y, pose.z + offsetZ)
      piece.rotation.y = pose.rotY
      group.add(piece)
    }
  })
  return tallest
}

function planAmountColumns(amount, plaqueCount, unit) {
  if (amount <= 0) return []
  return plaqueCount > 0 ? planStackColumns(amount, plaqueCount, unit) : planChipColumns(amount)
}

/**
 * Bow a straight row onto the felt arc.
 * Chip groups yaw so local +X is the player's right and local +Z points out of the table,
 * so the sag is −Z (back onto the felt).
 */
function applyArcBend(group, arcRadius) {
  const r = Number(arcRadius)
  if (!Number.isFinite(r) || r < 0.3 || r > 30) return
  for (const piece of group.children) {
    const x = piece.position.x
    piece.position.z -= (x * x) / (2 * r)
    piece.rotation.y -= x / r
  }
}

/** Half-width of a neat column row or messy pile cluster (local X). */
function layoutFootprintHalfWidth(columns, messy) {
  const roundColumns = columns.filter((col) => !col.plaque)
  const plaqueColumns = columns.filter((col) => col.plaque)
  let half = 0
  if (messy && roundColumns.length) {
    let chips = 0
    for (const col of roundColumns) chips += col.count
    const pileCount = Math.min(4, Math.max(1, Math.ceil(chips / 5)))
    half = Math.max(half, ((pileCount - 1) / 2) * CHIP.radius * 2.25 + CHIP.radius)
  } else if (roundColumns.length || plaqueColumns.length) {
    const cols = messy ? plaqueColumns : columns
    if (cols.length) {
      const gaps = cols.map((col) => columnGap(col.plaque))
      let span = 0
      for (let i = 1; i < gaps.length; i++) span += (gaps[i - 1] + gaps[i]) / 2
      // Mid-centred column row: half of centre-span plus one end radius.
      half = Math.max(half, span / 2 + gaps[0] / 2)
    }
  }
  if (messy && plaqueColumns.length && roundColumns.length) {
    half += columnGap(true) * 0.55
  }
  return half
}

/** Plaques always stay neat; only round chips go messy. */
function layoutRoundsMaybeMessy(group, columns, salt, { messy, offsetX = 0, offsetZ = 0, cluster = false, region = null, rows = 2, layoutSalt = 0 } = {}) {
  if (cluster) {
    return layoutColumnsOffset(group, columns, {
      offsetX,
      offsetZ,
      cluster: true,
      region,
      rows,
      salt: layoutSalt || salt,
    })
  }
  const plaqueCols = columns.filter((col) => col.plaque)
  const roundCols = columns.filter((col) => !col.plaque)
  let tallest = 0
  if (plaqueCols.length && roundCols.length && messy) {
    // Keep acrylic plaques clear of the loose round piles.
    const plaqueHalf = layoutFootprintHalfWidth(plaqueCols, false)
    const roundHalf = layoutFootprintHalfWidth(roundCols, true)
    const gap = CHIP.radius * 0.85
    const px = offsetX - (roundHalf + gap * 0.5)
    const rx = offsetX + plaqueHalf + gap + roundHalf
    tallest = Math.max(tallest, layoutColumnsOffset(group, plaqueCols, { offsetX: px, offsetZ }))
    tallest = Math.max(tallest, layoutMessy(group, roundCols, salt, { offsetX: rx, offsetZ }))
    return tallest
  }
  if (plaqueCols.length) {
    tallest = Math.max(tallest, layoutColumnsOffset(group, plaqueCols, { offsetX, offsetZ }))
  }
  if (roundCols.length) {
    tallest = Math.max(
      tallest,
      messy
        ? layoutMessy(group, roundCols, salt, { offsetX, offsetZ })
        : layoutColumnsOffset(group, roundCols, { offsetX, offsetZ }),
    )
  }
  return tallest
}

/**
 * Build stacks. Pass `plaques` for a player's rail (exchanged plaques + loose rounds).
 * `messy: true` for bets / pot / untidy rail — uneven piles, no parade ground.
 * Square plaques are always neat. `wonAmount` keeps newly won chips apart.
 */
export function setChipStack(
  group,
  amountOrCount,
  bigBlind = 20,
  {
    asCount = false,
    plaques = 0,
    plaqueValue = DEFAULT_PLAQUE_VALUE,
    messy = false,
    wonAmount = 0,
    offsetX = 0,
    offsetZ = 0,
    /** Stable messy scatter seed — keep across blind posts so rails don’t reshuffle. */
    layoutSalt = 0,
    /** Felt-edge circumradius (m). Bends a row so chips follow the rail. */
    arcRadius = 0,
    /** Pack columns in the assigned slot box instead of one rail line. */
    cluster = false,
    /** 1 = a single row, 2 = two rows. Recorded per player. */
    rows = 2,
    /** { halfX, halfZ, offsetX, offsetZ } of the remaining-chip cells, chip-local. */
    region = null,
    /**
     * Local shift for chips already sitting on the shuffle stage.
     * Newly won chips stay in the stack region and are not marked as the play pile.
     */
    playOffset = null,
  } = {},
) {
  const plaqueCount = Math.max(0, Math.floor(Number(plaques) || 0))
  const unit = normalizePlaqueValue(plaqueValue)
  const won = Math.max(0, Math.floor(Number(wonAmount) || 0))
  const px = Number(playOffset?.x)
  const pz = Number(playOffset?.z)
  const hasPlay = Number.isFinite(px) && Number.isFinite(pz) && (px !== 0 || pz !== 0)
  const ox = Number(offsetX) || 0
  const oz = Number(offsetZ) || 0
  const salt = Math.floor(Number(layoutSalt) || 0)
  const rowMode = Number(rows) === 1 ? 1 : 2
  const bendKey = !cluster && Number.isFinite(Number(arcRadius)) ? Number(arcRadius).toFixed(2) : '0'
  const regionKey = region
    ? `${Number(region.halfX).toFixed(3)},${Number(region.halfZ).toFixed(3)},${Number(region.offsetX).toFixed(3)},${Number(region.offsetZ).toFixed(3)},${Number(region.maxCenterZ).toFixed(3)}`
    : '0'
  const playKey = hasPlay ? `${px.toFixed(3)},${pz.toFixed(3)}` : '0'
  const key = asCount
    ? `c:${amountOrCount}:m${messy ? 1 : 0}:o${ox},${oz}:r${bendKey}:g${cluster ? 1 : 0}:b${regionKey}:w${rowMode}:play${playKey}`
    : `a:${Math.floor(amountOrCount)}:p${plaqueCount}:v${unit}:m${messy ? 1 : 0}:w${won}:o${ox},${oz}:s${salt}:r${bendKey}:g${cluster ? 1 : 0}:b${regionKey}:n${rowMode}:play${playKey}`
  if (group.userData.key === key) return
  group.clear()
  group.userData.key = key

  if (asCount) {
    const count = Math.max(0, Math.floor(amountOrCount))
    const flight = [1000, 5000, 10000, 50000, 100000]
    for (let i = 0; i < count; i++) {
      const value = flight[i % flight.length]
      const chip = makeChip(ROUND_COLORS[value] ?? 1, value)
      const r0 = hashRand(i * 11 + count)
      const r1 = hashRand(i * 17 + 3)
      chip.position.set(
        ox + Math.sin(i * 2.4) * 0.006 + (r0 - 0.5) * 0.01,
        CHIP.height * (i + 0.5),
        oz + Math.cos(i * 1.7) * 0.006 + (r1 - 0.5) * 0.01,
      )
      chip.rotation.set((r0 - 0.5) * 0.1, r1 * Math.PI, (r1 - 0.5) * 0.1)
      group.add(chip)
    }
    group.userData.height = CHIP.height * count
    group.visible = count > 0
    if (!cluster) applyArcBend(group, arcRadius)
    return
  }

  const total = Math.max(0, Math.floor(amountOrCount))
  const splitWon = Math.min(won, total)
  const base = total - splitWon
  const saltBase = (salt || 1) * 131 + plaqueCount * 97
  const saltWon = (salt || 1) * 311 + 911

  // Keep base + winnings as two distinct groups when there is a won pile.
  if (splitWon > 0 && base > 0) {
    const baseCols = planAmountColumns(base, plaqueCount, unit)
    const wonCols = planChipColumns(splitWon)
    if (cluster && hasPlay) {
      const start = group.children.length
      const baseH = layoutColumnsOffset(group, baseCols, {
        offsetX: px,
        offsetZ: pz,
        cluster: true,
        region,
        rows: rowMode,
        salt,
      })
      markPlayPile(group, start)
      const wonH = layoutColumnsOffset(group, wonCols, {
        offsetX: ox,
        offsetZ: oz,
        cluster: true,
        region,
        rows: rowMode,
        salt: salt + 17,
      })
      group.userData.height = Math.max(baseH, wonH)
      group.visible = true
      return
    }
    if (cluster) {
      group.userData.height = layoutColumnsOffset(group, [...baseCols, ...wonCols], {
        offsetX: ox,
        offsetZ: oz,
        cluster: true,
        region,
        rows: rowMode,
        salt,
      })
      group.visible = true
      return
    }
    // Separate neat/messy piles by their real footprints so they never clip.
    const baseHalf = layoutFootprintHalfWidth(baseCols, messy)
    const wonHalf = layoutFootprintHalfWidth(wonCols, true)
    const gap = CHIP.radius * 0.9
    const baseX = ox - (wonHalf + gap * 0.5)
    const wonX = ox + baseHalf + gap + wonHalf
    const baseH = layoutRoundsMaybeMessy(group, baseCols, saltBase, {
      messy,
      offsetX: baseX,
      offsetZ: oz,
    })
    const wonH = layoutMessy(group, wonCols, saltWon, {
      offsetX: wonX,
      offsetZ: oz + CHIP.radius * 0.25,
    })
    group.userData.height = Math.max(baseH, wonH)
    group.visible = true
    applyArcBend(group, arcRadius)
    return
  }

  const columns = planAmountColumns(total, plaqueCount, unit)
  if (!columns.length) {
    group.userData.height = 0
    group.visible = false
    return
  }
  const shiftX = hasPlay ? px : ox
  const shiftZ = hasPlay ? pz : oz
  if (messy || cluster) {
    group.userData.height = layoutRoundsMaybeMessy(group, columns, saltBase, {
      messy: true,
      cluster,
      region,
      rows: rowMode,
      layoutSalt: salt,
      offsetX: shiftX,
      offsetZ: shiftZ,
    })
    group.visible = true
  } else {
    group.userData.height = layoutColumnsOffset(group, columns, { offsetX: shiftX, offsetZ: shiftZ })
    group.visible = true
  }
  if (hasPlay) markPlayPile(group, 0)
  if (!cluster) applyArcBend(group, arcRadius)
}
