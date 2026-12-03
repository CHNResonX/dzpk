<script setup>
import { computed, onMounted, ref } from 'vue'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()

const tab = ref('overview')
const stats = ref(null)
const users = ref([])
const invites = ref([])
const rooms = ref([])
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

const ready = computed(() => auth.ready)
const needLogin = computed(() => ready.value && !auth.isAdmin)

async function loadAll() {
  await auth.refreshMe()
  if (!auth.isAdmin) return
  error.value = ''
  try {
    const [s, u, i, r] = await Promise.all([
      auth.adminFetch('/api/admin/stats'),
      auth.adminFetch('/api/admin/users?limit=100'),
      auth.adminFetch('/api/admin/invites?limit=100'),
      auth.adminFetch('/api/admin/rooms?limit=100'),
    ])
    stats.value = s
    users.value = u.users || []
    invites.value = i.invites || []
    rooms.value = r.rooms || []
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
  try {
    await auth.adminFetch(`/api/admin/rooms/${code}/close`, { method: 'POST', body: {} })
    await loadAll()
  } catch (e) {
    error.value = e.message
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
  } catch (e) {
    error.value = e.message
  }
}

onMounted(loadAll)
</script>

<template>
  <main class="admin">
    <header class="admin-head">
      <div>
        <p class="eyebrow">Admin</p>
        <h1>后台管理</h1>
      </div>
      <div class="head-actions">
        <button v-if="auth.isAdmin" type="button" class="ghost" @click="loadAll">刷新</button>
        <button v-if="auth.isAdmin" type="button" class="ghost" @click="auth.logout().then(loadAll)">
          退出
        </button>
        <router-link class="ghost link-btn" :to="{ name: 'lobby' }">回大厅</router-link>
      </div>
    </header>

    <p v-if="!ready" class="muted">加载中…</p>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-if="note" class="ok">{{ note }}</p>

    <section v-if="needLogin" class="panel login-panel">
      <h2>管理员登录</h2>
      <p class="muted">未登录或当前账号无管理权限。请使用管理员账号进入后台。</p>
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
    <nav class="tabs">
      <button type="button" :class="{ active: tab === 'overview' }" @click="tab = 'overview'">总览</button>
      <button type="button" :class="{ active: tab === 'invites' }" @click="tab = 'invites'">邀请码</button>
      <button type="button" :class="{ active: tab === 'users' }" @click="tab = 'users'">用户</button>
      <button type="button" :class="{ active: tab === 'rooms' }" @click="tab = 'rooms'">牌桌</button>
      <button type="button" :class="{ active: tab === 'account' }" @click="tab = 'account'">改密码</button>
    </nav>

    <section v-if="tab === 'account'" class="panel login-panel">
      <h2>修改管理员密码</h2>
      <p class="muted">当前账号：{{ auth.user?.username }}</p>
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

    <section v-if="tab === 'overview' && stats" class="cards">
      <article>
        <h3>用户</h3>
        <p>{{ stats.users.users_active }} / {{ stats.users.users_total }} 活跃</p>
        <p class="muted">管理员 {{ stats.users.admins }}</p>
      </article>
      <article>
        <h3>邀请码</h3>
        <p>{{ stats.invites.invites_usable }} 可用</p>
        <p class="muted">未作废 {{ stats.invites.invites_active }}</p>
      </article>
      <article>
        <h3>牌桌</h3>
        <p>进行中 {{ stats.rooms.live_rooms }} · 开放 {{ stats.rooms.open_rooms }}</p>
        <p class="muted">
          真人 {{ stats.rooms.human_rooms }} / 人机 {{ stats.rooms.bot_rooms }}
        </p>
      </article>
    </section>

    <section v-if="tab === 'invites'" class="panel">
      <form class="row" @submit.prevent="createInvite">
        <label>
          可用次数
          <input v-model.number="inviteMaxUses" type="number" min="0" />
        </label>
        <label class="grow">
          备注
          <input v-model.trim="inviteNote" placeholder="给谁用" />
        </label>
        <button class="primary" type="submit">生成邀请码</button>
      </form>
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
            <td>{{ inv.revoked_at ? '已作废' : '有效' }}</td>
            <td>
              <button
                v-if="!inv.revoked_at"
                type="button"
                class="ghost"
                @click="revoke(inv.id)"
              >
                作废
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section v-if="tab === 'users'" class="panel">
      <form class="row" @submit.prevent="searchUsers">
        <label class="grow">
          搜索
          <input v-model.trim="userQuery" placeholder="用户名 / 显示名" />
        </label>
        <button type="submit">查找</button>
      </form>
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
            <td>{{ u.status }}</td>
            <td>{{ u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : '—' }}</td>
            <td>
              <button
                v-if="u.status === 'active' && u.role !== 'admin'"
                type="button"
                class="ghost"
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
    </section>

    <section v-if="tab === 'rooms'" class="panel">
      <form class="row" @submit.prevent="searchRooms">
        <label>
          状态
          <select v-model="roomStatus">
            <option value="">全部</option>
            <option value="open">open</option>
            <option value="live">live</option>
            <option value="closed">closed</option>
          </select>
        </label>
        <label>
          模式
          <select v-model="roomMode">
            <option value="">全部</option>
            <option value="human">真人</option>
            <option value="bots">人机</option>
          </select>
        </label>
        <button type="submit">筛选</button>
      </form>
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
          <tr v-for="r in rooms" :key="r.id">
            <td><code>{{ r.code }}</code></td>
            <td>{{ r.mode }}</td>
            <td>{{ r.status }}</td>
            <td>{{ r.human_count }}人 / {{ r.seat_count }}座</td>
            <td>{{ r.host_display_name || r.host_username || '—' }}</td>
            <td>
              <button
                v-if="r.status !== 'closed'"
                type="button"
                class="ghost"
                @click="closeRoom(r.code)"
              >
                强制关闭
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
    </template>
  </main>
</template>

<style scoped>
.admin {
  max-width: 1100px;
  margin: 0 auto;
  padding: 32px 20px 64px;
}

.admin-head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: end;
  margin-bottom: 20px;
}

.eyebrow {
  margin: 0 0 6px;
  color: var(--gold);
  letter-spacing: 0.12em;
  font-size: 12px;
}

h1 {
  margin: 0;
  font-size: 32px;
}

.head-actions {
  display: flex;
  gap: 8px;
}

.link-btn {
  text-decoration: none;
  display: inline-flex;
  align-items: center;
}

.login-panel {
  max-width: 420px;
}

.login-panel h2 {
  margin: 0 0 8px;
  font-size: 18px;
}

.login-form {
  display: grid;
  gap: 12px;
  margin-top: 14px;
}

.login-form label {
  display: grid;
  gap: 4px;
  font-size: 12px;
  color: var(--text-dim);
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 18px 0;
}

.tabs button.active {
  border-color: var(--gold);
  color: var(--gold);
}

.cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.cards article,
.panel {
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  padding: 16px;
}

.cards h3 {
  margin: 0 0 8px;
  font-size: 14px;
  color: var(--text-dim);
}

.row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: end;
  margin-bottom: 14px;
}

.row label {
  display: grid;
  gap: 4px;
  font-size: 12px;
  color: var(--text-dim);
}

.row .grow {
  flex: 1;
  min-width: 180px;
}

input,
select {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--text);
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

th,
td {
  text-align: left;
  padding: 8px 6px;
  border-bottom: 1px solid var(--line);
  vertical-align: top;
}

.muted {
  color: var(--text-dim);
  font-size: 12px;
}

.error {
  color: var(--danger);
}

.ok {
  color: #8fd4ff;
}

@media (max-width: 800px) {
  .cards {
    grid-template-columns: 1fr;
  }
}
</style>
