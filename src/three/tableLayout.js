import * as THREE from 'three'
import { SEAT_COUNT } from '../../shared/cards.js'
import {
  BETTING_LINE,
  TABLE,
  getBettingLineOutline,
  getFeltOutline,
  tableEdgeDistance,
} from './table.js'

export { BETTING_LINE }

/**
 * Radial fractions of the felt-edge distance along a seat ray.
 * 1 = felt edge, ~betting line ≈ 1 - margin/edge.
 */
export const SEAT_RADII = {
  /** Insets from the felt edge along the zone inward normal (own apron, not table centre). */
  stackInset: 0.1,
  holeInset: 0.3,
  /** Dealer button: upper-left of the seat apron (inset + left of tangent). */
  buttonInset: 0.42,
  betInset: 0.48,
  /** Camera look target inset into the player's own zone. */
  lookInset: 0.38,
}

/** Default first-person camera (tuned from seat 5 / index 4). */
export const SEAT_CAMERA = {
  eyeOutset: 0.7,
  eyeY: 1.75,
  lookInset: 0.38,
  lookY: 1.2,
}

export const BOARD = {
  z: 0.06,
  spacing: 0.108,
  scale: 1.22,
}

const DEALER_ANGLE = -Math.PI / 2

/** Kept for callers that still import it; equal-arc zoning no longer uses a fixed gap. */
export const SEAT_ARC_GAP = 0.78

/**
 * Half-width (m) of the dealer bay along the scoop. Smaller → larger player zones.
 * Full notch half is ~(a−b)≈1.0; keep a tight bay for the dealer only.
 */
export const DEALER_ZONE_HALF = 0.58

/** Distance outside the felt edge along the zone normal (clears the wider chairs). */
export const SEAT_OUTSET = { chair: 0.68, avatar: 0.58, eye: SEAT_CAMERA.eyeOutset }

/** Unit direction on the table plane for a polar angle. */
export function seatDir(angle) {
  return { x: Math.cos(angle), z: Math.sin(angle) }
}

/** Point along a seat ray at `radius` × felt-edge distance. */
export function pointAlong(angle, radius, y = 0) {
  const { x, z } = seatDir(angle)
  const edge = tableEdgeDistance(x, z)
  return new THREE.Vector3(x * edge * radius, y, z * edge * radius)
}

/** Yaw that faces a card’s top edge toward the table centre. */
export function yawTowardCenter(point) {
  return Math.atan2(point.x, point.z)
}

function nearestOutlineIndex(pts, x, z) {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < pts.length; i++) {
    const d = (pts[i].x - x) ** 2 + (pts[i].z - z) ** 2
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

/**
 * Player rail as an open polyline from dealer-right bay edge → around the
 * players → dealer-left bay edge, with cumulative arc lengths.
 * Dealer only keeps a narrow scoop slice (`DEALER_ZONE_HALF`); the rest is players.
 */
function buildPlayerArc() {
  const pts = getFeltOutline()
  const straight = Math.max(0.05, TABLE.a - TABLE.b)
  const depth = Math.min(Math.max(TABLE.dealerNotch, 0.05), TABLE.b * 0.36, straight * 0.5)
  // Pick points on the scoop flanks (not the outer corners) so the dealer bay stays small.
  const bayZ = -(TABLE.b - depth * 0.35)
  const startIdx = nearestOutlineIndex(pts, DEALER_ZONE_HALF, bayZ)
  const endIdx = nearestOutlineIndex(pts, -DEALER_ZONE_HALF, bayZ)

  // Walk reverse from startIdx to endIdx so seat 0 sits on the dealer’s right.
  const path = []
  let i = startIdx
  for (;;) {
    path.push(pts[i])
    if (i === endIdx) break
    i = (i - 1 + pts.length) % pts.length
    if (path.length > pts.length + 2) break
  }

  const cum = [0]
  for (let k = 0; k < path.length - 1; k++) {
    const a = path[k]
    const b = path[k + 1]
    cum.push(cum[k] + Math.hypot(b.x - a.x, b.z - a.z))
  }
  return { path, cum, length: cum[cum.length - 1], startIdx, endIdx }
}

function pointAtArc(arc, s) {
  const { path, cum, length } = arc
  const target = Math.min(Math.max(s, 0), length)
  let lo = 0
  let hi = cum.length - 1
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1
    if (cum[mid] <= target) lo = mid
    else hi = mid
  }
  const span = cum[hi] - cum[lo] || 1
  const t = (target - cum[lo]) / span
  const a = path[lo]
  const b = path[Math.min(hi, path.length - 1)]
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    s: target,
  }
}

/**
 * Equal arc-length seat zones along the player rail.
 * `boundaries[i]` / `boundaries[i+1]` bracket seat i; centres aim chairs & layout.
 */
function buildEqualZones() {
  const arc = buildPlayerArc()
  const zoneLen = arc.length / SEAT_COUNT
  const boundaries = []
  const centers = []
  const angles = []
  for (let i = 0; i <= SEAT_COUNT; i++) {
    boundaries.push(pointAtArc(arc, i * zoneLen))
  }
  for (let i = 0; i < SEAT_COUNT; i++) {
    const c = pointAtArc(arc, (i + 0.5) * zoneLen)
    centers.push(c)
    angles.push(Math.atan2(c.z, c.x))
  }
  return { arc, zoneLen, boundaries, centers, angles }
}

let zonesCache = null
function equalZones() {
  if (!zonesCache) zonesCache = buildEqualZones()
  return zonesCache
}

/** Polar angle of seat i’s equal-arc zone centre (drives chairs / rings). */
export function seatAngle(index) {
  return equalZones().angles[index]
}

/** Felt-edge centre point of seat i’s zone. */
export function seatEdgeCenter(index) {
  return equalZones().centers[index]
}

/** Inward unit normal of the felt edge at seat i’s zone centre. */
export function seatZoneNormal(index) {
  const zones = equalZones()
  const center = zones.centers[index]
  const before = pointAtArc(zones.arc, Math.max(0, center.s - 0.08))
  const after = pointAtArc(zones.arc, Math.min(zones.arc.length, center.s + 0.08))
  let nx = -(after.z - before.z)
  let nz = after.x - before.x
  const nl = Math.hypot(nx, nz) || 1
  nx /= nl
  nz /= nl
  if (nx * center.x + nz * center.z > 0) {
    nx = -nx
    nz = -nz
  }
  return { center, nx, nz }
}

/**
 * A point just inside seat i’s rail, along the felt-edge inward normal.
 * Chairs look at the zone centre so they sit square to their own apron.
 */
export function seatFacingTarget(index, inset = 0.35) {
  const { center, nx, nz } = seatZoneNormal(index)
  return { x: center.x + nx * inset, z: center.z + nz * inset, nx, nz, center }
}

/** World position outside the rail, on the outward normal through the zone centre. */
export function seatWorldPoint(index, outset, y = 0) {
  const { center, nx, nz } = seatZoneNormal(index)
  return new THREE.Vector3(center.x - nx * outset, y, center.z - nz * outset)
}

export function seatChairPosition(index, y = 0) {
  return seatWorldPoint(index, SEAT_OUTSET.chair, y)
}

/** Edge tangent (left→right when facing inward) + normal frame for a seat zone. */
export function seatZoneFrame(index) {
  const zones = equalZones()
  const { center, nx, nz } = seatZoneNormal(index)
  const before = pointAtArc(zones.arc, Math.max(0, center.s - 0.08))
  const after = pointAtArc(zones.arc, Math.min(zones.arc.length, center.s + 0.08))
  let tx = after.x - before.x
  let tz = after.z - before.z
  const tl = Math.hypot(tx, tz) || 1
  tx /= tl
  tz /= tl
  if (tx * nz - tz * nx < 0) {
    tx = -tx
    tz = -tz
  }
  return { center, nx, nz, tx, tz }
}

/** Point inset from the rail into this seat’s apron. */
export function seatZonePoint(index, inset, y = TABLE.height + 0.004) {
  const { center, nx, nz, tx, tz } = seatZoneFrame(index)
  return {
    position: new THREE.Vector3(center.x + nx * inset, y, center.z + nz * inset),
    nx,
    nz,
    tx,
    tz,
    center,
  }
}

/**
 * Remaining-chip stack: just inside the felt edge at the zone centre,
 * columns run along the rail (local +X → edge tangent).
 */
export function seatStackPose(index, y = TABLE.height + 0.004) {
  const { position, nx, nz, tx, tz, center } = seatZonePoint(index, SEAT_RADII.stackInset, y)
  const yaw = Math.atan2(-tz, tx)
  return { position, yaw, nx, nz, tx, tz, center }
}

/** Hole-card midpoint in this seat’s own apron; yaw faces the player (outward). */
export function seatHolePose(index, y = TABLE.height + 0.004) {
  const { position, nx, nz, tx, tz, center } = seatZonePoint(index, SEAT_RADII.holeInset, y)
  // Card top edge toward the player outside the rail.
  const yaw = Math.atan2(-nx, -nz)
  return { position, yaw, nx, nz, tx, tz, center }
}

/** First-person camera: eyes outside the rail, looking into this seat’s apron (not the board). */
export function seatCameraPose(index, eyeY = SEAT_CAMERA.eyeY) {
  const { center, nx, nz } = seatZoneFrame(index)
  const eye = seatWorldPoint(index, SEAT_CAMERA.eyeOutset, eyeY)
  const target = new THREE.Vector3(
    center.x + nx * SEAT_CAMERA.lookInset,
    SEAT_CAMERA.lookY,
    center.z + nz * SEAT_CAMERA.lookInset,
  )
  return { position: eye, target, center, nx, nz }
}

/** While dealing: lean in from this seat and look at the community-card area. */
export function dealWatchPose(index) {
  const { center, nx, nz } = seatZoneFrame(index)
  const position = new THREE.Vector3(
    center.x + nx * 0.22,
    1.58,
    center.z + nz * 0.22,
  )
  const target = new THREE.Vector3(0, TABLE.height + 0.04, BOARD.z)
  return { position, target }
}

/** Equal-arc zone boundary points on the felt edge (length SEAT_COUNT + 1). */
export function zoneBoundaryPoints() {
  return equalZones().boundaries
}

/** @deprecated Prefer zoneBoundaryPoints(); angles are only approximate on a stadium. */
export function zoneBoundaryAngles() {
  return zoneBoundaryPoints().map((p) => Math.atan2(p.z, p.x))
}

/**
 * Per-seat felt slots used for cards / chips / button.
 * `hole` is the midpoint between the two hole cards; callers fan left/right.
 */
export function getSeatLayout(index, y = TABLE.height + 0.004) {
  const angle = seatAngle(index)
  const holePose = seatHolePose(index, y)
  const stackPose = seatStackPose(index, y)
  const bet = seatZonePoint(index, SEAT_RADII.betInset, y).position
  // Upper-left of the zone from the player's view: farther in (+inset) and to the left (−tangent).
  const buttonPt = seatZonePoint(index, SEAT_RADII.buttonInset, TABLE.height + 0.009)
  const button = buttonPt.position.clone()
  button.x -= buttonPt.tx * 0.16
  button.z -= buttonPt.tz * 0.16
  const zones = equalZones()
  return {
    index,
    angle,
    yaw: holePose.yaw,
    edge: zones.centers[index],
    zoneArc: zones.zoneLen,
    hole: holePose.position.clone(),
    holeYaw: holePose.yaw,
    tangent: new THREE.Vector3(holePose.tx, 0, holePose.tz),
    /** Felt inward (toward table centre) at this seat’s apron. */
    normal: new THREE.Vector3(holePose.nx, 0, holePose.nz),
    stack: stackPose.position.clone(),
    stackYaw: stackPose.yaw,
    bet,
    button,
  }
}

/** Dealer bay + community-card area. */
export function getDealerLayout(y = TABLE.height + 0.004) {
  const { b, height, dealerNotch } = TABLE
  const straight = Math.max(0.05, TABLE.a - b)
  const depth = Math.min(Math.max(dealerNotch, 0.05), b * 0.36, straight * 0.5)
  const scoopZ = -(b - depth)
  return {
    angle: DEALER_ANGLE,
    stand: new THREE.Vector3(0, 0, -1.7),
    rack: new THREE.Vector3(0, height + 0.04, -(b - depth * 0.35)),
    /** Burn / undealt packet in front of the dealer, inside the scoop. */
    cards: new THREE.Vector3(0, y, scoopZ + 0.32),
    /** Soft centre for the board group (slightly toward the players). */
    board: new THREE.Vector3(0, y, BOARD.z),
    pot: new THREE.Vector3(-0.09, y, BOARD.z + 0.2),
  }
}

/** Five community-card centres in world XZ (board group local if parented at board). */
export function getBoardSlots(y = 0) {
  return Array.from({ length: 5 }, (_, k) => ({
    position: new THREE.Vector3((k - 2) * BOARD.spacing, y, 0),
    yaw: 0,
  }))
}

export function getTableLayout(y = TABLE.height + 0.004) {
  const zones = equalZones()
  return {
    seats: Array.from({ length: SEAT_COUNT }, (_, i) => getSeatLayout(i, y)),
    dealer: getDealerLayout(y),
    boardSlots: getBoardSlots(),
    bettingLine: { ...BETTING_LINE },
    boundaries: zoneBoundaryPoints(),
    zoneArcLength: zones.zoneLen,
    playerArcLength: zones.arc.length,
  }
}

/** Closest point on a closed polyline (world XZ) to (px, pz). */
function nearestOnPolyline(px, pz, pts) {
  let bestX = pts[0].x
  let bestZ = pts[0].z
  let bestD = Infinity
  const n = pts.length
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    const abx = b.x - a.x
    const abz = b.z - a.z
    const apx = px - a.x
    const apz = pz - a.z
    const ab2 = abx * abx + abz * abz || 1
    const t = Math.min(1, Math.max(0, (apx * abx + apz * abz) / ab2))
    const qx = a.x + abx * t
    const qz = a.z + abz * t
    const d = (qx - px) * (qx - px) + (qz - pz) * (qz - pz)
    if (d < bestD) {
      bestD = d
      bestX = qx
      bestZ = qz
    }
  }
  return { x: bestX, z: bestZ, dist: Math.sqrt(bestD) }
}

/**
 * Seat dividers: shortest segment from each equal-arc boundary point on the
 * felt edge to the gold betting line.
 */
export function createZoneDividers(height = TABLE.height) {
  const group = new THREE.Group()
  const material = new THREE.MeshBasicMaterial({
    color: 0xe8c878,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  })
  const inner = getBettingLineOutline()
  const zAxis = new THREE.Vector3(0, 0, 1)

  // All equal-arc boundaries, including the two dealer-bay flanks.
  const points = zoneBoundaryPoints()
  for (let i = 0; i < points.length; i++) {
    const outer = points[i]
    const nearest = nearestOnPolyline(outer.x, outer.z, inner)
    const a = new THREE.Vector3(outer.x, height + 0.0022, outer.z)
    const b = new THREE.Vector3(nearest.x, height + 0.0022, nearest.z)
    const len = a.distanceTo(b)
    if (len < 0.02) continue
    const mid = a.clone().add(b).multiplyScalar(0.5)
    const dir = b.clone().sub(a).normalize()
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.001, len), material)
    bar.position.copy(mid)
    bar.quaternion.setFromUnitVectors(zAxis, dir)
    bar.renderOrder = 2
    group.add(bar)
  }

  return group
}

/**
 * Full apron polygon for seat `index` (felt edge → gold line), optional arc clip [t0,t1].
 */
function zoneApronShape(index, t0 = 0, t1 = 1, steps = 14) {
  const zones = equalZones()
  const inner = getBettingLineOutline()
  const lo = Math.min(t0, t1)
  const hi = Math.max(t0, t1)
  const span = Math.max(0.001, hi - lo)
  const n = Math.max(2, Math.ceil(steps * span))
  const outer = []
  for (let s = 0; s <= n; s++) {
    const t = lo + (span * s) / n
    outer.push(pointAtArc(zones.arc, (index + t) * zones.zoneLen))
  }
  const alongGold = outer.map((p) => nearestOnPolyline(p.x, p.z, inner))

  const shape = new THREE.Shape()
  shape.moveTo(outer[0].x, -outer[0].z)
  for (let k = 1; k < outer.length; k++) shape.lineTo(outer[k].x, -outer[k].z)
  for (let k = alongGold.length - 1; k >= 0; k--) {
    shape.lineTo(alongGold[k].x, -alongGold[k].z)
  }
  shape.closePath()
  return shape
}

function makeApronMesh(shape, { color, opacity, height, renderOrder = 1 }) {
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = height
  mesh.visible = false
  mesh.renderOrder = renderOrder
  return mesh
}

/**
 * Per-seat overlays on the felt (under cards):
 * - fold: cool veil
 * - track: soft full-zone wash while acting (who’s up)
 * - fill: remaining-time slice that shrinks along the seat arc
 */
export function createSeatZoneHighlights(height = TABLE.height) {
  const group = new THREE.Group()
  const foldMeshes = []
  const trackMeshes = []
  const fillMeshes = []
  const y = height + 0.0032

  for (let i = 0; i < SEAT_COUNT; i++) {
    const fold = makeApronMesh(zoneApronShape(i, 0, 1), {
      color: 0x0c1218,
      opacity: 0.32,
      height: y,
      renderOrder: 1,
    })
    const track = makeApronMesh(zoneApronShape(i, 0, 1), {
      color: 0xc4a050,
      opacity: 0.16,
      height: y,
      renderOrder: 2,
    })
    const fill = makeApronMesh(zoneApronShape(i, 0, 1), {
      color: 0xffd978,
      opacity: 0.38,
      height: y + 0.0005,
      renderOrder: 3,
    })
    fold.userData.mode = 'fold'
    track.userData.mode = 'track'
    fill.userData.mode = 'fill'
    fill.userData.seat = i
    fill.userData.progress = -1
    group.add(fold, track, fill)
    foldMeshes.push(fold)
    trackMeshes.push(track)
    fillMeshes.push(fill)
  }

  /** Shrink the acting fill to arc fraction `left` (1 = full time). `phase`: shot | bank. */
  group.userData.setActProgress = (seat, left, phase = 'shot') => {
    const fill = fillMeshes[seat]
    const track = trackMeshes[seat]
    if (!fill || !track) return
    const p = THREE.MathUtils.clamp(left, 0, 1)
    const bank = phase === 'bank'
    track.visible = true
    track.material.color.setHex(bank ? 0x6a4020 : 0xc4a050)
    if (p <= 0.001) {
      fill.visible = false
      fill.userData.progress = 0
      return
    }
    const color =
      bank
        ? p > 0.35
          ? 0xffb060
          : p > 0.18
            ? 0xff7a30
            : 0xff4a2a
        : p > 0.35
          ? 0xffd978
          : p > 0.18
            ? 0xffa040
            : 0xff5a45
    if (fill.visible && fill.userData.phase === phase && Math.abs(fill.userData.progress - p) < 0.01) {
      fill.material.color.setHex(color)
      return
    }
    fill.userData.progress = p
    fill.userData.phase = phase
    fill.visible = true
    fill.geometry.dispose()
    fill.geometry = new THREE.ShapeGeometry(zoneApronShape(seat, 0, p, 16))
    fill.material.color.setHex(color)
    fill.material.opacity = bank ? 0.48 : p > 0.18 ? 0.4 : 0.5
  }

  group.userData.foldMeshes = foldMeshes
  group.userData.trackMeshes = trackMeshes
  group.userData.fillMeshes = fillMeshes
  group.userData.timerBars = null
  group.userData.meshes = foldMeshes
  return group
}

/** Soft gold seat numbers painted on each apron (1–9), upright for that seat. */
export function createSeatZoneNumbers(height = TABLE.height) {
  const group = new THREE.Group()
  const size = 128

  for (let i = 0; i < SEAT_COUNT; i++) {
    const { position, nx, nz } = seatZonePoint(i, 0.2, height + 0.0038)
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, size, size)
    ctx.fillStyle = 'rgba(240, 208, 120, 0.72)'
    ctx.font = '700 78px Georgia, "Times New Roman", serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(i + 1), size / 2, size / 2 + 3)

    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.13, 0.13),
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    mesh.position.copy(position)
    // Flat on felt; digit top points inward so the seated player reads it upright.
    mesh.rotation.order = 'YXZ'
    mesh.rotation.x = -Math.PI / 2
    mesh.rotation.y = Math.atan2(-nx, -nz)
    mesh.renderOrder = 2
    group.add(mesh)
  }

  return group
}

/**
 * Cup-holder wells on the padded rail at every seat-zone divider,
 * including the two dealer-bay flanks.
 *
 * Built as inserts sitting ON the rail crown (not sunk into the solid bevel
 * extrusion — that used to hide them completely).
 */
export function createRailCupWells(height = TABLE.height) {
  const group = new THREE.Group()
  // Rail crown ≈ height+0.08 after extrude+bevel; sit the lip flush on it.
  const railTop = height + 0.08
  const lipTube = 0.008

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xd4b57a,
    roughness: 0.28,
    metalness: 0.72,
  })
  const wellMat = new THREE.MeshStandardMaterial({
    color: 0x0a0705,
    roughness: 0.95,
    metalness: 0.05,
    side: THREE.DoubleSide,
  })

  // Inner brass lip only — no outer leather collar.
  const lipGeo = new THREE.TorusGeometry(0.062, lipTube, 12, 40)
  const wallGeo = new THREE.CylinderGeometry(0.054, 0.048, 0.05, 36, 1, true)
  const floorGeo = new THREE.CircleGeometry(0.048, 36)
  floorGeo.rotateX(-Math.PI / 2)

  const inner = getBettingLineOutline()
  const points = zoneBoundaryPoints()
  for (let i = 0; i < points.length; i++) {
    const outer = points[i]
    const nearest = nearestOnPolyline(outer.x, outer.z, inner)
    let ox = outer.x - nearest.x
    let oz = outer.z - nearest.z
    const ol = Math.hypot(ox, oz) || 1
    ox /= ol
    oz /= ol
    // Mid-rail (felt edge → outer apron).
    const x = outer.x + ox * (TABLE.rail * 0.55)
    const z = outer.z + oz * (TABLE.rail * 0.55)

    // Torus centre at railTop + tube so the ring rests on the cushion.
    const lip = new THREE.Mesh(lipGeo, rimMat)
    lip.rotation.x = -Math.PI / 2
    lip.position.set(x, railTop + lipTube * 0.85, z)
    lip.castShadow = true

    // Open tube so the dark floor shows through as a real recess.
    const wall = new THREE.Mesh(wallGeo, wellMat)
    wall.position.set(x, railTop - 0.018, z)
    wall.receiveShadow = true

    const floor = new THREE.Mesh(floorGeo, wellMat)
    floor.position.set(x, railTop - 0.042, z)
    floor.receiveShadow = true

    group.add(lip, wall, floor)
  }

  return group
}

/** Debug helper: shortest edge↔betting-line pairs at each equal-arc boundary. */
export function zoneDividerSegments() {
  const inner = getBettingLineOutline()
  return zoneBoundaryPoints().map((outer, i) => {
    const nearest = nearestOnPolyline(outer.x, outer.z, inner)
    return { index: i, outer, inner: nearest, angle: Math.atan2(outer.z, outer.x) }
  })
}
