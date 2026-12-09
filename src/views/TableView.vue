<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { SEAT_COUNT } from "../../shared/cards.js";
import {
  DEFAULT_PLAQUE_VALUE,
  formatChipValue,
  formatChipsShort,
  looseChipValue,
} from "../../shared/chips.js";
import { bestHand } from "../../shared/handEval.js";
import {
  stopSpeech,
  unlockSpeech,
  speakCalloutNow,
  calloutForAction,
  getCalloutVolume,
  setCalloutVolume,
} from "../audio/callouts.js";
import { isMuted, setMuted, unlockAudio } from "../audio/sfx.js";
import ActionBar from "../components/ActionBar.vue";
import ActionCallout from "../components/ActionCallout.vue";
import CharacterPicker from "../components/CharacterPicker.vue";
import ChatPanel from "../components/ChatPanel.vue";
import CoachPanel from "../components/CoachPanel.vue";
import SettingsPanel from "../components/SettingsPanel.vue";
import RulesPanel from "../components/RulesPanel.vue";
import RoomVoice from "../components/RoomVoice.vue";
import UiButton from "../components/UiButton.vue";
import { PrefKey, getFlag, setFlag } from "../prefs.js";
import { useAuthStore } from "../stores/auth";
import { useRoomStore } from "../stores/room";
import { PokerScene } from "../three/PokerScene";
import { usePanelOpen } from "../ui/panelOpen.js";
import { watchPortraitToLandscapeReload } from "../ui/orientationReload.js";

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const store = useRoomStore();
const stageEl = ref(null);
const joinError = ref("");
const leaveConfirmOpen = ref(false);
const recordDetail = ref(null);
const showReconnectOverlay = computed(() => {
  if (
    joinError.value ||
    store.replaced ||
    store.roomClosedReason ||
    auth.kickNotice
  )
    return false;
  return (
    Boolean(store.linkHint) ||
    store.reconnecting ||
    store.connection === "connecting"
  );
});
const reconnectLabel = computed(
  () => store.linkHint || (store.room ? "正在重连牌桌…" : "正在进入牌桌…")
);
// null = closed, { seat } = choosing before sitting, { seat: null } = changing character.
const picking = ref(null);
const muted = ref(isMuted());
const learnMode = ref(getFlag(PrefKey.learnMode, false));
const termHints = ref(getFlag(PrefKey.termHints, false));
const liveHandHint = ref(getFlag(PrefKey.liveHandHint, true));
const voiceAutoJoin = ref(getFlag(PrefKey.voiceAutoJoin, true));
const rosterOpen = ref(false);
const settingsOpen = ref(false);
const rulesOpen = ref(false);
const exchangeOpen = ref(false);
/** 放大后的聊天面板。 */
const chatOpen = ref(false);
const chatListEl = ref(null);
const calloutVolume = ref(getCalloutVolume());
const exchangeCount = ref(1);
const B_LONG_MS = 420;
let bKeyTimer = null;
let bLongFired = false;
let reconnectLimitHandled = false;
/** Spectator camera seat; null = free bird's-eye. */
const watchSeat = ref(null);
const phoneLandscape = ref(false);
/** Touch / small device; keep the 3D table usable in either orientation. */
const touchGame = ref(false);
let landscapeMq = null;
let touchGameMq = null;
let stopOrientationReload = null;
/** Desktop roster body; default collapsed so it doesn't cover the table. */
const { open: rosterPanelOpen, toggle: toggleRosterPanel } = usePanelOpen(
  "roster",
  false
);
let scene = null;

function setWatchSeat(seat) {
  watchSeat.value = seat;
  scene?.setWatchSeat(seat);
}

function pct(rate) {
  return `${Math.round((rate ?? 0) * 100)}%`;
}

function statsLine(stats) {
  if (!stats?.hands) return "";
  return `${stats.hands}手 · 入池 ${pct(stats.vpip)} · 加注 ${pct(
    stats.pfr
  )} · 赢 ${stats.wins}`;
}

function botStyleLabel(styleId) {
  const style = botStyles.value.find((s) => s.id === styleId);
  return style?.short || style?.name || "电脑";
}

function positionOffset(seatIndex) {
  const button = room.value?.button ?? -1;
  if (button < 0 || seatIndex == null) return -1;
  const live = new Set(
    (room.value?.seats ?? []).filter((s) => s.inHand).map((s) => s.index)
  );
  if (!live.has(seatIndex)) return -1;
  let offset = 0;
  for (let step = 0; step < SEAT_COUNT; step++) {
    const index = (button + step) % SEAT_COUNT;
    if (!live.has(index)) continue;
    if (index === seatIndex) return offset;
    offset++;
  }
  return -1;
}

function toggleMute() {
  muted.value = !muted.value;
  setMuted(muted.value);
  if (muted.value) stopSpeech();
  else {
    unlockAudio();
    unlockSpeech();
  }
}

function setLearnMode(on) {
  learnMode.value = Boolean(on);
  setFlag(PrefKey.learnMode, learnMode.value);
}

function setTermHints(on) {
  termHints.value = Boolean(on);
  setFlag(PrefKey.termHints, termHints.value);
}

function setLiveHandHint(on) {
  liveHandHint.value = Boolean(on);
  setFlag(PrefKey.liveHandHint, liveHandHint.value);
  pushToScene();
}

function setVoiceAutoJoin(on) {
  voiceAutoJoin.value = Boolean(on);
  setFlag(PrefKey.voiceAutoJoin, voiceAutoJoin.value);
}

/** 术语提示语音音量（0–1），默认一半。 */
function setCalloutVolumeValue(value) {
  calloutVolume.value = setCalloutVolume(value);
}

function sendChat(text) {
  const clean = String(text ?? "").trim();
  if (!clean) return;
  store.sendChat(clean.slice(0, 160));
}

/** 设置面板给的是「在大厅可见」，服务端收的是 hidden，这里取反。 */
function setRoomVisible(visible) {
  store.setRoomHidden(!visible);
}

function act(action) {
  unlockAudio();
  // Must speak synchronously in this click/space handler or the browser mutes it.
  const callout = calloutForAction(action, game.value?.legal);
  if (callout) speakCalloutNow(callout.say);
  else unlockSpeech();
  store.act(action);
}

function unlockOnGesture() {
  unlockAudio();
  unlockSpeech();
}

const code = computed(() => String(route.params.code));
const room = computed(() => store.room);
const stage = computed(() => room.value?.stage ?? "idle");
const seated = computed(
  () => room.value?.seats.filter((s) => s.playerId) ?? []
);
const handLive = computed(
  () => stage.value !== "idle" && stage.value !== "showdown"
);
const game = computed(() => room.value?.game ?? null);
const settingsConfig = computed(() =>
  game.value
    ? {
        ...game.value,
        ...(game.value.pendingConfig ?? {}),
        configPending: Boolean(game.value.pendingConfig),
      }
    : null
);
const streetPauseHint = computed(() => {
  const pause = game.value?.streetPause;
  if (pause === "bets") return "看清下注…";
  if (pause === "deal") return "即将发牌…";
  if (pause === "showdown") return "即将摊牌…";
  return "";
});
const mySeatState = computed(() =>
  store.mySeat === null ? null : room.value?.seats[store.mySeat]
);
const plaqueValue = computed(
  () => game.value?.plaqueValue ?? DEFAULT_PLAQUE_VALUE
);
const myLoose = computed(() =>
  mySeatState.value
    ? looseChipValue(
        mySeatState.value.stack,
        mySeatState.value.plaques,
        plaqueValue.value
      )
    : 0
);
const myPlaques = computed(() => mySeatState.value?.plaques ?? 0);
const canBuyPlaques = computed(() =>
  Math.floor(myLoose.value / plaqueValue.value)
);
const canExchange = computed(() => {
  if (!mySeatState.value) return false;
  if (handLive.value && mySeatState.value.inHand) return false;
  return true;
});
const plaqueLabel = computed(() => formatChipValue(plaqueValue.value));
const legal = computed(() => game.value?.legal ?? null);
const actionTurnToken = computed(
  () =>
    `${room.value?.handId ?? 0}:${
      game.value?.actionDeadline ?? game.value?.toAct ?? -1
    }`
);
const canRebuy = computed(() => {
  const seat = mySeatState.value;
  if (!seat || !game.value) return false;
  return seat.stack < game.value.bigBlind && !(handLive.value && seat.inHand);
});
// 桌上超过买入上限的筹码可挪到桌外封存（总额不变）。
const canSecureChips = computed(() => {
  const seat = mySeatState.value;
  if (!seat || !game.value || store.wallet == null || store.walletPractice) {
    return false;
  }
  if (handLive.value && seat.inHand) return false;
  return Number(seat.stack) > Number(game.value.buyIn);
});
// 房间推了账户就直接用；极少数情况（旧服务端）退回 /me 拿到的余额。
const walletDisplay = computed(() =>
  store.wallet != null ? store.wallet : auth.chipBalance
);
const buyInLabel = computed(() =>
  game.value?.buyIn != null ? formatChipsShort(game.value.buyIn) : ""
);
const deckNowMode = computed(() => (game.value?.deckMode === "short" ? "short" : "long"));
/** 手牌进行中改设置会进 pendingConfig，本手仍用原牌组，下一手才生效。 */
const deckNextMode = computed(() => {
  const pending = game.value?.pendingConfig?.deckMode;
  if (pending !== "short" && pending !== "long") return null;
  return pending === deckNowMode.value ? null : pending;
});
const deckModeText = (mode) => (mode === "short" ? "短牌 6+" : "长牌 52");
const deckLabel = computed(() => deckModeText(deckNowMode.value));
const deckNextLabel = computed(() => (deckNextMode.value ? deckModeText(deckNextMode.value) : ""));
/** 精确数值放 title，避免缩写后看不准。 */
const walletExact = computed(() =>
  walletDisplay.value != null ? formatChipValue(walletDisplay.value) : ""
);
const buyInExact = computed(() =>
  game.value?.buyIn != null ? formatChipValue(game.value.buyIn) : ""
);
const coach = computed(() => {
  const seat = mySeatState.value;
  if (!handLive.value || !seat?.inHand || seat.cards.length !== 2) return null;
  const opponents = room.value.seats.filter(
    (s) => s.playerId && s.inHand && s.index !== seat.index
  ).length;
  const seatCount = opponents + 1;
  return {
    hole: seat.cards,
    board: room.value.board,
    opponents,
    toCall: legal.value?.toCall ?? 0,
    pot: game.value.pot,
    deckMode: game.value.deckMode,
    positionOffset: positionOffset(seat.index),
    seatCount,
  };
});
const botStyles = computed(() => game.value?.botStyles ?? []);
const myAvatar = computed(() =>
  store.me?.avatar?.characterId ? store.me.avatar : null
);
const showDeal = computed(
  () =>
    !!(
      room.value?.canControl &&
      !handLive.value &&
      !game.value?.autoDeal &&
      seated.value.filter((s) => s.stack > 0).length >= 2
    )
);
const showSeatSide = computed(
  () =>
    store.mySeat !== null ||
    watchSeat.value !== null ||
    showDeal.value ||
    canRebuy.value
);
const showChipPlayHud = computed(() => store.mySeat !== null);
const shuffleLabel = ref("洗码");
const shuffleTitle = ref("筹码洗码动画（F / H）");
const shuffleDisabled = ref(false);
const sceneInitError = ref("");
const sceneContextLost = ref(false);
let sceneCanvas = null;
const onSceneContextLost = (event) => {
  event.preventDefault();
  sceneContextLost.value = true;
  sceneInitError.value = "手机浏览器暂时释放了 3D 图形资源，请点此重新加载。";
};
const onSceneContextRestored = () => {
  sceneContextLost.value = false;
  sceneInitError.value = "";
  scene?.resize?.();
};
const recoveringTable = ref(false);
let recoveryTimer = null;

function recoverTable() {
  if (recoveringTable.value || !room.value) return;
  recoveringTable.value = true;
  store.forceReconnect();
  clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(() => {
    if (sceneContextLost.value || sceneInitError.value || store.connection !== "open" || store.syncing) {
      window.location.reload();
    }
    else recoveringTable.value = false;
  }, sceneContextLost.value || sceneInitError.value ? 1200 : 8000);
}

function reloadPage() {
  window.location.reload();
}

watch(
  () => [store.connection, store.syncing],
  ([connection, syncing]) => {
    if (
      connection !== "open" ||
      syncing ||
      !recoveringTable.value ||
      sceneContextLost.value ||
      sceneInitError.value
    ) return;
    clearTimeout(recoveryTimer);
    recoveryTimer = setTimeout(() => {
      recoveringTable.value = false;
    }, 1200);
  }
);

const recordCardLabel = (code) => {
  if (!code || code.length < 2) return "";
  const rank = code[0] === "T" ? "10" : code[0];
  const suit = { s: "♠", h: "♥", d: "♦", c: "♣" }[code[1]] ?? "";
  return `${rank}${suit}`;
};
const recordCardIsRed = (code) => code?.[1] === "h" || code?.[1] === "d";

function recordSummary(entry) {
  return (entry.pots ?? [])
    .map(
      (pot) =>
        `${(pot.winners ?? [])
          .map((winner) => winner.name)
          .join("、")} +${formatChipValue(pot.amount)}`
    )
    .join(" · ");
}

function openRecordDetail(entry) {
  recordDetail.value = entry;
}

function recentRecordPlayers(entry) {
  return (entry.players ?? [])
    .map((player, index) => {
      const made =
        !player.folded && player.holeCards?.length === 2
          ? bestHand(
              [...player.holeCards, ...(entry.board ?? [])],
              room.value?.config?.deckMode
            )
          : null;
      return { player, index, score: made?.score ?? null };
    })
    .sort((a, b) => {
      if (a.player.folded !== b.player.folded) return a.player.folded ? 1 : -1;
      if (a.score !== null && b.score !== null && a.score !== b.score)
        return b.score - a.score;
      if (a.score !== null && b.score === null) return -1;
      if (a.score === null && b.score !== null) return 1;
      return a.index - b.index;
    })
    .map(({ player }) => player);
}

function doChipShuffle() {
  if (store.mySeat === null || !scene) return;
  scene.playChipShuffle(store.mySeat, false);
}

function doChipTidy() {
  if (store.mySeat === null || !scene) return;
  scene.playChipTidy(store.mySeat);
}

function pushToScene() {
  if (!scene || !room.value) return;
  scene.update({
    ...room.value,
    game: { ...room.value.game, liveHandHint: liveHandHint.value },
    mySeat: store.mySeat,
    clockOffset: store.clockOffset,
  });
}

watch(room, pushToScene);

watch(
  () => store.reconnectAttempt,
  (attempt) => {
    if (
      reconnectLimitHandled ||
      attempt < 5 ||
      !room.value
    ) return;
    reconnectLimitHandled = true;
    const failedRoomCode = code.value;
    store.leaveRoom();
    router.replace({
      name: "lobby",
      query: { code: failedRoomCode, reconnectFailed: "1" },
    });
  },
  { immediate: true },
);

watch(
  () => store.chipPlayEvent,
  (event) => {
    if (!event || !scene) return;
    scene.applyRemoteChipPlay(event);
  }
);

watch(
  () => store.mySeat,
  (seat) => {
    if (seat !== null && watchSeat.value !== null) setWatchSeat(null);
  }
);

// 聊天列表：来新消息就贴到底部，保证最新的 5 条可见。
watch(
  () => store.chatLog.length,
  async () => {
    await nextTick();
    const el = chatListEl.value;
    if (el) el.scrollTop = el.scrollHeight;
  }
);

function pickCharacter(characterId) {
  const { seat } = picking.value;
  picking.value = null;
  if (seat === null) store.chooseCharacter(characterId);
  else store.sit(seat, characterId);
}

function openExchange() {
  if (store.mySeat === null) return;
  exchangeCount.value = Math.max(
    1,
    canBuyPlaques.value || myPlaques.value || 1
  );
  exchangeOpen.value = true;
}

function buyPlaques() {
  const n = Math.max(1, Math.min(exchangeCount.value, canBuyPlaques.value));
  if (n <= 0) return;
  store.exchangePlaques(n);
}

function breakPlaques() {
  const n = Math.max(1, Math.min(exchangeCount.value, myPlaques.value));
  if (n <= 0) return;
  store.exchangePlaques(-n);
}

/** 全部零钱 → 方形大面额 */
function exchangeAllLarge() {
  if (!canExchange.value || canBuyPlaques.value < 1) return;
  store.exchangePlaques(canBuyPlaques.value);
}

/** 全部方形 → 圆形小面额 */
function exchangeAllSmall() {
  if (!canExchange.value || myPlaques.value < 1) return;
  store.exchangePlaques(-myPlaques.value);
}

/**
 * 短按 B：有零钱能换大就全部换大；否则有方形就全部拆小。
 */
function quickExchangeByB() {
  if (store.mySeat === null || !canExchange.value) return;
  if (canBuyPlaques.value > 0) exchangeAllLarge();
  else if (myPlaques.value > 0) exchangeAllSmall();
}

function isTypingTarget(target) {
  const tag = target?.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target?.isContentEditable
  );
}

function onExchangeKeyDown(event) {
  if (event.key !== "b" && event.key !== "B") return;
  if (isTypingTarget(event.target)) return;
  if (store.mySeat === null) return;
  if (event.repeat) return;
  event.preventDefault();
  bLongFired = false;
  clearTimeout(bKeyTimer);
  bKeyTimer = setTimeout(() => {
    bLongFired = true;
    openExchange();
  }, B_LONG_MS);
}

function onExchangeKeyUp(event) {
  if (event.key !== "b" && event.key !== "B") return;
  clearTimeout(bKeyTimer);
  bKeyTimer = null;
  if (bLongFired) {
    bLongFired = false;
    return;
  }
  if (isTypingTarget(event.target)) return;
  if (store.mySeat === null) return;
  event.preventDefault();
  quickExchangeByB();
}

function syncPhoneLandscape() {
  // Landscape chrome: short landscape, or any landscape on a touch phone/tablet.
  phoneLandscape.value = !!(
    landscapeMq?.matches ||
    (touchGameMq?.matches &&
      window.matchMedia("(orientation: landscape)").matches)
  );
}

function syncTouchGame() {
  touchGame.value = !!touchGameMq?.matches;
  document.documentElement.classList.toggle(
    "mobile-table-lock",
    touchGame.value
  );
  if (touchGame.value) applyMobileFullscreenShell();
  syncPhoneLandscape();
}

/** True while native FS or our immersive fallback is on. */
const fullscreen = ref(false);
/** CSS fallback when Fullscreen API is missing (common on iOS Safari). */
const immersive = ref(false);
const fullscreenNote = ref("");
let fullscreenNoteTimer = null;

function applyMobileFullscreenShell() {
  if (!touchGame.value) return;
  immersive.value = true;
  fullscreen.value = true;
}

function syncFullscreen() {
  const native = !!(
    document.fullscreenElement || document.webkitFullscreenElement
  );
  if (touchGame.value) {
    // Mobile stays immersive even if native FS is unavailable / exits.
    immersive.value = true;
    fullscreen.value = true;
    return;
  }
  if (!native) immersive.value = false;
  fullscreen.value = native || immersive.value;
}

function flashFullscreenNote(text) {
  fullscreenNote.value = text;
  clearTimeout(fullscreenNoteTimer);
  fullscreenNoteTimer = setTimeout(() => {
    fullscreenNote.value = "";
  }, 2600);
}

async function enterFullscreen() {
  const el = document.documentElement;
  let nativeOk = false;
  try {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) {
      const result = req.call(el, { navigationUI: "hide" });
      if (result?.then) await result;
      nativeOk = !!(
        document.fullscreenElement || document.webkitFullscreenElement
      );
    }
  } catch {
    nativeOk = false;
  }
  // iOS Safari usually blocks document fullscreen — keep a fixed immersive shell.
  immersive.value = !nativeOk;
  fullscreen.value = nativeOk || immersive.value;
  if (!nativeOk && touchGame.value) {
    flashFullscreenNote(
      "已沉浸显示；iPhone 可「分享 → 添加到主屏幕」获得更接近全屏"
    );
  }
}

async function exitFullscreen() {
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      const result = exit?.call(document);
      if (result?.then) await result;
    }
  } catch {
    // ignore
  }
  if (touchGame.value) {
    applyMobileFullscreenShell();
    return;
  }
  immersive.value = false;
  fullscreen.value = false;
}

onMounted(async () => {
  stopOrientationReload = watchPortraitToLandscapeReload();
  if (auth.chipBalance == null) void auth.ensureChipBalance();
  document.addEventListener("fullscreenchange", syncFullscreen);
  document.addEventListener("webkitfullscreenchange", syncFullscreen);
  landscapeMq = window.matchMedia(
    "(orientation: landscape) and (max-height: 600px)"
  );
  touchGameMq = window.matchMedia(
    "(hover: none) and (max-width: 1100px), (max-width: 720px)"
  );
  syncTouchGame();
  syncPhoneLandscape();
  landscapeMq.addEventListener?.("change", syncPhoneLandscape);
  landscapeMq.addListener?.(syncPhoneLandscape);
  touchGameMq.addEventListener?.("change", syncTouchGame);
  touchGameMq.addListener?.(syncTouchGame);

  try {
    scene = new PokerScene(stageEl.value, {
    onSeatClick: (seat) => {
      // Already seated: move to the empty chair (keep character). Stand is only to leave.
      if (store.mySeat !== null) {
        store.sit(seat);
        return;
      }
      picking.value = { seat };
    },
    onWatchSeat: (seat) => {
      watchSeat.value = seat;
    },
    onChipPlay: ({ action, reverse, rows, layoutSalt }) =>
      store.chipPlay(action, { reverse, rows, layoutSalt }),
    onShuffleUi: ({ label, title, disabled }) => {
      shuffleLabel.value = label;
      shuffleTitle.value = title;
      shuffleDisabled.value = disabled;
    },
    });
    sceneCanvas = scene.renderer.domElement;
    sceneCanvas.addEventListener("webglcontextlost", onSceneContextLost);
    sceneCanvas.addEventListener("webglcontextrestored", onSceneContextRestored);
    pushToScene();
  } catch (error) {
    console.error("[TableView] 3D scene initialization failed", error);
    const detail = String(error?.message || error || "未知错误").slice(0, 180);
    sceneInitError.value = `3D 牌桌初始化失败：${detail}`;
  }
  window.addEventListener("keydown", onExchangeKeyDown);
  window.addEventListener("keyup", onExchangeKeyUp);

  if (!store.playerName) {
    router.replace({ name: "lobby", query: { code: code.value } });
    return;
  }
  // Always join on mount so the socket session matches this page after refresh.
  try {
    await store.joinRoom(code.value, store.playerName);
  } catch (e) {
    joinError.value = e.message;
  }
});

onBeforeUnmount(() => {
  stopOrientationReload?.();
  stopOrientationReload = null;
  document.documentElement.classList.remove("mobile-table-lock");
  document.removeEventListener("fullscreenchange", syncFullscreen);
  document.removeEventListener("webkitfullscreenchange", syncFullscreen);
  landscapeMq?.removeEventListener?.("change", syncPhoneLandscape);
  landscapeMq?.removeListener?.(syncPhoneLandscape);
  touchGameMq?.removeEventListener?.("change", syncTouchGame);
  touchGameMq?.removeListener?.(syncTouchGame);
  landscapeMq = null;
  touchGameMq = null;
  clearTimeout(bKeyTimer);
  window.removeEventListener("keydown", onExchangeKeyDown);
  window.removeEventListener("keyup", onExchangeKeyUp);
  clearTimeout(fullscreenNoteTimer);
  fullscreenNoteTimer = null;
  clearTimeout(recoveryTimer);
  sceneCanvas?.removeEventListener("webglcontextlost", onSceneContextLost);
  sceneCanvas?.removeEventListener("webglcontextrestored", onSceneContextRestored);
  sceneCanvas = null;
  immersive.value = false;
  scene?.dispose();
  scene = null;
});

function askLeave() {
  leaveConfirmOpen.value = true;
}

function leave() {
  leaveConfirmOpen.value = false;
  exitFullscreen();
  store.leaveRoom();
  router.push({ name: "lobby" });
}

function addRandomBot() {
  store.addBot();
}

function secureMyChips() {
  if (
    !window.confirm(
      "把桌上超过买入上限的筹码挪到桌外（总账不变，桌上筹码会变少）？"
    )
  ) {
    return;
  }
  store.secureChips();
}

function dealManual() {
  store.startHand();
}
</script>

<template>
  <div
    class="table-page"
    :class="{
      'phone-landscape': phoneLandscape,
      immersive: immersive,
      'is-fullscreen': fullscreen,
    }"
    @pointerdown="unlockOnGesture"
    @keydown="unlockOnGesture"
  >
    <div ref="stageEl" class="stage" />

    <p v-if="fullscreenNote" class="toast fullscreen-toast" role="status">
      {{ fullscreenNote }}
    </p>

    <header class="hud hud-top">
      <div class="top-right-stack">
        <div class="top-actions">
          <!-- <UiButton
            v-if="room"
            class="ghost mobile-switch"
            @click="router.push({ name: 'mobile-table', params: { code: code } })"
          >
            手机端
          </UiButton> -->
        <UiButton
          v-if="room"
          class="icon-btn rules-btn"
          aria-label="玩法介绍"
          title="玩法介绍"
          @click="rulesOpen = true"
        >
          ?
        </UiButton>
        <UiButton
          v-if="room"
          class="icon-btn"
          aria-label="设置"
          title="设置"
          @click="settingsOpen = true"
        >
          <span
            class="toolbar-icon toolbar-icon-setting"
            aria-hidden="true"
          ></span>
        </UiButton>
        <UiButton
          class="icon-btn"
          aria-label="离开房间"
          title="离开房间"
          @click="askLeave"
        >
          <span
            class="toolbar-icon toolbar-icon-exit"
            aria-hidden="true"
          ></span>
        </UiButton>
        <RoomVoice v-if="room" class="top-room-voice" :auto-join="voiceAutoJoin" />
        </div>
        <!-- 账户总筹码：PC 放在右上角操作区下方，跟牌桌参数分开。 -->
        <div
          v-if="walletDisplay != null"
          class="wallet-badge"
          :title="
            store.walletPractice
              ? '练习筹码：人机房的输赢不计入账户'
              : '账户总筹码（桌上 + 桌外）'
          "
        >
          <span class="wallet-total" :title="`账户总筹码 ${walletExact}`">
            <span class="wallet-caption">余额</span>
            <span class="chip-ico" aria-hidden="true"></span>
            <strong>{{ formatChipsShort(walletDisplay) }}</strong>
            <span v-if="store.walletPractice" class="wallet-practice">练习</span>
          </span>
        </div>
      </div>
      <p v-if="streetPauseHint" class="street-pause" aria-live="polite">
        {{ streetPauseHint }}
      </p>
    </header>

    <div v-if="room" class="bottom-right-controls">
      <UiButton
        class="deadlock-recover"
        :disabled="recoveringTable"
        :aria-label="recoveringTable ? '牌桌恢复中' : '修复牌桌'"
        :title="recoveringTable ? '牌桌恢复中' : '修复牌桌'"
        @click="recoverTable"
      >
        <span
          v-if="!recoveringTable"
          class="toolbar-icon toolbar-icon-wrench"
          aria-hidden="true"
        ></span>
        <span v-else class="deadlock-recover-text">恢复中</span>
      </UiButton>
    </div>

    <div v-if="sceneInitError" class="scene-init-error" role="alert">
      <p>{{ sceneInitError }}</p>
      <UiButton class="primary" @click="reloadPage">重新加载</UiButton>
    </div>

    <div class="hud room-chip room-chip-br">
      <span class="room-label">牌桌:</span>
      <strong class="room-code">{{ code }}</strong>
      <!-- 买入与牌组用圆点跟牌桌号隔开，PC 与移动端同一套写法。 -->
      <div v-if="game" class="room-meta">
        <span class="room-meta-dot" aria-hidden="true">·</span>
        <span class="room-meta-item" :title="`买入 ${buyInExact}`">买入 {{ buyInLabel }}</span>
        <span class="room-meta-dot" aria-hidden="true">·</span>
        <span
          class="room-meta-item"
          :class="{ 'is-pending': deckNextLabel }"
          :title="
            deckNextLabel
              ? `本手 ${deckLabel}，下一手 ${deckNextLabel}`
              : deckLabel
          "
        >
          {{ deckNextLabel || deckLabel }}
          <span v-if="deckNextLabel" class="room-meta-pending">待生效</span>
        </span>
      </div>
    </div>
    <!-- 手机上用一段可点的文案代替按钮：名单 + 在座人数。 -->
    <div
      v-if="room"
      class="roster-toggle"
      role="button"
      tabindex="0"
      :aria-expanded="rosterOpen ? 'true' : 'false'"
      aria-label="查看名单"
      @click="rosterOpen = !rosterOpen"
      @keydown.enter.prevent="rosterOpen = !rosterOpen"
      @keydown.space.prevent="rosterOpen = !rosterOpen"
    >
      <span class="roster-toggle-label">名单</span>
      <span class="roster-toggle-count">{{ seated.length }}<span class="roster-toggle-total">/{{ SEAT_COUNT }}</span></span>
      <span
        class="roster-chevron roster-toggle-chevron"
        :class="{ open: rosterOpen }"
        aria-hidden="true"
      ></span>
    </div>

    <UiButton
      v-if="rosterOpen"
      class="roster-scrim"
      aria-label="关闭名单"
      @click="rosterOpen = false"
    />
    <aside
      v-if="room"
      class="hud roster"
      role="dialog"
      :aria-modal="rosterOpen ? 'true' : undefined"
      aria-label="名单"
      :class="{ open: rosterOpen, collapsed: !rosterPanelOpen }"
    >
      <div
        class="roster-head"
        role="button"
        tabindex="0"
        :aria-expanded="rosterPanelOpen ? 'true' : 'false'"
        :title="rosterPanelOpen ? '收起名单' : '展开名单'"
        @click="toggleRosterPanel"
        @keydown.enter.prevent="toggleRosterPanel"
        @keydown.space.prevent="toggleRosterPanel"
      >
        <div class="roster-head-title">
          <h2>名单</h2>
          <span class="roster-head-count">{{ seated.length }} / 9</span>
        </div>
        <span class="roster-chevron" :class="{ open: rosterPanelOpen }" aria-hidden="true"></span>
        <UiButton
          class="ghost roster-close icon-close"
          aria-label="关闭名单"
          title="关闭"
          @click.stop="rosterOpen = false"
        >
          <span class="close-icon" aria-hidden="true"></span>
        </UiButton>
      </div>
      <div v-if="rosterPanelOpen || rosterOpen" class="roster-scroll">
        <p v-if="store.wallet != null" class="roster-wallet">
          {{ store.walletPractice ? '练习筹码' : '账户筹码' }}
          <strong>{{ formatChipValue(store.wallet) }}</strong>
          <template v-if="!store.walletPractice && store.walletReserve > 0">
            （桌外 {{ formatChipValue(store.walletReserve) }}）
          </template>
        </p>
        <UiButton
          v-if="room.canControl && room.mode === 'bots' && seated.length < 9"
          class="ghost add-bot"
          @click="addRandomBot"
        >
          + 加电脑
        </UiButton>
        <ul class="roster-list">
          <li
            v-for="seat in seated"
            :key="seat.playerId"
            :class="{ offline: !seat.connected }"
          >
            <span class="roster-seat">{{ seat.index + 1 }}</span>
            <span class="roster-body">
              <span class="roster-name">
                <span class="roster-player-name">{{ seat.name }}</span>
                <span v-if="seat.playerId === room.hostId" class="roster-tag"
                  >房主</span
                >
                <template v-if="seat.bot">
                  <span
                    class="roster-tag dim is-bot"
                    :title="`电脑 · ${botStyleLabel(seat.botStyle)}`"
                  >
                    <span class="roster-bot-icon" aria-hidden="true"></span>
                    <span>{{ botStyleLabel(seat.botStyle) }}</span>
                  </span>
                </template>
                <span v-else-if="!seat.connected" class="roster-tag warn"
                  >托管</span
                >
              </span>
              <span v-if="statsLine(seat.stats)" class="roster-stats">{{
                statsLine(seat.stats)
              }}</span>
            </span>
            <UiButton
              v-if="seat.bot && room.canControl && !(handLive && seat.inHand)"
              class="roster-remove"
              title="移除这个电脑玩家"
              @click="store.removeBot(seat.playerId)"
            >
              ×
            </UiButton>
            <UiButton
              v-else-if="
                !seat.bot &&
                !seat.connected &&
                room.canControl &&
                seat.playerId !== store.playerId
              "
              class="roster-remove"
              title="踢掉离线玩家"
              @click="store.kick(seat.playerId)"
            >
              ×
            </UiButton>
          </li>
        </ul>
        <template v-if="room.records?.length">
          <p class="roster-title">最近战绩</p>
          <ul class="records">
            <li
              v-for="entry in room.records.slice(-5).reverse()"
              :key="entry.handId"
            >
              <UiButton
                class="record-entry"
                @click="openRecordDetail(entry)"
              >
                <span class="record-entry-hand">#{{ entry.handId }}</span>
                <span class="record-entry-summary">{{
                  recordSummary(entry) || "结算记录"
                }}</span>
              </UiButton>
            </li>
          </ul>
        </template>
        <template v-if="room.spectators.length">
          <p class="roster-title">旁观</p>
          <ul class="roster-list">
            <li
              v-for="p in room.spectators"
              :key="p.playerId"
              :class="{ offline: !p.connected }"
            >
              <span class="roster-body">
                <span class="roster-name">
                  {{ p.name }}
                  <span v-if="!p.connected" class="roster-tag warn">离线</span>
                </span>
              </span>
              <UiButton
                v-if="
                  !p.connected &&
                  room.canControl &&
                  p.playerId !== store.playerId
                "
                class="roster-remove"
                title="踢掉离线旁观"
                @click="store.kick(p.playerId)"
              >
                ×
              </UiButton>
            </li>
          </ul>
        </template>
      </div>
    </aside>

    <!-- 聊天常驻在「名单」触发器下面，不跟着名单弹框开合；只展示 5 行，放大后进独立的输入面板。 -->
    <section
      v-if="room"
      class="hud chat-hud"
      :class="{ 'is-shifted': rosterPanelOpen }"
      aria-label="聊天"
    >
      <span class="chat-hud-title">聊天</span>
      <ul ref="chatListEl" class="chat-list" aria-live="polite">
        <li
          v-for="m in store.chatLog"
          :key="m.id"
          class="chat-row"
          :class="{ mine: m.playerId === store.playerId }"
        >
          <span class="chat-name">{{ m.name }}</span>
          <span class="chat-text" :title="m.text">{{ m.text }}</span>
        </li>
        <li v-if="!store.chatLog.length" class="chat-row chat-empty">
          还没有人说话
        </li>
      </ul>
      <UiButton
        class="chat-expand"
        title="放大聊天"
        aria-label="放大聊天"
        @click="chatOpen = true"
      >
        <span class="chat-expand-icon" aria-hidden="true"></span>
      </UiButton>
    </section>

    <ChatPanel
      v-if="room"
      :open="chatOpen"
      :messages="store.chatLog"
      :my-id="store.playerId"
      @close="chatOpen = false"
      @send="sendChat"
    />

    <CoachPanel v-if="learnMode && coach" v-bind="coach" />

    <RulesPanel
      v-if="room && game"
      :open="rulesOpen"
      :deck-mode="game.deckMode === 'short' ? 'short' : 'long'"
      @close="rulesOpen = false"
    />

    <SettingsPanel
      v-if="room && game"
      :open="settingsOpen"
      :can-edit="room.canControl"
      :config-pending="Boolean(game.pendingConfig)"
      :config="settingsConfig"
      :muted="muted"
      :learn-mode="learnMode"
      :term-hints="termHints"
      :live-hand-hint="liveHandHint"
      :voice-auto-join="voiceAutoJoin"
      :hidden-to-lobby="Boolean(room.hiddenToLobby)"
      :callout-volume="calloutVolume"
      @close="settingsOpen = false"
      @save="store.setConfig($event)"
      @toggle-auto-deal="store.setAutoDeal($event)"
      @toggle-auto-ready="store.setAutoReady($event)"
      @toggle-mute="toggleMute"
      @toggle-learn-mode="setLearnMode"
      @toggle-term-hints="setTermHints"
      @toggle-live-hand-hint="setLiveHandHint"
      @toggle-voice-auto-join="setVoiceAutoJoin"
      @toggle-room-hidden="setRoomVisible"
      @update-callout-volume="setCalloutVolumeValue"
    />

    <div v-if="exchangeOpen" class="exchange-layer">
      <UiButton
        class="exchange-scrim"
        aria-label="关闭兑换"
        @click="exchangeOpen = false"
      />
      <div class="exchange-card" role="dialog" aria-label="荷官兑换">
        <header class="exchange-head">
          <h2>荷官兑换</h2>
          <UiButton
            class="ghost icon-close"
            aria-label="关闭兑换"
            title="关闭"
            @click="exchangeOpen = false"
          >
            <span class="close-icon" aria-hidden="true"></span>
          </UiButton>
        </header>
        <p class="exchange-note">
          大面额 = <strong>{{ plaqueLabel }}</strong> 方形牌片；小面额 =
          圆形零钱。兑换只改组合，总额不变。
        </p>
        <p v-if="!canExchange" class="exchange-warn">这手牌打完才能兑换</p>
        <dl class="exchange-stats">
          <div>
            <dt>总筹码</dt>
            <dd>{{ formatChipValue(mySeatState?.stack ?? 0) }}</dd>
          </div>
          <div v-if="store.wallet != null">
            <dt>{{ store.walletPractice ? '练习筹码' : '账户余额' }}</dt>
            <dd>
              {{ formatChipValue(store.wallet) }}
              <template v-if="!store.walletPractice && store.walletReserve > 0">（桌外 {{ formatChipValue(store.walletReserve) }}）</template>
            </dd>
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
          <UiButton
            class="primary"
            :disabled="!canExchange || canBuyPlaques < 1"
            @click="exchangeAllLarge"
          >
            全部换成大面额（{{ canBuyPlaques }} 张）
          </UiButton>
          <UiButton
            class="ghost"
            :disabled="!canExchange || myPlaques < 1"
            @click="exchangeAllSmall"
          >
            全部换成小面额（拆 {{ myPlaques }} 张）
          </UiButton>
        </div>
        <label class="exchange-count">
          <span>自定义数量</span>
          <input
            v-model.number="exchangeCount"
            type="number"
            min="1"
            :max="Math.max(canBuyPlaques, myPlaques, 1)"
          />
        </label>
        <div class="exchange-actions">
          <UiButton
            class="ghost"
            :disabled="!canExchange || canBuyPlaques < 1"
            @click="buyPlaques"
          >
            换 {{ exchangeCount }} 张方形
          </UiButton>
          <UiButton
            class="ghost"
            :disabled="!canExchange || myPlaques < 1"
            @click="breakPlaques"
          >
            拆 {{ exchangeCount }} 张方形
          </UiButton>
        </div>
        <p class="exchange-hint">
          短按 B：有零钱则全部换大，否则全部拆小 · 长按 B
          或点「兑换」：打开本面板
        </p>
      </div>
    </div>

    <ActionCallout
      v-if="room"
      :seats="room.seats"
      :hand-id="room.handId"
      :my-seat="store.mySeat"
      :show-flash="termHints"
    />

    <footer
      v-if="mySeatState && game && handLive && (legal || game.preAction)"
      class="hud hud-bottom"
    >
      <ActionBar
        :legal="legal"
        :pre-action="game.preAction"
        :can-act="Boolean(legal)"
        :turn-token="actionTurnToken"
        :pot="game.pot"
        :stack="mySeatState.stack"
        @act="act"
      />
    </footer>

    <div v-if="showChipPlayHud || showSeatSide" class="utility-dock">
      <div v-if="showChipPlayHud" class="chip-play-dock">
        <UiButton
          class="ghost chip-hud-btn"
          :disabled="shuffleDisabled"
          :title="shuffleTitle"
          @click="doChipShuffle"
        >
          {{ shuffleLabel }}
        </UiButton>
        <UiButton
          class="ghost chip-hud-btn"
          title="整理筹码（G）"
          @click="doChipTidy"
        >
          整理
        </UiButton>
      </div>

      <div v-if="showSeatSide" class="seat-side">
        <div class="seat-tools">
          <UiButton
            v-if="store.mySeat !== null"
            class="ghost"
            @click="openExchange"
          >
            兑换
          </UiButton>
          <UiButton
            v-if="canRebuy"
            class="primary"
            @click="store.rebuy()"
          >
            补码
          </UiButton>
          <UiButton
            v-if="canSecureChips"
            class="ghost"
            title="把桌上超过买入上限的筹码挪到桌外，仍算在你的总账里"
            @click="secureMyChips()"
          >
            封存超额
          </UiButton>
          <UiButton
            v-if="showDeal"
            class="primary"
            @click="dealManual"
          >
            发牌
          </UiButton>
          <UiButton
            v-if="store.mySeat !== null"
            @click="store.stand()"
          >
            起身
          </UiButton>
        </div>
      </div>
    </div>

    <CharacterPicker
      v-if="picking && room"
      :title="
        picking.seat === null
          ? '换个角色'
          : `入座 ${picking.seat + 1} 号位 · 选择你的角色`
      "
      :taken-characters="room.takenCharacters"
      :player-id="store.playerId"
      :current-id="myAvatar?.characterId ?? null"
      @pick="pickCharacter"
      @close="picking = null"
    />

    <p v-if="store.lastError" class="toast">{{ store.lastError }}</p>

    <div
      v-if="recordDetail"
      class="record-detail-layer"
      role="dialog"
      aria-modal="true"
      aria-label="单局战绩详情"
      @click.self="recordDetail = null"
    >
      <div class="record-detail-card">
        <header class="record-detail-head">
          <div>
            <h2>第 {{ recordDetail.handId }} 手</h2>
            <p>
              {{
                recordDetail.at
                  ? new Date(recordDetail.at).toLocaleString("zh-CN")
                  : ""
              }}
            </p>
          </div>
          <UiButton
            class="ghost record-detail-close icon-close"
            aria-label="关闭战绩详情"
            title="关闭"
            @click="recordDetail = null"
          >
            <span class="close-icon" aria-hidden="true"></span>
          </UiButton>
        </header>
        <section class="record-detail-board">
          <h3>公共牌</h3>
          <div class="record-cards">
            <span
              v-for="card in recordDetail.board"
              :key="card"
              class="record-card"
              :class="{ red: recordCardIsRed(card) }"
              >{{ recordCardLabel(card) }}</span
            >
            <span v-if="!recordDetail.board?.length" class="record-detail-muted"
              >无公共牌</span
            >
          </div>
        </section>
        <div v-if="recordDetail.players?.length" class="record-player-list">
          <article
            v-for="player in recentRecordPlayers(recordDetail)"
            :key="`${player.seat}-${player.name}`"
            class="record-player"
          >
            <div class="record-player-head">
              <span class="roster-seat">{{
                player.seat == null ? "—" : player.seat + 1
              }}</span>
              <strong>{{ player.name }}</strong>
              <span class="record-hand-name">{{
                player.handName || (player.folded ? "已弃牌" : "未摊牌")
              }}</span>
            </div>
            <div
              v-if="player.holeCards?.length"
              class="record-cards record-hole-cards"
            >
              <span
                v-for="card in player.holeCards"
                :key="`hole-${card}`"
                class="record-card"
                :class="{
                  red: recordCardIsRed(card),
                  highlight: player.keyCards?.includes(card),
                }"
                >{{ recordCardLabel(card) }}</span
              >
            </div>
            <div v-if="player.bestCards?.length" class="record-best-hand">
              <span class="record-detail-muted">最佳组合</span>
              <div class="record-cards">
                <span
                  v-for="card in player.bestCards"
                  :key="`best-${card}`"
                  class="record-card"
                  :class="{
                    red: recordCardIsRed(card),
                    highlight: player.keyCards?.includes(card),
                  }"
                  >{{ recordCardLabel(card) }}</span
                >
              </div>
            </div>
            <div class="record-chip-result">
              <span
                >投入
                <strong>{{ formatChipValue(player.invested) }}</strong></span
              >
              <span
                >获得 <strong>{{ formatChipValue(player.won) }}</strong></span
              >
              <span
                v-if="player.net != null"
                :class="player.net >= 0 ? 'positive' : 'negative'"
              >
                {{ player.net >= 0 ? "净赢" : "净输" }}
                <strong>{{ formatChipValue(Math.abs(player.net)) }}</strong>
              </span>
            </div>
          </article>
        </div>
        <p v-else class="record-detail-muted record-legacy-note">
          这条较早的战绩没有保存玩家手牌明细。
        </p>
        <p v-if="recordDetail.byFold" class="record-fold-note">
          本手由弃牌结束，未摊牌的玩家手牌不会公开。
        </p>
      </div>
    </div>

    <div
      v-if="showReconnectOverlay"
      class="reconnect-overlay"
      role="status"
      aria-live="assertive"
    >
      <div class="reconnect-loading">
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
        <p class="leave-confirm-hint">
          退出后将离开座位；若牌局进行中，可能被记为弃牌。
        </p>
        <div class="leave-confirm-actions">
          <UiButton class="ghost" @click="leaveConfirmOpen = false">
            再想想
          </UiButton>
          <UiButton class="primary" @click="leave">退出房间</UiButton>
        </div>
      </div>
    </div>

    <div
      v-if="
        joinError || store.replaced || store.roomClosedReason || auth.kickNotice
      "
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
              ? "你在另一个窗口进入了这张牌桌"
              : `进不去这张牌桌：${joinError}`
          }}
        </p>
        <UiButton class="primary" @click="leave">回到大厅</UiButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
:global(html.mobile-table-lock),
:global(html.mobile-table-lock body),
:global(html.mobile-table-lock #app) {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  overscroll-behavior: none;
}

:global(html.mobile-table-lock body) {
  position: fixed;
  inset: 0;
}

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

.fullscreen-toast {
  z-index: 50;
}

.hud {
  position: absolute;
  z-index: 2;
}

.bottom-right-controls {
  position: absolute;
  z-index: 4;
  right: 16px;
  bottom: max(12px, env(safe-area-inset-bottom, 0px));
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 7px;
  pointer-events: none;
}

.bottom-right-controls > * {
  pointer-events: auto;
}

.deadlock-recover {
  display: inline-grid;
  place-items: center;
  min-width: 34px;
  width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  border: 1px solid var(--brand-outline);
  border-radius: 10px;
  background: var(--brand-info-surface);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  box-shadow: 0 3px 12px rgba(0, 0, 0, 0.35);
  cursor: pointer;
}

/* 跟右上角设置按钮同尺寸：34px 按钮 + 18px 图标。 */
.deadlock-recover .toolbar-icon {
  width: 18px;
  height: 18px;
}

/* 恢复中：图标换成极短文案，按钮宽度自适应。 */
.deadlock-recover-text {
  padding: 0 4px;
  line-height: 1;
}

.deadlock-recover:has(.deadlock-recover-text) {
  width: auto;
  min-width: 34px;
  padding: 0 6px;
}

.scene-init-error {
  position: absolute;
  z-index: 42;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 12px;
  padding: 24px;
  background: rgba(4, 10, 16, 0.92);
  color: #fff;
  text-align: center;
}

.scene-init-error p { margin: 0; }

.deadlock-recover:disabled {
  color: #fff;
  filter: brightness(0.7);
  cursor: wait;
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
  align-items: baseline;
  gap: 5px;
  /* 左内距归零：牌桌号与下方名单左边缘对齐。 */
  padding: 4px 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  backdrop-filter: none;
}

.room-chip-br {
  top: 16px;
  left: 16px;
  right: auto;
  bottom: auto;
  z-index: 2;
}

.room-label {
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1;
  white-space: nowrap;
}

.room-code {
  /* 与两侧文案同字号，只靠金色区分主次。 */
  font-size: 13px;
  line-height: 1;
  letter-spacing: 0.04em;
  font-variant-numeric: tabular-nums;
  color: var(--gold);
}

/* 买入 / 牌组：紧贴牌桌号，全部靠圆点分隔。 */
.room-meta {
  display: flex;
  align-items: baseline;
  gap: 5px;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.room-meta-dot {
  opacity: 0.45;
}

/* 牌组改成「下一手生效」时提示一下，避免以为没保存成功。 */
.room-meta-item.is-pending {
  color: var(--gold);
}

.room-meta-pending {
  margin-left: 3px;
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(226, 191, 114, 0.16);
  color: var(--gold);
  font-size: 10px;
  font-weight: 700;
}

.top-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  margin-left: auto;
}

/* 右上角：操作图标列 + 账户总筹码。 */
.top-right-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  margin-left: auto;
}

.top-room-voice {
  pointer-events: auto;
}

.street-pause {
  position: absolute;
  left: 50%;
  top: calc(50% + 36px);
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

/* 账户总筹码：PC 也放在右上角最顶上（操作图标列之上）。 */
.wallet-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  order: -1;
  max-width: calc(100vw - 24px);
  margin: 0;
  padding: 4px 11px;
  border: 1px solid var(--brand-outline);
  border-radius: 10px;
  background: var(--brand-info-surface);
  backdrop-filter: blur(6px);
  color: var(--gold);
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: auto;
}

.wallet-badge .wallet-total {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

/* 余额二字：跟金额区分层级，压成次要色。 */
.wallet-badge .wallet-caption {
  color: var(--text-dim);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.wallet-badge .chip-ico {
  font-size: 17px;
}

.wallet-badge strong {
  font-weight: 700;
}

.wallet-badge .wallet-practice {
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  color: #d8e2dc;
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
  margin: 0;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 10px;
  background: rgba(14, 20, 17, 0.72);
  color: var(--text);
  line-height: 0;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.top-actions .icon-btn {
  border-color: var(--brand-outline);
  background: var(--brand-info-surface);
}

.mobile-switch {
  min-height: 34px;
  padding: 5px 10px;
  border-radius: 10px;
  font-size: 12px;
}

.icon-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
  color: var(--gold);
}

.toolbar-icon {
  display: block;
  width: 18px;
  height: 18px;
  flex: none;
  background: currentColor;
  -webkit-mask-position: center;
  -webkit-mask-size: contain;
  -webkit-mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
  mask-repeat: no-repeat;
}

.toolbar-icon-setting {
  -webkit-mask-image: url("/svgs/setting.svg");
  mask-image: url("/svgs/setting.svg");
}

.toolbar-icon-exit {
  -webkit-mask-image: url("/svgs/back.svg");
  mask-image: url("/svgs/back.svg");
}

/* 玩法介绍：没有对应图标资源，用文字问号保持同尺寸按钮。 */
.rules-btn {
  color: var(--gold);
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
}

.toolbar-icon-wrench {
  -webkit-mask-image: url("/svgs/wrench.svg");
  mask-image: url("/svgs/wrench.svg");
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
  background: rgba(4, 8, 6, 0.42);
  pointer-events: auto;
}

.reconnect-loading {
  display: grid;
  justify-items: center;
  gap: 14px;
  color: rgba(255, 236, 196, 0.95);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.55);
}

.reconnect-loading p {
  margin: 0;
  font-size: 14px;
  letter-spacing: 0.02em;
}

.reconnect-spinner {
  width: 40px;
  height: 40px;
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
  position: absolute;
  top: 42px;
  left: 16px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: 0;
  margin: 0;
  /* 左内距归零：跟牌桌号左边缘对齐。 */
  padding: 2px 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

/* Desktop has one roster control in the panel header; the separate toggle is for phones. */
@media (min-width: 761px) {
  .roster-toggle {
    display: none;
  }
}

.roster-scrim {
  display: none;
}

.roster-close {
  display: none;
}

.roster {
  top: 44px;
  left: 16px;
  right: auto;
  display: flex;
  flex-direction: column;
  min-width: 220px;
  max-height: calc(100vh - 106px);
  max-height: calc(100dvh - 106px);
  overflow: hidden;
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
  padding: 0;
  border: 0;
  background: transparent;
  backdrop-filter: none;
}

.roster-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0;
  border-bottom: 0;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.roster-head:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 3px;
}

.roster-head-title {
  display: flex;
  flex: 1 1 auto;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.roster-head-title h2 {
  margin: 0;
  color: var(--gold);
  font-size: 16px;
}

.roster-head-count {
  color: var(--text-dim);
  font-size: 12px;
}

/* 展开/收起箭头：只留一个无底色、无边框的 chevron，整个名单头部都可点。 */
.roster-chevron {
  display: block;
  flex: none;
  width: 8px;
  height: 8px;
  margin-right: 4px;
  color: #ffffff;
  border-right: 1.6px solid currentColor;
  border-bottom: 1.6px solid currentColor;
  transform: translateY(-2px) rotate(45deg);
  transition: transform 160ms ease;
  opacity: 0.85;
}

.roster-chevron.open {
  transform: translateY(2px) rotate(-135deg);
}

/* 手机名单文案右侧的箭头：只靠 flex 居中，但要补掉旋转带来的墨迹偏移。 */
.roster-toggle .roster-chevron {
  display: block;
  margin: 0 0 0 1px;
  /* 用 border 拼出来的 chevron 旋转后墨迹并不在盒子中心：45° 时整块偏下约 2.8px，
     只写 rotate 会比文案低半个字，所以要补一个等量的反向位移。
     -135° 时墨迹偏上同样的量，开合两态各补各自的。 */
  transform: translateY(-2.8px) rotate(45deg);
}

.roster-toggle .roster-chevron.open {
  transform: translateY(2.8px) rotate(-135deg);
}

.roster-heading-mobile { display: none; }

.roster-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  display: block;
  padding: 0;
  margin-top: 8px;
}

.roster.collapsed .roster-scroll {
  display: none;
}

/* 聊天常驻块：贴在「名单」触发器下面，直接压在场景上，不套卡片。 */
.chat-hud {
  top: 78px;
  left: 16px;
  z-index: 3;
  display: grid;
  justify-items: stretch;
  gap: 2px;
  width: 220px;
  max-width: calc(100vw - 32px);
  transition: left 160ms ease;
}

/* PC 名单展开时把聊天挪到名单右侧，避免互相遮挡。 */
.chat-hud.is-shifted {
  left: 246px;
}

/* 只留「聊天」两个字做标识，不带头条背景、不带条数。 */
.chat-hud-title {
  color: var(--gold);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85), 0 0 6px rgba(0, 0, 0, 0.55);
}

.chat-hud .chat-list {
  --chat-row: 22px;
  height: calc(var(--chat-row) * var(--chat-rows, 5));
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

.chat-hud .chat-row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: var(--chat-row);
  padding: 0;
  border: 0;
  background: transparent;
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  /* 没有底板，靠描边阴影保证压在地板上也读得清。 */
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85), 0 0 6px rgba(0, 0, 0, 0.55);
}

.chat-name {
  flex: none;
  max-width: 72px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #c7cec6;
  font-size: 11px;
}

.chat-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #f2f4ef;
}

/* 自己的消息用金色；别人的保持普通文字色。 */
.chat-hud .chat-row.mine .chat-text {
  color: var(--gold);
}

.chat-hud .chat-empty {
  color: #a3ada3;
  font-size: 12px;
}

/* 放大按钮：只要一个正方形图标位，无底色无边框，图标颜色对齐上方「聊天」标题。 */
.chat-expand {
  justify-self: start;
  width: 26px;
  min-width: 26px;
  height: 26px;
  min-height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--gold);
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
}

.chat-expand:hover {
  background: transparent;
  opacity: 0.8;
}

.chat-expand-icon {
  width: 15px;
  height: 15px;
  flex: none;
  background: currentColor;
  -webkit-mask-image: url("/svgs/expand.svg");
  mask-image: url("/svgs/expand.svg");
  -webkit-mask-position: center;
  -webkit-mask-size: contain;
  -webkit-mask-repeat: no-repeat;
  mask-position: center;
  mask-size: contain;
  mask-repeat: no-repeat;
}

.roster-title {
  margin: 0 0 6px;
  color: var(--text-dim);
  font-size: 12px;
}

.roster-list,
.roster ul {
  margin: 0 0 10px;
  padding: 0;
  list-style: none;
}

.roster ul:last-child,
.roster-list:last-child {
  margin-bottom: 0;
}

.roster li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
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
  color: inherit;
  font-size: 11px;
  font-weight: 400;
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
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px 6px;
  font-size: inherit;
  line-height: inherit;
  min-width: 0;
  white-space: nowrap;
}

.roster-player-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.roster-stats {
  color: var(--text-dim);
  font-size: 11px;
  line-height: 1.3;
}

.roster-tag {
  display: inline;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: none;
  color: var(--gold);
  font-size: 12px;
  line-height: inherit;
}

.roster-tag.dim {
  color: var(--text-dim);
}

.roster-tag.is-bot {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #cfe0ff;
  flex: none;
  white-space: nowrap;
  font-size: inherit;
}

.roster-bot-icon {
  display: inline-block;
  width: 13px;
  height: 13px;
  flex: none;
  background: currentColor;
  color: #cfe0ff;
  -webkit-mask: url("/svgs/bot.svg") center / contain no-repeat;
  mask: url("/svgs/bot.svg") center / contain no-repeat;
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
  margin: 0 0 10px;
  min-height: 36px;
  padding: 4px 8px;
  font-size: 12px;
}

.records {
  display: grid;
  gap: 6px;
  width: 100%;
  max-width: none;
}

.records > li {
  display: block;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
}

.record-entry {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px;
  width: 100%;
  padding: 8px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.035);
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.record-entry:hover {
  border-color: rgba(230, 195, 90, 0.45);
  background: rgba(230, 195, 90, 0.07);
}

.record-entry-hand {
  color: var(--gold);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.record-entry-summary {
  min-width: 0;
  overflow: hidden;
  color: var(--text-dim);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.records li {
  color: var(--text-dim);
  font-size: 11px;
  line-height: 1.35;
}

.roster-list > li {
  gap: 9px;
  margin-bottom: 5px;
  padding: 7px 8px;
  border: 1px solid rgba(255, 255, 255, 0.075);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.2);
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
  z-index: 20;
  left: 50%;
  bottom: 20px;
  width: max-content;
  max-width: min(320px, calc(100vw - 16px));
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

.hud-bottom :deep(.action-bar) {
  width: min(320px, calc(100vw - 16px));
  max-width: 100%;
}

.hud-bottom :deep(.actions-row) {
  width: 100%;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.hud-bottom :deep(.action-choice) {
  width: auto;
}

.hud-bottom :deep(.action-choice-row > .ui-btn) {
  height: 38px;
  min-height: 38px;
  padding-right: 4px;
  font-size: 12px;
  white-space: nowrap;
}

.utility-dock {
  position: absolute;
  z-index: 25;
  left: 16px;
  bottom: 20px;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  max-width: calc(100vw - 32px);
  pointer-events: auto;
}

.chip-play-dock,
.seat-side {
  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
}

.chip-play-dock {
  gap: 6px;
}
.chip-play-dock .ui-btn {
  border-color: var(--brand-outline);
  background: var(--brand-info-surface);
  font-size: 13px;
}

.seat-tools {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
}

.seat-tools .ui-btn,
.chip-hud-btn {
  box-sizing: border-box;
  width: 56px;
  min-width: 56px;
  height: 42px;
  min-height: 42px;
  padding: 4px;
  justify-content: center;
  border-radius: 8px;
}

.seat-tools .ui-btn {
  border-color: var(--brand-outline);
  background: var(--brand-info-surface);
  font-size: 13px;
}

.seat-tools .ui-btn:hover:not(.is-disabled) {
  background: var(--brand-info-hover);
}

.seat-tools .ui-btn.primary,
.seat-tools .ui-btn.primary:hover:not(.is-disabled) {
  border-color: var(--brand-outline);
  background: var(--felt);
}

.seat-tools .ui-btn.primary:hover:not(.is-disabled) {
  background: var(--brand-navy-light);
}

.seat-tools .ui-btn.active {
  border-color: var(--gold);
  color: var(--gold);
}

.roster-wallet {
  margin: 0 0 8px;
  color: var(--text-dim);
  font-size: 13px;
}

.roster-wallet strong {
  color: var(--gold);
  font-variant-numeric: tabular-nums;
}

.chip-hud-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 600;
}

/* Portrait / narrow phone — tokens from style.css; PC unchanged. */
@media (max-width: 760px) {
  .table-page {
    padding: env(safe-area-inset-top, 0) env(safe-area-inset-right, 0)
      env(safe-area-inset-bottom, 0) env(safe-area-inset-left, 0);
  }

  .hud-top {
    top: max(8px, env(safe-area-inset-top, 0px));
    left: 8px;
    right: 8px;
    gap: var(--touch-gap, 8px);
  }

  .room-chip {
    gap: 5px;
    padding: 2px 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    backdrop-filter: none;
  }

  .room-chip-br {
    top: max(8px, env(safe-area-inset-top, 0px));
    left: max(8px, env(safe-area-inset-left, 0px));
    right: auto;
    bottom: auto;
  }

  /* 手机：账户总额放右上角、排在玩法按钮上面；买入 / 牌组跟牌桌号走。 */
  .wallet-badge {
    position: static;
    order: -1;
    padding: 3px 8px;
    border-radius: 9px;
    font-size: 12px;
  }

  .wallet-badge .chip-ico {
    font-size: 14px;
  }

  /* 牌桌参数在手机上也跟着牌桌号，字号压到 11px 保持单行。 */
  .room-meta {
    display: flex;
    font-size: 11px;
    gap: 4px;
  }

  .room-label {
    color: #fff;
    font-size: 12px;
  }

  .room-code {
    font-size: 12px;
    letter-spacing: 0.04em;
  }

  .top-actions {
    gap: var(--touch-gap, 8px);
  }

  .top-actions .ghost {
    min-height: var(--touch-min, 44px);
    padding: var(--btn-pad-y-ghost, 10px) var(--btn-pad-x-ghost, 14px);
    border-radius: var(--radius-btn, 12px);
    font-size: var(--font-label, 14px);
  }

  .desk-only-btn {
    display: none;
  }

  /* 名单入口：只是一段可点的文案 + 人数 + 右侧箭头，不再是按钮。 */
  .roster-toggle {
    top: max(32px, calc(env(safe-area-inset-top, 0px) + 26px));
    left: max(8px, env(safe-area-inset-left, 0px));
    display: inline-flex;
    align-items: center;
    gap: 4px;
    width: auto;
    min-width: 0;
    height: auto;
    min-height: 0;
    padding: 2px 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.2;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .roster-toggle:hover,
  .roster-toggle:active {
    color: #ffffff;
    background: transparent;
  }

  .roster-toggle-label {
    text-decoration: underline;
    text-decoration-color: rgba(255, 255, 255, 0.4);
    text-underline-offset: 3px;
  }

  .roster-toggle-count {
    color: #ffffff;
    font-variant-numeric: tabular-nums;
  }

  .roster-toggle-total {
    color: rgba(255, 255, 255, 0.55);
    font-size: 0.85em;
  }

  /* 手机聊天常驻块：屏幕小，只留 2 行，压在名单触发器正下方，尽量不盖牌桌。 */
  .chat-hud {
    --chat-rows: 2;
    top: max(56px, calc(env(safe-area-inset-top, 0px) + 50px));
    left: max(8px, env(safe-area-inset-left, 0px));
    width: 190px;
    max-width: calc(66vw - 8px);
    font-size: 12px;
  }

  .chat-hud .chat-list {
    --chat-row: 20px;
  }

  .chat-hud-title {
    font-size: 11px;
  }

  /* 手机手指粗，图标按钮给到 30px 仍然是无底色无边框。 */
  .chat-expand {
    width: 30px;
    min-width: 30px;
    height: 30px;
    min-height: 30px;
  }

  /* 手机上名单是整屏弹框，聊天跟着一起被遮住，不需要横移。 */
  .chat-hud.is-shifted {
    left: max(8px, env(safe-area-inset-left, 0px));
  }

  /* Decorative card faces — exception to font-min; slightly larger on phone. */
  .board-pip {
    width: 30px;
    height: 40px;
  }

  .board-pip b {
    font-size: 12px;
  }

  .board-pip i {
    font-size: 11px;
  }

  .icon-btn {
    width: 34px;
    height: 34px;
    min-width: 34px;
    min-height: 34px;
    border-radius: 9px;
  }

  .icon-btn .toolbar-icon {
    width: 17px;
    height: 17px;
  }

  .roster-scrim {
    display: block;
    position: absolute;
    z-index: 2025;
    inset: 0;
    border: none;
    border-radius: 0;
    background: rgba(4, 6, 8, 0.62);
  }

  .roster {
    top: max(8px, env(safe-area-inset-top, 0px));
    left: max(8px, env(safe-area-inset-left, 0px));
    right: auto;
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
    z-index: 2026;
    width: min(360px, calc(100vw - 24px));
    min-width: 0;
    max-width: none;
    max-height: none;
    height: auto;
    padding: 12px;
    border-radius: 14px;
    opacity: 0;
    visibility: hidden;
    transform: translateX(-12px) scale(0.98);
    transition: opacity 0.16s ease-out, transform 0.16s ease-out,
      visibility 0.16s;
    pointer-events: none;
    font-size: 13px;
  }

  .roster.open {
    opacity: 1;
    visibility: visible;
    transform: translateX(0) scale(1);
    pointer-events: auto;
  }

  .roster-head {
    padding: 0 0 10px;
    margin-bottom: 8px;
    border-bottom: 1px solid var(--line);
  }

  .bottom-right-controls {
    right: max(8px, env(safe-area-inset-right, 0px));
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
    gap: 6px;
  }

  .deadlock-recover {
    width: 34px;
    min-width: 34px;
    height: 34px;
    min-height: 34px;
    padding: 0;
    border-radius: 9px;
  }

  .deadlock-recover .toolbar-icon {
    width: 17px;
    height: 17px;
  }

  .roster-scroll {
    gap: 8px;
    max-height: none;
    padding: 0 2px 2px;
  }

  .roster-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 36px;
    padding: 0;
    border-radius: 10px;
    font-size: 12px;
    line-height: 1;
  }

  /* The mobile modal always shows the full roster regardless of the saved PC collapse state. */
  .roster.collapsed {
    min-width: 0;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--surface);
    backdrop-filter: blur(10px);
  }

  .roster.collapsed .roster-scroll,
  .roster.open .roster-scroll {
    display: block;
  }

  .roster-chevron {
    display: none;
  }

  .roster-head-title h2 { font-size: 16px; }

  .roster li {
    padding: 7px 8px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
    background: rgba(0, 0, 0, 0.28);
  }

  .add-bot {
    min-height: 32px;
    padding: 6px 10px;
    border-radius: 8px;
    font-size: 12px;
  }

  .utility-dock {
    display: flex;
    left: max(8px, env(safe-area-inset-left, 0px));
    bottom: max(82px, calc(env(safe-area-inset-bottom, 0px) + 78px));
    flex-direction: column;
    align-items: stretch;
    gap: 5px;
  }

  .chip-play-dock,
  .seat-side {
    flex-direction: column;
    align-items: stretch;
  }

  .seat-tools {
    flex-direction: column;
    align-items: stretch;
    gap: 5px;
  }

  .seat-tools .ui-btn,
  .chip-hud-btn {
    height: 44px;
    min-height: 44px;
  }

  .hud-bottom {
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
    max-width: calc(100vw - 16px);
  }

  .hud-bottom :deep(.action-choice-row > .ui-btn) {
    height: 32px;
    min-height: 32px;
    padding-top: 2px;
    padding-bottom: 2px;
    font-size: 11px;
  }

  .street-pause {
    font-size: var(--font-min, 14px);
    padding: 4px 10px;
  }

  .roster-title,
  .roster-stats,
  .records li {
    font-size: 11px;
  }

  .roster-tag {
    font-size: 10px;
  }

  .roster-seat {
    width: 22px;
    height: 22px;
    background: rgba(212, 175, 55, 0.18);
    color: var(--gold);
    font-weight: 700;
  }

  .add-bot {
    min-height: 32px;
    border-radius: 8px;
  }

  .toast {
    bottom: max(120px, calc(env(safe-area-inset-bottom, 0px) + 100px));
    left: 16px;
    right: 16px;
    transform: none;
    text-align: center;
    font-size: var(--font-min, 14px);
  }

  .exchange-note,
  .exchange-hint,
  .exchange-warn,
  .exchange-count,
  .exchange-stats dt,
  .leave-confirm-hint {
    font-size: var(--font-min, 14px) !important;
  }
}

/* Phone landscape: keep the felt open; chrome stays as chips / drawers. */
.table-page.phone-landscape {
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  min-height: 0;
  overscroll-behavior: none;
  padding: env(safe-area-inset-top, 0) env(safe-area-inset-right, 0)
    env(safe-area-inset-bottom, 0) env(safe-area-inset-left, 0);
}

.table-page.phone-landscape .hud-top {
  inset: 0;
  display: block;
  pointer-events: none;
}

/* 横屏：右上角整组（总额 + 操作图标）绝对定位，总额在最上面。 */
.table-page.phone-landscape .top-right-stack {
  position: absolute;
  top: max(6px, env(safe-area-inset-top, 0px));
  right: max(8px, env(safe-area-inset-right, 0px));
  gap: 6px;
  margin: 0;
  pointer-events: auto;
}

.table-page.phone-landscape .top-actions {
  position: static;
  align-items: flex-end;
  gap: 5px;
  pointer-events: auto;
}

.table-page.phone-landscape .room-chip {
  gap: 5px;
  padding: 2px 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  backdrop-filter: none;
}

.table-page.phone-landscape .room-chip-br {
  top: max(6px, env(safe-area-inset-top, 0px));
  left: max(8px, env(safe-area-inset-left, 0px));
  right: auto;
  bottom: auto;
  width: auto;
  flex-direction: row;
  gap: 6px;
  transform: none;
}

.table-page.phone-landscape .room-code {
  font-size: 12px;
  letter-spacing: 0.04em;
  writing-mode: horizontal-tb;
}

.table-page.phone-landscape .room-label {
  writing-mode: horizontal-tb;
  color: #fff;
  font-size: 12px;
}

/* 横屏手机：同样固定在右下角「脱卡」上方，压缩字号。 */
.table-page.phone-landscape .deadlock-recover {
  right: auto;
  width: 34px;
  min-width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  border-radius: 10px;
}

.table-page.phone-landscape .bottom-right-controls {
  right: max(8px, env(safe-area-inset-right, 0px));
  bottom: max(8px, env(safe-area-inset-bottom, 0px));
  gap: 6px;
}

.table-page.phone-landscape .wallet-badge {
  position: static;
  order: -1;
  padding: 3px 8px;
  font-size: 12px;
}

.table-page.phone-landscape .wallet-badge .chip-ico {
  font-size: 14px;
}

/* 横屏：买入 / 牌组回到牌桌号这一行，单行显示。 */
.table-page.phone-landscape .room-meta {
  display: flex;
  font-size: 11px;
  gap: 4px;
}

.table-page.phone-landscape .top-actions .ghost {
  width: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 4px;
  border-radius: var(--radius-btn, 12px);
  font-size: var(--font-label, 14px);
}

.table-page.phone-landscape .top-actions {
  position: static;
  top: auto;
  right: auto;
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
}

/* Decorative card faces — exception to font-min; match mobile board readability. */
.table-page.phone-landscape .board-pip {
  width: 28px;
  height: 38px;
}

.table-page.phone-landscape .board-pip b {
  font-size: 12px;
}

.table-page.phone-landscape .board-pip i {
  font-size: 10px;
}

.table-page.phone-landscape .icon-btn {
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
  border-radius: 10px;
}

.table-page.phone-landscape .icon-btn .toolbar-icon {
  width: 18px;
  height: 18px;
}

.table-page.phone-landscape .roster-toggle {
  position: absolute;
  top: max(30px, calc(env(safe-area-inset-top, 0px) + 24px));
  left: max(8px, env(safe-area-inset-left, 0px));
  right: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  width: auto;
  min-width: 0;
  height: auto;
  min-height: 0;
  padding: 2px 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: #ffffff;
  font-size: 12px;
  line-height: 1.2;
}

/* 横屏手机屏幕矮：聊天也收到 2 行，贴着名单触发器摆放。 */
.table-page.phone-landscape .chat-hud {
  --chat-rows: 2;
  top: max(52px, calc(env(safe-area-inset-top, 0px) + 46px));
  left: max(8px, env(safe-area-inset-left, 0px));
  width: 186px;
  max-height: calc(100dvh - 64px);
}

.table-page.phone-landscape .chat-hud .chat-list {
  --chat-row: 20px;
}

.table-page.phone-landscape .roster-scrim {
  display: block;
  position: absolute;
  z-index: 2025;
  inset: 0;
  border: none;
  border-radius: 0;
  background: rgba(4, 6, 8, 0.55);
}

.table-page.phone-landscape .roster {
  top: max(8px, env(safe-area-inset-top, 0px));
  left: max(8px, env(safe-area-inset-left, 0px));
  right: auto;
  bottom: max(8px, env(safe-area-inset-bottom, 0px));
  z-index: 2026;
  width: min(320px, calc(100vw - 24px));
  min-width: 0;
  max-width: none;
  max-height: none;
  height: auto;
  padding: 10px;
  border-radius: 14px;
  opacity: 0;
  visibility: hidden;
  transform: translateX(-12px) scale(0.98);
  transition: opacity 0.16s ease-out, transform 0.16s ease-out, visibility 0.16s;
  pointer-events: none;
  font-size: 12px;
}

.table-page.phone-landscape .roster.open {
  opacity: 1;
  visibility: visible;
  transform: translateX(0) scale(1);
  pointer-events: auto;
}

.table-page.phone-landscape .roster-head {
  padding: 0 0 8px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--line);
}

.table-page.phone-landscape .roster-scroll {
  gap: 8px;
  max-height: none;
  padding: 0 2px 2px;
}

.table-page.phone-landscape .roster-close {
  display: inline-flex;
  min-height: 36px;
  padding: 0;
  border-radius: 10px;
  font-size: 12px;
}

.table-page.phone-landscape .roster.collapsed .roster-scroll,
.table-page.phone-landscape .roster.open .roster-scroll {
  display: block;
}

.table-page.phone-landscape .roster.collapsed {
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  backdrop-filter: blur(10px);
}

.table-page.phone-landscape .roster-chevron {
  display: none;
}

/* 横屏名单文案右侧的箭头也要保留（上面这条只针对面板头部）。 */
.table-page.phone-landscape .roster-toggle .roster-chevron {
  display: block;
}

.table-page.phone-landscape .roster-heading-desktop {
  display: none;
}

.table-page.phone-landscape .roster-heading-mobile {
  display: inline;
}

.table-page.phone-landscape .roster li {
  gap: 6px;
  padding: 5px 7px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.28);
}

.table-page.phone-landscape .roster-seat {
  width: 20px;
  height: 20px;
  background: rgba(212, 175, 55, 0.18);
  color: var(--gold);
  font-size: 10px;
  font-weight: 700;
}

.table-page.phone-landscape .roster-name {
  font-size: 12px;
}

.table-page.phone-landscape .add-bot {
  min-height: 28px;
  padding: 4px 8px;
  font-size: 12px;
}

.table-page.phone-landscape .desk-only-btn {
  display: none;
}

.table-page.phone-landscape .utility-dock {
  display: flex;
  left: max(8px, env(safe-area-inset-left, 0px));
  bottom: max(8px, env(safe-area-inset-bottom, 0px));
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
}

.table-page.phone-landscape .chip-play-dock,
.table-page.phone-landscape .seat-side {
  flex-direction: column;
  align-items: stretch;
}

.table-page.phone-landscape .seat-tools {
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
}

.table-page.phone-landscape .hud-bottom {
  bottom: max(0px, calc(env(safe-area-inset-bottom, 0px) - 8px));
  left: 50%;
  width: max-content;
  max-width: min(320px, calc(100vw - 16px));
  transform: translateX(-50%);
}

.table-page.phone-landscape .mobile-switch {
  display: none;
}

.table-page.phone-landscape .hud-bottom :deep(.action-bar) {
  width: min(320px, calc(100vw - 16px));
  max-width: 100%;
}

.table-page.phone-landscape .hud-bottom :deep(.actions-row) {
  width: 100%;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.table-page.phone-landscape .hud-bottom :deep(.action-choice) {
  width: auto;
}

.table-page.phone-landscape .hud-bottom :deep(.action-choice-row > .ui-btn) {
  height: 32px;
  min-height: 32px;
  padding-top: 2px;
  padding-bottom: 2px;
  padding-right: 4px;
  font-size: 12px;
  white-space: nowrap;
}

.table-page.phone-landscape .street-pause {
  font-size: var(--font-min, 14px);
  padding: 4px 10px;
}

.table-page.phone-landscape .roster-title,
.table-page.phone-landscape .roster-stats,
.table-page.phone-landscape .records li {
  font-size: 11px;
}

.table-page.phone-landscape .roster-tag {
  font-size: 10px;
}

.table-page.phone-landscape .toast {
  bottom: max(64px, calc(env(safe-area-inset-bottom, 0px) + 56px));
  left: 50%;
  right: auto;
  transform: translateX(-50%);
  font-size: var(--font-min, 14px);
}

.table-page.phone-landscape :deep(.coach) {
  top: max(48px, calc(env(safe-area-inset-top, 0px) + 44px));
  left: max(8px, env(safe-area-inset-left, 0px));
  max-width: min(280px, 42vw);
}

.exchange-layer {
  position: absolute;
  inset: 0;
  z-index: 12;
  display: grid;
  place-items: center;
  padding: 20px;
}

.record-detail-layer {
  position: absolute;
  z-index: 38;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(4, 7, 6, 0.72);
}

.record-detail-card {
  width: min(680px, 100%);
  max-height: min(82vh, 760px);
  max-height: min(82dvh, 760px);
  overflow: auto;
  padding: 18px;
  border: 1px solid rgba(230, 195, 90, 0.24);
  border-radius: 14px;
  background: rgba(16, 22, 19, 0.98);
  color: #f2ebe0;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
}

.record-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.record-detail-head h2,
.record-detail-head p,
.record-detail-board h3 {
  margin: 0;
}

.record-detail-head h2 {
  font-size: 18px;
}

.record-detail-head p,
.record-detail-muted {
  color: var(--text-dim);
  font-size: 12px;
}

.record-detail-close {
  min-height: 36px;
  padding: 4px 12px;
  border-radius: 4px;
}

.record-detail-board {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.045);
}

.record-detail-board h3 {
  flex: none;
  color: var(--text-dim);
  font-size: 12px;
}

.record-player-list {
  display: grid;
  gap: 8px;
}

.record-player {
  display: grid;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid rgba(255, 255, 255, 0.075);
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.025);
}

.record-player-head,
.record-chip-result {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.record-hand-name {
  margin-left: auto;
  color: #f0d48a;
  font-size: 13px;
  font-weight: 700;
}

.record-cards {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.record-card {
  display: inline-grid;
  place-items: center;
  min-width: 34px;
  height: 44px;
  padding: 0 5px;
  border: 1px solid rgba(20, 24, 22, 0.18);
  border-radius: 5px;
  background: #f7f5ed;
  color: #202522;
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
}

.record-card.red {
  color: #c53b3b;
}

.record-card.highlight {
  border-color: #e6c35a;
  box-shadow: inset 0 0 0 2px #e6c35a, 0 0 10px rgba(230, 195, 90, 0.42);
}

.record-best-hand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.record-chip-result {
  flex-wrap: wrap;
  justify-content: flex-end;
  padding-top: 6px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  color: var(--text-dim);
  font-size: 12px;
}

.record-chip-result strong {
  color: #f3eee3;
  font-variant-numeric: tabular-nums;
}

.record-chip-result .positive,
.record-chip-result .positive strong {
  color: #92d5a6;
}

.record-chip-result .negative,
.record-chip-result .negative strong {
  color: #e69686;
}

.record-legacy-note {
  margin: 16px 0 0;
}

.record-fold-note {
  margin: 12px 0 0;
  color: var(--text-dim);
  font-size: 12px;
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
  font-size: 14px;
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
  font-size: 14px;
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
  font-size: 14px;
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
  font-size: 14px;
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
  font-size: 14px !important;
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
