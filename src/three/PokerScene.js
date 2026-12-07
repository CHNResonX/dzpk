import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { HIDDEN_CARD, SEAT_COUNT } from '../../shared/cards.js'
import { bestHand, formatShowdownHandLabel } from '../../shared/handEval.js'
import {
  armShowdownPendingFromResult,
  buildHudShowdownStops,
  collectChipWinnerSeats,
  collectOpenShowdownSeats as collectOpenSeatsFromResult,
  flattenShowdownStopSeats,
  SHOWDOWN_PACE_PROFILES,
  normalizeShowdownPace,
  showdownStopDurationMs,
  showdownStopKeyOf,
} from '../../shared/showdownTour.js'
import { formatChipValue } from '../../shared/chips.js'
import { botStyleShort } from '../../shared/bots.js'
import { playSound, unlockAudio } from '../audio/sfx.js'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { PLAYER_LABEL_HEIGHT, PlayerFigure } from './playerFigure.js'
import {
  applyNameplatePosition,
  onNameplateOffsetsChange,
} from './nameplateOffsets.js'
import {
  applyHudHolePosition,
  onHudHoleOffsetsChange,
} from './hudHoleOffsets.js'
import { createBackdrop } from './backdrop.js'
import { createSky } from './sky.js'
import {
  CARD_SIZE,
  CARD_THICKNESS,
  createCard,
  disposeCard,
  getCardHudBackUrl,
  getCardHudFaceUrl,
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
/** Keep in sync with `.board-hud-card` / `.board-hud-strip` in style.css (PC / mobile). */
const BOARD_HUD_CARD_PX = 50
const BOARD_HUD_GAP_PX = 6
const BOARD_HUD_CARD_PX_MOBILE = 30
const BOARD_HUD_GAP_PX_MOBILE = 3
/** Board-local nudge for the CSS2D strip (+Z ≈ screen-down under overview). */
const BOARD_HUD_LOCAL = { x: 0, y: 0.04, z: 0.03 }
/** Felt community cards only — world −Z toward the dealer (HUD strip unchanged). */
const BOARD_FELT_TOWARD_DEALER = 0.03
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
/** Rest-group 3D toss stagger (ms). HUD still peels together; span capped so tour length is unchanged. */
const SHOWDOWN_REST_TOSS_STAGGER_MS = 140
const SHOWDOWN_REST_TOSS_STAGGER_MAX_MS = 560
const SHOWDOWN_WINNER_RESET_MS = 360
const SHOWDOWN_OUTRO_NEUTRAL_MS = 180
const SHOWDOWN_OUTRO_HOLES_MS = 240
const SHOWDOWN_OUTRO_BOARD_MS = 360
const SHOWDOWN_OUTRO_TOTAL_MS =
  SHOWDOWN_OUTRO_NEUTRAL_MS + SHOWDOWN_OUTRO_HOLES_MS + SHOWDOWN_OUTRO_BOARD_MS

/** Which stop index the elapsed tour time is in (variable interact/rest lengths). */
function showdownStopIndexAt(elapsedMs, stops, pace) {
  let acc = 0
  for (let i = 0; i < stops.length; i += 1) {
    const dur = showdownStopDurationMs(stops[i], pace)
    if (elapsedMs < acc + dur) return i
    acc += dur
  }
  return stops.length
}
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
  if (text.startsWith('盖牌') || text.startsWith('弃牌')) return 'act-fold'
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
const MUCK_DURATION = 0.7
/** HUD hole fade-in duration (ms) — matches showdown toss kickoff. */
const HUD_HOLES_APPEAR_MS = 420
/** Folded cards rest face-down in the middle until the next hand. */
const MUCK_OPACITY = 0.38
const OVERVIEW = {
  position: new THREE.Vector3(0, 3.794, 2.178),
  target: new THREE.Vector3(0, 0.6, 0.1),
}
/**
 * Shared public bird's-eye for every client (seated or spectating).
 * Locked to `OVERVIEW` — no orbit, pan, zoom, soft-follow, deal peek, or showdown face cuts.
 * Seat-camera labs (座位调视角 / 摊牌导演) temporarily opt out via cameraTune / showdownDirector.
 */
const SHARED_PUBLIC_VIEW = true
/** Public overview cannot be dragged or retuned in-table. */
const LOCK_PUBLIC_VIEW = true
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

/**
 * Soft yaw toward the acting seat (clamped) — 0 when that seat needs no follow.
 * Aim at `toAct` itself so mid-bank seats (UI 4 / 6) are not missed by a
 * near-dealer bank proxy (old SIDE_FOCUS 2号/8号).
 */
function regionLookYaw(fromSeat, toAct) {
  const side = followTargetSide(fromSeat, toAct)
  if (!side || toAct == null) return 0
  const myAngle = seatAngle(fromSeat)
  const focusAngle = seatAngle(toAct)
  const delta = shortestAngle(myAngle, focusAngle)
  // Mid-rail seats (UI 4 / 6 = index 3 / 5) sit farther from the opposite bank —
  // allow the same turn budget as the long-rail seats.
  const far =
    fromSeat === 1 ||
    fromSeat === 2 ||
    fromSeat === 3 ||
    fromSeat === 5 ||
    fromSeat === 6 ||
    fromSeat === 7
  const max = far ? FOLLOW_YAW_MAX_FAR : FOLLOW_YAW_MAX
  return THREE.MathUtils.clamp(delta * (far ? 0.55 : 0.45), -max, max)
}

/**
 * Near-dealer seats (UI 1/2/8/9): soft yaw clips the dealer, so use one shared peek.
 * Target lists include mid-bank UI 4 / 6 so following those seats matches 1/9-bank peeks.
 * Do NOT add UI 4/6 as *viewers* here — that flies the lens off their apron and
 * makes their own hole cards leave the frame mid-hand.
 */
const DEALER_BLIND = {
  // UI 1/2 → left bank including UI 6 (indexes 5–8)
  0: [5, 6, 7, 8],
  1: [5, 6, 7, 8],
  // UI 8/9 → right bank including UI 4 (indexes 0–3)
  7: [0, 1, 2, 3],
  8: [0, 1, 2, 3],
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

function saveOverviewCamera(shot) {
  setJson(PrefKey.overviewCamera, shot)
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
  constructor(container, { onSeatClick, onWatchSeat, onChipPlay, onShuffleUi, showAllHudHoles = false } = {}) {
    // Table always uses bundled seat-slot JSON — ignore in-memory lab edits.
    resetSlotAssign()
    this.container = container
    this.onSeatClick = onSeatClick
    this.onWatchSeat = onWatchSeat
    this.onChipPlay = onChipPlay
    this.onShuffleUi = onShuffleUi
    /** HUD-hole lab: show every seat’s CSS hole pair for layout tuning. */
    this.showAllHudHoles = Boolean(showAllHudHoles)
    /** Showdown lab: flip known hole faces up (live table keeps backs + HUD). */
    this.labFaceUpHoles = false
    this.time = 0
    this.lastFrame = performance.now()
    this.tweens = []
    this.holeCards = new Map()
    this.boardCards = []
    /** Community codes when `usesHudBoard()` (parallel to 3D `boardCards`). */
    this.boardCardCodes = []
    /** @type {{ el: HTMLElement }[]} */
    this.boardHudSlots = []
    /** @type {import('three/addons/renderers/CSS2DRenderer.js').CSS2DObject | null} */
    this.boardHudStrip = null
    /** Face-down folded cards parked near the table centre until the next deal. */
    this.muckPile = []
    /** Seat indexes (excluding me) whose hole cards are laid out at the board. */
    this.showdownHands = []
    /** Seats whose HUD holes have been revealed during the showdown tour. */
    this.hudShowdownRevealed = new Set()
    /** Seats whose felt hole cards were tossed away for the HUD reveal. */
    this.showdownTossedSeats = new Set()
    /** seat → hand name shown on the nameplate during the tour. */
    this.showdownHandLabels = new Map()
    /**
     * seat → bestHand for confirmed Interact chip-winners only (not Rest).
     * Drives hole + board static gold from the full five (holes ∪ board).
     */
    this.showdownHudMade = new Map()
    /** Seats already visited by tour payout (incl. 0-chip Rest — idempotency only). */
    this.showdownPaidSeats = new Set()
    /** seat → chips actually flown (Rest stays 0 — used for static gold, not Paid set). */
    this.showdownPaidAmountBySeat = new Map()
    /** seat → chips still waiting for the tour payout fly. */
    this.showdownPendingWin = new Map()
    /** Sum already flown from the pot during deferred showdown payout. */
    this.showdownPaidTotal = 0
    /** handId that owns `showdownPendingWin` / paid sets (null = none). */
    this.showdownPendingHandId = null
    /** Bumped on hand/tour teardown so delayed toss / rAF cannot leak into the next hand. */
    this.showdownTourEpoch = 0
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
    /** In-table shared bird's-eye tuner — disabled while `LOCK_PUBLIC_VIEW`. */
    this.overviewTune = false
    // Locked public view always uses the hardcoded OVERVIEW (ignore local prefs).
    this.overviewEye = OVERVIEW.position.clone()
    this.overviewTarget = OVERVIEW.target.clone()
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
    this.showdownBanner.innerHTML = '<span class="showdown-banner-hand"></span>'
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
    /** Last presented tour beat id (`b:4` / `n:0+2+6`). */
    this.showdownFocusStopKey = ''
    this.showdownTourDone = false
    /** Wait for staggered board HUD reveal before the seat tour (lab / burst deal). */
    this.showdownTourHoldUntil = 0
    this.showdownOutroStart = 0
    this.showdownOutroStage = 0
    /** performance.now() when the live tour finished (0 = not yet). */
    this.showdownTourEndedAt = 0
    this.showdownState = null
    this.showdownDirector = false
    this.boardDetached = false

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x07090b)
    // Locked overview only frames the table — tight fog / far plane culls the rest.
    this.scene.fog = LOCK_PUBLIC_VIEW
      ? new THREE.Fog(0x07090b, 5, 12)
      : new THREE.Fog(0x07090b, 12, 26)

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, LOCK_PUBLIC_VIEW ? 14 : 80)
    this.camera.position.copy(this.overviewEye)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.copy(this.overviewTarget)
    this.controls.enableDamping = true
    this.controls.enablePan = false
    this.controls.minDistance = 2.5
    this.controls.maxDistance = 9
    this.controls.maxPolarAngle = 1.45
    if (LOCK_PUBLIC_VIEW) this.controls.enabled = false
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
      // Locked overview is close — 1k map is enough and cheaper than 2k.
      const mapSize = LOCK_PUBLIC_VIEW ? Math.min(1024, shadowMapSize()) : shadowMapSize()
      spot.shadow.mapSize.set(mapSize, mapSize)
      spot.shadow.bias = -0.0004
      if (LOCK_PUBLIC_VIEW) {
        spot.shadow.camera.near = 1
        spot.shadow.camera.far = 12
      }
    }
    scene.add(spot, spot.target)

    // Extra dealer fill — skip only on phones to cut light cost.
    if (!isLowPowerGpu()) {
      const dealerFill = new THREE.SpotLight(0xffe0d0, 14, 0, 0.5, 0.6, 2)
      dealerFill.position.set(0, 2.6, 0.6)
      dealerFill.target.position.set(0, 1.2, DEALER_Z)
      scene.add(dealerFill, dealerFill.target)
    }

    // Locked overview never looks at the sky — solid background is enough.
    this.sky = null
    if (!LOCK_PUBLIC_VIEW) {
      this.sky = createSky({ mode: 'night', ...skyPropCounts() })
      this.sky.userData.bindScene(scene, { renderer: this.renderer, hemi: this.hemi })
      scene.add(this.sky)
    }

    // Keep floor pattern; lean only shrinks the disc under locked overview.
    this.backdrop = createBackdrop({ lean: LOCK_PUBLIC_VIEW })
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
    this.dealerDeck = createDealerDeck(LOCK_PUBLIC_VIEW ? 6 : 16)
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
    // CSS2D community strip — same pip size/gap as seat HUD holes.
    const boardHudStripEl = document.createElement('div')
    boardHudStripEl.className = 'board-hud-strip'
    this.boardHudSlots = []
    for (let k = 0; k < 5; k += 1) {
      const el = document.createElement('div')
      el.className = 'board-hud-card is-empty'
      boardHudStripEl.append(el)
      this.boardHudSlots.push({ el })
    }
    this.boardHudStrip = new CSS2DObject(boardHudStripEl)
    this.boardHudStrip.center.set(0.5, 0.5)
    this.boardHudStrip.position.set(BOARD_HUD_LOCAL.x, BOARD_HUD_LOCAL.y, BOARD_HUD_LOCAL.z)
    this.boardHudStrip.visible = false
    this.boardGroup.add(this.boardHudStrip)
    scene.add(this.boardGroup)

    this.potEl = document.createElement('div')
    this.potEl.className = 'pot-pill'
    this.potLabel = new CSS2DObject(this.potEl)
    // Top-center of the label sits below the board strip (overview screen-down = +Z).
    this.potLabel.center.set(0.5, 0)
    this.potLabel.position.set(0, 0.012, CARD_SIZE.height * 0.5 + 0.045)
    this.potLabel.visible = false
    this.boardGroup.add(this.potLabel)
    this.potStack = createChipStack()
    this.potStack.position.set(-0.09, 0, 0.2)
    // Stay under boardGroup for placement, but undo board enlarge so chips match bets/rail.
    this.potStack.scale.setScalar(1 / Math.max(this.boardScale, 0.001))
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
      const bodyEl = document.createElement('div')
      const nameRow = document.createElement('div')
      const nameEl = document.createElement('span')
      const tagEl = document.createElement('span')
      const stackEl = document.createElement('span')
      const actionEl = document.createElement('span')
      bodyEl.className = 'seat-body'
      nameRow.className = 'seat-name-row'
      nameEl.className = 'seat-name'
      tagEl.className = 'seat-tag'
      stackEl.className = 'seat-stack'
      actionEl.className = 'seat-action'
      nameRow.append(nameEl, tagEl)
      bodyEl.append(nameRow, stackEl)
      // Title line holds name or last action; actionEl kept for API compat but unused in layout.
      element.append(bodyEl)
      element.addEventListener('click', () => {
        if (this.seatViews[index].status === 'empty') this.onSeatClick(index)
      })

      const label = new CSS2DObject(element)
      applyNameplatePosition(label, EMPTY_LABEL_HEIGHT, index)
      chair.group.add(label)

      // Extra CSS2D hole pair for bird's-eye reading (felt 3D cards stay as-is).
      const hudHolesEl = document.createElement('div')
      hudHolesEl.className = 'seat-hud-holes'
      const hudHoleEls = [0, 1].map(() => {
        const pip = document.createElement('div')
        pip.className = 'seat-hud-hole is-back'
        hudHolesEl.append(pip)
        return pip
      })
      const hudHoles = new CSS2DObject(hudHolesEl)
      hudHoles.visible = false
      applyHudHolePosition(hudHoles, EMPTY_LABEL_HEIGHT, index)
      chair.group.add(hudHoles)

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
        hudHoles,
        hudHolesEl,
        hudHoleEls,
        avatar,
        element,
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

    this._offNameplateOffsets = onNameplateOffsetsChange(() => {
      this.refreshNameplateOffsets()
      // HUD holes are anchored to the tuned nameplate — follow plate moves.
      this.refreshHudHoleOffsets()
    })
    this._offHudHoles = onHudHoleOffsetsChange(() => {
      this.refreshHudHoleOffsets()
    })
  }

  /** Who I am at the table (sit or spectate-pick) — not the camera POV. */
  identitySeat() {
    return this.mySeat !== null ? this.mySeat : this.watchSeat
  }

  /** Whether this client is on the shared public overview. */
  usesSharedPublicView() {
    return SHARED_PUBLIC_VIEW && !this.cameraTune && !this.showdownDirector
  }

  /** Live table showdown reads HUD holes — leave felt 3D hole cards alone. */
  usesHudShowdown() {
    return SHARED_PUBLIC_VIEW && !this.showdownDirector
  }

  /**
   * Shared overview: felt cards still fly in, then CSS2D HUD pips take over
   * (same art as seat HUD).
   */
  usesHudBoard() {
    return SHARED_PUBLIC_VIEW && !this.showdownDirector
  }

  /** Dealt community codes count (felt during deal, HUD after reveal). */
  liveBoardCount() {
    if (this.usesHudBoard()) {
      return Math.max(this.boardCards.length, this.boardCardCodes.length)
    }
    return this.boardCards.length
  }

  /** Face-up community codes for hand eval / highlights. */
  liveBoardCodes() {
    if (this.usesHudBoard()) {
      const hud = this.boardCardCodes.filter(Boolean)
      if (hud.length) return hud
    }
    return this.boardCards.map((card) => card?.userData.code).filter(Boolean)
  }

  /** Server board is complete at showdown; HUD reveal codes may still be animating in. */
  showdownBoardCodes(state = this.showdownState) {
    return Array.isArray(state?.board)
      ? state.board.filter(Boolean)
      : this.liveBoardCodes()
  }

  /**
   * Active first-person seat for camera / hide-self.
   * Shared public mode always returns null (bird's-eye) unless a lab is open.
   */
  viewSeat() {
    if (this.usesSharedPublicView()) return null
    return this.identitySeat()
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
    // Shared public view: everyone stays on overview — no seat-POV spectating.
    if (SHARED_PUBLIC_VIEW) {
      if (this.watchSeat === null) return
      this.watchSeat = null
      this.syncViewSeatFigures()
      this.aimCamera()
      this.syncBoardViewStyle()
      this.relayoutCards()
      this.onWatchSeat?.(null)
      return
    }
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
    this.labFaceUpHoles = Boolean(state.labFaceUpHoles)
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
    // Clear showdown nameplate chrome BEFORE renderSeat — otherwise a new deal
    // paints the previous yellow / 牌型, then clears state and leaves the DOM stale.
    const newHand = state.handId !== this.handId && this.handId !== undefined
    const enteringShowdown = state.stage === 'showdown' && this.stage !== 'showdown'
    if (state.stage !== 'showdown' || newHand) this.endShowdownTour()
    this.showdownState = state.stage === 'showdown' ? state : null
    state.seats.forEach((seat) => {
      const view = this.seatViews[seat.index]
      try {
        this.renderSeat(view, seat, state.hostId, toAct, showBets)
        // Hide the figure for the seat we're looking from (sit or watch).
        view.avatar.set(seat.avatar, null, seat.index === viewSeat)
        if (seat.playerId && seat.avatar?.characterId && seat.index !== viewSeat) {
          const headY = view.avatar.mesh.position.y || PLAYER_LABEL_HEIGHT
          applyNameplatePosition(view.label, headY, seat.index)
          applyHudHolePosition(view.hudHoles, headY, seat.index)
        }
      } catch (err) {
        // Never let one seat HUD/rail glitch block hole/board card sync.
        console.warn('[PokerScene] renderSeat failed', seat.index, err)
      }
    })
    this.updateZoneHighlights(toAct, state.seats, state.stage)
    this.updatePot(state)
    // Bet flights / pot gather only — showdown payout arm runs AFTER updateCards
    // so clearCards cannot wipe a freshly armed pending map (lab idle→showdown).
    this.animateChips(state)
    this.updateCards(state)
    this.ensureShowdownChipPayouts(state)
    if (enteringShowdown) {
      this.revealAllShowdownParticipantHuds(state)
      // Let the cards appear normally first, then leave a short quiet beat before focus.
      const profile = SHOWDOWN_PACE_PROFILES[normalizeShowdownPace(state.game?.showdownPace)]
      this.showdownTourHoldUntil = performance.now() + profile.tailMs
    }
    this.syncAllHudHoles(state.seats)
    // Camera follow actor only after hole-card anim (deal + 咪牌) is done.
    // lookSeat can lead toAct (gap midpoint) without starting that player's clock.
    // Showdown flies the lens itself; don't yaw-follow over that move.
    if (this.showdownFocus == null) {
      const lookSeat = state.game?.lookSeat ?? toAct
      this.syncActorCamera(state.handId, lookSeat, toAct)
    }
  }

  /**
   * Felt overlays retired — fold / clock / acting all live on the nameplate.
   * Keep meshes hidden so we don't pay for unused apron paints.
   */
  updateZoneHighlights(_toAct, _seats, _stage) {
    const { foldMeshes, trackMeshes, fillMeshes } = this.zoneHighlights?.userData ?? {}
    if (!foldMeshes) return
    for (let i = 0; i < foldMeshes.length; i++) {
      foldMeshes[i].visible = false
      if (trackMeshes?.[i]) trackMeshes[i].visible = false
      if (fillMeshes?.[i]) {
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
    const listed = pots.reduce((sum, p) => sum + (p.amount || 0), 0)
    const settled =
      state.stage === 'showdown'
        ? Math.max(0, listed || pot)
        : Math.max(0, (listed || pot) - pending)
    if (this.potFloat) this.potFloat.hidden = true
    this.potLabel.visible = settled > 0
    this.potEl.classList.toggle('multi', false)
    this.potEl.innerHTML =
      `<span class="pot-kicker">底池:</span>` +
      `<span class="pot-chip-icon" aria-hidden="true"></span>` +
      `<span class="pot-amount">${formatChipValue(settled)}</span>`
    // Keep pot chips on the felt while the tour pays seats one by one.
    const deferredPot =
      state.stage === 'showdown' && this.showdownPendingWin.size > 0
    const stackAmount = deferredPot
      ? Math.max(0, settled - this.showdownPaidTotal)
      : state.stage === 'showdown'
        ? 0
        : settled
    setChipStack(this.potStack, stackAmount, this.bigBlind, { messy: true, layoutSalt: 7 })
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
      Array.isArray(state.board) && state.board.length > this.liveBoardCount()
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
    if (moved) playSound('chips')
  }

  /**
   * Arm showdown payouts after cards/clearCards for this handId.
   * Skips if this handId is already armed/paying. Flushes foreign-hand leftovers first.
   */
  ensureShowdownChipPayouts(state) {
    if (state?.stage !== 'showdown' || !state.game?.result) return
    const handId = state.handId
    if (handId == null) return
    if (this.showdownPendingHandId === handId) return
    if (this.showdownPendingWin.size || this.showdownPaidSeats.size) {
      // Leftover from another hand — settle presentation, then re-arm.
      this.flushRemainingShowdownPayouts()
      this.clearShowdownPayoutTracking()
    }
    this.beginShowdownChipPayouts(state)
  }

  /** Clear payout maps without flushing (caller must flush first if needed). */
  clearShowdownPayoutTracking() {
    this.showdownPaidSeats.clear()
    this.showdownPaidAmountBySeat.clear()
    this.showdownPendingWin.clear()
    this.showdownPaidTotal = 0
    this.showdownPendingHandId = null
  }

  /**
   * Start winner chip flights (or arm them for the HUD showdown tour).
   * Stack amounts already include wins from the server; flights are presentation only.
   */
  beginShowdownChipPayouts(state, { gatherSound = false } = {}) {
    const result = state?.game?.result
    if (!result) return
    this.bumpShowdownTourEpoch()
    this.armDeferredShowdownPayouts(result, state.handId)
    this.showdownTourStart = 0
    this.showdownStopKey = ''
    this.showdownFocusStopKey = ''
    this.showdownFocus = null
    this.showdownOutroStart = 0
    this.showdownOutroStage = 0
    this.updatePot(state)
    this.refreshRailsForPendingWins(state)
    // HUD showdown: chips fly when the tour lands on each winner (sequential).
    if (!result.byFold && this.usesHudShowdown()) {
      if (gatherSound) playSound('chips')
      return
    }
    // Fold win / non-HUD: pay right away (single winner, no hand tour).
    this.kickShowdownChipFlights(state, { delay: PAYOUT_DELAY })
    const reactWinners = new Set()
    for (const pot of result.pots ?? []) {
      for (const w of pot.winners ?? []) {
        if (w?.seat != null) reactWinners.add(w.seat)
      }
    }
    this.playShowdownReactions(state.seats, reactWinners)
  }

  bumpShowdownTourEpoch() {
    this.showdownTourEpoch = (this.showdownTourEpoch || 0) + 1
    // Drop pending rest-toss delays from a previous beat/hand.
    this.tweens = this.tweens.filter((tween) => tween.kind !== 'showdown-toss-delay')
  }

  /**
   * Arm deferred chip flights for `handId`.
   * Prefer server `lineup[].amount`; else per-pot floor+remainder (shared/showdownTour).
   */
  armDeferredShowdownPayouts(result, handId) {
    this.clearShowdownPayoutTracking()
    this.showdownPendingHandId = handId ?? null
    const pending = armShowdownPendingFromResult(result)
    for (const [seat, amount] of pending) {
      this.showdownPendingWin.set(seat, amount)
    }
  }

  /** Pay every still-pending winner now (fold path / safety flush). */
  kickShowdownChipFlights(state, { delay = 0.2 } = {}) {
    if (!this.showdownPendingWin.size) {
      this.updatePot(state)
      return
    }
    this.updatePot(state)
    const potWorld = this.boardGroup.localToWorld(this.potStack.position.clone())
    const seats = [...this.showdownPendingWin.keys()].sort((a, b) => a - b)
    seats.forEach((seat, i) => {
      const amount = this.showdownPendingWin.get(seat) || 0
      if (amount <= 0) return
      this.showdownPaidSeats.add(seat)
      this.showdownPendingWin.delete(seat)
      this.showdownPaidTotal += amount
      const flightDelay = delay + i * 0.28
      this.flyChips(potWorld, this.railHome(seat), amount, flightDelay, true)
      playSound(seat === this.mySeat ? 'win' : 'chips', flightDelay)
      this.seatViews[seat]?.avatar?.playReaction?.('agree')
    })
    this.updatePot(state)
    this.refreshRailsForPendingWins(state)
  }

  /** Re-apply seat rails after pending wins change. */
  refreshRailsForPendingWins(state) {
    if (!state?.seats) return
    const hostId = state.hostId
    const toAct = state.game?.toAct ?? null
    for (const seat of state.seats) {
      if (!seat?.playerId) continue
      const view = this.seatViews[seat.index]
      if (!view) continue
      try {
        this.renderSeat(view, seat, hostId, toAct, state.stage !== 'showdown')
      } catch {
        // ignore single-seat rail glitches
      }
    }
  }

  /**
   * Tour landed on this seat — winners get chip flight, others shake.
   * Idempotent via `showdownPaidSeats`. Rail stacks already reflect server settlement.
   */
  payoutShowdownSeat(seat) {
    if (this.showdownPaidSeats.has(seat)) return
    const liveHandId = this.showdownState?.handId
    if (
      this.showdownPendingHandId != null &&
      liveHandId != null &&
      this.showdownPendingHandId !== liveHandId
    ) {
      // Stale pending from another hand — do not fly; drop seat entry.
      this.showdownPendingWin.delete(seat)
      this.showdownPaidSeats.add(seat)
      return
    }
    this.showdownPaidSeats.add(seat)
    const amount = this.showdownPendingWin.get(seat) || 0
    this.showdownPendingWin.delete(seat)
    if (amount > 0) {
      this.showdownPaidAmountBySeat.set(
        seat,
        (this.showdownPaidAmountBySeat.get(seat) || 0) + amount,
      )
    }
    const seatState = this.showdownState?.seats?.[seat]
    const view = this.seatViews[seat]
    if (amount > 0) {
      this.showdownPaidTotal += amount
      const potWorld = this.boardGroup.localToWorld(this.potStack.position.clone())
      this.flyChips(potWorld, this.railHome(seat), amount, 0.08, true)
      playSound(seat === this.mySeat ? 'win' : 'chips', 0.08)
      view?.avatar?.playReaction?.('agree')
      if (this.showdownState) {
        this.updatePot(this.showdownState)
        this.refreshRailsForPendingWins(this.showdownState)
      }
      return
    }
    if (seatState && !seatState.folded && seatState.inHand) {
      view?.avatar?.playReaction?.('shake')
    }
  }

  /** Safety: award any seats the tour skipped. Idempotent with payoutShowdownSeat. */
  flushRemainingShowdownPayouts() {
    if (!this.showdownPendingWin.size) return
    for (const seat of [...this.showdownPendingWin.keys()]) this.payoutShowdownSeat(seat)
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

  /** Nameplate side tag: bot = monitor icon + style short; others stay text. */
  renderSeatTag(view, seat, hostId, hideForAction) {
    const tagEl = view.tagEl
    if (!tagEl) return
    if (hideForAction) {
      tagEl.textContent = ''
      tagEl.className = 'seat-tag'
      return
    }
    const taken = Boolean(seat.playerId)
    if (taken && seat.bot) {
      const short = botStyleShort(seat.botStyle)
      tagEl.className = 'seat-tag is-bot'
      tagEl.innerHTML =
        `<span class="seat-bot-icon" title="电脑玩家" aria-label="电脑玩家">` +
        `<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">` +
        `<path fill="currentColor" d="M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-6.2l.6 2H16a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h1.6l.6-2H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2v7h14V7H5z"/>` +
        `</svg></span>` +
        `<span class="seat-bot-style">${short}</span>`
      return
    }
    let tag = ''
    if (taken && !seat.connected) tag = '离线'
    else if (taken && seat.playerId === hostId) tag = '房主'
    else if (!taken && this.mySeat === null) tag = '点击入座'
    else if (!taken && this.mySeat !== null) tag = '点击换座'
    tagEl.className = 'seat-tag'
    tagEl.textContent = tag
  }

  renderSeat(view, seat, hostId, toAct, showBets = true) {
    const taken = Boolean(seat.playerId)
    const status = !taken ? 'empty' : seat.index === this.mySeat ? 'mine' : 'taken'
    view.status = status
    view.chair.setStatus(status, this.hoveredSeat === seat.index)

    view.stackEl.textContent = taken ? formatChipValue(seat.stack ?? 0) : ''
    const lastAction = taken ? (seat.lastAction ?? '') : ''
    if (lastAction !== view.lastAction && this.handId !== undefined) {
      if (lastAction === '过牌') playSound('check')
      else if (lastAction === '盖牌' || lastAction === '弃牌') playSound('fold')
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
    // Title slot: showdown hand → last action → name when idle.
    const handLabel = this.showdownHandLabels.get(seat.index) || ''
    const inShowdown = this.showdownState?.stage === 'showdown'
    const title = handLabel || (inShowdown ? (taken ? seat.name : '空位') : lastAction || (taken ? seat.name : '空位'))
    const tone = handLabel || inShowdown ? '' : lastAction ? actionTone(lastAction) : ''
    view.nameEl.textContent = title
    view.nameEl.className = [
      'seat-name',
      tone,
      handLabel ? 'is-hand-type' : '',
      handLabel && this.isShowdownChipWinner(seat.index) ? 'is-showdown-winner' : '',
      !inShowdown && (lastAction || handLabel) ? 'is-status' : '',
    ]
      .filter(Boolean)
      .join(' ')
    // Status / 牌型 take the title row — hide bot icon + style (and other tags).
    this.renderSeatTag(view, seat, hostId, Boolean(lastAction || handLabel))
    if (view.actionEl) {
      view.actionEl.textContent = ''
      view.actionEl.className = 'seat-action'
    }
    const onClock = taken && seat.index === toAct
    const labFocus = view.element.classList.contains('is-lab-focus')
    const showdownFocus = this.showdownFocus === seat.index
    view.element.className = [
      'seat-label',
      `is-${status}`,
      taken && !seat.connected ? 'is-offline' : '',
      taken && seat.folded ? 'is-folded' : '',
      onClock ? 'is-turn' : '',
      onClock && this.turn?.phase === 'bank' ? 'is-bank' : '',
      labFocus ? 'is-lab-focus' : '',
      showdownFocus ? 'is-showdown-focus' : '',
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
    // Hold winnings off the rail until the showdown tour pays this seat.
    const pendingWin = this.showdownPendingWin.get(seat.index) || 0
    const nextStack = taken ? Math.max(0, (seat.stack ?? 0) - pendingWin) : 0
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

    if (!onClock) {
      view.element.style.removeProperty('--turn-left')
      view.element.classList.remove('is-turn-yellow', 'is-turn-orange', 'is-turn-red')
    }
    // Don't let this seat's nameplate sit in front of the camera we're using.
    view.label.visible = seat.index !== this.viewSeat()
    const baseY = this.seatLabelBaseY(view, taken)
    applyNameplatePosition(view.label, baseY, seat.index)
    applyHudHolePosition(view.hudHoles, baseY, seat.index)
    this.paintSeatHudHoles(view, seat)
  }

  seatLabelBaseY(view, taken) {
    if (!taken) return EMPTY_LABEL_HEIGHT
    const headY = view.avatar?.mesh?.position?.y
    return Number.isFinite(headY) ? headY : TAKEN_LABEL_FALLBACK
  }

  paintHudHolePip(el, code) {
    if (!el) return
    if (!code) {
      el.className = 'seat-hud-hole is-empty'
      el.style.removeProperty('background-image')
      return
    }
    if (code === HIDDEN_CARD) {
      el.className = 'seat-hud-hole is-back'
      el.style.backgroundImage = `url("${getCardHudBackUrl()}")`
      return
    }
    el.className = 'seat-hud-hole is-face'
    el.style.backgroundImage = `url("${getCardHudFaceUrl(code)}")`
  }

  paintBoardHudPip(el, code) {
    if (!el) return
    // Board pips may have inline opacity from the ordered showdown outro.
    // A reused face/back slot must start from its CSS opacity on the next street/hand.
    el.style.removeProperty('opacity')
    el.style.removeProperty('transition')
    el.style.removeProperty('animation')
    if (!code) {
      el.className = 'board-hud-card is-empty'
      el.style.removeProperty('background-image')
      delete el.dataset.code
      return
    }
    if (code === HIDDEN_CARD) {
      el.className = 'board-hud-card is-back'
      el.dataset.code = code
      el.style.backgroundImage = `url("${getCardHudBackUrl()}")`
      return
    }
    el.className = 'board-hud-card is-face'
    el.dataset.code = code
    el.style.backgroundImage = `url("${getCardHudFaceUrl(code)}")`
  }

  /**
   * Drop all board HUD 组牌 chrome (gold / kicker pulse / dim).
   * Rewrites className via paint so infinite CSS pulse cannot stick.
   */
  clearBoardHudHighlights() {
    for (let k = 0; k < this.boardHudSlots.length; k += 1) {
      const el = this.boardHudSlots[k]?.el
      if (!el) continue
      el.style.animation = 'none'
      el.style.removeProperty('opacity')
      el.style.removeProperty('transition')
      this.paintBoardHudPip(el, this.boardCardCodes[k] || null)
      el.style.removeProperty('animation')
    }
  }

  /** Focus gets gold on category cards; every other public card dims. */
  applyBoardHudHighlights(made) {
    const keys = made?.keyCards?.length ? new Set(made.keyCards) : null
    for (let k = 0; k < this.boardHudSlots.length; k += 1) {
      const el = this.boardHudSlots[k]?.el
      if (!el) continue
      el.classList.remove('is-win', 'is-hand', 'is-dim', 'is-kicker', 'is-reveal')
      el.style.animation = ''
      const code = this.boardCardCodes[k]
      if (!code || code === HIDDEN_CARD) continue
      el.classList.add(keys?.has(code) ? 'is-win' : 'is-dim')
    }
  }

  /** Board HUD only marks the active winner. A null focus restores all cards. */
  paintShowdownBoardHud() {
    if (!this.usesHudBoard()) return
    const focus = this.showdownFocus
    const focusMade = focus != null ? this.showdownHudMade.get(focus) : null
    const hasFocusMade = Boolean(focusMade?.cards?.length)

    if (hasFocusMade) this.applyBoardHudHighlights(focusMade)
    else this.clearBoardHudHighlights()
    this.cardHighlightsOn = hasFocusMade
  }

  /**
   * Mid-hand: own HUD only. Showdown tour (non-fold): seat order — HUD only after
   * the tour lands on that seat (including mySeat). Lab can force all via `showAllHudHoles`.
   */
  shouldShowSeatHudHoles(seat) {
    if (!seat?.playerId) return false
    const cards = seat.cards
    if (!Array.isArray(cards) || cards.length === 0) return false
    if (seat.index === this.viewSeat()) return false
    if (this.showAllHudHoles) return true
    if (seat.folded) return false
    const showdownTour =
      (this.stage === 'showdown' || this.showdownState) &&
      this.usesHudShowdown() &&
      !this.showdownState?.game?.result?.byFold
    if (showdownTour) {
      // Seat-order tour: wait until presentShowdownStop marks this seat.
      if (!this.hudShowdownRevealed.has(seat.index)) return false
      return cards.some((code) => code && code !== HIDDEN_CARD)
    }
    if (seat.index === this.mySeat) return true
    if (this.stage !== 'showdown' && !this.showdownState) return false
    if (!this.hudShowdownRevealed.has(seat.index)) return false
    return cards.some((code) => code && code !== HIDDEN_CARD)
  }

  paintSeatHudHoles(view, seat, { deferAppear = false } = {}) {
    if (!view?.hudHoles) return
    const cards = seat?.cards
    const show = this.shouldShowSeatHudHoles(seat)
    const wasVisible = view.hudHoles.visible
    view.hudHoles.visible = show
    view.hudHolesEl.classList.toggle(
      'is-showdown-focus',
      show && this.showdownFocus === seat.index,
    )
    if (!show) {
      this.clearHudHolesAppear(view)
      return
    }
    view.hudHolesEl.classList.toggle('is-folded', Boolean(seat.folded))
    for (let slot = 0; slot < 2; slot += 1) {
      this.paintHudHolePip(view.hudHoleEls[slot], cards[slot] ?? null)
    }
    this.applyHudHoleHighlights(view, seat)
    if (!wasVisible) {
      // Arm opacity:0 now; fade + felt toss kick together via kickShowdownHudReveal.
      if (deferAppear) this.armHudHolesAppear(view)
      else this.playHudHolesAppear(view)
    }
  }

  clearHudHolesAppear(view) {
    if (!view) return
    view._hudAppearPending = false
    if (view._hudAppearTimer) {
      clearTimeout(view._hudAppearTimer)
      view._hudAppearTimer = 0
    }
    const root = view.hudHolesEl
    if (!root) return
    root.style.transition = ''
    root.style.opacity = ''
    for (const el of view.hudHoleEls ?? []) {
      if (!el) continue
      el.style.transition = ''
      el.style.opacity = ''
    }
  }

  /** Pin HUD at opacity 0 and force DOM visible (CSS2D may still be display:none). */
  armHudHolesAppear(view) {
    const root = view?.hudHolesEl
    if (!root) return
    this.clearHudHolesAppear(view)
    view._hudAppearPending = true
    root.style.display = ''
    root.style.transition = 'none'
    root.style.opacity = '0'
    for (const el of view.hudHoleEls ?? []) {
      if (!el) continue
      el.style.transition = 'none'
      el.style.opacity = '0'
    }
  }

  /** Run the opacity fade immediately (caller already waited for a paint frame). */
  startHudHolesAppear(view, epoch = this.showdownTourEpoch) {
    if (epoch !== this.showdownTourEpoch) return
    const root = view?.hudHolesEl
    if (!root || !view.hudHoles?.visible) return
    view._hudAppearPending = false
    const folded = root.classList.contains('is-folded')
    const ms = `${HUD_HOLES_APPEAR_MS}ms`
    root.style.display = ''
    root.style.transition = `opacity ${ms} ease-out`
    root.style.opacity = folded ? '0.45' : '1'
    for (const el of view.hudHoleEls ?? []) {
      if (!el || el.classList.contains('is-empty')) {
        if (el) el.style.opacity = '0'
        continue
      }
      const final = el.classList.contains('is-dim') ? '0.28' : '1'
      el.style.transition = `opacity ${ms} ease-out`
      el.style.opacity = final
    }
    if (view._hudAppearTimer) clearTimeout(view._hudAppearTimer)
    view._hudAppearTimer = setTimeout(() => {
      view._hudAppearTimer = 0
      if (epoch !== this.showdownTourEpoch) return
      root.style.transition = ''
      root.style.opacity = ''
      for (const el of view.hudHoleEls ?? []) {
        if (!el) continue
        el.style.transition = ''
        el.style.opacity = ''
      }
    }, HUD_HOLES_APPEAR_MS + 40)
  }

  /**
   * Fade HUD holes from 0 → final opacity. Must run after CSS2D has un-hidden
   * the node (display:none would eat a CSS animation).
   */
  playHudHolesAppear(view) {
    const epoch = this.showdownTourEpoch
    this.armHudHolesAppear(view)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (epoch !== this.showdownTourEpoch) return
        this.startHudHolesAppear(view, epoch)
      })
    })
  }

  /**
   * Kick HUD fade-in (+ optional staggered felt toss).
   * Rest group: HUD peels together; 3D toss staggers by seat without extending tour length.
   * @param {number[]} seats
   * @param {{ staggerToss?: boolean }} [opts]
   */
  kickShowdownHudReveal(seats, { staggerToss = false } = {}) {
    const list = [...(seats ?? [])].sort((a, b) => a - b)
    const epoch = this.showdownTourEpoch
    const tossCount = list.filter((seat) => seat !== this.mySeat).length
    const tossStepMs =
      staggerToss && tossCount > 1
        ? Math.min(
            SHOWDOWN_REST_TOSS_STAGGER_MS,
            SHOWDOWN_REST_TOSS_STAGGER_MAX_MS / (tossCount - 1),
          )
        : 0
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (epoch !== this.showdownTourEpoch) return
        // HUD appear: everyone in this beat together.
        for (const seat of list) {
          const view = this.seatViews[seat]
          if (view?._hudAppearPending) this.startHudHolesAppear(view, epoch)
        }
        let tossIndex = 0
        for (const seat of list) {
          if (seat === this.mySeat) continue
          if (this.showdownTossedSeats.has(seat)) continue
          const delaySec = (tossStepMs * tossIndex) / 1000
          tossIndex += 1
          if (delaySec <= 0) {
            this.tossShowdownHolesForHud(seat)
            continue
          }
          this.addTween({
            kind: 'showdown-toss-delay',
            delay: delaySec,
            duration: 0.01,
            done: () => {
              if (epoch !== this.showdownTourEpoch) return
              if (this.showdownTossedSeats.has(seat)) return
              this.tossShowdownHolesForHud(seat)
            },
          })
        }
      })
    })
  }

  /**
   * Whether this seat won chips in the current showdown result.
   * Do NOT use `showdownPaidSeats` — Rest seats are also marked paid (0 chips)
   * for tour idempotency and must stay plain (摊牌.md Rest 素牌面).
   */
  isShowdownChipWinner(seatIndex) {
    const pending = this.showdownPendingWin.get(seatIndex) || 0
    if (pending > 0) return true
    const paidAmount = this.showdownPaidAmountBySeat?.get(seatIndex) || 0
    if (paidAmount > 0) return true
    const lineup = this.showdownState?.game?.result?.lineup
    if (Array.isArray(lineup) && lineup.length) {
      return lineup.some(
        (row) => row?.seat === seatIndex && (row.won || (Number(row.amount) || 0) > 0),
      )
    }
    for (const pot of this.showdownState?.game?.result?.pots ?? []) {
      if ((pot.winners ?? []).some((w) => w?.seat === seatIndex)) return true
    }
    return false
  }

  /** Focused winner gets gold on category cards; every other shown hole card dims. */
  applyHudHoleHighlights(view, seat) {
    for (const el of view.hudHoleEls ?? []) {
      if (!el) continue
      el.classList.remove('is-win', 'is-hand', 'is-dim', 'is-kicker')
      el.style.animation = ''
    }
    const focus = this.showdownFocus
    const made = focus == null ? null : this.showdownHudMade.get(focus)
    const keys = made?.keyCards?.length ? new Set(made.keyCards) : null
    if (!keys?.size) return

    for (let slot = 0; slot < 2; slot += 1) {
      const el = view.hudHoleEls?.[slot]
      if (!el) continue
      const code = seat.cards?.[slot]
      if (!code || code === HIDDEN_CARD || el.classList.contains('is-empty')) continue
      if (seat.index === focus && keys.has(code)) el.classList.add('is-win')
      else el.classList.add('is-dim')
    }
  }

  /**
   * Leave keep-seats alone; past revealed seats snap appear tweens and drop to
   * static winner gold (or plain rest faces) via applyHudHoleHighlights.
   */
  settleRevealedShowdownHudHoles(keepSeats = []) {
    const keep = new Set(keepSeats)
    for (const seat of this.hudShowdownRevealed) {
      if (keep.has(seat)) continue
      const view = this.seatViews[seat]
      if (!view) continue
      this.clearHudHolesAppear(view)
      view.hudHolesEl?.classList.remove('is-showdown-focus')
      const seatState = this.showdownState?.seats?.[seat]
      if (seatState) {
        this.applyHudHoleHighlights(view, seatState)
      } else {
        for (const el of view.hudHoleEls ?? []) {
          if (!el) continue
          el.classList.remove('is-win', 'is-hand', 'is-dim', 'is-kicker')
          el.style.animation = 'none'
        }
      }
      // Remove stale kicker animation. Dim stays during a winner focus and clears at reset.
      for (const el of view.hudHoleEls ?? []) {
        if (!el) continue
        el.classList.remove('is-kicker')
        if (this.showdownFocus == null) el.classList.remove('is-dim')
        if (el.classList.contains('is-win') || el.classList.contains('is-hand')) {
          el.style.animation = 'none'
        }
      }
    }
  }

  clearHudHoleHighlights() {
    for (const view of this.seatViews) {
      for (const el of view.hudHoleEls ?? []) {
        el?.classList.remove('is-win', 'is-hand', 'is-dim', 'is-kicker')
      }
    }
  }

  /** Update nameplate chrome when the tour steps without a full setState. */
  refreshShowdownSeatChrome() {
    for (let index = 0; index < this.seatViews.length; index += 1) {
      const view = this.seatViews[index]
      if (!view?.element) continue
      view.element.classList.toggle('is-showdown-focus', this.showdownFocus === index)
      view.chair?.setShowdownWinner?.(this.showdownFocus === index)
      const handLabel = this.showdownHandLabels.get(index)
      if (!handLabel) continue
      view.nameEl.textContent = handLabel
      view.nameEl.className = [
        'seat-name is-status is-hand-type',
        this.isShowdownChipWinner(index) ? 'is-showdown-winner' : '',
      ].filter(Boolean).join(' ')
      // Same as renderSeat: 牌型 replaces the title — clear bot icon / style.
      if (view.tagEl) {
        view.tagEl.textContent = ''
        view.tagEl.className = 'seat-tag'
      }
    }
  }

  /** Strip showdown yellow / 牌型 off every nameplate immediately (DOM + maps). */
  resetShowdownNameplateChrome() {
    this.showdownFocus = null
    this.showdownHandLabels.clear()
    this.showdownHudMade.clear()
    for (const view of this.seatViews) {
      if (!view?.element) continue
      view.element.classList.remove('is-showdown-focus')
      view.chair?.setShowdownWinner?.(false)
      if (view.nameEl?.classList.contains('is-hand-type')) {
        view.nameEl.className = 'seat-name'
      }
      view.hudHolesEl?.classList.remove('is-showdown-focus')
    }
    this.clearHudHoleHighlights()
  }

  syncAllHudHoles(seats, opts) {
    for (const seat of seats ?? []) {
      const view = this.seatViews[seat.index]
      if (!view) continue
      this.paintSeatHudHoles(view, seat, opts)
    }
  }

  syncHudHolesFromShowdown(opts) {
    const seats = this.showdownState?.seats
    if (seats) this.syncAllHudHoles(seats, opts)
  }

  /** Re-apply chair-local nameplate offsets (lab live edit / JSON import). */
  refreshNameplateOffsets() {
    for (let index = 0; index < this.seatViews.length; index += 1) {
      const view = this.seatViews[index]
      if (!view?.label) continue
      const taken = Boolean(view.avatar?.characterId)
      const baseY = this.seatLabelBaseY(view, taken)
      applyNameplatePosition(view.label, baseY, index)
    }
  }

  /** Re-apply chair-local HUD hole offsets (lab live edit / JSON import). */
  refreshHudHoleOffsets() {
    for (let index = 0; index < this.seatViews.length; index += 1) {
      const view = this.seatViews[index]
      if (!view?.hudHoles) continue
      const taken = Boolean(view.avatar?.characterId)
      applyHudHolePosition(view.hudHoles, this.seatLabelBaseY(view, taken), index)
    }
  }

  /** Highlight one seat nameplate in the nameplate lab (or clear with null). */
  setNameplateLabFocus(seatIndex) {
    for (let index = 0; index < this.seatViews.length; index += 1) {
      const view = this.seatViews[index]
      if (!view?.element) continue
      view.element.classList.toggle('is-lab-focus', index === seatIndex)
    }
  }

  /** Highlight HUD hole pair in the hud-hole lab (or clear with null). */
  setHudHoleLabFocus(seatIndex) {
    for (let index = 0; index < this.seatViews.length; index += 1) {
      const view = this.seatViews[index]
      if (!view?.hudHolesEl) continue
      view.hudHolesEl.classList.toggle('is-lab-focus', index === seatIndex)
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

  /** Snap (no fly) to the locked public overview. */
  snapToOverview() {
    const pose = this.overviewPose(this.liveSeats)
    this.cameraGoal = null
    this.dealCamera = false
    this.dealCameraHoldUntil = 0
    this.seatPose = null
    this.camera.position.copy(pose.position)
    this.controls.target.copy(pose.target)
    this.camera.lookAt(pose.target)
    this.setOverviewControls()
  }

  aimCamera() {
    if (this.cameraTune || this.overviewTune) return
    this.dealCamera = false
    const seat = this.viewSeat()
    if (seat === null) {
      if (LOCK_PUBLIC_VIEW) {
        this.snapToOverview()
        return
      }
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
    // Key soft-follow by the actual look seat so mid-bank actors (UI 4/6) get a
    // fresh yaw; bank-only keys used to skip updates when the actor moved within-side.
    const regionKey = holding
      ? `${handId}:holes`
      : touring
        ? `${handId}:showdown:${this.showdownFocus}`
        : blindBank
          ? `${handId}:${dealerBlindActive(view, lookSeat) ? 'dealer-blind' : lookSeat === null ? 'none' : tableSide(lookSeat) ?? 'own'}`
          : `${handId}:${lookSeat === null ? 'none' : lookSeat}`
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
    if (this.cameraTune || this.overviewTune) return
    // Shared overview stays put — dealing reads fine from the public angle.
    if (this.usesSharedPublicView()) return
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
    // Locked shared view: no orbit / zoom / pan for anyone.
    if (LOCK_PUBLIC_VIEW) this.controls.enabled = false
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

  /** Wider orbit while picking a shared bird's-eye. */
  setOverviewTuneControls() {
    this.controls.enablePan = true
    this.controls.enableZoom = true
    this.controls.screenSpacePanning = true
    this.controls.minDistance = 1.5
    this.controls.maxDistance = 12
    this.controls.minPolarAngle = 0.05
    this.controls.maxPolarAngle = 1.55
  }

  /**
   * Free-orbit the shared public bird's-eye; copy JSON back to hardcode `OVERVIEW`.
   * Stays on overview (does not enter seat POV). Disabled while `LOCK_PUBLIC_VIEW`.
   */
  setOverviewTune(on) {
    if (LOCK_PUBLIC_VIEW) {
      this.overviewTune = false
      this.snapToOverview()
      return false
    }
    if (on && this.cameraTune) this.setCameraTune(false)
    this.overviewTune = Boolean(on)
    this.cameraGoal = null
    this.dealCamera = false
    this.dealCameraHoldUntil = 0
    this.seatPose = null
    this.look = { yaw: 0, pitch: 0, zoom: 0 }
    this.lookGoal = { yaw: 0, pitch: 0, zoom: 0 }
    if (!this.overviewTune) {
      // Keep whatever was last applied / saved.
      this.setOverviewControls()
      this.aimCamera()
      return true
    }
    this.camera.position.copy(this.overviewEye)
    this.controls.target.copy(this.overviewTarget)
    this.camera.lookAt(this.controls.target)
    this.setOverviewTuneControls()
    this.controls.enabled = true
    this.controls.update()
    return true
  }

  describeOverviewTune() {
    const eye = this.camera.position
    const target = this.controls.target
    return {
      eye: [round3(eye.x), round3(eye.y), round3(eye.z)],
      target: [round3(target.x), round3(target.y), round3(target.z)],
      eyeY: round3(eye.y),
      lookY: round3(target.y),
      distance: round3(eye.distanceTo(target)),
    }
  }

  /** Nudge while overview-tuning: eyeY / lookY / dolly (toward target). */
  nudgeOverviewTune(delta = {}) {
    if (!this.overviewTune) return null
    const eye = this.camera.position
    const target = this.controls.target
    if (delta.eyeY) eye.y += delta.eyeY
    if (delta.lookY) target.y += delta.lookY
    if (delta.dolly) {
      const dir = target.clone().sub(eye)
      const dist = Math.max(dir.length(), 0.2)
      dir.multiplyScalar(1 / dist)
      // +dolly = move closer to target
      const next = THREE.MathUtils.clamp(dist - delta.dolly, 1.2, 12)
      eye.copy(target).addScaledVector(dir, -next)
    }
    eye.y = THREE.MathUtils.clamp(eye.y, 0.8, 8)
    target.y = THREE.MathUtils.clamp(target.y, TABLE.height - 0.1, 2.8)
    this.controls.update()
    return this.describeOverviewTune()
  }

  /** Bake the live lens into the shared overview and persist locally. */
  saveOverviewTune() {
    const shot = this.describeOverviewTune()
    this.overviewEye.set(...shot.eye)
    this.overviewTarget.set(...shot.target)
    saveOverviewCamera({ eye: shot.eye, target: shot.target })
    return shot
  }

  resetOverviewTune() {
    this.overviewEye.copy(OVERVIEW.position)
    this.overviewTarget.copy(OVERVIEW.target)
    saveOverviewCamera({
      eye: [round3(OVERVIEW.position.x), round3(OVERVIEW.position.y), round3(OVERVIEW.position.z)],
      target: [round3(OVERVIEW.target.x), round3(OVERVIEW.target.y), round3(OVERVIEW.target.z)],
    })
    if (this.overviewTune) {
      this.camera.position.copy(this.overviewEye)
      this.controls.target.copy(this.overviewTarget)
      this.camera.lookAt(this.controls.target)
      this.controls.update()
    } else {
      this.aimCamera()
    }
    return this.describeOverviewTune()
  }

  exportOverviewTune() {
    return JSON.stringify(
      {
        eye: [
          round3(this.overviewEye.x),
          round3(this.overviewEye.y),
          round3(this.overviewEye.z),
        ],
        target: [
          round3(this.overviewTarget.x),
          round3(this.overviewTarget.y),
          round3(this.overviewTarget.z),
        ],
      },
      null,
      2,
    )
  }

  /** Free-orbit the current seat camera so you can pick a best pose, then copy JSON. */
  setCameraTune(on) {
    const seat = this.identitySeat()
    if (on && seat === null) return false
    if (on && this.overviewTune) this.setOverviewTune(false)
    this.cameraTune = Boolean(on)
    if (!this.cameraTune) {
      this.setOverviewControls()
      this.syncViewSeatFigures()
      this.syncBoardViewStyle()
      this.aimCamera()
      return true
    }
    this.syncViewSeatFigures()
    this.syncBoardViewStyle()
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
   * Public / spectator framing.
   * Shared mode: fixed bird's-eye for every client (no live-seat drift).
   * Otherwise: board + dealer + live players (equal weight — no actor chase),
   * camera on the near rail (+Z), opposite the dealer (−Z).
   */
  overviewPose(liveSeats = []) {
    if (SHARED_PUBLIC_VIEW) {
      return {
        position: this.overviewEye.clone(),
        target: this.overviewTarget.clone(),
      }
    }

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
    if (this.overviewTune) {
      this.camera.position.copy(this.overviewEye)
      this.controls.target.copy(this.overviewTarget)
      this.camera.lookAt(this.controls.target)
      this.controls.update()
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
      if (LOCK_PUBLIC_VIEW) {
        this.snapToOverview()
        return
      }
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
    if (this.overviewTune) {
      if (event.shiftKey || event.altKey) {
        event.preventDefault()
        const step = event.deltaY > 0 ? -0.05 : 0.05
        if (event.altKey) this.nudgeOverviewTune({ lookY: step })
        else this.nudgeOverviewTune({ eyeY: step })
      }
      return
    }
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

  /**
   * Flat apron hole pose (no first-person tilt). Used for other seats always,
   * and for everyone during locked-overview showdown so cards don’t edge-on vanish.
   */
  feltHolePlacement(seat, slot) {
    const layout = getSeatLayout(seat, CARD_Y)
    const yaw = layout.holeYaw ?? layout.yaw
    const position = layout.hole.clone()
    const boost = this.mobileCardBoost(seat === this.mySeat)
    const scale = 1 * boost
    const spread = (slot - 0.5) * CARD_SIZE.width * scale * 0.98
    position.addScaledVector(layout.tangent, spread)
    return { position, yaw, tilt: 0, scale }
  }

  /** Hole cards sit in this seat’s own apron; mine use flat or resting pose. */
  holePlacement(seat, slot) {
    const mine = seat === this.mySeat
    if (mine) {
      const layout = getMyHoleLayout(seat, CARD_Y)
      return this.myHolePose === 'flat'
        ? this.myHoleFlatPlacement(layout, slot)
        : this.myHoleRestPlacement(layout, slot)
    }
    return this.feltHolePlacement(seat, slot)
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

  /** Shared overview: flat board, one scale for everyone. */
  boardViewStyle(_seat = this.viewSeat()) {
    const boost = this.mobileCardBoost(true)
    return { scale: BOARD_SCALE * boost, tilt: 0 }
  }

  /** Metres of world space covered by one CSS pixel at `worldPoint`. */
  worldMetersPerPixelAt(worldPoint) {
    const h = this.renderer?.domElement?.clientHeight || window.innerHeight || 800
    const dist = Math.max(0.2, this.camera.position.distanceTo(worldPoint))
    const vFov = THREE.MathUtils.degToRad(this.camera.fov)
    return (2 * Math.tan(vFov / 2) * dist) / Math.max(h, 1)
  }

  /**
   * Felt deal targets that line up with the CSS2D board strip (fixed px size).
   * Slots are spaced along camera-right on the table plane so they match flex layout.
   */
  hudMatchedBoardPlacement(k) {
    const group = this.boardGroup
    // Match deal targets to the nudged CSS2D strip (not bare board origin).
    const origin = group.localToWorld(
      new THREE.Vector3(BOARD_HUD_LOCAL.x, BOARD_HUD_LOCAL.y, BOARD_HUD_LOCAL.z),
    )
    const mpp = this.worldMetersPerPixelAt(origin)
    const cardPx = isMobileTableView() ? BOARD_HUD_CARD_PX_MOBILE : BOARD_HUD_CARD_PX
    const gapPx = isMobileTableView() ? BOARD_HUD_GAP_PX_MOBILE : BOARD_HUD_GAP_PX
    const spacingWorld = (cardPx + gapPx) * mpp
    const cardWorldW = cardPx * mpp

    // CSS2D strip is always screen-horizontal; project camera right onto the felt.
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0)
    right.y = 0
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0)
    else right.normalize()

    const world = origin.clone().addScaledVector(right, (k - 2) * spacingWorld)
    const local = group.worldToLocal(world)
    local.y = 0
    const groupScale = Math.max(group.scale.x || this.boardScale || BOARD_SCALE, 0.001)
    const scale = cardWorldW / (CARD_SIZE.width * groupScale)
    return { position: local, yaw: 0, tilt: 0, scale }
  }

  /** Nudge a board-local point toward the dealer bay (world −Z), HUD unaffected. */
  nudgeBoardFeltTowardDealer(localPos) {
    if (!BOARD_FELT_TOWARD_DEALER || !this.boardGroup) return localPos
    const world = this.boardGroup.localToWorld(localPos.clone())
    world.z -= BOARD_FELT_TOWARD_DEALER
    return this.boardGroup.worldToLocal(world)
  }

  /** Flat on the felt — HUD mode matches strip; otherwise painted wireframes. */
  boardPlacement(k) {
    if (this.usesHudBoard()) {
      const placement = this.hudMatchedBoardPlacement(k)
      placement.position = this.nudgeBoardFeltTowardDealer(placement.position)
      return placement
    }
    return {
      position: this.nudgeBoardFeltTowardDealer(
        new THREE.Vector3((k - 2) * BOARD_SPACING, 0, 0),
      ),
      yaw: 0,
      tilt: 0,
    }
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
    if (this.usesHudBoard()) {
      this.applyBoardHudHighlights(
        { cards: [...handCodes], keyCards: [...keyCodes] },
        true,
      )
    } else {
      for (const card of this.boardCards) {
        const code = card.userData.code
        if (keyCodes.has(code)) setCardHighlight(card, 'win')
        else if (handCodes.has(code)) setCardHighlight(card, 'hand')
        else setCardHighlight(card, 'dim')
      }
    }
    // Keep the felt hole cards plain; category highlights belong to the HUD holes.
    for (const card of this.holeCards.values()) setCardHighlight(card, null)
  }

  /** Open showdown hands (reached the end) — everyone who should show HUD. */
  collectOpenShowdownSeats(state) {
    const fallback = []
    for (const seat of state?.seats ?? []) {
      if (!seat?.playerId || seat.folded || seat.inHand === false) continue
      const cards = seat.cards ?? []
      if (cards.some((code) => code && code !== HIDDEN_CARD)) fallback.push(seat.index)
    }
    return collectOpenSeatsFromResult(state?.game?.result, fallback)
  }

  /** Seats that receive chips this showdown (solo winner or chop shares), seat order. */
  collectShowdownChipWinnerSeats(state) {
    return collectChipWinnerSeats(state?.game?.result, this.showdownPendingWin)
  }

  /**
   * HUD tour stops via shared/showdownTour (winner interact → rest group).
   * Side pots: amounts summed per seat; one reveal stop per seat (no per-pot segment).
   * @returns {{ seats: number[], boardInteract: boolean }[]}
   */
  collectShowdownStops(state) {
    if (!state || state.game?.result?.byFold) return []
    const open = this.collectOpenShowdownSeats(state)
    if (!open.length) return []
    const winners = this.collectShowdownChipWinnerSeats(state)
    const board = this.showdownBoardCodes(state)
    const handRanks = new Map()
    for (const seat of open) {
      const holes = [0, 1].map((slot) => state.seats?.[seat]?.cards?.[slot]).filter((code) => code && code !== HIDDEN_CARD)
      if (holes.length && board.length) {
        handRanks.set(seat, bestHand([...holes, ...board], state.game?.deckMode).score)
      }
    }
    if (!this.usesHudShowdown()) {
      if (winners.length) return winners.map((seat) => ({ seats: [seat], boardInteract: true }))
      return open.map((seat) => ({ seats: [seat], boardInteract: true }))
    }
    return buildHudShowdownStops({
      byFold: false,
      openSeats: open,
      winnerSeats: winners,
      handRanks,
    })
  }

  showdownStopKeyOf(stop) {
    return showdownStopKeyOf(stop)
  }

  flattenShowdownStopSeats(stops) {
    return flattenShowdownStopSeats(stops)
  }

  /** Whether this seat’s win is a multi-way pot share (for 「平分」 copy). */
  seatSplitsShowdownPot(state, seat) {
    for (const pot of state?.game?.result?.pots ?? []) {
      const winners = pot?.winners ?? []
      if (winners.length < 2) continue
      if (winners.some((w) => w?.seat === seat)) return true
    }
    const lineupWon = (state?.game?.result?.lineup ?? []).filter((row) => row?.won)
    return lineupWon.length >= 2 && lineupWon.some((row) => row?.seat === seat)
  }

  captionForShowdownSeat(state, seat, made, holes, board) {
    if (made) {
      return formatShowdownHandLabel(made, {
        board,
        split: this.seatSplitsShowdownPot(state, seat),
      })
    }
    return (
      state?.game?.result?.lineup?.find((row) => row?.seat === seat)?.handName ||
      state?.game?.result?.hands?.[seat] ||
      state?.game?.result?.hands?.[String(seat)] ||
      ''
    )
  }

  /** Reveal every open hand together in its ordinary state before the winner tour. */
  revealAllShowdownParticipantHuds(state) {
    const open = this.collectOpenShowdownSeats(state)
    const winners = new Set(collectChipWinnerSeats(state?.game?.result, this.showdownPendingWin))
    this.showdownHandLabels.clear()
    for (const seat of open) {
      this.hudShowdownRevealed.add(seat)
      // Losing hands also get their own evaluated nameplate during the shared reveal.
      // Paid winners keep their nickname until their sequential spotlight.
      if (winners.has(seat)) continue
      const seatState = state?.seats?.[seat]
      const holes = (seatState?.cards ?? []).filter((code) => code && code !== HIDDEN_CARD)
      const board = this.showdownBoardCodes(state)
      const made = holes.length && board.length ? bestHand([...holes, ...board], state.game?.deckMode) : null
      const caption = this.captionForShowdownSeat(state, seat, made, holes, board)
      if (caption) this.showdownHandLabels.set(seat, caption)
    }
    this.showdownHudMade.clear()
    this.refreshShowdownSeatChrome()
    if (this.usesHudShowdown()) {
      // Arm all HUDs at opacity 0, then reveal every hand on the same frame.
      this.syncHudHolesFromShowdown({ deferAppear: true })
      this.kickShowdownHudReveal(open)
    } else {
      // The felt view lays out every showdown hand normally before adding focus marks.
      this.layoutShowdownHoles()
    }
  }

  hideShowdownBanner() {
    if (!this.showdownBanner) return
    this.showdownBanner.classList.remove('is-on')
    this.showdownBanner.hidden = true
  }

  showShowdownWinnerBanner(made) {
    if (!this.showdownBanner) return
    const handEl = this.showdownBanner.querySelector('.showdown-banner-hand')
    if (handEl) {
      handEl.textContent = made?.name || ''
      handEl.hidden = !made?.name
    }
    this.showdownBanner.classList.remove('is-on')
    this.showdownBanner.hidden = false
    void this.showdownBanner.offsetWidth
    this.showdownBanner.classList.add('is-on')
  }

  endShowdownTour() {
    const active =
      this.showdownFocus != null ||
      this.boardDetached ||
      this.showdownHold ||
      this.showdownTourDone ||
      this.showdownHolesLaid ||
      this.showdownHandLabels.size > 0 ||
      this.hudShowdownRevealed.size > 0 ||
      this.showdownTossedSeats.size > 0 ||
      this.showdownPendingWin.size > 0
    this.showdownTourDone = false
    this.showdownTourEndedAt = 0
    // Always scrub nameplate chrome — early-return used to leave yellow / 牌型 on DOM.
    this.resetShowdownNameplateChrome()
    this.hudShowdownRevealed.clear()
    this.showdownTossedSeats.clear()
    this.flushRemainingShowdownPayouts()
    this.clearShowdownPayoutTracking()
    // Always drop tour scheduling — stale start/key made replays skip presentShowdownStop.
    this.bumpShowdownTourEpoch()
    this.showdownTourStart = 0
    this.showdownStops = []
    this.showdownStopKey = ''
    this.showdownFocusStopKey = ''
    this.showdownOutroStart = 0
    this.showdownOutroStage = 0
    this.showdownTourHoldUntil = 0
    for (const view of this.seatViews) this.clearHudHolesAppear(view)
    if (!active) {
      this.hideShowdownBanner()
      return
    }
    this.showdownHold = false
    this.showdownPose = null
    this.showdownFadeReady = false
    this.showdownPendingFade = null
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
    this.flushRemainingShowdownPayouts()
    this.hideShowdownBanner()
  }

  neutralizeShowdownFocus({ keepLabels = false } = {}) {
    this.showdownFocus = null
    if (!keepLabels) this.showdownHandLabels.clear()
    this.showdownHudMade.clear()
    this.showdownPendingFade = null
    this.showdownFadeReady = false
    this.hideShowdownBanner()
    this.clearCardHighlights({ force: true })
    this.restoreShowdownHoles()
    if (this.boardDetached) this.restoreBoardHome()
    for (const view of this.seatViews) {
      view?.element?.classList.remove('is-showdown-focus')
      view?.chair?.setShowdownWinner?.(false)
      view?.hudHolesEl?.classList.remove('is-showdown-focus')
    }
    const state = this.showdownState
    for (const seat of state?.seats ?? []) {
      const view = this.seatViews[seat.index]
      if (!view) continue
      this.renderSeat(view, seat, state.hostId, state.game?.toAct ?? null, false)
    }
    this.syncAllHudHoles(this.showdownState?.seats)
  }

  beginShowdownOutro() {
    if (this.showdownOutroStart) return
    this.showdownOutroStart = performance.now()
    this.showdownOutroStage = 0
    this.neutralizeShowdownFocus()
  }

  fadeShowdownMesh(card, durationMs) {
    if (!card?.visible) return
    const from = card.userData.front?.material?.opacity ?? 1
    this.tweens = this.tweens.filter((tween) => tween.target !== card)
    this.addTween({
      target: card,
      kind: 'showdown-card-fade',
      duration: durationMs / 1000,
      update: (t) => setCardOpacity(card, from * (1 - easeInOutCubic(t))),
      done: () => {
        setCardOpacity(card, 0)
        card.visible = false
      },
    })
  }

  /** Ordered outro: restore, fade all exposed holes, then fade the community cards. */
  advanceShowdownOutro(elapsedMs) {
    const holesEnd = SHOWDOWN_OUTRO_NEUTRAL_MS + SHOWDOWN_OUTRO_HOLES_MS
    if (this.showdownOutroStage === 0 && elapsedMs >= SHOWDOWN_OUTRO_NEUTRAL_MS) {
      this.showdownOutroStage = 1
      for (const seat of this.hudShowdownRevealed) {
        const view = this.seatViews[seat]
        const root = view?.hudHolesEl
        if (!root) continue
        root.style.transition = `opacity ${SHOWDOWN_OUTRO_HOLES_MS}ms ease-out`
        root.style.opacity = '0'
        for (const el of view.hudHoleEls ?? []) {
          if (el) el.style.transition = `opacity ${SHOWDOWN_OUTRO_HOLES_MS}ms ease-out`
        }
      }
      for (const card of this.holeCards.values()) this.fadeShowdownMesh(card, SHOWDOWN_OUTRO_HOLES_MS)
      for (const card of this.muckPile) this.fadeShowdownMesh(card, SHOWDOWN_OUTRO_HOLES_MS)
    }
    if (this.showdownOutroStage === 1 && elapsedMs >= holesEnd) {
      this.showdownOutroStage = 2
      this.hudShowdownRevealed.clear()
      this.refreshShowdownSeatChrome()
      this.syncAllHudHoles(this.showdownState?.seats)
      for (const slot of this.boardHudSlots) {
        const el = slot?.el
        if (!el) continue
        el.style.transition = `opacity ${SHOWDOWN_OUTRO_BOARD_MS}ms ease-out`
        el.style.opacity = '0'
      }
      for (const card of this.boardCards) this.fadeShowdownMesh(card, SHOWDOWN_OUTRO_BOARD_MS)
    }
    if (this.showdownOutroStage === 2 && elapsedMs >= SHOWDOWN_OUTRO_TOTAL_MS) {
      this.showdownOutroStage = 3
      for (const card of [...this.holeCards.values(), ...this.muckPile, ...this.boardCards]) {
        card.visible = false
      }
      if (this.boardHudStrip) this.boardHudStrip.visible = false
    }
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
    if (!this.showdownOutroStart) this.beginShowdownOutro()
    this.advanceShowdownOutro(performance.now() - this.showdownOutroStart)
    if (this.showdownOutroStage < 3) return
    this.showdownTourDone = true
    this.showdownTourEndedAt = performance.now()
    this.flushRemainingShowdownPayouts()
    this.showdownFocusStopKey = ''
    this.showdownHold = false
    this.showdownPose = null
    this.cameraGoal = null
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
    // Shared public view: stay on overview; banner/highlights still tour seats.
    if (SHARED_PUBLIC_VIEW && !this.showdownDirector) {
      this.showdownHold = false
      this.showdownPose = null
      this.showdownFadeReady = false
      this.finishShowdownArrival()
      return
    }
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

  /** Director / legacy: one seat with board interact. */
  presentShowdownStop(seat) {
    this.presentShowdownTourStop({ seats: [seat], boardInteract: true })
  }

  /**
   * One tour beat: chip-winner(s) get HUD↔board 组牌; rest-group only peels HUD (no board gold).
   * @param {{ seats: number[], boardInteract: boolean }} stop
   */
  presentShowdownTourStop(stop) {
    const state = this.showdownState
    const seats = [...(stop?.seats ?? [])]
    const boardInteract = Boolean(stop.boardInteract)
    const board = this.showdownBoardCodes(state)
    const priorLabels = new Map(this.showdownHandLabels)
    this.showdownHandLabels.clear()
    this.showdownHudMade.clear()
    // Focus one paid seat at a time; the rest beat starts the ordered cleanup.
    this.showdownFocus = boardInteract && seats.length === 1 ? seats[0] : null

    if (!boardInteract) {
      this.refreshShowdownSeatChrome()
      this.beginShowdownOutro()
      return
    }
    if (!seats.length) return

    const madeBySeat = new Map()
    const winnerSeats = new Set(collectChipWinnerSeats(state?.game?.result, this.showdownPendingWin))
    // Keep non-winner classifications visible throughout every winner's turn.
    for (const candidate of this.collectOpenShowdownSeats(state)) {
      if (winnerSeats.has(candidate) && !priorLabels.has(candidate)) continue
      const candidateState = state?.seats?.[candidate]
      const candidateHoles = (candidateState?.cards ?? []).filter(
        (code) => code && code !== HIDDEN_CARD,
      )
      const candidateMade = candidateHoles.length && board.length
        ? bestHand([...candidateHoles, ...board], state?.game?.deckMode)
        : null
      const candidateCaption = this.captionForShowdownSeat(
        state,
        candidate,
        candidateMade,
        candidateHoles,
        board,
      )
      if (candidateCaption) this.showdownHandLabels.set(candidate, candidateCaption)
    }
    for (const seat of seats) {
      const seatState = state?.seats?.[seat]
      const holes = [0, 1]
        .map(
          (slot) =>
            seatState?.cards?.[slot] ?? this.holeCards.get(`${seat}-${slot}`)?.userData.code,
        )
        .filter((code) => code && code !== HIDDEN_CARD)
      const made = holes.length && board.length ? bestHand([...holes, ...board], state?.game?.deckMode) : null
      if (made) madeBySeat.set(seat, made)
      const caption = this.captionForShowdownSeat(state, seat, made, holes, board)
      if (caption) this.showdownHandLabels.set(seat, caption)
      this.hudShowdownRevealed.add(seat)
      if (made) this.showdownHudMade.set(seat, made)
      // Pay as the beat lands — winners get chips, others shake.
      this.payoutShowdownSeat(seat)
    }
    this.refreshShowdownSeatChrome()
    if (boardInteract && seats.length === 1) {
      if (this.showdownDirector) this.hideShowdownBanner()
      else this.showShowdownWinnerBanner(madeBySeat.get(seats[0]) ?? null)
    }

    if (this.usesHudShowdown()) {
      if (this.boardDetached) this.restoreBoardHome()
      // Past winners → static gold; rest plain. Active beat seats keep focus painting.
      if (boardInteract && seats.length === 1) {
        // Past winners → static; current Focus keeps dynamic board+hole paint.
        this.settleRevealedShowdownHudHoles(seats)
        this.syncHudHolesFromShowdown({ deferAppear: true })
        const seat = seats[0]
        const made = madeBySeat.get(seat) ?? null
        this.showdownPendingFade = made ? { seat, five: made.cards, keys: made.keyCards } : null
        this.highlightShowdownSeat(seat, made, true)
        this.showdownFadeReady = Boolean(made)
        this.kickShowdownHudReveal(seats, { staggerToss: false })
      } else {
        // Rest: Focus null ends dynamic only — keep Interact winners' full-five
        // static gold on holes AND board (do not clearBoardHudHighlights).
        this.showdownPendingFade = null
        this.showdownFadeReady = false
        for (const card of this.boardCards) setCardHighlight(card, null)
        for (const card of this.holeCards.values()) setCardHighlight(card, null)
        this.settleRevealedShowdownHudHoles(seats)
        this.syncHudHolesFromShowdown({ deferAppear: true })
        this.stripRestShowdownHudEffects(seats)
        this.stripShowdownDynamicPulse()
        this.paintShowdownBoardHud()
        this.kickShowdownHudReveal(seats, { staggerToss: true })
      }
      return
    }

    this.syncHudHolesFromShowdown()
    const seat = seats[0]
    const made = madeBySeat.get(seat) ?? null
    const name = state?.seats?.[seat]?.name || `${seat + 1} 号`
    if (this.showdownDirector) this.hideShowdownBanner()
    this.showdownPendingFade = made ? { seat, five: made.cards, keys: made.keyCards } : null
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

  /**
   * Felt hole cards toss face-up into the muck while HUD fades in (same kick).
   * Own seat keeps apron cards (already known); HUD still waits for this tour stop.
   */
  tossShowdownHolesForHud(seat, onDone) {
    this.showdownTossedSeats.add(seat)
    if (seat === this.mySeat) {
      onDone?.()
      return
    }

    const seatCards = this.showdownState?.seats?.[seat]?.cards ?? []
    const batch = []
    for (let slot = 0; slot < 2; slot += 1) {
      const key = `${seat}-${slot}`
      const card = this.holeCards.get(key)
      if (!card) continue
      const code = seatCards[slot] ?? card.userData.code
      this.tweens = this.tweens.filter(
        (tween) => tween.target !== card && tween.kind !== 'showdown-face-hold',
      )
      if (!this.scene.children.includes(card)) this.scene.add(card)
      // Showdown toss: face up onto the felt (fold muck stays back-up elsewhere).
      if (code && code !== HIDDEN_CARD) {
        card.userData.code = code
        setCardFace(card, code)
        card.userData.faceUp = true
        card.userData.flip.rotation.z = 0
      }
      clearPeekFlipPivot(card)
      card.visible = true
      setCardOpacity(card, 1)
      batch.push({ key, card })
    }
    if (!batch.length) {
      onDone?.()
      return
    }

    for (const { key, card } of batch) {
      this.holeCards.delete(key)
      this.tweens = this.tweens.filter((tween) => tween.target !== card)
      if (!card.userData.landed) {
        this.parkMuckCard(card, seat, { faceUp: true })
        continue
      }

      const from = card.position.clone()
      const fromYaw = card.rotation.y
      const fromTilt = card.rotation.x
      const fromScale = card.scale.x
      const fromOpacity = card.userData.front?.material?.opacity ?? 1
      const goal = this.muckSlot(card, seat)

      this.addTween({
        target: card,
        kind: 'showdown-toss',
        duration: MUCK_DURATION,
        update: (t) => {
          const eased = easeInOutCubic(t)
          card.position.lerpVectors(from, goal.position, eased)
          card.position.y += Math.sin(Math.PI * t) * 0.1
          card.rotation.x = fromTilt * (1 - eased)
          card.rotation.y = fromYaw + shortestAngle(fromYaw, goal.yaw) * eased
          card.userData.flip.rotation.z = 0
          card.scale.setScalar(THREE.MathUtils.lerp(fromScale, 1, eased))
          setCardOpacity(card, THREE.MathUtils.lerp(fromOpacity, MUCK_OPACITY, eased))
        },
        done: () => this.parkMuckCard(card, seat, { faceUp: true }),
      })
    }
    onDone?.()
  }

  /** Lay every shown pair on its own apron for the showdown read (seat-POV / director). */
  layoutShowdownHoles() {
    if (this.usesHudShowdown()) return
    if (this.showdownHolesLaid) return
    const seats = this.flattenShowdownStopSeats(this.collectShowdownStops(this.showdownState))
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
        card.visible = true
        setCardOpacity(card, 1)
        clearPeekFlipPivot(card)
        this.tweens = this.tweens.filter((tween) => tween.target !== card)
        this.moveCard(card, this.showdownHoleSpot(seat, slot))
      }
    }
  }

  restoreShowdownHoles() {
    if (this.usesHudShowdown()) {
      this.showdownHoleSeat = null
      this.showdownHoleSeats = []
      this.showdownHolesLaid = false
      return
    }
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
    if (!this.flattenShowdownStopSeats(stops).includes(seat)) return false
    this.showdownStops = stops
    this.showdownStopKey = stops.map((s) => this.showdownStopKeyOf(s)).join('|')
    this.showdownTourStart = performance.now()
    this.showdownFocus = seat
    this.presentShowdownTourStop({ seats: [seat], boardInteract: true })
    this.flyShowdownCamera(seat)
    return true
  }

  highlightShowdownSeat(seat, made, fade) {
    const keys = new Set(made?.keyCards ?? [])
    if (!keys.size) {
      this.showdownHudMade.clear()
      this.paintShowdownBoardHud()
      this.clearHudHoleHighlights()
      return
    }
    this.cardHighlightsOn = true
    this.showdownHudMade.clear()
    this.showdownHudMade.set(seat, made)
    if (this.usesHudBoard()) {
      // Focus gold; unused community cards dim.
      this.paintShowdownBoardHud()
    } else {
      const paintBoard = (card) => {
        const code = card?.userData.code
        if (!code || code === HIDDEN_CARD) return
        setCardHighlight(card, keys.has(code) ? 'win' : 'dim')
      }
      this.boardCards.forEach((card) => paintBoard(card))
    }
    for (const card of this.holeCards.values()) setCardHighlight(card, null)
    // The HUD carries all revealed hands in overview mode; repaint it after the felt cards.
    this.syncHudHolesFromShowdown()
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
    const key = stops.map((s) => this.showdownStopKeyOf(s)).join('|')
    if (this.showdownTourHoldUntil && performance.now() < this.showdownTourHoldUntil) return
    if (!this.showdownTourStart || this.showdownStopKey !== key) {
      this.bumpShowdownTourEpoch()
      this.showdownTourStart = performance.now()
      this.showdownStopKey = key
      this.showdownStops = stops
      this.showdownTourDone = false
      this.showdownTourEndedAt = 0
      this.showdownFocus = null
      this.showdownFocusStopKey = ''
    }
    const elapsed = performance.now() - this.showdownTourStart
    const index = showdownStopIndexAt(elapsed, stops, state.game?.showdownPace)
    if (index >= stops.length) {
      this.completeShowdownTour()
      return
    }
    const stop = stops[index]
    const stopKey = this.showdownStopKeyOf(stop)
    const stopStartMs = stops
      .slice(0, index)
      .reduce((sum, item) => sum + showdownStopDurationMs(item, state.game?.showdownPace), 0)
    const stopDurationMs = showdownStopDurationMs(stop, state.game?.showdownPace)
    const stopElapsedMs = Math.max(0, elapsed - stopStartMs)

    if (!stop.boardInteract) {
      if (this.showdownFocusStopKey !== stopKey) {
        this.showdownFocusStopKey = stopKey
        this.presentShowdownTourStop(stop)
      }
      if (this.showdownOutroStart) {
        this.advanceShowdownOutro(performance.now() - this.showdownOutroStart)
      }
      return
    }

    const hasRestAfter = stops.slice(index + 1).some((item) => !item.boardInteract)
    const lastWinner = !stops.slice(index + 1).some((item) => item.boardInteract)
    if (lastWinner && !hasRestAfter && stopElapsedMs >= stopDurationMs - SHOWDOWN_OUTRO_TOTAL_MS) {
      const outroKey = `${stopKey}:outro`
      if (this.showdownFocusStopKey !== outroKey) {
        this.showdownFocusStopKey = outroKey
        this.beginShowdownOutro()
      }
      this.advanceShowdownOutro(stopElapsedMs - (stopDurationMs - SHOWDOWN_OUTRO_TOTAL_MS))
      return
    }

    if (stopElapsedMs >= stopDurationMs - SHOWDOWN_WINNER_RESET_MS) {
      const neutralKey = `${stopKey}:neutral`
      if (this.showdownFocusStopKey !== neutralKey) {
        this.showdownFocusStopKey = neutralKey
        this.neutralizeShowdownFocus({ keepLabels: true })
      }
      return
    }

    if (stopKey === this.showdownFocusStopKey) return
    this.showdownOutroStart = 0
    this.showdownOutroStage = 0
    this.showdownFocusStopKey = stopKey
    this.presentShowdownTourStop(stop)
    // Camera nudge for interact seats; shared overview path no-ops inside.
    const camSeat = stop.seats[0]
    if (camSeat != null) this.flyShowdownCamera(camSeat)
  }

  /**
   * @param {{ force?: boolean }} [opts] force=true also scrubs HUD/board classes when
   * the flag was already false (Rest beat must not leave winner board gold/kicker).
   */
  clearCardHighlights({ force = false } = {}) {
    if (!this.cardHighlightsOn && !force) return
    this.cardHighlightsOn = false
    for (const card of this.boardCards) setCardHighlight(card, null)
    for (const card of this.holeCards.values()) setCardHighlight(card, null)
    this.clearHudHoleHighlights()
    this.clearBoardHudHighlights()
  }

  /** Rest beat seats: always plain faces (stop design = open − chipWinners). */
  stripRestShowdownHudEffects(seats) {
    for (const seat of seats ?? []) {
      const view = this.seatViews[seat]
      if (!view) continue
      view.hudHolesEl?.classList.remove('is-showdown-focus')
      for (const el of view.hudHoleEls ?? []) {
        if (!el) continue
        el.classList.remove('is-win', 'is-hand', 'is-dim', 'is-kicker')
        el.style.animation = 'none'
      }
    }
  }

  /**
   * Kill Focus-only pulse/dim everywhere while Focus is null (Rest / tour end).
   * Leaves static is-win / is-hand on past chip winners.
   */
  stripShowdownDynamicPulse() {
    for (const view of this.seatViews) {
      view?.hudHolesEl?.classList.remove('is-showdown-focus')
      for (const el of view?.hudHoleEls ?? []) {
        if (!el) continue
        if (!el.classList.contains('is-kicker') && !el.classList.contains('is-dim')) continue
        el.classList.remove('is-kicker', 'is-dim')
        el.style.animation = 'none'
      }
    }
  }

  raiseShowdownCards(instant) {
    if (this.usesHudShowdown()) return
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
        // HUD showdown already tossed these — don't respawn apron cards.
        if (
          !card &&
          this.usesHudShowdown() &&
          (this.showdownTossedSeats.has(seat.index) || this.hudShowdownRevealed.has(seat.index))
        ) {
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
        if (this.showdownOutroStage >= 1) {
          if (this.showdownOutroStage >= 3) card.visible = false
          continue
        }
        // Own cards: keep face-down only while landing flat. During 咪牌/settle the
        // peek tweens own flip/quaternion — forcing flip.z=π on every sync was
        // fighting the settle and made the hand look like it vanished mid-street.
        if (seat.index === this.mySeat && this.myHolePose === 'flat') {
          if (code && code !== HIDDEN_CARD) setCardFace(card, code)
          card.userData.faceUp = false
          card.userData.flip.rotation.z = Math.PI
          this.ensureHoleCardVisible(card)
          continue
        }
        if (seat.index === this.mySeat && this.myHolePose === 'peeking') {
          if (code && code !== HIDDEN_CARD) setCardFace(card, code)
          this.ensureHoleCardVisible(card)
          continue
        }
        // HUD showdown: never flip opponents on the felt early — that raced ahead of HUD.
        // Showdown lab opts out so known hands read face-up while reviewing presets.
        if (
          this.usesHudShowdown() &&
          !this.labFaceUpHoles &&
          (this.stage === 'showdown' || this.showdownState) &&
          seat.index !== this.mySeat
        ) {
          if (code && code !== HIDDEN_CARD) setCardFace(card, code)
          card.userData.faceUp = false
          card.userData.flip.rotation.z = Math.PI
          continue
        }
        if (card.userData.landed) this.revealIfKnown(card, !instant)
        if (seat.index === this.mySeat) this.ensureHoleCardVisible(card)
      }
    }
  }

  /** Own hand must stay drawable — flyCard starts hidden; peek fights used to leave it blank. */
  ensureHoleCardVisible(card) {
    if (!card) return
    card.visible = true
    setCardOpacity(card, 1)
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

    const hud = this.usesHudBoard()
    if (!instant) this.beginDealCamera()
    const newIndices = []
    board.forEach((code, k) => {
      if (this.boardCards[k]) return
      const card = createCard()
      card.userData.code = code
      // Community: simplified big-rank face; hole cards keep classic pip deck.
      card.userData.faceStyle = 'simple'
      this.boardCards[k] = card
      this.boardGroup.add(card)
      newIndices.push(k)

      const placement = this.boardPlacement(k)
      if (instant) this.placeCard(card, placement)
      else {
        const delay = (k - firstNew) * DEAL_STAGGER
        this.flyCard(card, placement, delay, this.boardGroup, { kind: 'board-deal' })
        playSound('deal', delay)
      }
    })

    if (!hud || !newIndices.length) return

    // Mid-hand join / lab burst: skip felt→HUD beat, show strip immediately.
    if (instant) {
      for (const k of newIndices) this.revealHudBoardCard(board[k], k, false)
      return
    }

    // After the last new felt card lands, reveal HUD pips one-by-one.
    const afterFelt =
      (newIndices[newIndices.length - 1] - firstNew) * DEAL_STAGGER + DEAL_DURATION + 0.06
    newIndices.forEach((k, i) => {
      this.addTween({
        kind: 'board-hud-reveal',
        delay: afterFelt + i * DEAL_STAGGER,
        duration: 0.08,
        done: () => this.revealHudBoardCard(board[k], k, true),
      })
    })
  }

  /** Show one CSS2D community pip and tuck away the matching felt card. */
  revealHudBoardCard(code, k, animate) {
    if (!code || this.boardCardCodes[k]) return
    this.boardCardCodes[k] = code
    if (this.boardHudStrip) this.boardHudStrip.visible = true
    const slot = this.boardHudSlots[k]
    if (slot?.el) {
      this.paintBoardHudPip(slot.el, code)
      if (animate) {
        slot.el.classList.remove('is-reveal')
        void slot.el.offsetWidth
        slot.el.classList.add('is-reveal')
      }
    }
    const card = this.boardCards[k]
    if (card) card.visible = false
  }

  placeCard(card, placement) {
    this.applyPlacement(card, placement)
    card.visible = true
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

  /** Left / right muck bank from the seat index (5 → opposite of apron X). */
  muckSideForSeat(seatIndex) {
    if (seatIndex <= 3) return 'right'
    if (seatIndex >= 5) return 'left'
    // Seat 5 is centre; park folds on the opposite bank from apron X.
    return seatEdgeCenter(4).x >= 0 ? 'left' : 'right'
  }

  /**
   * Two muck piles flanking the board: right seats → +X, left seats → −X.
   * Kept further out so the community strip + frames stay clear.
   */
  muckPlacement(side, indexInPile) {
    const sign = side === 'right' ? 1 : -1
    const col = indexInPile % 3
    const row = Math.floor(indexInPile / 3)
    const yaw = sign * (0.35 + (indexInPile * 0.37) % 1.1)
    return {
      position: new THREE.Vector3(
        sign * (0.78 + col * 0.03) + (row % 2) * sign * 0.01,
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

  /** Park a card in the side pile (fold = back-up; showdown toss = face-up). */
  parkMuckCard(card, seatIndex, { faceUp = false } = {}) {
    card.userData.mucked = true
    card.userData.landed = true
    const code = card.userData.code
    if (faceUp && code && code !== HIDDEN_CARD) {
      setCardFace(card, code)
      card.userData.faceUp = true
      card.userData.flip.rotation.z = 0
    } else {
      card.userData.faceUp = false
      card.userData.flip.rotation.z = Math.PI
    }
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
    // Drop deal / peek / board-hud / showdown toss tweens so they don’t touch disposed meshes.
    this.bumpShowdownTourEpoch()
    this.tweens = this.tweens.filter(
      (tween) =>
        tween.kind !== 'deal' &&
        tween.kind !== 'board-deal' &&
        tween.kind !== 'board-hud-reveal' &&
        tween.kind !== 'showdown-face-hold' &&
        tween.kind !== 'showdown-toss' &&
        tween.kind !== 'showdown-toss-delay' &&
        tween.kind !== 'showdown-card-fade' &&
        tween.kind !== 'hole-peek',
    )
    for (const card of this.holeCards.values()) this.removeCard(card, this.scene)
    for (const card of this.muckPile) this.removeCard(card, this.scene)
    for (const card of this.boardCards) this.removeCard(card, card.parent || this.boardGroup)
    this.clearCardHighlights()
    this.resetShowdownNameplateChrome()
    // Previous hand must already be flushed in endShowdownTour; still settle any leak.
    if (this.showdownPendingWin.size) this.flushRemainingShowdownPayouts()
    this.clearShowdownPayoutTracking()
    this.showdownTourStart = 0
    this.showdownStops = []
    this.showdownStopKey = ''
    this.showdownFocusStopKey = ''
    this.showdownOutroStart = 0
    this.showdownOutroStage = 0
    this.showdownTourHoldUntil = 0
    this.showdownTourDone = false
    this.showdownTourEndedAt = 0
    this.hudShowdownRevealed.clear()
    this.showdownTossedSeats.clear()
    this.boardDetached = false
    this.hideShowdownBanner()
    this.holeCards.clear()
    this.muckPile = []
    this.boardCards = []
    this.boardCardCodes = []
    this.clearBoardHudHighlights()
    for (const view of this.seatViews) {
      this.clearHudHolesAppear(view)
      if (view?.hudHoles) view.hudHoles.visible = false
    }
    for (const slot of this.boardHudSlots) {
      if (!slot) continue
      this.paintBoardHudPip(slot.el, null)
      slot.el.style.opacity = ''
    }
    if (this.boardHudStrip) this.boardHudStrip.visible = false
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
      const duration = Math.max(tween.duration || 0, 0.0001)
      const t = Math.min(1, elapsed / duration)
      tween.update?.(t)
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
    if (this.cameraTune || this.overviewTune || this.showdownDirector) return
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
    if (!SHARED_PUBLIC_VIEW && this.mySeat === null) this.setWatchSeat(seat)
  }

  handlePointerMove = (event) => {
    if (this.cameraTune || this.overviewTune) return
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
    const watchable =
      !SHARED_PUBLIC_VIEW &&
      this.mySeat === null &&
      seat !== null &&
      this.seatViews[seat].status !== 'empty'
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
    // HUD-matched board slots depend on viewport → re-seat landed felt cards.
    if (this.usesHudBoard()) this.relayoutCards()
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
    if (!LOCK_PUBLIC_VIEW) {
      this.backdrop.userData.update(this.time)
      this.sky?.userData.update?.(this.time)
    }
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
    // Pot chips live under boardGroup for placement, but stay world-size (not board-enlarged).
    if (this.potStack) {
      const inv = 1 / Math.max(this.boardScale, 0.001)
      this.potStack.scale.setScalar(inv)
    }

    if (this.buttonGoal && this.stage !== 'showdown') {
      this.buttonDisc.position.lerp(this.buttonGoal, Math.min(1, dt * 6))
    } else if (this.stage === 'showdown') {
      this.buttonDisc.visible = false
    }

    let turnLeft = 1
    if (this.turn?.seat != null && this.seatViews[this.turn.seat]) {
      const el = this.seatViews[this.turn.seat].element
      turnLeft =
        this.turn.deadline != null && this.turn.seconds > 0
          ? Math.max(0, (this.turn.deadline - serverNow) / (this.turn.seconds * 1000))
          : 1
      el.style.setProperty('--turn-left', String(turnLeft))
      el.classList.toggle('is-bank', this.turn.phase === 'bank')
      // Bright ladder: green → yellow → orange → red.
      el.classList.toggle('is-turn-yellow', turnLeft <= 0.55 && turnLeft > 0.32)
      el.classList.toggle('is-turn-orange', turnLeft <= 0.32 && turnLeft > 0.15)
      el.classList.toggle('is-turn-red', turnLeft > 0 && turnLeft <= 0.15)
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
    } else if ((this.cameraTune || this.overviewTune) && !this.cameraGoal) {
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
        } else if (LOCK_PUBLIC_VIEW && this.usesSharedPublicView()) {
          this.controls.enabled = false
          this.snapToOverview()
        } else {
          this.controls.enabled =
            viewSeat === null && !this.dealCamera && !this.cameraTune && !this.overviewTune
        }
      }
    } else if (this.dealCamera) {
      // Hold the board framing until dealing finishes.
      this.camera.lookAt(this.controls.target)
    } else if (this.seatPose) {
      this.applySeatLook(dt)
    } else if (LOCK_PUBLIC_VIEW && this.usesSharedPublicView()) {
      // Keep every client glued to the shared overview.
      this.camera.position.copy(this.overviewEye)
      this.controls.target.copy(this.overviewTarget)
      this.camera.lookAt(this.controls.target)
      this.controls.enabled = false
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
    this._offNameplateOffsets?.()
    this._offNameplateOffsets = null
    this._offHudHoles?.()
    this._offHudHoles = null
    this.renderer.dispose()
    canvas.remove()
    this.labelRenderer.domElement.remove()
    this.showdownBanner?.remove()
    this.potFloat?.remove()
  }
}
