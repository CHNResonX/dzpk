import * as THREE from 'three'
import { BETTING_LINE, TABLE, getBettingLineOutline } from './table.js'
import {
  equalZones,
  nearestOnPolyline,
  pointAtArc,
  seatZoneFrame,
} from './tableLayout.js'
import savedSeatSlots from './poseLab/saved-seat-slots.json'

/**
 * Player-view grid on each seat (facing the table centre):
 *
 *        M   N   O     ← 新增最前方（朝底池）
 *        J   K   L
 *        G   H   I     ← 前方（金线外近侧）
 *     ─ ─ ─ gold ─ ─ ─
 *        A   B   C     ← apron inner (near gold)
 *        D   E   F     ← apron outer (near rail / player)
 *     ══════ rail ════
 *
 * Assign an item to 1–4 cells. They must touch by an edge (left/right or
 * up/down, including across the gold line). The same cell may repeat
 * (weights the centre) and may be shared with another item.
 */

export const SLOT_IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O']

/** @type {Record<string, { band: 'apron' | 'front', row: 0 | 1 | 2, col: 0 | 1 | 2, label: string }>} */
export const SLOT_META = {
  A: { band: 'apron', row: 1, col: 0, label: '围裙内·左' },
  B: { band: 'apron', row: 1, col: 1, label: '围裙内·中' },
  C: { band: 'apron', row: 1, col: 2, label: '围裙内·右' },
  D: { band: 'apron', row: 0, col: 0, label: '围裙外·左' },
  E: { band: 'apron', row: 0, col: 1, label: '围裙外·中' },
  F: { band: 'apron', row: 0, col: 2, label: '围裙外·右' },
  G: { band: 'front', row: 0, col: 0, label: '前方近·左' },
  H: { band: 'front', row: 0, col: 1, label: '前方近·中' },
  I: { band: 'front', row: 0, col: 2, label: '前方近·右' },
  J: { band: 'front', row: 1, col: 0, label: '前方远·左' },
  K: { band: 'front', row: 1, col: 1, label: '前方远·中' },
  L: { band: 'front', row: 1, col: 2, label: '前方远·右' },
  M: { band: 'front', row: 2, col: 0, label: '底池侧·左' },
  N: { band: 'front', row: 2, col: 1, label: '底池侧·中' },
  O: { band: 'front', row: 2, col: 2, label: '底池侧·右' },
}

/** Placeable items on a seat. */
export const SLOT_ITEMS = [
  { id: 'hole', label: '手牌', hint: '1～4 格，可上下连，可重复' },
  { id: 'stack', label: '剩余筹码', hint: '靠自己一侧' },
  { id: 'bet', label: '下注筹码', hint: '底池侧 M–O 行' },
  { id: 'play', label: '筹码动画', hint: '洗筹码落点，单格即可' },
  { id: 'button', label: '庄家钮 (D)', hint: 'Dealer button，标本圈庄家；单格即可' },
  { id: 'hourglass', label: '沙漏', hint: '单格即可' },
]

/** How far past the gold line the front band extends (× apron depth). Three front rows. */
export const FRONT_DEPTH_SHARE = 1.8

/**
 * Default assignments — overwritten by saved-seat-slots.json / lab.
 * Values are 1–4 slot ids (duplicates allowed).
 */
export const DEFAULT_SLOT_ASSIGN = {
  hole: ['B', 'C', 'H', 'I'],
  stack: ['B', 'E', 'D', 'A'],
  bet: ['M', 'N', 'O'],
  play: ['F'],
  button: ['L', 'I'],
  hourglass: ['J', 'G'],
}

/** @type {Record<string, string[]>} */
let activeAssign = normalizeAssign(savedSeatSlots?.assign || DEFAULT_SLOT_ASSIGN)

function normalizeAssign(raw) {
  const out = { ...DEFAULT_SLOT_ASSIGN }
  if (!raw || typeof raw !== 'object') return out
  for (const item of SLOT_ITEMS) {
    const v = raw[item.id]
    if (!Array.isArray(v) || !v.length) continue
    const slots = v.map((s) => String(s).toUpperCase()).filter((s) => SLOT_META[s])
    if (!slots.length) continue
    out[item.id] = slots.slice(0, 4)
  }
  return out
}

export function getSlotAssign() {
  return { ...activeAssign, ...Object.fromEntries(Object.entries(activeAssign).map(([k, v]) => [k, [...v]])) }
}

export function setSlotAssign(partial, { replace = false } = {}) {
  activeAssign = normalizeAssign(replace ? partial : { ...activeAssign, ...partial })
  return getSlotAssign()
}

export function resetSlotAssign() {
  activeAssign = normalizeAssign(savedSeatSlots?.assign || DEFAULT_SLOT_ASSIGN)
  return getSlotAssign()
}

/**
 * Visual row from the player outward: D–F, A–C, G–I, J–L, M–O.
 * Apron row 0 is nearest the player.
 */
function visualRow(meta) {
  return meta.band === 'apron' ? meta.row : meta.row + 2
}

/** Edge-adjacent (not diagonal), including across the gold line. */
function slotsTouch(a, b) {
  if (a === b) return true
  const ma = SLOT_META[a]
  const mb = SLOT_META[b]
  if (!ma || !mb) return false
  const dr = Math.abs(visualRow(ma) - visualRow(mb))
  const dc = Math.abs(ma.col - mb.col)
  return (dr === 1 && dc === 0) || (dr === 0 && dc === 1)
}

/**
 * 1–4 cells. Duplicates allowed. Unique cells must form one edge-connected
 * group (horizontal or vertical).
 */
export function isValidSlotSelection(slots) {
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > 4) return false
  if (slots.some((s) => !SLOT_META[s])) return false
  const unique = [...new Set(slots)]
  if (unique.length === 1) return true
  const seen = new Set([unique[0]])
  const queue = [unique[0]]
  while (queue.length) {
    const cur = queue.pop()
    for (const other of unique) {
      if (seen.has(other) || !slotsTouch(cur, other)) continue
      seen.add(other)
      queue.push(other)
    }
  }
  return seen.size === unique.length
}

/** Keep chip centres this far inside the felt so a stack can't cut the rail skirt. */
const CHIP_FELT_CLEAR = 0.072
/** Outermost chip centre must sit at least this far in from the felt edge. */
const SKIRT_CENTER_CLEAR = 0.058

/**
 * Local depth range along inward normal for a slot (metres from felt edge).
 * Edge = 0, gold ≈ apronDepth, front ends at apronDepth + frontDepth.
 */
function slotDepthRange(meta, apronDepth, frontDepth) {
  if (meta.band === 'apron') {
    const rowH = apronDepth / 2
    const d0 = meta.row * rowH
    return { d0, d1: d0 + rowH }
  }
  // Front: row 0 = near gold (G–I), row 1 = J–L, row 2 = farther toward pot (M–O).
  const rowH = frontDepth / 3
  const d0 = apronDepth + meta.row * rowH
  return { d0, d1: d0 + rowH }
}

/** Inward normal + player-right tangent at an arc length (matches seatZoneFrame). */
function frameAtArc(arc, s) {
  const before = pointAtArc(arc, Math.max(0, s - 0.06))
  const after = pointAtArc(arc, Math.min(arc.length, s + 0.06))
  const p = pointAtArc(arc, s)
  let nx = -(after.z - before.z)
  let nz = after.x - before.x
  const nl = Math.hypot(nx, nz) || 1
  nx /= nl
  nz /= nl
  if (nx * p.x + nz * p.z > 0) {
    nx = -nx
    nz = -nz
  }
  let tx = after.x - before.x
  let tz = after.z - before.z
  const tl = Math.hypot(tx, tz) || 1
  tx /= tl
  tz /= tl
  if (tx * nz - tz * nx < 0) {
    tx = -tx
    tz = -tz
  }
  return { x: p.x, z: p.z, nx, nz, tx, tz, s: p.s }
}

/** Circumradius of the felt edge (∞ on a straight rail). Positive = interior is +normal. */
function arcRadiusAt(arc, s) {
  const ds = 0.22
  const a = pointAtArc(arc, s - ds)
  const b = pointAtArc(arc, s)
  const c = pointAtArc(arc, s + ds)
  const ab = Math.hypot(b.x - a.x, b.z - a.z)
  const bc = Math.hypot(c.x - b.x, c.z - b.z)
  const ca = Math.hypot(a.x - c.x, a.z - c.z)
  const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x))
  if (cross < 1e-4) return Infinity
  return (ab * bc * ca) / (2 * cross)
}

/**
 * Fan sectors along the felt arc (not a straight tangent grid).
 * Each cell is a slice of the annular apron / front band.
 */
export function seatSlotFrame(index, y = TABLE.height + 0.004) {
  const { center, nx, nz, tx, tz } = seatZoneFrame(index)
  const gold = nearestOnPolyline(center.x, center.z, getBettingLineOutline())
  const apronDepth = Math.hypot(gold.x - center.x, gold.z - center.z) || BETTING_LINE.margin
  const frontDepth = apronDepth * FRONT_DEPTH_SHARE

  const zones = equalZones()
  const arc = zones.arc
  const s0 = zones.boundaryS[index]
  const s1 = zones.boundaryS[index + 1]
  const arcRadius = arcRadiusAt(arc, (s0 + s1) * 0.5)
  // Full seat width. A side inset left a felt gutter between neighbours.
  const pad = 0
  const span = 1
  const colW = span / 3
  const steps = 4
  // Player-right = inward × up = (−nz, nx). Arc direction is not that,
  // so mirror columns when needed — UI col 0 must stay on the player's left.
  const midS = (s0 + s1) * 0.5
  const midFrame = frameAtArc(arc, midS)
  const ahead = frameAtArc(arc, s0 + (s1 - s0) * 0.75)
  const alongRight =
    (ahead.x - midFrame.x) * -midFrame.nz + (ahead.z - midFrame.z) * midFrame.nx
  const flipCols = alongRight < 0

  const cell = (slotId) => {
    const meta = SLOT_META[slotId]
    if (!meta) return null
    const { d0, d1 } = slotDepthRange(meta, apronDepth, frontDepth)
    const col = flipCols ? 2 - meta.col : meta.col
    const u0 = pad + col * colW
    const u1 = u0 + colW
    const outer = []
    const inner = []
    for (let i = 0; i <= steps; i++) {
      const t = u0 + ((u1 - u0) * i) / steps
      const sample = frameAtArc(arc, s0 + (s1 - s0) * t)
      outer.push(
        new THREE.Vector3(sample.x + sample.nx * d0, y, sample.z + sample.nz * d0),
      )
      inner.push(
        new THREE.Vector3(sample.x + sample.nx * d1, y, sample.z + sample.nz * d1),
      )
    }
    const mid = frameAtArc(arc, s0 + (s1 - s0) * ((u0 + u1) * 0.5))
    const dc = (d0 + d1) * 0.5
    const position = new THREE.Vector3(mid.x + mid.nx * dc, y, mid.z + mid.nz * dc)
    const yaw = Math.atan2(-mid.nx, -mid.nz)
    const corners = [...outer, ...inner.reverse()]
    return {
      position,
      yaw,
      corners,
      d0,
      d1,
      depth: dc,
      u0,
      u1,
      nx: mid.nx,
      nz: mid.nz,
      tx: mid.tx,
      tz: mid.tz,
      meta,
    }
  }

  return { center, nx, nz, tx, tz, apronDepth, frontDepth, arcRadius, cell, y }
}

/**
 * Centre of one to three cells. A repeated id is counted again, so H+H+I
 * sits closer to H than a plain H+I midpoint.
 */
export function seatSlotPose(index, slots, y = TABLE.height + 0.004) {
  const list = (Array.isArray(slots) ? slots : [slots]).map((s) => String(s).toUpperCase())
  const frame = seatSlotFrame(index, y)
  const cells = list.map((id) => frame.cell(id)).filter(Boolean)
  if (!cells.length) return null
  const position = new THREE.Vector3()
  let nx = 0
  let nz = 0
  let tx = 0
  let tz = 0
  let depth = 0
  for (const cell of cells) {
    position.add(cell.position)
    nx += cell.nx
    nz += cell.nz
    tx += cell.tx
    tz += cell.tz
    depth += cell.depth
  }
  const n = cells.length
  position.multiplyScalar(1 / n)
  const nl = Math.hypot(nx, nz) || 1
  const tl = Math.hypot(tx, tz) || 1
  nx /= nl
  nz /= nl
  tx /= tl
  tz /= tl
  return {
    position,
    yaw: Math.atan2(-nx, -nz),
    nx,
    nz,
    tx,
    tz,
    depth: depth / n,
    arcRadius: frame.arcRadius,
    slots: list,
    region: slotRegionLocal(cells, position, nx, nz),
  }
}

/**
 * Selected cells in the chip-group frame.
 * Local +X is the player's right, local +Z points out toward the rail.
 * `offset*` is the box centre relative to the cell-centroid pose.
 */
function slotRegionLocal(cells, origin, nx, nz) {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const cell of cells) {
    for (const corner of cell.corners) {
      const dx = corner.x - origin.x
      const dz = corner.z - origin.z
      const x = dx * -nz + dz * nx
      const z = -(dx * nx + dz * nz)
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  }
  if (!Number.isFinite(minX)) return null
  return {
    halfX: (maxX - minX) / 2,
    halfZ: (maxZ - minZ) / 2,
    offsetX: (minX + maxX) / 2,
    offsetZ: (minZ + maxZ) / 2,
  }
}

/** Nudge a pose inward so chip bodies stay on the felt, clear of the skirt. */
function clearOfSkirt(pose) {
  if (!pose) return pose
  if (pose.depth < CHIP_FELT_CLEAR) {
    const push = CHIP_FELT_CLEAR - pose.depth
    pose.position.x += pose.nx * push
    pose.position.z += pose.nz * push
    pose.depth = CHIP_FELT_CLEAR
    // Inward nudge is −local Z; keep the box centred on the same cells.
    if (pose.region) pose.region.offsetZ += push
  }
  // Local +Z points out at the rail. Centres past this value cut the skirt.
  if (pose.region) pose.region.maxCenterZ = pose.depth - SKIRT_CENTER_CLEAR
  return pose
}

/** Resolved world pose for a named item on this seat. */
export function seatItemPose(index, itemId, y = TABLE.height + 0.004) {
  const slots = activeAssign[itemId] || DEFAULT_SLOT_ASSIGN[itemId]
  return seatSlotPose(index, slots, y)
}

/** Overlay meshes for lab / debug: all 9 cells on one seat. */
export function createSeatSlotOverlays(index, height = TABLE.height) {
  const group = new THREE.Group()
  group.name = `seat-slots-${index}`
  const y = height + 0.0007
  const frame = seatSlotFrame(index, y)
  for (const id of SLOT_IDS) {
    const cell = frame.cell(id)
    if (!cell) continue
    const shape = new THREE.Shape()
    const c0 = cell.corners[0]
    shape.moveTo(c0.x, -c0.z)
    for (let i = 1; i < cell.corners.length; i++) {
      shape.lineTo(cell.corners[i].x, -cell.corners[i].z)
    }
    shape.closePath()
    const color =
      cell.meta.band === 'apron'
        ? 0x3d8fd4
        : cell.meta.row === 0
          ? 0xd4a03d
          : 0xc46b3a
    const mesh = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = y
    mesh.renderOrder = 2
    mesh.userData.slotId = id
    mesh.userData.seat = index
    group.add(mesh)

    // Tiny label sprite via canvas plane.
    const label = makeSlotLabel(id)
    label.position.copy(cell.position)
    label.position.y = y + 0.002
    label.rotation.x = -Math.PI / 2
    label.rotation.z = -cell.yaw
    label.userData.slotId = id
    group.add(label)
  }

  return group
}

function makeSlotLabel(id) {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, size, size)
  ctx.fillStyle = 'rgba(255, 240, 200, 0.9)'
  ctx.font = '700 40px Georgia, serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(id, size / 2, size / 2 + 2)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return new THREE.Mesh(
    new THREE.PlaneGeometry(0.07, 0.07),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
  )
}

/**
 * Overlay slot-based poses onto a classic getSeatLayout() result.
 * Mutates and returns `layout`.
 */
export function enrichSeatLayout(index, layout, y = TABLE.height + 0.004) {
  if (!layout) return layout
  const hole = seatItemPose(index, 'hole', y)
  const stack = seatItemPose(index, 'stack', y)
  const bet = seatItemPose(index, 'bet', y)
  const button = seatItemPose(index, 'button', y + 0.005)
  const hourglass = seatItemPose(index, 'hourglass', y)

  if (hole) {
    // Cards follow this cell. apronInner stays the pose-lab frame so keyframe
    // offsets keep their meaning when the anchor moves.
    layout.hole.copy(hole.position)
    layout.holeAnchor = hole.position.clone()
    layout.holeYaw = hole.yaw
    layout.yaw = hole.yaw
    layout.tangent.set(hole.tx, 0, hole.tz)
    layout.normal.set(hole.nx, 0, hole.nz)
  }
  if (stack) {
    clearOfSkirt(stack)
    layout.stack.copy(stack.position)
    // Local +X = player's right, so a curved row reads left→right from the seat.
    layout.stackYaw = Math.atan2(-stack.nx, -stack.nz)
    layout.stackRegion = stack.region
  }
  if (bet) {
    clearOfSkirt(bet)
    layout.bet.copy(bet.position)
    layout.betYaw = Math.atan2(-bet.nx, -bet.nz)
  }
  const play = seatItemPose(index, 'play', y)
  if (play && stack) {
    clearOfSkirt(play)
    layout.play = play.position.clone()
    layout.playYaw = layout.stackYaw
    // Shuffle animation runs in the remaining-chip group's local frame.
    const dx = play.position.x - layout.stack.x
    const dz = play.position.z - layout.stack.z
    const cos = Math.cos(layout.stackYaw)
    const sin = Math.sin(layout.stackYaw)
    layout.playOffset = {
      x: dx * cos - dz * sin,
      z: dx * sin + dz * cos,
    }
  }
  layout.arcRadius = stack?.arcRadius ?? bet?.arcRadius ?? hole?.arcRadius
  if (button) layout.button.copy(button.position)
  if (hourglass) {
    layout.hourglass = hourglass.position.clone()
    layout.hourglassYaw = hourglass.yaw
  }
  layout.slots = getSlotAssign()
  return layout
}

export function exportSlotAssignJSON() {
  return JSON.stringify(
    {
      kind: 'dzpk-seat-slots',
      version: 1,
      assign: getSlotAssign(),
      frontDepthShare: FRONT_DEPTH_SHARE,
      grid: {
        apron: [
          ['A', 'B', 'C'],
          ['D', 'E', 'F'],
        ],
        front: [
          ['J', 'K', 'L'],
          ['G', 'H', 'I'],
        ],
      },
    },
    null,
    2,
  )
}
