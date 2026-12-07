<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { startLobbyPrefetch } from '../lobbyPrefetch.js'
import { trackVisit } from '../metrics.js'
import { PrefKey, getFlag, getString, setFlag, setString } from '../prefs.js'
import { useAuthStore } from '../stores/auth'
import { useRoomStore } from '../stores/room'
import { PokerScene } from '../three/PokerScene'

const LAB_OPEN_KEY = 'dzpk.labsOpen'

const store = useRoomStore()
const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const name = ref(store.playerName || auth.user?.displayName || getString(PrefKey.name, ''))
const code = ref(String(route.query.code ?? getString(PrefKey.lastRoomCode, '')))
const busy = ref(false)
const resumeLoading = ref(false)
const error = ref('')
const stageEl = ref(null)
const showLabs = import.meta.env.DEV
const labsOpen = ref(showLabs ? getFlag(LAB_OPEN_KEY, false) : false)
const authTab = ref('login')
const username = ref('')
const password = ref('')
const inviteCode = ref('')
const displayName = ref('')
const email = ref('')
const emailCode = ref('')
const codeCooldown = ref(0)
const acceptedTerms = ref(true)
const termsModalOpen = ref(false)
const disclaimerModalOpen = ref(false)
const accountOpen = ref(false)
/** Phone / landscape-short UI only — PC keeps the inline auth panel. */
const isPhoneUi = ref(false)
const authModalOpen = ref(false)
let phoneUiMq = null
const editDisplayName = ref('')
const currentPassword = ref('')
const newPassword = ref('')
const newPassword2 = ref('')
const accountBusy = ref(false)
const accountError = ref('')
const accountNote = ref('')
let codeTimer = null

const labLinks = [
  { name: 'pose-lab', label: '手牌姿态' },
  { name: 'suit-size-lab', label: '花色尺寸' },
  { name: 'seat-lab', label: '座位布局' },
  { name: 'char-pose-lab', label: '角色坐姿' },
  { name: 'table-lab', label: '牌桌' },
  { name: 'seat-slot-lab', label: '座位分区' },
  { name: 'nameplate-lab', label: '信息牌位置' },
  { name: 'hud-hole-lab', label: 'HUD 手牌位置' },
  { name: 'hand-lab', label: '对局节奏' },
  { name: 'showdown-lab', label: '摊牌展示' },
]

const validCode = computed(() => /^\d{6}$/.test(code.value))
/** Logged-in players always use account nickname; guests type a temp name for bot rooms. */
const tableName = computed(() =>
  auth.isLoggedIn ? String(auth.user?.displayName || '').trim() : String(name.value || '').trim(),
)
const canEnter = computed(() => Boolean(tableName.value))
const canSubmitAuth = computed(() => acceptedTerms.value && !auth.busy)

let scene = null

watch(labsOpen, (open) => {
  if (showLabs) setFlag(LAB_OPEN_KEY, open)
})

watch(
  () => auth.activeRoom?.code,
  async (code) => {
    if (!code || busy.value) return
    if (route.name !== 'lobby') return
    if (code === auth.resumeSuppressedCode) return
    await resumeActiveRoomIfNeeded()
  },
)

/** If server (or in-memory) still holds a seat, jump back into that table. */
let resumeInFlight = null
async function resumeActiveRoomIfNeeded() {
  if (resumeInFlight) return resumeInFlight
  resumeInFlight = (async () => {
    const memCode = String(store.roomCode || '')
    if (/^\d{6}$/.test(memCode)) {
      router.replace({ name: 'table', params: { code: memCode } })
      return true
    }
    if (!auth.isLoggedIn) return false
    const code = String(auth.activeRoom?.code || '')
    if (!/^\d{6}$/.test(code)) return false
    if (code === auth.resumeSuppressedCode) return false
    const nm = tableName.value
    if (!nm) return false
    busy.value = true
    resumeLoading.value = true
    error.value = ''
    try {
      await store.joinRoom(code, nm)
      router.replace({ name: 'table', params: { code } })
      return true
    } catch (e) {
      error.value = e.message || '未能自动回到牌桌'
      auth.setActiveRoom(null)
      return false
    } finally {
      busy.value = false
      resumeLoading.value = false
    }
  })().finally(() => {
    resumeInFlight = null
  })
  return resumeInFlight
}

function syncPhoneUi() {
  isPhoneUi.value = Boolean(phoneUiMq?.matches)
  if (!isPhoneUi.value) authModalOpen.value = false
}

function openAuthModal(tab = 'login') {
  authTab.value = tab
  error.value = ''
  authModalOpen.value = true
}

function closeAuthModal() {
  authModalOpen.value = false
}

onMounted(async () => {
  phoneUiMq = window.matchMedia(
    '(max-width: 760px), ((orientation: landscape) and (max-height: 520px))',
  )
  syncPhoneUi()
  phoneUiMq.addEventListener?.('change', syncPhoneUi)
  phoneUiMq.addListener?.(syncPhoneUi)

  await auth.refreshMe()
  if (auth.user?.displayName) name.value = auth.user.displayName
  trackVisit({ path: '/', token: auth.token }).catch(() => {})

  if (await resumeActiveRoomIfNeeded()) return

  store.connect().catch((e) => {
    error.value = e.message
  })
  startLobbyPrefetch()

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
  phoneUiMq?.removeEventListener?.('change', syncPhoneUi)
  phoneUiMq?.removeListener?.(syncPhoneUi)
  phoneUiMq = null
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
    if (isPhoneUi.value) openAuthModal('register')
    else authTab.value = 'register'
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
  if (!acceptedTerms.value) {
    error.value = '请先阅读并勾选使用须知'
    return
  }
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
    await auth.refreshMe()
    closeAuthModal()
    if (await resumeActiveRoomIfNeeded()) return
  } catch (e) {
    error.value = e.message
  }
}

function openAccountSettings() {
  editDisplayName.value = auth.user?.displayName || ''
  currentPassword.value = ''
  newPassword.value = ''
  newPassword2.value = ''
  accountError.value = ''
  accountNote.value = ''
  accountOpen.value = true
}

function closeAccountSettings() {
  accountOpen.value = false
  accountError.value = ''
  accountNote.value = ''
}

function syncLocalName(next) {
  const value = String(next || '').trim()
  if (!value) return
  name.value = value
  setString(PrefKey.name, value)
  store.playerName = value
}

async function saveDisplayName() {
  accountBusy.value = true
  accountError.value = ''
  accountNote.value = ''
  try {
    const user = await auth.changeDisplayName(editDisplayName.value)
    syncLocalName(user?.displayName)
    editDisplayName.value = user?.displayName || editDisplayName.value
    accountNote.value = '昵称已更新'
  } catch (e) {
    accountError.value = e.message
  } finally {
    accountBusy.value = false
  }
}

async function savePassword() {
  accountBusy.value = true
  accountError.value = ''
  accountNote.value = ''
  try {
    if (newPassword.value !== newPassword2.value) {
      throw new Error('两次输入的新密码不一致')
    }
    await auth.changePassword(currentPassword.value, newPassword.value)
    currentPassword.value = ''
    newPassword.value = ''
    newPassword2.value = ''
    accountNote.value = '密码已更新'
  } catch (e) {
    accountError.value = e.message
  } finally {
    accountBusy.value = false
  }
}
</script>

<template>
  <main class="lobby">
    <div ref="stageEl" class="lobby-stage" aria-hidden="true" />
    <div class="lobby-frost" aria-hidden="true" />

    <div
      v-if="resumeLoading"
      class="reconnect-overlay"
      role="status"
      aria-live="polite"
    >
      <div class="reconnect-card">
        <div class="reconnect-spinner" aria-hidden="true" />
        <p>正在回到牌桌…</p>
      </div>
    </div>

    <div v-if="showLabs" class="labs-dock">
      <button
        type="button"
        class="labs-toggle"
        :aria-expanded="labsOpen"
        @click="labsOpen = !labsOpen"
      >
        {{ labsOpen ? '收起实验室' : '实验室' }}
      </button>
      <nav v-if="labsOpen" class="labs-panel" aria-label="开发实验室">
        <router-link
          v-for="lab in labLinks"
          :key="lab.name"
          class="labs-link"
          :to="{ name: lab.name }"
        >
          {{ lab.label }}
        </router-link>
      </nav>
    </div>

    <div class="lobby-content">
      <section class="intro">
        <p class="eyebrow">在线练习房</p>
        <h1>德州扑克</h1>
        <p class="lead">
          游客可进人机房练手；持邀请码注册后，才能创建/加入真人牌局。
        </p>
        <p v-if="auth.isLoggedIn" class="account-line">
          <span class="account-who">已登录 <strong>{{ auth.user.displayName }}</strong></span>
          <span class="account-actions">
            <button type="button" class="ghost account-action" @click="openAccountSettings">
              账号设置
            </button>
            <button type="button" class="ghost account-action" @click="auth.logout()">退出</button>
            <router-link v-if="auth.isAdmin" class="admin-link account-action" :to="{ name: 'admin' }">
              后台
            </router-link>
          </span>
        </p>
        <p v-if="auth.kickNotice" class="error kick-notice">{{ auth.kickNotice }}</p>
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
            <button type="button" class="ghost nick-edit" @click="openAccountSettings">修改</button>
          </p>

          <button
            v-if="auth.isLoggedIn"
            type="button"
            class="primary"
            :disabled="busy || !canEnter || !auth.canCreateHumanRoom"
            @click="createHuman"
          >
            创建真人牌局
          </button>
          <button type="button" :disabled="busy || !canEnter" @click="createBots">进入人机练习房</button>
          <p v-if="!auth.isLoggedIn" class="hint">登录后可创建/加入真人牌局；游客只能进人机练习房。</p>

          <template v-if="auth.isLoggedIn">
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
          </template>

          <p v-if="error && auth.isLoggedIn" class="error">{{ error }}</p>
        </form>

        <!-- Phone only: open auth as a modal. PC keeps the inline panel below. -->
        <button
          v-if="!auth.isLoggedIn && isPhoneUi"
          type="button"
          class="ghost auth-open-btn"
          @click="openAuthModal('login')"
        >
          登录 / 注册
        </button>

        <Teleport to="body" :disabled="!isPhoneUi">
          <div
            v-if="!auth.isLoggedIn && (!isPhoneUi || authModalOpen)"
            :class="isPhoneUi ? 'account-root' : 'auth-inline-host'"
            @click.self="isPhoneUi && closeAuthModal()"
          >
            <section
              class="panel auth-panel"
              :class="{ 'account-modal auth-modal': isPhoneUi }"
              :role="isPhoneUi ? 'dialog' : undefined"
              :aria-modal="isPhoneUi ? 'true' : undefined"
              :aria-label="isPhoneUi ? (authTab === 'login' ? '登录' : '注册') : undefined"
            >
              <header v-if="isPhoneUi" class="terms-head">
                <h2>{{ authTab === 'login' ? '登录' : '邀请码注册' }}</h2>
                <button
                  type="button"
                  class="terms-close icon-close"
                  aria-label="关闭"
                  @click="closeAuthModal"
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                    <path
                      d="M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                    />
                  </svg>
                </button>
              </header>
              <div class="auth-tabs">
                <button
                  type="button"
                  :class="{ active: authTab === 'login' }"
                  @click="authTab = 'login'"
                >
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
                      <input
                        v-model.trim="emailCode"
                        inputmode="numeric"
                        maxlength="6"
                        placeholder="6 位数字"
                      />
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

                <label class="terms-check">
                  <input v-model="acceptedTerms" type="checkbox" />
                  <span>
                    我已经阅读
                    <span class="terms-link" @click.stop="termsModalOpen = true">使用须知</span>
                    并同意上述所说
                  </span>
                </label>

                <button class="primary" type="submit" :disabled="!canSubmitAuth">
                  {{ authTab === 'login' ? '登录' : '注册并登录' }}
                </button>
                <p v-if="error" class="error">{{ error }}</p>
              </form>
            </section>
          </div>
        </Teleport>
      </div>
    </div>

    <button type="button" class="disclaimer-trigger" @click="disclaimerModalOpen = true">
      免责声明
    </button>

    <Teleport to="body">
      <div
        v-if="disclaimerModalOpen"
        class="account-root"
        @click.self="disclaimerModalOpen = false"
      >
        <section
          class="account-modal panel terms-modal"
          role="dialog"
          aria-modal="true"
          aria-label="免责声明"
        >
          <header class="terms-head">
            <h2>免责声明</h2>
            <button
              type="button"
              class="terms-close icon-close"
              aria-label="关闭"
              @click="disclaimerModalOpen = false"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path
                  d="M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </header>
          <div class="disclaimer-body">
            <p>
              本网站为私人娱乐与德州扑克规则练习用途，不提供真实货币赌博、充值、提现或任何形式的有奖竞技。
            </p>
            <p>
              页面中的筹码与输赢仅为虚拟演示，不具有财产价值。使用者应遵守所在地法律法规；如当地禁止相关内容，请立即停止访问。
            </p>
            <p>站方不对因使用本站产生的任何直接或间接损失承担责任。</p>
          </div>
          <button type="button" class="primary" @click="disclaimerModalOpen = false">知道了</button>
        </section>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="termsModalOpen"
        class="account-root terms-root"
        @click.self="termsModalOpen = false"
      >
        <section
          class="account-modal panel terms-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="terms-title"
        >
          <header class="terms-head">
            <h2 id="terms-title">使用须知</h2>
            <button
              type="button"
              class="terms-close icon-close"
              aria-label="关闭"
              @click="termsModalOpen = false"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path
                  d="M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </header>
          <ol class="terms-list">
            <li>本站仅供亲友娱乐与规则练习，不涉及真实货币下注或兑换。</li>
            <li>禁止利用本站从事任何赌博、诈骗或违法活动。</li>
            <li>账号仅限本人使用；昵称、发言请文明，管理员可停用违规账号。</li>
            <li>邀请码注册为私人邀请制，请勿公开传播邀请码。</li>
            <li>服务可能随时调整或中断，不对游戏结果与数据完整性作保证。</li>
          </ol>
          <button type="button" class="primary terms-ok" @click="termsModalOpen = false">
            知道了
          </button>
        </section>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="accountOpen" class="account-root" @click.self="closeAccountSettings">
        <section class="account-modal panel" role="dialog" aria-modal="true" aria-label="账号设置">
          <header class="account-head">
            <div>
              <p class="eyebrow">账号</p>
              <h2>修改资料</h2>
            </div>
            <button type="button" class="ghost icon-close" aria-label="关闭账号设置" title="关闭" @click="closeAccountSettings">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </header>

          <p class="account-meta">
            登录账号
            <strong>{{ auth.user?.email || auth.user?.username || '—' }}</strong>
          </p>

          <form class="account-form" @submit.prevent="saveDisplayName">
            <h3 class="account-block">昵称</h3>
            <label class="field">
              <span>桌上显示名</span>
              <input
                v-model.trim="editDisplayName"
                maxlength="10"
                placeholder="最多 5 个汉字 / 约 10 个英文，禁表情"
                autocomplete="nickname"
              />
            </label>
            <p class="hint">保存后大厅显示名会立即更新；已开局座位名可能仍显示旧称，直到下局或重连。</p>
            <button class="primary" type="submit" :disabled="accountBusy || !editDisplayName">
              {{ accountBusy ? '保存中…' : '保存昵称' }}
            </button>
          </form>

          <form class="account-form" @submit.prevent="savePassword">
            <h3 class="account-block">密码</h3>
            <label class="field">
              <span>当前密码</span>
              <input
                v-model="currentPassword"
                type="password"
                autocomplete="current-password"
              />
            </label>
            <label class="field">
              <span>新密码（至少 8 位）</span>
              <input v-model="newPassword" type="password" autocomplete="new-password" />
            </label>
            <label class="field">
              <span>再输入一次新密码</span>
              <input v-model="newPassword2" type="password" autocomplete="new-password" />
            </label>
            <button
              class="primary"
              type="submit"
              :disabled="accountBusy || !currentPassword || !newPassword || !newPassword2"
            >
              {{ accountBusy ? '保存中…' : '保存新密码' }}
            </button>
          </form>

          <p v-if="accountNote" class="ok">{{ accountNote }}</p>
          <p v-if="accountError" class="error">{{ accountError }}</p>
        </section>
      </div>
    </Teleport>
  </main>
</template>

<style scoped>
.lobby {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  min-height: 100vh;
  min-height: 100dvh;
  /* avoid overflow clip — it breaks backdrop-filter / fixed layers in Chromium */
  overflow-x: hidden;
}

.reconnect-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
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

.lobby-stage {
  position: fixed;
  inset: -3%;
  z-index: 0;
  pointer-events: none;
  /* Blur the WebGL layer itself. backdrop-filter over canvas is unreliable in Chrome. */
  filter: blur(16px) saturate(1.18);
  transform: scale(1.06);
  transform-origin: center center;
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
    radial-gradient(ellipse 80% 60% at 50% 40%, rgba(8, 14, 11, 0.2), rgba(6, 9, 8, 0.52)),
    rgba(8, 12, 10, 0.28);
}

.labs-dock {
  position: fixed;
  z-index: 5;
  top: max(12px, env(safe-area-inset-top, 0px));
  left: max(12px, env(safe-area-inset-left, 0px));
  display: grid;
  gap: 8px;
  max-width: min(280px, calc(100vw - 24px));
}

.labs-toggle {
  justify-self: start;
  min-height: 36px;
  padding: var(--btn-pad-y-ghost, 10px) var(--btn-pad-x-ghost, 14px);
  border-radius: var(--radius-btn, 12px);
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(14, 20, 17, 0.72);
  color: var(--gold);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  font-size: 13px;
}

.labs-panel {
  display: grid;
  gap: 6px;
  padding: 10px;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(14, 20, 17, 0.82);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
}

.labs-link {
  display: block;
  padding: 10px 12px;
  border-radius: 10px;
  color: var(--text);
  text-decoration: none;
  font-size: 14px;
  background: rgba(255, 255, 255, 0.04);
}

.labs-link:hover,
.labs-link.router-link-active {
  color: var(--gold);
  background: rgba(255, 255, 255, 0.08);
}

.lobby-content {
  position: relative;
  z-index: 2;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 380px);
  align-content: center;
  align-items: center;
  gap: 48px 64px;
  max-width: 980px;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0 auto;
  padding: 64px 32px 28px;
}

.intro {
  min-width: 0;
  align-self: center;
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

.account-actions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.account-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
}

.kick-notice {
  margin: 10px 0 0;
}

.admin-link {
  color: var(--gold);
  text-decoration: none;
}

.side {
  display: grid;
  gap: 14px;
  align-self: center;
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
  /* Clip frosted backdrop to radius — otherwise square blur leaks into gaps. */
  overflow: hidden;
}

/* Modals must scroll; beats .panel overflow:hidden (same element). */
.panel.account-modal,
.panel.auth-modal {
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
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
  font-size: 14px;
}

.nick-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--text-dim);
  font-size: 14px;
}

.nick-line strong {
  color: var(--text);
}

.nick-edit {
  min-height: 32px;
  padding: 4px 10px;
  font-size: 12px;
}

.account-root {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: grid;
  justify-items: center;
  align-items: center;
  align-content: safe center;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding:
    max(16px, env(safe-area-inset-top, 0px))
    max(14px, env(safe-area-inset-right, 0px))
    max(16px, env(safe-area-inset-bottom, 0px))
    max(14px, env(safe-area-inset-left, 0px));
  background: rgba(4, 8, 6, 0.62);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.account-modal {
  width: min(420px, 100%);
  max-height: min(88dvh, 720px);
  margin: 0;
}

.account-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.account-head h2 {
  margin: 4px 0 0;
  font-size: 24px;
}

.account-meta {
  margin: 0;
  color: var(--text-dim);
  font-size: 13px;
}

.account-meta strong {
  color: var(--text);
  margin-left: 6px;
  word-break: break-all;
}

.account-form {
  display: grid;
  gap: 12px;
  padding-top: 4px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}

.account-block {
  margin: 0;
  font-size: 14px;
  color: var(--gold);
}

.ok {
  margin: 0;
  color: #8dffb0;
  font-size: 14px;
}

.divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 6px 0;
  color: var(--text-dim);
  font-size: 14px;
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

/* PC: Teleport wrapper must not break the side column grid. */
.auth-inline-host {
  display: contents;
}

.auth-open-btn {
  width: auto;
  align-self: start;
  min-height: var(--touch-min, 44px);
  padding: var(--btn-pad-y-ghost, 10px) var(--btn-pad-x-ghost, 14px);
  border-color: rgba(226, 191, 114, 0.45);
  color: var(--gold);
  font-size: var(--font-label, 14px);
}

.auth-modal {
  width: min(420px, 100%);
  max-height: min(88dvh, 640px);
}

.auth-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.auth-tabs button {
  border-radius: var(--radius-btn, 12px);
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

.terms-check {
  display: flex;
  gap: 6px;
  align-items: center;
  color: var(--text);
  font-size: 14px;
  line-height: 1.35;
}

.terms-check input {
  width: 14px;
  height: 14px;
  margin: 0;
  flex: none;
  align-self: center;
}

.terms-link {
  position: relative;
  display: inline-block;
  color: var(--gold);
  font-size: inherit;
  line-height: inherit;
  vertical-align: baseline;
  cursor: pointer;
}

.terms-link::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0.06em;
  height: 1px;
  background: currentColor;
  pointer-events: none;
}

.terms-modal {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 10px;
  width: min(380px, 100%);
}

.terms-head {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 24px;
  padding-right: 28px;
}

.terms-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  text-align: center;
  letter-spacing: 0.04em;
}

.terms-close {
  position: absolute;
  top: 50%;
  right: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-dim);
  transform: translateY(-50%);
  cursor: pointer;
}

.terms-close svg {
  display: block;
  flex: none;
}

.terms-close:hover {
  color: var(--text);
  background: transparent;
}

.terms-list {
  margin: 0;
  padding: 0 0 0 1.15em;
  color: var(--text-dim);
  font-size: 14px;
  line-height: 1.45;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
}

.terms-list li + li {
  margin-top: 6px;
}

.terms-ok {
  width: 100%;
  min-height: 36px;
  padding: 6px 12px;
  font-size: 14px;
  font-weight: 500;
}

.disclaimer-trigger {
  position: fixed;
  left: 50%;
  bottom: max(16px, env(safe-area-inset-bottom, 0px));
  z-index: 3;
  margin: 0;
  padding: 6px 10px;
  border: 0;
  background: transparent;
  color: var(--text-dim);
  font: inherit;
  font-size: 14px;
  text-decoration: underline;
  text-underline-offset: 2px;
  transform: translateX(-50%);
  cursor: pointer;
}

.disclaimer-trigger:hover {
  color: var(--gold);
}

.disclaimer-body {
  display: grid;
  gap: 8px;
  color: var(--text-dim);
  font-size: 14px;
  line-height: 1.45;
}

.disclaimer-body p {
  margin: 0;
}

/*
 * Phone only — PC tall desktops unchanged.
 * Dev viewport: 956×440 landscape. See docs/移动端适配.md.
 */
@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .eyebrow {
    font-size: var(--font-caption, 14px);
  }

  h1 {
    font-size: clamp(22px, 4.5vw, var(--font-title-max, 30px));
    line-height: 1.12;
  }

  .lead {
    margin-top: 10px;
    font-size: var(--font-body, 16px);
    line-height: 1.4;
  }

  .account-line {
    gap: var(--touch-gap, 8px);
    margin-top: 12px;
    font-size: var(--font-label, 14px);
  }

  .account-actions {
    gap: var(--touch-gap, 8px);
  }

  .account-line .account-action,
  .account-line .ghost.account-action,
  .account-line a.account-action {
    min-width: var(--touch-min, 44px);
    min-height: var(--touch-min, 44px);
    padding: var(--btn-pad-y-ghost, 10px) var(--btn-pad-x-ghost, 14px);
    border: 1px solid var(--line);
    border-radius: var(--radius-btn, 12px);
    background: rgba(255, 255, 255, 0.06);
    color: var(--text);
    font-size: var(--font-label, 14px);
    line-height: 1.2;
    text-decoration: none;
  }

  .account-line a.account-action {
    color: var(--gold);
  }

  .side {
    gap: 10px;
  }

  .panel {
    gap: 10px;
    padding: var(--panel-pad, 14px);
    border-radius: var(--radius-panel, 14px);
  }

  .field {
    gap: 6px;
    font-size: var(--font-label, 14px);
  }

  .code-input {
    font-size: 18px;
    letter-spacing: 0.22em;
  }

  .panel > button,
  .auth-form > button.primary {
    min-height: var(--touch-cta, 48px);
    padding: var(--btn-pad-y, 12px) var(--btn-pad-x, 16px);
    border-radius: var(--radius-btn, 12px);
    font-size: var(--font-button, 16px);
  }

  .hint {
    font-size: var(--font-caption, 14px);
    line-height: 1.35;
  }

  .nick-line {
    gap: var(--touch-gap, 8px);
    font-size: var(--font-label, 14px);
  }

  .nick-edit {
    min-height: var(--touch-min, 44px);
    padding: var(--btn-pad-y-ghost, 10px) var(--btn-pad-x-ghost, 14px);
    border-radius: var(--radius-chip, 12px);
    font-size: var(--font-label, 14px);
  }

  .auth-tabs {
    gap: var(--touch-gap, 8px);
  }

  .auth-tabs button {
    min-height: var(--touch-min, 44px);
    padding: var(--btn-pad-y-ghost, 10px) 12px;
    border-radius: var(--radius-btn, 12px);
    font-size: var(--font-button, 16px);
  }

  .auth-form {
    gap: 10px;
    margin-top: 6px;
  }

  .code-row {
    gap: var(--touch-gap, 8px);
    align-items: end;
  }

  .code-btn,
  .account-modal .code-btn,
  .auth-modal .code-btn {
    min-height: 40px;
    height: 40px;
    padding: 0 12px;
    border-radius: var(--radius-btn, 12px);
    font-size: var(--font-label, 14px);
  }

  .terms-check {
    min-height: 0;
    align-items: center;
    gap: 6px;
    font-size: var(--font-min, 14px);
    line-height: 1.35;
  }

  .terms-check input {
    width: 14px;
    height: 14px;
    margin: 0;
    align-self: center;
  }

  .divider {
    font-size: var(--font-caption, 14px);
  }

  .error,
  .ok {
    font-size: var(--font-label, 14px);
  }

  .disclaimer-trigger {
    min-height: var(--touch-min, 44px);
    padding: 8px 14px;
    font-size: var(--font-caption, 14px);
  }

  .terms-head h2,
  .account-head h2 {
    font-size: var(--font-modal-title, 20px);
  }

  .terms-close {
    width: 32px;
    height: 32px;
  }

  .terms-list,
  .disclaimer-body {
    font-size: var(--font-min, 14px);
    line-height: 1.45;
  }

  .account-modal .primary,
  .account-modal button:not(.ghost):not(.terms-close):not(.terms-ok),
  .terms-modal .primary:not(.terms-ok) {
    min-height: var(--touch-cta, 48px);
    padding: var(--btn-pad-y, 12px) var(--btn-pad-x, 16px);
    border-radius: var(--radius-btn, 12px);
    font-size: var(--font-button, 16px);
  }

  .account-modal .ghost,
  .terms-modal .ghost {
    min-height: var(--touch-min, 44px);
    padding: var(--btn-pad-y-ghost, 10px) var(--btn-pad-x-ghost, 14px);
    border-radius: var(--radius-chip, 12px);
    font-size: var(--font-label, 14px);
  }

  .panel.account-modal,
  .panel.auth-modal {
    gap: 10px;
    padding: var(--panel-pad, 14px);
  }

  .panel.account-modal.terms-modal {
    gap: 8px;
    padding: 10px 12px;
    max-height: min(78dvh, 520px);
  }

  .terms-modal .terms-head {
    min-height: 24px;
    padding-right: 32px;
  }

  .terms-modal .terms-head h2 {
    font-size: 16px;
  }

  .terms-modal .terms-list {
    padding-left: 1.1em;
    font-size: var(--font-min, 14px);
    line-height: 1.45;
  }

  .terms-modal .terms-list li + li {
    margin-top: 5px;
  }

  .terms-modal button.terms-ok,
  .account-modal button.terms-ok {
    min-height: 36px;
    height: auto;
    padding: 6px 12px;
    font-size: var(--font-min, 14px);
    border-radius: 10px;
  }

  .auth-modal .auth-form {
    gap: 10px;
    margin-top: 8px;
  }

  .account-root {
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
  }

  .labs-dock {
    top: max(10px, env(safe-area-inset-top, 0px));
    left: max(10px, env(safe-area-inset-left, 0px));
    gap: var(--touch-gap, 8px);
  }

  .labs-dock .labs-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-width: var(--touch-min, 44px);
    min-height: var(--touch-min, 44px);
    padding: var(--btn-pad-y-ghost, 10px) var(--btn-pad-x-ghost, 14px);
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: var(--radius-btn, 12px);
    background: rgba(14, 20, 17, 0.82);
    color: var(--gold);
    font-size: var(--font-label, 14px);
    line-height: 1.2;
  }

  .labs-dock .labs-link {
    min-height: var(--touch-min, 44px);
    display: flex;
    align-items: center;
    box-sizing: border-box;
    padding: var(--btn-pad-y-ghost, 10px) 12px;
    border-radius: var(--radius-btn, 12px);
    font-size: var(--font-label, 14px);
  }

  .labs-dock .labs-panel {
    padding: var(--panel-pad, 14px);
    border-radius: var(--radius-panel, 14px);
    max-height: min(50vh, 280px);
    overflow: auto;
    -webkit-overflow-scrolling: touch;
  }
}

/* Landscape phone (956×440): keep two columns, compress vertical chrome. */
@media (orientation: landscape) and (max-height: 520px) {
  .lobby-content {
    grid-template-columns: minmax(0, 1fr) minmax(280px, 360px);
    align-content: center;
    align-items: center;
    gap: 16px 28px;
    max-width: 920px;
    height: 100dvh;
    min-height: 100dvh;
    max-height: 100dvh;
    overflow: hidden;
    padding:
      max(12px, env(safe-area-inset-top, 0px))
      max(var(--page-pad-x, 16px), env(safe-area-inset-right, 0px))
      max(40px, calc(env(safe-area-inset-bottom, 0px) + 28px))
      max(var(--page-pad-x, 16px), env(safe-area-inset-left, 0px));
  }

  /* Left title stays vertically centered. */
  .intro {
    position: static;
    align-self: center;
    width: fit-content;
    max-width: 100%;
  }

  .lead {
    max-width: 34em;
  }

  /*
   * Right column: hug content only — no full-height strip.
   * Avoid overflow:auto here; it can composite a dark layer in the empty
   * space above/below the cards. Panel clips its own backdrop-filter.
   */
  .side {
    align-self: center;
    align-content: start;
    width: 100%;
    height: fit-content;
    max-height: calc(100dvh - 52px);
    overflow-x: visible;
    overflow-y: auto;
    background: none;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
  }

  .panel {
    max-height: none;
    overflow: hidden;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22);
  }

  /* Keep modal scrollable even when .panel sets overflow:hidden. */
  .panel.account-modal,
  .panel.auth-modal {
    overflow-x: hidden;
    overflow-y: auto;
    max-height: calc(100dvh - 20px);
    gap: 8px;
    padding: 12px 14px;
  }

  .account-root {
    justify-items: center;
    align-items: center;
    align-content: safe center;
    min-height: 100dvh;
    padding:
      max(8px, env(safe-area-inset-top, 0px))
      max(10px, env(safe-area-inset-right, 0px))
      max(8px, env(safe-area-inset-bottom, 0px))
      max(10px, env(safe-area-inset-left, 0px));
  }

  .auth-modal .terms-head {
    min-height: 32px;
  }

  .auth-modal .terms-head h2 {
    font-size: 18px;
  }

  .auth-modal .auth-tabs {
    gap: 6px;
  }

  .auth-modal .auth-tabs button {
    min-height: 40px;
    padding: 8px 10px;
    font-size: 14px;
  }

  .auth-modal .auth-form {
    gap: 8px;
    margin-top: 8px;
  }

  .auth-modal .field {
    gap: 4px;
  }

  .auth-modal .terms-check {
    min-height: 0;
    align-items: center;
    gap: 6px;
    font-size: var(--font-min, 14px);
    line-height: 1.35;
  }

  .auth-modal .terms-check input {
    width: 14px;
    height: 14px;
    margin: 0;
    align-self: center;
  }

  .panel.account-modal.terms-modal {
    padding: 8px 10px;
    gap: 6px;
    max-height: calc(100dvh - 16px);
    width: min(400px, calc(100vw - 20px));
  }

  .terms-root {
    align-items: center;
    align-content: safe center;
    padding:
      max(6px, env(safe-area-inset-top, 0px))
      max(8px, env(safe-area-inset-right, 0px))
      max(6px, env(safe-area-inset-bottom, 0px))
      max(8px, env(safe-area-inset-left, 0px));
  }

  .terms-modal .terms-head h2 {
    font-size: 15px;
  }

  .terms-modal .terms-list {
    font-size: var(--font-min, 14px);
    line-height: 1.4;
  }

  .terms-modal .terms-list li + li {
    margin-top: 4px;
  }

  .terms-modal button.terms-ok,
  .account-modal button.terms-ok {
    min-height: 34px;
    padding: 5px 12px;
    font-size: var(--font-min, 14px);
  }

  .auth-modal .primary {
    min-height: 44px;
  }

  .labs-dock {
    max-width: min(200px, 28vw);
  }
}

/* Portrait phone: single column stack. */
@media (max-width: 760px) and (orientation: portrait) {
  .lobby-content {
    grid-template-columns: 1fr;
    align-content: start;
    align-items: stretch;
    gap: 18px;
    height: auto;
    max-height: none;
    overflow: visible;
    padding:
      max(56px, calc(env(safe-area-inset-top, 0px) + 48px))
      max(var(--page-pad-x, 16px), env(safe-area-inset-right, 0px))
      max(72px, calc(env(safe-area-inset-bottom, 0px) + 56px))
      max(var(--page-pad-x, 16px), env(safe-area-inset-left, 0px));
  }

  .intro {
    position: static;
    align-self: start;
  }

  .side {
    max-height: none;
    overflow: visible;
  }

  .lead {
    max-width: none;
  }

  h1 {
    font-size: clamp(24px, 8vw, 32px);
  }

  .labs-dock {
    max-width: min(220px, calc(100vw - 88px));
  }
}
</style>
