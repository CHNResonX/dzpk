<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { RED_SUITS, SEAT_COUNT, SUIT_SYMBOLS } from '../../shared/cards.js'
import { DEFAULT_PLAQUE_VALUE, formatChipValue, looseChipValue } from '../../shared/chips.js'
import { stopSpeech, unlockSpeech, speakCalloutNow, calloutForAction } from '../audio/callouts.js'
import { isMuted, setMuted, unlockAudio } from '../audio/sfx.js'
import ActionBar from '../components/ActionBar.vue'
import ActionCallout from '../components/ActionCallout.vue'
import AvatarPanel from '../components/AvatarPanel.vue'
import CharacterPicker from '../components/CharacterPicker.vue'
import CoachPanel from '../components/CoachPanel.vue'
import SettingsPanel from '../components/SettingsPanel.vue'
import { PrefKey, getFlag, setFlag } from '../prefs.js'
import { useAuthStore } from '../stores/auth'
import { useRoomStore } from '../stores/room'
import { PokerScene } from '../three/PokerScene'
import { getSavedSkyMode } from '../three/sky.js'
import { usePanelOpen } from '../ui/panelOpen.js'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const store = useRoomStore()
const stageEl = ref(null)
const joinError = ref('')
const copied = ref(false)
const leaveConfirmOpen = ref(false)
const showReconnectOverlay = computed(() => {
  if (joinError.value || store.replaced || store.roomClosedReason || auth.kickNotice) return false
  return store.reconnecting || store.connection === 'connecting'
})
const reconnectLabel = computed(() =>
  store.room ? '正在重连牌桌…' : '正在进入牌桌…',
)
// null = closed, { seat } = choosing before sitting, { seat: null } = changing character.
const picking = ref(null)
const muted = ref(isMuted())
const skyMode = ref(getSavedSkyMode())
const learnMode = ref(getFlag(PrefKey.learnMode, false))
const termHints = ref(getFlag(PrefKey.termHints, false))
const rosterOpen = ref(false)
const settingsOpen = ref(false)
const exchangeOpen = ref(false)
const exchangeCount = ref(1)
const B_LONG_MS = 420
let bKeyTimer = null
let bLongFired = false
/** Spectator camera seat; null = free bird's-eye. */
const watchSeat = ref(null)
const phoneLandscape = ref(false)
/** Touch / small device that should play the table in landscape. */
const touchGame = ref(false)
const portraitPhone = ref(false)
let landscapeMq = null
let touchGameMq = null
let portraitMq = null
const compactHudDefault = (() => {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(
    '(max-width: 720px), ((orientation: landscape) and (max-height: 600px)), ((hover: none) and (max-width: 1100px))',
  ).matches
})()
const showRotateGate = computed(() => touchGame.value && portraitPhone.value)
const { open: watchBarOpen, toggle: toggleWatchBar } = usePanelOpen('watchBar', !compactHudDefault)
/** Desktop roster body; default collapsed so it doesn't cover the table. */
const { open: rosterPanelOpen, toggle: toggleRosterPanel } = usePanelOpen('roster', false)
/** In-table camera pose tuner for copying best seats to the agent. */
const cameraTune = ref(false)
const cameraTuneNote = ref('')
const cameraTunePreview = ref('')
const cameraTuneShot = ref(null)
let cameraTuneTimer = null
let scene = null

function setWatchSeat(seat) {
  watchSeat.value = seat
  scene?.setWatchSeat(seat)
  if (cameraTune.value && seat === null) stopCameraTune()
}

function canTuneCamera() {
  return store.mySeat !== null || watchSeat.value !== null
}

function refreshCameraTunePreview() {
  const shot = scene?.describeCameraTune?.()
  cameraTuneShot.value = shot
  cameraTunePreview.value = shot ? JSON.stringify(shot, null, 2) : ''
}

function nudgeTune(delta) {
  scene?.nudgeCameraTune?.(delta)
  refreshCameraTunePreview()
}

function startCameraTune() {
  if (!scene || !canTuneCamera()) return
  if (!scene.setCameraTune(true)) return
  cameraTune.value = true
  cameraTuneNote.value = '拖拽旋转 · 滚轮远近 · 右键/双指平移'
  refreshCameraTunePreview()
  clearInterval(cameraTuneTimer)
  cameraTuneTimer = setInterval(refreshCameraTunePreview, 200)
}

function stopCameraTune() {
  cameraTune.value = false
  cameraTuneNote.value = ''
  clearInterval(cameraTuneTimer)
  cameraTuneTimer = null
  scene?.setCameraTune(false)
}

function saveCameraTuneSeat() {
  const shot = scene?.saveCameraTune?.()
  if (!shot) return
  cameraTuneNote.value = `已保存 ${shot.seat + 1} 号位`
  refreshCameraTunePreview()
}

async function copyCameraTunes() {
  const text = scene?.exportCameraTunes?.() || '{}'
  try {
    await navigator.clipboard.writeText(text)
    cameraTuneNote.value = '已复制全部座位参数，发给我即可'
  } catch {
    cameraTuneNote.value = '复制失败，请手动选中下方 JSON'
    cameraTunePreview.value = text
  }
}

function clearCameraTuneSeat() {
  scene?.clearCameraTune?.()
  cameraTuneNote.value = '已清除本座保存'
  refreshCameraTunePreview()
}

function pct(rate) {
  return `${Math.round((rate ?? 0) * 100)}%`
}

function statsLine(stats) {
  if (!stats?.hands) return ''
  return `${stats.hands}手 · 入池 ${pct(stats.vpip)} · 加注 ${pct(stats.pfr)} · 赢 ${stats.wins}`
}

function botStyleLabel(styleId) {
  return botStyles.value.find((s) => s.id === styleId)?.name ?? '电脑'
}

function positionOffset(seatIndex) {
  const button = room.value?.button ?? -1
  if (button < 0 || seatIndex == null) return -1
  const live = new Set((room.value?.seats ?? []).filter((s) => s.inHand).map((s) => s.index))
  if (!live.has(seatIndex)) return -1
  let offset = 0
  for (let step = 0; step < SEAT_COUNT; step++) {
    const index = (button + step) % SEAT_COUNT
    if (!live.has(index)) continue
    if (index === seatIndex) return offset
    offset++
  }
  return -1
}

function toggleMute() {
  muted.value = !muted.value
  setMuted(muted.value)
  if (muted.value) stopSpeech()
  else {
    unlockAudio()
    unlockSpeech()
  }
}

function setSkyMode(mode) {
  skyMode.value = scene?.setSkyMode?.(mode) ?? mode
}

function setLearnMode(on) {
  learnMode.value = Boolean(on)
  setFlag(PrefKey.learnMode, learnMode.value)
}

function setTermHints(on) {
  termHints.value = Boolean(on)
  setFlag(PrefKey.termHints, termHints.value)
}

function act(action) {
  unlockAudio()
  // Must speak synchronously in this click/space handler or the browser mutes it.
  const callout = calloutForAction(action, game.value?.legal)
  if (callout) speakCalloutNow(callout.say)
  else unlockSpeech()
  store.act(action)
}

function unlockOnGesture() {
  unlockAudio()
  unlockSpeech()
  if (showRotateGate.value || touchGame.value) lockLandscape()
}

const code = computed(() => String(route.params.code))
const room = computed(() => store.room)
const stage = computed(() => room.value?.stage ?? 'idle')
const STAGE_LABELS = {
  idle: '等待开局',
  preflop: '翻牌前',
  flop: '翻牌',
  turn: '转牌',
  river: '河牌',
  showdown: '摊牌',
}
const stageLabel = computed(() => STAGE_LABELS[stage.value] || '')
const seated = computed(() => room.value?.seats.filter((s) => s.playerId) ?? [])
/** Five community slots. Undealt seats stay null so the HUD can draw a dashed placeholder. */
const boardSlots = computed(() => {
  const cards = stage.value === 'idle' ? [] : (room.value?.board ?? [])
  return Array.from({ length: 5 }, (_, i) => {
    const code = cards[i]
    if (!code || code.length < 2) return null
    const suit = code[1]
    return {
      rank: code[0] === 'T' ? '10' : code[0],
      suit: SUIT_SYMBOLS[suit] ?? '',
      red: RED_SUITS.has(suit),
    }
  })
})
const inviteUrl = computed(() => {
  const base = store.shareUrls[0] ?? location.origin
  return `${base}/table/${code.value}`
})
const handLive = computed(() => stage.value !== 'idle' && stage.value !== 'showdown')
const game = computed(() => room.value?.game ?? null)
const streetPauseHint = computed(() => {
  const pause = game.value?.streetPause
  if (pause === 'bets') return '看清下注…'
  if (pause === 'deal') return '即将发牌…'
  if (pause === 'showdown') return '即将摊牌…'
  return ''
})
const mySeatState = computed(() => (store.mySeat === null ? null : room.value?.seats[store.mySeat]))
const plaqueValue = computed(() => game.value?.plaqueValue ?? DEFAULT_PLAQUE_VALUE)
const myLoose = computed(() =>
  mySeatState.value
    ? looseChipValue(mySeatState.value.stack, mySeatState.value.plaques, plaqueValue.value)
    : 0,
)
const myPlaques = computed(() => mySeatState.value?.plaques ?? 0)
const canBuyPlaques = computed(() => Math.floor(myLoose.value / plaqueValue.value))
const canExchange = computed(() => {
  if (!mySeatState.value) return false
  if (handLive.value && mySeatState.value.inHand) return false
  return true
})
const plaqueLabel = computed(() => formatChipValue(plaqueValue.value))
const legal = computed(() => game.value?.legal ?? null)
const canRebuy = computed(() => {
  const seat = mySeatState.value
  if (!seat || !game.value) return false
  return seat.stack < game.value.bigBlind && !(handLive.value && seat.inHand)
})
const coach = computed(() => {
  const seat = mySeatState.value
  if (!handLive.value || !seat?.inHand || seat.cards.length !== 2) return null
  const opponents = room.value.seats.filter((s) => s.playerId && s.inHand && s.index !== seat.index).length
  const seatCount = opponents + 1
  return {
    hole: seat.cards,
    board: room.value.board,
    opponents,
    toCall: legal.value?.toCall ?? 0,
    pot: game.value.pot,
    positionOffset: positionOffset(seat.index),
    seatCount,
  }
})
const botStyles = computed(() => game.value?.botStyles ?? [])
const result = computed(() => (stage.value === 'showdown' ? game.value?.result : null))
const resultLineup = computed(() => {
  const rows = result.value?.lineup
  if (Array.isArray(rows) && rows.length) {
    return rows.map((row) => ({
      seat: row.seat,
      seatLabel: `座位 ${row.seat + 1}`,
      handName: row.handName || (result.value?.byFold && row.won ? '对手弃牌' : ''),
      won: Boolean(row.won),
      amount: row.won && row.amount > 0 ? formatChipValue(row.amount) : '',
    }))
  }
  // Older payloads: rebuild from winners + hands.
  const hands = result.value?.hands ?? {}
  const won = new Map()
  for (const pot of result.value?.pots ?? []) {
    const winners = pot.winners ?? []
    if (!winners.length) continue
    const share = Math.floor((pot.amount || 0) / winners.length)
    for (const w of winners) {
      if (w.seat == null) continue
      won.set(w.seat, (won.get(w.seat) || 0) + share)
    }
  }
  const seats = new Set([...Object.keys(hands).map(Number), ...won.keys()])
  return [...seats]
    .filter((s) => Number.isFinite(s))
    .sort((a, b) => a - b)
    .map((seat) => {
      const amount = won.get(seat) || 0
      return {
        seat,
        seatLabel: `座位 ${seat + 1}`,
        handName: hands[seat] || (result.value?.byFold && amount > 0 ? '对手弃牌' : ''),
        won: amount > 0,
        amount: amount > 0 ? formatChipValue(amount) : '',
      }
    })
})
const resultCards = computed(() => {
  const pots = result.value?.pots ?? []
  const seen = new Set()
  const cards = []
  for (const pot of pots) {
    for (const code of pot.cards ?? []) {
      if (!code || seen.has(code)) continue
      seen.add(code)
      cards.push(code)
    }
  }
  return cards
})
const resultHandTitle = computed(() => {
  if (!result.value) return ''
  if (result.value.byFold) return '对手弃牌'
  const winners = resultLineup.value.filter((r) => r.won)
  if (winners.length === 1 && winners[0].handName) return winners[0].handName
  return ''
})

function formatResultCard(code) {
  if (!code || code.length < 2) return ''
  const rank = code[0] === 'T' ? '10' : code[0]
  return `${rank}${SUIT_SYMBOLS[code[1]] ?? ''}`
}

function resultCardClass(code) {
  return RED_SUITS.has(code?.[1]) ? 'red' : 'black'
}

const nextHandAt = computed(() => game.value?.nextHandAt ?? null)
const nextHandNeed = computed(() => game.value?.nextHandNeed ?? [])
const nextHandReadyIds = computed(() => game.value?.nextHandReady ?? [])
const showNextHandWait = computed(
  () => stage.value === 'showdown' && !!nextHandAt.value && !!game.value?.autoDeal,
)
const iAmReadyNext = computed(() =>
  Boolean(store.playerId && nextHandReadyIds.value.includes(store.playerId)),
)
const canReadyNext = computed(
  () =>
    showNextHandWait.value &&
    store.mySeat !== null &&
    nextHandNeed.value.includes(store.playerId) &&
    !iAmReadyNext.value,
)
const nextHandReadyCount = computed(
  () => nextHandNeed.value.filter((id) => nextHandReadyIds.value.includes(id)).length,
)
const nextHandNeedCount = computed(() => nextHandNeed.value.length)
const nextHandSecondsLeft = ref(0)

let nextHandTickTimer = null
function syncNextHandCountdown() {
  if (!showNextHandWait.value || !nextHandAt.value) {
    nextHandSecondsLeft.value = 0
    return
  }
  const ms = nextHandAt.value - (Date.now() + (store.clockOffset || 0))
  nextHandSecondsLeft.value = Math.max(0, Math.ceil(ms / 1000))
}
watch(
  [showNextHandWait, nextHandAt],
  ([show]) => {
    clearInterval(nextHandTickTimer)
    nextHandTickTimer = null
    syncNextHandCountdown()
    if (!show) return
    nextHandTickTimer = setInterval(syncNextHandCountdown, 200)
  },
  { immediate: true },
)

function readyNextHand() {
  if (!canReadyNext.value) return
  store.readyNextHand()
}

function onShowdownReadyKey(event) {
  if (event.code !== 'Space' && event.key !== ' ') return
  if (event.repeat) return
  if (isTypingTarget(event.target)) return
  if (!canReadyNext.value) return
  event.preventDefault()
  readyNextHand()
}
const myAvatar = computed(() => (store.me?.avatar?.characterId ? store.me.avatar : null))
const showDeal = computed(
  () =>
    !!(
      room.value?.canControl &&
      !handLive.value &&
      !game.value?.autoDeal &&
      seated.value.filter((s) => s.stack > 0).length >= 2
    ),
)
const showSeatSide = computed(
  () => store.mySeat !== null || watchSeat.value !== null || showDeal.value || canRebuy.value,
)

/** Local seat role this hand: 庄家 / 小盲 / 大盲 (heads-up SB is also button). */
const myTableRole = computed(() => {
  if (store.mySeat === null || !game.value) return ''
  const seat = store.mySeat
  const parts = []
  if (room.value?.button === seat) parts.push('庄家')
  if (stage.value !== 'idle') {
    if (game.value.sbSeat === seat) parts.push('小盲')
    if (game.value.bbSeat === seat) parts.push('大盲')
  }
  return [...new Set(parts)].join(' · ')
})

const blindsLabel = computed(() => {
  if (!game.value) return ''
  return `${formatChipValue(game.value.smallBlind)}/${formatChipValue(game.value.bigBlind)}`
})

function pushToScene() {
  if (!scene || !room.value) return
  scene.update({
    ...room.value,
    mySeat: store.mySeat,
    clockOffset: store.clockOffset,
  })
}

watch(room, pushToScene)

watch(
  () => store.chipPlayEvent,
  (event) => {
    if (!event || !scene) return
    scene.applyRemoteChipPlay(event)
  },
)

watch(
  () => store.mySeat,
  (seat) => {
    if (seat !== null && watchSeat.value !== null) setWatchSeat(null)
    if (seat === null && cameraTune.value && watchSeat.value === null) stopCameraTune()
  },
)

function pickCharacter(characterId) {
  const { seat } = picking.value
  picking.value = null
  if (seat === null) store.chooseCharacter(characterId)
  else store.sit(seat, characterId)
}

function openExchange() {
  if (store.mySeat === null) return
  exchangeCount.value = Math.max(1, canBuyPlaques.value || myPlaques.value || 1)
  exchangeOpen.value = true
}

function buyPlaques() {
  const n = Math.max(1, Math.min(exchangeCount.value, canBuyPlaques.value))
  if (n <= 0) return
  store.exchangePlaques(n)
}

function breakPlaques() {
  const n = Math.max(1, Math.min(exchangeCount.value, myPlaques.value))
  if (n <= 0) return
  store.exchangePlaques(-n)
}

/** 全部零钱 → 方形大面额 */
function exchangeAllLarge() {
  if (!canExchange.value || canBuyPlaques.value < 1) return
  store.exchangePlaques(canBuyPlaques.value)
}

/** 全部方形 → 圆形小面额 */
function exchangeAllSmall() {
  if (!canExchange.value || myPlaques.value < 1) return
  store.exchangePlaques(-myPlaques.value)
}

/**
 * 短按 B：有零钱能换大就全部换大；否则有方形就全部拆小。
 */
function quickExchangeByB() {
  if (store.mySeat === null || !canExchange.value) return
  if (canBuyPlaques.value > 0) exchangeAllLarge()
  else if (myPlaques.value > 0) exchangeAllSmall()
}

function isTypingTarget(target) {
  const tag = target?.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable
}

function onExchangeKeyDown(event) {
  if (event.key !== 'b' && event.key !== 'B') return
  if (isTypingTarget(event.target)) return
  if (store.mySeat === null) return
  if (event.repeat) return
  event.preventDefault()
  bLongFired = false
  clearTimeout(bKeyTimer)
  bKeyTimer = setTimeout(() => {
    bLongFired = true
    openExchange()
  }, B_LONG_MS)
}

function onExchangeKeyUp(event) {
  if (event.key !== 'b' && event.key !== 'B') return
  clearTimeout(bKeyTimer)
  bKeyTimer = null
  if (bLongFired) {
    bLongFired = false
    return
  }
  if (isTypingTarget(event.target)) return
  if (store.mySeat === null) return
  event.preventDefault()
  quickExchangeByB()
}

function syncPhoneLandscape() {
  // Landscape chrome: short landscape, or any landscape on a touch phone/tablet.
  phoneLandscape.value = !!(
    landscapeMq?.matches ||
    (touchGameMq?.matches && window.matchMedia('(orientation: landscape)').matches)
  )
}

function syncTouchGame() {
  touchGame.value = !!touchGameMq?.matches
  syncPhoneLandscape()
}

function syncPortraitPhone() {
  portraitPhone.value = !!portraitMq?.matches
}

async function lockLandscape() {
  try {
    await screen.orientation?.lock?.('landscape')
  } catch {
    // iOS / insecure context: lock unsupported — rotate gate covers this.
  }
}

function unlockOrientation() {
  try {
    screen.orientation?.unlock?.()
  } catch {
    // ignore
  }
}

/** True while native FS or our immersive fallback is on. */
const fullscreen = ref(false)
/** CSS fallback when Fullscreen API is missing (common on iOS Safari). */
const immersive = ref(false)
const fullscreenNote = ref('')
let fullscreenNoteTimer = null

function supportsNativeFullscreen() {
  if (typeof document === 'undefined') return false
  const el = document.documentElement
  return !!(el.requestFullscreen || el.webkitRequestFullscreen)
}

/** Always offer the control on phones; desktop only when the API exists. */
const canFullscreen = computed(() => touchGame.value || supportsNativeFullscreen())

function syncFullscreen() {
  const native = !!(document.fullscreenElement || document.webkitFullscreenElement)
  if (!native) immersive.value = false
  fullscreen.value = native || immersive.value
}

function flashFullscreenNote(text) {
  fullscreenNote.value = text
  clearTimeout(fullscreenNoteTimer)
  fullscreenNoteTimer = setTimeout(() => {
    fullscreenNote.value = ''
  }, 2600)
}

async function enterFullscreen() {
  const el = document.documentElement
  let nativeOk = false
  try {
    const req = el.requestFullscreen || el.webkitRequestFullscreen
    if (req) {
      const result = req.call(el, { navigationUI: 'hide' })
      if (result?.then) await result
      nativeOk = !!(document.fullscreenElement || document.webkitFullscreenElement)
    }
  } catch {
    nativeOk = false
  }
  // iOS Safari usually blocks document fullscreen — keep a fixed immersive shell.
  immersive.value = !nativeOk
  fullscreen.value = nativeOk || immersive.value
  await lockLandscape()
  if (!nativeOk && touchGame.value) {
    flashFullscreenNote('已沉浸显示；iPhone 可「分享 → 添加到主屏幕」获得更接近全屏')
  }
}

async function exitFullscreen() {
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen
      const result = exit?.call(document)
      if (result?.then) await result
    }
  } catch {
    // ignore
  }
  immersive.value = false
  fullscreen.value = false
  unlockOrientation()
}

async function toggleFullscreen() {
  if (fullscreen.value) await exitFullscreen()
  else await enterFullscreen()
}

/** Rotate-gate CTA: try landscape lock + fullscreen in one tap. */
async function enterLandscapePlay() {
  await enterFullscreen()
}

onMounted(async () => {
  document.addEventListener('fullscreenchange', syncFullscreen)
  document.addEventListener('webkitfullscreenchange', syncFullscreen)
  landscapeMq = window.matchMedia('(orientation: landscape) and (max-height: 600px)')
  touchGameMq = window.matchMedia('(hover: none) and (max-width: 1100px), (max-width: 720px)')
  portraitMq = window.matchMedia('(orientation: portrait)')
  syncTouchGame()
  syncPortraitPhone()
  syncPhoneLandscape()
  landscapeMq.addEventListener?.('change', syncPhoneLandscape)
  landscapeMq.addListener?.(syncPhoneLandscape)
  touchGameMq.addEventListener?.('change', syncTouchGame)
  touchGameMq.addListener?.(syncTouchGame)
  portraitMq.addEventListener?.('change', syncPortraitPhone)
  portraitMq.addListener?.(syncPortraitPhone)
  lockLandscape()

  scene = new PokerScene(stageEl.value, {
    onSeatClick: (seat) => (picking.value = { seat }),
    onWatchSeat: (seat) => {
      watchSeat.value = seat
    },
    onDealerClick: () => openExchange(),
    onChipPlay: ({ action, reverse, rows, layoutSalt }) =>
      store.chipPlay(action, { reverse, rows, layoutSalt }),
  })
  pushToScene()
  window.addEventListener('keydown', onExchangeKeyDown)
  window.addEventListener('keyup', onExchangeKeyUp)
  window.addEventListener('keydown', onShowdownReadyKey)

  if (store.roomCode === code.value) return
  if (!store.playerName) {
    router.replace({ name: 'lobby', query: { code: code.value } })
    return
  }
  try {
    await store.joinRoom(code.value, store.playerName)
  } catch (e) {
    joinError.value = e.message
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', syncFullscreen)
  document.removeEventListener('webkitfullscreenchange', syncFullscreen)
  landscapeMq?.removeEventListener?.('change', syncPhoneLandscape)
  landscapeMq?.removeListener?.(syncPhoneLandscape)
  touchGameMq?.removeEventListener?.('change', syncTouchGame)
  touchGameMq?.removeListener?.(syncTouchGame)
  portraitMq?.removeEventListener?.('change', syncPortraitPhone)
  portraitMq?.removeListener?.(syncPortraitPhone)
  landscapeMq = null
  touchGameMq = null
  portraitMq = null
  unlockOrientation()
  clearInterval(cameraTuneTimer)
  cameraTuneTimer = null
  clearTimeout(bKeyTimer)
  window.removeEventListener('keydown', onExchangeKeyDown)
  window.removeEventListener('keyup', onExchangeKeyUp)
  window.removeEventListener('keydown', onShowdownReadyKey)
  clearInterval(nextHandTickTimer)
  nextHandTickTimer = null
  clearTimeout(fullscreenNoteTimer)
  fullscreenNoteTimer = null
  immersive.value = false
  scene?.dispose()
  scene = null
})

async function copyInvite() {
  try {
    await navigator.clipboard.writeText(inviteUrl.value)
    copied.value = true
    setTimeout(() => (copied.value = false), 1500)
  } catch {
    window.prompt('复制这个链接发给朋友', inviteUrl.value)
  }
}

function askLeave() {
  leaveConfirmOpen.value = true
}

function leave() {
  leaveConfirmOpen.value = false
  exitFullscreen()
  store.leaveRoom()
  router.push({ name: 'lobby' })
}

function addRandomBot() {
  store.addBot()
}

function dealManual() {
  store.startHand()
}
</script>

<template>
  <div
    class="table-page"
    :class="{
      'phone-landscape': phoneLandscape,
      'needs-landscape': showRotateGate,
      immersive: immersive,
      'is-fullscreen': fullscreen,
    }"
    @pointerdown="unlockOnGesture"
    @keydown="unlockOnGesture"
  >
    <div ref="stageEl" class="stage" />

    <div v-if="showRotateGate" class="rotate-gate" role="dialog" aria-label="请横屏">
      <p class="rotate-icon" aria-hidden="true">↻</p>
      <strong>请横屏游玩</strong>
      <p>牌桌为横屏设计，把手机转过来即可继续。</p>
      <button type="button" class="primary" @click="enterLandscapePlay">横屏并全屏</button>
      <button type="button" class="ghost" @click="lockLandscape">已横屏 / 再试一次</button>
    </div>

    <p v-if="fullscreenNote" class="toast fullscreen-toast" role="status">{{ fullscreenNote }}</p>

    <header class="hud hud-top">
      <div class="room-chip">
        <span class="room-label">牌桌编号</span>
        <strong class="room-code">{{ code }}</strong>
        <button type="button" class="ghost" @click="copyInvite">
          <span class="full">{{ copied ? '已复制' : '复制邀请链接' }}</span>
          <span class="short">{{ copied ? '已复制' : '复制' }}</span>
        </button>
      </div>
      <div class="top-actions">
        <button v-if="room" type="button" class="ghost roster-toggle" @click="rosterOpen = !rosterOpen">
          <span class="full">名单 {{ seated.length }}/9</span>
          <span class="short">名单</span>
        </button>
        <button v-if="canFullscreen" type="button" class="ghost" @click="toggleFullscreen">
          {{ fullscreen ? '退出全屏' : '全屏' }}
        </button>
        <button v-if="room" type="button" class="ghost" @click="settingsOpen = true">设置</button>
        <button type="button" class="icon-btn" aria-label="离开房间" title="离开房间" @click="askLeave">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M14 5h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4M14 5v14"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <path
              d="M11 12H3M6 8.5 2.5 12 6 15.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </div>
      <div class="board-strip" aria-label="公共牌">
        <span v-if="stageLabel" class="stage-chip">{{ stageLabel }}</span>
        <span
          v-for="(slot, i) in boardSlots"
          :key="i"
          class="board-pip"
          :class="{ empty: !slot, red: slot?.red }"
        >
          <template v-if="slot">
            <b>{{ slot.rank }}</b>
            <i>{{ slot.suit }}</i>
          </template>
        </span>
      </div>
      <p v-if="streetPauseHint" class="street-pause" aria-live="polite">{{ streetPauseHint }}</p>
    </header>

    <button
      v-if="rosterOpen"
      type="button"
      class="roster-scrim"
      aria-label="关闭名单"
      @click="rosterOpen = false"
    />
    <aside v-if="room" class="hud roster" :class="{ open: rosterOpen, collapsed: !rosterPanelOpen }">
      <div class="roster-head">
        <button type="button" class="roster-collapse" @click="toggleRosterPanel">
          在座 {{ seated.length }} / 9
          <span class="chev">{{ rosterPanelOpen ? '收起' : '展开' }}</span>
        </button>
        <button type="button" class="ghost roster-close" @click="rosterOpen = false">关闭</button>
      </div>
      <template v-if="rosterPanelOpen || rosterOpen">
        <ul>
          <li v-for="seat in seated" :key="seat.playerId" :class="{ offline: !seat.connected }">
            <span class="roster-seat">{{ seat.index + 1 }}</span>
            <span class="roster-body">
              <span class="roster-name">
                {{ seat.name }}
                <span v-if="seat.playerId === room.hostId" class="roster-tag">房主</span>
                <template v-if="seat.bot">
                  <span class="roster-tag dim">{{ botStyleLabel(seat.botStyle) }}</span>
                </template>
                <span v-else-if="!seat.connected" class="roster-tag warn">托管</span>
              </span>
              <span v-if="statsLine(seat.stats)" class="roster-stats">{{ statsLine(seat.stats) }}</span>
            </span>
            <button
              v-if="seat.bot && room.canControl && !(handLive && seat.inHand)"
              type="button"
              class="roster-remove"
              title="移除这个电脑玩家"
              @click="store.removeBot(seat.playerId)"
            >
              ×
            </button>
            <button
              v-else-if="!seat.bot && !seat.connected && room.canControl && seat.playerId !== store.playerId"
              type="button"
              class="roster-remove"
              title="踢掉离线玩家"
              @click="store.kick(seat.playerId)"
            >
              ×
            </button>
          </li>
        </ul>
        <button
          v-if="room.canControl && seated.length < 9"
          type="button"
          class="ghost add-bot"
          @click="addRandomBot"
        >
          + 随机加一个电脑对手
        </button>
        <template v-if="room.records?.length">
          <p class="roster-title">最近战绩</p>
          <ul class="records">
            <li v-for="entry in room.records.slice(-5).reverse()" :key="entry.handId">
              #{{ entry.handId }}
              {{ entry.pots.map((p) => p.winners.map((w) => w.name).join('、') + ' +' + formatChipValue(p.amount)).join(' · ') }}
            </li>
          </ul>
        </template>
        <template v-if="room.spectators.length">
          <p class="roster-title">旁观</p>
          <ul>
            <li v-for="p in room.spectators" :key="p.playerId" :class="{ offline: !p.connected }">
              <span class="roster-body">
                <span class="roster-name">
                  {{ p.name }}
                  <span v-if="!p.connected" class="roster-tag warn">离线</span>
                </span>
              </span>
              <button
                v-if="!p.connected && room.canControl && p.playerId !== store.playerId"
                type="button"
                class="roster-remove"
                title="踢掉离线旁观"
                @click="store.kick(p.playerId)"
              >
                ×
              </button>
            </li>
          </ul>
        </template>
      </template>
    </aside>

    <CoachPanel v-if="learnMode && coach" v-bind="coach" />

    <SettingsPanel
      v-if="room && game"
      :open="settingsOpen"
      :can-edit="room.canControl"
      :locked="handLive"
      :config="game"
      :muted="muted"
      :sky-mode="skyMode"
      :learn-mode="learnMode"
      :term-hints="termHints"
      @close="settingsOpen = false"
      @save="store.setConfig($event)"
      @toggle-auto-deal="store.setAutoDeal($event)"
      @toggle-mute="toggleMute"
      @set-sky-mode="setSkyMode"
      @toggle-learn-mode="setLearnMode"
      @toggle-term-hints="setTermHints"
    />

    <div v-if="exchangeOpen" class="exchange-layer">
      <button type="button" class="exchange-scrim" aria-label="关闭兑换" @click="exchangeOpen = false" />
      <div class="exchange-card" role="dialog" aria-label="荷官兑换">
        <header class="exchange-head">
          <h2>荷官兑换</h2>
          <button type="button" class="ghost" @click="exchangeOpen = false">关闭</button>
        </header>
        <p class="exchange-note">
          大面额 = <strong>{{ plaqueLabel }}</strong> 方形牌片；小面额 = 圆形零钱。兑换只改组合，总额不变。
        </p>
        <p v-if="!canExchange" class="exchange-warn">这手牌打完才能兑换</p>
        <dl class="exchange-stats">
          <div>
            <dt>总筹码</dt>
            <dd>{{ formatChipValue(mySeatState?.stack ?? 0) }}</dd>
          </div>
          <div>
            <dt>零碎圆形</dt>
            <dd>{{ myLoose }}</dd>
          </div>
          <div>
            <dt>方形牌片</dt>
            <dd>{{ myPlaques }} × {{ plaqueLabel }}</dd>
          </div>
        </dl>
        <div class="exchange-actions">
          <button
            type="button"
            class="primary"
            :disabled="!canExchange || canBuyPlaques < 1"
            @click="exchangeAllLarge"
          >
            全部换成大面额（{{ canBuyPlaques }} 张）
          </button>
          <button
            type="button"
            class="ghost"
            :disabled="!canExchange || myPlaques < 1"
            @click="exchangeAllSmall"
          >
            全部换成小面额（拆 {{ myPlaques }} 张）
          </button>
        </div>
        <label class="exchange-count">
          <span>自定义数量</span>
          <input v-model.number="exchangeCount" type="number" min="1" :max="Math.max(canBuyPlaques, myPlaques, 1)" />
        </label>
        <div class="exchange-actions">
          <button
            type="button"
            class="ghost"
            :disabled="!canExchange || canBuyPlaques < 1"
            @click="buyPlaques"
          >
            换 {{ exchangeCount }} 张方形
          </button>
          <button
            type="button"
            class="ghost"
            :disabled="!canExchange || myPlaques < 1"
            @click="breakPlaques"
          >
            拆 {{ exchangeCount }} 张方形
          </button>
        </div>
        <p class="exchange-hint">短按 B：有零钱则全部换大，否则全部拆小 · 长按 B / 点荷官：打开本面板</p>
      </div>
    </div>

    <ActionCallout
      v-if="room && termHints"
      :seats="room.seats"
      :hand-id="room.handId"
      :my-seat="store.mySeat"
    />

    <div v-if="resultLineup.length" class="result-banner">
      <div class="result-pot">
        <p class="result-hand" v-if="resultHandTitle">{{ resultHandTitle }}</p>
        <ul class="result-lineup" aria-label="摊牌结果">
          <li
            v-for="row in resultLineup"
            :key="row.seat"
            class="result-row"
            :class="{ win: row.won }"
          >
            <span class="result-seat">{{ row.seatLabel }}</span>
            <span v-if="row.handName" class="result-rank">{{ row.handName }}</span>
            <span v-if="row.won && row.amount" class="result-win">+{{ row.amount }}</span>
            <span v-else-if="!row.won" class="result-lose">未中</span>
          </li>
        </ul>
        <div v-if="resultCards.length" class="result-cards" aria-label="成牌">
          <span
            v-for="code in resultCards"
            :key="code"
            class="result-card"
            :class="resultCardClass(code)"
          >{{ formatResultCard(code) }}</span>
        </div>
      </div>
      <div v-if="showNextHandWait" class="result-wait">
        <div class="result-wait-row">
          <span class="result-wait-count">{{ nextHandSecondsLeft }}s</span>
          <span v-if="nextHandNeedCount" class="result-wait-ready">
            就绪 {{ nextHandReadyCount }}/{{ nextHandNeedCount }}
          </span>
        </div>
        <p class="result-wait-hint">
          <template v-if="canReadyNext">按空格跳过等待</template>
          <template v-else-if="iAmReadyNext">已就绪，等其他人…</template>
          <template v-else>下一手倒计时</template>
        </p>
        <button
          v-if="canReadyNext"
          type="button"
          class="result-wait-btn"
          @click="readyNextHand"
        >
          空格 · 跳过
        </button>
      </div>
    </div>

    <footer v-if="mySeatState && game" class="hud hud-bottom">
      <div class="me-status" aria-label="我的筹码与位置">
        <span class="me-stack">
          筹码 <strong>{{ formatChipValue(mySeatState.stack) }}</strong>
        </span>
        <span v-if="myTableRole" class="me-role">{{ myTableRole }}</span>
        <span class="me-blinds">盲注 {{ blindsLabel }}</span>
        <span v-if="stage !== 'idle'" class="me-pot">底池 {{ formatChipValue(game.pot) }}</span>
      </div>
      <ActionBar
        v-if="legal"
        :legal="legal"
        :pot="game.pot"
        :stack="mySeatState.stack"
        @act="act"
      />
    </footer>

    <aside v-if="cameraTune" class="camera-tune">
      <p class="camera-tune-title">视角调整</p>
      <p class="camera-tune-help">
        {{ cameraTuneNote || '拖拽旋转 · 滚轮远近 · 右键平移 · Shift+滚轮调眼睛高低 · Alt+滚轮调看点高低' }}
      </p>
      <div v-if="cameraTuneShot" class="camera-tune-axes">
        <p><span>前后</span> 眼 {{ cameraTuneShot.eyeOutset }} · 看 {{ cameraTuneShot.lookInset }}</p>
        <p><span>左右</span> 眼 {{ cameraTuneShot.eyeAlong }} · 看 {{ cameraTuneShot.lookAlong }}</p>
        <p><span>上下</span> 眼 {{ cameraTuneShot.eyeY }} · 看 {{ cameraTuneShot.lookY }}</p>
      </div>
      <div class="camera-tune-nudge">
        <span>眼睛高低</span>
        <button type="button" class="ghost" @click="nudgeTune({ eyeY: -0.05 })">↓</button>
        <button type="button" class="ghost" @click="nudgeTune({ eyeY: 0.05 })">↑</button>
        <span>看点高低</span>
        <button type="button" class="ghost" @click="nudgeTune({ lookY: -0.05 })">↓</button>
        <button type="button" class="ghost" @click="nudgeTune({ lookY: 0.05 })">↑</button>
      </div>
      <div class="camera-tune-nudge">
        <span>前后</span>
        <button type="button" class="ghost" @click="nudgeTune({ eyeOutset: -0.05 })">进</button>
        <button type="button" class="ghost" @click="nudgeTune({ eyeOutset: 0.05 })">退</button>
        <span>左右</span>
        <button type="button" class="ghost" @click="nudgeTune({ eyeAlong: -0.05 })">←</button>
        <button type="button" class="ghost" @click="nudgeTune({ eyeAlong: 0.05 })">→</button>
      </div>
      <div class="camera-tune-actions">
        <button type="button" class="primary" @click="saveCameraTuneSeat">保存本座</button>
        <button type="button" class="ghost" @click="copyCameraTunes">复制全部</button>
        <button type="button" class="ghost" @click="clearCameraTuneSeat">清除本座</button>
      </div>
      <pre class="camera-tune-json">{{ cameraTunePreview }}</pre>
    </aside>

    <div v-if="store.mySeat === null && room" class="watch-bar" :class="{ collapsed: !watchBarOpen }">
      <button type="button" class="watch-toggle" @click="toggleWatchBar">
        观战视角 <span>{{ watchBarOpen ? '收起' : '展开' }}</span>
      </button>
      <template v-if="watchBarOpen">
        <button type="button" class="watch-chip" :class="{ active: watchSeat === null }" @click="setWatchSeat(null)">
          鸟瞰
        </button>
        <button
          v-for="seat in seated"
          :key="seat.index"
          type="button"
          class="watch-chip"
          :class="{ active: watchSeat === seat.index }"
          @click="setWatchSeat(seat.index)"
        >
          {{ seat.index + 1 }} · {{ seat.name }}
        </button>
      </template>
    </div>

    <div v-if="showSeatSide" class="seat-side">
      <div class="seat-tools">
        <button v-if="store.mySeat !== null" type="button" class="ghost" @click="openExchange">兑换</button>
        <button v-if="canRebuy" type="button" class="primary" @click="store.rebuy()">补码</button>
        <button v-if="showDeal" type="button" class="primary" @click="dealManual">发牌</button>
        <button
          v-if="store.mySeat !== null || watchSeat !== null"
          type="button"
          class="ghost"
          @click="scene?.resetView()"
        >
          复位
        </button>
        <button
          v-if="canTuneCamera()"
          type="button"
          class="ghost desk-only-btn"
          :class="{ active: cameraTune }"
          @click="cameraTune ? stopCameraTune() : startCameraTune()"
        >
          {{ cameraTune ? '退出调视角' : '调视角' }}
        </button>
        <button v-if="store.mySeat !== null" type="button" @click="store.stand()">起身</button>
      </div>
      <AvatarPanel
        v-if="myAvatar && store.mySeat !== null"
        :class="{ 'yield-narrow': legal }"
        :avatar="myAvatar"
        @change="picking = { seat: null }"
      />
    </div>

    <CharacterPicker
      v-if="picking && room"
      :title="picking.seat === null ? '换个角色' : `入座 ${picking.seat + 1} 号位 · 选择你的角色`"
      :taken-characters="room.takenCharacters"
      :player-id="store.playerId"
      :current-id="myAvatar?.characterId ?? null"
      @pick="pickCharacter"
      @close="picking = null"
    />

    <p v-if="store.lastError" class="toast">{{ store.lastError }}</p>

    <div v-if="showReconnectOverlay" class="reconnect-overlay" role="status" aria-live="polite">
      <div class="reconnect-card">
        <div class="reconnect-spinner" aria-hidden="true" />
        <p>{{ reconnectLabel }}</p>
      </div>
    </div>

    <div
      v-if="leaveConfirmOpen"
      class="leave-confirm-root"
      role="dialog"
      aria-modal="true"
      aria-label="确认离开牌桌"
      @click.self="leaveConfirmOpen = false"
    >
      <div class="leave-confirm-card">
        <p>确定要退出这张牌桌吗？</p>
        <p class="leave-confirm-hint">退出后将离开座位；若牌局进行中，可能被记为弃牌。</p>
        <div class="leave-confirm-actions">
          <button type="button" class="ghost" @click="leaveConfirmOpen = false">再想想</button>
          <button type="button" class="primary" @click="leave">退出房间</button>
        </div>
      </div>
    </div>

    <div
      v-if="joinError || store.replaced || store.roomClosedReason || auth.kickNotice"
      class="blocker"
    >
      <div class="blocker-card">
        <p>
          {{
            auth.kickNotice
              ? auth.kickNotice
              : store.roomClosedReason
                ? store.roomClosedReason
                : store.replaced
                  ? '你在另一个窗口进入了这张牌桌'
                  : `进不去这张牌桌：${joinError}`
          }}
        </p>
        <button type="button" class="primary" @click="leave">回到大厅</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.table-page {
  position: fixed;
  inset: 0;
  overflow: hidden;
}

.table-page.immersive,
.table-page.is-fullscreen {
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  max-height: 100dvh;
}

.stage {
  position: absolute;
  inset: 0;
  isolation: isolate;
}

.rotate-gate {
  position: absolute;
  z-index: 40;
  inset: 0;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 10px;
  padding: 28px 24px;
  background: rgba(6, 8, 10, 0.92);
  color: #f2ebe0;
  text-align: center;
}

.rotate-icon {
  margin: 0;
  font-size: 42px;
  line-height: 1;
  color: var(--gold);
}

.rotate-gate strong {
  font-size: 20px;
  color: var(--gold);
}

.rotate-gate p {
  margin: 0;
  max-width: 16em;
  font-size: 14px;
  line-height: 1.45;
  color: var(--text-dim);
}

.rotate-gate .primary,
.rotate-gate .ghost {
  margin-top: 6px;
  min-width: 180px;
  min-height: 44px;
  padding: 10px 18px;
}

.fullscreen-toast {
  z-index: 50;
}

.hud {
  position: absolute;
  z-index: 2;
}

.short {
  display: none;
}

.hud-top {
  top: 16px;
  left: 16px;
  right: 16px;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  pointer-events: none;
}

.hud-top > * {
  pointer-events: auto;
}

.room-chip {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 8px 8px 16px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  backdrop-filter: blur(8px);
}

.room-label {
  color: var(--text-dim);
  font-size: 12px;
}

.room-code {
  font-size: 22px;
  letter-spacing: 0.18em;
  font-variant-numeric: tabular-nums;
  color: var(--gold);
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.board-strip {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 4px;
  pointer-events: none;
  transform: translate(-50%, -50%);
}

.stage-chip {
  margin-right: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.42);
  color: rgba(244, 231, 195, 0.9);
  font-size: 11px;
  letter-spacing: 0.06em;
  white-space: nowrap;
}

.street-pause {
  position: absolute;
  left: 50%;
  top: calc(50% + 22px);
  z-index: 2;
  margin: 0;
  padding: 2px 10px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.45);
  color: #f3e6c8;
  font-size: 12px;
  letter-spacing: 0.04em;
  pointer-events: none;
  transform: translateX(-50%);
  white-space: nowrap;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
}

.icon-btn svg {
  width: 18px;
  height: 18px;
}

.board-pip {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 38px;
  border-radius: 4px;
  background: #f6f1e8;
  color: #1c1c1c;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
  line-height: 1;
}

.board-pip b {
  font-size: 12px;
  font-weight: 700;
}

.board-pip i {
  margin-top: 1px;
  font-style: normal;
  font-size: 11px;
}

.board-pip.red {
  color: #c23a3a;
}

.board-pip.empty {
  background: transparent;
  border: 1.5px dashed rgba(255, 231, 160, 0.55);
  box-shadow: none;
}

.reconnect-overlay {
  position: fixed;
  inset: 0;
  z-index: 35;
  display: grid;
  place-items: center;
  background: rgba(4, 8, 6, 0.55);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.reconnect-card {
  display: grid;
  justify-items: center;
  gap: 14px;
  padding: 22px 28px;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(12, 18, 14, 0.92);
  color: var(--text);
  font-size: 15px;
}

.reconnect-card p {
  margin: 0;
}

.reconnect-spinner {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  border: 3px solid rgba(255, 231, 160, 0.22);
  border-top-color: var(--gold);
  animation: reconnect-spin 0.8s linear infinite;
}

@keyframes reconnect-spin {
  to {
    transform: rotate(360deg);
  }
}

.roster-toggle {
  display: none;
}

.roster-scrim {
  display: none;
}

.roster-close {
  display: none;
}

.roster {
  top: 84px;
  right: 16px;
  min-width: 220px;
  max-height: calc(100vh - 120px);
  overflow: auto;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  backdrop-filter: blur(8px);
  font-size: 14px;
}

.roster.collapsed {
  min-width: 0;
  max-height: none;
  padding: 8px 12px;
}

.roster-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.roster-collapse {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  color: var(--gold);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.roster-collapse .chev {
  color: var(--text-dim);
  font-weight: 400;
}

.roster-title {
  margin: 0 0 6px;
  color: var(--text-dim);
  font-size: 12px;
}

.roster ul {
  margin: 0 0 10px;
  padding: 0;
  list-style: none;
}

.roster ul:last-child {
  margin-bottom: 0;
}

.roster li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 0;
}

.roster li.offline {
  opacity: 0.7;
}

.roster-seat {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--line);
  font-size: 11px;
  flex: none;
}

.roster-body {
  min-width: 0;
  flex: 1;
  display: grid;
  gap: 2px;
}

.roster-name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
}

.roster-stats {
  color: var(--text-dim);
  font-size: 11px;
  line-height: 1.3;
}

.roster-tag {
  color: var(--gold);
  font-size: 12px;
}

.roster-tag.dim {
  color: var(--text-dim);
}

.roster-tag.warn {
  color: #ff9a8a;
}

.roster-remove {
  margin-left: auto;
  padding: 0 6px;
  border: none;
  background: none;
  color: var(--text-dim);
  font-size: 15px;
  line-height: 1;
  flex: none;
}

.roster-remove:hover {
  color: #ff9a8a;
}

.add-bot {
  width: 100%;
  margin-top: 8px;
  padding: 5px 0;
  font-size: 12px;
}


.records {
  max-width: 180px;
}

.records li {
  display: block;
  color: var(--text-dim);
  font-size: 11px;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.watch-bar {
  position: absolute;
  z-index: 2;
  left: 50%;
  bottom: 20px;
  transform: translateX(-50%);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  max-width: min(720px, calc(100vw - 32px));
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  backdrop-filter: blur(8px);
}

.watch-bar.collapsed {
  padding: 6px 10px;
}

.watch-toggle {
  margin: 0 2px 0 4px;
  padding: 0;
  border: none;
  background: none;
  color: var(--gold);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.watch-toggle span {
  margin-left: 6px;
  color: var(--text-dim);
  font-weight: 400;
}

.watch-chip {
  border: 1px solid transparent;
  border-radius: 999px;
  padding: 5px 10px;
  background: rgba(255, 255, 255, 0.04);
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.watch-chip:hover {
  border-color: rgba(214, 178, 94, 0.35);
}

.watch-chip.active {
  border-color: var(--gold);
  color: var(--gold);
  background: rgba(214, 178, 94, 0.12);
}

.camera-tune {
  position: absolute;
  z-index: 6;
  left: 16px;
  top: 72px;
  width: min(320px, calc(100vw - 32px));
  display: grid;
  gap: 8px;
  padding: 12px 12px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  backdrop-filter: blur(10px);
}

.camera-tune-title {
  margin: 0;
  color: var(--gold);
  font-size: 13px;
  font-weight: 700;
}

.camera-tune-help {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.camera-tune-axes {
  display: grid;
  gap: 2px;
  margin: 0;
  color: var(--text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.camera-tune-axes p {
  margin: 0;
}

.camera-tune-axes span {
  display: inline-block;
  min-width: 2em;
  color: var(--gold);
  font-weight: 700;
}

.camera-tune-nudge {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  color: var(--text-dim);
  font-size: 12px;
}

.camera-tune-nudge .ghost {
  min-width: 32px;
  padding: 4px 8px;
}

.camera-tune-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.camera-tune-actions .ghost.active {
  border-color: var(--gold);
  color: var(--gold);
}

.camera-tune-json {
  margin: 0;
  max-height: 160px;
  overflow: auto;
  padding: 8px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.35);
  color: #d7dde8;
  font-size: 11px;
  line-height: 1.35;
  white-space: pre-wrap;
  word-break: break-all;
}

.hud-bottom {
  left: 50%;
  bottom: 14px;
  width: max-content;
  max-width: min(640px, calc(100vw - 24px));
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: none;
  background: transparent;
  pointer-events: none;
}

.hud-bottom > * {
  pointer-events: auto;
}

.me-status {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: baseline;
  gap: 6px 12px;
  max-width: min(520px, calc(100vw - 28px));
  padding: 7px 14px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  background: rgba(8, 10, 12, 0.78);
  backdrop-filter: blur(10px);
  color: #e8edf4;
  font-size: 13px;
  line-height: 1.2;
  pointer-events: none;
}

.me-stack strong {
  color: #f3dfa6;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

.me-role {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(214, 178, 94, 0.55);
  background: rgba(214, 178, 94, 0.14);
  color: #ffe08a;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.me-blinds,
.me-pot {
  color: #b8c0cc;
  font-variant-numeric: tabular-nums;
}

.seat-side {
  position: absolute;
  z-index: 2;
  left: 16px;
  bottom: 20px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  max-width: min(320px, calc(100vw - 32px));
}

.seat-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.seat-tools button {
  padding: 6px 12px;
  border-color: rgba(255, 255, 255, 0.22);
  background: rgba(0, 0, 0, 0.72);
  font-size: 13px;
}

.seat-tools button:hover:not(:disabled) {
  background: rgba(0, 0, 0, 0.84);
}

.seat-tools button.primary,
.seat-tools button.primary:hover:not(:disabled) {
  border-color: transparent;
  background: var(--felt);
}

.seat-tools button.primary:hover:not(:disabled) {
  background: #26905f;
}

.seat-tools button.active {
  border-color: var(--gold);
  color: var(--gold);
}

.seat-side :deep(.avatar-panel) {
  position: static;
}

.result-banner {
  position: absolute;
  z-index: 2;
  top: 72px;
  left: 50%;
  transform: translateX(-50%);
  display: grid;
  gap: 10px;
  min-width: min(420px, 86vw);
  padding: 12px 22px 14px;
  border: 1px solid rgba(214, 178, 94, 0.7);
  border-radius: 14px;
  background: rgba(12, 10, 6, 0.9);
  color: #f3dfa6;
  text-align: center;
  pointer-events: none;
  animation: banner-in 0.35s ease-out;
}

.result-pot {
  display: grid;
  gap: 4px;
}

.result-hand {
  margin: 0;
  color: #ffe08a;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.04em;
}

.result-lineup {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
  min-width: min(280px, 72vw);
}

.result-row {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 8px 12px;
  align-items: baseline;
  margin: 0;
  padding: 4px 2px;
  font-size: 15px;
  color: rgba(232, 215, 168, 0.72);
}

.result-row.win {
  color: #f4e7c3;
  font-weight: 600;
}

.result-seat {
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
}

.result-rank {
  text-align: left;
  opacity: 0.92;
}

.result-win {
  color: #ffe08a;
  font-variant-numeric: tabular-nums;
}

.result-lose {
  font-size: 12px;
  opacity: 0.55;
}

.result-cards {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.result-card {
  min-width: 2.1em;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.1);
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.result-card.red {
  color: #ff8d8d;
}

.result-card.black {
  color: #f4efe4;
}

.result-wait {
  display: grid;
  gap: 6px;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid rgba(214, 178, 94, 0.28);
}

.result-wait-row {
  display: flex;
  justify-content: center;
  align-items: baseline;
  gap: 12px;
}

.result-wait-count {
  font-size: 28px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #ffe08a;
  letter-spacing: 0.02em;
  line-height: 1;
}

.result-wait-ready {
  font-size: 13px;
  color: #cbb88a;
}

.result-wait-hint {
  margin: 0;
  font-size: 13px;
  color: #a89870;
}

.result-wait-btn {
  justify-self: center;
  margin-top: 2px;
  padding: 6px 14px;
  border: 1px solid rgba(214, 178, 94, 0.55);
  border-radius: 8px;
  background: rgba(255, 220, 120, 0.12);
  color: #f3dfa6;
  font-size: 13px;
  cursor: pointer;
  pointer-events: auto;
}

.result-wait-btn:hover {
  background: rgba(255, 220, 120, 0.22);
}

@keyframes banner-in {
  from {
    opacity: 0;
    transform: translate(-50%, -8px);
  }
}

@media (max-width: 720px) {
  .table-page {
    padding:
      env(safe-area-inset-top, 0)
      env(safe-area-inset-right, 0)
      env(safe-area-inset-bottom, 0)
      env(safe-area-inset-left, 0);
  }

  .full {
    display: none;
  }

  .short {
    display: inline;
  }

  .hud-top {
    top: max(8px, env(safe-area-inset-top, 0px));
    left: 8px;
    right: 8px;
    gap: 8px;
  }

  .room-chip {
    gap: 8px;
    padding: 6px 6px 6px 10px;
  }

  .room-label {
    display: none;
  }

  .room-code {
    font-size: 16px;
    letter-spacing: 0.12em;
  }

  .room-chip .ghost {
    padding: 4px 10px;
    font-size: 12px;
  }

  .top-actions {
    gap: 4px;
  }

  .top-actions .ghost {
    padding: 6px 10px;
    font-size: 12px;
  }

  .desk-only-btn {
    display: none;
  }

  .roster-toggle {
    display: inline-flex;
  }

  .board-pip {
    width: 22px;
    height: 30px;
  }

  .board-pip b {
    font-size: 10px;
  }

  .board-pip i {
    font-size: 9px;
  }

  .icon-btn {
    width: 30px;
    height: 30px;
  }

  .roster-scrim {
    display: block;
    position: absolute;
    z-index: 5;
    inset: 0;
    border: none;
    border-radius: 0;
    background: rgba(4, 6, 8, 0.55);
  }

  .roster {
    top: auto;
    right: 0;
    bottom: 0;
    left: auto;
    z-index: 6;
    width: min(300px, 86vw);
    min-width: 0;
    max-height: none;
    height: 100%;
    padding:
      max(16px, env(safe-area-inset-top, 0px))
      max(14px, env(safe-area-inset-right, 0px))
      max(16px, env(safe-area-inset-bottom, 0px))
      14px;
    border-radius: 16px 0 0 16px;
    transform: translateX(105%);
    transition: transform 0.2s ease-out;
    pointer-events: none;
  }

  .roster.open {
    transform: translateX(0);
    pointer-events: auto;
  }

  .roster-close {
    display: inline-flex;
    padding: 4px 10px;
    font-size: 12px;
  }

  .roster-head {
    margin-bottom: 10px;
  }

  /* Mobile drawer always shows the full list; collapse is desktop-only. */
  .roster.collapsed {
    min-width: 0;
    max-height: none;
    padding:
      max(16px, env(safe-area-inset-top, 0px))
      max(14px, env(safe-area-inset-right, 0px))
      max(16px, env(safe-area-inset-bottom, 0px))
      14px;
  }

  .roster-collapse {
    pointer-events: none;
  }

  .roster-collapse .chev {
    display: none;
  }

  .yield-narrow,
  :deep(.avatar-panel) {
    display: none !important;
  }

  .watch-bar {
    left: 8px;
    right: 8px;
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
    transform: none;
    max-width: none;
    border-radius: 14px;
    justify-content: flex-start;
  }

  .seat-side {
    left: 8px;
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
  }

  .hud-bottom {
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
    max-width: calc(100vw - 16px);
  }

  .result-banner {
    top: max(64px, calc(env(safe-area-inset-top, 0px) + 56px));
    left: 12px;
    right: 12px;
    width: auto;
    transform: none;
    font-size: 13px;
    padding: 8px 12px;
  }

  .toast {
    bottom: max(120px, calc(env(safe-area-inset-bottom, 0px) + 100px));
    left: 16px;
    right: 16px;
    transform: none;
    text-align: center;
  }
}

/* Phone landscape: keep the felt open; chrome stays as chips / drawers. */
.table-page.phone-landscape {
  padding:
    env(safe-area-inset-top, 0)
    env(safe-area-inset-right, 0)
    env(safe-area-inset-bottom, 0)
    env(safe-area-inset-left, 0);
}

.table-page.phone-landscape .full {
  display: none;
}

.table-page.phone-landscape .short {
  display: inline;
}

.table-page.phone-landscape .hud-top {
  top: max(6px, env(safe-area-inset-top, 0px));
  left: max(8px, env(safe-area-inset-left, 0px));
  right: max(8px, env(safe-area-inset-right, 0px));
  gap: 6px;
}

.table-page.phone-landscape .room-label {
  display: none;
}

.table-page.phone-landscape .room-chip {
  gap: 6px;
  padding: 4px 4px 4px 10px;
}

.table-page.phone-landscape .room-code {
  font-size: 14px;
  letter-spacing: 0.1em;
}

.table-page.phone-landscape .room-chip .ghost,
.table-page.phone-landscape .top-actions .ghost {
  padding: 4px 8px;
  font-size: 11px;
}

.table-page.phone-landscape .top-actions {
  gap: 4px;
}

.table-page.phone-landscape .board-strip {
  gap: 3px;
}

.table-page.phone-landscape .board-pip {
  width: 20px;
  height: 28px;
}

.table-page.phone-landscape .board-pip b {
  font-size: 9px;
}

.table-page.phone-landscape .board-pip i {
  font-size: 8px;
}

.table-page.phone-landscape .icon-btn {
  width: 28px;
  height: 28px;
}

.table-page.phone-landscape .roster-toggle {
  display: inline-flex;
}

.table-page.phone-landscape .roster-scrim {
  display: block;
  position: absolute;
  z-index: 5;
  inset: 0;
  border: none;
  border-radius: 0;
  background: rgba(4, 6, 8, 0.55);
}

.table-page.phone-landscape .roster {
  top: 0;
  right: 0;
  bottom: 0;
  left: auto;
  z-index: 6;
  width: min(280px, 48vw);
  min-width: 0;
  max-height: none;
  height: 100%;
  padding:
    max(12px, env(safe-area-inset-top, 0px))
    max(12px, env(safe-area-inset-right, 0px))
    max(12px, env(safe-area-inset-bottom, 0px))
    12px;
  border-radius: 14px 0 0 14px;
  transform: translateX(105%);
  transition: transform 0.2s ease-out;
  pointer-events: none;
}

.table-page.phone-landscape .roster.open {
  transform: translateX(0);
  pointer-events: auto;
}

.table-page.phone-landscape .roster-close {
  display: inline-flex;
  padding: 4px 8px;
  font-size: 11px;
}

.table-page.phone-landscape .roster-collapse {
  pointer-events: none;
}

.table-page.phone-landscape .roster-collapse .chev {
  display: none;
}

.table-page.phone-landscape .desk-only-btn {
  display: none;
}

.table-page.phone-landscape .seat-side {
  left: max(8px, env(safe-area-inset-left, 0px));
  bottom: max(6px, env(safe-area-inset-bottom, 0px));
}

.table-page.phone-landscape .seat-tools button {
  min-height: 34px;
  padding: 4px 8px;
  font-size: 12px;
}

.table-page.phone-landscape .hud-bottom {
  bottom: max(6px, env(safe-area-inset-bottom, 0px));
  max-width: calc(100vw - 16px);
}

.table-page.phone-landscape .me-status {
  max-width: min(420px, calc(100vw - 20px));
  padding: 5px 10px;
  font-size: 12px;
  gap: 4px 8px;
}

.table-page.phone-landscape .watch-bar {
  left: auto;
  right: max(8px, env(safe-area-inset-right, 0px));
  bottom: max(6px, env(safe-area-inset-bottom, 0px));
  transform: none;
  max-width: min(280px, 42vw);
  border-radius: 12px;
}

.table-page.phone-landscape .result-banner {
  top: max(44px, calc(env(safe-area-inset-top, 0px) + 40px));
  left: 50%;
  right: auto;
  width: auto;
  max-width: min(360px, 70vw);
  transform: translateX(-50%);
  font-size: 12px;
  padding: 6px 12px;
}

.table-page.phone-landscape .toast {
  bottom: max(64px, calc(env(safe-area-inset-bottom, 0px) + 56px));
  left: 50%;
  right: auto;
  transform: translateX(-50%);
}


.table-page.phone-landscape :deep(.coach) {
  top: max(44px, calc(env(safe-area-inset-top, 0px) + 40px));
  left: max(8px, env(safe-area-inset-left, 0px));
  max-width: min(260px, 40vw);
}

.exchange-layer {
  position: absolute;
  inset: 0;
  z-index: 12;
  display: grid;
  place-items: center;
  padding: 20px;
}

.exchange-scrim {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(6, 8, 10, 0.55);
  cursor: pointer;
}

.exchange-card {
  position: relative;
  width: min(420px, 100%);
  padding: 18px 18px 16px;
  border-radius: 16px;
  background: rgba(18, 22, 24, 0.96);
  color: #f2ebe0;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
}

.exchange-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.exchange-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}

.exchange-note,
.exchange-hint,
.exchange-warn {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.45;
  opacity: 0.85;
}

.exchange-warn {
  color: #f0b070;
  opacity: 1;
}

.exchange-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin: 0 0 14px;
}

.exchange-stats div {
  padding: 10px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
}

.exchange-stats dt {
  font-size: 11px;
  opacity: 0.65;
}

.exchange-stats dd {
  margin: 4px 0 0;
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.exchange-count {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  font-size: 13px;
}

.exchange-count input {
  width: 96px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(0, 0, 0, 0.28);
  color: inherit;
}

.exchange-actions {
  display: grid;
  gap: 8px;
}

.exchange-actions .primary:disabled,
.exchange-actions .ghost:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.exchange-hint {
  margin-top: 12px;
  margin-bottom: 0;
  opacity: 0.55;
  font-size: 12px;
}

.toast {
  position: absolute;
  z-index: 3;
  left: 50%;
  bottom: 108px;
  transform: translateX(-50%);
  margin: 0;
  padding: 8px 16px;
  border-radius: 999px;
  background: var(--danger);
  color: #fff;
  font-size: 14px;
}

.leave-confirm-root {
  position: absolute;
  z-index: 36;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(4, 8, 6, 0.55);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.leave-confirm-card {
  width: min(360px, 100%);
  display: grid;
  gap: 10px;
  padding: 22px 24px;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(12, 18, 14, 0.94);
  color: var(--text);
}

.leave-confirm-card > p {
  margin: 0;
  font-size: 16px;
}

.leave-confirm-hint {
  color: var(--text-dim);
  font-size: 13px !important;
  line-height: 1.5;
}

.leave-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 8px;
}

.blocker {
  position: absolute;
  z-index: 4;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(4, 6, 8, 0.7);
}

.blocker-card {
  display: grid;
  gap: 16px;
  justify-items: start;
  padding: 24px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--bg);
}

.blocker-card p {
  margin: 0;
}
</style>
