<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PrefKey, getString } from '../prefs.js'
import { useRoomStore } from '../stores/room'
import { PokerScene } from '../three/PokerScene'

const store = useRoomStore()
const route = useRoute()
const router = useRouter()

const name = ref(store.playerName)
const code = ref(String(route.query.code ?? getString(PrefKey.lastRoomCode, '')))
const busy = ref(false)
const error = ref('')
const stageEl = ref(null)
const showLabs = import.meta.env.DEV

const validCode = computed(() => /^\d{6}$/.test(code.value))
const lanUrl = computed(() => store.shareUrls[0] ?? '')

let scene = null

onMounted(() => {
  store.connect().catch((e) => {
    error.value = e.message
  })

  if (!stageEl.value) return
  scene = new PokerScene(stageEl.value, {})
  // Showcase: slow orbit; pointer-events are blocked by the frost layer.
  if (scene.controls) {
    scene.controls.autoRotate = true
    scene.controls.autoRotateSpeed = 0.35
    scene.controls.enableZoom = false
    scene.controls.enablePan = false
  }
  const emptySeats = Array.from({ length: 9 }, (_, index) => ({
    index,
    playerId: null,
    name: '',
    stack: 0,
    bet: 0,
    inHand: false,
    folded: false,
    connected: false,
  }))
  scene.update?.({
    seats: emptySeats,
    spectators: [],
    stage: 'idle',
    board: [],
    pots: [],
    button: -1,
    mySeat: null,
    clockOffset: 0,
  })
})

onBeforeUnmount(() => {
  scene?.dispose()
  scene = null
})

function onCodeInput(event) {
  code.value = event.target.value.replace(/\D/g, '').slice(0, 6)
}

async function run(action) {
  if (!name.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const roomCode = await action()
    router.push({ name: 'table', params: { code: roomCode } })
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

const create = () => run(() => store.createRoom(name.value))
const join = () => validCode.value && run(() => store.joinRoom(code.value, name.value))
</script>

<template>
  <main class="lobby">
    <div ref="stageEl" class="lobby-stage" aria-hidden="true" />
    <div class="lobby-frost" aria-hidden="true" />

    <div class="lobby-content">
      <section class="intro">
        <p class="eyebrow">在线练习房</p>
        <h1>德州扑克</h1>
        <p class="lead">开一张牌桌，把 6 位编号发给朋友，就能坐到一起练。</p>
      </section>

      <form class="panel" @submit.prevent="join">
        <label class="field">
          <span>你的昵称</span>
          <input v-model.trim="name" maxlength="12" placeholder="最多 12 个字" autocomplete="nickname" />
        </label>

        <button type="button" class="primary" :disabled="busy || !name" @click="create">
          创建新牌桌
        </button>

        <div class="divider"><span>或者加入朋友的牌桌</span></div>

        <label class="field">
          <span>牌桌编号</span>
          <input
            :value="code"
            inputmode="numeric"
            maxlength="6"
            placeholder="6 位数字"
            class="code-input"
            @input="onCodeInput"
          />
        </label>
        <button type="submit" :disabled="busy || !name || !validCode">加入牌桌</button>

        <p v-if="error" class="error">{{ error }}</p>
      </form>

      <p v-if="lanUrl" class="lan">
        朋友在浏览器打开 <code>{{ lanUrl }}</code>，输入编号即可加入
      </p>

      <template v-if="showLabs">
        <p class="dev-link">
          <router-link :to="{ name: 'pose-lab' }">手牌姿态实验室</router-link>
          <span> · 手动调 flat / peek / rest，复制 JSON 发给 AI</span>
        </p>
        <p class="dev-link">
          <router-link :to="{ name: 'seat-lab' }">座位布局实验室</router-link>
          <span> · 调牌桌大小 / 每座人物坐下位置，复制 JSON 发给 AI</span>
        </p>
        <p class="dev-link">
          <router-link :to="{ name: 'char-pose-lab' }">角色坐姿实验室</router-link>
          <span> · 桌外单椅调坐姿/手臂，同步到牌桌玩家</span>
        </p>
        <p class="dev-link">
          <router-link :to="{ name: 'table-lab' }">牌桌实验室</router-link>
          <span> · 调围边厚度 / 杯托深度 / 桌面尺寸，复制 JSON 发给 AI</span>
        </p>
        <p class="dev-link">
          <router-link :to="{ name: 'seat-slot-lab' }">座位分区实验室</router-link>
          <span> · 围裙 A–F / 前方 G–L，规定手牌·筹码·D钮·沙漏位置</span>
        </p>
      </template>
    </div>
  </main>
</template>

<style scoped>
.lobby {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  min-height: 100vh;
  min-height: 100dvh;
  overflow: clip;
}

.lobby-stage {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
}

.lobby-stage :deep(canvas) {
  display: block;
  width: 100% !important;
  height: 100% !important;
}

.lobby-frost {
  position: fixed;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background:
    radial-gradient(ellipse 80% 60% at 50% 40%, rgba(8, 14, 11, 0.28), rgba(6, 9, 8, 0.62)),
    rgba(8, 12, 10, 0.38);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
}

.lobby-content {
  position: relative;
  z-index: 2;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 360px);
  align-content: center;
  align-items: center;
  gap: 48px 64px;
  max-width: 980px;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0 auto;
  padding: 64px 32px;
  overflow-x: clip;
}

.intro {
  min-width: 0;
}

.eyebrow {
  margin: 0 0 8px;
  color: var(--gold);
  letter-spacing: 0.14em;
  font-size: 13px;
  text-shadow: 0 1px 12px rgba(0, 0, 0, 0.45);
}

h1 {
  margin: 0;
  font-size: clamp(40px, 6vw, 56px);
  line-height: 1.05;
  overflow-wrap: anywhere;
  text-shadow: 0 2px 24px rgba(0, 0, 0, 0.55);
}

.lead {
  max-width: 420px;
  margin: 16px 0 0;
  color: var(--text-dim);
  font-size: 17px;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.4);
}

.panel {
  width: 100%;
  min-width: 0;
  display: grid;
  gap: 14px;
  padding: 24px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 16px;
  background: rgba(14, 20, 17, 0.55);
  backdrop-filter: blur(22px) saturate(1.2);
  -webkit-backdrop-filter: blur(22px) saturate(1.2);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.35);
}

.field {
  display: grid;
  gap: 6px;
  font-size: 13px;
  color: var(--text-dim);
}

input {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 11px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: rgba(8, 12, 10, 0.72);
  color: var(--text);
  font-size: 16px;
}

input:focus {
  outline: 2px solid var(--gold);
  outline-offset: -1px;
}

.code-input {
  font-size: 22px;
  letter-spacing: 0.3em;
  font-variant-numeric: tabular-nums;
}

.panel > button {
  width: 100%;
}

.divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 6px 0;
  color: var(--text-dim);
  font-size: 12px;
}

.divider::before,
.divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--line);
}

.error {
  margin: 0;
  color: var(--danger);
  font-size: 14px;
}

.lan {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--text-dim);
  font-size: 14px;
  overflow-wrap: anywhere;
  word-break: break-word;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.4);
}

.lan code {
  color: var(--text);
}

.dev-link {
  grid-column: 1 / -1;
  margin: 0;
  font-size: 13px;
  color: var(--text-dim);
}

.dev-link a {
  color: var(--gold);
}

@media (max-width: 760px) {
  .lobby-content {
    grid-template-columns: 1fr;
    align-content: start;
    align-items: stretch;
    justify-items: stretch;
    gap: 20px;
    padding:
      max(24px, calc(env(safe-area-inset-top, 0px) + 16px))
      max(16px, env(safe-area-inset-right, 0px))
      max(24px, calc(env(safe-area-inset-bottom, 0px) + 16px))
      max(16px, env(safe-area-inset-left, 0px));
  }

  .intro {
    padding-top: 4px;
  }

  h1 {
    font-size: clamp(32px, 11vw, 40px);
  }

  .lead {
    max-width: none;
    margin-top: 10px;
    font-size: 15px;
    line-height: 1.45;
  }

  .panel {
    padding: 18px 16px;
    border-radius: 14px;
  }

  .panel > button {
    min-height: 44px;
  }

  input {
    min-height: 44px;
  }

  .code-input {
    font-size: 20px;
    letter-spacing: 0.22em;
  }

  .lan {
    font-size: 13px;
    line-height: 1.5;
  }
}

@media (max-width: 760px) and (max-height: 700px) {
  .lobby-content {
    gap: 14px;
    padding-top: max(16px, calc(env(safe-area-inset-top, 0px) + 8px));
  }

  .lead {
    margin-top: 8px;
    font-size: 14px;
  }

  .panel {
    gap: 12px;
    padding: 14px;
  }
}
</style>
