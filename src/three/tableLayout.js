import * as THREE from 'three'
import { SEAT_COUNT } from '../../shared/cards.js'
import {
  BETTING_LINE,
  CUP_WELL,
  TABLE,
  getBettingLineOutline,
  getFeltOutline,
  railCrownY,
  tableEdgeDistance,
} from './table.js'
import savedSeatLayout from './poseLab/saved-seat-layout.json'

export { BETTING_LINE }

/**
 * Radial fractions of the felt-edge distance along a seat ray.
 * 1 = felt edge, ~betting line ≈ 1 - margin/edge.
 */
export const SEAT_RADII = {
  /**
   * Insets from the felt edge along the zone inward normal (own apron).
   * Tuned for BETTING_LINE.margin ≈ 0.22 so chips/cards stay on the apron.
   */
  stackInset: 0.07,
  holeInset: 0.11,
  /** Dealer button: upper-left of the seat apron (inset + left of tangent). */
  buttonInset: 0.13,
  /** Street bets sit just inside the gold betting ring. */
  betInset: 0.2,
  /** Camera look target inset into the player's own zone. */
  lookInset: 0.38,
}

/** Default first-person camera (tuned from seat 6 / index 5). */
export const SEAT_CAMERA = {
  eyeOutset: 0.82,
  eyeY: 1.27,
  lookInset: 0.3,
  lookY: 0.98,
}

export const BOARD = {
  z: 0.06,
  /** Local gap between slot centres — larger than card width so frames don’t touch. */
  spacing: 0.132,
  /** Flat on felt under shared overview — a bit larger so slots fill the wireframes. */
  scale: 2.02,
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
export const SEAT_OUTSET = { chair: 0.52, avatar: 0.58, eye: SEAT_CAMERA.eyeOutset }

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

export function pointAtArc(arc, s) {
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

/** 0-based index of the centre player seat (5号). */
export const SEAT5_INDEX = 4

/**
 * Seat-5 zone sizing. The rest of the player rail is split equally among the other 8.
 * Mutable — SeatLayoutLab can write `width` / `share` while tuning.
 * - `width` > 0: absolute arc metres for 5号
 * - else: `share` × (arc / 9)  (1 = same as equal; ~1.35 matches the old 4/6 nudge widen)
 */
export const SEAT5_ZONE = {
  width: 0,
  share: 1.15,
}

/**
 * Dealer root pose from seat-layout lab (world).
 * PokerScene places `createDealer()` here; figure local offset is DEALER_FIGURE.
 */
const savedDealer = savedSeatLayout?.dealer ?? {}
/** World pose from seat-layout lab (`saved-seat-layout.json`). */
export const DEALER_STAND = {
  x: Number(savedDealer.x) || 0,
  y: Number.isFinite(Number(savedDealer.y)) ? Number(savedDealer.y) : -0.0036,
  z: Number.isFinite(Number(savedDealer.z)) ? Number(savedDealer.z) : -1.32,
  yawDeg: Number(savedDealer.yawDeg) || 0,
  scale: Number(savedDealer.scale) || 1,
}
export const DEALER_FIGURE = {
  x: Number(savedDealer.figureX) || 0,
  y: Number.isFinite(Number(savedDealer.figureY)) ? Number(savedDealer.figureY) : -0.0683,
  z: Number.isFinite(Number(savedDealer.figureZ)) ? Number(savedDealer.figureZ) : -0.0638,
}

/** @deprecated Kept empty for older lab JSON; zoning no longer uses per-seat nudges. */
export const SEAT_CENTER_ARC_NUDGE = {}

function seat5ArcWidth(arcLen) {
  const equal = arcLen / SEAT_COUNT
  const raw = SEAT5_ZONE.width > 0 ? SEAT5_ZONE.width : equal * SEAT5_ZONE.share
  // Leave enough rail for the other eight seats.
  const max = arcLen * 0.42
  const min = equal * 0.85
  return Math.min(max, Math.max(min, raw))
}

/**
 * Seat zones along the player rail: 5号 gets a dedicated width;
 * seats 1–4 and 6–9 equally share the remaining arc.
 */
function buildEqualZones() {
  const arc = buildPlayerArc()
  const L = arc.length
  const w5 = seat5ArcWidth(L)
  const wOther = Math.max(0.05, (L - w5) / (SEAT_COUNT - 1))

  const zoneLens = Array.from({ length: SEAT_COUNT }, (_, i) =>
    i === SEAT5_INDEX ? w5 : wOther,
  )

  const boundaryS = [0]
  for (let i = 0; i < SEAT_COUNT; i++) {
    boundaryS.push(boundaryS[i] + zoneLens[i])
  }
  boundaryS[SEAT_COUNT] = L

  const boundaries = boundaryS.map((s) => pointAtArc(arc, s))
  const centers = []
  const angles = []
  for (let i = 0; i < SEAT_COUNT; i++) {
    const c = pointAtArc(arc, (boundaryS[i] + boundaryS[i + 1]) * 0.5)
    centers.push(c)
    angles.push(Math.atan2(c.z, c.x))
  }
  return { arc, zoneLen: wOther, zoneLens, boundaryS, boundaries, centers, angles }
}

let zonesCache = null
export function equalZones() {
  if (!zonesCache) zonesCache = buildEqualZones()
  return zonesCache
}

/** Drop equal-arc zone cache after table / nudge edits (layout lab). */
export function invalidateLayoutCaches() {
  zonesCache = null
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

/**
 * Centre of this seat’s felt apron: halfway from the rail-edge zone centre
 * to the gold betting line (the player’s own desktop patch, not the table middle).
 */
export function seatApronCenter(index, y = TABLE.height + 0.004) {
  const { center, nx, nz, tx, tz } = seatZoneFrame(index)
  const gold = nearestOnPolyline(center.x, center.z, getBettingLineOutline())
  return {
    position: new THREE.Vector3((center.x + gold.x) * 0.5, y, (center.z + gold.z) * 0.5),
    nx,
    nz,
    tx,
    tz,
    center,
  }
}

/** Inner edge of this seat’s apron (on the gold betting line, zone-centre ray). */
export function seatApronInner(index, y = TABLE.height + 0.004) {
  const { center, nx, nz, tx, tz } = seatZoneFrame(index)
  const gold = nearestOnPolyline(center.x, center.z, getBettingLineOutline())
  return {
    position: new THREE.Vector3(gold.x, y, gold.z),
    nx,
    nz,
    tx,
    tz,
    center,
  }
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

/**
 * Community-card glance from this chair.
 * Starts at the seat camera, steps inward along that zone’s normal, then
 * slides toward the board so every seat (including the long rails) actually turns.
 */
export function dealWatchPose(index) {
  const seat = seatCameraPose(index)
  const board = new THREE.Vector3(0, TABLE.height + 0.02, BOARD.z)
  const stepped = seat.position.clone()
  stepped.x += seat.nx * 0.9
  stepped.z += seat.nz * 0.9
  const glanceY = Math.min(1.35, SEAT_CAMERA.eyeY + 0.05)
  stepped.y = glanceY
  const hover = new THREE.Vector3(board.x - seat.nx * 0.48, glanceY, board.z - seat.nz * 0.48)
  const position = stepped.lerp(hover, 0.55)
  return { position, target: board }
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
  const apron = seatApronCenter(index, y)
  const apronInner = seatApronInner(index, y)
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
    zoneArc: zones.zoneLens?.[index] ?? zones.zoneLen,
    hole: holePose.position.clone(),
    /** Midpoint of this seat’s apron (rail → gold line). */
    apronCenter: apron.position.clone(),
    /** Inner edge of this seat’s apron (gold betting line). */
    apronInner: apronInner.position.clone(),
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
  // Dealer apron: scoop lip → gold line. Deck sits in the middle of that bay.
  const apron = BETTING_LINE.margin
  return {
    angle: DEALER_ANGLE,
    stand: new THREE.Vector3(DEALER_STAND.x, DEALER_STAND.y, DEALER_STAND.z),
    rack: new THREE.Vector3(0, height + 0.04, -(b - depth * 0.35)),
    /** Face-down packet in the dealer zone (between the scoop edge and the gold line). */
    cards: new THREE.Vector3(0, y, scoopZ + apron * 0.42),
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
export function nearestOnPolyline(px, pz, pts) {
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
    const a = new THREE.Vector3(outer.x, height + 0.00035, outer.z)
    const b = new THREE.Vector3(nearest.x, height + 0.00035, nearest.z)
    const len = a.distanceTo(b)
    if (len < 0.02) continue
    const mid = a.clone().add(b).multiplyScalar(0.5)
    const dir = b.clone().sub(a).normalize()
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.001, len), material)
    bar.position.copy(mid)
    bar.quaternion.setFromUnitVectors(zAxis, dir)
    bar.renderOrder = 1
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
  const s0 = zones.boundaryS[index]
  const s1 = zones.boundaryS[index + 1]
  for (let s = 0; s <= n; s++) {
    const t = lo + (span * s) / n
    outer.push(pointAtArc(zones.arc, s0 + (s1 - s0) * t))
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
  // Keep under cards: hole cards sit ~height+0.004; overlays hug the felt.
  const y = height + 0.00055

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
      renderOrder: 1,
    })
    const fill = makeApronMesh(zoneApronShape(i, 0, 1), {
      color: 0xffd978,
      opacity: 0.38,
      height: y + 0.00015,
      renderOrder: 1,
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
  // Stay mid-apron as betting margin changes (was a fixed 0.2m inset).
  const inset = Math.min(BETTING_LINE.margin * 0.45, BETTING_LINE.margin - 0.04)
  const glyph = Math.min(0.12, Math.max(0.08, BETTING_LINE.margin * 0.48))

  for (let i = 0; i < SEAT_COUNT; i++) {
    const { position, nx, nz } = seatZonePoint(i, Math.max(0.04, inset), height + 0.0038)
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
      new THREE.PlaneGeometry(glyph, glyph),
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

/** World XZ anchors for cup wells (mid-rail at each zone divider). */
export function getCupWellAnchors() {
  const railInset = CUP_WELL.railInset ?? 0.55
  const inner = getBettingLineOutline()
  return zoneBoundaryPoints().map((outer) => {
    const nearest = nearestOnPolyline(outer.x, outer.z, inner)
    let ox = outer.x - nearest.x
    let oz = outer.z - nearest.z
    const ol = Math.hypot(ox, oz) || 1
    ox /= ol
    oz /= ol
    return {
      x: outer.x + ox * (TABLE.rail * railInset),
      z: outer.z + oz * (TABLE.rail * railInset),
    }
  })
}

/**
 * Cup-holder wells on the padded rail at every seat-zone divider,
 * including the two dealer-bay flanks.
 *
 * Pair with `createTable({ cupHoles: getCupWellAnchors() })` so leather is
 * actually cut open. Soft in-well light + slight emissive liner show structure.
 */
export function createRailCupWells(height = TABLE.height) {
  const group = new THREE.Group()
  if (CUP_WELL.enabled === false) return group

  const railTop = railCrownY(height)
  const wellDepth = Math.max(0.04, CUP_WELL.depth ?? 0.09)
  const lipTube = Math.max(0.002, CUP_WELL.lipTube ?? 0.007)
  const mouthR = Math.max(0.02, CUP_WELL.mouthR ?? 0.056)
  const wallTopR = Math.max(0.015, CUP_WELL.wallTopR ?? mouthR * 0.9)
  const wallBotR = Math.max(0.012, CUP_WELL.wallBotR ?? mouthR * 0.72)
  const sleeveH = wellDepth

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xd8be7a,
    roughness: 0.32,
    metalness: 0.78,
  })
  const linerTopMat = new THREE.MeshStandardMaterial({
    color: 0x6a5a4c,
    roughness: 0.55,
    metalness: 0.25,
    emissive: 0x2a2218,
    emissiveIntensity: 0.12,
    side: THREE.DoubleSide,
  })
  const linerBotMat = new THREE.MeshStandardMaterial({
    color: 0x2a221c,
    roughness: 0.72,
    metalness: 0.12,
    emissive: 0x14100c,
    emissiveIntensity: 0.16,
    side: THREE.DoubleSide,
  })
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x1c1814,
    roughness: 0.8,
    metalness: 0.08,
    emissive: 0x1a160e,
    emissiveIntensity: 0.18,
  })
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x5a4036,
    roughness: 0.75,
    metalness: 0.06,
  })

  const lipGeo = new THREE.TorusGeometry(mouthR, lipTube, 10, 40)
  const flangeGeo = new THREE.RingGeometry(mouthR * 0.92, mouthR + lipTube * 0.4, 40)
  flangeGeo.rotateX(-Math.PI / 2)
  const upperH = sleeveH * 0.35
  const lowerH = sleeveH * 0.65
  const midR = wallTopR * 0.55 + wallBotR * 0.45
  const wallTopGeo = new THREE.CylinderGeometry(wallTopR, midR, upperH, 40, 1, true)
  const wallBotGeo = new THREE.CylinderGeometry(midR, wallBotR, lowerH, 40, 1, true)
  const floorGeo = new THREE.CircleGeometry(wallBotR * 0.98, 40)
  floorGeo.rotateX(-Math.PI / 2)
  const bottomRingGeo = new THREE.TorusGeometry(wallBotR * 0.7, lipTube * 0.45, 8, 28)
  const collarGeo = new THREE.TorusGeometry(mouthR + lipTube * 1.1, lipTube * 0.75, 8, 36)
  // Warm fill glow — cheap sphere that reads as “light in the cup”.
  const glowGeo = new THREE.SphereGeometry(wallBotR * 0.55, 12, 10)
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xffe2a8,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
  })

  const anchors = getCupWellAnchors()
  for (const { x, z } of anchors) {
    const collar = new THREE.Mesh(collarGeo, collarMat)
    collar.rotation.x = -Math.PI / 2
    collar.position.set(x, railTop + lipTube * 0.1, z)

    const flange = new THREE.Mesh(flangeGeo, rimMat)
    flange.position.set(x, railTop + 0.0008, z)

    const lip = new THREE.Mesh(lipGeo, rimMat)
    lip.rotation.x = -Math.PI / 2
    lip.position.set(x, railTop + lipTube * 0.65, z)
    lip.castShadow = true

    const wallTop = new THREE.Mesh(wallTopGeo, linerTopMat)
    wallTop.position.set(x, railTop - upperH * 0.5, z)
    wallTop.receiveShadow = true

    const wallBot = new THREE.Mesh(wallBotGeo, linerBotMat)
    wallBot.position.set(x, railTop - upperH - lowerH * 0.5, z)
    wallBot.receiveShadow = true

    const floor = new THREE.Mesh(floorGeo, floorMat)
    floor.position.set(x, railTop - sleeveH + 0.001, z)
    floor.receiveShadow = true

    const bottomRing = new THREE.Mesh(bottomRingGeo, rimMat)
    bottomRing.rotation.x = -Math.PI / 2
    bottomRing.position.set(x, railTop - sleeveH + lipTube * 0.85, z)

    const glow = new THREE.Mesh(glowGeo, glowMat)
    glow.position.set(x, railTop - sleeveH * 0.55, z)
    glow.renderOrder = 3

    // Tiny warm point light — distance capped so it only fills this well.
    const wellLight = new THREE.PointLight(0xffd9a0, 0.18, wellDepth * 2.2, 2)
    wellLight.position.set(x, railTop - wellDepth * 0.4, z)

    group.add(collar, flange, lip, wallTop, wallBot, floor, bottomRing, glow, wellLight)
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
