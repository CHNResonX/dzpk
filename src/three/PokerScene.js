import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { HIDDEN_CARD, SEAT_COUNT } from '../../shared/cards.js'
import { bestHand } from '../../shared/handEval.js'
import { formatChipValue } from '../../shared/chips.js'
import { playSound, unlockAudio } from '../audio/sfx.js'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { PLAYER_LABEL_HEIGHT, PlayerFigure } from './playerFigure.js'
import { createBackdrop } from './backdrop.js'
import { createSky } from './sky.js'
import {
  CARD_SIZE,
  CARD_THICKNESS,
  createCard,
  disposeCard,
  setCardAnisotropy,
  setCardBendControls,
  setCardFace,
  setCardHighlight,
  setCardOpacity,
} from './cards.js'
import {
  MY_HOLE_PEEK,
  applyPeekSettlePose,
  clearPeekFlipPivot,
  flatKeyframePlacement,
  lerpHolePlacement,
  peekBendAt,
  peekKeyframePlacement,
  restKeyframePlacement,
  MY_HOLE_REST,
} from './holePoses.js'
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
import {
  cardAnisotropyCap,
  enableSceneShadows,
  isLowPowerGpu,
  preferAntialias,
  renderPixelRatio,
  shadowMapSize,
  skyPropCounts,
} from './graphicsQuality.js'
import { createHourglass } from './hourglass.js'
import { enrichSeatLayout, resetSlotAssign } from './seatSlots.js'

function getSeatLayout(index, y) {
  return enrichSeatLayout(index, rawSeatLayout(index, y), y)
}

/** My hole cards: pose-lab offsets, anchored on the assigned hole cells. */
function getMyHoleLayout(index, y = CARD_Y) {
  return getSeatLayout(index, y)
}
import { TABLE, createTable } from './table.js'
import {
  BOARD,
  SEAT_OUTSET,
  SEAT_RADII,
  createRailCupWells,
  createSeatZoneHighlights,
  createSeatZoneNumbers,
  createZoneDividers,
  getCupWellAnchors,
  dealWatchPose,
  getDealerLayout,
  getSeatLayout as rawSeatLayout,
  seatAngle,
  seatCameraPose,
  seatChairPosition,
  seatEdgeCenter,
  seatWorldPoint,
  seatZoneFrame,
  seatZonePoint,
  SEAT_CAMERA,
  yawTowardCenter as layoutYawTowardCenter,
} from './tableLayout.js'

export { seatAngle }

const EMPTY_LABEL_HEIGHT = 1.45
/** Nameplate sits near the seated figure's head (chair-local). */
const TAKEN_LABEL_FALLBACK = PLAYER_LABEL_HEIGHT
const CHIP_FLIGHT = 0.45
const PAYOUT_DELAY = 0.55
/**
 * Client-only hold was stacking on server street linger.
 * Server already shows final bets; gather + board-follow immediately.
 */
const STREET_BET_HOLD_MS = 0
/** Seconds before street bets fly into the pot (within the hold window). */
const STREET_GATHER_DELAY = 0
/** Seated follow camera height — keep in sync with SEAT_CAMERA.eyeY. */
const SEAT_EYE_HEIGHT = SEAT_CAMERA.eyeY
/** Bump when default seat framing changes so stale local tunes do not stick. */
const CAMERA_TUNE_VERSION = 3
function loadRailLayoutMap() {
  const raw = getJson(PrefKey.railLayout, {})
  return raw && typeof raw === 'object' ? raw : {}
}

function saveRailLayoutPref(playerId, { neat, salt = 0, rows = 2, layoutSalt = 1 }) {
  if (!playerId) return
  const map = loadRailLayoutMap()
  map[playerId] = {
    neat: Boolean(neat),
    salt: Math.floor(Number(salt) || 0),
    rows: Number(rows) === 1 ? 1 : 2,
    layoutSalt: Math.max(1, Math.floor(Number(layoutSalt) || 1)),
  }
  setJson(PrefKey.railLayout, map)
}

function readRailLayoutPref(playerId) {
  if (!playerId) return null
  const entry = loadRailLayoutMap()[playerId]
  if (!entry || typeof entry !== 'object') return null
  return {
    neat: Boolean(entry.neat),
    salt: Math.floor(Number(entry.salt) || 0),
    rows: Number(entry.rows) === 1 ? 1 : 2,
    layoutSalt: Math.max(1, Math.floor(Number(entry.layoutSalt) || 1)),
  }
}

function rollRailLayout() {
  return {
    rows: Math.random() < 0.5 ? 1 : 2,
    layoutSalt: 1 + Math.floor(Math.random() * 90000),
  }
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
const BOARD_TILT = 0.65
/** Long-rail seats (UI 2/3/7/8) sit farthest from the board — bump size & tip. */
const FAR_BOARD_SEATS = new Set([1, 2, 6, 7])
const FAR_BOARD_SCALE = BOARD.scale * 1.28
const FAR_BOARD_TILT = 0.88
const SHOWDOWN_TILT = 0.95
const SHOWDOWN_SCALE = 1.22
/** Phone / short landscape: hole + board cards read small on a short FOV — bump modestly. */
const MOBILE_CARD_SCALE = 1.18
const MOBILE_OTHER_HOLE_SCALE = 1.12
const MOBILE_TABLE_MQ =
  '(max-width: 760px), ((orientation: landscape) and (max-height: 520px))'

function isMobileTableView() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(MOBILE_TABLE_MQ).matches
}
/** How long each player stays on screen during the showdown tour. */
const SHOWDOWN_STOP_MS = 3200
/**
 * Showdown lens tuned on seat 1 (index 0), in that seat's own frame.
 * Every other player uses the same offsets.
 */
const SHOWDOWN_FACE = {
  eyeOutset: -1.22,
  // Aim at the showdown card cluster (pair + board), not the empty apron.
  lookInset: 0.26,
  eyeAlong: 0,
  lookAlong: 0,
  eyeY: 1.32,
  lookY: 0.78,
}
/** Own showdown view: same seated framing, stepped in toward the hole cards. */
const SHOWDOWN_OWN = {
  eyeOutset: 0.68,
  lookInset: 0.2,
  eyeAlong: 0,
  lookAlong: 0,
  eyeY: 1.3,
  lookY: 0.8,
}
/** World gap between showdown hand-group centres along the table. */
const SHOWDOWN_GROUP_GAP = CARD_SIZE.width * SHOWDOWN_SCALE * 2.35
/** How far in front of the board (+Z, toward seat 5) a multi-hand row sits. */
const SHOWDOWN_FRONT_Z = 0.36
const SHOWDOWN_RAISE_DURATION = 0.5
const SHOWDOWN_STAGGER = 0.08
const CARD_Y = TABLE.height + 0.004
const BOARD_SPACING = BOARD.spacing
const DEALER_Z = -1.32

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
  position: new THREE.Vector3(0, 2.85, 3.15),
  target: new THREE.Vector3(0, TABLE.height, 0.1),
}

const UP = new THREE.Vector3(0, 1, 0)
// Radians for yaw/pitch; zoom is the fraction of the eye-to-target distance to lean in (+) or back (-).
const LOOK_LIMITS = { yaw: 1.1, pitch: 0.45, zoomIn: 0.55, zoomOut: -0.4 }
/**
 * Soft glance toward the far side of the table (not each actor seat).
 * Opposite-bank follow for every seated player; own bank stays centered.
 */
const FOLLOW_YAW_MAX = 0.52
/** Long-rail seats (UI 2/3/7/8) sit farther — allow a bit more turn. */
const FOLLOW_YAW_MAX_FAR = 0.62
/** Representative seat index for a table bank (for a soft look target). */
const SIDE_FOCUS_SEAT = { right: 1, left: 7 }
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
  // Right bank (1–4): glance left when the left bank acts.
  if (fromSeat <= 3) return actSide === 'left' ? 'left' : null
  // Left bank (6–9): glance right when the right bank acts.
  if (fromSeat >= 5) return actSide === 'right' ? 'right' : null
  // 5: both left and right banks.
  if (fromSeat === 4) return actSide
  return null
}

/** Showdown tour: yaw toward that seat, not the whole bank. */
function showdownLookYaw(fromSeat, toSeat) {
  if (fromSeat == null || toSeat == null || fromSeat === toSeat) return 0
  const delta = shortestAngle(seatAngle(fromSeat), seatAngle(toSeat))
  return THREE.MathUtils.clamp(delta * 0.7, -0.78, 0.78)
}

/** Soft yaw toward a table bank — 0 when that seat needs no follow. */
function regionLookYaw(fromSeat, toAct) {
  const side = followTargetSide(fromSeat, toAct)
  if (!side) return 0
  const myAngle = seatAngle(fromSeat)
  const focusAngle = seatAngle(SIDE_FOCUS_SEAT[side])
  const delta = shortestAngle(myAngle, focusAngle)
  const far = fromSeat === 1 || fromSeat === 2 || fromSeat === 6 || fromSeat === 7
  const max = far ? FOLLOW_YAW_MAX_FAR : FOLLOW_YAW_MAX
  return THREE.MathUtils.clamp(delta * (far ? 0.55 : 0.45), -max, max)
}

/**
 * Near-dealer seats (UI 1/2 and 8/9). When anyone on the far notch bank acts,
 * use one shared peek (not per-player) that frames that whole bank clear of the dealer.
 * Soft yaw alone clips the dealer — same clear shot as seats 1/9 for 2/8.
 */
const DEALER_BLIND = {
  // UI 1 → UI 7/8/9 (indexes 6–8)
  0: [6, 7, 8],
  // UI 2 → same far-notch bank (dealer still blocks soft yaw)
  1: [6, 7, 8],
  // UI 8 → UI 1/2/3 (indexes 0–2)
  7: [0, 1, 2],
  // UI 9 → UI 1/2/3 (indexes 0–2)
  8: [0, 1, 2],
}

function dealerBlindActive(fromSeat, toAct) {
  const hidden = DEALER_BLIND[fromSeat]
  return Boolean(hidden && toAct !== null && toAct !== undefined && hidden.includes(toAct))
}

/** One fixed peek covering every seat in DEALER_BLIND[fromSeat]. */
function dealerClearShot(fromSeat, toAct) {
  const hidden = DEALER_BLIND[fromSeat]
  if (!dealerBlindActive(fromSeat, toAct)) return null

  // Right bank (1–4) peeks from +X; left bank (6–9) from −X.
  const side = fromSeat <= 3 ? 1 : -1
  const base = seatCameraPose(fromSeat, SEAT_EYE_HEIGHT)
  // Shared vantage on the felt — own side of the notch, forward of the dealer.
  const peek = new THREE.Vector3(side * 1.14, 1.92, 0.24)
  const eye = base.position.clone().lerp(peek, 0.9)
  eye.y = peek.y

  // Aim at the bank centroid (apron-side), low enough to read the seated group.
  const aim = new THREE.Vector3()
  for (const seat of hidden) {
    const chair = seatChairPosition(seat)
    const { nx, nz } = seatZoneFrame(seat)
    aim.x += chair.x + nx * 0.25
    aim.z += chair.z + nz * 0.25
  }
  aim.multiplyScalar(1 / hidden.length)
  aim.y = 0.98
  return { eye, aim }
}

function round3(n) {
  return Math.round(n * 1000) / 1000
}

function loadCameraTunes() {
  const data = getJson(PrefKey.cameraTunes, {})
  if (!data || typeof data !== 'object') return {}
  // Drop pre-v2 saves — they kept an older, higher seated angle.
  if (data._v !== CAMERA_TUNE_VERSION) return {}
  const { _v, ...tunes } = data
  return tunes
}

function saveCameraTunes(tunes) {
  setJson(PrefKey.cameraTunes, { _v: CAMERA_TUNE_VERSION, ...tunes })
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
  constructor(container, { onSeatClick, onWatchSeat, onDealerClick, onChipPlay, onShuffleUi } = {}) {
    // Table always uses bundled seat-slot JSON — ignore in-memory lab edits.
    resetSlotAssign()
    this.container = container
    this.onSeatClick = onSeatClick
    this.onWatchSeat = onWatchSeat
    this.onDealerClick = onDealerClick
    this.onChipPlay = onChipPlay
    this.onShuffleUi = onShuffleUi
    this.time = 0
    this.lastFrame = performance.now()
    this.tweens = []
    this.holeCards = new Map()
    this.boardCards = []
    /** Face-down folded cards parked near the table centre until the next deal. */
    this.muckPile = []
    /** Seat indexes (excluding me) whose hole cards are laid out at the board. */
    this.showdownHands = []
    this.cardHighlightsOn = false
    this.handId = undefined
    /** `flat` while waiting to 咪牌, `rest` after peek / instant deal. */
    this.myHolePose = 'rest'
    this.myHolePeekTimer = null
    this.mySeat = null
    /** Spectator camera: null = free overview, number = that player's seat view. */
    this.watchSeat = null
    this.hoveredSeat = null
    this.pointerDown = null
    this.cameraGoal = null
    this.seatPose = null
    this.look = { yaw: 0, pitch: 0, zoom: 0 }
    this.lookGoal = { yaw: 0, pitch: 0, zoom: 0 }
    /** performance.now() when a dragged look should ease home (0 = idle). */
    this.lookReturnAt = 0
    /** Eased eye/aim while seats 1 and 9 look past the dealer. */
    this.followEye = new THREE.Vector3()
    this.followAim = new THREE.Vector3()
    this.followEyeGoal = new THREE.Vector3()
    this.followAimGoal = new THREE.Vector3()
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
    /** performance.now() — keep board framing after deal tweens finish. */
    this.dealCameraHoldUntil = 0
    /** Keep last street bets on the felt until this time (performance.now). */
    this.streetSettleUntil = 0
    /** @type {number[] | null} bets held for display while waiting to deal the board */
    this.heldBets = null
    /** @type {string[] | null} board codes waiting until street bets have been read */
    this.pendingBoard = null
    this.pendingBoardDeal = false
    /** Lerp rate for cameraGoal (higher = snappier board glance). */
    this.cameraFlyRate = 3.2
    this.focusRegionKey = null
    /** Actor to focus once a fly/deal shot finishes (`undefined` = use turn seat). */
    this.pendingFocusAct = undefined
    /** True while follow goals are on a dealer-clear peek (not the seat pose). */
    this.clearShotActive = false
    /** Server epoch ms — hold camera on own hole cards until this passes. */
    this.lookUntil = null
    this.postFlyLookYaw = 0
    this.tuneResetPending = false

    const lowGpu = isLowPowerGpu()
    const sceneShadows = enableSceneShadows()
    this.renderer = new THREE.WebGLRenderer({
      antialias: preferAntialias(),
      powerPreference: lowGpu ? 'low-power' : 'high-performance',
    })
    this.renderer.setPixelRatio(renderPixelRatio())
    // Mobile: skip shadow maps entirely — characters/chairs already soft; keep cards/chips sharp.
    this.renderer.shadowMap.enabled = sceneShadows
    this.renderer.shadowMap.type = sceneShadows
      ? lowGpu
        ? THREE.BasicShadowMap
        : THREE.PCFShadowMap
      : THREE.BasicShadowMap
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.1
    setCardAnisotropy(cardAnisotropyCap(this.renderer.capabilities.getMaxAnisotropy()))
    container.appendChild(this.renderer.domElement)

    this.labelRenderer = new CSS2DRenderer()
    Object.assign(this.labelRenderer.domElement.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
    })
    container.appendChild(this.labelRenderer.domElement)

    this.showdownBanner = document.createElement('div')
    this.showdownBanner.className = 'showdown-banner'
    this.showdownBanner.hidden = true
    this.showdownBanner.innerHTML =
      '<span class="showdown-banner-name"></span><span class="showdown-banner-hand"></span>'
    container.appendChild(this.showdownBanner)
    this.potFloat = document.createElement('div')
    this.potFloat.className = 'pot-pill pot-float'
    this.potFloat.hidden = true
    container.appendChild(this.potFloat)
    this.showdownFocus = null
    this.showdownHold = false
    this.showdownPose = null
    this.showdownHoleSeat = null
    this.showdownHoleSeats = []
    this.showdownHolesLaid = false
    this.showdownFadeReady = false
    this.showdownPendingFade = null
    this.showdownTourStart = 0
    this.showdownStops = []
    this.showdownStopKey = ''
    this.showdownTourDone = false
    /** performance.now() when the live tour finished (0 = not yet). */
    this.showdownTourEndedAt = 0
    this.showdownState = null
    this.showdownDirector = false
    this.boardDetached = false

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
    this.hemi = new THREE.HemisphereLight(0x8899aa, 0x0a0806, 0.5)
    scene.add(this.hemi)

    const spot = new THREE.SpotLight(0xfff1d6, 68, 0, 0.72, 0.6, 2)
    spot.position.set(0, 5.6, 0.4)
    spot.target.position.set(0, TABLE.height, 0)
    const sceneShadows = enableSceneShadows()
    spot.castShadow = sceneShadows
    if (sceneShadows) {
      const mapSize = shadowMapSize()
      spot.shadow.mapSize.set(mapSize, mapSize)
      spot.shadow.bias = -0.0004
    }
    scene.add(spot, spot.target)

    // Extra dealer fill is nice on PC; skip on phones to cut light cost.
    if (!isLowPowerGpu()) {
      const dealerFill = new THREE.SpotLight(0xffe0d0, 14, 0, 0.5, 0.6, 2)
      dealerFill.position.set(0, 2.6, 0.6)
      dealerFill.target.position.set(0, 1.2, DEALER_Z)
      scene.add(dealerFill, dealerFill.target)
    }

    // Formal table always uses night sky (day/night toggle removed from settings).
    this.sky = createSky({ mode: 'night', ...skyPropCounts() })
    this.sky.userData.bindScene(scene, { renderer: this.renderer, hemi: this.hemi })
    scene.add(this.sky)

    this.backdrop = createBackdrop()
    scene.add(this.backdrop)
    scene.add(createTable({ cupHoles: getCupWellAnchors() }))
    scene.add(createZoneDividers())
    scene.add(createSeatZoneNumbers())
    scene.add(createRailCupWells())
    this.zoneHighlights = createSeatZoneHighlights()
    scene.add(this.zoneHighlights)

    this.hourglass = createHourglass()
    scene.add(this.hourglass)

    const dealerLayout = getDealerLayout(CARD_Y)
    this.dealer = createDealer()
    // World pose from seat-layout lab (saved-seat-layout.json → DEALER_STAND).
    this.dealer.position.copy(dealerLayout.stand)
    scene.add(this.dealer)
    // Invisible hit volume — absorbs clicks on the dealer so they don't fall through to seats.
    const dealerHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 1.15, 0.65),
      new THREE.MeshBasicMaterial({ visible: false }),
    )
    dealerHit.position.set(0, 0.7, 0.05)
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

      const avatar = new PlayerFigure(chair.group)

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
        /** 1 = one row, 2 = two rows. Kept until the next tidy. */
        railRows: 2,
        railLayoutSalt: 1,
        railRowsPending: null,
        railLayoutChanged: false,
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

  /**
   * Hide the figure/nameplate for the seat we're looking from — immediately,
   * so a watch/sit switch never shows a flash of the hero model in frame.
   */
  syncViewSeatFigures() {
    const view = this.viewSeat()
    for (let i = 0; i < this.seatViews.length; i++) {
      const seatView = this.seatViews[i]
      if (!seatView) continue
      const hide = view !== null && i === view
      seatView.avatar?.setHidden(hide)
      if (seatView.label) seatView.label.visible = !hide
    }
  }

  /** Spectate from a seated player's angle, or `null` for free bird's-eye orbit. */
  setWatchSeat(seat) {
    const next = seat === null || seat === undefined ? null : Number(seat)
    if (this.mySeat !== null) return
    if (this.watchSeat === next) return
    this.watchSeat = Number.isFinite(next) ? next : null
    this.syncViewSeatFigures()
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
      this.syncViewSeatFigures()
      this.aimCamera()
      this.resumeDealCameraIfNeeded()
      this.syncBoardViewStyle()
      this.relayoutCards()
    }
    this.syncShufflePrefsFromState(state)
    this.updateButton(state.button, state.stage)
    this.clockOffset = state.clockOffset ?? 0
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
    this.lookUntil = state.game?.lookUntil ?? null
    if (this.watchSeat !== null && !state.seats[this.watchSeat]?.playerId) {
      this.setWatchSeat(null)
    }
    const showBets = state.stage !== 'showdown'
    const viewSeat = this.viewSeat()
    state.seats.forEach((seat) => {
      const view = this.seatViews[seat.index]
      try {
        this.renderSeat(view, seat, state.hostId, toAct, showBets)
        // Hide the figure for the seat we're looking from (sit or watch).
        view.avatar.set(seat.avatar, null, seat.index === viewSeat)
        if (seat.playerId && seat.avatar?.characterId && seat.index !== viewSeat) {
          view.label.position.y = view.avatar.mesh.position.y || PLAYER_LABEL_HEIGHT
        }
      } catch (err) {
        // Never let one seat HUD/rail glitch block hole/board card sync.
        console.warn('[PokerScene] renderSeat failed', seat.index, err)
      }
    })
    this.updateZoneHighlights(toAct, state.seats, state.stage)
    this.updatePot(state)
    this.animateChips(state)
    this.updateCards(state)
    // Camera follow actor only after hole-card anim (deal + 咪牌) is done.
    // lookSeat can lead toAct (gap midpoint) without starting that player's clock.
    // Showdown flies the lens itself; don't yaw-follow over that move.
    this.showdownState = state.stage === 'showdown' ? state : null
    if (state.stage !== 'showdown') this.endShowdownTour()
    if (this.showdownFocus == null) {
      const lookSeat = state.game?.lookSeat ?? toAct
      this.syncActorCamera(state.handId, lookSeat, toAct)
    }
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
    // During street-settle hold, bets are still shown on seats — don't subtract 0 twice.
    const pending = this.heldBets
      ? this.heldBets.reduce((sum, b) => sum + (b || 0), 0)
      : state.seats.reduce((sum, seat) => sum + (seat.bet ?? 0), 0)
    if (state.stage === 'showdown') {
      // HUD shows the pot under the board strip; hide the felt pill so it cannot cover cards.
      this.potLabel.visible = false
      if (this.potFloat) this.potFloat.hidden = true
      setChipStack(this.potStack, 0, this.bigBlind, { messy: true, layoutSalt: 7 })
      return
    }
    const listed = pots.reduce((sum, p) => sum + (p.amount || 0), 0)
    const settled = Math.max(0, (listed || pot) - pending)
    if (this.potFloat) this.potFloat.hidden = true
    this.potLabel.visible = settled > 0
    this.potEl.classList.toggle('multi', false)
    this.potEl.textContent = `底池 ${formatChipValue(settled)}`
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
    const boardGrew =
      Array.isArray(state.board) && state.board.length > (this.boardCards?.length ?? 0)
    if (streetOver || reachedShowdown) {
      // Optional client hold — usually 0; server street linger already showed the call.
      if (STREET_BET_HOLD_MS > 0 && streetOver && boardGrew && previous.stage !== 'showdown') {
        this.heldBets = previous.bets.slice()
        this.streetSettleUntil = performance.now() + STREET_BET_HOLD_MS
      }
      const gatherDelay = this.heldBets ? STREET_GATHER_DELAY : 0
      bets.forEach((bet, seat) => {
        const leftover = Math.max(bet, previous.bets[seat])
        if (leftover > 0) {
          this.flyChips(this.betPosition(seat), potWorld, leftover, gatherDelay)
          moved = true
        }
      })
    }
    if (reachedShowdown && state.game?.result) {
      let mine = false
      const winners = new Set()
      state.game.result.pots.forEach((pot, i) => {
        for (const winner of pot.winners) {
          if (winner.seat === null) continue
          winners.add(winner.seat)
          mine ||= winner.seat === this.mySeat
          const share = pot.amount / pot.winners.length
          this.flyChips(potWorld, this.railHome(winner.seat), share, PAYOUT_DELAY + i * 0.25, true)
        }
      })
      this.playShowdownReactions(state.seats, winners)
      playSound(mine ? 'win' : 'chips', PAYOUT_DELAY)
    } else if (moved) {
      playSound('chips')
    }
  }

  /** Polyfork clips: winners Agree; still-in showdown losers Head shake. Folded sit out. */
  playShowdownReactions(seats, winners) {
    for (const seat of seats ?? []) {
      if (seat?.playerId == null || seat.index == null) continue
      if (seat.folded) continue
      const view = this.seatViews[seat.index]
      if (!view?.avatar) continue
      if (winners.has(seat.index)) {
        view.avatar.playReaction('agree')
        continue
      }
      if (seat.inHand) view.avatar.playReaction('shake')
    }
  }

  /** Remaining chips hug this seat’s rail edge, columns along the rail. */
  stackOrigin(seat) {
    const view = this.seatViews[seat]
    // Bets leave from the play pile while shuffled chips still sit there.
    if (view?.railPlayPile) {
      const stage = view.playOffset || SHUFFLE_STAGE
      const local = new THREE.Vector3(stage.x, 0, stage.z)
      return view.railStack.localToWorld(local)
    }
    return this.railHome(seat)
  }

  /** Where a stack lives before any shuffle offset. Winnings land here. */
  railHome(seat) {
    return getSeatLayout(seat, CARD_Y).stack.clone()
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

    let label = `洗 ${charges}/${SHUFFLE_MAX_CHARGES}`
    let title = `两摞交替叠成一摞（F / H）· 剩余 ${charges} 次`
    let disabled = false
    if (charges <= 0) {
      label = waitSec > 0 ? `洗 ${waitSec}s` : `洗 0/${SHUFFLE_MAX_CHARGES}`
      title =
        waitSec > 0
          ? `${waitSec} 秒后恢复 1 次（最多 ${SHUFFLE_MAX_CHARGES} 次）`
          : `次数已用完，每 ${SHUFFLE_REFILL_MS / 1000} 秒恢复 1 次`
      disabled = true
    }

    for (const view of this.seatViews) {
      const btn = view.shuffleBtn
      if (!btn) continue
      btn.textContent = label
      btn.title = title
      btn.disabled = disabled
    }
    this.onShuffleUi?.({ label, title, disabled, charges, waitSec })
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
      stage: view.playOffset,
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
      rows: view.railRows,
      layoutSalt: view.railLayoutSalt,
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
    view.railRows = pref.rows === 1 ? 1 : 2
    view.railLayoutSalt = pref.layoutSalt || 1
  }

  /**
   * Server (and the local tidy we just sent) owns the row count.
   * Ignore a snapshot that has not caught up with a tidy still in flight.
   */
  syncRecordedRailLayout(view, seat) {
    const pending = view.railRowsPending
    const rows = Number(seat.railRows) === 1 ? 1 : Number(seat.railRows) === 2 ? 2 : 0
    const layoutSalt = Math.floor(Number(seat.railSalt) || 0)
    if (pending) {
      const caughtUp =
        rows === pending.rows && (layoutSalt <= 0 || layoutSalt === pending.layoutSalt)
      if (caughtUp) view.railRowsPending = null
      return
    }
    if (!rows) return
    const salt = layoutSalt > 0 ? layoutSalt : view.railLayoutSalt || 1
    if (view.railRows === rows && view.railLayoutSalt === salt) return
    view.railRows = rows
    view.railLayoutSalt = salt
    view.railLayoutChanged = true
    this.persistRailLayout(view)
  }

  applyRailStack(view, { animate = false, force = false } = {}) {
    const stack = view.stackAmount ?? 0
    const plaques = view.stackPlaques ?? 0
    const won = Math.min(view.railWonAmount ?? 0, stack)
    // After tidy, base stays neat; only the won pile (if any) is loose beside it.
    const messy = !view.railNeat
    // Chips already shuffled stay on the play stage. New winnings stay in the stack cells.
    // If the pre-shuffle stack is gone, drop the play pile so the next flourish can start.
    if (view.railPlayPile && won >= stack) view.railPlayPile = false
    const stage = view.playOffset || SHUFFLE_STAGE
    const playOffset = view.railPlayPile ? { x: stage.x, z: stage.z } : null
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
      layoutSalt: messy ? view.railMessySalt || 0 : view.railLayoutSalt || 1,
      cluster: true,
      rows: view.railRows === 1 ? 1 : 2,
      region: view.stackRegion,
      playOffset,
    })
    view.railStack.visible = stack > 0
    if (animate) playSound('chips')
  }

  /** Restack rail chips into neat denomination columns (G / bot auto / peer sync). */
  playChipTidy(seatIndex, { force = false, remote = false, rows = 0, layoutSalt = 0 } = {}) {
    const view = this.seatViews[seatIndex]
    if (!view || view.chipPlayBusy) return
    if (!force && !remote && seatIndex !== this.mySeat) return
    const stack = view.stackAmount ?? 0
    const plaques = view.stackPlaques ?? 0
    if (stack <= 0) {
      this.markRailTidied(view)
      return
    }

    // Own tidy rolls a new recorded arrangement. Peers and bots keep the saved one.
    if (!remote && !force && seatIndex === this.mySeat) {
      const rolled = rollRailLayout()
      view.railRows = rolled.rows
      view.railLayoutSalt = rolled.layoutSalt
      view.railRowsPending = { rows: rolled.rows, layoutSalt: rolled.layoutSalt }
    } else if (rows === 1 || rows === 2) {
      view.railRows = rows
      if (layoutSalt > 0) view.railLayoutSalt = layoutSalt
      view.railRowsPending = { rows: view.railRows, layoutSalt: view.railLayoutSalt }
    }

    // Rebuild a clean layout key, then animate current pieces toward those poses.
    const columns = planStackColumns(stack, plaques, this.plaqueValue)
    const poses = columnLayoutPoses(columns, {
      cluster: true,
      region: view.stackRegion,
      rows: view.railRows === 1 ? 1 : 2,
      salt: view.railLayoutSalt || 1,
    })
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
      if (!remote && seatIndex === this.mySeat) {
        this.onChipPlay?.({ action: 'tidy', rows: view.railRows, layoutSalt: view.railLayoutSalt })
      }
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
    if (!remote && seatIndex === this.mySeat) {
      this.onChipPlay?.({ action: 'tidy', rows: view.railRows, layoutSalt: view.railLayoutSalt })
    }
  }

  /** Apply a peer `chipPlay` event from the room socket. */
  applyRemoteChipPlay({ seat, action, reverse = false, rows = 0, layoutSalt = 0 } = {}) {
    if (seat === null || seat === undefined || seat === this.mySeat) return
    if (action === 'tidy') this.playChipTidy(seat, { remote: true, rows, layoutSalt })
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
    else if (!taken && this.mySeat !== null) tag = '点击换座'

    view.numberEl.textContent = String(seat.index + 1)
    view.nameEl.textContent = taken ? seat.name : '空位'
    view.tagEl.textContent = tag
    view.stackEl.textContent = taken ? formatChipValue(seat.stack ?? 0) : ''
    const lastAction = taken ? (seat.lastAction ?? '') : ''
    if (lastAction !== view.lastAction && this.handId !== undefined) {
      if (lastAction === '过牌') playSound('check')
      else if (lastAction === '弃牌') playSound('fold')
      else if (
        lastAction.startsWith('跟注') ||
        lastAction.startsWith('下注') ||
        lastAction.startsWith('加注') ||
        lastAction.startsWith('全下')
      ) {
        // Soft tick so a same-street call is heard even when chip flight is subtle.
        playSound('chips', 0, { soft: true })
      }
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

    const heldAmt = this.heldBets?.[seat.index]
    const liveBet = taken && showBets ? (seat.bet ?? 0) : 0
    const labelBet = taken && showBets ? (heldAmt ?? liveBet) : 0
    // After gather delay, chips are flying — zero the seat pile so it isn't doubled.
    const gatherStarted =
      Boolean(this.heldBets) &&
      performance.now() >=
        this.streetSettleUntil - (STREET_BET_HOLD_MS - STREET_GATHER_DELAY * 1000)
    const stackBet = gatherStarted ? 0 : labelBet
    view.betLabel.visible = labelBet > 0
    view.betEl.textContent = formatChipValue(labelBet)
    const railLayout = getSeatLayout(seat.index, CARD_Y)
    const spot = this.betPosition(seat.index)
    view.betStack.position.copy(spot)
    // Same arc tangent as the rail — polar angle + 90° ran the row backwards.
    view.betStack.rotation.y = railLayout.betYaw ?? railLayout.stackYaw
    setChipStack(view.betStack, stackBet, this.bigBlind, {
      messy: true,
      arcRadius: railLayout.arcRadius,
      layoutSalt: seat.index + 3,
    })
    // Amount tip: centered over the stack, floating above the top chip.
    const betH = view.betStack.userData.height ?? chipStackHeight(Math.max(stackBet, labelBet), this.bigBlind)
    const tipGap = 0.09
    view.betLabel.position.set(spot.x, spot.y + betH + tipGap, spot.z)

    view.arcRadius = railLayout.arcRadius
    view.railStack.position.copy(railLayout.stack)
    // Columns (local +X) run along the rail tangent — a row hugging the edge.
    view.railStack.rotation.y = railLayout.stackYaw
    view.stackRegion = railLayout.stackRegion || null
    view.playOffset = railLayout.playOffset || null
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
      view.railRowsPending = null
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
    if (taken) this.syncRecordedRailLayout(view, seat)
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
        if (stackChanged || ownerChanged || view.railLayoutChanged || !view.railStack.userData.key) {
          view.railLayoutChanged = false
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
      const rail = railLayout.stack
      const tx = railLayout.tangent?.x ?? 0
      const tz = railLayout.tangent?.z ?? 0
      const nx = railLayout.normal?.x ?? 0
      const nz = railLayout.normal?.z ?? 0
      view.playLabel.position.set(
        rail.x + tx * 0.28 - nx * 0.04,
        CARD_Y + 0.035,
        rail.z + tz * 0.28 - nz * 0.04,
      )
      this.syncShuffleButton()
    }

    if (seat.index !== toAct) view.element.style.removeProperty('--turn-left')
    // Don't let this seat's nameplate sit in front of the camera we're using.
    view.label.visible = seat.index !== this.viewSeat()
    if (taken && seat.avatar?.characterId) {
      const headY = view.avatar?.mesh?.position?.y
      view.label.position.y = Number.isFinite(headY) ? headY : TAKEN_LABEL_FALLBACK
    } else {
      view.label.position.y = EMPTY_LABEL_HEIGHT
    }
  }

  /** Start a smooth fly to a camera pose (never snaps). */
  flyToPose(position, target, { deal = false, yaw = 0, rate } = {}) {
    this.dealCamera = Boolean(deal)
    this.dealCameraHoldUntil = 0
    this.seatPose = null
    // Look offsets aren't applied during a fly — park them at 0, then ease
    // `postFlyLookYaw` in once seatPose is restored (avoids a yaw pop on landing).
    this.postFlyLookYaw = yaw
    this.lookGoal = { yaw: 0, pitch: 0, zoom: 0 }
    this.cameraFlyRate = Number(rate) > 0 ? Number(rate) : deal ? 5.6 : 3.2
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
        yaw: this.isHoleAnimHoldingCamera() ? 0 : regionLookYaw(seat, this.turn?.seat ?? null),
      })
    }
  }

  /** Own hole cards still dealing / 咪牌 — keep the lens on the apron. */
  isHoleAnimHoldingCamera() {
    return this.myHolePose === 'flat' || this.myHolePose === 'peeking'
  }

  /**
   * Stay on own hole cards while they animate; after that, soft-follow `toAct`.
   * Called after `updateCards` so `myHolePose` is current.
   */
  syncActorCamera(handId, lookSeat, toAct = lookSeat) {
    const holding = this.isHoleAnimHoldingCamera()
    const view = this.viewSeat()
    // Seats 1/2/8/9: one shared peek for the whole far-notch bank (no per-player cuts).
    const blindBank = DEALER_BLIND[view]
    const touring = this.showdownFocus != null
    const regionKey = holding
      ? `${handId}:holes`
      : touring
        ? `${handId}:showdown:${this.showdownFocus}`
        : blindBank
          ? `${handId}:${dealerBlindActive(view, lookSeat) ? 'dealer-blind' : lookSeat === null ? 'none' : tableSide(lookSeat) ?? 'own'}`
          : `${handId}:${lookSeat === null ? 'none' : tableSide(lookSeat)}`
    if (regionKey !== this.focusRegionKey) {
      this.focusRegionKey = regionKey
      this.focusRegion(holding ? null : lookSeat)
    }
    if (holding) return
    const hearKey = toAct === null ? null : `${handId}:${toAct}`
    if (hearKey && hearKey !== this.heardTurn && toAct === this.mySeat) playSound('turn')
    this.heardTurn = hearKey
  }

  /** After 咪牌 settles into REST — pan toward the acting player. */
  onMyHoleAnimDone() {
    this.myHolePose = 'rest'
    this.focusRegionKey = null
    this.syncActorCamera(this.handId, this.turn?.seat ?? null)
  }

  /**
   * Fold current look yaw/pitch/zoom into followEye/Aim, then zero look.
   * Used only when the *base shot* moves (seat ↔ dealer peek) so the ease
   * starts from what's on screen without double-applying look offsets.
   * Soft bank-yaw changes must NOT do this — that was whipping 4→5 from seat 9.
   */
  bakeLookIntoFollow() {
    const forward = this.followAim.clone().sub(this.followEye)
    const distance = Math.max(forward.length(), 0.05)
    forward.normalize()
    const eye = this.followEye.clone().addScaledVector(forward, this.look.zoom * distance)
    const right = new THREE.Vector3().crossVectors(forward, UP).normalize()
    const direction = forward
      .clone()
      .applyAxisAngle(right, this.look.pitch)
      .applyAxisAngle(UP, this.look.yaw)
    this.followEye.copy(eye)
    this.followAim.copy(eye).addScaledVector(direction, distance)
    this.look.yaw = 0
    this.look.pitch = 0
    this.look.zoom = 0
    this.lookGoal.pitch = 0
    this.lookGoal.zoom = 0
  }

  /** Soft pan toward the far bank (eased via applySeatLook — never snaps). */
  focusRegion(toAct) {
    if (this.dealCamera || this.cameraTune || this.cameraGoal) {
      // Remember for when the fly / deal shot lands.
      this.pendingFocusAct = toAct
      return
    }
    const seat = this.viewSeat()
    if (seat === null || !this.seatPose) return
    this.pendingFocusAct = undefined

    // Hole anim / explicit null — keep yaw centered on own apron.
    if (toAct === null || this.isHoleAnimHoldingCamera() || !this.seatPose) {
      if (this.clearShotActive) {
        this.bakeLookIntoFollow()
        this.clearShotActive = false
      }
      this.lookGoal.yaw = 0
      this.parkFollowAtSeat()
      return
    }

    const clear = dealerClearShot(seat, toAct)
    if (clear) {
      if (!this.clearShotActive) {
        this.bakeLookIntoFollow()
        this.clearShotActive = true
      }
      this.lookGoal.yaw = 0
      this.followEyeGoal.copy(clear.eye)
      this.followAimGoal.copy(clear.aim)
      return
    }

    // Showdown reads one player at a time, aimed at that seat.
    if (this.showdownFocus != null && toAct === this.showdownFocus && !dealerClearShot(seat, toAct)) {
      if (this.clearShotActive) {
        this.bakeLookIntoFollow()
        this.clearShotActive = false
      }
      this.parkFollowAtSeat()
      this.lookGoal.yaw = showdownLookYaw(seat, toAct)
      return
    }

    // Soft yaw only — leave followEye on the seat; just ease lookGoal.yaw.
    if (this.clearShotActive) {
      this.bakeLookIntoFollow()
      this.clearShotActive = false
    }
    this.parkFollowAtSeat()
    this.lookGoal.yaw = regionLookYaw(seat, toAct)
  }

  /** Follow eye sits on the seated pose unless a dealer-clear shot is active. */
  parkFollowAtSeat() {
    if (!this.seatPose) return
    this.followEyeGoal.copy(this.seatPose.position)
    this.followAimGoal.copy(this.seatPose.target)
  }

  hasDealTweens() {
    return this.tweens.some((t) => t.kind === 'deal' || t.kind === 'board-deal')
  }

  hasBoardDealTweens() {
    return this.tweens.some((t) => t.kind === 'board-deal')
  }

  /** During community-card deals, glance at the board from this seat. */
  beginDealCamera() {
    if (this.cameraTune) return
    const seat = this.viewSeat()
    if (seat === null) {
      // Spectator overview: drop in toward the board so the deal still reads.
      this.flyToPose(
        new THREE.Vector3(0, 2.85, 2.55),
        new THREE.Vector3(0, TABLE.height + 0.02, 0.06),
        { deal: true },
      )
      return
    }
    // Each chair uses its own eyes → community cards (not one shared shot).
    const pose = dealWatchPose(seat)
    this.flyToPose(pose.position, pose.target, { deal: true, yaw: 0 })
  }

  /** After a seat/view change, keep watching the board if cards are still flying. */
  resumeDealCameraIfNeeded() {
    if (this.cameraTune) return
    if (this.hasDealTweens()) this.beginDealCamera()
  }

  endDealCamera() {
    if (!this.dealCamera) return
    // Stay on the board until the community cards have landed.
    if (this.hasBoardDealTweens()) return
    // Hold a beat so the glance is readable after the last card lands.
    if (!this.dealCameraHoldUntil) {
      this.dealCameraHoldUntil = performance.now() + 520
      return
    }
    if (performance.now() < this.dealCameraHoldUntil) return
    this.dealCamera = false
    this.dealCameraHoldUntil = 0
    this.focusRegionKey = null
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
    this.controls.enableZoom = true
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
  describeCameraTune(seat = this.tuneSeat()) {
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
    const seat = this.tuneSeat()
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

  /** Soft-follow / showdown home yaw — where a dragged look should snap back to. */
  homeLookYaw() {
    const seat = this.viewSeat()
    if (seat == null) return 0
    if (this.isHoleAnimHoldingCamera() || this.clearShotActive) return 0
    if (this.showdownFocus != null) {
      if (this.showdownFocus === this.mySeat && !this.showdownDirector) return 0
      return showdownLookYaw(seat, this.showdownFocus)
    }
    return regionLookYaw(seat, this.turn?.seat ?? null)
  }

  /** Finger up after a glance — snap look home (no ease lag). */
  settleDraggedLook() {
    if (!this.lookReturnAt || this.lastPointer) return
    if (performance.now() < this.lookReturnAt) return
    this.lookReturnAt = 0
    const yaw = this.homeLookYaw()
    this.look.yaw = yaw
    this.look.pitch = 0
    this.look.zoom = 0
    this.lookGoal.yaw = yaw
    this.lookGoal.pitch = 0
    this.lookGoal.zoom = 0
  }

  /**
   * Seated view: one path for seat follow and dealer-clear peeks.
   * Always eases followEye/Aim, then applies look yaw/pitch/zoom on top —
   * no binary mode swap that popped when crossing the peek threshold.
   */
  applySeatLook(dt) {
    this.settleDraggedLook()
    const k = 1 - Math.exp(-dt * 12)
    for (const key of Object.keys(this.look)) {
      this.look[key] += (this.lookGoal[key] - this.look[key]) * k
    }
    const kFollow = 1 - Math.exp(-dt * 7)
    this.followEye.lerp(this.followEyeGoal, kFollow)
    this.followAim.lerp(this.followAimGoal, kFollow)

    const forward = this.followAim.clone().sub(this.followEye)
    const distance = Math.max(forward.length(), 0.05)
    forward.normalize()
    const eye = this.followEye.clone().addScaledVector(forward, this.look.zoom * distance)
    const right = new THREE.Vector3().crossVectors(forward, UP).normalize()
    const direction = forward
      .applyAxisAngle(right, this.look.pitch)
      .applyAxisAngle(UP, this.look.yaw)
    this.camera.position.copy(eye)
    this.camera.lookAt(eye.clone().add(direction))
  }

  resetView = () => {
    if (this.showdownDirector && this.showdownFocus != null) {
      this.focusShowdownSeat(this.showdownFocus)
      return
    }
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
    if (seat === null) {
      const pose = this.overviewPose(this.liveSeats)
      this.flyToPose(pose.position, pose.target)
    } else if (this.seatPose && !this.cameraGoal) {
      // Ease look offsets / follow peeks back — never snap.
      this.lookGoal.pitch = 0
      this.lookGoal.zoom = 0
      this.focusRegionKey = null
      this.focusRegion(this.turn?.seat ?? null)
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
    // Slot-assigned bet cell(s) — same spot for every seat (no mySeat side nudge).
    return getSeatLayout(seat, CARD_Y).bet.clone()
  }

  updateButton(button, stage) {
    if (button < 0 || stage === 'idle') {
      this.buttonDisc.visible = false
      this.buttonGoal = null
      return
    }
    const goal = getSeatLayout(button).button.clone()
    this.buttonGoal = goal
    if (!this.buttonDisc.visible && stage !== 'showdown') this.buttonDisc.position.copy(goal)
    // Whole showdown: hole cards sit on the apron and clip the D disc — hide until next hand.
    this.buttonDisc.visible = stage !== 'showdown'
  }

  /**
   * My hole-card pose from a pose config.
   * `hinge`: apron lock — `bl` rest, `c` flat centres, or a corner id.
   */
  myHolePlacementAt(layout, slot, pose) {
    const {
      scale,
      tilt = 0,
      fan = 0,
      twist = 0,
      pivotY = 0,
      anchor = 'inner',
      roll = 0,
      hinge = 'bl',
    } = pose
    const baseYaw = layout.holeYaw ?? layout.yaw
    const side = slot === 0 ? -1 : 1
    // Shared `twist` keeps the pair parallel; only `fan` is mirrored.
    const yaw = baseYaw + side * fan + twist
    const halfW = (CARD_SIZE.width * scale) / 2
    const halfH = (CARD_SIZE.height * scale) / 2
    const center = hinge === 'c' || hinge === 'center'
    // Holder-local corners (face up): −X left, +Z toward player — see cards.js −90° X.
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
    const stackY = Number(pose.stackY) > 0 ? pose.stackY : CARD_THICKNESS * 8
    pivot.y = CARD_Y + pivotY + slot * stackY
    const position = pivot.clone().sub(hingeLocal)
    return { position, yaw, tilt, roll, scale }
  }

  /** Phone table chrome shares the lobby/table mobile breakpoint. */
  mobileCardBoost(mine = true) {
    if (!isMobileTableView()) return 1
    return mine ? MOBILE_CARD_SCALE : MOBILE_OTHER_HOLE_SCALE
  }

  withMobileCardScale(placement, mine = true) {
    const boost = this.mobileCardBoost(mine)
    if (boost === 1 || !placement) return placement
    return { ...placement, scale: (placement.scale ?? 1) * boost }
  }

  myHoleFlatPlacement(layout, slot) {
    // Lab-tuned flat keyframes (seat-relative); falls back only if missing.
    return this.withMobileCardScale(flatKeyframePlacement(layout, slot), true)
  }

  myHoleRestPlacement(layout, slot) {
    return this.withMobileCardScale(restKeyframePlacement(layout, slot), true)
  }

  /** 咪牌 hold pose from lab peek keyframes (+ mesh bend separately). */
  myHolePeekPlacement(layout, slot, _amount = 0) {
    return this.withMobileCardScale(peekKeyframePlacement(layout, slot), true)
  }

  /** Hole cards sit in this seat’s own apron; mine use flat or resting pose. */
  holePlacement(seat, slot) {
    const mine = seat === this.mySeat
    const code = this.holeCards.get(`${seat}-${slot}`)?.userData.code
    const shown = code && code !== HIDDEN_CARD
    if (mine) {
      const layout = getMyHoleLayout(seat, CARD_Y)
      return this.myHolePose === 'flat'
        ? this.myHoleFlatPlacement(layout, slot)
        : this.myHoleRestPlacement(layout, slot)
    }
    // Other seats: slot-assigned hole cell(s), edges almost touching.
    const layout = getSeatLayout(seat, CARD_Y)
    const yaw = layout.holeYaw ?? layout.yaw
    const position = layout.hole.clone()
    const boost = this.mobileCardBoost(false)
    const scale = 1 * boost
    const spread = (slot - 0.5) * CARD_SIZE.width * scale * 0.98
    position.addScaledVector(layout.tangent, spread)
    return { position, yaw, tilt: 0, scale }
  }

  clearMyHolePeekTimer() {
    if (this.myHolePeekTimer == null) return
    window.clearTimeout(this.myHolePeekTimer)
    this.myHolePeekTimer = null
  }

  /** Schedule 咪牌 from deal timing (more reliable than per-card onDone races). */
  scheduleMyHolePeek(delaySec) {
    this.clearMyHolePeekTimer()
    if (this.myHolePose !== 'flat' || this.mySeat === null) return
    this.myHolePeekTimer = window.setTimeout(() => {
      this.myHolePeekTimer = null
      this.playMyHolePeek()
    }, Math.max(0, Math.round(delaySec * 1000)))
  }

  playMyHolePeek() {
    if (this.myHolePose !== 'flat' || this.mySeat === null) return
    const layout = getMyHoleLayout(this.mySeat, CARD_Y)
    // Stay back-up; paint face so the tipped corner can show indices underneath.
    for (let slot = 0; slot < 2; slot++) {
      const card = this.holeCards.get(`${this.mySeat}-${slot}`)
      if (!card) continue
      card.userData.landed = true
      this.applyPlacement(card, this.myHoleFlatPlacement(layout, slot))
      const { code, flip } = card.userData
      if (code && code !== HIDDEN_CARD) setCardFace(card, code)
      card.userData.faceUp = false
      clearPeekFlipPivot(card)
      flip.rotation.set(0, 0, Math.PI)
    }
    this.myHolePose = 'peeking'
    this.playMyHoleTip(layout)
  }

  /** Mesh-bend 咪牌 → hold → shortest-path flip to rest (params from MY_HOLE_PEEK). */
  playMyHoleTip(layout) {
    if (this.myHolePose !== 'peeking' || this.mySeat === null) return
    const tipDur = MY_HOLE_PEEK.tipDuration
    const holdDur = MY_HOLE_PEEK.holdDuration
    const settleDur = MY_HOLE_PEEK.settleDuration
    const stagger = MY_HOLE_PEEK.stagger
    const firstSlot = MY_HOLE_PEEK.firstSlot === 1 ? 1 : 0
    const flipLift = Math.max(0, Number(MY_HOLE_PEEK.flipLift) || 0)
    let settled = 0

    for (let slot = 0; slot < 2; slot++) {
      const card = this.holeCards.get(`${this.mySeat}-${slot}`)
      if (!card) continue
      const delay = slot === firstSlot ? 0 : stagger
      const flat = this.myHoleFlatPlacement(layout, slot)
      const peek = this.myHolePeekPlacement(layout, slot)
      const rest = this.myHoleRestPlacement(layout, slot)

      this.addTween({
        target: card,
        kind: 'hole-peek',
        delay,
        duration: tipDur,
        update: (t) => {
          const e = easeOutCubic(t)
          this.applyPlacement(card, lerpHolePlacement(flat, peek, e))
          setCardBendControls(card, peekBendAt(slot, e))
        },
        done: () => {
          this.applyPlacement(card, peek)
          setCardBendControls(card, peekBendAt(slot, 1))
          this.addTween({
            target: card,
            kind: 'hole-peek',
            delay: holdDur,
            duration: settleDur,
            update: (t) => {
              const e = easeInOutCubic(t)
              applyPeekSettlePose(card, peek, rest, e, { flipLift })
              setCardBendControls(card, peekBendAt(slot, 1 - e))
            },
            done: () => {
              clearPeekFlipPivot(card)
              card.userData.flip.rotation.set(0, 0, 0)
              card.userData.faceUp = true
              setCardBendControls(card, peekBendAt(slot, 0))
              this.applyPlacement(card, rest)
              settled += 1
              if (settled >= 2) this.onMyHoleAnimDone()
            },
          })
          if (slot === firstSlot) playSound('flip')
        },
      })
    }
  }

  /** Board scale/tilt depend on whether this seat is far along the long rail. */
  boardViewStyle(seat = this.viewSeat()) {
    const boost = this.mobileCardBoost(true)
    if (seat !== null && FAR_BOARD_SEATS.has(seat)) {
      return { scale: FAR_BOARD_SCALE * boost, tilt: FAR_BOARD_TILT }
    }
    return { scale: BOARD_SCALE * boost, tilt: seat === null ? 0 : BOARD_TILT }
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
      // Don’t fight the 咪牌 tween.
      if (seat === this.mySeat && this.myHolePose === 'peeking') continue
      this.applyPlacement(card, this.holePlacement(seat, slot))
    }
    if (!this.boardDetached) {
      this.boardCards.forEach((card, k) => {
        if (card.userData.landed) this.applyPlacement(card, this.boardPlacement(k))
      })
    }
  }

  applyPlacement(card, { position, yaw, tilt = 0, roll = 0, scale = 1 }) {
    card.position.copy(position)
    card.rotation.set(tilt, yaw, roll, 'YXZ')
    card.scale.setScalar(scale)
  }

  updateCards(state) {
    const booting = this.handId === undefined
    const newHand = state.handId !== this.handId
    // Only skip deal animation when joining an already-in-progress hand mid-way.
    const midHandJoin =
      booting &&
      state.handId != null &&
      state.stage !== 'idle' &&
      state.stage !== 'preflop'
    const instant = midHandJoin || Boolean(state.instantCards)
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
    if (reachedShowdown && state.game?.result?.byFold) this.raiseShowdownCards(instant)
    if (state.stage === 'showdown' && state.game?.result?.byFold) this.applyShowdownHighlights(state.game?.result)
    else if (state.stage !== 'showdown' && this.cardHighlightsOn) this.clearCardHighlights()
  }

  /**
   * Showdown: gold rim on category-defining cards (pair/two-pair/high card/…);
   * other cards in the five stay solid; the rest fade.
   */
  applyShowdownHighlights(result) {
    if (!result || result.byFold) {
      this.clearCardHighlights()
      return
    }
    const handCodes = new Set()
    const keyCodes = new Set()
    for (const pot of result.pots ?? []) {
      for (const code of pot.cards ?? []) handCodes.add(code)
      for (const code of pot.keyCards ?? []) keyCodes.add(code)
    }
    // Older clients / empty keyCards → fall back to outlining the full five.
    if (!keyCodes.size) {
      for (const code of handCodes) keyCodes.add(code)
    }
    if (!handCodes.size) {
      this.clearCardHighlights()
      return
    }
    this.cardHighlightsOn = true
    for (const card of this.boardCards) {
      const code = card.userData.code
      if (keyCodes.has(code)) setCardHighlight(card, 'win')
      else if (handCodes.has(code)) setCardHighlight(card, 'hand')
      else setCardHighlight(card, 'dim')
    }
    for (const card of this.holeCards.values()) {
      const code = card.userData.code
      if (!code || code === HIDDEN_CARD) continue
      if (keyCodes.has(code)) setCardHighlight(card, 'win')
      else if (handCodes.has(code)) setCardHighlight(card, 'hand')
      else setCardHighlight(card, 'dim')
    }
  }

  /** Seats still holding two face-up hole cards. Others first; own seat last. */
  collectShowdownStops(state) {
    if (!state || state.game?.result?.byFold) return []
    const seats = []
    for (const seat of state.seats ?? []) {
      const cards = seat.cards ?? []
      if (cards.length >= 2 && cards.every((code) => code && code !== HIDDEN_CARD)) seats.push(seat.index)
    }
    const mine = this.mySeat
    seats.sort((a, b) => {
      if (a === mine) return 1
      if (b === mine) return -1
      return a - b
    })
    return seats
  }

  hideShowdownBanner() {
    if (!this.showdownBanner) return
    this.showdownBanner.classList.remove('is-on')
    this.showdownBanner.hidden = true
  }

  endShowdownTour() {
    const active =
      this.showdownFocus != null ||
      this.boardDetached ||
      this.showdownHold ||
      this.showdownTourDone ||
      this.showdownHolesLaid
    this.showdownTourDone = false
    this.showdownTourEndedAt = 0
    if (!active) {
      this.hideShowdownBanner()
      return
    }
    this.showdownFocus = null
    this.showdownHold = false
    this.showdownPose = null
    this.showdownFadeReady = false
    this.showdownPendingFade = null
    this.showdownTourStart = 0
    this.showdownStops = []
    this.showdownStopKey = ''
    this.cameraTune = false
    this.pendingFocusAct = undefined
    this.clearShotActive = false
    this.look.yaw = 0
    this.look.pitch = 0
    this.look.zoom = 0
    this.lookGoal.yaw = 0
    this.lookGoal.pitch = 0
    this.lookGoal.zoom = 0
    this.hideShowdownBanner()
    this.clearCardHighlights()
    this.restoreShowdownHoles()
    if (this.boardDetached) this.restoreBoardHome()
    this.focusRegionKey = null
    this.aimCamera()
  }

  /** Mark the tour finished for UI (countdown), without camera/card work if already done. */
  markShowdownTourEnded() {
    if (!this.showdownTourEndedAt) this.showdownTourEndedAt = performance.now()
    this.showdownTourDone = true
    this.hideShowdownBanner()
  }

  /**
   * Tour finished every seat: put cards away from the read layout and
   * fly home (own seat, or bird's-eye when not seated).
   */
  completeShowdownTour() {
    if (this.showdownDirector) return
    if (this.showdownTourDone && this.showdownTourEndedAt) {
      this.hideShowdownBanner()
      return
    }
    this.showdownTourDone = true
    this.showdownTourEndedAt = performance.now()
    this.showdownFocus = null
    this.showdownHold = false
    this.showdownPose = null
    this.showdownFadeReady = false
    this.showdownPendingFade = null
    this.cameraGoal = null
    this.hideShowdownBanner()
    this.clearCardHighlights()
    this.restoreShowdownHoles()
    if (this.boardDetached) this.restoreBoardHome()
    this.focusRegionKey = null
    this.look.yaw = 0
    this.look.pitch = 0
    this.look.zoom = 0
    this.lookGoal.yaw = 0
    this.lookGoal.pitch = 0
    this.lookGoal.zoom = 0
    this.aimCamera()
  }

  restoreBoardHome() {
    this.boardDetached = false
    this.boardCards.forEach((card, k) => {
      if (!card) return
      card.parent?.remove(card)
      this.boardGroup.add(card)
      this.applyPlacement(card, this.boardPlacement(k))
    })
  }

  detachBoardCards() {
    if (this.boardDetached) return
    this.boardDetached = true
    for (const card of this.boardCards) {
      if (!card) continue
      const pos = new THREE.Vector3()
      const quat = new THREE.Quaternion()
      card.getWorldPosition(pos)
      card.getWorldQuaternion(quat)
      card.parent?.remove(card)
      this.scene.add(card)
      card.position.copy(pos)
      card.quaternion.copy(quat)
      card.rotation.order = 'YXZ'
    }
  }

  /**
   * Stand on the felt and look straight at this player.
   * Own seat keeps the seated camera.
   */
  seatShotPose(seat, shot) {
    const { center, nx, nz, tx, tz } = seatZoneFrame(seat)
    const { eyeOutset, lookInset, eyeAlong, lookAlong, eyeY, lookY } = shot
    return {
      position: new THREE.Vector3(
        center.x - nx * eyeOutset + tx * eyeAlong,
        eyeY,
        center.z - nz * eyeOutset + tz * eyeAlong,
      ),
      target: new THREE.Vector3(
        center.x + nx * lookInset + tx * lookAlong,
        lookY,
        center.z + nz * lookInset + tz * lookAlong,
      ),
    }
  }

  showdownFacePose(seat) {
    if (seat == null) {
      const pose = this.overviewPose(this.liveSeats)
      return { position: pose.position.clone(), target: pose.target.clone() }
    }
    // Live tour returns to the normal seated camera. The closer shot is only for the director.
    if (seat === this.mySeat && !this.showdownDirector) {
      const pose = seatCameraPose(seat, SEAT_EYE_HEIGHT)
      return { position: pose.position.clone(), target: pose.target.clone() }
    }
    if (seat === this.mySeat) return this.seatShotPose(seat, SHOWDOWN_OWN)
    return this.seatShotPose(seat, SHOWDOWN_FACE)
  }

  flyShowdownCamera(seat) {
    // Live tour on own seat: keep the normal seated lens — only cards rearrange.
    if (seat === this.mySeat && !this.showdownDirector) {
      this.showdownHold = false
      this.showdownPose = null
      this.showdownFadeReady = false
      const home = seatCameraPose(seat, SEAT_EYE_HEIGHT)
      this.flyToPose(home.position, home.target, { rate: 2.8 })
      return
    }
    const pose = this.showdownFacePose(seat)
    // Hold this pose. Otherwise the previous player's inside-table shot becomes the seat base and yaws away.
    this.showdownHold = true
    this.showdownPose = pose
    this.showdownFadeReady = false
    if (this.showdownDirector) {
      this.cameraTune = false
      this.controls.enabled = false
    }
    this.flyToPose(pose.position, pose.target, { rate: 2.8 })
  }

  /** Seat whose frame the tune readouts use. Director frames the player on screen. */
  tuneSeat() {
    if (this.showdownDirector && this.showdownFocus != null) return this.showdownFocus
    return this.viewSeat()
  }

  /**
   * Row level in this showdown lens. Seat 6's hole-cell tangent sits about 10°
   * off the camera, which slanted that player's cards.
   */
  showdownRowFrame(seat) {
    const pose = this.showdownFacePose(seat)
    const { nx, nz, tx, tz } = seatZoneFrame(seat)
    const view = pose.target.clone().sub(pose.position)
    const tangent = new THREE.Vector3().crossVectors(view, new THREE.Vector3(0, 1, 0))
    if (tangent.lengthSq() < 1e-8) tangent.set(tx, 0, tz)
    tangent.normalize()
    if (tangent.x * tx + tangent.z * tz < 0) tangent.negate()
    // The lens sits inside the table and looks out at the player, so the view
    // points at the apron. Offset toward the table centre instead.
    const inward = new THREE.Vector3(nx, 0, nz)
    inward.addScaledVector(tangent, -inward.dot(tangent))
    if (inward.lengthSq() < 1e-8) inward.set(-view.x, 0, -view.z)
    inward.normalize()
    return { tangent, inward, eye: pose.position }
  }

  /**
   * Yaw that keeps the card's long edges parallel to the row.
   * `towardNegativeZ` aims the rank edge at the lens; otherwise local +Z does.
   */
  showdownCardYaw(tangent, eye, center, towardNegativeZ) {
    let yaw = Math.atan2(-tangent.z, tangent.x)
    const plusZ = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
    const toEye = new THREE.Vector3(eye.x - center.x, 0, eye.z - center.z)
    if (plusZ.dot(toEye) < 0) yaw += Math.PI
    if (towardNegativeZ) yaw += Math.PI
    return yaw
  }

  /**
   * Showdown lens sits inside the table and looks out at the player.
   * Hole cards nearer the lens, board nearer the apron.
   */
  showdownBoardSpot(seat, k, count) {
    const layout = getSeatLayout(seat, CARD_Y)
    const { tangent, inward, eye } = this.showdownRowFrame(seat)
    const mine = seat === this.mySeat
    const scale = MY_HOLE_REST.scale * this.mobileCardBoost(mine)
    // Room for the gold rim so neighbouring cards don't cut through each other.
    const spacing = CARD_SIZE.width * scale * 1.2
    const center = layout.hole.clone().addScaledVector(inward, mine ? 0.08 : 0.04)
    const position = center.clone().addScaledVector(tangent, (k - (count - 1) / 2) * spacing)
    const tilt = 0.42
    // Pivot is the card centre. Positive tilt shows the face toward local +Z, so +Z aims at the lens.
    const halfH = (CARD_SIZE.height * scale) / 2
    position.y = CARD_Y + Math.sin(tilt) * halfH + 0.003
    const yaw = this.showdownCardYaw(tangent, eye, center, false)
    return { position, yaw, tilt, scale }
  }

  /** Two hole cards nearer the showdown lens than the board, facing the camera. */
  showdownHoleSpot(seat, slot) {
    const layout = getSeatLayout(seat, CARD_Y)
    const { tangent, inward, eye } = this.showdownRowFrame(seat)
    const mine = seat === this.mySeat
    const scale = (mine ? MY_HOLE_REST.scale : 1.28) * this.mobileCardBoost(mine)
    const spacing = CARD_SIZE.width * scale * (mine ? 1.2 : 1.18)
    const center = layout.hole.clone().addScaledVector(inward, mine ? 0.42 : 0.3)
    const position = center.clone().addScaledVector(tangent, (slot - 0.5) * spacing)
    // Negative tilt tips the face toward local −Z. Point that edge at the lens.
    const tilt = -0.52
    const halfH = (CARD_SIZE.height * scale) / 2
    position.y = CARD_Y + Math.sin(Math.abs(tilt)) * halfH + 0.008
    const yaw = this.showdownCardYaw(tangent, eye, center, true)
    return { position, yaw, tilt, scale }
  }

  presentShowdownStop(seat) {
    const state = this.showdownState
    const seatState = state?.seats?.[seat]
    const holes = [0, 1]
      .map((slot) => this.holeCards.get(`${seat}-${slot}`)?.userData.code)
      .filter((code) => code && code !== HIDDEN_CARD)
    const board = this.boardCards.map((card) => card?.userData.code).filter(Boolean)
    const made = holes.length && board.length ? bestHand([...holes, ...board]) : null
    const name = seatState?.name || `${seat + 1} 号`
    if (this.showdownBanner) {
      if (this.showdownDirector) {
        this.hideShowdownBanner()
      } else {
        const nameEl = this.showdownBanner.querySelector('.showdown-banner-name')
        const handEl = this.showdownBanner.querySelector('.showdown-banner-hand')
        if (nameEl) nameEl.textContent = name
        if (handEl) {
          handEl.textContent = made?.name || ''
          handEl.hidden = !made?.name
        }
        // Retrigger enter motion when the focus seat changes.
        this.showdownBanner.classList.remove('is-on')
        this.showdownBanner.hidden = false
        void this.showdownBanner.offsetWidth
        this.showdownBanner.classList.add('is-on')
      }
    }
    this.showdownPendingFade = made ? { seat, five: made.cards, keys: made.keyCards } : null
    // Dim unused cards right away; keep the made five readable while the lens flies.
    this.highlightShowdownSeat(seat, made, true)
    this.showdownFadeReady = Boolean(made)
    this.layoutShowdownHoles()
    if (!this.boardCards.length) return
    this.detachBoardCards()
    const count = this.boardCards.length
    this.boardCards.forEach((card, k) => {
      if (!card) return
      this.tweens = this.tweens.filter((tween) => tween.target !== card)
      this.moveCard(card, this.showdownBoardSpot(seat, k, count))
    })
  }

  /** Lay every shown pair on its own apron for the showdown read. */
  layoutShowdownHoles() {
    if (this.showdownHolesLaid) return
    const seats = this.collectShowdownStops(this.showdownState)
    this.showdownHoleSeats = seats
    this.showdownHolesLaid = true
    for (const seat of seats) {
      for (let slot = 0; slot < 2; slot++) {
        const card = this.holeCards.get(`${seat}-${slot}`)
        if (!card) continue
        const { code, flip } = card.userData
        if (code && code !== HIDDEN_CARD) {
          setCardFace(card, code)
          card.userData.faceUp = true
          if (flip) flip.rotation.z = 0
        }
        this.tweens = this.tweens.filter((tween) => tween.target !== card)
        this.moveCard(card, this.showdownHoleSpot(seat, slot))
      }
    }
  }

  restoreShowdownHoles() {
    const seats = this.showdownHoleSeats?.length
      ? this.showdownHoleSeats
      : this.showdownHoleSeat == null
        ? []
        : [this.showdownHoleSeat]
    this.showdownHoleSeat = null
    this.showdownHoleSeats = []
    this.showdownHolesLaid = false
    for (const seat of seats) {
      for (let slot = 0; slot < 2; slot++) {
        const card = this.holeCards.get(`${seat}-${slot}`)
        if (!card) continue
        this.tweens = this.tweens.filter((tween) => tween.target !== card)
        this.moveCard(card, this.holePlacement(seat, slot))
      }
    }
  }

  finishShowdownArrival() {
    const pending = this.showdownPendingFade
    if (pending && !this.showdownFadeReady) {
      this.showdownFadeReady = true
      this.highlightShowdownSeat(pending.seat, { cards: pending.five, keyCards: pending.keys }, true)
    }
    if (this.showdownDirector) this.openShowdownTune()
  }

  /** Lens has landed. Leave it free so the angle can be dragged, then copied. */
  openShowdownTune() {
    this.cameraTune = true
    this.cameraGoal = null
    this.setTuneControls()
    this.controls.enabled = true
    this.controls.update()
  }

  /**
   * Settlement director: fly to one player and stop. Does not loop the tour.
   * Hole cards of every other player are already on their own aprons.
   */
  focusShowdownSeat(seat) {
    this.showdownDirector = true
    const stops = this.collectShowdownStops(this.showdownState)
    if (!stops.includes(seat)) return false
    this.showdownStops = stops
    this.showdownStopKey = stops.join(',')
    this.showdownTourStart = performance.now()
    this.showdownFocus = seat
    this.presentShowdownStop(seat)
    this.flyShowdownCamera(seat)
    return true
  }

  highlightShowdownSeat(seat, made, fade) {
    const five = new Set(made?.cards ?? [])
    const keys = new Set(made?.keyCards ?? [])
    if (!five.size) {
      this.clearCardHighlights()
      return
    }
    this.cardHighlightsOn = true
    const paint = (card, owner) => {
      const code = card?.userData.code
      if (!code || code === HIDDEN_CARD) return
      const inHand = owner === seat || owner == null
      if (!inHand || !five.has(code)) {
        if (fade) setCardHighlight(card, 'dim')
        else setCardHighlight(card, null)
        return
      }
      setCardHighlight(card, keys.has(code) ? 'win' : 'hand')
    }
    this.boardCards.forEach((card) => paint(card, seat))
    for (const [key, card] of this.holeCards) {
      paint(card, Number(String(key).split('-')[0]))
    }
  }

  tickShowdownTour() {
    const state = this.showdownState
    if (!state || state.stage !== 'showdown') return
    // Director steps seats by hand and holds the lens. A timed loop was replaying the first player.
    if (this.showdownDirector) return
    if (this.showdownTourDone) return
    // Fold wins / no open hands: no read tour — still unlock the next-hand countdown.
    if (state.game?.result?.byFold) {
      this.markShowdownTourEnded()
      return
    }
    const stops = this.collectShowdownStops(state)
    if (!stops.length) {
      this.markShowdownTourEnded()
      return
    }
    const key = stops.join(',')
    if (!this.showdownTourStart || this.showdownStopKey !== key) {
      this.showdownTourStart = performance.now()
      this.showdownStopKey = key
      this.showdownStops = stops
      this.showdownTourDone = false
      this.showdownTourEndedAt = 0
      this.showdownFocus = null
    }
    const index = Math.floor((performance.now() - this.showdownTourStart) / SHOWDOWN_STOP_MS)
    if (index >= stops.length) {
      this.completeShowdownTour()
      return
    }
    const seat = stops[index]
    if (seat === this.showdownFocus) return
    this.showdownFocus = seat
    this.presentShowdownStop(seat)
    this.flyShowdownCamera(seat)
  }

  clearCardHighlights() {
    if (!this.cardHighlightsOn) return
    this.cardHighlightsOn = false
    for (const card of this.boardCards) setCardHighlight(card, null)
    for (const card of this.holeCards.values()) setCardHighlight(card, null)
  }

  raiseShowdownCards(instant) {
    this.refreshShowdownHands()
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

  /** Other seats still showing hole cards at showdown (own cards stay on the apron). */
  refreshShowdownHands() {
    const seats = []
    for (const [key, card] of this.holeCards) {
      const seat = Number(String(key).split('-')[0])
      if (seat === this.mySeat) continue
      const { code } = card.userData
      if (!code || code === HIDDEN_CARD) continue
      if (!seats.includes(seat)) seats.push(seat)
    }
    seats.sort((a, b) => a - b)
    this.showdownHands = seats
  }

  dealHoleCards(state, instant) {
    const withCards = new Set(state.seats.filter((s) => s.cards?.length).map((s) => s.index))
    const order = (state.dealOrder ?? []).filter((seat) => withCards.has(seat))
    // Hole deal stays on the seat apron; board deals call beginDealCamera().

    this.clearMyHolePeekTimer()
    const canPeek = !instant && this.mySeat !== null && order.includes(this.mySeat)
    // Animated deal: land flat then 咪牌. Instant / spectate: go straight to rest.
    this.myHolePose = canPeek ? 'flat' : 'rest'

    const seatByIndex = new Map(state.seats.map((s) => [s.index, s]))
    let myLastLandAt = 0
    for (let slot = 0; slot < 2; slot++) {
      order.forEach((seat, i) => {
        const card = createCard()
        const code = seatByIndex.get(seat)?.cards?.[slot] ?? null
        card.userData.code = code
        // Keep face-down until 咪牌 settle; only stash the face art.
        if (code && code !== HIDDEN_CARD) setCardFace(card, code)
        card.userData.faceUp = false
        card.userData.flip.rotation.z = Math.PI
        this.holeCards.set(`${seat}-${slot}`, card)
        this.scene.add(card)
        const placement = this.holePlacement(seat, slot)
        if (instant) this.placeCard(card, placement)
        else {
          const delay = (slot * order.length + i) * DEAL_STAGGER
          if (seat === this.mySeat) myLastLandAt = delay + DEAL_DURATION
          // Never flip on land when we still owe a 咪牌 sequence for this seat.
          const holdBack = canPeek && seat === this.mySeat
          this.flyCard(card, placement, delay, this.scene, {
            revealOnLand: !holdBack,
            onDone: () => {
              if (seat === this.mySeat && this.myHolePose === 'flat') {
                this.applyPlacement(card, placement)
                card.userData.faceUp = false
                card.userData.flip.rotation.z = Math.PI
              }
            },
          })
          playSound('deal', delay)
        }
      })
    }

    if (canPeek) {
      this.scheduleMyHolePeek(myLastLandAt + MY_HOLE_PEEK.delayAfterLand)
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
        // Own cards stay back-up through deal + 咪牌; only REST / showdown flips them.
        const holdFaceDown =
          seat.index === this.mySeat &&
          (this.myHolePose === 'flat' || this.myHolePose === 'peeking')
        if (holdFaceDown) {
          if (code && code !== HIDDEN_CARD) setCardFace(card, code)
          card.userData.faceUp = false
          card.userData.flip.rotation.z = Math.PI
          continue
        }
        if (card.userData.landed) this.revealIfKnown(card, !instant)
      }
    }
  }

  /** Flush a board deal that was waiting for street bets to be readable. */
  flushPendingBoardDeal() {
    if (!this.pendingBoardDeal) return
    if (performance.now() < this.streetSettleUntil) return
    const board = this.pendingBoard
    this.pendingBoardDeal = false
    this.pendingBoard = null
    this.heldBets = null
    this.streetSettleUntil = 0
    if (board?.length) this.syncBoard(board, false)
  }

  syncBoard(board, instant) {
    const firstNew = this.boardCards.length
    const adding = board.length - firstNew
    if (adding <= 0) return

    // Wait out the last-street bet hold before board-follow + deal.
    if (
      !instant &&
      this.streetSettleUntil > 0 &&
      performance.now() < this.streetSettleUntil
    ) {
      this.pendingBoard = board.slice()
      this.pendingBoardDeal = true
      return
    }

    if (!instant) this.beginDealCamera()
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
        this.flyCard(card, placement, delay, this.boardGroup, { kind: 'board-deal' })
        playSound('deal', delay)
      }
    })
  }

  placeCard(card, placement) {
    this.applyPlacement(card, placement)
    card.userData.landed = true
    this.revealIfKnown(card, false)
  }

  flyCard(
    card,
    { position, yaw, tilt = 0, roll = 0, scale = 1 },
    delay,
    parent = this.scene,
    { onDone, revealOnLand = true, kind = 'deal' } = {},
  ) {
    const start = parent === this.scene ? DEAL_ORIGIN.clone() : parent.worldToLocal(DEAL_ORIGIN.clone())
    const startYaw = yaw + Math.PI * 0.75
    card.visible = false
    card.position.copy(start)
    card.rotation.order = 'YXZ'

    this.addTween({
      target: card,
      kind,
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
        if (revealOnLand) this.revealIfKnown(card, true)
        onDone?.()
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

  /**
   * At showdown, other players' hole cards fly to the board (TV-style), so 3D
   * figures no longer hide them on the apron. Own cards stay on the seat.
   * ≤2 hands flank the community strip; more hands sit in a row toward seat 5.
   */
  showdownPlacement(seat, slot) {
    if (!this.showdownHands?.length) this.refreshShowdownHands()
    const hands = this.showdownHands?.length ? this.showdownHands : [seat]
    const index = Math.max(0, hands.indexOf(seat))
    const n = hands.length
    const board = this.boardGroup?.position ?? new THREE.Vector3(0, CARD_Y, BOARD.z)
    const boardScale = this.boardScale || BOARD_SCALE
    const boardHalf = 2.2 * BOARD_SPACING * boardScale
    const pairSpread = CARD_SIZE.width * 0.98 * SHOWDOWN_SCALE

    let cx
    let cz
    if (n <= 2) {
      // Flank the community cards left / right.
      const side = boardHalf + SHOWDOWN_GROUP_GAP * 0.55
      cx = n === 1 ? side : index === 0 ? -side : side
      cz = board.z
    } else {
      // Row on the player side of the board, clear of the five community cards.
      cx = -((n - 1) * SHOWDOWN_GROUP_GAP) / 2 + index * SHOWDOWN_GROUP_GAP
      cz = board.z + SHOWDOWN_FRONT_Z
    }

    const position = new THREE.Vector3(
      cx + (slot - 0.5) * pairSpread,
      CARD_Y + Math.sin(SHOWDOWN_TILT) * (CARD_SIZE.height / 2) * SHOWDOWN_SCALE + 0.01,
      cz,
    )
    const viewer = this.viewerPosition()
    const yaw = Math.atan2(viewer.x - position.x, viewer.z - position.z)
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
    this.clearMyHolePeekTimer()
    this.myHolePose = 'rest'
    // Drop deal / peek tweens so they don’t touch disposed meshes.
    this.tweens = this.tweens.filter((tween) => tween.kind !== 'deal' && tween.kind !== 'hole-peek')
    for (const card of this.holeCards.values()) this.removeCard(card, this.scene)
    for (const card of this.muckPile) this.removeCard(card, this.scene)
    for (const card of this.boardCards) this.removeCard(card, card.parent || this.boardGroup)
    this.clearCardHighlights()
    this.showdownFocus = null
    this.showdownTourStart = 0
    this.showdownStops = []
    this.showdownStopKey = ''
    this.showdownTourDone = false
    this.showdownTourEndedAt = 0
    this.boardDetached = false
    this.hideShowdownBanner()
    this.holeCards.clear()
    this.muckPile = []
    this.boardCards = []
    this.showdownHands = []
    this.heldBets = null
    this.pendingBoard = null
    this.pendingBoardDeal = false
    this.streetSettleUntil = 0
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
    if (this.cameraTune || this.showdownDirector) return
    this.lookReturnAt = 0
    this.pointerDown = { x: event.clientX, y: event.clientY }
    this.lastPointer = { x: event.clientX, y: event.clientY }
    if (this.viewSeat() !== null) this.renderer.domElement.setPointerCapture(event.pointerId)
  }

  handlePointerUp = (event) => {
    const down = this.pointerDown
    this.pointerDown = null
    this.lastPointer = null
    const dragged = Boolean(down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6)
    // Seated glance: lift finger → snap straight back to the soft-follow home.
    if (dragged && this.seatPose && this.viewSeat() !== null) {
      this.lookReturnAt = performance.now()
      this.settleDraggedLook()
      return
    }
    if (!down || dragged) return
    // Clicking the dealer does nothing (exchange is via HUD / B key only).
    if (this.pickDealer(event)) return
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
      this.lookReturnAt = 0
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
    this.tickShowdownTour()
    this.flushPendingBoardDeal()
    if (this.mySeat !== null) this.syncShuffleButton()
    const dealing = this.tweens.some((t) => t.kind === 'deal' && this.time >= t.start)
    const dealPending = this.hasDealTweens()
    this.dealer.userData.update(this.time, dealing, dt)
    this.backdrop.userData.update(this.time)
    this.sky?.userData.update?.(this.time)
    // Leave the board shot only after every deal tween is gone and the lerp settled.
    if (this.dealCamera && !dealPending && !this.cameraGoal) this.endDealCamera()

    const serverNow = Date.now() + this.clockOffset
    for (const view of this.seatViews) view.avatar.update(this.camera, this.time, serverNow, null, dt)

    const viewSeat = this.viewSeat()
    const boardYawGoal =
      viewSeat === null ? 0 : yawTowardCenter(seatChairPosition(viewSeat))
    this.boardYaw += shortestAngle(this.boardYaw, boardYawGoal) * Math.min(1, dt * 4)
    this.boardGroup.rotation.y = this.boardYaw
    // Ease board size when entering/leaving a long-rail seat (2/3/7/8).
    this.boardScaleGoal = this.boardViewStyle(viewSeat).scale
    this.boardScale += (this.boardScaleGoal - this.boardScale) * Math.min(1, dt * 5)
    this.boardGroup.scale.setScalar(this.boardScale)

    if (this.buttonGoal && this.stage !== 'showdown') {
      this.buttonDisc.position.lerp(this.buttonGoal, Math.min(1, dt * 6))
    } else if (this.stage === 'showdown') {
      this.buttonDisc.visible = false
    }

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

    // Physical hourglass: slot-assigned seat cell (default C).
    const bankOn = this.turn?.phase === 'bank' && this.turn?.seat != null
    let hg = { x: 0, y: CARD_Y + 0.14, z: 0, yaw: 0 }
    if (bankOn) {
      const layout = getSeatLayout(this.turn.seat, CARD_Y)
      const spot = layout.hourglass || layout.button
      hg = {
        x: spot.x,
        y: CARD_Y + 0.14,
        z: spot.z,
        yaw: layout.hourglassYaw ?? layout.holeYaw ?? layout.yaw,
      }
    }
    this.hourglass?.userData.update?.(dt, {
      active: bankOn,
      level: bankOn ? turnLeft : 0,
      ...hg,
    })

    if (this.showdownHold && this.showdownPose && !this.cameraGoal && !this.cameraTune) {
      // Stay facing the player. Seat-follow must not pull the lens back.
      this.camera.position.copy(this.showdownPose.position)
      this.controls.target.copy(this.showdownPose.target)
      this.camera.lookAt(this.showdownPose.target)
    } else if (this.cameraTune && !this.cameraGoal) {
      this.controls.update()
    } else if (this.cameraGoal) {
      const k = 1 - Math.exp(-dt * (this.cameraFlyRate || 3.2))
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
        if (this.showdownHold) {
          // Stay facing this player. Unused cards are already dimmed on present.
          const position = this.cameraGoal.position.clone()
          const target = this.cameraGoal.target.clone()
          this.seatPose = { position, target }
          this.look.yaw = 0
          this.look.pitch = 0
          this.look.zoom = 0
          this.lookGoal.yaw = 0
          this.lookGoal.pitch = 0
          this.lookGoal.zoom = 0
          this.followEye.copy(position)
          this.followAim.copy(target)
          this.followEyeGoal.copy(position)
          this.followAimGoal.copy(target)
          this.postFlyLookYaw = 0
          this.finishShowdownArrival()
        } else if (viewSeat !== null && !this.dealCamera) {
          this.seatPose = {
            position: this.cameraGoal.position.clone(),
            target: this.cameraGoal.target.clone(),
          }
          // Land on the flown pose, then ease into the current follow target.
          this.look.yaw = 0
          this.look.pitch = 0
          this.look.zoom = 0
          this.lookGoal.pitch = 0
          this.lookGoal.zoom = 0
          this.followEye.copy(this.seatPose.position)
          this.followAim.copy(this.seatPose.target)
          this.parkFollowAtSeat()
          this.clearShotActive = false
          this.focusRegionKey = null
          const pending =
            this.pendingFocusAct !== undefined
              ? this.pendingFocusAct
              : this.isHoleAnimHoldingCamera()
                ? null
                : (this.turn?.seat ?? null)
          this.postFlyLookYaw = 0
          this.focusRegion(pending)
        }
        this.cameraGoal = null
        if ((this.tuneResetPending && this.cameraTune) || (this.showdownDirector && this.cameraTune)) {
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
    this.showdownBanner?.remove()
    this.potFloat?.remove()
  }
}
