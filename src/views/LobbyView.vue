<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PrefKey, getString } from '../prefs.js'
import { useAuthStore } from '../stores/auth'
import { useRoomStore } from '../stores/room'
import { PokerScene } from '../three/PokerScene'

const store = useRoomStore()
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const name = ref(store.playerName || auth.user?.displayName || getString(PrefKey.name, ''))
const code = ref(String(route.query.code ?? getString(PrefKey.lastRoomCode, '')))
const busy = ref(false)
const error = ref('')
const stageEl = ref(null)
const showLabs = import.meta.env.DEV
const authTab = ref('login')
const username = ref('')
const password = ref('')
const inviteCode = ref('')
const displayName = ref('')
const email = ref('')
const emailCode = ref('')
const codeCooldown = ref(0)
let codeTimer = null

const validCode = computed(() => /^\d{6}$/.test(code.value))
const lanUrl = computed(() => store.shareUrls[0] ?? '')
/** Logged-in players always use account nickname; guests type a temp name for bot rooms. */
const tableName = computed(() =>
  auth.isLoggedIn ? String(auth.user?.displayName || '').trim() : String(name.value || '').trim(),
)
const canEnter = computed(() => Boolean(tableName.value))

let scene = null

onMounted(async () => {
  await auth.refreshMe()
  if (auth.user?.displayName) name.value = auth.user.displayName

  store.connect().catch((e) => {
    error.value = e.message
  })

  if (!stageEl.value) return
  scene = new PokerScene(stageEl.value, {})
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
  clearInterval(codeTimer)
  codeTimer = null
})

function onCodeInput(event) {
  code.value = event.target.value.replace(/\D/g, '').slice(0, 6)
}

async function run(action) {
  if (!canEnter.value || busy.value) return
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

const createHuman = () => {
  if (!auth.canCreateHumanRoom) {
    error.value = '创建真人牌局需要邀请码注册并登录'
    authTab.value = 'register'
    return
  }
  return run(() => store.createRoom(tableName.value, { mode: 'human' }))
}
const createBots = () => run(() => store.createBotRoom(tableName.value))
const join = () => validCode.value && run(() => store.joinRoom(code.value, tableName.value))

function startCodeCooldown(sec = 60) {
  codeCooldown.value = sec
  clearInterval(codeTimer)
  codeTimer = setInterval(() => {
    codeCooldown.value -= 1
    if (codeCooldown.value <= 0) {
      clearInterval(codeTimer)
      codeTimer = null
      codeCooldown.value = 0
    }
  }, 1000)
}

async function sendCode() {
  error.value = ''
  try {
    await auth.sendEmailCode(email.value)
    startCodeCooldown(60)
  } catch (e) {
    error.value = e.message
  }
}

async function submitAuth() {
  error.value = ''
  try {
    if (authTab.value === 'login') {
      await auth.login(username.value || email.value, password.value)
    } else {
      await auth.register({
        email: email.value,
        emailCode: emailCode.value,
        password: password.value,
        displayName: displayName.value,
        inviteCode: inviteCode.value,
      })
    }
    if (auth.user?.displayName) name.value = auth.user.displayName
  } catch (e) {
    error.value = e.message
  }
}
</script>

<template>
  <main class="lobby">
    <div ref="stageEl" class="lobby-stage" aria-hidden="true" />
    <div class="lobby-frost" aria-hidden="true" />

    <div class="lobby-content">
      <section class="intro">
        <p class="eyebrow">在线练习房</p>
        <h1>德州扑克</h1>
        <p class="lead">
          游客可进人机房练手；持邀请码注册后，才能创建/加入真人牌局。
        </p>
        <p v-if="auth.isLoggedIn" class="account-line">
          已登录 <strong>{{ auth.user.displayName }}</strong>
          <button type="button" class="ghost" @click="auth.logout()">退出</button>
          <router-link v-if="auth.isAdmin" class="admin-link" :to="{ name: 'admin' }">后台</router-link>
        </p>
      </section>

      <div class="side">
        <form class="panel" @submit.prevent="join">
          <label v-if="!auth.isLoggedIn" class="field">
            <span>牌桌显示名</span>
            <input
              v-model.trim="name"
              maxlength="10"
              placeholder="人机房临时昵称"
              autocomplete="nickname"
            />
          </label>
          <p v-else class="nick-line">
            桌上昵称 <strong>{{ auth.user.displayName }}</strong>
          </p>

          <button
            type="button"
            class="primary"
            :disabled="busy || !canEnter || !auth.canCreateHumanRoom"
            @click="createHuman"
          >
            创建真人牌局
          </button>
          <button type="button" :disabled="busy || !canEnter" @click="createBots">进入人机练习房</button>
          <p v-if="!auth.canCreateHumanRoom" class="hint">没有账号？用邀请码注册后即可开真人桌。</p>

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
          <button type="submit" :disabled="busy || !canEnter || !validCode">加入牌桌</button>

          <p v-if="error" class="error">{{ error }}</p>
        </form>

        <section v-if="!auth.isLoggedIn" class="panel auth-panel">
          <div class="auth-tabs">
            <button type="button" :class="{ active: authTab === 'login' }" @click="authTab = 'login'">
              登录
            </button>
            <button
              type="button"
              :class="{ active: authTab === 'register' }"
              @click="authTab = 'register'"
            >
              邀请码注册
            </button>
          </div>
          <form class="auth-form" @submit.prevent="submitAuth">
            <label v-if="authTab === 'login'" class="field">
              <span>QQ 邮箱 / 账号</span>
              <input
                v-model.trim="username"
                autocomplete="username"
                placeholder="注册邮箱或管理员账号"
              />
            </label>
            <template v-else>
              <label class="field">
                <span>QQ 邮箱</span>
                <input
                  v-model.trim="email"
                  type="email"
                  autocomplete="email"
                  placeholder="必须 @qq.com"
                />
              </label>
              <div class="code-row">
                <label class="field grow">
                  <span>邮箱验证码</span>
                  <input v-model.trim="emailCode" inputmode="numeric" maxlength="6" placeholder="6 位数字" />
                </label>
                <button
                  type="button"
                  class="ghost code-btn"
                  :disabled="auth.busy || codeCooldown > 0 || !email"
                  @click="sendCode"
                >
                  {{ codeCooldown > 0 ? `${codeCooldown}s` : '发送验证码' }}
                </button>
              </div>
              <label class="field">
                <span>用户名称</span>
                <input
                  v-model.trim="displayName"
                  maxlength="10"
                  placeholder="最多 5 个汉字 / 约 10 个英文，禁表情"
                />
              </label>
              <label class="field">
                <span>邀请码</span>
                <input v-model.trim="inviteCode" placeholder="后台发放的邀请码" />
              </label>
            </template>
            <label class="field">
              <span>密码</span>
              <input v-model="password" type="password" autocomplete="current-password" />
            </label>
            <button class="primary" type="submit" :disabled="auth.busy">
              {{ authTab === 'login' ? '登录' : '注册并登录' }}
            </button>
          </form>
        </section>
      </div>

      <p v-if="lanUrl" class="lan">
        朋友在浏览器打开 <code>{{ lanUrl }}</code>，输入编号即可加入
      </p>

      <template v-if="showLabs">
        <p class="dev-link">
          <router-link :to="{ name: 'pose-lab' }">手牌姿态实验室</router-link>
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
  grid-template-columns: minmax(0, 1fr) minmax(280px, 380px);
  align-content: center;
  align-items: start;
  gap: 48px 64px;
  max-width: 980px;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0 auto;
  padding: 64px 32px;
}

.intro {
  min-width: 0;
}

.eyebrow {
  margin: 0 0 8px;
  color: var(--gold);
  letter-spacing: 0.14em;
  font-size: 13px;
}

h1 {
  margin: 0;
  font-size: clamp(40px, 6vw, 56px);
  line-height: 1.05;
}

.lead {
  max-width: 420px;
  margin: 16px 0 0;
  color: var(--text-dim);
  font-size: 17px;
}

.account-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin: 18px 0 0;
  color: var(--text-dim);
}

.admin-link {
  color: var(--gold);
}

.side {
  display: grid;
  gap: 14px;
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

.hint {
  margin: -4px 0 0;
  color: var(--text-dim);
  font-size: 12px;
}

.nick-line {
  margin: 0;
  color: var(--text-dim);
  font-size: 14px;
}

.nick-line strong {
  color: var(--text);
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

.auth-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.auth-tabs button {
  border-radius: 10px;
}

.auth-tabs button.active {
  border-color: var(--gold);
  color: var(--gold);
}

.auth-form {
  display: grid;
  gap: 12px;
}

.code-row {
  display: flex;
  gap: 8px;
  align-items: end;
}

.code-row .grow {
  flex: 1;
  min-width: 0;
}

.code-btn {
  flex: none;
  min-height: 44px;
  white-space: nowrap;
}

.lan,
.dev-link {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--text-dim);
  font-size: 14px;
}

.dev-link a {
  color: var(--gold);
}

@media (max-width: 760px) {
  .lobby-content {
    grid-template-columns: 1fr;
    gap: 20px;
    padding:
      max(24px, calc(env(safe-area-inset-top, 0px) + 16px))
      max(16px, env(safe-area-inset-right, 0px))
      max(24px, calc(env(safe-area-inset-bottom, 0px) + 16px))
      max(16px, env(safe-area-inset-left, 0px));
  }
}
</style>
