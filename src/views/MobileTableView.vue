<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { HIDDEN_CARD, SEAT_COUNT, SUIT_SYMBOLS } from '../../shared/cards.js'
import { DEFAULT_PLAQUE_VALUE, formatChipValue, formatChipsShort, looseChipValue } from '../../shared/chips.js'
import CharacterPicker from '../components/CharacterPicker.vue'
import RoomVoice from '../components/RoomVoice.vue'
import RulesPanel from '../components/RulesPanel.vue'
import { useAuthStore } from '../stores/auth.js'
import { useRoomStore } from '../stores/room.js'
import { watchPortraitToLandscapeReload } from '../ui/orientationReload.js'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const store = useRoomStore()
const roomCode = ref(String(route.params.code ?? ''))
const playerName = ref(store.playerName || '')
const joining = ref(false)
const joinError = ref('')
const pickerSeat = ref(null)
const raiseTo = ref(0)
const raiseOpen = ref(false)
const copied = ref(false)
const recovering = ref(false)
let recoveryTimer = null
let stopOrientationReload = null

const room = computed(() => store.room)
const game = computed(() => room.value?.game ?? null)
const me = computed(() => store.mySeat == null ? null : room.value?.seats?.[store.mySeat])
const plaqueValue = computed(() => game.value?.plaqueValue ?? DEFAULT_PLAQUE_VALUE)
const canBuyPlaques = computed(() => Math.floor(looseChipValue(me.value?.stack ?? 0, me.value?.plaques ?? 0, plaqueValue.value) / plaqueValue.value))
const legal = computed(() => game.value?.legal ?? null)
const board = computed(() => (room.value?.board ?? []).filter((card) => card && card !== HIDDEN_CARD))
const active = computed(() => room.value?.stage !== 'idle' && room.value?.stage !== 'showdown')
const seated = computed(() => (room.value?.seats ?? []).filter((seat) => seat.playerId).length)
const canSecureChips = computed(() => {
  if (!me.value || !game.value || store.wallet == null || store.walletPractice) return false
  if (active.value && me.value.inHand) return false
  return Number(me.value.stack) > Number(game.value.buyIn)
})
const walletDisplay = computed(() => (store.wallet != null ? store.wallet : auth.chipBalance))
const isMyTurn = computed(() => Boolean(legal.value && game.value?.toAct === store.mySeat))
const connectionLabel = computed(() => store.linkHint || (store.connection === 'open' ? '在线' : '连接中'))
/** 手机第二行信息位很窄：买入、牌组一律用「10万 / 短牌」这种极简写法。 */
const tableMeta = computed(() => {
  if (!game.value) return ''
  const buyIn = game.value.buyIn != null ? `买入 ${formatChipsShort(game.value.buyIn)}` : ''
  const deck = game.value.deckMode === 'short' ? '短牌' : '长牌'
  return buyIn ? `${buyIn} · ${deck}` : deck
})
const walletExact = computed(() => (walletDisplay.value == null ? '' : formatChipValue(walletDisplay.value)))
const buyInExact = computed(() => (game.value?.buyIn == null ? '' : formatChipValue(game.value.buyIn)))
const rulesOpen = ref(false)
const title = computed(() => ({
  idle: '等待开局', preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌', showdown: '摊牌',
}[room.value?.stage] || '德州扑克'))
const raiseMin = computed(() => Number(legal.value?.minRaiseTo ?? 0))
const raiseMax = computed(() => Number(legal.value?.maxRaiseTo ?? 0))
const callAllIn = computed(() => Boolean(legal.value && !legal.value.canCheck && legal.value.toCall >= (me.value?.stack ?? 0)))
const canRaise = computed(() => Boolean(legal.value?.canRaise && !callAllIn.value))
const actionLabel = computed(() => {
  if (!legal.value) return ''
  if (legal.value.canCheck) return '过牌'
  if (callAllIn.value) return `跟注并全下 ${formatChipValue(legal.value.toCall)}`
  return `跟注 ${formatChipValue(legal.value.toCall)}`
})

watch(legal, (next) => {
  if (!next) { raiseOpen.value = false; return }
  raiseTo.value = Number(next.minRaiseTo ?? 0)
}, { immediate: true })

function cardParts(code) {
  if (!code || code === HIDDEN_CARD) return { rank: '', suit: '', red: false, back: true }
  const rank = code[0] === 'T' ? '10' : code[0]
  const suit = SUIT_SYMBOLS[code[1]] || ''
  return { rank, suit, red: code[1] === 'h' || code[1] === 'd', back: false }
}

function seatPosition(index) {
  // The nine-seat ring and 3.90 × 2.10 table ellipse follow TABLE.a / TABLE.b in three/table.js.
  const viewer = store.mySeat ?? 4
  const step = (index - viewer + SEAT_COUNT) % SEAT_COUNT
  const angle = (step * 40) * Math.PI / 180
  return {
    left: `${50 + Math.sin(angle) * 48}%`,
    top: `${50 + Math.cos(angle) * 47}%`,
  }
}

function act(action) {
  if (!isMyTurn.value) return
  store.act(action)
  raiseOpen.value = false
}

function submitRaise() {
  if (!canRaise.value) return
  if (raiseTo.value >= raiseMax.value) act({ type: 'allin' })
  else act({ type: 'raise', amount: Math.round(raiseTo.value) })
}

function shuffleChips() {
  if (store.mySeat == null) return
  store.chipPlay('shuffle')
}

function tidyChips() {
  if (store.mySeat == null) return
  store.chipPlay('tidy', { rows: 2 })
}

function exchangeChips() {
  if (!me.value || active.value) return
  if (canBuyPlaques.value > 0) store.exchangePlaques(canBuyPlaques.value)
  else if ((me.value.plaques ?? 0) > 0) store.exchangePlaques(-me.value.plaques)
}

function secureMyChips() {
  if (!window.confirm('把桌上超过买入上限的筹码挪到桌外（总账不变，桌上筹码会变少）？')) {
    return
  }
  store.secureChips()
}

async function enterTable() {
  if (!/^\d{6}$/.test(roomCode.value.trim())) {
    joinError.value = '请输入 6 位牌桌编号'
    return
  }
  if (!playerName.value.trim() && !store.playerName) {
    joinError.value = '请输入昵称'
    return
  }
  joining.value = true
  joinError.value = ''
  try {
    if (playerName.value.trim()) store.playerName = playerName.value.trim()
    await store.joinRoom(roomCode.value.trim(), store.playerName)
    await router.replace({ name: 'mobile-table', params: { code: roomCode.value.trim() } })
  } catch (error) {
    joinError.value = error?.message || '进入牌桌失败'
  } finally {
    joining.value = false
  }
}

function chooseSeat(index) {
  if (!room.value) return
  const seat = room.value.seats[index]
  if (store.mySeat !== null) {
    if (!seat?.playerId) store.sit(index)
    return
  }
  if (seat?.playerId) return
  pickerSeat.value = index
}

function pickCharacter(characterId) {
  if (pickerSeat.value == null) return
  store.sit(pickerSeat.value, characterId)
  pickerSeat.value = null
}

async function copyCode() {
  try {
    await navigator.clipboard.writeText(String(route.params.code || roomCode.value))
    copied.value = true
    setTimeout(() => copied.value = false, 1400)
  } catch {
    window.prompt('复制牌桌编号', String(route.params.code || roomCode.value))
  }
}

function leave() {
  store.leaveRoom()
  router.replace({ name: 'mobile-home' })
}

function recoverTable() {
  if (!room.value || recovering.value) return
  recovering.value = true
  store.forceReconnect()
  clearTimeout(recoveryTimer)
  recoveryTimer = setTimeout(() => {
    if (store.connection !== 'open' || store.syncing) window.location.reload()
    else recovering.value = false
  }, 8000)
}

onMounted(async () => {
  stopOrientationReload = watchPortraitToLandscapeReload()
  const code = String(route.params.code ?? '')
  if (code && store.playerName && !room.value) {
    roomCode.value = code
    playerName.value = store.playerName
    joining.value = true
    try { await store.joinRoom(code, store.playerName) }
    catch (error) { joinError.value = error?.message || '进入牌桌失败' }
    finally { joining.value = false }
  }
})

watch(() => route.params.code, (code) => {
  if (code) roomCode.value = String(code)
})

onBeforeUnmount(() => {
  stopOrientationReload?.()
  stopOrientationReload = null
  clearTimeout(recoveryTimer)
  // Pinia room socket stays alive during in-app route changes; normal lobby leave is explicit.
})
</script>

<template>
  <main class="mobile-app">
    <header class="mobile-header">
      <div class="brand-mark">德</div>
      <div class="header-title">
        <strong>德州扑克</strong>
        <span>{{ room ? title : '手机牌桌' }}</span>
      </div>
      <span v-if="walletDisplay != null" class="wallet-pill" :title="`${store.walletPractice ? '练习筹码' : '账户总筹码'} ${walletExact}`">
        <span class="chip-ico" aria-hidden="true" />
        {{ formatChipsShort(walletDisplay) }}
        <em v-if="store.walletPractice">练习</em>
      </span>
      <button v-if="room" class="header-icon" type="button" aria-label="离开牌桌" @click="leave">↗</button>
      <span v-else class="connection"><i />{{ connectionLabel }}</span>
    </header>

    <section v-if="!room" class="join-screen">
      <div class="join-art" aria-hidden="true">
        <span class="demo-card red">A♥</span><span class="demo-card">K♠</span>
        <span class="join-chip">♣</span>
      </div>
      <p class="eyebrow">轻装上桌</p>
      <h1>牌桌就在<br />指尖之间</h1>
      <label class="field-label" for="mobile-room">牌桌编号</label>
      <input id="mobile-room" v-model="roomCode" inputmode="numeric" maxlength="6" placeholder="输入 6 位编号" />
      <label class="field-label" for="mobile-name">你的昵称</label>
      <input id="mobile-name" v-model="playerName" maxlength="18" placeholder="输入昵称" />
      <p v-if="joinError || store.lastError" class="form-error">{{ joinError || store.lastError }}</p>
      <button class="join-button" type="button" :disabled="joining" @click="enterTable">
        {{ joining ? '正在连接…' : '进入牌桌' }} <span>→</span>
      </button>
      <p class="install-note">可在 Safari 分享菜单中选择「添加到主屏幕」</p>
    </section>

    <template v-else>
      <div class="room-strip">
        <span class="live-pill"><i />{{ connectionLabel }}</span>
        <span>{{ seated }}/9 人</span>
        <span v-if="tableMeta" class="table-meta">{{ tableMeta }}</span>
        <button type="button" @click="copyCode">{{ copied ? '已复制' : `桌号 ${route.params.code}` }}</button>
      </div>

      <section class="table-stage" aria-label="牌桌">
        <div class="felt-table">
          <div class="rail" />
          <div class="felt" />
          <div class="table-brand">TEXAS HOLD’EM</div>
          <div class="pot-display">
            <span>{{ room.stage === 'showdown' ? '本手结算' : '底池' }}</span>
            <strong>{{ formatChipValue(game?.pot ?? 0) }}</strong>
          </div>
          <div class="board-cards">
            <span v-for="(code, index) in board" :key="`${code}-${index}`" class="playing-card" :class="{ red: cardParts(code).red }">
              <b>{{ cardParts(code).rank }}</b><i>{{ cardParts(code).suit }}</i>
            </span>
            <span v-for="n in Math.max(0, 5 - board.length)" :key="`empty-${n}`" class="playing-card empty" />
          </div>
          <div class="street-tag">{{ title }}</div>
          <button
            v-for="seat in room.seats"
            :key="seat.index"
            type="button"
            class="seat"
            :class="{
              occupied: seat.playerId,
              mine: seat.index === store.mySeat,
              acting: game?.toAct === seat.index,
              folded: seat.inHand === false && active && seat.playerId,
            }"
            :style="seatPosition(seat.index)"
            @click="chooseSeat(seat.index)"
          >
            <span class="seat-avatar">{{ seat.name?.slice(0, 1) || '+' }}</span>
            <span class="seat-info">
              <b>{{ seat.name || `空位 ${seat.index + 1}` }}</b>
              <small>{{ seat.playerId ? formatChipValue(seat.stack ?? 0) : '点击入座' }}</small>
              <em v-if="seat.index === room.button">D</em>
              <em v-else-if="game?.toAct === seat.index">行动中</em>
            </span>
            <span v-if="seat.index === store.mySeat" class="hole-cards">
              <span v-for="(code, i) in (seat.cards ?? []).slice(0, 2)" :key="i" class="mini-card" :class="{ red: cardParts(code).red, back: cardParts(code).back }">
                {{ cardParts(code).back ? '◆' : `${cardParts(code).rank}${cardParts(code).suit}` }}
              </span>
            </span>
          </button>
        </div>
      </section>

      <nav v-if="store.mySeat !== null" class="mobile-utility" aria-label="牌桌工具">
        <button type="button" title="洗码" @click="shuffleChips">洗码</button>
        <button type="button" title="整理筹码" @click="tidyChips">整理</button>
        <button type="button" title="兑换筹码" :disabled="active || (!canBuyPlaques && !(me?.plaques > 0))" @click="exchangeChips">兑换</button>
        <button type="button" title="起身离桌" @click="store.stand()">起身</button>
      </nav>

      <div v-if="room" class="mobile-bottom-right-controls">
        <RoomVoice />
        <button type="button" class="recovery-button" title="玩法介绍" @click="rulesOpen = true">
          玩法
        </button>
        <button type="button" class="recovery-button" :disabled="recovering" @click="recoverTable">
          {{ recovering ? '正在恢复…' : '脱离卡死' }}
        </button>
      </div>

      <section class="player-panel">
        <div class="player-summary">
          <div><span class="eyebrow">你的筹码</span><strong>{{ formatChipValue(me?.stack ?? 0) }}</strong></div>
          <div v-if="store.wallet != null" class="wallet-summary" :title="`账户总筹码 ${walletExact}`"><span class="eyebrow">{{ store.walletPractice ? '练习筹码' : '账户筹码' }}</span><strong>{{ formatChipsShort(store.wallet) }}</strong></div>
          <div class="turn-note" :class="{ active: isMyTurn }">{{ isMyTurn ? '轮到你了' : (room.game?.showdownLabel || '等待对手行动') }}</div>
        </div>

        <template v-if="isMyTurn && legal">
          <div v-if="raiseOpen && canRaise" class="raise-panel">
            <div class="raise-values"><span>加注到</span><strong>{{ formatChipValue(raiseTo) }}</strong></div>
            <input v-model.number="raiseTo" type="range" :min="raiseMin" :max="raiseMax" :step="Math.max(1, Math.ceil((raiseMax - raiseMin) / 100))" />
            <div class="raise-presets">
              <button type="button" @click="raiseTo = raiseMin">最小</button>
              <button type="button" @click="raiseTo = Math.round((raiseMin + raiseMax) / 2)">一半</button>
              <button type="button" @click="raiseTo = raiseMax">最大</button>
            </div>
          </div>
          <div class="action-grid">
            <button class="action fold" type="button" @click="act({ type: 'fold' })">弃牌</button>
            <button class="action call" type="button" @click="act(legal.canCheck ? { type: 'check' } : callAllIn ? { type: 'allin' } : { type: 'call' })">{{ actionLabel }}</button>
            <button v-if="canRaise" class="action raise" type="button" @click="raiseOpen ? submitRaise() : raiseOpen = true">{{ raiseOpen ? '确认加注' : '加注' }}</button>
            <button v-if="canRaise || callAllIn" class="action all-in" type="button" @click="act({ type: 'allin' })">全下</button>
          </div>
        </template>
        <div v-else class="secondary-actions">
          <button v-if="store.mySeat === null" class="action raise" type="button" @click="joinError = '点击牌桌上的空位即可入座'">选择空位入座</button>
          <button v-else-if="room.stage === 'showdown'" class="action raise" type="button" @click="store.readyNextHand()">准备下一手</button>
          <button v-else-if="room.canControl && !active && seated >= 2" class="action raise" type="button" @click="store.startHand()">发牌开始</button>
          <button v-else-if="!active && room.mode === 'bots'" class="action raise" type="button" @click="store.addBot()">添加电脑玩家</button>
          <span v-else class="wait-message">牌局进行中，稍等一下</span>
          <button v-if="canSecureChips" class="text-action" type="button" @click="secureMyChips()">封存超额</button>
          <button v-if="store.mySeat !== null" class="text-action" type="button" @click="store.stand()">起身离桌</button>
        </div>
      </section>

      <p v-if="joinError || store.lastError" class="toast-message">{{ joinError || store.lastError }}</p>
      <div v-if="store.reconnecting" class="reconnect-banner">{{ store.linkHint || '正在重连牌桌…' }}</div>
      <CharacterPicker
        v-if="pickerSeat !== null && room"
        :title="`入座 ${pickerSeat + 1} 号位 · 选择角色`"
        :taken-characters="room.takenCharacters"
        :player-id="store.playerId"
        @pick="pickCharacter"
        @close="pickerSeat = null"
      />

      <RulesPanel
        v-if="room"
        :open="rulesOpen"
        :deck-mode="game?.deckMode === 'short' ? 'short' : 'long'"
        @close="rulesOpen = false"
      />
    </template>
  </main>
</template>

<style scoped>
.mobile-app{--gold:#e8c979;--ink:#111512;--muted:#93a098;position:fixed;inset:0;min-height:100dvh;overflow:auto;background:radial-gradient(ellipse at 50% 44%,#173d59 0,#0b1c2a 55%,#080f16 100%);color:#f5f5ef;font-family:system-ui,-apple-system,'PingFang SC',sans-serif;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);}
.mobile-header{height:58px;padding:0 18px;display:flex;align-items:center;gap:11px;border-bottom:1px solid #ffffff12;background:#0b100d9c;backdrop-filter:blur(14px)}.brand-mark{width:34px;height:34px;border:1px solid #e8c97977;border-radius:11px;display:grid;place-items:center;color:var(--gold);font-weight:900}.header-title{display:grid;line-height:1.15}.header-title strong{font-size:15px}.header-title span{font-size:11px;color:var(--muted);margin-top:3px}.header-icon{margin-left:auto;width:36px;height:36px;border:0;border-radius:50%;background:#ffffff10;color:#ddd;font-size:19px}.connection{margin-left:auto;font-size:11px;color:var(--muted)}.connection i,.live-pill i{display:inline-block;width:7px;height:7px;border-radius:50%;background:#61ce89;margin-right:6px;box-shadow:0 0 9px #61ce8977}
.join-screen{width:min(100% - 44px,420px);margin:clamp(16px,5vh,52px) auto 24px}.join-art{height:140px;position:relative;display:flex;align-items:center;justify-content:center}.demo-card{width:82px;height:112px;border-radius:13px;background:linear-gradient(145deg,#fff,#deded8);color:#202721;display:grid;place-items:center;font:700 30px Georgia,serif;box-shadow:0 14px 36px #0008;transform:rotate(10deg);margin-left:-15px}.demo-card.red{color:#c64442;transform:rotate(-12deg) translateY(4px)}.join-chip{position:absolute;right:calc(50% - 90px);bottom:8px;width:49px;height:49px;border:5px dashed #f6db8f;border-radius:50%;background:#bc8c38;display:grid;place-items:center;color:#263c27;font-size:24px;box-shadow:0 7px 18px #0008}.eyebrow{margin:12px 0 4px;color:#c7a85d;font-size:10px;font-weight:800;letter-spacing:.17em;text-transform:uppercase}.join-screen h1{font-size:34px;line-height:1.14;letter-spacing:-.05em;margin:0 0 25px}.field-label{display:block;margin:14px 0 6px;color:#c5cec8;font-size:12px}.join-screen input:not([type=range]){display:block;width:100%;height:49px;border:1px solid #ffffff19;border-radius:13px;background:#ffffff0b;color:#fff;padding:0 15px;font-size:16px;outline:none}.join-screen input:focus{border-color:#ddbf70}.join-screen input::placeholder{color:#748078}.join-button{width:100%;height:52px;margin-top:21px;border:0;border-radius:14px;background:linear-gradient(110deg,#d3b15f,#edda9a);color:#1c2119;font-weight:850;font-size:15px;box-shadow:0 10px 26px #d0aa5230}.join-button span{margin-left:12px;font-size:19px}.join-button:disabled{opacity:.6}.install-note{text-align:center;color:#77837b;font-size:11px;margin-top:14px}.form-error{color:#ff9591;font-size:12px;margin:10px 0 0}
.room-strip{height:37px;padding:0 17px;display:flex;align-items:center;gap:15px;color:#9eaaa2;font-size:11px}.room-strip .table-meta{color:#8b9890;font-size:10.5px;white-space:nowrap}.live-pill{color:#c6d3c8}.room-strip button{margin-left:auto;border:0;background:transparent;color:var(--gold);font-size:11px;padding:6px}
.mobile-header .wallet-pill{margin-left:auto;display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 11px;border:1px solid #e8c97944;border-radius:999px;background:#ffffff0d;color:var(--gold);font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.mobile-header .wallet-pill .chip-ico{font-size:14px}
.mobile-header .wallet-pill em{font-style:normal;padding:0 4px;border-radius:999px;background:#ffffff1f;color:#d8e2dc;font-size:9px;font-weight:600;line-height:14px}
.mobile-header .header-icon{margin-left:8px}
.table-stage{display:grid;place-items:center;width:100%;padding:clamp(19px,4vh,36px) 9px 15px}.felt-table{position:relative;width:min(96vw,680px);aspect-ratio:3.9/2.1;isolation:isolate}.rail,.felt{position:absolute;inset:0;border-radius:50%;}.rail{background:linear-gradient(145deg,#e0e2e4,#aeb5ba 46%,#d0d4d7);box-shadow:0 12px 25px #0008,inset 0 2px #ffffffaa}.felt{inset:3.2%;border:2px solid #8fc4de66;background:radial-gradient(ellipse at 50% 43%,#4385a5,#2c6b8a 70%,#1b4964);box-shadow:inset 0 0 32px #0b1c2aaa}.table-brand{position:absolute;top:13%;left:50%;transform:translateX(-50%);font:700 clamp(7px,2vw,11px) 'Barlow Condensed',sans-serif;letter-spacing:.18em;color:#e1d5a659}.pot-display{position:absolute;left:50%;top:31%;transform:translate(-50%,-50%);text-align:center;display:grid;gap:0;z-index:1}.pot-display span{font-size:clamp(8px,2.5vw,11px);color:#c1d5c5}.pot-display strong{font-variant-numeric:tabular-nums;font-size:clamp(13px,4vw,18px);color:#fff4d4;text-shadow:0 2px 6px #0008}.board-cards{position:absolute;left:50%;top:51%;transform:translate(-50%,-50%);display:flex;gap:clamp(2px,.8vw,6px);z-index:2}.playing-card{width:clamp(25px,7.4vw,48px);height:clamp(36px,10.8vw,68px);border-radius:5px;background:linear-gradient(140deg,#fff,#e6e3d9);color:#1b221d;box-shadow:0 3px 8px #0007;display:grid;align-content:center;justify-items:center;line-height:1}.playing-card b{font:700 clamp(13px,4vw,23px) Georgia,serif}.playing-card i{font-style:normal;font-size:clamp(11px,3vw,17px)}.playing-card.red{color:#c44440}.playing-card.empty{background:#ffffff08;border:1px dashed #ffffff16;box-shadow:none}.street-tag{position:absolute;top:71%;left:50%;transform:translateX(-50%);border:1px solid #ffffff19;border-radius:999px;padding:2px 9px;color:#e7d499aa;font-size:9px;white-space:nowrap}.seat{position:absolute;z-index:3;transform:translate(-50%,-50%);min-width:68px;max-width:96px;padding:5px 6px;border:1px solid #ffffff14;border-radius:10px;background:var(--brand-info-surface);color:#eaece7;display:grid;grid-template-columns:24px minmax(0,1fr);gap:5px;align-items:center;text-align:left;box-shadow:0 3px 10px #0006;font-size:9px;line-height:1.2}.seat:not(.occupied){opacity:.48;border-style:dashed;background:rgba(9,25,38,.86)}.seat.mine{border-color:#e8c979;color:#fff7db;box-shadow:0 0 0 2px #e8c97924,0 3px 11px #0008}.seat.acting{border-color:#77b9d8;box-shadow:0 0 0 2px #77b9d833,0 0 15px #39799a77}.seat.folded{opacity:.42}.seat-avatar{width:23px;height:23px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(145deg,#2a6485,#173d59);color:#d8c58d;font-weight:800;font-size:11px}.seat-info{min-width:0;display:grid;gap:2px}.seat-info b,.seat-info small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.seat-info small{color:#a5b2a7;font-variant-numeric:tabular-nums}.seat-info em{position:absolute;top:-7px;right:-5px;padding:1px 4px;border-radius:5px;background:#d5b864;color:#1a2119;font-style:normal;font-size:8px;font-weight:800}.hole-cards{position:absolute;top:calc(100% - 1px);left:50%;transform:translateX(-50%);display:flex;padding-top:2px}.mini-card{width:19px;height:25px;border:1px solid #ddd;border-radius:3px;background:#f1eee4;color:#222;display:grid;place-items:center;font-size:8px;font-weight:800;margin-left:-3px;box-shadow:0 2px 3px #0006}.mini-card.red{color:#c33}.mini-card.back{background:#263d31;color:#dabd72;border-color:#dabd72}
.player-panel{margin:0 auto;width:min(100% - 26px,680px);padding:12px;border:1px solid #6fa2be30;border-radius:18px;background:linear-gradient(145deg,#122b3ddd,#0b1b29ee);box-shadow:0 -9px 32px #0003}.player-summary{display:flex;align-items:center;justify-content:space-between;margin:0 2px 11px}.player-summary>div:first-child{display:grid}.player-summary .eyebrow{margin:0;font-size:9px}.player-summary .wallet-summary{display:grid;justify-items:end}.player-summary .wallet-summary strong{font-size:14px;color:#e8c979}.player-summary strong{font-size:21px;font-variant-numeric:tabular-nums}.turn-note{color:#839087;font-size:11px}.turn-note.active{color:#e8c979}.action-grid{display:grid;grid-template-columns:1fr 1.25fr 1fr 1fr;gap:7px}.action{min-height:48px;padding:7px;border:1px solid #ffffff18;border-radius:12px;background:#ffffff0c;color:#f2f2ed;font-size:12px;font-weight:750}.action.fold{color:#e5a19c}.action.call{border-color:#6fa2be70;background:var(--brand-navy);color:#fff}.action.raise,.join-button{background:linear-gradient(120deg,var(--brand-navy-light),var(--brand-navy));color:#fff;border:1px solid #6fa2be70}.action.all-in{background:#10283a;border:1px solid #5d8ba5}.secondary-actions{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center}.secondary-actions .action{width:100%}.text-action{border:0;background:transparent;color:#9ea99f;font-size:11px}.wait-message{text-align:center;color:#9aa59d;font-size:12px;padding:13px}.raise-panel{margin:0 0 10px;padding:10px 12px;border-radius:12px;background:#ffffff08}.raise-values{display:flex;justify-content:space-between;font-size:11px;color:#aebbb0}.raise-values strong{color:var(--gold);font-size:14px}.raise-panel input{width:100%;height:24px;accent-color:#e4c36f}.raise-presets{display:flex;justify-content:space-between}.raise-presets button{border:0;background:transparent;color:#bec8be;font-size:10px;padding:3px 12px}.toast-message,.reconnect-banner{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom) + 155px);transform:translateX(-50%);z-index:20;padding:9px 14px;border-radius:10px;background:#392321;color:#ffd2cd;font-size:12px;white-space:nowrap}.reconnect-banner{top:calc(env(safe-area-inset-top) + 62px);bottom:auto;background:#53431e;color:#ffebb6}
@media(max-height:700px) and (orientation:landscape){.mobile-app{overflow:hidden}.mobile-header{height:45px}.room-strip{height:27px}.table-stage{position:absolute;left:0;top:48px;width:62%;height:calc(100dvh - 48px);padding:4px}.felt-table{width:min(100%,calc((100dvh - 56px)*1.85))}.player-panel{position:absolute;right:9px;top:50%;transform:translateY(-50%);width:35%;padding:10px}.action-grid{grid-template-columns:1fr 1fr}.table-brand{font-size:8px}.join-screen{margin:10px auto}.join-art{height:80px}.join-screen h1{font-size:25px;margin-bottom:8px}.join-screen input:not([type=range]){height:40px}}
.mobile-utility{position:fixed;z-index:25;left:max(8px,env(safe-area-inset-left));bottom:max(8px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:5px}.mobile-utility button{width:52px;height:44px;min-height:44px;padding:3px;border:1px solid #6fa2be75;border-radius:9px;background:var(--brand-info-surface);color:#f5ecd3;font-size:12px;font-weight:750;box-shadow:0 3px 10px #0005}.mobile-utility button:disabled{opacity:.4}
@media (orientation:portrait){.mobile-utility{top:calc(env(safe-area-inset-top) + 108px);bottom:auto}}
</style>

<style scoped>
.mobile-bottom-right-controls {
  position: fixed;
  z-index: 35;
  right: max(10px, env(safe-area-inset-right, 0px));
  bottom: max(10px, env(safe-area-inset-bottom, 0px));
  display: grid;
  justify-items: end;
  gap: 7px;
  pointer-events: none;
}

.mobile-bottom-right-controls > * {
  pointer-events: auto;
}

.recovery-button {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--brand-outline, #7896a5);
  border-radius: 10px;
  background: var(--brand-navy, #173d59);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  box-shadow: inset 0 1px 0 #ffffff42, inset 0 -2px 3px #0006, 0 2px 5px #0005;
}

.recovery-button:disabled {
  filter: brightness(0.7);
}

@media (max-height: 700px) and (orientation: landscape) {
  .mobile-bottom-right-controls {
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
    right: max(8px, env(safe-area-inset-right, 0px));
  }
}
</style>
