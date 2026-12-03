import * as THREE from 'three'
import { CARD_SIZE, CARD_THICKNESS } from './cards.js'
import { TABLE } from './table.js'
import savedHolePoses from './poseLab/saved-hole-poses.json'

/**
 * Shared my-hole pose configs — used by PokerScene and the pose lab.
 * Source of truth: `poseLab/saved-hole-poses.json` (overwrite that file from lab export).
 */

export const CARD_Y = TABLE.height + 0.004

const savedDefaults = savedHolePoses?.codeDefaults ?? {}

/** Settled face-up hand pose (parametric fallback). */
export const MY_HOLE_REST = Object.freeze({
  scale: 1.42,
  tilt: 0.7,
  fan: 0.16,
  pivotY: 0.012,
  anchor: 'inner',
  /** Face-up fan pivot (opposite of face-down D / `tr`). */
  hinge: 'bl',
  stackY: CARD_THICKNESS * 8,
  ...(savedDefaults.MY_HOLE_REST && typeof savedDefaults.MY_HOLE_REST === 'object'
    ? savedDefaults.MY_HOLE_REST
    : {}),
  stackY: CARD_THICKNESS * 8,
})

/** Face-down land pose — parametric fallback when no lab keyframe. */
export const MY_HOLE_FLAT = Object.freeze({
  ...MY_HOLE_REST,
  tilt: 0,
  pivotY: 0,
  roll: 0,
  hinge: 'tr',
  ...(savedDefaults.MY_HOLE_FLAT && typeof savedDefaults.MY_HOLE_FLAT === 'object'
    ? savedDefaults.MY_HOLE_FLAT
    : {}),
  stackY: CARD_THICKNESS * 8,
})

const savedPeekAnim = savedHolePoses?.peekAnim ?? {}
const savedPeekDefaults = savedDefaults.MY_HOLE_PEEK ?? {}

/**
 * 咪牌 → 翻开展示 timing（实验室左侧面板可调，再写入 saved-hole-poses.json）.
 * 状态2→3：位姿与翻面均走最短路径（直线插值 + 四元数 slerp），不做多余翻转。
 * - firstSlot: 0 左先 / 1 右先
 * - flipLift: 翻转时轻微抬起（不影响朝向）
 */
export const MY_HOLE_PEEK = Object.freeze({
  tipDuration: 0.85,
  holdDuration: 0.7,
  settleDuration: 0.75,
  delayAfterLand: 0.55,
  stagger: 0,
  tipAngle: 0.58,
  firstSlot: 1,
  flipLift: 0.08,
  ...savedPeekDefaults,
  ...savedPeekAnim,
})

export function emptyPeekAnim() {
  return {
    tipDuration: MY_HOLE_PEEK.tipDuration,
    holdDuration: MY_HOLE_PEEK.holdDuration,
    settleDuration: MY_HOLE_PEEK.settleDuration,
    delayAfterLand: MY_HOLE_PEEK.delayAfterLand,
    stagger: MY_HOLE_PEEK.stagger,
    firstSlot: MY_HOLE_PEEK.firstSlot === 1 ? 1 : 0,
    flipLift: MY_HOLE_PEEK.flipLift,
  }
}

export function clonePeekAnim(src) {
  const d = emptyPeekAnim()
  if (!src || typeof src !== 'object') return d
  const num = (v, fallback) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }
  return {
    tipDuration: Math.max(0.05, num(src.tipDuration, d.tipDuration)),
    holdDuration: Math.max(0, num(src.holdDuration, d.holdDuration)),
    settleDuration: Math.max(0.05, num(src.settleDuration, d.settleDuration)),
    delayAfterLand: Math.max(0, num(src.delayAfterLand, d.delayAfterLand)),
    stagger: Math.max(0, num(src.stagger, d.stagger)),
    firstSlot: Number(src.firstSlot) === 1 ? 1 : 0,
    flipLift: Math.max(0, num(src.flipLift, d.flipLift)),
  }
}

const _qFlipDown = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI)
const _qPoseA = new THREE.Quaternion()
const _qPoseB = new THREE.Quaternion()
const _qSettleFrom = new THREE.Quaternion()
const _ePoseA = new THREE.Euler(0, 0, 0, 'YXZ')
const _ePoseB = new THREE.Euler(0, 0, 0, 'YXZ')
const _settleCorner = new THREE.Vector3()

function clamp01(e) {
  return Math.min(1, Math.max(0, Number(e) || 0))
}

/** Lowest world-Y of the card’s thin box under current holder pose. */
function peekSettleMinCornerY(card) {
  const s = card.scale.x || 1
  const hw = (CARD_SIZE.width * s) / 2
  const hh = (CARD_SIZE.height * s) / 2
  const ht = CARD_THICKNESS / 2
  let minY = Infinity
  for (const x of [-hw, hw]) {
    for (const y of [-ht, ht]) {
      for (const z of [-hh, hh]) {
        _settleCorner.set(x, y, z).applyQuaternion(card.quaternion).add(card.position)
        if (_settleCorner.y < minY) minY = _settleCorner.y
      }
    }
  }
  return minY
}

/**
 * 状态2→3：位置直线插值；朝向把「盖牌 Z=π」烘焙进 holder 后一次最短 slerp。
 * 中途加抬起弧，并按牌角相对桌面抬高，避免最短弧穿模。
 */
export function applyPeekSettlePose(card, flat, rest, e, { flipLift = 0 } = {}) {
  if (!card || !flat || !rest) return
  const t = clamp01(e)
  card.position.lerpVectors(flat.position, rest.position, t)
  _ePoseA.set(flat.tilt, flat.yaw, flat.roll || 0, 'YXZ')
  _ePoseB.set(rest.tilt, rest.yaw, rest.roll || 0, 'YXZ')
  _qPoseA.setFromEuler(_ePoseA)
  _qPoseB.setFromEuler(_ePoseB)
  // start visual = flat holder × face-down; end = rest (flip identity)
  _qSettleFrom.copy(_qPoseA).multiply(_qFlipDown)
  card.quaternion.slerpQuaternions(_qSettleFrom, _qPoseB, t)
  const flip = card.userData?.flip
  if (flip) {
    flip.rotation.set(0, 0, 0)
    flip.position.set(0, 0, 0)
  }
  const fs = flat.scale ?? 1
  const rs = rest.scale ?? 1
  card.scale.setScalar(fs + (rs - fs) * t)

  // Arc lift (ends at 0) + clearance so corners never sink through felt.
  const lift = Math.sin(Math.PI * t) * Math.max(0, Number(flipLift) || 0)
  card.position.y += lift
  const tableY = TABLE.height
  const margin = 0.003
  const minY = peekSettleMinCornerY(card)
  if (minY < tableY + margin) card.position.y += tableY + margin - minY
}

/** Reset flip group lift / stray offsets after settle. */
export function clearPeekFlipPivot(card) {
  const flip = card?.userData?.flip
  if (!flip) return
  const { front, back, edge } = card.userData
  flip.position.set(0, 0, 0)
  const halfT = CARD_THICKNESS / 2
  if (front) front.position.set(0, halfT, 0)
  if (back) back.position.set(0, -halfT, 0)
  if (edge) edge.position.set(0, 0, 0)
}

export function setPeekFlipLift(flip, liftY = 0) {
  if (!flip) return
  flip.position.x = 0
  flip.position.z = 0
  flip.position.y = liftY
}

export const HOLE_POSE_STAGES = Object.freeze(['flat', 'peek', 'rest'])

/** Default lab seat — UI 5 号位 (0-based index 4). */
export const POSE_LAB_SEAT = 4

function freezeKeyframe(card, fallbackFaceUp) {
  const local = card?.local ?? {}
  return Object.freeze({
    slot: Number(card?.slot) === 1 ? 1 : 0,
    // y≥0 keeps centres above felt overlays (gold line / zone wash ≈ +0.0005).
    local: Object.freeze({
      right: Number(local.right) || 0,
      out: Number(local.out) || 0,
      y: Number(local.y) || 0,
    }),
    yawOffset: Number(card?.yawOffset) || 0,
    tilt: Number(card?.tilt) || 0,
    roll: Number(card?.roll) || 0,
    scale: Number(card?.scale) || MY_HOLE_REST.scale,
    faceUp: card?.faceUp == null ? fallbackFaceUp : Boolean(card.faceUp),
  })
}

function keyframesFromSaved(stage, fallbackFaceUp) {
  const cards = savedHolePoses?.stages?.[stage]
  if (!Array.isArray(cards) || cards.length < 2) return null
  return Object.freeze([freezeKeyframe(cards[0], fallbackFaceUp), freezeKeyframe(cards[1], fallbackFaceUp)])
}

function bendFromSaved(slot) {
  const bend = savedHolePoses?.bendControlsByStage?.peek?.[slot]
  if (!bend || typeof bend !== 'object') return null
  return Object.freeze({
    mode: bend.mode === 'cylinder' ? 'cylinder' : 'cylinder',
    hingeT: Number(bend.hingeT) || 0.75,
    tipT: Number(bend.tipT) || 0.25,
    amount: Number(bend.amount) || 0,
  })
}

/** User-tuned flat land (seat-relative) from saved-hole-poses.json. */
export const HOLE_FLAT_KEYFRAMES =
  keyframesFromSaved('flat', false) ??
  Object.freeze([
    Object.freeze({
      slot: 0,
      local: Object.freeze({ right: 0.00248, out: 0.01376, y: 0 }),
      yawOffset: 0.44446,
      tilt: 0,
      roll: 0,
      scale: 1.42,
      faceUp: false,
    }),
    Object.freeze({
      slot: 1,
      local: Object.freeze({ right: -0.00614, out: 0.00475, y: 0.001 }),
      yawOffset: 0.21612,
      tilt: 0,
      roll: 0,
      scale: 1.42,
      faceUp: false,
    }),
  ])

/**
 * 咪牌 hold pose (seat-relative). Previously ignored — game always reused flat.
 * Curl still comes from HOLE_PEEK_BEND_KEYFRAMES.
 */
export const HOLE_PEEK_KEYFRAMES = keyframesFromSaved('peek', false) ?? HOLE_FLAT_KEYFRAMES

/** Per-card 咪牌 cylinder curl (lab-tuned). `amount` is peak; animate 0→1 scales it. */
export const HOLE_PEEK_BEND_KEYFRAMES = Object.freeze([
  bendFromSaved(0) ??
    Object.freeze({
      mode: 'cylinder',
      hingeT: 0.5808927268997999,
      tipT: 0.25,
      amount: 4,
    }),
  bendFromSaved(1) ??
    Object.freeze({
      mode: 'cylinder',
      hingeT: 0.5198850322310182,
      tipT: 0.22995151353563892,
      amount: 4,
    }),
])

/** User-tuned face-up rest (seat-relative) from saved-hole-poses.json. */
export const HOLE_REST_KEYFRAMES =
  keyframesFromSaved('rest', true) ??
  Object.freeze([
    Object.freeze({
      slot: 0,
      local: Object.freeze({ right: 0.0092, out: -0.02498, y: 0.06022 }),
      yawOffset: 3.04459,
      tilt: -0.70561,
      roll: 0.00921,
      scale: 1.42,
      faceUp: true,
    }),
    Object.freeze({
      slot: 1,
      local: Object.freeze({ right: -0.01015, out: -0.01598, y: 0.06316 }),
      yawOffset: -2.91631,
      tilt: -0.69192,
      roll: -0.14939,
      scale: 1.42,
      faceUp: true,
    }),
  ])

/** Scale a peek bend keyframe by eased 0..1 progress. */
export function peekBendAt(slot, t01 = 1) {
  const key = HOLE_PEEK_BEND_KEYFRAMES[slot === 1 ? 1 : 0] ?? HOLE_PEEK_BEND_KEYFRAMES[0]
  const a = THREE.MathUtils.clamp(Number(t01) || 0, 0, 1)
  return {
    mode: key.mode,
    hingeT: key.hingeT,
    tipT: key.tipT,
    amount: key.amount * a,
  }
}

export function emptyStageCards() {
  return [
    {
      slot: 0,
      position: { x: 0, y: 0, z: 0 },
      tilt: 0,
      yaw: 0,
      roll: 0,
      scale: MY_HOLE_REST.scale,
      faceUp: false,
    },
    {
      slot: 1,
      position: { x: 0, y: 0, z: 0 },
      tilt: 0,
      yaw: 0,
      roll: 0,
      scale: MY_HOLE_REST.scale,
      faceUp: false,
    },
  ]
}

/** Aspect helper kept next to poses for lab readouts. */
export const CARD_ASPECT = CARD_SIZE.width / CARD_SIZE.height

export function seatBasis(layout) {
  const baseYaw = layout.holeYaw ?? layout.yaw
  const right = new THREE.Vector3(Math.cos(baseYaw), 0, -Math.sin(baseYaw))
  const out = new THREE.Vector3(-Math.sin(baseYaw), 0, -Math.cos(baseYaw))
  // Slot assign sets holeAnchor. Pose lab leaves it empty and stays on apronInner.
  const base = layout.holeAnchor ?? layout.apronInner ?? layout.apronCenter ?? layout.hole
  return { baseYaw, right, out, base }
}

/** Seat-relative lab keyframe → world placement. */
export function placementFromKeyframe(layout, keyframe) {
  const { baseYaw, right, out, base } = seatBasis(layout)
  const position = base.clone()
  position.addScaledVector(right, keyframe.local.right)
  position.addScaledVector(out, keyframe.local.out)
  position.y = CARD_Y + keyframe.local.y
  return {
    position,
    yaw: baseYaw + keyframe.yawOffset,
    tilt: Number(keyframe.tilt) || 0,
    roll: Number(keyframe.roll) || 0,
    scale: keyframe.scale ?? MY_HOLE_REST.scale,
  }
}

/**
 * Rigid tip around face-down back-art D (holder `tr`) lifting B.
 * `flat` must already be the land placement for that card.
 */
export function tipPlacementAroundD(flat, amount, tipAngle = MY_HOLE_PEEK.tipAngle, slot = 0) {
  const a = THREE.MathUtils.clamp(Number(amount) || 0, 0, 1)
  const tip = a * tipAngle * (slot === 0 ? 0.88 : 1)
  if (a <= 1e-5) {
    return {
      position: flat.position.clone(),
      yaw: flat.yaw,
      tilt: flat.tilt,
      roll: flat.roll || 0,
      scale: flat.scale,
    }
  }
  const tilt = flat.tilt - tip * 0.75
  const roll = (flat.roll || 0) - tip * 0.75
  const { yaw, scale } = flat
  const halfW = (CARD_SIZE.width * scale) / 2
  const halfH = (CARD_SIZE.height * scale) / 2
  // Face-down back-art D → holder `tr` (+X, −Z).
  const dLocal = new THREE.Vector3(halfW, 0, -halfH)
  const dFlat = dLocal.clone().applyEuler(new THREE.Euler(flat.tilt, yaw, flat.roll || 0, 'YXZ'))
  const dWorld = flat.position.clone().add(dFlat)
  const dTip = dLocal.clone().applyEuler(new THREE.Euler(tilt, yaw, roll, 'YXZ'))
  return {
    position: dWorld.sub(dTip),
    yaw,
    tilt,
    roll,
    scale,
  }
}

export function flatKeyframePlacement(layout, slot) {
  const key = HOLE_FLAT_KEYFRAMES[slot] ?? HOLE_FLAT_KEYFRAMES[0]
  return placementFromKeyframe(layout, key)
}

export function peekKeyframePlacement(layout, slot) {
  const key = HOLE_PEEK_KEYFRAMES[slot] ?? HOLE_PEEK_KEYFRAMES[0] ?? HOLE_FLAT_KEYFRAMES[0]
  return placementFromKeyframe(layout, key)
}

export function restKeyframePlacement(layout, slot) {
  const key = HOLE_REST_KEYFRAMES[slot] ?? HOLE_REST_KEYFRAMES[0]
  return placementFromKeyframe(layout, key)
}

/** Lab / game 咪牌 holder pose (bend applied separately via peekBendAt). */
export function peekFromFlatKeyframe(layout, slot, _amount = 0) {
  return peekKeyframePlacement(layout, slot)
}

/** Lerp two placements (used flat→peek tip, peek→rest settle). */
export function lerpHolePlacement(from, to, t01) {
  const t = THREE.MathUtils.clamp(Number(t01) || 0, 0, 1)
  if (!from || !to) return from || to
  const position = from.position.clone().lerp(to.position, t)
  return {
    position,
    yaw: from.yaw + shortestAngle(from.yaw, to.yaw) * t,
    tilt: from.tilt + (to.tilt - from.tilt) * t,
    roll: (from.roll || 0) + ((to.roll || 0) - (from.roll || 0)) * t,
    scale: (from.scale ?? 1) + ((to.scale ?? 1) - (from.scale ?? 1)) * t,
  }
}

function shortestAngle(from, to) {
  let d = to - from
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return d
}
