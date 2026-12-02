<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CUSTOM_AVATAR_ID } from '../../shared/avatars.js'
import { formatCard, SEAT_COUNT } from '../../shared/cards.js'
import { DEFAULT_PLAQUE_VALUE, formatChipValue, looseChipValue } from '../../shared/chips.js'
import { stopSpeech, unlockSpeech, speakCalloutNow, calloutForAction } from '../audio/callouts.js'
import { isMuted, setMuted, unlockAudio } from '../audio/sfx.js'
import ActionBar from '../components/ActionBar.vue'
import ActionCallout from '../components/ActionCallout.vue'
import AvatarPanel from '../components/AvatarPanel.vue'
import CharacterPicker from '../components/CharacterPicker.vue'
import CoachPanel from '../components/CoachPanel.vue'
import SettingsPanel from '../components/SettingsPanel.vue'
import { useRoomStore } from '../stores/room'
import { PokerScene } from '../three/PokerScene'
import { usePanelOpen } from '../ui/panelOpen.js'

const STAGE_LABELS = {
  idle: '等待开局',
  preflop: '翻牌前',
  flop: '翻牌',
  turn: '转牌',
  river: '河牌',
  showdown: '摊牌',
}
const route = useRoute()
const router = useRouter()
const store = useRoomStore()
const stageEl = ref(null)
const joinError = ref('')
const copied = ref(false)
// null = closed, { seat } = choosing before sitting, { seat: null } = changing character.
const picking = ref(null)
const muted = ref(isMuted())
const rosterOpen = ref(false)
const settingsOpen = ref(false)
const exchangeOpen = ref(false)
const exchangeCount = ref(1)
const B_LONG_MS = 420
let bKeyTimer = null
let bLongFired = false
const botPickerOpen = ref(false)
/** Spectator camera seat; null = free bird's-eye. */
const watchSeat = ref(null)
const { open: watchBarOpen, toggle: toggleWatchBar } = usePanelOpen('watchBar', true)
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
}

const code = computed(() => String(route.params.code))
const room = computed(() => store.room)
const stage = computed(() => room.value?.stage ?? 'idle')
const seated = computed(() => room.value?.seats.filter((s) => s.playerId) ?? [])
const myCards = computed(() => {
  const seat = room.value?.seats[store.mySeat]
  return seat?.cards?.length ? seat.cards.map(formatCard).join('  ') : ''
})
const inviteUrl = computed(() => {
  const base = store.shareUrls[0] ?? location.origin
  return `${base}/table/${code.value}`
})
const handLive = computed(() => stage.value !== 'idle' && stage.value !== 'showdown')
const game = computed(() => room.value?.game ?? null)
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
const potLines = computed(() => {
  const pots = game.value?.pots ?? []
  if (!handLive.value || !pots.length) return []
  const pending = (room.value?.seats ?? []).reduce((sum, seat) => sum + (seat.bet ?? 0), 0)
  if (pots.length === 1) {
    const settled = Math.max(0, pots[0].amount - pending)
    return settled > 0 ? [`${pots[0].label} ${settled}`] : []
  }
  return pots.filter((p) => p.amount > 0).map((p) => `${p.label} ${p.amount}`)
})
const botStyles = computed(() => game.value?.botStyles ?? [])
const result = computed(() => (stage.value === 'showdown' ? game.value?.result : null))
const resultLines = computed(() =>
  (result.value?.pots ?? []).map((pot, i, pots) => {
    const names = pot.winners.map((w) => w.name).join('、')
    const label = pots.length > 1 ? (i === 0 ? '主池' : `边池 ${i}`) : '底池'
    const how = pot.handName ? `，${pot.handName}` : ''
    return `${names} 赢得${label} ${pot.amount}${how}`
  }),
)
const now = ref(Date.now())
const clock = setInterval(() => (now.value = Date.now()), 250)
onBeforeUnmount(() => clearInterval(clock))

const nextHandIn = computed(() => {
  const at = game.value?.nextHandAt
  if (!at) return null
  return Math.max(0, Math.ceil((at - (now.value + store.clockOffset)) / 1000))
})

const hint = computed(() => {
  if (!room.value) return '正在进入牌桌…'
  if (store.mySeat === null) {
    return watchSeat.value === null
      ? '旁观可自由旋转；点有人的椅子或下方座位可切换到该玩家视角'
      : `正在以 ${watchSeat.value + 1} 号位视角观看 · 点「鸟瞰」返回总览`
  }
  if (!handLive.value) {
    if (seated.value.filter((s) => s.stack > 0).length < 2) {
      return canRebuy.value ? '筹码不足，先补码或等对手入座' : '至少两人有筹码入座就会自动开局'
    }
    if (!game.value?.autoDeal) {
      return room.value.canControl ? '自动发牌已暂停，点「发一手」或在设置里重新开启' : '自动发牌已暂停，等房主发牌'
    }
    if (nextHandIn.value !== null) {
      return stage.value === 'showdown' ? `${nextHandIn.value}s 后发下一手` : `${nextHandIn.value}s 后开局`
    }
    return '即将自动开局…'
  }
  const turn = game.value?.toAct
  if (turn !== null && turn !== store.mySeat) {
    const actor = room.value.seats[turn]
    if (actor && !actor.bot && !actor.connected) return `${actor.name} 断线中，约 8 秒后自动托管行动`
    return `等待 ${actor?.name ?? ''} 行动`
  }
  return ''
})
const viewHint = computed(() =>
  typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches
    ? '拖动环顾 · 双击复位'
    : '拖动环顾 · 滚轮前倾/后靠 · 双击复位',
)
const blindsText = computed(() => (game.value ? `盲注 ${game.value.smallBlind}/${game.value.bigBlind}` : ''))

const myAvatar = computed(() => (store.me?.avatar?.characterId ? store.me.avatar : null))

function pushToScene() {
  if (!scene || !room.value) return
  scene.update({
    ...room.value,
    mySeat: store.mySeat,
    avatarImages: store.avatarImages,
    clockOffset: store.clockOffset,
  })
}

watch([room, () => store.avatarImages], pushToScene)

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

function pickCustom({ image, anchors }) {
  const { seat } = picking.value
  picking.value = null
  store.setCustomAvatar(image, anchors)
  if (seat !== null) store.sit(seat, CUSTOM_AVATAR_ID)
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

onMounted(async () => {
  scene = new PokerScene(stageEl.value, {
    onSeatClick: (seat) => (picking.value = { seat }),
    onWatchSeat: (seat) => {
      watchSeat.value = seat
    },
    onDealerClick: () => openExchange(),
    onChipPlay: ({ action, reverse }) => store.chipPlay(action, { reverse }),
  })
  pushToScene()
  window.addEventListener('keydown', onExchangeKeyDown)
  window.addEventListener('keyup', onExchangeKeyUp)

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
  clearInterval(cameraTuneTimer)
  cameraTuneTimer = null
  clearTimeout(bKeyTimer)
  window.removeEventListener('keydown', onExchangeKeyDown)
  window.removeEventListener('keyup', onExchangeKeyUp)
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

function leave() {
  store.leaveRoom()
  router.push({ name: 'lobby' })
}

function addBotWithStyle(styleId) {
  botPickerOpen.value = false
  store.addBot(undefined, styleId)
}

function dealManual() {
  store.startHand()
}
</script>

<template>
  <div class="table-page" @pointerdown="unlockOnGesture" @keydown="unlockOnGesture">
    <div ref="stageEl" class="stage" />

    <header class="hud hud-top">
      <div class="room-chip">
        <span class="room-label">牌桌编号</span>
        <strong class="room-code">{{ code }}</strong>
        <button type="button" class="ghost" @click="copyInvite">
          {{ copied ? '已复制' : '复制邀请链接' }}
        </button>
      </div>
      <div class="top-actions">
        <span v-if="store.connection !== 'open'" class="badge">重连中</span>
        <button v-if="room" type="button" class="ghost roster-toggle" @click="rosterOpen = !rosterOpen">
          名单 {{ seated.length }}/9
        </button>
        <button v-if="room" type="button" class="ghost" @click="settingsOpen = true">设置</button>
        <button type="button" class="ghost" @click="toggleMute">{{ muted ? '开声' : '静音' }}</button>
        <button type="button" class="ghost" @click="leave">离开</button>
      </div>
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
          </li>
        </ul>
        <button
          v-if="room.canControl && seated.length < 9"
          type="button"
          class="ghost add-bot"
          @click="botPickerOpen = !botPickerOpen"
        >
          + 加一个电脑对手
        </button>
        <div v-if="botPickerOpen && room.canControl" class="bot-styles">
          <button
            v-for="style in botStyles"
            :key="style.id"
            type="button"
            class="ghost bot-style"
            @click="addBotWithStyle(style.id)"
          >
            <strong>{{ style.name }}</strong>
            <span>{{ style.hint }}</span>
          </button>
        </div>
        <template v-if="room.records?.length">
          <p class="roster-title">最近战绩</p>
          <ul class="records">
            <li v-for="entry in room.records.slice(-5).reverse()" :key="entry.handId">
              #{{ entry.handId }}
              {{ entry.pots.map((p) => p.winners.map((w) => w.name).join('、') + ' +' + p.amount).join(' · ') }}
            </li>
          </ul>
        </template>
        <template v-if="room.spectators.length">
          <p class="roster-title">旁观</p>
          <ul>
            <li v-for="p in room.spectators" :key="p.playerId" :class="{ offline: !p.connected }">
              {{ p.name }}
            </li>
          </ul>
        </template>
      </template>
    </aside>

    <CoachPanel v-if="coach" v-bind="coach" />

    <SettingsPanel
      v-if="room && game"
      :open="settingsOpen"
      :can-edit="room.canControl"
      :locked="handLive"
      :config="game"
      @close="settingsOpen = false"
      @save="store.setConfig($event)"
      @toggle-auto-deal="store.setAutoDeal($event)"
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
            <dd>{{ mySeatState?.stack ?? 0 }}</dd>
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

    <ActionCallout v-if="room" :seats="room.seats" :hand-id="room.handId" :my-seat="store.mySeat" />

    <div v-if="resultLines.length" class="result-banner">
      <p v-for="line in resultLines" :key="line">{{ line }}</p>
    </div>

    <footer class="hud hud-bottom" :class="{ acting: legal }">
      <ActionBar
        v-if="legal && mySeatState"
        :legal="legal"
        :pot="game.pot"
        :stack="mySeatState.stack"
        :bet="mySeatState.bet"
        :deadline="game.actionDeadline"
        :clock-offset="store.clockOffset"
        :action-seconds="game.actionSeconds"
        :action-duration-ms="game.actionDurationMs"
        :action-phase="game.actionPhase"
        @act="act"
      />
      <div class="status">
        <p class="stage-name">
          {{ STAGE_LABELS[stage] }}
          <span v-if="potLines.length" class="pot">{{ potLines.join(' · ') }}</span>
          <span v-else-if="handLive && game" class="pot">底池 {{ game.pot }}</span>
          <span class="blinds">{{ blindsText }}</span>
          <span v-if="game && !game.autoDeal" class="paused">暂停发牌</span>
        </p>
        <p v-if="myCards" class="my-cards">我的手牌 {{ myCards }}</p>
        <p v-if="mySeatState" class="hint">
          我的筹码 {{ mySeatState.stack }}
          <template v-if="myPlaques"> · 方形 {{ myPlaques }}×{{ plaqueLabel }}</template>
        </p>
        <button
          v-if="store.mySeat !== null"
          type="button"
          class="ghost"
          @click="openExchange"
        >
          兑换 B
        </button>
        <p v-if="hint" class="hint">{{ hint }}</p>
        <p v-else-if="store.mySeat !== null && !legal" class="hint">{{ viewHint }}</p>
      </div>
      <div class="actions">
        <button
          v-if="room?.canControl && !handLive && !game?.autoDeal && seated.filter((s) => s.stack > 0).length >= 2"
          type="button"
          class="primary"
          @click="dealManual"
        >
          发一手
        </button>
        <button v-if="canRebuy" type="button" class="primary" @click="store.rebuy()">
          补码 {{ game.buyIn }}
        </button>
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
          class="ghost"
          :class="{ active: cameraTune }"
          @click="cameraTune ? stopCameraTune() : startCameraTune()"
        >
          {{ cameraTune ? '退出调视角' : '调视角' }}
        </button>
        <button v-if="store.mySeat !== null" type="button" @click="store.stand()">起身</button>
      </div>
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

    <AvatarPanel
      v-if="myAvatar && store.mySeat !== null"
      :class="{ 'yield-narrow': legal }"
      :avatar="myAvatar"
      :images="store.avatarImages"
      :clock-offset="store.clockOffset"
      @toggle="store.setAccessory"
      @light="store.lightCigarette"
      @stub="store.stubCigarette"
      @change="picking = { seat: null }"
    />

    <CharacterPicker
      v-if="picking && room"
      :title="picking.seat === null ? '换个角色' : `入座 ${picking.seat + 1} 号位 · 选择你的角色`"
      :taken-characters="room.takenCharacters"
      :player-id="store.playerId"
      :current-id="myAvatar?.characterId ?? null"
      @pick="pickCharacter"
      @pick-custom="pickCustom"
      @close="picking = null"
    />

    <p v-if="store.lastError" class="toast">{{ store.lastError }}</p>

    <div v-if="joinError || store.replaced" class="blocker">
      <div class="blocker-card">
        <p>{{ store.replaced ? '你在另一个窗口进入了这张牌桌' : `进不去这张牌桌：${joinError}` }}</p>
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

.stage {
  position: absolute;
  inset: 0;
  isolation: isolate;
}

.hud {
  position: absolute;
  z-index: 2;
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

.badge {
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--danger);
  color: #fff;
  font-size: 13px;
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

.bot-styles {
  display: grid;
  gap: 6px;
  margin-top: 8px;
}

.bot-style {
  display: grid;
  gap: 2px;
  padding: 8px 10px;
  text-align: left;
}

.bot-style strong {
  color: var(--gold);
  font-size: 13px;
}

.bot-style span {
  color: var(--text-dim);
  font-size: 11px;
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

.camera-tune-actions .ghost.active,
.actions .ghost.active {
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

/* Kept in the corner: the bottom centre of the screen is where my own cards land. */
.hud-bottom {
  right: 16px;
  bottom: 20px;
  max-width: min(360px, calc(100vw - 32px));
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 10px 20px;
  padding: 12px 12px 12px 18px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  backdrop-filter: blur(8px);
}

.hud-bottom.acting {
  width: min(400px, calc(100vw - 32px));
  max-width: none;
}

.stage-name .paused {
  margin-left: 10px;
  color: #ff9a8a;
  font-size: 12px;
}

.stage-name .pot {
  margin-left: 10px;
  color: var(--gold);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.stage-name .blinds {
  margin-left: 10px;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 400;
}

.result-banner {
  position: absolute;
  z-index: 2;
  top: 72px;
  left: 50%;
  transform: translateX(-50%);
  display: grid;
  gap: 4px;
  padding: 10px 22px;
  border: 1px solid rgba(214, 178, 94, 0.6);
  border-radius: 14px;
  background: rgba(12, 10, 6, 0.85);
  color: #f3dfa6;
  font-size: 15px;
  text-align: center;
  pointer-events: none;
  animation: banner-in 0.35s ease-out;
}

.result-banner p {
  margin: 0;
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

  .roster-toggle {
    display: inline-flex;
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
    bottom: max(88px, calc(env(safe-area-inset-bottom, 0px) + 80px));
    transform: none;
    max-width: none;
    border-radius: 14px;
    justify-content: flex-start;
  }

  .hud-bottom,
  .hud-bottom.acting {
    top: auto;
    left: 8px;
    right: 8px;
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
    width: auto;
    max-width: none;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 14px;
  }

  .hud-bottom.acting .status {
    display: none;
  }

  .hud-bottom.acting .actions {
    display: none;
  }

  .stage-name {
    font-size: 15px;
  }

  .my-cards,
  .hint {
    font-size: 12px;
  }

  .actions {
    flex-wrap: wrap;
  }

  .actions button {
    min-height: 40px;
    flex: 1 1 auto;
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

.status p {
  margin: 0;
}

.stage-name {
  font-size: 18px;
  font-weight: 600;
}

.my-cards {
  color: var(--gold);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.hint {
  color: var(--text-dim);
  font-size: 13px;
}

.actions {
  display: flex;
  gap: 8px;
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
