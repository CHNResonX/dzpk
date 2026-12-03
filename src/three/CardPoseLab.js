import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { createBackdrop } from './backdrop.js'
import {
  CARD_SIZE,
  cloneBendState,
  createCard,
  disposeCard,
  emptyBendState,
  setCardAnisotropy,
  setCardBendControls,
  setCardFace,
  wrapEdgeT,
} from './cards.js'
import {
  HOLE_PEEK_BEND_KEYFRAMES,
  MY_HOLE_FLAT,
  MY_HOLE_PEEK,
  MY_HOLE_REST,
  POSE_LAB_SEAT,
  applyPeekSettlePose,
  clearPeekFlipPivot,
  clonePeekAnim,
  emptyPeekAnim,
  emptyStageCards,
  flatKeyframePlacement,
  peekBendAt,
  peekFromFlatKeyframe,
  restKeyframePlacement,
} from './holePoses.js'

const easeOutCubic = (t) => 1 - (1 - t) ** 3
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
import { createTable, TABLE } from './table.js'
import { getCupWellAnchors, getSeatLayout, seatCameraPose } from './tableLayout.js'

const CARD_Y = TABLE.height + 0.004
const DEMO_CODES = ['As', 'Kh']

function roundPoseNumber(n) {
  return Math.round(n * 1e5) / 1e5
}

function cloneCardPose(card) {
  return {
    slot: card.slot,
    position: { ...card.position },
    tilt: card.tilt,
    yaw: card.yaw,
    roll: card.roll,
    scale: card.scale,
    faceUp: Boolean(card.faceUp),
  }
}

function clonePosesMap(poses) {
  return {
    flat: poses.flat.map(cloneCardPose),
    peek: poses.peek.map(cloneCardPose),
    rest: poses.rest.map(cloneCardPose),
  }
}

function emptyBendPair() {
  return [emptyBendState(), emptyBendState()]
}

function cloneBendPair(pair) {
  if (Array.isArray(pair)) {
    return [cloneBendState(pair[0]), cloneBendState(pair[1])]
  }
  // Legacy single map / face-pair / bend-state → both cards.
  if (pair && typeof pair === 'object') {
    const one = cloneBendState(pair)
    return [one, cloneBendState(one)]
  }
  return emptyBendPair()
}

function cloneBendControlsByStage(src) {
  return {
    flat: cloneBendPair(src?.flat),
    peek: cloneBendPair(src?.peek),
    rest: cloneBendPair(src?.rest),
  }
}

const HISTORY_LIMIT = 80

/**
 * Standalone scene for hand-tuning my-hole card poses (flat / peek / rest).
 * Drag with TransformControls, then copy JSON for the agent.
 */
export class CardPoseLab {
  constructor(container) {
    this.container = container
    this.stage = 'flat'
    this.selected = 0
    this.seat = POSE_LAB_SEAT
    this.poses = {
      flat: emptyStageCards(),
      peek: emptyStageCards(),
      rest: emptyStageCards(),
    }
    this.cards = []
    /** Per-stage, per-card bend state [left, right] → { mode, hingeT, tipT, amount }. */
    this.bendControlsByStage = {
      flat: emptyBendPair(),
      peek: [
        cloneBendState(HOLE_PEEK_BEND_KEYFRAMES[0]),
        cloneBendState(HOLE_PEEK_BEND_KEYFRAMES[1]),
      ],
      rest: emptyBendPair(),
    }
    /** Peek→rest animation timing (left lab panel). */
    this.peekAnim = emptyPeekAnim()
    this._animTweens = []
    this._animPlaying = false
    this._dragging = false
    this._dragHistoryPushed = false
    this._suppressHistory = true
    this._undoStack = []
    this._redoStack = []

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    container.appendChild(this.renderer.domElement)
    setCardAnisotropy(this.renderer.capabilities.getMaxAnisotropy())

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x07090b)
    this.scene.fog = new THREE.Fog(0x07090b, 10, 22)

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 60)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.minDistance = 0.45
    this.controls.maxDistance = 6
    this.controls.maxPolarAngle = 1.45

    this.transform = new TransformControls(this.camera, this.renderer.domElement)
    this.transform.setSpace('local')
    this.transform.setMode('rotate')
    this.transform.addEventListener('dragging-changed', (event) => {
      this._dragging = event.value
      this.controls.enabled = !event.value
      if (event.value) {
        // One history entry for the whole drag.
        if (!this._dragHistoryPushed) {
          this.pushHistory()
          this._dragHistoryPushed = true
        }
      } else {
        this._dragHistoryPushed = false
        this.captureSelectedFromMesh()
      }
    })
    this.transform.addEventListener('objectChange', () => {
      if (this._dragging) this.captureSelectedFromMesh()
    })
    this.scene.add(this.transform.getHelper())

    this.buildWorld()
    this.spawnCards()
    this.frameSeat()
    this.resetStageFromCodeDefaults('flat')
    this.resetStageFromCodeDefaults('peek')
    this.resetStageFromCodeDefaults('rest')
    this.setStage('flat')
    this._suppressHistory = false
    this._undoStack = []
    this._redoStack = []

    this.onKeyDown = this.onKeyDown.bind(this)
    window.addEventListener('keydown', this.onKeyDown)

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()
    this.renderer.setAnimationLoop(this.renderFrame)
  }

  historyEntry() {
    return {
      stage: this.stage,
      selected: this.selected,
      poses: clonePosesMap(this.poses),
      bendControlsByStage: cloneBendControlsByStage(this.bendControlsByStage),
      peekAnim: clonePeekAnim(this.peekAnim),
    }
  }

  pushHistory() {
    if (this._suppressHistory) return
    this._undoStack.push(this.historyEntry())
    if (this._undoStack.length > HISTORY_LIMIT) this._undoStack.shift()
    this._redoStack.length = 0
  }

  canUndo() {
    return this._undoStack.length > 0
  }

  canRedo() {
    return this._redoStack.length > 0
  }

  applyHistoryEntry(entry) {
    if (!entry) return
    this._suppressHistory = true
    this.poses = clonePosesMap(entry.poses)
    this.stage = entry.stage
    this.selected = entry.selected
    if (entry.bendControlsByStage) {
      this.bendControlsByStage = cloneBendControlsByStage(entry.bendControlsByStage)
    }
    if (entry.peekAnim) this.peekAnim = clonePeekAnim(entry.peekAnim)
    this.applyStageToMeshes()
    this.attachTransform()
    this._suppressHistory = false
  }

  undo() {
    if (!this.canUndo()) return false
    this._redoStack.push(this.historyEntry())
    this.applyHistoryEntry(this._undoStack.pop())
    return true
  }

  redo() {
    if (!this.canRedo()) return false
    this._undoStack.push(this.historyEntry())
    this.applyHistoryEntry(this._redoStack.pop())
    return true
  }

  onKeyDown(event) {
    const key = event.key.toLowerCase()
    const mod = event.metaKey || event.ctrlKey
    if (!mod || key !== 'z') return
    // Don't steal undo while typing in number inputs.
    const tag = event.target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    event.preventDefault()
    if (event.shiftKey) this.redo()
    else this.undo()
  }

  buildWorld() {
    const { scene } = this
    scene.add(new THREE.HemisphereLight(0x8899aa, 0x0a0806, 0.55))
    const spot = new THREE.SpotLight(0xfff1d6, 70, 0, 0.72, 0.55, 2)
    spot.position.set(0, 5.4, 0.35)
    spot.target.position.set(0, TABLE.height, 0)
    spot.castShadow = true
    spot.shadow.mapSize.set(2048, 2048)
    scene.add(spot, spot.target)
    scene.add(createBackdrop())
    scene.add(createTable({ cupHoles: getCupWellAnchors() }))

    // Soft marker on the gold line so apron anchor is obvious.
    const layout = getSeatLayout(this.seat, CARD_Y)
    const mark = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe7a0 }),
    )
    mark.position.copy(layout.apronInner)
    mark.position.y = CARD_Y + 0.002
    scene.add(mark)
    this.anchorMark = mark
  }

  spawnCards() {
    for (let slot = 0; slot < 2; slot++) {
      const card = createCard()
      setCardFace(card, DEMO_CODES[slot])
      card.userData.slot = slot
      card.userData.labPick = true
      this.scene.add(card)
      this.cards.push(card)
    }
  }

  frameSeat() {
    const shot = seatCameraPose(this.seat)
    this.camera.position.copy(shot.position)
    this.controls.target.copy(shot.target)
    this.controls.update()
  }

  /** Seed a stage from the same placement math PokerScene uses. */
  resetStageFromCodeDefaults(stage = this.stage) {
    this.pushHistory()
    const layout = getSeatLayout(this.seat, CARD_Y)
    const cards = []
    for (let slot = 0; slot < 2; slot++) {
      let placement
      let faceUp = false
      if (stage === 'rest') {
        placement = restKeyframePlacement(layout, slot)
        faceUp = true
      } else if (stage === 'peek') {
        placement = peekFromFlatKeyframe(layout, slot, 1)
        faceUp = false
      } else {
        placement = flatKeyframePlacement(layout, slot)
        faceUp = false
      }
      cards.push({
        slot,
        position: {
          x: placement.position.x,
          y: placement.position.y,
          z: placement.position.z,
        },
        tilt: placement.tilt,
        yaw: placement.yaw,
        roll: placement.roll || 0,
        scale: placement.scale,
        faceUp,
      })
    }
    this.poses[stage] = cards
    this.bendControlsByStage[stage] =
      stage === 'peek'
        ? [
            cloneBendState(HOLE_PEEK_BEND_KEYFRAMES[0]),
            cloneBendState(HOLE_PEEK_BEND_KEYFRAMES[1]),
          ]
        : emptyBendPair()
    if (stage === this.stage) this.applyStageToMeshes()
  }

  /** Replace all stage poses (e.g. load from localStorage). */
  replaceAllPoses(stages, stage = this.stage, bendControlsByStage = null, peekAnim = null) {
    this.pushHistory()
    for (const key of ['flat', 'peek', 'rest']) {
      if (!stages?.[key]) continue
      this.poses[key] = stages[key].map(cloneCardPose)
    }
    if (bendControlsByStage && typeof bendControlsByStage === 'object') {
      this.bendControlsByStage = cloneBendControlsByStage(bendControlsByStage)
    }
    if (peekAnim && typeof peekAnim === 'object') {
      this.peekAnim = clonePeekAnim(peekAnim)
    }
    if (stage && this.poses[stage]) this.stage = stage
    this.applyStageToMeshes()
    this.attachTransform()
  }

  placementFromPose(layout, slot, pose) {
    const {
      scale,
      tilt = 0,
      fan = 0,
      twist = 0,
      pivotY = 0,
      anchor = 'inner',
      roll = 0,
      hinge = 'bl',
      stackY = 0,
    } = pose
    const baseYaw = layout.holeYaw ?? layout.yaw
    const side = slot === 0 ? -1 : 1
    const yaw = baseYaw + side * fan + twist
    const halfW = (CARD_SIZE.width * scale) / 2
    const halfH = (CARD_SIZE.height * scale) / 2
    const center = hinge === 'c' || hinge === 'center'
    const hx = center ? 0 : hinge.endsWith('l') ? -halfW : halfW
    const hz = center ? 0 : hinge.startsWith('t') ? -halfH : halfH
    const hingeLocal = new THREE.Vector3(hx, 0, hz)
    hingeLocal.applyEuler(new THREE.Euler(tilt, yaw, roll, 'YXZ'))

    const right = new THREE.Vector3(Math.cos(baseYaw), 0, -Math.sin(baseYaw))
    const out = new THREE.Vector3(-Math.sin(baseYaw), 0, -Math.cos(baseYaw))
    const base =
      anchor === 'inner'
        ? layout.apronInner ?? layout.apronCenter ?? layout.hole
        : anchor === 'center'
          ? layout.apronCenter ?? layout.hole
          : layout.hole
    const pivot = base.clone()
    if (center) {
      const span = Number(pose.pairSpan) > 0 ? pose.pairSpan : 0.98
      pivot.addScaledVector(right, (slot - 0.5) * CARD_SIZE.width * scale * span)
    } else {
      pivot.addScaledVector(right, hinge.endsWith('l') ? -halfW : halfW)
      pivot.addScaledVector(out, hinge.startsWith('t') ? halfH : -halfH)
    }
    const stack = Number(stackY) > 0 ? stackY : 0
    pivot.y = CARD_Y + pivotY + slot * stack
    return {
      position: pivot.sub(hingeLocal),
      yaw,
      tilt,
      roll,
      scale,
    }
  }

  peekPlacement(layout, slot, amount) {
    const a = THREE.MathUtils.clamp(Number(amount) || 0, 0, 1)
    const tip = a * MY_HOLE_PEEK.tipAngle * (slot === 0 ? 0.88 : 1)
    const flat = this.placementFromPose(layout, slot, MY_HOLE_FLAT)
    if (a <= 1e-5) return flat
    const tilt = MY_HOLE_FLAT.tilt - tip * 0.75
    const roll = (MY_HOLE_FLAT.roll || 0) - tip * 0.75
    const { yaw, scale } = flat
    const halfW = (CARD_SIZE.width * scale) / 2
    const halfH = (CARD_SIZE.height * scale) / 2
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

  setStage(stage) {
    if (!this.poses[stage]) return
    this.stage = stage
    this.applyStageToMeshes()
    this.attachTransform()
  }

  selectCard(slot) {
    this.selected = slot === 1 ? 1 : 0
    this.attachTransform()
  }

  setTransformMode(mode) {
    if (mode === 'translate' || mode === 'rotate' || mode === 'scale') {
      this.transform.setMode(mode)
    }
  }

  applyStageToMeshes() {
    const stageCards = this.poses[this.stage]
    for (let slot = 0; slot < 2; slot++) {
      const pose = stageCards[slot]
      const card = this.cards[slot]
      if (!pose || !card) continue
      clearPeekFlipPivot(card)
      card.position.set(pose.position.x, pose.position.y, pose.position.z)
      card.rotation.set(pose.tilt, pose.yaw, pose.roll, 'YXZ')
      card.scale.setScalar(pose.scale)
      card.userData.faceUp = pose.faceUp
      card.userData.flip.rotation.set(0, 0, pose.faceUp ? 0 : Math.PI)
      setCardBendControls(card, this.getBendControls(slot))
    }
  }

  getBendControls(slot = this.selected) {
    const pair = cloneBendPair(this.bendControlsByStage[this.stage])
    return cloneBendState(pair[slot === 1 ? 1 : 0])
  }

  /** Patch bend state on the selected card (mode / hingeT / tipT / amount). */
  setBendState(patch, { recordHistory = true } = {}) {
    const slot = this.selected === 1 ? 1 : 0
    const pair = cloneBendPair(this.bendControlsByStage[this.stage])
    const prev = pair[slot]
    const next = cloneBendState({ ...prev, ...(patch || {}) })
    if (
      next.mode === prev.mode &&
      Math.abs(next.hingeT - prev.hingeT) < 1e-5 &&
      Math.abs(next.tipT - prev.tipT) < 1e-5 &&
      Math.abs(next.amount - prev.amount) < 1e-5
    ) {
      return
    }
    if (recordHistory) this.pushHistory()
    pair[slot] = next
    this.bendControlsByStage[this.stage] = pair
    const card = this.cards[slot]
    if (card) setCardBendControls(card, next)
  }

  setBendMode(mode, opts) {
    this.setBendState({ mode }, opts)
  }

  setBendHingeT(hingeT, opts) {
    this.setBendState({ hingeT: wrapEdgeT(hingeT) }, opts)
  }

  setBendTipT(tipT, opts) {
    this.setBendState({ tipT: wrapEdgeT(tipT) }, opts)
  }

  setBendAmount(amount, opts) {
    this.setBendState({ amount }, opts)
  }

  /** Reset bend on the selected card (or both if `all`). */
  setBendControls(controls, { recordHistory = true, all = false } = {}) {
    if (recordHistory) this.pushHistory()
    const pair = cloneBendPair(this.bendControlsByStage[this.stage])
    const next = cloneBendState(controls)
    if (all) {
      pair[0] = cloneBendState(next)
      pair[1] = cloneBendState(next)
    } else {
      pair[this.selected === 1 ? 1 : 0] = next
    }
    this.bendControlsByStage[this.stage] = pair
    for (let slot = 0; slot < 2; slot++) {
      const card = this.cards[slot]
      if (card) setCardBendControls(card, pair[slot])
    }
  }

  captureSelectedFromMesh() {
    const card = this.cards[this.selected]
    const pose = this.poses[this.stage][this.selected]
    if (!card || !pose) return
    pose.position = {
      x: roundPoseNumber(card.position.x),
      y: roundPoseNumber(card.position.y),
      z: roundPoseNumber(card.position.z),
    }
    // Match PokerScene applyPlacement: Euler YXZ (tilt, yaw, roll).
    const e = new THREE.Euler().setFromQuaternion(card.quaternion, 'YXZ')
    pose.tilt = roundPoseNumber(e.x)
    pose.yaw = roundPoseNumber(e.y)
    pose.roll = roundPoseNumber(e.z)
    pose.scale = roundPoseNumber(card.scale.x)
  }

  setSelectedFaceUp(faceUp) {
    const pose = this.poses[this.stage][this.selected]
    const card = this.cards[this.selected]
    if (!pose || !card) return
    const next = Boolean(faceUp)
    if (pose.faceUp === next) return
    this.pushHistory()
    pose.faceUp = next
    card.userData.faceUp = pose.faceUp
    card.userData.flip.rotation.z = pose.faceUp ? 0 : Math.PI
    // Face-up/down changes which mesh peels — re-apply bend.
    setCardBendControls(card, this.getBendControls(this.selected))
  }

  setSelectedNumbers({ tilt, yaw, roll, scale, x, y, z }) {
    const pose = this.poses[this.stage][this.selected]
    const card = this.cards[this.selected]
    if (!pose || !card) return
    this.pushHistory()
    if (tilt != null) pose.tilt = Number(tilt)
    if (yaw != null) pose.yaw = Number(yaw)
    if (roll != null) pose.roll = Number(roll)
    if (scale != null) pose.scale = Number(scale)
    if (x != null) pose.position.x = Number(x)
    if (y != null) pose.position.y = Number(y)
    if (z != null) pose.position.z = Number(z)
    this.applyStageToMeshes()
    this.attachTransform()
  }

  attachTransform() {
    const card = this.cards[this.selected]
    if (!card) return
    this.transform.attach(card)
  }

  snapshot() {
    const layout = getSeatLayout(this.seat, CARD_Y)
    const base = layout.apronInner ?? layout.hole
    const baseYaw = layout.holeYaw ?? layout.yaw
    const right = new THREE.Vector3(Math.cos(baseYaw), 0, -Math.sin(baseYaw))
    const out = new THREE.Vector3(-Math.sin(baseYaw), 0, -Math.cos(baseYaw))

    const pack = (stage) =>
      this.poses[stage].map((card) => {
        const rel = new THREE.Vector3(
          card.position.x - base.x,
          card.position.y - CARD_Y,
          card.position.z - base.z,
        )
        return {
          ...cloneCardPose(card),
          /** Seat-relative: along tangent (right) / toward player (out) / above felt. */
          local: {
            right: roundPoseNumber(rel.dot(right)),
            out: roundPoseNumber(rel.dot(out)),
            y: roundPoseNumber(rel.y),
          },
          yawOffset: roundPoseNumber(card.yaw - baseYaw),
        }
      })

    return {
      kind: 'dzpk-hole-pose-lab',
      seat: this.seat,
      stage: this.stage,
      bendControlsByStage: cloneBendControlsByStage(this.bendControlsByStage),
      peekAnim: clonePeekAnim(this.peekAnim),
      stages: {
        flat: pack('flat'),
        peek: pack('peek'),
        rest: pack('rest'),
      },
      codeDefaults: {
        MY_HOLE_FLAT,
        MY_HOLE_PEEK,
        MY_HOLE_REST,
      },
    }
  }

  getPeekAnim() {
    return clonePeekAnim(this.peekAnim)
  }

  setPeekAnim(patch, { recordHistory = false } = {}) {
    const next = clonePeekAnim({ ...this.peekAnim, ...(patch || {}) })
    const prev = this.peekAnim
    if (JSON.stringify(next) === JSON.stringify(prev)) return
    if (recordHistory) this.pushHistory()
    this.peekAnim = next
  }

  isAnimPlaying() {
    return Boolean(this._animPlaying)
  }

  stopPeekAnim({ restoreStage = true } = {}) {
    this._animTweens = []
    this._animPlaying = false
    this.transform.enabled = true
    for (const card of this.cards) {
      if (card) clearPeekFlipPivot(card)
    }
    if (restoreStage) {
      this.applyStageToMeshes()
      this.attachTransform()
    }
  }

  /**
   * Preview flat → peek bend → hold → flip to rest using left-panel timing.
   */
  playPeekAnim() {
    this.stopPeekAnim({ restoreStage: false })
    const anim = clonePeekAnim(this.peekAnim)
    const layout = getSeatLayout(this.seat, CARD_Y)
    const firstSlot = anim.firstSlot === 1 ? 1 : 0
    const flipLift = anim.flipLift
    this._animPlaying = true
    this.transform.enabled = false
    this.transform.detach()

    // Snap both cards to flat + no bend (Z face-down). Settle uses shortest-path slerp.
    for (let slot = 0; slot < 2; slot++) {
      const card = this.cards[slot]
      if (!card) continue
      const flat = flatKeyframePlacement(layout, slot)
      card.position.copy(flat.position)
      card.rotation.set(flat.tilt, flat.yaw, flat.roll || 0, 'YXZ')
      card.scale.setScalar(flat.scale)
      card.userData.faceUp = false
      clearPeekFlipPivot(card)
      card.userData.flip.rotation.set(0, 0, Math.PI)
      setCardBendControls(card, { ...this.bendControlsByStage.peek[slot], amount: 0 })
    }

    let settled = 0
    const now = performance.now()

    for (let slot = 0; slot < 2; slot++) {
      const card = this.cards[slot]
      if (!card) continue
      const delay = (slot === firstSlot ? 0 : anim.stagger) * 1000
      const flat = flatKeyframePlacement(layout, slot)
      const rest = restKeyframePlacement(layout, slot)
      const peekBend = cloneBendState(this.bendControlsByStage.peek[slot])

      this._animTweens.push({
        card,
        slot,
        phase: 'tip',
        start: now + delay,
        duration: anim.tipDuration * 1000,
        flat,
        rest,
        peekBend,
        holdDuration: anim.holdDuration * 1000,
        settleDuration: anim.settleDuration * 1000,
        flipLift,
        onSettled: () => {
          settled += 1
          if (settled >= 2) {
            this._animPlaying = false
            this.transform.enabled = true
            this.stage = 'rest'
            this.applyStageToMeshes()
            this.attachTransform()
          }
        },
      })
    }
  }

  exportJSON() {
    return JSON.stringify(this.snapshot(), null, 2)
  }

  describeSelected() {
    const pose = this.poses[this.stage]?.[this.selected]
    if (!pose) return null
    const layout = getSeatLayout(this.seat, CARD_Y)
    const baseYaw = layout.holeYaw ?? layout.yaw
    return {
      stage: this.stage,
      slot: this.selected,
      ...cloneCardPose(pose),
      bendControls: this.getBendControls(),
      yawOffset: roundPoseNumber(pose.yaw - baseYaw),
      deg: {
        tilt: roundPoseNumber(THREE.MathUtils.radToDeg(pose.tilt)),
        yaw: roundPoseNumber(THREE.MathUtils.radToDeg(pose.yaw)),
        roll: roundPoseNumber(THREE.MathUtils.radToDeg(pose.roll)),
      },
    }
  }

  resize = () => {
    const { clientWidth: w, clientHeight: h } = this.container
    if (!w || !h) return
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h, false)
  }

  _tickAnimTweens(now) {
    if (!this._animTweens.length) return
    const next = []
    for (const tw of this._animTweens) {
      const { card, flat, rest, peekBend, flipLift } = tw
      if (now < tw.start) {
        next.push(tw)
        continue
      }
      const u = Math.min(1, (now - tw.start) / Math.max(1, tw.duration))
      if (tw.phase === 'tip') {
        const e = easeOutCubic(u)
        card.position.copy(flat.position)
        card.rotation.set(flat.tilt, flat.yaw, flat.roll || 0, 'YXZ')
        card.scale.setScalar(flat.scale)
        setCardBendControls(card, { ...peekBend, amount: peekBend.amount * e })
        if (u < 1) next.push(tw)
        else {
          setCardBendControls(card, { ...peekBend, amount: peekBend.amount })
          next.push({
            ...tw,
            phase: 'hold',
            start: now,
            duration: tw.holdDuration,
          })
        }
      } else if (tw.phase === 'hold') {
        if (u < 1) next.push(tw)
        else {
          next.push({
            ...tw,
            phase: 'settle',
            start: now,
            duration: tw.settleDuration,
          })
        }
      } else if (tw.phase === 'settle') {
        const e = easeInOutCubic(u)
        const { flip } = card.userData
        applyPeekSettlePose(card, flat, rest, e, { flipLift })
        setCardBendControls(card, { ...peekBend, amount: peekBend.amount * (1 - e) })
        if (u < 1) next.push(tw)
        else {
          clearPeekFlipPivot(card)
          flip.rotation.set(0, 0, 0)
          card.userData.faceUp = true
          setCardBendControls(card, { ...peekBend, amount: 0 })
          card.position.copy(rest.position)
          card.rotation.set(rest.tilt, rest.yaw, rest.roll || 0, 'YXZ')
          card.scale.setScalar(rest.scale)
          tw.onSettled?.()
        }
      }
    }
    this._animTweens = next
  }

  renderFrame = () => {
    this._tickAnimTweens(performance.now())
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.stopPeekAnim({ restoreStage: false })
    this.renderer.setAnimationLoop(null)
    this.resizeObserver?.disconnect()
    window.removeEventListener('keydown', this.onKeyDown)
    this.transform.detach()
    this.scene.remove(this.transform.getHelper())
    this.transform.dispose()
    for (const card of this.cards) {
      this.scene.remove(card)
      disposeCard(card)
    }
    this.cards = []
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
