<script setup>
import { computed, onMounted, ref } from 'vue'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()

const tab = ref('overview')
const stats = ref(null)
const users = ref([])
const invites = ref([])
const rooms = ref([])
const liveCount = ref(0)
const error = ref('')
const note = ref('')
const inviteMaxUses = ref(1)
const inviteNote = ref('')
const userQuery = ref('')
const roomStatus = ref('')
const roomMode = ref('')
const loginUser = ref('admin')
const loginPass = ref('')
const loginBusy = ref(false)
const currentPassword = ref('')
const newPassword = ref('')
const newPassword2 = ref('')
const pwdBusy = ref(false)
const closingCode = ref('')

const ready = computed(() => auth.ready)
const needLogin = computed(() => ready.value && !auth.isAdmin)

const tabs = [
  { id: 'overview', label: '总览' },
  { id: 'invites', label: '邀请码' },
  { id: 'users', label: '用户' },
  { id: 'rooms', label: '牌桌' },
  { id: 'account', label: '改密码' },
]

function statusLabel(status) {
  if (status === 'live') return '牌局中'
  if (status === 'open') return '等待中'
  if (status === 'closed') return '已关闭'
  return status || '—'
}

function modeLabel(mode) {
  return mode === 'bots' ? '人机' : '真人'
}

async function loadAll() {
  await auth.refreshMe()
  if (!auth.isAdmin) return
  error.value = ''
  try {
    const [s, u, i, r] = await Promise.all([
      auth.adminFetch('/api/admin/stats').catch(() => null),
      auth.adminFetch('/api/admin/users?limit=100'),
      auth.adminFetch('/api/admin/invites?limit=100'),
      auth.adminFetch('/api/admin/rooms?limit=100'),
    ])
    stats.value = s
    users.value = u.users || []
    invites.value = i.invites || []
    rooms.value = r.rooms || []
    liveCount.value = Number(r.liveCount || 0)
  } catch (e) {
    error.value = e.message
  }
}

async function submitLogin() {
  loginBusy.value = true
  error.value = ''
  try {
    await auth.login(loginUser.value, loginPass.value)
    if (!auth.isAdmin) {
      error.value = '这个账号不是管理员'
      await auth.logout()
      return
    }
    loginPass.value = ''
    await loadAll()
  } catch (e) {
    error.value = e.message
  } finally {
    loginBusy.value = false
  }
}

async function submitPasswordChange() {
  note.value = ''
  error.value = ''
  if (newPassword.value !== newPassword2.value) {
    error.value = '两次输入的新密码不一致'
    return
  }
  pwdBusy.value = true
  try {
    await auth.changePassword(currentPassword.value, newPassword.value)
    currentPassword.value = ''
    newPassword.value = ''
    newPassword2.value = ''
    note.value = '密码已修改，请牢记新密码'
  } catch (e) {
    error.value = e.message
  } finally {
    pwdBusy.value = false
  }
}

async function createInvite() {
  note.value = ''
  try {
    const data = await auth.adminFetch('/api/admin/invites', {
      method: 'POST',
      body: {
        maxUses: Number(inviteMaxUses.value) || 1,
        note: inviteNote.value,
      },
    })
    note.value = `已生成邀请码：${data.invite.code}`
    inviteNote.value = ''
    await loadAll()
  } catch (e) {
    error.value = e.message
  }
}

async function revoke(inviteId) {
  try {
    await auth.adminFetch(`/api/admin/invites/${inviteId}/revoke`, { method: 'POST', body: {} })
    await loadAll()
  } catch (e) {
    error.value = e.message
  }
}

async function setStatus(userId, status) {
  try {
    await auth.adminFetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: { status },
    })
    await loadAll()
  } catch (e) {
    error.value = e.message
  }
}

async function closeRoom(code) {
  if (!window.confirm(`确定强制关闭牌桌 ${code}？桌内玩家会收到提示并被踢出。`)) return
  closingCode.value = code
  error.value = ''
  note.value = ''
  try {
    await auth.adminFetch(`/api/admin/rooms/${code}/close`, { method: 'POST', body: {} })
    note.value = `已关闭牌桌 ${code}，玩家端会提示离开`
    await loadAll()
  } catch (e) {
    error.value = e.message
  } finally {
    closingCode.value = ''
  }
}

async function searchUsers() {
  try {
    const data = await auth.adminFetch(
      `/api/admin/users?limit=100&q=${encodeURIComponent(userQuery.value || '')}`,
    )
    users.value = data.users || []
  } catch (e) {
    error.value = e.message
  }
}

async function searchRooms() {
  try {
    const params = new URLSearchParams({ limit: '100' })
    if (roomStatus.value) params.set('status', roomStatus.value)
    if (roomMode.value) params.set('mode', roomMode.value)
    const data = await auth.adminFetch(`/api/admin/rooms?${params}`)
    rooms.value = data.rooms || []
    liveCount.value = Number(data.liveCount || 0)
  } catch (e) {
    error.value = e.message
  }
}

onMounted(loadAll)
</script>

<template>
  <main class="admin">
    <header class="admin-head">
      <div class="head-title">
        <p class="eyebrow">Admin Console</p>
        <h1>后台管理</h1>
        <p v-if="auth.isAdmin" class="head-sub">
          {{ auth.user?.displayName || auth.user?.username }} · 内存中 {{ liveCount }} 桌进行中
        </p>
      </div>
      <div class="head-actions">
        <button v-if="auth.isAdmin" type="button" class="ghost" @click="loadAll">刷新</button>
        <button v-if="auth.isAdmin" type="button" class="ghost" @click="auth.logout().then(loadAll)">
          退出
        </button>
        <router-link class="ghost link-btn" :to="{ name: 'lobby' }">回大厅</router-link>
      </div>
    </header>

    <p v-if="!ready" class="muted banner">加载中…</p>
    <p v-if="error" class="error banner">{{ error }}</p>
    <p v-if="note" class="ok banner">{{ note }}</p>

    <section v-if="needLogin" class="panel login-panel">
      <h2>管理员登录</h2>
      <p class="muted">未登录或当前账号无管理权限。</p>
      <form class="login-form" @submit.prevent="submitLogin">
        <label>
          账号
          <input v-model.trim="loginUser" autocomplete="username" />
        </label>
        <label>
          密码
          <input v-model="loginPass" type="password" autocomplete="current-password" />
        </label>
        <button class="primary" type="submit" :disabled="loginBusy">登录后台</button>
      </form>
    </section>

    <template v-if="auth.isAdmin">
      <nav class="tabs" aria-label="后台分区">
        <button
          v-for="item in tabs"
          :key="item.id"
          type="button"
          :class="{ active: tab === item.id }"
          @click="tab = item.id"
        >
          {{ item.label }}
        </button>
      </nav>

      <section v-if="tab === 'account'" class="panel narrow">
        <div class="section-head">
          <h2>修改管理员密码</h2>
          <p class="muted">当前账号：{{ auth.user?.username }}</p>
        </div>
        <form class="login-form" @submit.prevent="submitPasswordChange">
          <label>
            当前密码
            <input v-model="currentPassword" type="password" autocomplete="current-password" />
          </label>
          <label>
            新密码（至少 8 位）
            <input v-model="newPassword" type="password" autocomplete="new-password" />
          </label>
          <label>
            再输入一次新密码
            <input v-model="newPassword2" type="password" autocomplete="new-password" />
          </label>
          <button class="primary" type="submit" :disabled="pwdBusy">保存新密码</button>
        </form>
      </section>

      <section v-if="tab === 'overview'" class="stack">
        <div v-if="stats" class="cards">
          <article class="stat-card">
            <h3>用户</h3>
            <p class="stat">{{ stats.users.users_active }} / {{ stats.users.users_total }}</p>
            <p class="muted">活跃 / 总数 · 管理员 {{ stats.users.admins }}</p>
          </article>
          <article class="stat-card">
            <h3>邀请码</h3>
            <p class="stat">{{ stats.invites.invites_usable }}</p>
            <p class="muted">可用 · 未作废 {{ stats.invites.invites_active }}</p>
          </article>
          <article class="stat-card">
            <h3>牌桌</h3>
            <p class="stat">{{ stats.rooms.live_rooms }} / {{ stats.rooms.open_rooms }}</p>
            <p class="muted">
              牌局中 / 开放 · 真人 {{ stats.rooms.human_rooms }} · 人机 {{ stats.rooms.bot_rooms }}
            </p>
          </article>
        </div>
        <p v-else class="muted panel">总览数据暂不可用（数据库未连接时仍可在「牌桌」看进行中房间）。</p>
      </section>

      <section v-if="tab === 'invites'" class="panel">
        <div class="section-head">
          <h2>邀请码</h2>
          <p class="muted">生成后发给好友注册</p>
        </div>
        <form class="toolbar" @submit.prevent="createInvite">
          <label class="field-sm">
            可用次数
            <input v-model.number="inviteMaxUses" type="number" min="0" />
          </label>
          <label class="grow">
            备注
            <input v-model.trim="inviteNote" placeholder="给谁用" />
          </label>
          <button class="primary toolbar-btn" type="submit">生成邀请码</button>
        </form>

        <div v-if="!invites.length" class="empty">还没有邀请码</div>
        <div v-else class="table-wrap desktop-only">
          <table>
            <thead>
              <tr>
                <th>邀请码</th>
                <th>用量</th>
                <th>备注</th>
                <th>状态</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="inv in invites" :key="inv.id">
                <td><code>{{ inv.code }}</code></td>
                <td>{{ inv.used_count }} / {{ inv.max_uses || '∞' }}</td>
                <td>{{ inv.note || '—' }}</td>
                <td>
                  <span class="badge" :class="inv.revoked_at ? 'bad' : 'ok-badge'">
                    {{ inv.revoked_at ? '已作废' : '有效' }}
                  </span>
                </td>
                <td>
                  <button
                    v-if="!inv.revoked_at"
                    type="button"
                    class="ghost danger-btn"
                    @click="revoke(inv.id)"
                  >
                    作废
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul v-if="invites.length" class="card-list mobile-only">
          <li v-for="inv in invites" :key="`m-${inv.id}`" class="list-card">
            <div class="list-card-top">
              <code>{{ inv.code }}</code>
              <span class="badge" :class="inv.revoked_at ? 'bad' : 'ok-badge'">
                {{ inv.revoked_at ? '已作废' : '有效' }}
              </span>
            </div>
            <p class="meta">用量 {{ inv.used_count }} / {{ inv.max_uses || '∞' }}</p>
            <p class="meta">{{ inv.note || '无备注' }}</p>
            <button
              v-if="!inv.revoked_at"
              type="button"
              class="ghost full danger-btn"
              @click="revoke(inv.id)"
            >
              作废
            </button>
          </li>
        </ul>
      </section>

      <section v-if="tab === 'users'" class="panel">
        <div class="section-head">
          <h2>用户</h2>
          <p class="muted">搜索、停用或启用账号</p>
        </div>
        <form class="toolbar" @submit.prevent="searchUsers">
          <label class="grow">
            搜索
            <input v-model.trim="userQuery" placeholder="用户名 / 显示名" />
          </label>
          <button class="toolbar-btn" type="submit">查找</button>
        </form>

        <div v-if="!users.length" class="empty">没有匹配用户</div>
        <div v-else class="table-wrap desktop-only">
          <table>
            <thead>
              <tr>
                <th>用户</th>
                <th>角色</th>
                <th>状态</th>
                <th>最近登录</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="u in users" :key="u.id">
                <td>
                  <strong>{{ u.displayName }}</strong>
                  <div class="muted">@{{ u.username }}</div>
                </td>
                <td>{{ u.role }}</td>
                <td>
                  <span class="badge" :class="u.status === 'active' ? 'ok-badge' : 'bad'">
                    {{ u.status === 'active' ? '正常' : '停用' }}
                  </span>
                </td>
                <td>{{ u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : '—' }}</td>
                <td>
                  <button
                    v-if="u.status === 'active' && u.role !== 'admin'"
                    type="button"
                    class="ghost danger-btn"
                    @click="setStatus(u.id, 'disabled')"
                  >
                    停用
                  </button>
                  <button
                    v-else-if="u.status === 'disabled'"
                    type="button"
                    class="ghost"
                    @click="setStatus(u.id, 'active')"
                  >
                    启用
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul v-if="users.length" class="card-list mobile-only">
          <li v-for="u in users" :key="`m-${u.id}`" class="list-card">
            <div class="list-card-top">
              <div>
                <strong>{{ u.displayName }}</strong>
                <div class="muted">@{{ u.username }}</div>
              </div>
              <span class="badge" :class="u.status === 'active' ? 'ok-badge' : 'bad'">
                {{ u.status === 'active' ? '正常' : '停用' }}
              </span>
            </div>
            <p class="meta">角色 {{ u.role }}</p>
            <p class="meta">
              最近登录 {{ u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : '—' }}
            </p>
            <button
              v-if="u.status === 'active' && u.role !== 'admin'"
              type="button"
              class="ghost full danger-btn"
              @click="setStatus(u.id, 'disabled')"
            >
              停用
            </button>
            <button
              v-else-if="u.status === 'disabled'"
              type="button"
              class="ghost full"
              @click="setStatus(u.id, 'active')"
            >
              启用
            </button>
          </li>
        </ul>
      </section>

      <section v-if="tab === 'rooms'" class="panel">
        <div class="section-head">
          <h2>牌桌</h2>
          <p class="muted">强制关闭会立刻踢出桌内玩家并弹出提示</p>
        </div>
        <form class="toolbar" @submit.prevent="searchRooms">
          <label class="field-sm">
            状态
            <select v-model="roomStatus">
              <option value="">全部</option>
              <option value="open">等待中</option>
              <option value="live">牌局中</option>
              <option value="closed">已关闭</option>
            </select>
          </label>
          <label class="field-sm">
            模式
            <select v-model="roomMode">
              <option value="">全部</option>
              <option value="human">真人</option>
              <option value="bots">人机</option>
            </select>
          </label>
          <button class="toolbar-btn" type="submit">筛选</button>
        </form>

        <div v-if="!rooms.length" class="empty">没有牌桌记录</div>
        <div v-else class="table-wrap desktop-only">
          <table>
            <thead>
              <tr>
                <th>编号</th>
                <th>模式</th>
                <th>状态</th>
                <th>人数</th>
                <th>房主</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in rooms" :key="r.id" :class="{ 'row-live': r.live || r.status === 'live' }">
                <td><code>{{ r.code }}</code></td>
                <td>{{ modeLabel(r.mode) }}</td>
                <td>
                  <span class="badge" :class="r.status === 'closed' ? 'bad' : 'ok-badge'">
                    {{ statusLabel(r.status) }}{{ r.live ? ' · 实时' : '' }}
                  </span>
                </td>
                <td>{{ r.human_count }}人 / {{ r.seat_count }}座</td>
                <td>{{ r.host_display_name || r.host_username || '—' }}</td>
                <td>
                  <button
                    v-if="r.status !== 'closed'"
                    type="button"
                    class="ghost danger-btn"
                    :disabled="closingCode === r.code"
                    @click="closeRoom(r.code)"
                  >
                    {{ closingCode === r.code ? '关闭中…' : '强制关闭' }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul v-if="rooms.length" class="card-list mobile-only">
          <li
            v-for="r in rooms"
            :key="`m-${r.id}`"
            class="list-card"
            :class="{ 'row-live': r.live || r.status === 'live' }"
          >
            <div class="list-card-top">
              <code>{{ r.code }}</code>
              <span class="badge" :class="r.status === 'closed' ? 'bad' : 'ok-badge'">
                {{ statusLabel(r.status) }}{{ r.live ? ' · 实时' : '' }}
              </span>
            </div>
            <p class="meta">
              {{ modeLabel(r.mode) }} · {{ r.human_count }}人 / {{ r.seat_count }}座
            </p>
            <p class="meta">房主 {{ r.host_display_name || r.host_username || '—' }}</p>
            <button
              v-if="r.status !== 'closed'"
              type="button"
              class="ghost full danger-btn"
              :disabled="closingCode === r.code"
              @click="closeRoom(r.code)"
            >
              {{ closingCode === r.code ? '关闭中…' : '强制关闭' }}
            </button>
          </li>
        </ul>
      </section>
    </template>
  </main>
</template>

<style scoped>
.admin {
  box-sizing: border-box;
  max-width: 1080px;
  margin: 0 auto;
  padding:
    max(20px, calc(env(safe-area-inset-top, 0px) + 14px))
    max(14px, env(safe-area-inset-right, 0px))
    max(40px, calc(env(safe-area-inset-bottom, 0px) + 20px))
    max(14px, env(safe-area-inset-left, 0px));
}

.admin-head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 14px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--line);
}

.head-title {
  min-width: 0;
}

.eyebrow {
  margin: 0 0 4px;
  color: var(--gold);
  letter-spacing: 0.12em;
  font-size: 11px;
  text-transform: uppercase;
}

h1 {
  margin: 0;
  font-size: clamp(24px, 5.5vw, 30px);
  line-height: 1.15;
}

.head-sub {
  margin: 6px 0 0;
  color: var(--text-dim);
  font-size: 13px;
}

.head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.link-btn {
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.banner {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: rgba(0, 0, 0, 0.16);
}

.banner.error,
.error {
  color: var(--danger);
}

.banner.ok,
.ok {
  color: #8fd4ff;
}

.narrow {
  max-width: 440px;
}

.section-head {
  margin-bottom: 14px;
}

.section-head h2 {
  margin: 0 0 4px;
  font-size: 18px;
}

.login-form {
  display: grid;
  gap: 12px;
}

.login-form label,
.toolbar label {
  display: grid;
  gap: 4px;
  font-size: 12px;
  color: var(--text-dim);
}

.tabs {
  display: flex;
  gap: 6px;
  margin: 0 0 16px;
  padding: 4px;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.18);
}

.tabs::-webkit-scrollbar {
  display: none;
}

.tabs button {
  flex: 1 0 auto;
  min-width: 72px;
  min-height: 40px;
  padding: 8px 12px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  white-space: nowrap;
}

.tabs button.active {
  background: rgba(255, 255, 255, 0.08);
  color: var(--gold);
}

.stack {
  display: grid;
  gap: 12px;
}

.cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.stat-card,
.panel {
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  padding: 16px;
}

.stat-card h3 {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--text-dim);
  font-weight: 500;
}

.stat {
  margin: 0;
  font-size: 22px;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: end;
  margin-bottom: 14px;
}

.toolbar .grow {
  flex: 1;
  min-width: 160px;
}

.field-sm {
  min-width: 120px;
}

.toolbar-btn {
  min-height: 40px;
}

input,
select {
  width: 100%;
  box-sizing: border-box;
  min-height: 40px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--text);
  font-size: 16px;
}

.table-wrap {
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

th,
td {
  text-align: left;
  padding: 11px 8px;
  border-bottom: 1px solid var(--line);
  vertical-align: middle;
}

th {
  color: var(--text-dim);
  font-weight: 500;
  font-size: 12px;
}

.row-live {
  background: rgba(143, 212, 255, 0.05);
}

.muted {
  color: var(--text-dim);
  font-size: 12px;
}

.empty {
  padding: 28px 12px;
  text-align: center;
  color: var(--text-dim);
  font-size: 14px;
  border: 1px dashed var(--line);
  border-radius: 12px;
}

.mobile-only {
  display: none;
}

.card-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
}

.list-card {
  display: grid;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.16);
}

.list-card-top {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: start;
}

.meta {
  margin: 0;
  color: var(--text-dim);
  font-size: 13px;
}

.badge {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  font-size: 12px;
  color: var(--text-dim);
  white-space: nowrap;
}

.badge.ok-badge {
  border-color: rgba(143, 212, 255, 0.45);
  color: #8fd4ff;
}

.badge.bad {
  border-color: rgba(255, 120, 120, 0.45);
  color: var(--danger);
}

.danger-btn {
  color: var(--danger);
}

.full {
  width: 100%;
  min-height: 40px;
}

@media (max-width: 800px) {
  .admin-head {
    flex-direction: column;
  }

  .head-actions {
    width: 100%;
  }

  .head-actions > * {
    flex: 1;
    min-height: 40px;
  }

  .cards {
    grid-template-columns: 1fr;
  }

  .narrow {
    max-width: none;
  }

  .toolbar {
    flex-direction: column;
    align-items: stretch;
  }

  .toolbar .grow,
  .field-sm {
    min-width: 0;
    width: 100%;
  }

  .toolbar-btn {
    width: 100%;
  }

  .desktop-only {
    display: none;
  }

  .mobile-only {
    display: grid;
  }

  .tabs button {
    flex: 0 0 auto;
  }
}
</style>
