import * as THREE from 'three'
import { playSound } from '../audio/sfx.js'
import { CHIP } from './chips.js'

function easeOutCubic(t) {
  return 1 - (1 - t) ** 3
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

/** Slow start → faster finish (milder than cubic so it doesn't look frozen). */
function easeSlowThenFast(t) {
  return t * t * (1.15 - 0.15 * t)
}

/** Quadratic Bezier through control point `c`. */
function bezier2(a, c, b, t) {
  const u = 1 - t
  return u * u * a + 2 * u * t * c + t * t * b
}

/**
 * Rigid-pile tip: facing edges rise (Y + rotZ from an outer-pivot lean),
 * but X stays planted so the two piles keep kissing — no wide top gap.
 * `angle` uses leanSign = -hand.
 */
function tipPose(homeX, homeY, homeZ, hand, angle, gap, originX = 0) {
  const pivotX = originX + hand * (gap + CHIP.radius)
  const dx = homeX - pivotX
  const dy = homeY
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  // Lift from rigid tip about the outer rim…
  const liftY = dx * s + dy * c
  // …but keep column X (plus a tiny inward kiss) so piles stay side-by-side.
  const kiss = -hand * Math.abs(s) * CHIP.radius * 0.12
  return {
    x: homeX + kiss,
    y: liftY,
    z: homeZ,
    rotZ: angle,
  }
}

/** Round chips only — plaques stay put during flourishes. */
export function collectRoundPieces(group) {
  return [...group.children].filter((child) => child.userData.pieceHeight === CHIP.height)
}

function flattenByColumns(pieces) {
  return [...pieces].sort((a, b) => {
    const dx = a.position.x - b.position.x
    if (Math.abs(dx) > 0.01) return dx
    return a.position.y - b.position.y
  })
}

/** Cap how many round chips join a shuffle — tall stacks stay put underneath. */
const SHUFFLE_MAX_CHIPS = 16

/**
 * Local rail offset for the play pile.
 * Rail yaw: local +X is the player's right, local +Z points out at the skirt.
 * Drops travel on −Z, toward the table centre.
 */
export const SHUFFLE_STAGE = { x: -0.28, z: CHIP.radius * 1.1 }

/** Group tray chips into columns along local X (bottom→top within each). */
function bucketTrayColumns(tray) {
  const sorted = flattenByColumns(tray)
  const cols = []
  for (const chip of sorted) {
    const last = cols[cols.length - 1]
    if (!last || Math.abs(chip.position.x - last.x) > 0.01) {
      cols.push({ x: chip.position.x, chips: [chip] })
    } else {
      last.chips.push(chip)
    }
  }
  return cols
}

/**
 * First draw: take up to {@link SHUFFLE_MAX_CHIPS} evenly across the whole tray
 * (round-robin from every column’s top), not just one tall stack’s upper chips.
 */
function pickTrayChipsEvenly(allRounds) {
  const tray = allRounds.filter((c) => !c.userData.playPile)
  if (tray.length < 2) return []
  const take = Math.min(SHUFFLE_MAX_CHIPS, tray.length)
  const cols = bucketTrayColumns(tray)
  if (!cols.length) return []

  // Randomize which column we start from so the draw isn’t always left→right.
  const order = cols.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }

  const stacks = cols.map((col) => col.chips.slice())
  const picked = []
  while (picked.length < take) {
    let progressed = false
    for (const ci of order) {
      if (picked.length >= take) break
      const stack = stacks[ci]
      if (stack.length) {
        picked.push(stack.pop())
        progressed = true
      }
    }
    if (!progressed) break
  }
  return picked.sort((a, b) => a.position.y - b.position.y)
}

/** Chips already living on the zone-edge play pile. */
function collectPlayPileChips(allRounds) {
  return allRounds
    .filter((c) => c.userData.playPile)
    .sort((a, b) => a.position.y - b.position.y)
    .slice(-SHUFFLE_MAX_CHIPS)
}

/**
 * Two-pile riffle:
 * First trigger: evenly pull chips from the whole rail tray → zone-edge stage.
 * Later triggers: only re-riffle the play-pile chips (main tray untouched).
 * Chips stay on the play pile until tidy (G). `reverse` swaps F/H lead.
 */
export function animateChipShuffle(
  group,
  addTween,
  { reverse = false, stage = null, onDone } = {},
) {
  const allRounds = [...collectRoundPieces(group)].sort((a, b) => a.position.y - b.position.y)
  const existing = collectPlayPileChips(allRounds)
  // A live play pile is riffled by itself. If the flag was lost (stack rebuilt
  // after a win), draw from the tray again so the flourish can still start.
  const fromTray = existing.length < 2
  const sorted = fromTray ? pickTrayChipsEvenly(allRounds) : existing
  if (sorted.length < 2) {
    onDone?.()
    return false
  }

  const mid = Math.ceil(sorted.length / 2)
  let left = sorted.slice(0, mid)
  let right = sorted.slice(mid)
  if (reverse) [left, right] = [right, left]

  // Interleave L0,R0,L1,R1… — also the insert order.
  const order = []
  const n = Math.max(left.length, right.length)
  for (let i = 0; i < n; i++) {
    if (i < left.length) order.push({ chip: left[i], hand: -1, layer: i })
    if (i < right.length) order.push({ chip: right[i], hand: 1, layer: i })
  }

  const h = CHIP.height
  // Centres one diameter apart → rims touch, no air gap between piles.
  const gap = CHIP.radius
  const ox = Number.isFinite(stage?.x) ? stage.x : SHUFFLE_STAGE.x
  const oz = Number.isFinite(stage?.z) ? stage.z : SHUFFLE_STAGE.z
  // Rim rise ≈ 1.5–2.5 chip heights → roomier seam for the insert.
  const tiltRise = h * (1.5 + Math.random() * 1.0)
  const tiltMax = Math.asin(Math.min(0.92, tiltRise / CHIP.radius))
  // Play pile sits on the felt at the zone edge.
  const pileY = (layer) => h * (layer + 0.5)
  const weaveY = (index) => h * (index + 0.5)
  // How far a chip may slide in (fraction of gap closed). Shallow → deeper.
  const INSERT_MIN = 0.08
  const INSERT_MAX = 0.32

  // —— Phase 1: form two side piles (from tray only on the first draw) ——
  const splitDur = fromTray ? 0.14 : 0.1
  const placePile = (pile, sideX) => {
    pile.forEach((chip, i) => {
      const from = chip.position.clone()
      const fromRot = chip.rotation.clone()
      const to = new THREE.Vector3(ox + sideX, pileY(i), oz)
      chip.userData.playPile = true
      addTween({
        target: chip,
        duration: splitDur,
        update: (t) => {
          const e = easeInOutCubic(t)
          chip.position.x = THREE.MathUtils.lerp(from.x, to.x, e)
          chip.position.z = THREE.MathUtils.lerp(from.z, to.z, e)
          chip.position.y = THREE.MathUtils.lerp(from.y, to.y, e)
          chip.rotation.x = THREE.MathUtils.lerp(fromRot.x, 0, e)
          chip.rotation.z = THREE.MathUtils.lerp(fromRot.z, 0, e)
          chip.rotation.y = THREE.MathUtils.lerp(fromRot.y, i * 0.05, e)
        },
      })
    })
  }
  placePile(left, -gap)
  placePile(right, gap)

  // —— Phase 2: tip cascades bottom→top; each chip inserts as soon as it has tipped.
  const tipDelay = splitDur + 0.02
  const tipStep = 0.055
  const tipLayerDur = 0.18
  const pileH = Math.max(left.length, right.length, 1)
  const waveStep = 0.05
  const slideDur = 0.4
  /** Bottom leans less; top of the pile reaches full tiltMax. */
  const layerTilt = (layer) =>
    tiltMax * THREE.MathUtils.lerp(0.36, 1, pileH <= 1 ? 1 : layer / (pileH - 1))
  /** This layer is ready to slide once its own tip finishes (+ brief hold). */
  const tipReadyAt = (layer) => tipDelay + layer * tipStep + tipLayerDur + 0.04
  const nChips = order.length
  const dropChance = Math.min(0.5, 0.05 + Math.max(0, nChips - 4) * 0.02)
  const dropEvent = nChips >= 4 && Math.random() < dropChance
  const dropCount = dropEvent ? Math.min(nChips, 1 + Math.floor(Math.random() * 3)) : 0
  const failIndices = new Set()
  for (let i = 0; i < dropCount; i++) failIndices.add(nChips - 1 - i)

  // Pre-place fall landings so dropped chips fan out and don’t clip each other.
  const fallSpots = []
  {
    const R = CHIP.radius
    const minDist = R * 2.2
    const failList = [...failIndices].sort((a, b) => a - b)
    for (let i = 0; i < failList.length; i++) {
      let spot = null
      for (let tries = 0; tries < 48 && !spot; tries++) {
        const fan = (i - (failList.length - 1) / 2) * R * 2.4
        const along = ox + fan + (Math.random() - 0.5) * R * 2.8
        // Local +Z points out at the skirt; table centre is −Z.
        const inward = oz - R * (2.6 + i * 0.85 + Math.random() * 2.4)
        const candidate = { x: along, z: inward }
        if (fallSpots.every((s) => Math.hypot(s.x - candidate.x, s.z - candidate.z) >= minDist)) {
          spot = candidate
        }
      }
      if (!spot) {
        const prev = fallSpots[fallSpots.length - 1] || { x: ox, z: oz - R * 3 }
        spot = {
          x: prev.x + minDist * (i % 2 === 0 ? 1.05 : -1.05),
          z: prev.z - minDist * 0.75,
        }
      }
      fallSpots.push(spot)
    }
  }
  let fallSpotIndex = 0

  const restAt = []
  const fallRot = []
  const finalAt = order.map((_, stackIndex) =>
    new THREE.Vector3(ox + (stackIndex % 2 === 0 ? -1 : 1) * 0.0008, weaveY(stackIndex), oz),
  )

  order.forEach((item, stackIndex) => {
    const { chip, hand, layer } = item
    const home = new THREE.Vector3(ox + hand * gap, pileY(layer), oz)
    const rotY = layer * 0.05
    // Facing (inner) edges rise; outer rims stay on the felt.
    const leanSign = -hand
    const depth = INSERT_MIN + Math.random() * (INSERT_MAX - INSERT_MIN)
    const slotted = new THREE.Vector3(
      ox + hand * gap * (1 - depth),
      weaveY(stackIndex),
      oz + (Math.random() - 0.5) * 0.004,
    )
    const willFail = failIndices.has(stackIndex)
    const spot = willFail ? fallSpots[fallSpotIndex++] : null
    const along = spot?.x ?? ox
    const inward = spot?.z ?? oz
    const fallen = new THREE.Vector3(along, h * 0.5, inward)
    const clear = new THREE.Vector3(
      home.x * 0.3 + along * 0.55 + (Math.random() - 0.5) * CHIP.radius,
      Math.max(home.y, weaveY(nChips)) + CHIP.radius * (2.0 + Math.random() * 0.8),
      (oz + inward) * 0.5 - CHIP.radius * (0.4 + Math.random() * 0.8),
    )
    const rollTurns = (0.7 + Math.random() * 0.7) * Math.PI * (along >= ox ? 1 : -1)
    const myTilt = layerTilt(layer)
    const lean = leanSign * myTilt
    const fullTip = tipPose(home.x, home.y, home.z, hand, lean, gap, ox)
    fallRot[stackIndex] = {
      yaw: rotY + rollTurns * 0.2 + (Math.random() - 0.5) * 0.8,
      roll: rollTurns,
      lean0: lean,
    }
    const final = finalAt[stackIndex]
    restAt[stackIndex] = (willFail ? fallen : final).clone()

    // Tip only until this layer is ready — then insert can start (bottom doesn’t wait).
    const tipDur = layer * tipStep + tipLayerDur
    addTween({
      target: chip,
      delay: tipDelay,
      duration: tipDur,
      update: (t) => {
        const elapsed = t * tipDur
        const own = easeInOutCubic(
          THREE.MathUtils.clamp((elapsed - layer * tipStep) / tipLayerDur, 0, 1),
        )
        // Lower chip already tipping → this one gets pushed up a little early.
        const fromBelow =
          layer === 0
            ? 0
            : easeInOutCubic(
                THREE.MathUtils.clamp((elapsed - (layer - 1) * tipStep) / tipLayerDur, 0, 1),
              ) * 0.42
        const amt = Math.min(1, Math.max(own, fromBelow))
        const tipped = tipPose(home.x, home.y, home.z, hand, lean * amt, gap, ox)
        chip.position.set(tipped.x, tipped.y, tipped.z)
        chip.rotation.set(0, rotY, tipped.rotZ)
      },
      done: () => {
        chip.position.set(fullTip.x, fullTip.y, fullTip.z)
        chip.rotation.set(0, rotY, fullTip.rotZ)
      },
    })

    // L tips slightly before R on the same layer so the weave stays alternate.
    const handStagger = hand > 0 ? waveStep * 0.55 : 0
    const actionDelay = tipReadyAt(layer) + 0.01 + handStagger

    if (willFail) {
      const fallDur = 0.52
      playSound('chips', actionDelay + 0.08, { volumeScale: 0.42, soft: true })
      const landYaw = fallRot[stackIndex].yaw
      addTween({
        target: chip,
        delay: actionDelay,
        duration: fallDur,
        update: (t) => {
          const e = easeInOutCubic(t)
          const bounce = Math.sin(Math.PI * Math.min(1, e * 1.1)) * h * 1.4 * (1 - e)
          chip.position.x = bezier2(fullTip.x, clear.x, fallen.x, e)
          chip.position.y = bezier2(fullTip.y, clear.y, fallen.y, e) + bounce
          chip.position.z = bezier2(fullTip.z, clear.z, fallen.z, e)
          const tumble = Math.sin(Math.PI * e)
          chip.rotation.set(
            tumble * -0.55 * (1 - e),
            THREE.MathUtils.lerp(rotY, landYaw, e),
            lean * (1 - e) + tumble * rollTurns * 0.35 * (1 - e),
          )
        },
        done: () => {
          chip.position.copy(fallen)
          chip.rotation.set(0, landYaw, 0)
        },
      })
      return
    }

    // Insert toward the centre stack while un-leaning — no separate flatten-then-close.
    playSound('chips', actionDelay + slideDur * 0.35, { volumeScale: 0.3, soft: true })
    addTween({
      target: chip,
      delay: actionDelay,
      duration: slideDur,
      update: (t) => {
        const e = easeSlowThenFast(t)
        // Path dips through a shallow seam overlap, ends seated in the column.
        chip.position.x = bezier2(fullTip.x, slotted.x, final.x, e)
        chip.position.y = bezier2(fullTip.y, slotted.y, final.y, e)
        chip.position.z = bezier2(fullTip.z, slotted.z, final.z, e)
        chip.rotation.set(
          0,
          THREE.MathUtils.lerp(rotY, stackIndex * 0.08, e),
          lean * (1 - e),
        )
      },
      done: () => {
        chip.position.copy(final)
        chip.rotation.set(0, stackIndex * 0.08, 0)
      },
    })
  })

  const lastLayer = pileH - 1
  const waveDoneAt = tipReadyAt(lastLayer) + waveStep * 0.55 + slideDur + (dropCount ? 0.55 : 0)

  // —— Fallen chips hop back onto the top after the weave. ——
  const returnDelay = waveDoneAt + 0.08
  const returnDur = 0.4
  let returnIndex = 0
  order.forEach((item, stackIndex) => {
    if (!failIndices.has(stackIndex)) return
    const { chip } = item
    const from = restAt[stackIndex]
    const final = finalAt[stackIndex]
    const rot = fallRot[stackIndex]
    const stagger = returnIndex * 0.06
    returnIndex += 1
    playSound('chips', returnDelay + stagger, { volumeScale: 0.34, soft: true })
    addTween({
      target: chip,
      delay: returnDelay + stagger,
      duration: returnDur,
      update: (t) => {
        const e = easeInOutCubic(t)
        chip.position.x = THREE.MathUtils.lerp(from.x, final.x, e)
        chip.position.y =
          THREE.MathUtils.lerp(from.y, final.y, e) + Math.sin(Math.PI * e) * h * 4.5
        chip.position.z = THREE.MathUtils.lerp(from.z, final.z, e)
        chip.rotation.set(0, THREE.MathUtils.lerp(rot.yaw, stackIndex * 0.08, e), 0)
      },
      done: () => {
        chip.position.copy(final)
        chip.rotation.set(0, stackIndex * 0.08, 0)
      },
    })
  })

  const doneDelay = dropCount > 0 ? returnDelay + returnDur + (dropCount - 1) * 0.06 : waveDoneAt
  const doneDur = dropCount > 0 ? returnDur : 0.05
  addTween({
    delay: doneDelay,
    duration: doneDur,
    update: () => {},
    done: () => onDone?.(),
  })

  return true
}

/** Ease pieces to tidy target poses `{ x, y, z, rotY }`. */
export function animateChipTidy(pieces, targets, addTween, { onDone } = {}) {
  if (!pieces.length || !targets.length) {
    onDone?.()
    return false
  }
  const n = Math.min(pieces.length, targets.length)
  const dur = 0.4
  let done = 0
  for (let i = 0; i < n; i++) {
    const chip = pieces[i]
    const to = targets[i]
    const from = chip.position.clone()
    const fromRot = chip.rotation.y
    addTween({
      target: chip,
      delay: i * 0.01,
      duration: dur,
      update: (t) => {
        const e = easeInOutCubic(t)
        chip.position.x = THREE.MathUtils.lerp(from.x, to.x, e)
        chip.position.z = THREE.MathUtils.lerp(from.z, to.z, e)
        chip.position.y = THREE.MathUtils.lerp(from.y, to.y, e) + Math.sin(Math.PI * t) * 0.022
        chip.rotation.y = fromRot + (to.rotY - fromRot) * e
      },
      done: () => {
        done += 1
        if (done >= n) onDone?.()
      },
    })
  }
  return true
}
