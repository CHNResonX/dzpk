import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { HIDDEN_CARD, SEAT_COUNT } from '../../shared/cards.js'
import { playSound, unlockAudio } from '../audio/sfx.js'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { AVATAR_HEIGHT, AvatarBillboard, SmokeSystem } from './avatars.js'
import { createBackdrop } from './backdrop.js'
import {
  CARD_SIZE,
  createCard,
  disposeCard,
  setCardAnisotropy,
  setCardFace,
  setCardOpacity,
} from './cards.js'
import {
  chipCount,
  chipStackHeight,
  columnLayoutPoses,
  createChipStack,
  planStackColumns,
  setChipStack,
} from './chips.js'
import {
  SHUFFLE_STAGE,
  animateChipShuffle,
  animateChipTidy,
  collectRoundPieces,
} from './chipPlay.js'

/** Chip-shuffle (F/H): 10 charges, then +1 every 30s until full again. */
const SHUFFLE_MAX_CHARGES = 10
const SHUFFLE_REFILL_MS = 30_000
import { createChair } from './chair.js'
import { createDealer } from './dealer.js'
import { createHourglass } from './hourglass.js'
import { TABLE, createTable } from './table.js'
import {
  BOARD,
  SEAT_OUTSET,
  SEAT_RADII,
  createRailCupWells,
  createSeatZoneHighlights,
  createSeatZoneNumbers,
  createZoneDividers,
  dealWatchPose,
  getDealerLayout,
  getSeatLayout,
  seatAngle,
  seatCameraPose,
  seatChairPosition,
  seatEdgeCenter,
  seatStackPose,
  seatWorldPoint,
  seatZoneFrame,
  seatZonePoint,
  yawTowardCenter as layoutYawTowardCenter,
} from './tableLayout.js'

export { seatAngle }

const EMPTY_LABEL_HEIGHT = 1.45
/**
 * Nameplate Y = avatarCentre + AVATAR_HEIGHT * LABEL_HEAD_FRAC.
 * Art has transparent padding above the crown, and CSS2D is centre-anchored,
 * so this sits well below the mesh top edge.
 */
const LABEL_HEAD_FRAC = 0.00
const TAKEN_LABEL_FALLBACK = 0.55 + AVATAR_HEIGHT * LABEL_HEAD_FRAC
const CHIP_FLIGHT = 0.45
const PAYOUT_DELAY = 0.55
const SEAT_EYE_HEIGHT = 1.75
function loadRailLayoutMap() {
  const raw = getJson(PrefKey.railLayout, {})
  return raw && typeof raw === 'object' ? raw : {}
}

function saveRailLayoutPref(playerId, { neat, salt = 0 }) {
  if (!playerId) return
  const map = loadRailLayoutMap()
  map[playerId] = { neat: Boolean(neat), salt: Math.floor(Number(salt) || 0) }
  setJson(PrefKey.railLayout, map)
}

function readRailLayoutPref(playerId) {
  if (!playerId) return null
  const entry = loadRailLayoutMap()[playerId]
  if (!entry || typeof entry !== 'object') return null
  return { neat: Boolean(entry.neat), salt: Math.floor(Number(entry.salt) || 0) }
}

function loadShufflePref(playerId) {
  if (!playerId) return null
  const map = getJson(PrefKey.shuffleCharges, {})
  const entry = map?.[playerId]
  if (!entry || typeof entry !== 'object') return null
  return {
    charges: Math.max(0, Math.min(SHUFFLE_MAX_CHARGES, Math.floor(Number(entry.charges) || 0))),
    refillAt: Math.max(0, Math.floor(Number(entry.refillAt) || 0)),
  }
}

function saveShufflePref(playerId, charges, refillAt) {
  if (!playerId) return
  const map = getJson(PrefKey.shuffleCharges, {}) || {}
  map[playerId] = {
    charges: Math.max(0, Math.min(SHUFFLE_MAX_CHARGES, Math.floor(charges))),
    refillAt: Math.max(0, Math.floor(refillAt) || 0),
  }
  setJson(PrefKey.shuffleCharges, map)
}
const BOARD_SCALE = BOARD.scale
const MY_CARD_SCALE = 1.42
/** Extra tip past the eye-facing angle (radians). */
const MY_CARD_TILT_BIAS = 0.2
/** Extra pitch so hole-card bottoms lean into the apron / table centre. */
const MY_CARD_INWARD_PITCH = 0.16
/** Side-by-side flush pair: centres ≈ half-width apart (tiny overlap, no mid gap). */
const MY_CARD_OVERLAP = 0.96
/** Keep both cards nearly the same distance so ranks read the same size. */
const MY_CARD_STACK_DEPTH = 0.003
const MY_CARD_FAN = 0.02
/** Roll bottoms slightly toward each other / table interior. */
const MY_CARD_ROLL = 0.08
const BOARD_TILT = 0.65
/** Long-rail seats (UI 2/3/7/8) sit farthest from the board — bump size & tip. */
const FAR_BOARD_SEATS = new Set([1, 2, 6, 7])
const FAR_BOARD_SCALE = BOARD.scale * 1.28
const FAR_BOARD_TILT = 0.88
const SHOWDOWN_TILT = 0.95
const SHOWDOWN_SCALE = 1.22
const SHOWDOWN_PULL_IN = 0.92
const SHOWDOWN_RAISE_DURATION = 0.5
const SHOWDOWN_STAGGER = 0.08
const CARD_Y = TABLE.height + 0.004
const BOARD_SPACING = BOARD.spacing
const DEALER_Z = -1.7

/** Compact chip amounts for 3D HUD only (操作区仍用完整数字). */
function formatChips(value) {
  const n = Math.floor(Number(value) || 0)
  if (n >= 10000) {
    const wan = n / 10000
    const text = Number.isInteger(wan) ? String(wan) : wan.toFixed(1).replace(/\.0$/, '')
    return `${text}万`
  }
  if (n >= 1000) {
    const qian = n / 1000
    const text = Number.isInteger(qian) ? String(qian) : qian.toFixed(1).replace(/\.0$/, '')
    return `${text}千`
  }
  return String(n)
}

function actionTone(text) {
  if (!text) return ''
  if (text.startsWith('弃牌')) return 'act-fold'
  if (text.startsWith('跟注')) return 'act-call'
  if (text.startsWith('加注') || text.startsWith('下注')) return 'act-raise'
  if (text.startsWith('过牌')) return 'act-check'
  if (text.startsWith('全下')) return 'act-allin'
  return ''
}
/** Updated in buildWorld from the dealer deck pose. */
const DEAL_ORIGIN = new THREE.Vector3(0, 1.0, -1.32)
const DEAL_DURATION = 0.42
const DEAL_STAGGER = 0.13
const FLIP_DURATION = 0.3
const MUCK_DURATION = 0.55
/** Folded cards rest face-down in the middle until the next hand. */
const MUCK_OPACITY = 0.38
const OVERVIEW = {
  position: new THREE.Vector3(0, 4.3, 5.2),
  target: new THREE.Vector3(0, TABLE.height, 0.1),
}

const UP = new THREE.Vector3(0, 1, 0)
// Radians for yaw/pitch; zoom is the fraction of the eye-to-target distance to lean in (+) or back (-).
const LOOK_LIMITS = { yaw: 1.1, pitch: 0.45, zoomIn: 0.55, zoomOut: -0.4 }
/**
 * Soft glance toward the far side of the table (not each actor seat).
 * UI seats: 1/4 only watch the left bank; 6/9 only the right; 5 watches both.
 */
const FOLLOW_YAW_MAX = 0.42
/** Representative seat index for a table bank (for a soft look target). */
const SIDE_FOCUS_SEAT = { right: 1, left: 7 }
/** Board-glance while dealing — off while we check seat visibility. */
const DEAL_CAMERA_ENABLED = false
const easeOutCubic = (t) => 1 - (1 - t) ** 3
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)

/** Yaw that points a card's top edge from `point` toward the table centre. */
function yawTowardCenter(point) {
  return layoutYawTowardCenter(point)
}

function shortestAngle(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

/** Player-arc bank: seats 1–4 right, 5 center, 6–9 left. */
function tableSide(seat) {
  if (seat === null || seat === undefined || seat < 0) return null
  if (seat <= 3) return 'right'
  if (seat === 4) return 'center'
  return 'left'
}

/**
 * Which bank (if any) this viewer should glance toward for `toAct`.
 * Own bank is assumed visible — no follow.
 */
function followTargetSide(fromSeat, toAct) {
  if (fromSeat === null || toAct === null || toAct === fromSeat) return null
  const actSide = tableSide(toAct)
  if (!actSide || actSide === 'center') return null
  // 1 & 4: only the opposite (left) bank.
  if (fromSeat === 0 || fromSeat === 3) return actSide === 'left' ? 'left' : null
  // 6 & 9: only the opposite (right) bank.
  if (fromSeat === 5 || fromSeat === 8) return actSide === 'right' ? 'right' : null
  // 5: both left and right banks.
  if (fromSeat === 4) return actSide
  return null
}

/** Soft yaw toward a table bank — 0 when that seat needs no follow. */
function regionLookYaw(fromSeat, toAct) {
  const side = followTargetSide(fromSeat, toAct)
  if (!side) return 0
  const myAngle = seatAngle(fromSeat)
  const focusAngle = seatAngle(SIDE_FOCUS_SEAT[side])
  const delta = shortestAngle(myAngle, focusAngle)
  return THREE.MathUtils.clamp(delta * 0.45, -FOLLOW_YAW_MAX, FOLLOW_YAW_MAX)
}

function round3(n) {
  return Math.round(n * 1000) / 1000
}

function loadCameraTunes() {
  const data = getJson(PrefKey.cameraTunes, {})
  return data && typeof data === 'object' ? data : {}
}

function saveCameraTunes(tunes) {
  setJson(PrefKey.cameraTunes, tunes)
}

/** Face-down packet sitting in the dealer bay. */
function createDealerDeck(count = 16) {
  const group = new THREE.Group()
  for (let i = 0; i < count; i++) {
    const card = createCard()
    card.position.set((i % 3) * 0.0008 - 0.0008, i * 0.0016, (i % 2) * 0.0006)
    card.rotation.y = (i % 5 - 2) * 0.012
    group.add(card)
  }
  return group
}

function createButtonDisc() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f6f3ea'
  ctx.fillRect(0, 0, 128, 128)
  ctx.fillStyle = '#16161a'
  ctx.font = '800 78px Georgia, serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('D', 64, 68)
  const top = new THREE.CanvasTexture(canvas)
  top.colorSpace = THREE.SRGBColorSpace

  const side = new THREE.MeshStandardMaterial({ color: 0xe9e4d8, roughness: 0.4 })
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.018, 40), [
    side,
    new THREE.MeshStandardMaterial({ map: top, roughness: 0.4 }),
    side,
  ])
  disc.castShadow = true
  disc.visible = false
  return disc
}

export class PokerScene {
  constructor(container, { onSeatClick, onWatchSeat, onDealerClick, onChipPlay } = {}) {
    this.container = container
    this.onSeatClick = onSeatClick
    this.onWatchSeat = onWatchSeat
    this.onDealerClick = onDealerClick
    this.onChipPlay = onChipPlay
    this.time = 0
    this.lastFrame = performance.now()
    this.tweens = []
    this.holeCards = new Map()
    this.boardCards = []
    /** Face-down folded cards parked near the table centre until the next deal. */
    this.muckPile = []
    this.handId = undefined
    this.mySeat = null
    /** Spectator camera: null = free overview, number = that player's seat view. */
    this.watchSeat = null
    this.hoveredSeat = null
    this.pointerDown = null
    this.cameraGoal = null
    this.seatPose = null
    this.look = { yaw: 0, pitch: 0, zoom: 0 }
    this.lookGoal = { yaw: 0, pitch: 0, zoom: 0 }
    this.lastPointer = null
    this.boardYaw = 0
    this.buttonGoal = null
    this.clockOffset = 0
    this.bigBlind = 20
    this.plaqueValue = 100000
    this.turn = null
    this.chipState = null
    this.heardTurn = null
    this.liveSeats = []
    /** F/H shuffle charges — restored from local prefs per playerId. */
    this.shuffleCharges = SHUFFLE_MAX_CHARGES
    /** `Date.now()` when the next charge lands; 0 if full. */
    this.shuffleRefillAt = 0
    this.shufflePrefPlayerId = null
    this.shuffleUiKey = ''
    this.raycaster = new THREE.Raycaster()
    /** Manual per-seat camera poses from the in-table tuner. */
    this.cameraTunes = loadCameraTunes()
    this.cameraTune = false
    this.dealCamera = false
    this.focusRegionKey = null
    this.postFlyLookYaw = 0
    this.tuneResetPending = false

    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.1
    setCardAnisotropy(this.renderer.capabilities.getMaxAnisotropy())
    container.appendChild(this.renderer.domElement)

    this.labelRenderer = new CSS2DRenderer()
    Object.assign(this.labelRenderer.domElement.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
    })
    container.appendChild(this.labelRenderer.domElement)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x07090b)
    this.scene.fog = new THREE.Fog(0x07090b, 12, 26)

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 80)
    this.camera.position.copy(OVERVIEW.position)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.copy(OVERVIEW.target)
    this.controls.enableDamping = true
    this.controls.enablePan = false
    this.controls.minDistance = 2.5
    this.controls.maxDistance = 9
    this.controls.maxPolarAngle = 1.45
    this.controls.update()

    this.buildWorld()
    this.buildSeats()

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()

    const canvas = this.renderer.domElement
    canvas.addEventListener('pointerdown', this.handlePointerDown)
    canvas.addEventListener('pointerup', this.handlePointerUp)
    canvas.addEventListener('pointermove', this.handlePointerMove)
    canvas.addEventListener('wheel', this.handleWheel, { passive: false })
    canvas.addEventListener('dblclick', this.resetView)
    window.addEventListener('keydown', this.handleKeyDown)
    this.renderer.setAnimationLoop(this.renderFrame)
  }

  buildWorld() {
    const { scene } = this
    scene.add(new THREE.HemisphereLight(0x8899aa, 0x0a0806, 0.5))

    const spot = new THREE.SpotLight(0xfff1d6, 68, 0, 0.72, 0.6, 2)
    spot.position.set(0, 5.6, 0.4)
    spot.target.position.set(0, TABLE.height, 0)
    spot.castShadow = true
    spot.shadow.mapSize.set(2048, 2048)
    spot.shadow.bias = -0.0004
    scene.add(spot, spot.target)

    const dealerFill = new THREE.SpotLight(0xffe0d0, 14, 0, 0.5, 0.6, 2)
    dealerFill.position.set(0, 2.6, 0.6)
    dealerFill.target.position.set(0, 1.2, DEALER_Z)
    scene.add(dealerFill, dealerFill.target)

    this.backdrop = createBackdrop()
    scene.add(this.backdrop)
    scene.add(createTable())
    scene.add(createZoneDividers())
    scene.add(createSeatZoneNumbers())
    scene.add(createRailCupWells())
    this.zoneHighlights = createSeatZoneHighlights()
    scene.add(this.zoneHighlights)

    this.hourglass = createHourglass()
    scene.add(this.hourglass)

    const dealerLayout = getDealerLayout(CARD_Y)
    this.dealer = createDealer()
    this.dealer.position.copy(dealerLayout.stand)
    scene.add(this.dealer)
    // Invisible hit volume so players can click the dealer to exchange plaques.
    const dealerHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 1.35, 0.45),
      new THREE.MeshBasicMaterial({ visible: false }),
    )
    dealerHit.position.set(0, 0.7, 0)
    dealerHit.userData.isDealer = true
    this.dealer.add(dealerHit)
    this.dealerHitMesh = dealerHit
    // Cashier spot in front of the dealer for plaque ↔ round exchange flights.
    this.cashierPose = dealerLayout.rack.clone()
    this.cashierPose.y = CARD_Y + 0.02

    // Packet of face-down cards in the dealer bay (replaces the old chip rack).
    this.dealerDeck = createDealerDeck()
    this.dealerDeck.position.copy(dealerLayout.cards)
    this.dealerDeck.rotation.y = Math.PI
    scene.add(this.dealerDeck)
    DEAL_ORIGIN.copy(dealerLayout.cards)
    DEAL_ORIGIN.y = CARD_Y + 0.04

    this.boardGroup = new THREE.Group()
    this.boardScale = BOARD_SCALE
    this.boardScaleGoal = BOARD_SCALE
    this.boardGroup.scale.setScalar(this.boardScale)
    this.boardGroup.position.set(dealerLayout.board.x, CARD_Y, dealerLayout.board.z)
    scene.add(this.boardGroup)

    this.potEl = document.createElement('div')
    this.potEl.className = 'pot-pill'
    this.potLabel = new CSS2DObject(this.potEl)
    // Pot sits in board-local space just in front of the community cards.
    this.potLabel.position.set(-0.09 + 0.15, 0, 0.2)
    this.potLabel.visible = false
    this.boardGroup.add(this.potLabel)
    this.potStack = createChipStack()
    this.potStack.position.set(-0.09, 0, 0.2)
    this.boardGroup.add(this.potStack)

    this.buttonDisc = createButtonDisc()
    scene.add(this.buttonDisc)

    this.smoke = new SmokeSystem(scene)
  }

  buildSeats() {
    this.seatViews = []
    this.hitMeshes = []

    for (let index = 0; index < SEAT_COUNT; index++) {
      const chair = createChair()
      // Sit on the outward normal through the zone centre, facing that centre.
      const pos = seatChairPosition(index)
      const zone = seatEdgeCenter(index)
      chair.group.position.copy(pos)
      chair.group.lookAt(zone.x, pos.y, zone.z)
      for (const mesh of chair.hitMeshes) {
        mesh.userData.seatIndex = index
        this.hitMeshes.push(mesh)
      }
      this.scene.add(chair.group)

      const element = document.createElement('div')
      const numberEl = document.createElement('span')
      const bodyEl = document.createElement('div')
      const nameRow = document.createElement('div')
      const nameEl = document.createElement('span')
      const tagEl = document.createElement('span')
      const stackEl = document.createElement('span')
      const actionEl = document.createElement('span')
      numberEl.className = 'seat-no'
      bodyEl.className = 'seat-body'
      nameRow.className = 'seat-name-row'
      nameEl.className = 'seat-name'
      tagEl.className = 'seat-tag'
      stackEl.className = 'seat-stack'
      actionEl.className = 'seat-action'
      nameRow.append(nameEl, tagEl)
      bodyEl.append(nameRow, stackEl)
      element.append(numberEl, bodyEl, actionEl)
      element.addEventListener('click', () => {
        if (this.seatViews[index].status === 'empty') this.onSeatClick(index)
      })

      const label = new CSS2DObject(element)
      label.position.set(0, EMPTY_LABEL_HEIGHT, 0)
      chair.group.add(label)

      const avatar = new AvatarBillboard(
        this.scene,
        seatWorldPoint(index, SEAT_OUTSET.avatar, 1.2),
      )

      const betWrap = document.createElement('div')
      betWrap.className = 'bet-tip'
      const betEl = document.createElement('div')
      betEl.className = 'bet-pill'
      betWrap.append(betEl)
      const betLabel = new CSS2DObject(betWrap)
      betLabel.visible = false
      this.scene.add(betLabel)
      const betStack = createChipStack()
      this.scene.add(betStack)
      // Remaining chips sit on the rail in front of the seat (not the street bet).
      const railStack = createChipStack()
      this.scene.add(railStack)

      const playWrap = document.createElement('div')
      playWrap.className = 'chip-play'
      const shuffleBtn = document.createElement('button')
      shuffleBtn.type = 'button'
      shuffleBtn.className = 'chip-play-btn'
      shuffleBtn.textContent = '洗 F/H'
      shuffleBtn.title = '两摞交替叠成一摞（F / H）'
      const tidyBtn = document.createElement('button')
      tidyBtn.type = 'button'
      tidyBtn.className = 'chip-play-btn'
      tidyBtn.textContent = '整 G'
      tidyBtn.title = '整理筹码（G）'
      playWrap.append(shuffleBtn, tidyBtn)
      const playLabel = new CSS2DObject(playWrap)
      playLabel.visible = false
      this.scene.add(playLabel)
      shuffleBtn.addEventListener('click', (event) => {
        event.stopPropagation()
        this.playChipShuffle(index, false)
      })
      tidyBtn.addEventListener('click', (event) => {
        event.stopPropagation()
        this.playChipTidy(index)
      })

      const view = {
        chair,
        label,
        avatar,
        element,
        numberEl,
        nameEl,
        tagEl,
        stackEl,
        actionEl,
        betEl,
        betLabel,
        betStack,
        railStack,
        playLabel,
        playWrap,
        shuffleBtn,
        tidyBtn,
        chipPlayBusy: false,
        stackAmount: 0,
        stackPlaques: 0,
        /** Chips won since last tidy — laid out as a separate pile. */
        railWonAmount: 0,
        /** After G / bot auto-tidy, base stays neat until next win. Humans default messy. */
        railNeat: false,
        /** After F/H shuffle: chips sit on the zone-edge play pile until tidy. */
        railPlayPile: false,
        /** Stable scatter seed so blind posts don’t reshuffle a messy rail. */
        railMessySalt: 0,
        /** Bot seats: tidy after a win lands. */
        botTidyTimer: null,
        /** Last playerId that owned this rail — reset layout when seat changes hands. */
        railOwnerId: null,
        status: 'empty',
      }
      this.seatViews.push(view)
      this.renderSeat(view, { index, playerId: null }, null)
    }
  }

  /** Active first-person seat: my seat, or the seat I'm spectating. */
  viewSeat() {
    return this.mySeat !== null ? this.mySeat : this.watchSeat
  }

  /** Spectate from a seated player's angle, or `null` for free bird's-eye orbit. */
  setWatchSeat(seat) {
    const next = seat === null || seat === undefined ? null : Number(seat)
    if (this.mySeat !== null) return
    if (this.watchSeat === next) return
    this.watchSeat = Number.isFinite(next) ? next : null
    this.aimCamera()
    this.resumeDealCameraIfNeeded()
    this.syncBoardViewStyle()
    this.relayoutCards()
    this.onWatchSeat?.(this.watchSeat)
  }

  update(state) {
    if (state.mySeat !== this.mySeat) {
      this.mySeat = state.mySeat
      if (this.mySeat !== null) this.watchSeat = null
      this.aimCamera()
      this.resumeDealCameraIfNeeded()
      this.syncBoardViewStyle()
      this.relayoutCards()
    }
    this.syncShufflePrefsFromState(state)
    this.updateButton(state.button, state.stage)
    this.clockOffset = state.clockOffset ?? 0
    const images = state.avatarImages ?? {}
    const serverNow = Date.now() + this.clockOffset
    const toAct = state.game?.toAct ?? null
    this.bigBlind = state.game?.bigBlind ?? 20
    this.plaqueValue = state.game?.plaqueValue ?? this.plaqueValue ?? 100000
    const durationMs = state.game?.actionDurationMs
    const turnSeconds =
      Number.isFinite(durationMs) && durationMs > 0
        ? durationMs / 1000
        : (state.game?.actionSeconds ?? 30)
    this.turn =
      toAct === null
        ? null
        : {
          seat: toAct,
          deadline: state.game.actionDeadline,
          seconds: turnSeconds,
          phase: state.game.actionPhase ?? 'shot',
        }
    // Live seats still used for overview framing.
    this.liveSeats = state.seats.filter((seat) => seat.inHand).map((seat) => seat.index)
    // Soft glance toward the far bank when this seat's rules say so.
    const regionKey = `${state.handId}:${toAct === null ? 'none' : tableSide(toAct)}`
    if (regionKey !== this.focusRegionKey) {
      this.focusRegionKey = regionKey
      this.focusRegion(toAct)
    }
    const hearKey = toAct === null ? null : `${state.handId}:${toAct}`
    if (hearKey && hearKey !== this.heardTurn && toAct === this.mySeat) playSound('turn')
    this.heardTurn = hearKey
    if (this.watchSeat !== null && !state.seats[this.watchSeat]?.playerId) {
      this.setWatchSeat(null)
    }
    const showBets = state.stage !== 'showdown'
    const viewSeat = this.viewSeat()
    state.seats.forEach((seat) => {
      const view = this.seatViews[seat.index]
      this.renderSeat(view, seat, state.hostId, toAct, showBets)
      // Hide the character card for the seat we're looking from (sit or watch).
      view.avatar.set(seat.avatar, images, seat.index === viewSeat, serverNow)
      // Re-anchor nameplate after avatar mesh Y settles in `set`/`redraw`.
      if (seat.playerId && seat.avatar?.characterId && seat.index !== viewSeat) {
        view.label.position.y =
          view.avatar.mesh.position.y + AVATAR_HEIGHT * LABEL_HEAD_FRAC
      }
    })
    this.updateZoneHighlights(toAct, state.seats, state.stage)
    this.updatePot(state)
    this.animateChips(state)
    this.updateCards(state)
  }

  /**
   * Folded seats: cool apron veil.
   * Acting seat: soft zone wash + shrinking timer fill (under the cards).
   */
  updateZoneHighlights(toAct, seats, stage) {
    const { foldMeshes, trackMeshes, fillMeshes } = this.zoneHighlights?.userData ?? {}
    if (!foldMeshes) return
    const handLive = stage && stage !== 'idle'
    for (let i = 0; i < foldMeshes.length; i++) {
      const seat = seats[i]
      const folded = handLive && seat?.folded
      const acting = handLive && i === toAct
      foldMeshes[i].visible = Boolean(folded && !acting)
      trackMeshes[i].visible = Boolean(acting)
      if (!acting) {
        fillMeshes[i].visible = false
        fillMeshes[i].userData.progress = -1
      }
    }
  }

  updatePot(state) {
    const pot = state.game?.pot ?? 0
    const pots = state.game?.pots ?? []
    const pending = state.seats.reduce((sum, seat) => sum + (seat.bet ?? 0), 0)
    if (state.stage === 'showdown') {
      this.potLabel.visible = false
      setChipStack(this.potStack, 0, this.bigBlind, { messy: true, layoutSalt: 7 })
      return
    }
    if (pots.length > 1) {
      const text = pots
        .filter((p) => p.amount > 0)
        .map((p) => `${p.label} ${formatChips(p.amount)}`)
        .join('\n')
      this.potLabel.visible = Boolean(text)
      this.potEl.textContent = text
      this.potEl.classList.toggle('multi', true)
      setChipStack(this.potStack, Math.max(0, pot - pending), this.bigBlind, {
        messy: true,
        layoutSalt: 7,
      })
      return
    }
    const settled = Math.max(0, (pots[0]?.amount ?? pot) - pending)
    this.potLabel.visible = settled > 0
    this.potEl.classList.toggle('multi', false)
    this.potEl.textContent = `${pots[0]?.label ?? '底池'} ${formatChips(settled)}`
    setChipStack(this.potStack, settled, this.bigBlind, { messy: true, layoutSalt: 7 })
  }

  /** Chips slide in when someone bets, gather into the pot between streets, and go to the winners. */
  animateChips(state) {
    const bets = state.seats.map((seat) => seat.bet ?? 0)
    const previous = this.chipState
    this.chipState = { handId: state.handId, stage: state.stage, bets }
    if (!previous || this.handId === undefined) return

    const newHand = previous.handId !== state.handId
    const before = newHand ? bets.map(() => 0) : previous.bets
    let moved = false
    bets.forEach((bet, seat) => {
      if (bet <= before[seat] || state.stage === 'showdown') return
      this.flyChips(this.stackOrigin(seat), this.betPosition(seat), bet - before[seat])
      moved = true
    })
    if (newHand) {
      if (moved) playSound('chips')
      return
    }

    const potWorld = this.boardGroup.localToWorld(this.potStack.position.clone())
    const streetOver = previous.bets.some((b) => b > 0) && bets.every((b) => b === 0)
    const reachedShowdown = state.stage === 'showdown' && previous.stage !== 'showdown'
    if (streetOver || reachedShowdown) {
      bets.forEach((bet, seat) => {
        const leftover = Math.max(bet, previous.bets[seat])
        if (leftover > 0) this.flyChips(this.betPosition(seat), potWorld, leftover)
        if (leftover > 0) moved = true
      })
    }
    if (reachedShowdown && state.game?.result) {
      let mine = false
      state.game.result.pots.forEach((pot, i) => {
        for (const winner of pot.winners) {
          if (winner.seat === null) continue
          mine ||= winner.seat === this.mySeat
          const share = pot.amount / pot.winners.length
          this.flyChips(potWorld, this.stackOrigin(winner.seat), share, PAYOUT_DELAY + i * 0.25, true)
        }
      })
      playSound(mine ? 'win' : 'chips', PAYOUT_DELAY)
    } else if (moved) {
      playSound('chips')
    }
  }

  /** Remaining chips hug this seat’s rail edge, columns along the rail. */
  stackOrigin(seat) {
    const pose = seatStackPose(seat, CARD_Y)
    const view = this.seatViews[seat]
    // Bets / payouts fly to/from the play pile while shuffled chips live there.
    if (view?.railPlayPile) {
      const local = new THREE.Vector3(SHUFFLE_STAGE.x, 0, SHUFFLE_STAGE.z)
      return view.railStack.localToWorld(local)
    }
    return pose.position.clone()
  }

  handleKeyDown = (event) => {
    const tag = event.target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return
    if (this.mySeat === null) return
    const key = event.key.toLowerCase()
    if (key === 'f') {
      event.preventDefault()
      this.playChipShuffle(this.mySeat, false)
    } else if (key === 'h') {
      event.preventDefault()
      this.playChipShuffle(this.mySeat, true)
    } else if (key === 'g') {
      event.preventDefault()
      this.playChipTidy(this.mySeat)
    }
  }

  /** Load / bind shuffle charges for the current local player (localStorage). */
  syncShufflePrefsFromState(state) {
    const seat = state.mySeat !== null ? state.seats?.[state.mySeat] : null
    const playerId = seat?.playerId || null
    if (playerId === this.shufflePrefPlayerId) {
      this.tickShuffleCharges()
      return
    }
    this.persistShuffleCharges()
    this.shufflePrefPlayerId = playerId
    const pref = loadShufflePref(playerId)
    if (pref) {
      this.shuffleCharges = pref.charges
      this.shuffleRefillAt = pref.refillAt
    } else {
      this.shuffleCharges = SHUFFLE_MAX_CHARGES
      this.shuffleRefillAt = 0
    }
    this.tickShuffleCharges()
    this.persistShuffleCharges()
    this.syncShuffleButton()
  }

  persistShuffleCharges() {
    if (!this.shufflePrefPlayerId) return
    saveShufflePref(this.shufflePrefPlayerId, this.shuffleCharges, this.shuffleRefillAt)
  }

  /** Apply pending shuffle refills (+1 / 30s while below max). */
  tickShuffleCharges(now = Date.now()) {
    if (this.shuffleCharges >= SHUFFLE_MAX_CHARGES) {
      if (this.shuffleRefillAt) {
        this.shuffleRefillAt = 0
        this.persistShuffleCharges()
      }
      return
    }
    if (!this.shuffleRefillAt) return
    let changed = false
    while (
      this.shuffleRefillAt &&
      now >= this.shuffleRefillAt &&
      this.shuffleCharges < SHUFFLE_MAX_CHARGES
    ) {
      this.shuffleCharges += 1
      changed = true
      if (this.shuffleCharges >= SHUFFLE_MAX_CHARGES) {
        this.shuffleRefillAt = 0
      } else {
        this.shuffleRefillAt += SHUFFLE_REFILL_MS
      }
    }
    if (changed) this.persistShuffleCharges()
  }

  /** Spend one shuffle charge; start 30s refill if below max. */
  consumeShuffleCharge() {
    this.tickShuffleCharges()
    if (this.shuffleCharges <= 0) return false
    this.shuffleCharges -= 1
    // After any spend below max, keep a refill ticking (one charge / 30s).
    if (this.shuffleCharges < SHUFFLE_MAX_CHARGES && !this.shuffleRefillAt) {
      this.shuffleRefillAt = Date.now() + SHUFFLE_REFILL_MS
    }
    this.persistShuffleCharges()
    this.syncShuffleButton()
    return true
  }

  /** Update F/H button label: charges left, or cooldown seconds when empty. */
  syncShuffleButton() {
    this.tickShuffleCharges()
    const now = Date.now()
    const charges = this.shuffleCharges
    const waitSec =
      charges <= 0 && this.shuffleRefillAt
        ? Math.max(1, Math.ceil((this.shuffleRefillAt - now) / 1000))
        : 0
    const key = `${charges}:${waitSec}:${this.mySeat}`
    if (key === this.shuffleUiKey) return
    this.shuffleUiKey = key

    for (const view of this.seatViews) {
      const btn = view.shuffleBtn
      if (!btn) continue
      if (charges > 0) {
        btn.textContent = `洗 ${charges}/${SHUFFLE_MAX_CHARGES}`
        btn.title = `两摞交替叠成一摞（F / H）· 剩余 ${charges} 次`
        btn.disabled = false
      } else {
        btn.textContent = waitSec > 0 ? `洗 ${waitSec}s` : `洗 0/${SHUFFLE_MAX_CHARGES}`
        btn.title =
          waitSec > 0
            ? `${waitSec} 秒后恢复 1 次（最多 ${SHUFFLE_MAX_CHARGES} 次）`
            : `次数已用完，每 ${SHUFFLE_REFILL_MS / 1000} 秒恢复 1 次`
        btn.disabled = true
      }
    }
  }

  /**
   * Two piles → alternate merge into one (F / H). Entertainment only.
   * `remote: true` = peer flourish (no charge spend); still animates that seat.
   */
  playChipShuffle(seatIndex, reverse = false, { remote = false } = {}) {
    const view = this.seatViews[seatIndex]
    if (!view || view.chipPlayBusy) return
    if (!remote && seatIndex !== this.mySeat) return
    if (!remote) {
      this.tickShuffleCharges()
      if (this.shuffleCharges <= 0) {
        this.syncShuffleButton()
        return
      }
    }
    const pieces = collectRoundPieces(view.railStack)
    if (pieces.length < 2) return
    if (!remote && !this.consumeShuffleCharge()) return
    view.chipPlayBusy = true
    let settled = false
    const release = (keepPlayPile = true) => {
      if (settled) return
      settled = true
      if (keepPlayPile) view.railPlayPile = true
      view.chipPlayBusy = false
    }
    const started = animateChipShuffle(view.railStack, (tween) => this.addTween(tween), {
      reverse,
      reusePlayPile: !!view.railPlayPile,
      onDone: () => release(true),
    })
    if (!started) {
      release(false)
      return
    }
    if (!remote && seatIndex === this.mySeat) {
      this.onChipPlay?.({ action: 'shuffle', reverse: Boolean(reverse) })
    }
    // Failsafe: never leave the rail locked if a tween is dropped.
    window.setTimeout(() => release(true), 6000)
  }

  /** Mark rail as tidied: one neat stack, no separate won pile. */
  markRailTidied(view) {
    view.railWonAmount = 0
    view.railNeat = true
    view.railPlayPile = false
    view.railMessySalt = 0
    this.clearBotTidyTimer(view)
    this.persistRailLayout(view)
  }

  persistRailLayout(view) {
    saveRailLayoutPref(view.railOwnerId, {
      neat: view.railNeat,
      salt: view.railMessySalt,
    })
  }

  /** Restore neat/messy prefs for this seat owner (survives page refresh). */
  restoreRailLayout(view, playerId) {
    const pref = readRailLayoutPref(playerId)
    if (!pref) {
      // No saved preference: humans stay messy until they press G.
      view.railNeat = false
      view.railMessySalt = 0
      return
    }
    view.railNeat = pref.neat
    view.railMessySalt = pref.neat ? 0 : pref.salt || 0
  }

  applyRailStack(view, { animate = false, force = false } = {}) {
    const stack = view.stackAmount ?? 0
    const plaques = view.stackPlaques ?? 0
    const won = Math.min(view.railWonAmount ?? 0, stack)
    // After tidy, base stays neat; only the won pile (if any) is loose beside it.
    const messy = !view.railNeat
    // Keep rebuilt chips on the zone-edge play pile until the player tidies.
    const offsetX = view.railPlayPile ? SHUFFLE_STAGE.x : 0
    const offsetZ = view.railPlayPile ? SHUFFLE_STAGE.z : 0
    if (messy && !view.railMessySalt) {
      // Deterministic per owner so refresh doesn’t invent a new scatter.
      const id = String(view.railOwnerId || '')
      let hash = 2166136261
      for (let i = 0; i < id.length; i++) hash = (hash ^ id.charCodeAt(i)) * 16777619
      view.railMessySalt = (Math.abs(hash) % 90000) + 1
      this.persistRailLayout(view)
    }
    if (!messy) view.railMessySalt = 0
    if (force) view.railStack.userData.key = ''
    setChipStack(view.railStack, stack, this.bigBlind, {
      plaques,
      plaqueValue: this.plaqueValue,
      messy,
      wonAmount: won,
      offsetX,
      offsetZ,
      layoutSalt: view.railMessySalt || 0,
    })
    view.railStack.visible = stack > 0
    if (animate) playSound('chips')
  }

  /** Restack rail chips into neat denomination columns (G / bot auto / peer sync). */
  playChipTidy(seatIndex, { force = false, remote = false } = {}) {
    const view = this.seatViews[seatIndex]
    if (!view || view.chipPlayBusy) return
    if (!force && !remote && seatIndex !== this.mySeat) return
    const stack = view.stackAmount ?? 0
    const plaques = view.stackPlaques ?? 0
    if (stack <= 0) {
      this.markRailTidied(view)
      return
    }

    // Rebuild a clean layout key, then animate current pieces toward those poses.
    const columns = planStackColumns(stack, plaques, this.plaqueValue)
    const poses = columnLayoutPoses(columns)
    const roundPoses = poses.filter((p) => !p.plaque)
    const pieces = collectRoundPieces(view.railStack)
    this.markRailTidied(view)
    if (!pieces.length) {
      this.applyRailStack(view, { force: true })
      return
    }

    view.chipPlayBusy = true
    playSound('chips')
    // Match count: rebuild first if piece count drifted after shuffle.
    if (pieces.length !== roundPoses.length) {
      this.applyRailStack(view, { force: true })
      view.chipPlayBusy = false
      if (!remote && seatIndex === this.mySeat) this.onChipPlay?.({ action: 'tidy' })
      return
    }

    const started = animateChipTidy(pieces, roundPoses, (tween) => this.addTween(tween), {
      onDone: () => {
        this.applyRailStack(view, { force: true })
        view.chipPlayBusy = false
      },
    })
    if (!started) {
      this.applyRailStack(view, { force: true })
      view.chipPlayBusy = false
    }
    if (!remote && seatIndex === this.mySeat) this.onChipPlay?.({ action: 'tidy' })
  }

  /** Apply a peer `chipPlay` event from the room socket. */
  applyRemoteChipPlay({ seat, action, reverse = false } = {}) {
    if (seat === null || seat === undefined || seat === this.mySeat) return
    if (action === 'tidy') this.playChipTidy(seat, { remote: true })
    else this.playChipShuffle(seat, Boolean(reverse), { remote: true })
  }

  clearBotTidyTimer(view) {
    if (!view?.botTidyTimer) return
    window.clearTimeout(view.botTidyTimer)
    view.botTidyTimer = null
  }

  /** After a bot receives chips, tidy once the flight has time to land. */
  scheduleBotTidy(view, seatIndex) {
    this.clearBotTidyTimer(view)
    const delayMs = Math.round((PAYOUT_DELAY + CHIP_FLIGHT + 0.35) * 1000)
    view.botTidyTimer = window.setTimeout(() => {
      view.botTidyTimer = null
      this.playChipTidy(seatIndex, { force: true })
    }, delayMs)
  }

  /** Bots: if a win somehow left the rail messy, tidy at the next deal. */
  onNewHandChipHousekeeping(state) {
    state.seats.forEach((seat) => {
      if (!seat.bot || !seat.playerId) return
      const view = this.seatViews[seat.index]
      if (!view) return
      if ((view.railWonAmount ?? 0) > 0 || !view.railNeat || view.railPlayPile) {
        this.playChipTidy(seat.index, { force: true })
      }
    })
  }

  flyChips(from, to, amount, delay = 0, vanish = false, { plaques = 0, onDone } = {}) {
    const stack = createChipStack()
    if (plaques > 0) {
      setChipStack(stack, Math.max(amount, plaques * this.plaqueValue), this.bigBlind, {
        plaques,
        plaqueValue: this.plaqueValue,
      })
    } else {
      setChipStack(stack, Math.min(chipCount(amount, this.bigBlind), 6), this.bigBlind, { asCount: true })
    }
    stack.position.copy(from)
    stack.visible = false
    this.scene.add(stack)
    const start = from.clone()
    this.addTween({
      target: stack,
      delay,
      duration: CHIP_FLIGHT,
      update: (t) => {
        const eased = easeInOutCubic(t)
        stack.visible = true
        stack.position.lerpVectors(start, to, eased)
        stack.position.y += Math.sin(Math.PI * t) * 0.14
        if (vanish && t > 0.75) stack.scale.setScalar(1 - (t - 0.75) * 3.5)
      },
      done: () => {
        this.scene.remove(stack)
        onDone?.()
      },
    })
  }

  /**
   * Plaque ↔ round exchange with the dealer: hide the rail tray, fly chips to
   * the cashier, then fly the other denomination back and rebuild the tray.
   */
  startPlaqueExchange(view, seatIndex, oldPlaques, newPlaques) {
    const delta = newPlaques - oldPlaques
    if (!delta || view.chipPlayBusy) return
    view.chipPlayBusy = true
    view.railStack.visible = false
    const abs = Math.abs(delta)
    const unit = Math.max(1, this.plaqueValue || 100000)
    const amount = abs * unit
    const rail = this.stackOrigin(seatIndex)
    const desk =
      this.cashierPose?.clone() ?? new THREE.Vector3(0, CARD_Y + 0.02, -1.35)
    playSound('chips')

    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(view.exchangeTimer)
      this.finishPlaqueExchange(view)
    }
    clearTimeout(view.exchangeTimer)
    view.exchangeTimer = setTimeout(finish, (CHIP_FLIGHT * 2 + 0.45) * 1000)

    if (delta > 0) {
      // Loose rounds → dealer, then plaques return.
      this.flyChips(rail, desk, amount, 0, true)
      this.flyChips(desk, rail, amount, CHIP_FLIGHT + 0.12, false, {
        plaques: abs,
        onDone: finish,
      })
    } else {
      // Plaques → dealer, then rounds return.
      this.flyChips(rail, desk, amount, 0, true, { plaques: abs })
      this.flyChips(desk, rail, amount, CHIP_FLIGHT + 0.12, false, {
        onDone: finish,
      })
    }
  }

  finishPlaqueExchange(view) {
    // Exchange rebuilds the tray as one messy group (not an auto-tidy).
    view.railWonAmount = 0
    view.railPlayPile = false
    view.railNeat = false
    view.railMessySalt = 0
    this.clearBotTidyTimer(view)
    this.persistRailLayout(view)
    this.applyRailStack(view, { animate: true, force: true })
    view.chipPlayBusy = false
  }

  renderSeat(view, seat, hostId, toAct, showBets = true) {
    const taken = Boolean(seat.playerId)
    const status = !taken ? 'empty' : seat.index === this.mySeat ? 'mine' : 'taken'
    view.status = status
    view.chair.setStatus(status, this.hoveredSeat === seat.index)

    let tag = ''
    if (taken && seat.bot) tag = '电脑'
    else if (taken && !seat.connected) tag = '离线'
    else if (taken && seat.playerId === hostId) tag = '房主'
    else if (!taken && this.mySeat === null) tag = '点击入座'

    view.numberEl.textContent = String(seat.index + 1)
    view.nameEl.textContent = taken ? seat.name : '空位'
    view.tagEl.textContent = tag
    view.stackEl.textContent = taken ? formatChips(seat.stack ?? 0) : ''
    const lastAction = taken ? (seat.lastAction ?? '') : ''
    if (lastAction !== view.lastAction && this.handId !== undefined) {
      if (lastAction === '过牌') playSound('check')
      if (lastAction === '弃牌') playSound('fold')
    }
    view.lastAction = lastAction
    view.actionEl.textContent = lastAction
    view.actionEl.className = ['seat-action', actionTone(lastAction)].filter(Boolean).join(' ')
    view.element.className = [
      'seat-label',
      `is-${status}`,
      taken && !seat.connected ? 'is-offline' : '',
      taken && seat.folded ? 'is-folded' : '',
      taken && seat.index === toAct ? 'is-turn' : '',
    ]
      .filter(Boolean)
      .join(' ')

    const bet = taken && showBets ? (seat.bet ?? 0) : 0
    view.betLabel.visible = bet > 0
    view.betEl.textContent = formatChips(bet)
    const spot = this.betPosition(seat.index)
    view.betStack.position.copy(spot)
    view.betStack.rotation.y = seatAngle(seat.index) + Math.PI / 2
    setChipStack(view.betStack, bet, this.bigBlind, { messy: true })
    // Amount tip: centered over the stack, floating above the top chip.
    const betH = view.betStack.userData.height ?? chipStackHeight(bet, this.bigBlind)
    const tipGap = 0.09
    view.betLabel.position.set(spot.x, spot.y + betH + tipGap, spot.z)

    const railPose = seatStackPose(seat.index, CARD_Y)
    view.railStack.position.copy(railPose.position)
    // Columns (local +X) run along the rail tangent — a row hugging the edge.
    view.railStack.rotation.y = railPose.yaw
    const nextStack = taken ? seat.stack ?? 0 : 0
    const nextPlaques = taken ? Number(seat.plaques) || 0 : 0
    const prevPlaques = Number(view.stackPlaques) || 0
    const prevStack = Number(view.stackAmount) || 0
    const ownerId = taken ? seat.playerId : null
    let ownerChanged = false
    // Only reset tidy state when the seat changes hands or empties — not on
    // camera/watch switches, and not when stack hits 0 during an all-in.
    if (!taken) {
      ownerChanged = view.railOwnerId !== null
      view.railWonAmount = 0
      view.railNeat = false
      view.railPlayPile = false
      view.railMessySalt = 0
      this.clearBotTidyTimer(view)
      view.railOwnerId = null
    } else if (view.railOwnerId !== ownerId) {
      ownerChanged = true
      view.railWonAmount = 0
      view.railPlayPile = false
      this.clearBotTidyTimer(view)
      view.railOwnerId = ownerId
      this.restoreRailLayout(view, ownerId)
    } else if (nextStack <= 0) {
      view.railWonAmount = 0
      view.railPlayPile = false
      view.railMessySalt = 0
      this.clearBotTidyTimer(view)
    } else if (nextStack > prevStack && prevStack > 0) {
      // Fresh winnings stay in their own pile — don't remix with what was already there.
      view.railWonAmount = (view.railWonAmount ?? 0) + (nextStack - prevStack)
      // Humans never auto-tidy; only bots restack after a win lands.
      if (seat.bot && seat.index !== this.mySeat) this.scheduleBotTidy(view, seat.index)
    } else if (nextStack > prevStack && prevStack <= 0 && seat.bot && seat.index !== this.mySeat) {
      // Sit / rebuy stack appearing — tidy once it lands.
      this.scheduleBotTidy(view, seat.index)
    } else if (nextStack < prevStack) {
      // Spend from the won pile first, then the base.
      const won = view.railWonAmount ?? 0
      const loss = prevStack - nextStack
      view.railWonAmount = loss >= won ? 0 : won - loss
    }
    if (!view.chipPlayBusy) {
      const exchanged = taken && prevPlaques !== nextPlaques && nextStack > 0
      if (exchanged) {
        // Keep previous tray amounts for the outbound flight, then store target.
        this.startPlaqueExchange(view, seat.index, prevPlaques, nextPlaques)
        view.stackAmount = nextStack
        view.stackPlaques = nextPlaques
      } else {
        const stackChanged = nextStack !== prevStack || nextPlaques !== prevPlaques
        view.stackAmount = nextStack
        view.stackPlaques = nextPlaques
        // Skip rebuild when nothing changed — keeps a tidied rail intact across
        // seat/camera switches and routine room syncs.
        if (stackChanged || ownerChanged || !view.railStack.userData.key) {
          this.applyRailStack(view, { force: ownerChanged })
        }
      }
    } else {
      view.stackAmount = nextStack
      view.stackPlaques = nextPlaques
    }
    // Chip play buttons only on my rail.
    const showPlay = taken && seat.index === this.mySeat && (seat.stack ?? 0) > 0
    view.playLabel.visible = showPlay
    if (showPlay) {
      // Lower-left of my apron (player view): +tangent is screen-left at the near rail.
      view.playLabel.position.set(
        railPose.position.x + railPose.tx * 0.28 - railPose.nx * 0.04,
        CARD_Y + 0.035,
        railPose.position.z + railPose.tz * 0.28 - railPose.nz * 0.04,
      )
      this.syncShuffleButton()
    }

    if (seat.index !== toAct) view.element.style.removeProperty('--turn-left')
    // Don't let this seat's nameplate sit in front of the camera we're using.
    view.label.visible = seat.index !== this.viewSeat()
    if (taken && seat.avatar?.characterId) {
      const headY = view.avatar?.mesh?.position?.y
      view.label.position.y = Number.isFinite(headY)
        ? headY + AVATAR_HEIGHT * LABEL_HEAD_FRAC
        : TAKEN_LABEL_FALLBACK
    } else {
      view.label.position.y = EMPTY_LABEL_HEIGHT
    }
  }

  /** Start a smooth fly to a camera pose (never snaps). */
  flyToPose(position, target, { deal = false, yaw = 0 } = {}) {
    this.dealCamera = Boolean(deal)
    this.seatPose = null
    // Look offsets aren't applied during a fly — park them at 0, then ease
    // `postFlyLookYaw` in once seatPose is restored (avoids a yaw pop on landing).
    this.postFlyLookYaw = yaw
    this.lookGoal = { yaw: 0, pitch: 0, zoom: 0 }
    this.cameraGoal = { position: position.clone(), target: target.clone() }
    this.controls.enabled = false
  }

  aimCamera() {
    if (this.cameraTune) return
    this.dealCamera = false
    const seat = this.viewSeat()
    if (seat === null) {
      const pose = this.overviewPose(this.liveSeats)
      this.flyToPose(pose.position, pose.target)
      this.setOverviewControls()
    } else {
      // Prefer a hand-tuned pose; otherwise look into this seat’s own apron.
      const tuned = this.cameraTunes[String(seat)]
      const pose = tuned
        ? {
          position: new THREE.Vector3(...tuned.eye),
          target: new THREE.Vector3(...tuned.target),
        }
        : seatCameraPose(seat, SEAT_EYE_HEIGHT)
      this.flyToPose(pose.position, pose.target, {
        yaw: regionLookYaw(seat, this.turn?.seat ?? null),
      })
    }
  }

  /** Soft pan toward the far bank (eased via applySeatLook — never snaps). */
  focusRegion(toAct) {
    if (this.dealCamera || this.cameraTune || this.cameraGoal) return
    const seat = this.viewSeat()
    if (seat === null || !this.seatPose) return
    this.lookGoal.yaw = regionLookYaw(seat, toAct)
  }

  hasDealTweens() {
    return this.tweens.some((t) => t.kind === 'deal')
  }

  /** During deal animations, glance at the board from this seat. */
  beginDealCamera() {
    // Temporarily disabled — verify each seat can read the board without it.
    if (!DEAL_CAMERA_ENABLED) return
    if (this.cameraTune) return
    const seat = this.viewSeat()
    if (seat === null) return
    const pose = dealWatchPose(seat)
    this.flyToPose(pose.position, pose.target, { deal: true, yaw: 0 })
  }

  /** After a seat/view change, keep watching the board if cards are still flying. */
  resumeDealCameraIfNeeded() {
    if (this.cameraTune || this.viewSeat() === null) return
    if (this.hasDealTweens()) this.beginDealCamera()
  }

  endDealCamera() {
    if (!this.dealCamera) return
    // Still dealing (e.g. hole→board gap in the same frame) — stay on the board shot.
    if (this.hasDealTweens()) return
    this.dealCamera = false
    this.aimCamera()
  }

  setOverviewControls() {
    this.controls.enablePan = false
    this.controls.screenSpacePanning = false
    this.controls.minDistance = 2.5
    this.controls.maxDistance = 9
    this.controls.minPolarAngle = 0
    this.controls.maxPolarAngle = 1.45
  }

  setTuneControls() {
    this.controls.enablePan = true
    this.controls.screenSpacePanning = true
    this.controls.minDistance = 0.25
    this.controls.maxDistance = 6
    this.controls.minPolarAngle = 0.05
    this.controls.maxPolarAngle = Math.PI * 0.95
  }

  /** Free-orbit the current seat camera so you can pick a best pose, then copy JSON. */
  setCameraTune(on) {
    const seat = this.viewSeat()
    if (on && seat === null) return false
    this.cameraTune = Boolean(on)
    if (!this.cameraTune) {
      this.setOverviewControls()
      this.aimCamera()
      return true
    }
    this.cameraGoal = null
    this.seatPose = null
    this.look = { yaw: 0, pitch: 0, zoom: 0 }
    this.lookGoal = { yaw: 0, pitch: 0, zoom: 0 }
    // Start from the current (or default) seat pose.
    const tuned = this.cameraTunes[String(seat)]
    const base = tuned
      ? {
        position: new THREE.Vector3(...tuned.eye),
        target: new THREE.Vector3(...tuned.target),
      }
      : seatCameraPose(seat, SEAT_EYE_HEIGHT)
    this.camera.position.copy(base.position)
    this.controls.target.copy(base.target)
    this.camera.lookAt(this.controls.target)
    this.setTuneControls()
    this.controls.enabled = true
    this.controls.update()
    return true
  }

  /** Snapshot relative + absolute camera numbers for the current view seat. */
  describeCameraTune(seat = this.viewSeat()) {
    if (seat === null) return null
    const eye = this.camera.position
    const target = this.controls.target
    const { center, nx, nz, tx, tz } = seatZoneFrame(seat)
    const eyeOutset = (center.x - eye.x) * nx + (center.z - eye.z) * nz
    const eyeAlong = (eye.x - center.x) * tx + (eye.z - center.z) * tz
    const lookInset = (target.x - center.x) * nx + (target.z - center.z) * nz
    const lookAlong = (target.x - center.x) * tx + (target.z - center.z) * tz
    return {
      seat,
      eye: [round3(eye.x), round3(eye.y), round3(eye.z)],
      target: [round3(target.x), round3(target.y), round3(target.z)],
      // 前后：沿座位法线（出座位为正）
      eyeOutset: round3(eyeOutset),
      lookInset: round3(lookInset),
      // 左右：沿台缘切线
      eyeAlong: round3(eyeAlong),
      lookAlong: round3(lookAlong),
      // 上下：世界高度
      eyeY: round3(eye.y),
      lookY: round3(target.y),
    }
  }

  /**
   * Nudge eye / look in zone axes while tuning.
   * `eyeY`/`lookY` = 上下, `eyeOutset`/`lookInset` = 前后, `eyeAlong`/`lookAlong` = 左右.
   */
  nudgeCameraTune(delta = {}) {
    if (!this.cameraTune) return null
    const seat = this.viewSeat()
    if (seat === null) return null
    const { nx, nz, tx, tz } = seatZoneFrame(seat)
    const eye = this.camera.position
    const target = this.controls.target
    if (delta.eyeOutset) {
      eye.x -= nx * delta.eyeOutset
      eye.z -= nz * delta.eyeOutset
    }
    if (delta.eyeAlong) {
      eye.x += tx * delta.eyeAlong
      eye.z += tz * delta.eyeAlong
    }
    if (delta.eyeY) eye.y += delta.eyeY
    if (delta.lookInset) {
      target.x += nx * delta.lookInset
      target.z += nz * delta.lookInset
    }
    if (delta.lookAlong) {
      target.x += tx * delta.lookAlong
      target.z += tz * delta.lookAlong
    }
    if (delta.lookY) target.y += delta.lookY
    eye.y = THREE.MathUtils.clamp(eye.y, 0.6, 3.2)
    target.y = THREE.MathUtils.clamp(target.y, TABLE.height - 0.05, 2.4)
    this.controls.update()
    return this.describeCameraTune(seat)
  }

  saveCameraTune(seat = this.viewSeat()) {
    const shot = this.describeCameraTune(seat)
    if (!shot) return null
    this.cameraTunes[String(seat)] = shot
    saveCameraTunes(this.cameraTunes)
    return shot
  }

  clearCameraTune(seat = this.viewSeat()) {
    if (seat === null) return
    delete this.cameraTunes[String(seat)]
    saveCameraTunes(this.cameraTunes)
    if (!this.cameraTune) this.aimCamera()
  }

  exportCameraTunes() {
    return JSON.stringify(this.cameraTunes, null, 2)
  }

  /**
   * Spectator framing: board + dealer + live players (equal weight — no actor chase).
   * Camera stays on the near rail (+Z), opposite the dealer (−Z).
   */
  overviewPose(liveSeats = []) {
    const weights = []
    const push = (x, z, w) => weights.push({ x, z, w })

    push(0, 0, 1.4) // board centre — keep public cards in frame
    push(0, DEALER_Z, 0.7) // dealer

    for (const seat of liveSeats) {
      const p = seatChairPosition(seat)
      push(p.x, p.z, 1)
    }

    let tw = 0
    let ix = 0
    let iz = 0
    for (const p of weights) {
      ix += p.x * p.w
      iz += p.z * p.w
      tw += p.w
    }
    ix /= tw
    iz /= tw

    const target = new THREE.Vector3(
      THREE.MathUtils.clamp(ix * 0.28, -0.6, 0.6),
      TABLE.height,
      THREE.MathUtils.clamp(iz * 0.22, -0.5, 0.35),
    )

    const position = new THREE.Vector3(
      THREE.MathUtils.clamp(ix * 0.75, -1.7, 1.7),
      OVERVIEW.position.y,
      OVERVIEW.position.z + THREE.MathUtils.clamp(-iz * 0.2, -0.35, 0.45),
    )
    return { position, target }
  }

  /** Seated view: turn the head by dragging, lean in or back with the wheel. */
  applySeatLook(dt) {
    const k = 1 - Math.exp(-dt * 12)
    for (const key of Object.keys(this.look)) {
      this.look[key] += (this.lookGoal[key] - this.look[key]) * k
    }
    const { position, target } = this.seatPose
    const forward = target.clone().sub(position)
    const distance = forward.length()
    forward.normalize()
    const eye = position.clone().addScaledVector(forward, this.look.zoom * distance)
    const right = new THREE.Vector3().crossVectors(forward, UP).normalize()
    const direction = forward.applyAxisAngle(right, this.look.pitch).applyAxisAngle(UP, this.look.yaw)
    this.camera.position.copy(eye)
    this.camera.lookAt(eye.add(direction))
  }

  resetView = () => {
    if (this.cameraTune) {
      const seat = this.viewSeat()
      if (seat === null) return
      const base = seatCameraPose(seat, SEAT_EYE_HEIGHT)
      // Soft return even while tuning; re-enable orbit after the fly lands.
      this.tuneResetPending = true
      this.flyToPose(base.position, base.target)
      return
    }
    const seat = this.viewSeat()
    const yaw = regionLookYaw(seat, this.turn?.seat ?? null)
    if (seat === null) {
      const pose = this.overviewPose(this.liveSeats)
      this.flyToPose(pose.position, pose.target)
    } else if (this.seatPose && !this.cameraGoal) {
      // Ease look offsets back — never snap yaw/pitch/zoom.
      this.lookGoal.yaw = yaw
      this.lookGoal.pitch = 0
      this.lookGoal.zoom = 0
    } else {
      this.aimCamera()
    }
  }

  handleWheel = (event) => {
    if (this.cameraTune) {
      // Shift+滚轮：抬高/压低眼睛；Alt+滚轮：抬高/压低注视点。
      if (event.shiftKey || event.altKey) {
        event.preventDefault()
        const step = event.deltaY > 0 ? -0.04 : 0.04
        if (event.altKey) this.nudgeCameraTune({ lookY: step })
        else this.nudgeCameraTune({ eyeY: step })
      }
      return
    }
    if (this.viewSeat() === null) return
    event.preventDefault()
    const zoom = this.lookGoal.zoom - event.deltaY * 0.0012
    this.lookGoal.zoom = THREE.MathUtils.clamp(zoom, LOOK_LIMITS.zoomOut, LOOK_LIMITS.zoomIn)
  }

  betPosition(seat) {
    const layout = getSeatLayout(seat, CARD_Y)
    if (seat !== this.mySeat) return layout.bet.clone()
    // Keep bet beside my hole cards inside the same apron.
    const position = layout.bet.clone()
    position.addScaledVector(layout.tangent, CARD_SIZE.width * MY_CARD_SCALE * 0.35 + 0.1)
    return position
  }

  updateButton(button, stage) {
    if (button < 0 || stage === 'idle') {
      this.buttonDisc.visible = false
      this.buttonGoal = null
      return
    }
    const goal = getSeatLayout(button).button.clone()
    if (!this.buttonDisc.visible) this.buttonDisc.position.copy(goal)
    this.buttonDisc.visible = true
    this.buttonGoal = goal
  }

  /** Hole cards sit in this seat’s own apron; mine are stacked & fanned toward the eyes. */
  holePlacement(seat, slot) {
    const mine = seat === this.mySeat
    const code = this.holeCards.get(`${seat}-${slot}`)?.userData.code
    const shown = code && code !== HIDDEN_CARD
    if (!mine && shown && this.stage === 'showdown') return this.showdownPlacement(seat, slot)
    const layout = getSeatLayout(seat, CARD_Y)
    const scale = mine ? MY_CARD_SCALE : 1
    let yaw = layout.holeYaw ?? layout.yaw
    const position = layout.hole.clone()
    if (mine) {
      // Stack in camera space: left = bottom, right = top (covers left).
      const eye = this.viewerPosition()
      const towardEye = eye.clone().sub(position)
      if (towardEye.lengthSq() < 1e-8) towardEye.set(0, 1, 0)
      else towardEye.normalize()
      // Same right-handedness as Three.js lookAt: right = up × (eye − target).
      let camRight = new THREE.Vector3(0, 1, 0).cross(towardEye)
      if (camRight.lengthSq() < 1e-8) camRight.copy(layout.tangent)
      else camRight.normalize()

      const side = slot === 0 ? -1 : 1
      // Tip faces toward the eyes, then add inward pitch so bottoms lean into the table.
      const faceTilt = Math.acos(THREE.MathUtils.clamp(towardEye.y, -1, 1))
      const tilt = faceTilt + MY_CARD_TILT_BIAS + MY_CARD_INWARD_PITCH
      yaw -= side * MY_CARD_FAN
      const roll = -side * MY_CARD_ROLL
      const lift = Math.sin(tilt) * (CARD_SIZE.height / 2) * scale + 0.01
      // Flush edges: half visual width with a hair of overlap, no mid gap.
      const halfW = (CARD_SIZE.width * scale * MY_CARD_OVERLAP) / 2
      position.addScaledVector(camRight, side * halfW)
      position.y += lift
      // Slide slightly toward table centre so the pitched bottom clears the rail.
      if (layout.normal) position.addScaledVector(layout.normal, 0.012)
      // Barely layered so the right card draws on top without size jump.
      position.addScaledVector(towardEye, slot * MY_CARD_STACK_DEPTH)
      return { position, yaw, tilt, roll, scale }
    }
    // Other seats: edges almost touching (no visible gap between the pair).
    const spread = (slot - 0.5) * CARD_SIZE.width * 0.98
    position.addScaledVector(layout.tangent, spread)
    return { position, yaw, tilt: 0, scale }
  }

  /** Board scale/tilt depend on whether this seat is far along the long rail. */
  boardViewStyle(seat = this.viewSeat()) {
    if (seat !== null && FAR_BOARD_SEATS.has(seat)) {
      return { scale: FAR_BOARD_SCALE, tilt: FAR_BOARD_TILT }
    }
    return { scale: BOARD_SCALE, tilt: seat === null ? 0 : BOARD_TILT }
  }

  /** Seated players see the board lifted slightly at the far edge so it reads at a glance. */
  boardPlacement(k) {
    const { tilt } = this.boardViewStyle()
    const lift = Math.sin(tilt) * (CARD_SIZE.height / 2)
    return { position: new THREE.Vector3((k - 2) * BOARD_SPACING, lift, 0), yaw: 0, tilt }
  }

  /** Refresh board size goal whenever the viewing seat changes. */
  syncBoardViewStyle() {
    this.boardScaleGoal = this.boardViewStyle().scale
  }

  relayoutCards() {
    for (const [key, card] of this.holeCards) {
      if (!card.userData.landed) continue
      const [seat, slot] = key.split('-').map(Number)
      this.applyPlacement(card, this.holePlacement(seat, slot))
    }
    this.boardCards.forEach((card, k) => {
      if (card.userData.landed) this.applyPlacement(card, this.boardPlacement(k))
    })
  }

  applyPlacement(card, { position, yaw, tilt = 0, roll = 0, scale = 1 }) {
    card.position.copy(position)
    card.rotation.set(tilt, yaw, roll, 'YXZ')
    card.scale.setScalar(scale)
  }

  updateCards(state) {
    const instant = this.handId === undefined
    const newHand = state.handId !== this.handId
    const reachedShowdown = state.stage === 'showdown' && this.stage !== 'showdown' && !newHand
    this.stage = state.stage
    if (newHand) {
      this.clearCards()
      this.handId = state.handId
      if (!instant) this.onNewHandChipHousekeeping(state)
      if (state.stage !== 'idle') this.dealHoleCards(state, instant)
    }
    this.syncHoleCards(state.seats, instant)
    this.syncBoard(state.board, instant)
    if (reachedShowdown) this.raiseShowdownCards(instant)
  }

  raiseShowdownCards(instant) {
    let order = 0
    for (const [key, card] of this.holeCards) {
      const [seat, slot] = key.split('-').map(Number)
      const { landed, code } = card.userData
      if (seat === this.mySeat || !landed || !code || code === HIDDEN_CARD) continue
      const placement = this.holePlacement(seat, slot)
      if (instant) this.applyPlacement(card, placement)
      else this.moveCard(card, placement, order++ * SHOWDOWN_STAGGER)
    }
  }

  dealHoleCards(state, instant) {
    const withCards = new Set(state.seats.filter((s) => s.cards?.length).map((s) => s.index))
    const order = (state.dealOrder ?? []).filter((seat) => withCards.has(seat))
    if (!instant && order.length) this.beginDealCamera()

    for (let slot = 0; slot < 2; slot++) {
      order.forEach((seat, i) => {
        const card = createCard()
        this.holeCards.set(`${seat}-${slot}`, card)
        this.scene.add(card)
        const placement = this.holePlacement(seat, slot)
        if (instant) this.placeCard(card, placement)
        else {
          const delay = (slot * order.length + i) * DEAL_STAGGER
          this.flyCard(card, placement, delay)
          playSound('deal', delay)
        }
      })
    }
  }

  syncHoleCards(seats, instant) {
    for (const seat of seats) {
      for (let slot = 0; slot < 2; slot++) {
        const key = `${seat.index}-${slot}`
        const code = seat.cards?.[slot]
        let card = this.holeCards.get(key)

        if (!code) {
          if (card) this.muckCard(key, card, instant)
          continue
        }
        if (!card) {
          card = createCard()
          card.userData.code = code
          this.holeCards.set(key, card)
          this.scene.add(card)
          this.placeCard(card, this.holePlacement(seat.index, slot))
        }
        card.userData.code = code
        if (card.userData.landed) this.revealIfKnown(card, !instant)
      }
    }
  }

  syncBoard(board, instant) {
    const firstNew = this.boardCards.length
    const adding = board.length - firstNew
    if (!instant && adding > 0) this.beginDealCamera()
    board.forEach((code, k) => {
      if (this.boardCards[k]) return
      const card = createCard()
      card.userData.code = code
      this.boardCards[k] = card
      this.boardGroup.add(card)

      const placement = this.boardPlacement(k)
      if (instant) this.placeCard(card, placement)
      else {
        const delay = (k - firstNew) * DEAL_STAGGER
        this.flyCard(card, placement, delay, this.boardGroup)
        playSound('deal', delay)
      }
    })
  }

  placeCard(card, placement) {
    this.applyPlacement(card, placement)
    card.userData.landed = true
    this.revealIfKnown(card, false)
  }

  flyCard(card, { position, yaw, tilt = 0, roll = 0, scale = 1 }, delay, parent = this.scene) {
    const start = parent === this.scene ? DEAL_ORIGIN.clone() : parent.worldToLocal(DEAL_ORIGIN.clone())
    const startYaw = yaw + Math.PI * 0.75
    card.visible = false
    card.position.copy(start)
    card.rotation.order = 'YXZ'

    this.addTween({
      target: card,
      kind: 'deal',
      delay,
      duration: DEAL_DURATION,
      update: (t) => {
        const eased = easeOutCubic(t)
        card.visible = true
        card.position.lerpVectors(start, position, eased)
        card.position.y += Math.sin(Math.PI * t) * 0.18
        card.rotation.y = startYaw + (yaw - startYaw) * eased
        card.rotation.x = tilt * eased
        card.rotation.z = roll * eased
        card.scale.setScalar(1 + (scale - 1) * eased)
      },
      done: () => {
        card.userData.landed = true
        this.revealIfKnown(card, true)
      },
    })
  }

  revealIfKnown(card, animate) {
    const { code, faceUp, flip } = card.userData
    if (!code || code === HIDDEN_CARD || faceUp) return
    setCardFace(card, code)
    card.userData.faceUp = true
    if (!animate) {
      flip.rotation.z = 0
      return
    }
    playSound('flip')
    this.addTween({
      target: card,
      duration: FLIP_DURATION,
      update: (t) => {
        const eased = easeInOutCubic(t)
        flip.rotation.z = Math.PI * (1 - eased)
        flip.position.y = Math.sin(Math.PI * t) * 0.06
      },
    })
  }

  /** Eases a landed card from wherever it is now to a new placement. */
  moveCard(card, { position, yaw, tilt = 0, roll = 0, scale = 1 }, delay = 0) {
    const from = {
      position: card.position.clone(),
      yaw: card.rotation.y,
      tilt: card.rotation.x,
      roll: card.rotation.z,
      scale: card.scale.x,
    }
    const turn = shortestAngle(from.yaw, yaw)
    this.addTween({
      target: card,
      delay,
      duration: SHOWDOWN_RAISE_DURATION,
      update: (t) => {
        const eased = easeInOutCubic(t)
        card.position.lerpVectors(from.position, position, eased)
        card.rotation.set(
          from.tilt + (tilt - from.tilt) * eased,
          from.yaw + turn * eased,
          from.roll + (roll - from.roll) * eased,
          'YXZ',
        )
        card.scale.setScalar(from.scale + (scale - from.scale) * eased)
      },
    })
  }

  /** Where I'm looking from, so revealed cards can turn to face me. */
  viewerPosition() {
    const seat = this.viewSeat()
    if (seat === null) return this.camera.position.clone()
    return seatWorldPoint(seat, SEAT_OUTSET.eye, SEAT_EYE_HEIGHT)
  }

  /** At showdown other players' cards stand up toward me, like being shown across the table. */
  showdownPlacement(seat, slot) {
    const layout = getSeatLayout(seat, CARD_Y)
    const base = layout.hole.clone().multiplyScalar(SHOWDOWN_PULL_IN)
    const viewer = this.viewerPosition()
    const yaw = Math.atan2(viewer.x - base.x, viewer.z - base.z)
    const position = base.clone()
    position.addScaledVector(layout.tangent, (slot - 0.5) * CARD_SIZE.width * 0.98 * SHOWDOWN_SCALE)
    position.y = CARD_Y + Math.sin(SHOWDOWN_TILT) * (CARD_SIZE.height / 2) * SHOWDOWN_SCALE + 0.01
    return { position, yaw, tilt: SHOWDOWN_TILT, scale: SHOWDOWN_SCALE }
  }

  /** Left / right muck bank from the seat index (5 follows apron X). */
  muckSideForSeat(seatIndex) {
    if (seatIndex <= 3) return 'right'
    if (seatIndex >= 5) return 'left'
    return seatEdgeCenter(4).x >= 0 ? 'right' : 'left'
  }

  /**
   * Two muck piles flanking the board: right seats → +X, left seats → −X.
   * Keeps the community-card strip in the middle clear.
   */
  muckPlacement(side, indexInPile) {
    const sign = side === 'right' ? 1 : -1
    const col = indexInPile % 3
    const row = Math.floor(indexInPile / 3)
    const yaw = sign * (0.35 + (indexInPile * 0.37) % 1.1)
    return {
      position: new THREE.Vector3(
        sign * (0.52 + col * 0.03) + (row % 2) * sign * 0.01,
        CARD_Y + 0.0014 * indexInPile,
        -0.08 + row * 0.026,
      ),
      yaw,
      tilt: 0,
      scale: 1,
    }
  }

  muckSlot(card, seatIndex) {
    const side = this.muckSideForSeat(seatIndex)
    card.userData.muckSide = side
    if (!this.muckPile.includes(card)) this.muckPile.push(card)
    const indexInPile = this.muckPile.filter((c) => c.userData.muckSide === side).indexOf(card)
    return this.muckPlacement(side, Math.max(0, indexInPile))
  }

  /** Leave a folded card face-down in its side pile (faded). */
  parkMuckCard(card, seatIndex) {
    card.userData.mucked = true
    card.userData.landed = true
    card.userData.flip.rotation.z = Math.PI
    this.applyPlacement(card, this.muckSlot(card, seatIndex))
    setCardOpacity(card, MUCK_OPACITY)
  }

  /** Folded cards slide face-down into the left/right muck pile until the next hand. */
  muckCard(key, card, instant) {
    const seatIndex = Number(String(key).split('-')[0])
    this.holeCards.delete(key)
    this.tweens = this.tweens.filter((tween) => tween.target !== card)
    if (!this.scene.children.includes(card)) this.scene.add(card)

    if (instant || !card.userData.landed) {
      this.parkMuckCard(card, seatIndex)
      return
    }

    const from = card.position.clone()
    const fromYaw = card.rotation.y
    const fromTilt = card.rotation.x
    const fromFlip = card.userData.flip.rotation.z
    const fromScale = card.scale.x
    const fromOpacity = card.userData.front?.material?.opacity ?? 1
    const goal = this.muckSlot(card, seatIndex)

    this.addTween({
      target: card,
      duration: MUCK_DURATION,
      update: (t) => {
        const eased = easeInOutCubic(t)
        card.position.lerpVectors(from, goal.position, eased)
        card.position.y += Math.sin(Math.PI * t) * 0.1
        card.rotation.x = fromTilt * (1 - eased)
        card.rotation.y = fromYaw + shortestAngle(fromYaw, goal.yaw) * eased
        card.userData.flip.rotation.z = fromFlip + (Math.PI - fromFlip) * eased
        card.scale.setScalar(THREE.MathUtils.lerp(fromScale, 1, eased))
        setCardOpacity(card, THREE.MathUtils.lerp(fromOpacity, MUCK_OPACITY, eased))
      },
      done: () => this.parkMuckCard(card, seatIndex),
    })
  }

  removeCard(card, parent, onRemoved) {
    this.tweens = this.tweens.filter((tween) => tween.target !== card)
    parent.remove(card)
    disposeCard(card)
    onRemoved?.()
  }

  clearCards() {
    for (const card of this.holeCards.values()) this.removeCard(card, this.scene)
    for (const card of this.muckPile) this.removeCard(card, this.scene)
    for (const card of this.boardCards) this.removeCard(card, this.boardGroup)
    this.holeCards.clear()
    this.muckPile = []
    this.boardCards = []
  }

  addTween({ delay = 0, ...tween }) {
    this.tweens.push({ ...tween, start: this.time + delay })
  }

  runTweens() {
    const finished = []
    for (const tween of this.tweens) {
      const elapsed = this.time - tween.start
      if (elapsed < 0) continue
      const t = Math.min(1, elapsed / tween.duration)
      tween.update(t)
      if (t === 1) finished.push(tween)
    }
    if (!finished.length) return
    this.tweens = this.tweens.filter((tween) => !finished.includes(tween))
    for (const tween of finished) tween.done?.()
  }

  pointerNdc(event) {
    const rect = this.renderer.domElement.getBoundingClientRect()
    return new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    )
  }

  pickSeat(event) {
    this.raycaster.setFromCamera(this.pointerNdc(event), this.camera)
    const [hit] = this.raycaster.intersectObjects(this.hitMeshes, false)
    return hit ? hit.object.userData.seatIndex : null
  }

  pickDealer(event) {
    if (!this.dealerHitMesh) return false
    this.raycaster.setFromCamera(this.pointerNdc(event), this.camera)
    const hits = this.raycaster.intersectObject(this.dealerHitMesh, false)
    return hits.length > 0
  }

  handlePointerDown = (event) => {
    unlockAudio()
    this.pointerDown = { x: event.clientX, y: event.clientY }
    this.lastPointer = { x: event.clientX, y: event.clientY }
    if (this.viewSeat() !== null) this.renderer.domElement.setPointerCapture(event.pointerId)
  }

  handlePointerUp = (event) => {
    const down = this.pointerDown
    this.pointerDown = null
    this.lastPointer = null
    if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) return
    if (this.pickDealer(event)) {
      this.onDealerClick?.()
      return
    }
    const seat = this.pickSeat(event)
    if (seat === null) return
    if (this.seatViews[seat].status === 'empty') {
      this.onSeatClick?.(seat)
      return
    }
    // Spectator: click an occupied chair to watch from that player's view.
    if (this.mySeat === null) this.setWatchSeat(seat)
  }

  handlePointerMove = (event) => {
    if (this.cameraTune) return
    if (this.lastPointer && this.seatPose) {
      const { clamp } = THREE.MathUtils
      const goal = this.lookGoal
      goal.yaw = clamp(goal.yaw + (event.clientX - this.lastPointer.x) * 0.004, -LOOK_LIMITS.yaw, LOOK_LIMITS.yaw)
      goal.pitch = clamp(goal.pitch + (event.clientY - this.lastPointer.y) * 0.003, -LOOK_LIMITS.pitch, LOOK_LIMITS.pitch)
      this.lastPointer = { x: event.clientX, y: event.clientY }
      return
    }
    const seat = this.pickSeat(event)
    if (seat === this.hoveredSeat) return
    const previous = this.hoveredSeat
    this.hoveredSeat = seat
    for (const index of [previous, seat]) {
      if (index === null) continue
      const view = this.seatViews[index]
      view.chair.setStatus(view.status, index === seat)
    }
    const empty = seat !== null && this.seatViews[seat].status === 'empty'
    const watchable = this.mySeat === null && seat !== null && this.seatViews[seat].status !== 'empty'
    this.renderer.domElement.style.cursor = empty || watchable ? 'pointer' : ''
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.container
    if (!width || !height) return
    this.renderer.setSize(width, height)
    this.labelRenderer.setSize(width, height)
    this.camera.aspect = width / height
    // Keep the table's width in frame on tall, narrow windows.
    this.camera.fov = this.camera.aspect < 1 ? 50 / Math.max(this.camera.aspect, 0.45) ** 0.6 : 50
    this.camera.updateProjectionMatrix()
  }

  renderFrame = () => {
    const now = performance.now()
    const dt = Math.min((now - this.lastFrame) / 1000, 0.05)
    this.lastFrame = now
    this.time += dt

    this.runTweens()
    if (this.mySeat !== null) this.syncShuffleButton()
    const dealing = this.tweens.some((t) => t.kind === 'deal' && this.time >= t.start)
    const dealPending = this.hasDealTweens()
    this.dealer.userData.update(this.time, dealing, dt)
    this.backdrop.userData.update(this.time)
    // Leave the board shot only after every deal tween is gone and the lerp settled.
    if (this.dealCamera && !dealPending && !this.cameraGoal) this.endDealCamera()

    const serverNow = Date.now() + this.clockOffset
    for (const view of this.seatViews) view.avatar.update(this.camera, this.time, serverNow, this.smoke)
    this.smoke.update(dt, this.time)

    const viewSeat = this.viewSeat()
    const boardYawGoal =
      viewSeat === null ? 0 : yawTowardCenter(seatChairPosition(viewSeat))
    this.boardYaw += shortestAngle(this.boardYaw, boardYawGoal) * Math.min(1, dt * 4)
    this.boardGroup.rotation.y = this.boardYaw
    // Ease board size when entering/leaving a long-rail seat (2/3/7/8).
    this.boardScaleGoal = this.boardViewStyle(viewSeat).scale
    this.boardScale += (this.boardScaleGoal - this.boardScale) * Math.min(1, dt * 5)
    this.boardGroup.scale.setScalar(this.boardScale)

    if (this.buttonGoal) this.buttonDisc.position.lerp(this.buttonGoal, Math.min(1, dt * 6))

    let turnLeft = 1
    if (this.turn?.seat != null && this.seatViews[this.turn.seat]) {
      turnLeft =
        this.turn.deadline != null && this.turn.seconds > 0
          ? Math.max(0, (this.turn.deadline - serverNow) / (this.turn.seconds * 1000))
          : 1
      this.seatViews[this.turn.seat].element.style.setProperty('--turn-left', String(turnLeft))
      // Apron progress bar shrinks with remaining think time (shot clock or hourglass).
      this.zoneHighlights?.userData.setActProgress?.(this.turn.seat, turnLeft, this.turn.phase)
    }

    // Physical hourglass: mirror of the D button (upper-right of apron), clears hole cards.
    const bankOn = this.turn?.phase === 'bank' && this.turn?.seat != null
    let hg = { x: 0, y: CARD_Y + 0.14, z: 0, yaw: 0 }
    if (bankOn) {
      // Closer to the rail than the D button, further out on the +tangent side.
      const spot = seatZonePoint(this.turn.seat, SEAT_RADII.holeInset * 0.85, CARD_Y)
      hg = {
        x: spot.position.x + spot.tx * 0.28,
        y: CARD_Y + 0.14,
        z: spot.position.z + spot.tz * 0.28,
        yaw: Math.atan2(-spot.nx, -spot.nz),
      }
    }
    this.hourglass?.userData.update?.(dt, {
      active: bankOn,
      level: bankOn ? turnLeft : 0,
      ...hg,
    })

    if (this.cameraTune && !this.cameraGoal) {
      this.controls.update()
    } else if (this.cameraGoal) {
      const k = 1 - Math.exp(-dt * 3.2)
      this.camera.position.lerp(this.cameraGoal.position, k)
      this.controls.target.lerp(this.cameraGoal.target, k)
      this.camera.lookAt(this.controls.target)
      // Drain leftover look state while flying (not applied to the lens until seatPose returns).
      const lookK = 1 - Math.exp(-dt * 6)
      this.look.yaw += (this.lookGoal.yaw - this.look.yaw) * lookK
      this.look.pitch += (this.lookGoal.pitch - this.look.pitch) * lookK
      this.look.zoom += (this.lookGoal.zoom - this.look.zoom) * lookK
      if (this.camera.position.distanceTo(this.cameraGoal.position) < 0.005) {
        this.camera.position.copy(this.cameraGoal.position)
        this.controls.target.copy(this.cameraGoal.target)
        this.camera.lookAt(this.controls.target)
        // Deal shots must not become the seated look base — that stuck people on the board angle.
        if (viewSeat !== null && !this.dealCamera) {
          this.seatPose = {
            position: this.cameraGoal.position.clone(),
            target: this.cameraGoal.target.clone(),
          }
          // Match the landed base pose, then ease follow-yaw in (no pop).
          this.look.yaw = 0
          this.look.pitch = 0
          this.look.zoom = 0
          this.lookGoal.yaw = this.postFlyLookYaw || 0
          this.lookGoal.pitch = 0
          this.lookGoal.zoom = 0
          this.postFlyLookYaw = 0
        }
        this.cameraGoal = null
        if (this.tuneResetPending && this.cameraTune) {
          this.tuneResetPending = false
          this.controls.enabled = true
          this.controls.update()
        } else {
          this.controls.enabled = viewSeat === null && !this.dealCamera && !this.cameraTune
        }
      }
    } else if (this.dealCamera) {
      // Hold the board framing until dealing finishes.
      this.camera.lookAt(this.controls.target)
    } else if (this.seatPose) {
      this.applySeatLook(dt)
    } else if (this.controls.enabled) {
      this.controls.update()
    }

    this.renderer.render(this.scene, this.camera)
    this.labelRenderer.render(this.scene, this.camera)
  }

  dispose() {
    this.renderer.setAnimationLoop(null)
    this.resizeObserver.disconnect()
    const canvas = this.renderer.domElement
    canvas.removeEventListener('pointerdown', this.handlePointerDown)
    canvas.removeEventListener('pointerup', this.handlePointerUp)
    canvas.removeEventListener('pointermove', this.handlePointerMove)
    canvas.removeEventListener('wheel', this.handleWheel)
    canvas.removeEventListener('dblclick', this.resetView)
    window.removeEventListener('keydown', this.handleKeyDown)
    this.controls.dispose()
    this.clearCards()
    for (const view of this.seatViews) {
      this.clearBotTidyTimer(view)
      view.avatar.dispose()
      this.scene.remove(view.playLabel)
    }
    this.smoke.dispose()

    this.scene.traverse((object) => {
      if (!object.isMesh) return
      object.geometry.dispose()
      for (const material of [object.material].flat()) {
        material.map?.dispose()
        material.dispose()
      }
    })
    this.renderer.dispose()
    canvas.remove()
    this.labelRenderer.domElement.remove()
  }
}
