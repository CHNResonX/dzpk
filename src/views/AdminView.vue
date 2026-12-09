<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RED_SUITS, formatCard } from '../../shared/cards.js'
import { useAdminRealtime } from '../stores/adminRealtime'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const realtime = reactive(useAdminRealtime())

const tab = ref('overview')
const stats = ref(null)
const users = ref([])
const invites = ref([])
const historyRooms = ref([])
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
const refreshing = ref(false)
const settingsBusy = ref(false)
const masterCodeDraft = ref('')
const masterCodeSource = ref('none')
const masterCodeUpdatedAt = ref(null)
const maxGuestBotsDraft = ref(5)
const maxOpenRoomsDraft = ref(10)
const maxWsMessageKbDraft = ref(64)
const dailyRebuyCapDraft = ref(500000)
const chipGrantDraft = ref(100000)
const chipGrantBusy = ref(false)
const infiniteRebuyBusy = ref(false)
const passwordDraft = ref('')
const passwordDraft2 = ref('')
const passwordBusy = ref(false)

const modalStack = ref([]) // [{ type: 'room'|'user', ... }, ...]

const ready = computed(() => auth.ready)
const needLogin = computed(() => ready.value && !auth.isAdmin)
const liveCount = computed(() => realtime.liveCount)
const onlineUserCount = computed(() => realtime.onlineUserCount)
const lastRefreshAt = computed(() => realtime.lastPushAt || metaSyncedAt.value)
const metaSyncedAt = ref(null)
const drawer = computed(() => modalStack.value[modalStack.value.length - 1] || null)
const canGoBack = computed(() => modalStack.value.length > 1)

const onlineByUserId = computed(() => {
  const map = new Map()
  for (const row of realtime.onlineUsers || []) {
    if (row?.userId) map.set(row.userId, row)
  }
  return map
})

const usersView = computed(() => {
  const rank = { playing: 0, online: 1, away: 2 }
  const list = (users.value || []).map((u) => {
    const presence = onlineByUserId.value.get(u.id) || u.presence || null
    const status = presence?.status || null
    return {
      ...u,
      online: status === 'playing' || status === 'online',
      presence,
    }
  })
  return list.sort((a, b) => {
    const ra = rank[a.presence?.status] ?? 9
    const rb = rank[b.presence?.status] ?? 9
    if (ra !== rb) return ra - rb
    return String(b.lastLoginAt || '').localeCompare(String(a.lastLoginAt || ''))
  })
})

const tabs = [
  { id: 'overview', label: '总览' },
  { id: 'invites', label: '邀请码' },
  { id: 'users', label: '用户' },
  { id: 'rooms', label: '牌桌' },
  { id: 'settings', label: '设置' },
  { id: 'account', label: '改密码' },
]

const rooms = computed(() => {
  const liveMap = new Map(realtime.liveRooms.map((r) => [r.code, r]))
  const merged = []
  for (const r of realtime.liveRooms) {
    merged.push({ ...r, online: true, live: true, stale: false })
  }
  for (const r of historyRooms.value) {
    if (liveMap.has(r.code)) continue
    merged.push({
      ...r,
      online: false,
      live: false,
      status: r.status === 'closed' ? 'closed' : 'closed',
      stale: r.status !== 'closed',
    })
  }
  return merged
    .filter((r) => {
      if (roomStatus.value === 'open') return r.online && r.status === 'open'
      if (roomStatus.value === 'live') return r.online && r.status === 'live'
      if (roomStatus.value === 'closed') return !r.online
      if (roomMode.value && r.mode !== roomMode.value) return false
      return true
    })
    .sort((a, b) => {
      const aLive = a.online ? 1 : 0
      const bLive = b.online ? 1 : 0
      if (aLive !== bLive) return bLive - aLive
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
    })
})

function statusLabel(status, row = null) {
  if (row?.online || row?.live) {
    if (status === 'live') return '牌局中'
    if (status === 'open') return '等待中'
  }
  if (row?.stale) return '已结束'
  if (status === 'live') return '牌局中'
  if (status === 'open') return '等待中'
  if (status === 'closed') return '已关闭'
  return status || '—'
}

function modeLabel(mode) {
  return mode === 'bots' ? '人机' : '真人'
}

function roleLabel(role) {
  if (role === 'admin') return '管理员'
  return '用户'
}

function presenceStatus(user) {
  return user?.presence?.status || null
}

function presenceBadge(user) {
  const status = presenceStatus(user)
  if (status === 'playing') return '牌局中'
  if (status === 'online') return '已登录'
  if (status === 'away') return '离桌'
  return '离线'
}

function presenceLabel(user) {
  const status = presenceStatus(user)
  const code = user?.presence?.roomCode
  const mode = user?.presence?.mode ? modeLabel(user.presence.mode) : ''
  const stage = user?.presence?.stage ? stageLabel(user.presence.stage) : ''
  if (status === 'playing') {
    return ['牌局中', code ? `桌 ${code}` : null, mode, stage].filter(Boolean).join(' · ')
  }
  if (status === 'online') {
    return code ? `已登录 · 桌 ${code}` : '已登录'
  }
  if (status === 'away') {
    return code ? `离桌（桌 ${code}）` : '离桌'
  }
  return '离线'
}

function stageLabel(stage) {
  const map = {
    idle: '空闲',
    waiting: '等待',
    preflop: '翻前',
    flop: '翻牌',
    turn: '转牌',
    river: '河牌',
    showdown: '摊牌',
  }
  return map[stage] || stage || '—'
}

function formatTime(value) {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleString()
  } catch {
    return String(value)
  }
}

function normalizeBoard(board) {
  if (typeof board === 'string') {
    try {
      board = JSON.parse(board)
    } catch {
      return []
    }
  }
  return Array.isArray(board) ? board : []
}

function formatBoardCards(board) {
  const cards = normalizeBoard(board)
  if (!cards.length) return []
  return cards.map((code) => ({
    text: formatCard(code),
    red: RED_SUITS.has(code?.[1]),
  }))
}

function playerLabel(player) {
  if (!player) return '?'
  return `${player.name || '?'}${player.bot ? '(机)' : ''}`
}

function winnerLabel(w, nameById = null) {
  if (typeof w === 'string') return nameById?.get(w) || w
  if (w?.name) {
    const seat = w.seat != null ? `${Number(w.seat) + 1}号 · ` : ''
    return `${seat}${w.name}${w.bot ? '(机)' : ''}`
  }
  if (w?.id) return nameById?.get(w.id) || w.name || w.id
  if (w?.playerId) return nameById?.get(w.playerId) || w.name || w.playerId
  if (w?.seat != null) return `${Number(w.seat) + 1}号`
  return null
}

function seatRoleTags(seat) {
  const tags = []
  if (seat?.isButton) tags.push('D')
  if (seat?.isSb) tags.push('SB')
  if (seat?.isBb) tags.push('BB')
  if (seat?.toAct) tags.push('行动中')
  if (seat?.folded) tags.push('盖牌')
  if (seat?.allIn) tags.push('全下')
  if (seat?.pendingLeave) tags.push('待离桌')
  return tags
}

const handDetailCache = new WeakMap()

function normalizeResult(raw) {
  if (!raw) return {}
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) || {}
    } catch {
      return {}
    }
  }
  return typeof raw === 'object' ? raw : {}
}

/** Expand stored / live hand payload into admin-facing detail. */
function handDetail(hand) {
  if (hand && typeof hand === 'object') {
    const cached = handDetailCache.get(hand)
    if (cached) return cached
  }

  const result = normalizeResult(hand?.result)
  let players = Array.isArray(result.players) ? result.players.slice() : []
  const pots = Array.isArray(result.pots) ? result.pots : []
  const nameById = new Map(players.map((p) => [p.playerId, playerLabel(p)]))
  const board = formatBoardCards(hand?.board)
  const potRows = pots.map((pot, index) => ({
    index: pot.index ?? index,
    amount: pot.amount ?? 0,
    handName: pot.handName || null,
    cards: formatBoardCards(pot.cards),
    keyCards: formatBoardCards(pot.keyCards),
    winners: (pot.winners || []).map((w) => winnerLabel(w, nameById)).filter(Boolean),
  }))
  const winnerNames = [...new Set(potRows.flatMap((p) => p.winners))]
  const winReason =
    result.winReason ||
    (result.byFold
      ? '盖牌获胜'
      : potRows.map((p) => p.handName).filter(Boolean).join(' / ') || (winnerNames.length ? '摊牌' : '—'))

  // Older archives only stored names — still render rows so 手牌/投入 labels appear.
  if (!players.length) {
    const seen = new Set()
    for (const pot of pots) {
      for (const w of pot.winners || []) {
        const id = typeof w === 'string' ? w : w?.id || w?.playerId
        const key = id || `${w?.seat}-${w?.name}`
        if (seen.has(key)) continue
        seen.add(key)
        players.push({
          playerId: id || key,
          name: typeof w === 'string' ? w : w?.name || '玩家',
          seat: typeof w === 'object' ? w?.seat : null,
          bot: Boolean(w?.bot),
          holes: [],
          total: null,
          won: null,
          legacy: true,
        })
      }
    }
  }

  const playerRows = players
    .slice()
    .sort((a, b) => (a.seat ?? 99) - (b.seat ?? 99))
    .map((p) => {
      const holesRaw = Array.isArray(p.holes) ? p.holes : []
      const hasTotal = p.total != null && p.total !== ''
      return {
        key: p.playerId || `${p.seat}-${p.name}`,
        seat: p.seat != null ? Number(p.seat) + 1 : null,
        label: playerLabel(p),
        folded: Boolean(p.folded),
        allIn: Boolean(p.allIn),
        total: hasTotal ? Number(p.total) || 0 : null,
        won: p.won != null ? Number(p.won) || 0 : null,
        lastAction: p.lastAction || null,
        handName: p.handName || result.hands?.[p.playerId] || null,
        holes: formatBoardCards(holesRaw),
        legacy: Boolean(p.legacy) || holesRaw.length === 0,
      }
    })

  const detail = {
    board,
    byFold: Boolean(result.byFold),
    winReason,
    potTotal: result.potTotal ?? potRows.reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
    button: result.button != null ? Number(result.button) + 1 : null,
    sbSeat: result.sbSeat != null ? Number(result.sbSeat) + 1 : null,
    bbSeat: result.bbSeat != null ? Number(result.bbSeat) + 1 : null,
    pots: potRows,
    players: playerRows,
    winners: winnerNames,
    playerLine: playerRows.map((p) => p.label).join('、') || '—',
    hasHoleData: playerRows.some((p) => p.holes.length),
  }
  if (hand && typeof hand === 'object') handDetailCache.set(hand, detail)
  return detail
}

async function refreshHistoryRooms({ quiet = true } = {}) {
  if (!auth.isAdmin) return
  try {
    // 拉全量牌桌，再筛出已离线的，避免退出对局后只靠实时列表导致「消失」
    const r = await auth.adminFetch('/api/admin/rooms?limit=100')
    historyRooms.value = (r.rooms || []).filter((row) => !row.online && !row.live)
  } catch (e) {
    if (!quiet) error.value = e.message
  }
}

function startRealtime() {
  if (!auth.isAdmin) return
  realtime.watch()
}

async function loadMeta({ quiet = false } = {}) {
  if (!auth.isAdmin && quiet) return
  await auth.refreshMe()
  if (!auth.isAdmin) {
    realtime.unwatch()
    return
  }
  if (!quiet) error.value = ''
  refreshing.value = true
  try {
    const requests = [
      auth.adminFetch('/api/admin/stats').catch(() => null),
      auth.adminFetch('/api/admin/invites?limit=100'),
      auth.adminFetch(
        `/api/admin/users?limit=100&q=${encodeURIComponent(userQuery.value || '')}`,
      ),
      refreshHistoryRooms({ quiet: true }),
    ]
    const [s, i, u] = await Promise.all(requests)
    stats.value = s
    invites.value = i.invites || []
    users.value = u.users || []
    metaSyncedAt.value = new Date()
    startRealtime()
  } catch (e) {
    if (!quiet) error.value = e.message
  } finally {
    refreshing.value = false
  }
}

async function loadAll({ quiet = false } = {}) {
  await loadMeta({ quiet })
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
    await loadMeta()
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

function applySettings(settings) {
  masterCodeDraft.value = settings?.registerEmailMasterCode || ''
  masterCodeSource.value = settings?.registerEmailMasterCodeSource || 'none'
  masterCodeUpdatedAt.value = settings?.updatedAt || null
  maxGuestBotsDraft.value = Number(settings?.maxGuestBots ?? 5)
  maxOpenRoomsDraft.value = Number(settings?.maxOpenRooms ?? 10)
  maxWsMessageKbDraft.value = Number(settings?.maxWsMessageKb ?? 64)
  dailyRebuyCapDraft.value = Number(settings?.dailyRebuyCap ?? 500000)
}

async function loadSettings({ quiet = false } = {}) {
  if (!auth.isAdmin) return
  try {
    const data = await auth.adminFetch('/api/admin/settings')
    applySettings(data.settings)
  } catch (e) {
    if (!quiet) error.value = e.message
  }
}

async function saveSettings() {
  note.value = ''
  error.value = ''
  const next = String(masterCodeDraft.value || '').trim()
  if (next && !/^\d{6}$/.test(next)) {
    error.value = '万能验证码需为 6 位数字，或留空关闭'
    return
  }
  if (
    !Number.isInteger(maxGuestBotsDraft.value) ||
    maxGuestBotsDraft.value < 0 ||
    maxGuestBotsDraft.value > 8
  ) {
    error.value = '访客人机房 AI 上限需为 0–8'
    return
  }
  if (
    !Number.isInteger(maxOpenRoomsDraft.value) ||
    maxOpenRoomsDraft.value < 1 ||
    maxOpenRoomsDraft.value > 100
  ) {
    error.value = '开放房间上限需为 1–100'
    return
  }
  if (
    !Number.isInteger(maxWsMessageKbDraft.value) ||
    maxWsMessageKbDraft.value < 32 ||
    maxWsMessageKbDraft.value > 256
  ) {
    error.value = '单条消息上限需为 32–256 KB'
    return
  }
  if (
    !Number.isSafeInteger(dailyRebuyCapDraft.value) ||
    dailyRebuyCapDraft.value < 0 ||
    dailyRebuyCapDraft.value > 100000000
  ) {
    error.value = '每日账号补码上限需为 0–100,000,000'
    return
  }
  settingsBusy.value = true
  try {
    const data = await auth.adminFetch('/api/admin/settings', {
      method: 'PATCH',
      body: {
        registerEmailMasterCode: next,
        maxGuestBots: maxGuestBotsDraft.value,
        maxOpenRooms: maxOpenRoomsDraft.value,
        maxWsMessageKb: maxWsMessageKbDraft.value,
        dailyRebuyCap: dailyRebuyCapDraft.value,
      },
    })
    applySettings(data.settings)
    note.value = '设置已保存并立即生效'
  } catch (e) {
    error.value = e.message
  } finally {
    settingsBusy.value = false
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

function setTopModal(patch) {
  const stack = modalStack.value
  if (!stack.length) return
  const top = stack[stack.length - 1]
  modalStack.value = [...stack.slice(0, -1), { ...top, ...patch }]
}

function syncRoomWatchForTop() {
  const top = drawer.value
  if (top?.type === 'room' && top.code) realtime.watchRoom(top.code)
  else realtime.clearRoomWatch()
}

async function setStatus(userId, status) {
  try {
    await auth.adminFetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: { status },
    })
    await loadAll()
    if (drawer.value?.type === 'user' && drawer.value.id === userId) {
      await openUserDetail(userId, { replace: true })
    }
  } catch (e) {
    error.value = e.message
  }
}

async function grantUserChips(userId) {
  const amount = Number(chipGrantDraft.value)
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) {
    error.value = '补码数量需为 1–1,000,000,000 的整数'
    return
  }
  chipGrantBusy.value = true
  error.value = ''
  note.value = ''
  try {
    const data = await auth.adminFetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: { chipGrant: amount },
    })
    if (drawer.value?.type === 'user' && drawer.value.id === userId) {
      setTopModal({ chipWallet: data.chipWallet })
    }
    note.value = `已补码 ${amount.toLocaleString()}，当前账户余额 ${data.chipWallet.balance.toLocaleString()}`
  } catch (e) {
    error.value = e.message
  } finally {
    chipGrantBusy.value = false
  }
}

async function setInfiniteRebuy(userId, enabled) {
  infiniteRebuyBusy.value = true
  error.value = ''
  note.value = ''
  try {
    const data = await auth.adminFetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: { infiniteRebuy: enabled },
    })
    if (drawer.value?.type === 'user' && drawer.value.id === userId) {
      setTopModal({ chipWallet: data.chipWallet })
    }
    note.value = enabled ? '已开启该账号无限补码' : '已关闭该账号无限补码'
  } catch (e) {
    error.value = e.message
  } finally {
    infiniteRebuyBusy.value = false
  }
}

async function resetUserPassword(userId) {
  const next = String(passwordDraft.value || '')
  if (next.length < 8 || next.length > 72) {
    error.value = '新密码需 8–72 位'
    return
  }
  if (next !== String(passwordDraft2.value || '')) {
    error.value = '两次输入的密码不一致'
    return
  }
  if (!window.confirm('确定直接修改该账号密码？该账号会被强制下线，需要用新密码重新登录。')) return
  passwordBusy.value = true
  error.value = ''
  note.value = ''
  try {
    await auth.adminFetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: { password: next },
    })
    passwordDraft.value = ''
    passwordDraft2.value = ''
    note.value = '密码已修改；旧会话已清除，玩家需用新密码重新登录'
  } catch (e) {
    error.value = e.message
  } finally {
    passwordBusy.value = false
  }
}

async function closeRoom(code) {
  if (!window.confirm(`确定强制关闭牌桌 ${code}？桌内玩家会收到提示并被踢出。`)) return
  closingCode.value = code
  error.value = ''
  note.value = ''
  try {
    await auth.adminFetch(`/api/admin/rooms/${code}/close`, { method: 'POST', body: {} })
    note.value = `已关闭牌桌 ${code}`
    await loadAll()
    if (drawer.value?.type === 'room' && drawer.value.code === code) {
      await openRoomDetail(code, { replace: true })
    }
  } catch (e) {
    error.value = e.message
  } finally {
    closingCode.value = ''
  }
}

async function openRoomDetail(code, { push = false, replace = false } = {}) {
  const entry = { type: 'room', code, loading: true, error: '', room: null, hands: [] }
  if (replace && modalStack.value.length) setTopModal(entry)
  else if (push && modalStack.value.length) modalStack.value = [...modalStack.value, entry]
  else modalStack.value = [entry]

  realtime.watchRoom(code)
  try {
    const data = await auth.adminFetch(`/api/admin/rooms/${code}`)
    if (drawer.value?.type !== 'room' || drawer.value.code !== code) return
    setTopModal({
      loading: false,
      error: '',
      room: realtime.roomDetail || data.room,
      hands: data.hands || [],
    })
  } catch (e) {
    if (drawer.value?.type !== 'room' || drawer.value.code !== code) return
    setTopModal({
      loading: false,
      error: e.message,
      room: realtime.roomDetail || null,
      hands: [],
    })
  }
}

async function openUserDetail(userId, { push = false, replace = false } = {}) {
  const entry = {
    type: 'user',
    id: userId,
    loading: true,
    error: '',
    user: null,
    chipWallet: null,
    hands: [],
    hostedRooms: [],
  }
  if (replace && modalStack.value.length) setTopModal(entry)
  else if (push && modalStack.value.length) modalStack.value = [...modalStack.value, entry]
  else modalStack.value = [entry]

  if (drawer.value?.type !== 'room') realtime.clearRoomWatch()
  try {
    const data = await auth.adminFetch(`/api/admin/users/${userId}`)
    if (drawer.value?.type !== 'user' || drawer.value.id !== userId) return
    setTopModal({
      loading: false,
      error: '',
      user: data.user,
      chipWallet: data.chipWallet,
      hands: data.hands || [],
      hostedRooms: data.hostedRooms || [],
    })
  } catch (e) {
    if (drawer.value?.type !== 'user' || drawer.value.id !== userId) return
    setTopModal({
      loading: false,
      error: e.message,
      user: null,
      hands: [],
      hostedRooms: [],
    })
  }
}

function goBackModal() {
  if (modalStack.value.length <= 1) {
    closeAllModals()
    return
  }
  modalStack.value = modalStack.value.slice(0, -1)
  syncRoomWatchForTop()
}

function closeAllModals() {
  realtime.clearRoomWatch()
  modalStack.value = []
}

function closeDrawer() {
  closeAllModals()
}

async function logoutAdmin() {
  realtime.unwatch()
  await auth.logout()
  closeAllModals()
  historyRooms.value = []
  users.value = []
  invites.value = []
  stats.value = null
}

watch(
  () => realtime.roomDetail,
  (room) => {
    const top = drawer.value
    if (!top || top.type !== 'room') return
    if (realtime.watchingCode && realtime.watchingCode !== top.code) return
    setTopModal({
      loading: false,
      room: room
        ? { ...(top.room || {}), ...room, online: true, live: true }
        : top.room
          ? { ...top.room, online: false, live: false, status: 'closed' }
          : null,
    })
  },
)

watch(
  () => realtime.liveRooms.map((r) => r.code).join(','),
  (now, prev) => {
    if (!auth.isAdmin) return
    if (now === prev) return
    // 有人退出导致牌桌从实时列表消失时，立刻补拉历史，避免「退出就没了」
    refreshHistoryRooms({ quiet: true })
  },
)

watch(
  () => realtime.onlineUsers,
  (rows) => {
    const top = drawer.value
    if (!top || top.type !== 'user' || !top.user?.id) return
    const presence = (rows || []).find((u) => u.userId === top.user.id) || null
    setTopModal({
      user: {
        ...top.user,
        online: presence?.status === 'playing' || presence?.status === 'online',
        presence,
      },
    })
  },
)

watch(tab, () => {
  if (!auth.isAdmin) return
  if (tab.value === 'users' || tab.value === 'invites' || tab.value === 'overview' || tab.value === 'rooms') {
    loadMeta({ quiet: true })
  }
  if (tab.value === 'settings') loadSettings({ quiet: true })
})

onMounted(async () => {
  await loadMeta()
})

onBeforeUnmount(() => {
  realtime.unwatch()
})
</script>

<template>
  <main class="admin" :class="{ 'is-login': needLogin }">
    <div class="admin-watermark" aria-hidden="true" />
    <section v-if="needLogin" class="login-screen">
      <div class="login-card">
        <p class="eyebrow">私人牌局</p>
        <h1>后台管理</h1>
        <p class="login-lead">请使用管理员账号登录。登录后可管理邀请码、用户与牌桌。</p>
        <p v-if="!ready" class="muted">加载中…</p>
        <p v-if="error" class="error banner">{{ error }}</p>
        <form v-if="ready" class="form-grid" @submit.prevent="submitLogin">
          <label>
            账号
            <input v-model.trim="loginUser" autocomplete="username" placeholder="管理员账号" />
          </label>
          <label>
            密码
            <input
              v-model="loginPass"
              type="password"
              autocomplete="current-password"
              placeholder="登录密码"
            />
          </label>
          <button class="primary" type="submit" :disabled="loginBusy">
            {{ loginBusy ? '登录中…' : '进入后台' }}
          </button>
        </form>
        <router-link class="back-link" :to="{ name: 'lobby' }">返回大厅</router-link>
      </div>
    </section>

    <template v-else>
    <header class="admin-head">
      <div class="head-title">
        <p class="eyebrow">私人牌局</p>
        <h1>后台管理</h1>
        <p v-if="auth.isAdmin" class="head-sub">
          {{ auth.user?.displayName || auth.user?.username }}
          · 在线 {{ liveCount }} 桌 / {{ onlineUserCount }} 人
          ·
          <span :class="realtime.connected ? 'live-dot' : 'off-dot'">
            {{ realtime.connected ? '实时已连接' : '正在重连…' }}
          </span>
          <span v-if="lastRefreshAt"> · 更新于 {{ formatTime(lastRefreshAt) }}</span>
        </p>
      </div>
      <div class="head-actions">
        <button v-if="auth.isAdmin" type="button" class="ghost" :disabled="refreshing" @click="loadMeta()">
          {{ refreshing ? '同步中' : '同步账号数据' }}
        </button>
        <button v-if="auth.isAdmin" type="button" class="ghost" @click="logoutAdmin">退出</button>
        <router-link class="back-btn" :to="{ name: 'lobby' }">返回大厅</router-link>
      </div>
    </header>

    <p v-if="!ready" class="muted banner">加载中…</p>
    <p v-if="error" class="error banner">{{ error }}</p>
    <p v-if="note" class="ok banner">{{ note }}</p>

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

      <section v-if="tab === 'settings'" class="panel narrow">
        <div class="section-head">
          <h2>站点设置</h2>
          <p class="muted">注册相关开关，改完立即生效</p>
        </div>
        <form class="form-grid" @submit.prevent="saveSettings">
          <label>
            注册万能验证码
            <input
              v-model.trim="masterCodeDraft"
              inputmode="numeric"
              maxlength="6"
              placeholder="6 位数字，留空关闭"
              autocomplete="off"
            />
          </label>
          <p class="muted">
            填这个码可跳过邮箱验证码（仍需邀请码）。来源：
            {{
              masterCodeSource === 'database'
                ? '数据库'
                : masterCodeSource === 'env'
                  ? '环境变量'
                  : '未启用'
            }}
            <template v-if="masterCodeUpdatedAt">
              · 更新于 {{ new Date(masterCodeUpdatedAt).toLocaleString() }}
            </template>
          </p>
          <label>
            访客人机房 AI 数量上限（0–8）
            <input v-model.number="maxGuestBotsDraft" type="number" min="0" max="8" step="1" />
          </label>
          <p class="muted">限制每个访客人机房内的电脑玩家总数，创建房间时也会按此上限配置。</p>
          <label>
            最大开放房间数量（1–100）
            <input v-model.number="maxOpenRoomsDraft" type="number" min="1" max="100" step="1" />
          </label>
          <p class="muted">达到上限后将暂时不能创建新房间，关闭或清理房间后可继续创建。</p>
          <label>
            WebSocket 单条消息上限（32–256 KB）
            <input v-model.number="maxWsMessageKbDraft" type="number" min="32" max="256" step="1" />
          </label>
          <p class="muted">默认 64 KB，最大值受服务器 256 KB 硬上限保护；保存后立即应用于所有连接。</p>
          <label>
            每个账号每日补码上限（0–100,000,000）
            <input
              v-model.number="dailyRebuyCapDraft"
              type="number"
              min="0"
              max="100000000"
              step="10000"
            />
          </label>
          <p class="muted">按自然日累计（每天北京时间 0 点重置）；设为 0 即关闭账号补码。首次入桌筹码不计入补码额度。</p>
          <button class="primary" type="submit" :disabled="settingsBusy">保存设置</button>
        </form>
      </section>

      <section v-if="tab === 'account'" class="panel narrow">
        <div class="section-head">
          <h2>修改管理员密码</h2>
          <p class="muted">当前账号：{{ auth.user?.username }}</p>
        </div>
        <form class="form-grid" @submit.prevent="submitPasswordChange">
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
            <h3>在线玩家</h3>
            <p class="stat">{{ onlineUserCount }}</p>
            <p class="muted">已登录或牌局中（实时）</p>
          </article>
          <article class="stat-card">
            <h3>邀请码</h3>
            <p class="stat">{{ stats.invites.invites_usable }}</p>
            <p class="muted">可用 · 未作废 {{ stats.invites.invites_active }}</p>
          </article>
          <article class="stat-card">
            <h3>牌桌</h3>
            <p class="stat">{{ liveCount }}</p>
            <p class="muted">
              当前在线 · 库内开放 {{ stats.rooms.open_rooms }} · 人机 {{ stats.rooms.bot_rooms }}
            </p>
          </article>
          <article v-if="stats.traffic" class="stat-card">
            <h3>今日访问</h3>
            <p class="stat">{{ stats.traffic.today.visits_today }}</p>
            <p class="muted">近 7 日 {{ stats.traffic.week.visits_7d }} 次（上海时区）</p>
          </article>
          <article v-if="stats.traffic" class="stat-card">
            <h3>今日日活</h3>
            <p class="stat">{{ stats.traffic.today.dau_today }}</p>
            <p class="muted">
              独立访客 · 登录用户 {{ stats.traffic.today.logged_in_dau_today }}
            </p>
          </article>
        </div>
        <p v-else class="muted panel">总览需要数据库；牌桌页仍可查看当前在线桌。</p>
        <p class="hint-line">牌桌与用户在线状态实时推送；邀请码可点「同步账号数据」，或切换页签时自动拉取。</p>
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
        <ul v-else class="data-list">
          <li v-for="inv in invites" :key="inv.id" class="data-row">
            <div class="data-main">
              <div class="data-title">
                <code>{{ inv.code }}</code>
                <span class="badge" :class="inv.revoked_at ? 'bad' : 'ok-badge'">
                  {{ inv.revoked_at ? '已作废' : '有效' }}
                </span>
              </div>
              <p class="meta">用量 {{ inv.used_count }} / {{ inv.max_uses || '∞' }} · {{ inv.note || '无备注' }}</p>
            </div>
            <button
              v-if="!inv.revoked_at"
              type="button"
              class="ghost danger-btn"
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
          <p class="muted">在线状态实时更新 · 当前在线 {{ onlineUserCount }} 人</p>
        </div>
        <form class="toolbar" @submit.prevent="loadAll()">
          <label class="grow">
            搜索
            <input v-model.trim="userQuery" placeholder="用户名 / 显示名 / 邮箱" />
          </label>
          <button class="toolbar-btn" type="submit">查找</button>
        </form>

        <div v-if="!usersView.length" class="empty">没有匹配用户</div>
        <ul v-else class="data-list">
          <li
            v-for="u in usersView"
            :key="u.id"
            class="data-row clickable"
            :class="{ 'row-live': u.online }"
            @click="openUserDetail(u.id)"
          >
            <div class="data-main">
              <div class="data-title">
                <strong>{{ u.displayName }}</strong>
                <span
                  class="badge"
                  :class="
                    presenceStatus(u) === 'playing'
                      ? 'ok-badge'
                      : presenceStatus(u) === 'online'
                        ? 'ok-badge'
                        : 'soft'
                  "
                >
                  {{ presenceBadge(u) }}
                </span>
                <span class="badge" :class="u.status === 'active' ? 'ok-badge' : 'bad'">
                  {{ u.status === 'active' ? '正常' : '停用' }}
                </span>
              </div>
              <p class="meta">
                @{{ u.username }} · {{ roleLabel(u.role) }}
                · {{ presenceLabel(u) }}
                · 最近登录 {{ formatTime(u.lastLoginAt) }}
                <template v-if="u.lastSeenAt"> · 会话 {{ formatTime(u.lastSeenAt) }}</template>
              </p>
            </div>
            <span class="chevron" aria-hidden="true">详情</span>
          </li>
        </ul>
      </section>

      <section v-if="tab === 'rooms'" class="panel">
        <div class="section-head">
          <h2>牌桌</h2>
          <p class="muted">在线桌实时更新；退出后仍保留已关闭历史，可点进看牌局记录</p>
        </div>
        <form class="toolbar" @submit.prevent="loadAll()">
          <label class="field-sm">
            状态
            <div class="select-wrap">
              <select v-model="roomStatus">
                <option value="">全部</option>
                <option value="open">等待中</option>
                <option value="live">牌局中</option>
                <option value="closed">已关闭</option>
              </select>
            </div>
          </label>
          <label class="field-sm">
            模式
            <div class="select-wrap">
              <select v-model="roomMode">
                <option value="">全部</option>
                <option value="human">真人</option>
                <option value="bots">人机</option>
              </select>
            </div>
          </label>
          <button class="toolbar-btn" type="submit">筛选</button>
        </form>

        <div v-if="!rooms.length" class="empty">没有牌桌记录</div>
        <ul v-else class="data-list">
          <li
            v-for="r in rooms"
            :key="r.id || r.code"
            class="data-row clickable"
            :class="{ 'row-live': r.online || r.live }"
            @click="openRoomDetail(r.code)"
          >
            <div class="data-main">
              <div class="data-title">
                <code>{{ r.code }}</code>
                <span class="badge" :class="(r.online || r.live) ? 'ok-badge' : 'bad'">
                  {{ statusLabel(r.status, r) }}
                </span>
                <span class="badge soft">{{ modeLabel(r.mode) }}</span>
              </div>
              <p class="meta">
                {{ r.human_count }}人 / {{ r.seat_count }}座
                · 房主 {{ r.host_display_name || r.host_username || '—' }}
                <template v-if="r.stage"> · {{ stageLabel(r.stage) }}</template>
              </p>
            </div>
            <div class="row-actions" @click.stop>
              <button
                v-if="r.online || r.live || r.status !== 'closed'"
                type="button"
                class="ghost danger-btn"
                :disabled="closingCode === r.code || !(r.online || r.live)"
                @click="closeRoom(r.code)"
              >
                {{ closingCode === r.code ? '关闭中…' : '强制关闭' }}
              </button>
              <span class="chevron">详情</span>
            </div>
          </li>
        </ul>
      </section>
    </template>
    </template>

    <Teleport to="body">
      <div v-if="drawer" class="modal-root" @click.self="closeDrawer">
        <section class="modal" role="dialog" aria-modal="true">
          <header class="modal-head">
            <div>
              <p class="eyebrow">{{ drawer.type === 'room' ? '牌桌详情' : '用户详情' }}</p>
              <h2>
                <template v-if="drawer.type === 'room'">{{ drawer.code }}</template>
                <template v-else>{{ drawer.user?.displayName || '加载中…' }}</template>
              </h2>
            </div>
            <div class="modal-head-actions">
              <button v-if="canGoBack" type="button" class="ghost" @click="goBackModal">返回上一级</button>
              <button type="button" class="ghost icon-close" aria-label="关闭详情" title="关闭" @click="closeDrawer">
                <span class="close-icon" aria-hidden="true"></span>
              </button>
            </div>
          </header>

          <p v-if="drawer.loading" class="muted">加载中…</p>
          <p v-if="drawer.error" class="error">{{ drawer.error }}</p>

          <template v-if="drawer.type === 'room' && drawer.room">
            <div class="detail-grid">
              <div><span class="k">模式</span>{{ modeLabel(drawer.room.mode) }}</div>
              <div>
                <span class="k">状态</span>{{ statusLabel(drawer.room.status, drawer.room) }}
              </div>
              <div><span class="k">阶段</span>{{ stageLabel(drawer.room.stage) }}</div>
              <div><span class="k">当前手数</span>{{ drawer.room.hand_id || drawer.room.handId || '—' }}</div>
              <div><span class="k">底池</span>{{ drawer.room.pot ?? '—' }}</div>
              <div>
                <span class="k">盲注</span>
                <template v-if="drawer.room.config">
                  {{ drawer.room.config.smallBlind }}/{{ drawer.room.config.bigBlind }}
                </template>
                <template v-else>—</template>
              </div>
              <div>
                <span class="k">公共牌</span>
                <span v-if="!formatBoardCards(drawer.room.board).length">—</span>
                <span v-else class="card-row">
                  <span
                    v-for="(card, idx) in formatBoardCards(drawer.room.board)"
                    :key="`${card.text}-${idx}`"
                    class="card-chip"
                    :class="{ red: card.red }"
                  >{{ card.text }}</span>
                </span>
              </div>
              <div>
                <span class="k">房主</span>
                {{ drawer.room.host_display_name || drawer.room.host_username || '—' }}
              </div>
              <div>
                <span class="k">按钮 / 盲注位</span>
                {{
                  [
                    drawer.room.button != null ? `D${Number(drawer.room.button) + 1}` : null,
                    drawer.room.sbSeat != null ? `SB${Number(drawer.room.sbSeat) + 1}` : null,
                    drawer.room.bbSeat != null ? `BB${Number(drawer.room.bbSeat) + 1}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || '—'
                }}
              </div>
              <div>
                <span class="k">行动位</span>
                {{ drawer.room.to_act != null ? `${Number(drawer.room.to_act) + 1} 号` : '—' }}
                <template v-if="drawer.room.action_phase"> · {{ drawer.room.action_phase }}</template>
              </div>
            </div>

            <button
              v-if="drawer.room.online || drawer.room.live"
              type="button"
              class="ghost danger-btn full"
              :disabled="closingCode === drawer.code"
              @click="closeRoom(drawer.code)"
            >
              {{ closingCode === drawer.code ? '关闭中…' : '强制关闭此桌' }}
            </button>

            <h3 class="block-title">座位（含手牌）</h3>
            <ul class="mini-list">
              <li v-for="seat in drawer.room.seats || []" :key="seat.index" class="hand-block">
                <template v-if="seat.empty">{{ seat.index + 1 }} 号空位</template>
                <template v-else>
                  <div class="hand-head">
                    <strong>{{ seat.index + 1 }} · {{ seat.name }}{{ seat.bot ? '(机)' : '' }}</strong>
                    <span class="tag-row">
                      <span v-for="tag in seatRoleTags(seat)" :key="tag" class="mini-tag">{{ tag }}</span>
                      <span class="mini-tag soft">{{ seat.connected ? '在线' : '离线' }}</span>
                    </span>
                  </div>
                  <div class="stat-grid">
                    <div>
                      <span class="k">手牌</span>
                      <span v-if="!formatBoardCards(seat.holes).length" class="muted">暂无</span>
                      <span v-else class="card-row">
                        <span
                          v-for="(card, idx) in formatBoardCards(seat.holes)"
                          :key="`live-${seat.index}-${idx}`"
                          class="card-chip"
                          :class="{ red: card.red }"
                        >{{ card.text }}</span>
                      </span>
                      <span v-if="seat.handName" class="mini-tag" style="margin-left: 6px">{{ seat.handName }}</span>
                    </div>
                    <div>
                      <span class="k">本手投入</span>
                      {{ seat.total ?? 0 }}
                    </div>
                    <div>
                      <span class="k">当前注</span>
                      {{ seat.bet ?? 0 }}
                    </div>
                    <div>
                      <span class="k">筹码</span>
                      {{ seat.stack }}
                    </div>
                    <div v-if="seat.lastAction">
                      <span class="k">最近动作</span>
                      {{ seat.lastAction }}
                    </div>
                  </div>
                </template>
              </li>
            </ul>

            <template v-if="drawer.room.result">
              <h3 class="block-title">当前手结果</h3>
              <div class="hand-block">
                <div class="meta">
                  原因
                  <span class="reason">{{ handDetail({ board: drawer.room.board, result: drawer.room.result }).winReason }}</span>
                  · 总池 {{ handDetail({ board: drawer.room.board, result: drawer.room.result }).potTotal }}
                </div>
                <div
                  v-for="p in handDetail({ board: drawer.room.board, result: drawer.room.result }).players"
                  :key="`live-result-${p.key}`"
                  class="player-row"
                >
                  <div class="hand-head">
                    <strong>
                      <template v-if="p.seat">{{ p.seat }}号 · </template>{{ p.label }}
                    </strong>
                    <span class="tag-row">
                      <span v-if="p.folded" class="mini-tag">盖牌</span>
                      <span v-if="p.allIn" class="mini-tag">全下</span>
                      <span v-if="p.handName" class="mini-tag">{{ p.handName }}</span>
                    </span>
                  </div>
                  <div class="stat-grid">
                    <div>
                      <span class="k">手牌</span>
                      <span v-if="!p.holes.length" class="muted">未记录</span>
                      <span v-else class="card-row">
                        <span
                          v-for="(card, idx) in p.holes"
                          :key="`lr-h-${p.key}-${idx}`"
                          class="card-chip"
                          :class="{ red: card.red }"
                        >{{ card.text }}</span>
                      </span>
                    </div>
                    <div>
                      <span class="k">投入</span>
                      {{ p.total == null ? '未记录' : p.total }}
                    </div>
                    <div>
                      <span class="k">赢得</span>
                      {{ p.won == null ? '未记录' : p.won }}
                    </div>
                  </div>
                </div>
              </div>
            </template>

            <h3 class="block-title">历史牌局（详细）</h3>
            <div v-if="!drawer.hands?.length" class="empty small">暂无已落库牌局（需数据库，且打完一手后才有）</div>
            <ul v-else class="mini-list">
              <li v-for="hand in drawer.hands" :key="hand.id" class="hand-block">
                <div class="hand-head">
                  <strong>第 {{ hand.hand_no }} 手</strong>
                  <span class="meta">{{ formatTime(hand.created_at) }}</span>
                </div>
                <div class="meta">
                  原因
                  <span class="reason">{{ handDetail(hand).winReason }}</span>
                  · 总池 {{ handDetail(hand).potTotal || '—' }}
                </div>
                <p v-if="!handDetail(hand).hasHoleData" class="legacy-note">
                  此手为旧归档：当时未保存手牌/投入，重新打一局后可见完整参数
                </p>
                <div class="meta card-meta">
                  公共牌
                  <span v-if="!handDetail(hand).board.length">—</span>
                  <span v-else class="card-row">
                    <span
                      v-for="(card, idx) in handDetail(hand).board"
                      :key="`${hand.id}-b-${idx}`"
                      class="card-chip"
                      :class="{ red: card.red }"
                    >{{ card.text }}</span>
                  </span>
                </div>
                <div
                  v-if="handDetail(hand).button || handDetail(hand).sbSeat || handDetail(hand).bbSeat"
                  class="meta"
                >
                  位置
                  <template v-if="handDetail(hand).button">D{{ handDetail(hand).button }}</template>
                  <template v-if="handDetail(hand).sbSeat"> · SB{{ handDetail(hand).sbSeat }}</template>
                  <template v-if="handDetail(hand).bbSeat"> · BB{{ handDetail(hand).bbSeat }}</template>
                </div>

                <div v-for="pot in handDetail(hand).pots" :key="`${hand.id}-pot-${pot.index}`" class="pot-row">
                  <div class="meta">
                    底池{{ handDetail(hand).pots.length > 1 ? pot.index + 1 : '' }}
                    {{ pot.amount }}
                    <template v-if="pot.handName"> · {{ pot.handName }}</template>
                  </div>
                  <div class="meta">胜者 {{ pot.winners.join('、') || '—' }}</div>
                  <div v-if="pot.cards.length" class="meta card-meta">
                    成型牌
                    <span class="card-row">
                      <span
                        v-for="(card, idx) in pot.cards"
                        :key="`${hand.id}-pc-${pot.index}-${idx}`"
                        class="card-chip"
                        :class="{ red: card.red }"
                      >{{ card.text }}</span>
                    </span>
                  </div>
                </div>

                <div class="players-block">
                  <div class="block-sub">玩家明细</div>
                  <div
                    v-for="p in handDetail(hand).players"
                    :key="`${hand.id}-${p.key}`"
                    class="player-row"
                  >
                    <div class="hand-head">
                      <strong>
                        <template v-if="p.seat">{{ p.seat }}号 · </template>{{ p.label }}
                      </strong>
                      <span class="tag-row">
                        <span v-if="p.folded" class="mini-tag">盖牌</span>
                        <span v-if="p.allIn" class="mini-tag">全下</span>
                        <span v-if="p.handName" class="mini-tag">{{ p.handName }}</span>
                      </span>
                    </div>
                    <div class="stat-grid">
                      <div>
                        <span class="k">手牌</span>
                        <span v-if="!p.holes.length" class="muted">未记录</span>
                        <span v-else class="card-row">
                          <span
                            v-for="(card, idx) in p.holes"
                            :key="`${hand.id}-h-${p.key}-${idx}`"
                            class="card-chip"
                            :class="{ red: card.red }"
                          >{{ card.text }}</span>
                        </span>
                      </div>
                      <div>
                        <span class="k">投入</span>
                        {{ p.total == null ? '未记录' : p.total }}
                      </div>
                      <div>
                        <span class="k">赢得</span>
                        {{ p.won == null ? '未记录' : p.won }}
                      </div>
                      <div v-if="p.lastAction">
                        <span class="k">最近动作</span>
                        {{ p.lastAction }}
                      </div>
                    </div>
                  </div>
                  <div v-if="!handDetail(hand).players.length" class="meta">无玩家明细</div>
                </div>
              </li>
            </ul>
          </template>

          <template v-if="drawer.type === 'user' && drawer.user">
            <div class="detail-grid">
              <div><span class="k">账号</span>@{{ drawer.user.username }}</div>
              <div><span class="k">显示名</span>{{ drawer.user.displayName || '—' }}</div>
              <div><span class="k">角色</span>{{ roleLabel(drawer.user.role) }}</div>
              <div><span class="k">账号状态</span>{{ drawer.user.status === 'active' ? '正常' : '停用' }}</div>
              <div>
                <span class="k">在线状态</span>
                <span :class="drawer.user.online ? 'live-dot' : 'off-dot'">
                  {{ presenceLabel(drawer.user) }}
                </span>
              </div>
              <div>
                <span class="k">当前牌桌</span>
                <template v-if="drawer.user.presence?.roomCode">
                  <button
                    type="button"
                    class="ghost linkish-btn"
                    @click="openRoomDetail(drawer.user.presence.roomCode, { push: true })"
                  >
                    {{ drawer.user.presence.roomCode }}
                  </button>
                  · {{ modeLabel(drawer.user.presence.mode) }}
                  · {{ stageLabel(drawer.user.presence.stage) }}
                  <template v-if="drawer.user.presence.seat != null">
                    · {{ Number(drawer.user.presence.seat) + 1 }} 号
                  </template>
                </template>
                <template v-else>—</template>
              </div>
              <div><span class="k">最近登录</span>{{ formatTime(drawer.user.lastLoginAt) }}</div>
              <div><span class="k">会话活跃</span>{{ formatTime(drawer.user.lastSeenAt) }}</div>
              <div><span class="k">用户 ID</span><code class="id-chip">{{ drawer.user.id }}</code></div>
            </div>

            <section class="user-chips-panel">
              <h3 class="block-title">账户筹码</h3>
              <p class="meta">
                当前余额：<strong>{{ Number(drawer.chipWallet?.balance || 0).toLocaleString() }}</strong>
              </p>
              <form class="toolbar" @submit.prevent="grantUserChips(drawer.user.id)">
                <label class="grow">
                  补码数量
                  <input
                    v-model.number="chipGrantDraft"
                    type="number"
                    min="1"
                    max="1000000000"
                    step="10000"
                  />
                </label>
                <button class="primary toolbar-btn" type="submit" :disabled="chipGrantBusy">
                  {{ chipGrantBusy ? '补码中…' : '增加筹码' }}
                </button>
              </form>
              <p class="meta">
                补码计入账户余额（桌外），客户端「账户」数字即时更新；玩家入座或补码时按房间买入上限带入牌桌。
              </p>
              <div class="row-actions spread">
                <span>
                  无限补码：
                  <strong>{{ drawer.chipWallet?.infiniteRebuy ? '已开启' : '已关闭' }}</strong>
                </span>
                <button
                  type="button"
                  class="ghost"
                  :disabled="infiniteRebuyBusy"
                  @click="setInfiniteRebuy(drawer.user.id, !drawer.chipWallet?.infiniteRebuy)"
                >
                  {{ drawer.chipWallet?.infiniteRebuy ? '关闭无限补码' : '开启无限补码' }}
                </button>
              </div>
            </section>

            <section class="user-chips-panel">
              <h3 class="block-title">登录密码</h3>
              <form class="toolbar" @submit.prevent="resetUserPassword(drawer.user.id)">
                <label class="grow">
                  新密码
                  <input
                    v-model="passwordDraft"
                    type="password"
                    autocomplete="new-password"
                    minlength="8"
                    maxlength="72"
                    placeholder="8–72 位"
                  />
                </label>
                <label class="grow">
                  再输一次
                  <input
                    v-model="passwordDraft2"
                    type="password"
                    autocomplete="new-password"
                    minlength="8"
                    maxlength="72"
                    placeholder="确认新密码"
                  />
                </label>
                <button
                  class="primary toolbar-btn"
                  type="submit"
                  :disabled="passwordBusy || !passwordDraft || !passwordDraft2"
                >
                  {{ passwordBusy ? '修改中…' : '直接修改密码' }}
                </button>
              </form>
              <p class="meta">
                管理员可直接重置该账号密码，无需旧密码。修改后旧会话全部失效，在线玩家会被强制下线，需用新密码重新登录。
              </p>
            </section>

            <div class="row-actions spread">
              <button
                v-if="drawer.user.status === 'active' && drawer.user.role !== 'admin'"
                type="button"
                class="ghost danger-btn"
                @click="setStatus(drawer.user.id, 'disabled')"
              >
                停用账号
              </button>
              <button
                v-else-if="drawer.user.status === 'disabled'"
                type="button"
                class="ghost"
                @click="setStatus(drawer.user.id, 'active')"
              >
                启用账号
              </button>
            </div>

            <h3 class="block-title">主持过的牌桌</h3>
            <div v-if="!drawer.hostedRooms?.length" class="empty small">暂无</div>
            <ul v-else class="mini-list">
              <li
                v-for="r in drawer.hostedRooms"
                :key="r.id"
                class="linkish hand-block"
                @click="openRoomDetail(r.code, { push: true })"
              >
                <div class="hand-head">
                  <strong>{{ r.code }}</strong>
                  <span class="tag-row">
                    <span class="mini-tag soft">{{ modeLabel(r.mode) }}</span>
                    <span class="mini-tag">{{ statusLabel(r.status, r) }}</span>
                  </span>
                </div>
                <div class="meta">更新 {{ formatTime(r.updated_at) }} · 关闭 {{ formatTime(r.closed_at) }}</div>
              </li>
            </ul>

            <h3 class="block-title">历史对局（详细）</h3>
            <div v-if="!drawer.hands?.length" class="empty small">
              暂无记录。新打完的牌局会按账号归档；旧数据可能没有用户关联。
            </div>
            <ul v-else class="mini-list">
              <li
                v-for="hand in drawer.hands"
                :key="hand.id"
                class="linkish hand-block"
                @click="openRoomDetail(hand.room_code, { push: true })"
              >
                <div class="hand-head">
                  <strong>桌 {{ hand.room_code }} · 第 {{ hand.hand_no }} 手</strong>
                  <span class="meta">{{ formatTime(hand.created_at) }}</span>
                </div>
                <div class="meta">
                  原因 <span class="reason">{{ handDetail(hand).winReason }}</span>
                  · 总池 {{ handDetail(hand).potTotal || '—' }}
                </div>
                <p v-if="!handDetail(hand).hasHoleData" class="legacy-note">
                  旧归档未保存手牌/投入
                </p>
                <div class="meta card-meta">
                  公共牌
                  <span v-if="!handDetail(hand).board.length">—</span>
                  <span v-else class="card-row">
                    <span
                      v-for="(card, idx) in handDetail(hand).board"
                      :key="`${hand.id}-ub-${idx}`"
                      class="card-chip"
                      :class="{ red: card.red }"
                    >{{ card.text }}</span>
                  </span>
                </div>
                <div v-for="pot in handDetail(hand).pots" :key="`${hand.id}-up-${pot.index}`" class="pot-row">
                  <div class="meta">
                    底池 {{ pot.amount }}
                    <template v-if="pot.handName"> · {{ pot.handName }}</template>
                    · 胜者 {{ pot.winners.join('、') || '—' }}
                  </div>
                </div>
                <div class="players-block">
                  <div
                    v-for="p in handDetail(hand).players"
                    :key="`${hand.id}-upl-${p.key}`"
                    class="player-row"
                  >
                    <div class="hand-head">
                      <strong>
                        <template v-if="p.seat">{{ p.seat }}号 · </template>{{ p.label }}
                      </strong>
                      <span v-if="p.handName" class="mini-tag">{{ p.handName }}</span>
                    </div>
                    <div class="stat-grid">
                      <div>
                        <span class="k">手牌</span>
                        <span v-if="!p.holes.length" class="muted">未记录</span>
                        <span v-else class="card-row">
                          <span
                            v-for="(card, idx) in p.holes"
                            :key="`${hand.id}-uh-${p.key}-${idx}`"
                            class="card-chip"
                            :class="{ red: card.red }"
                          >{{ card.text }}</span>
                        </span>
                      </div>
                      <div>
                        <span class="k">投入</span>
                        {{ p.total == null ? '未记录' : p.total }}
                      </div>
                      <div>
                        <span class="k">赢得</span>
                        {{ p.won == null ? '未记录' : p.won }}
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            </ul>
          </template>
        </section>
      </div>
    </Teleport>
  </main>
</template>

<style scoped>
.admin {
  position: relative;
  z-index: 0;
  box-sizing: border-box;
  max-width: 960px;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0 auto;
  padding:
    max(20px, calc(env(safe-area-inset-top, 0px) + 14px))
    max(14px, env(safe-area-inset-right, 0px))
    max(40px, calc(env(safe-area-inset-bottom, 0px) + 20px))
    max(16px, env(safe-area-inset-left, 0px));
}

.admin > *:not(.admin-watermark):not(.modal-root) {
  position: relative;
  z-index: 1;
}

.admin-watermark {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
  background-color: var(--bg);
  background-image:
    radial-gradient(ellipse 70% 50% at 50% 18%, rgba(31, 122, 80, 0.16), transparent 62%),
    radial-gradient(ellipse 45% 35% at 88% 82%, rgba(226, 191, 114, 0.07), transparent 55%),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='280' height='280' viewBox='0 0 280 280'%3E%3Cg font-family='Georgia,%20Times%20New%20Roman,%20serif' font-size='56'%3E%3Ctext x='28' y='72' fill='rgba(232,237,240,0.12)'%3E%E2%99%A0%3C/text%3E%3Ctext x='168' y='72' fill='rgba(196,91,91,0.15)'%3E%E2%99%A5%3C/text%3E%3Ctext x='98' y='152' fill='rgba(232,237,240,0.12)'%3E%E2%99%A3%3C/text%3E%3Ctext x='228' y='152' fill='rgba(196,91,91,0.15)'%3E%E2%99%A6%3C/text%3E%3Ctext x='28' y='232' fill='rgba(196,91,91,0.13)'%3E%E2%99%A5%3C/text%3E%3Ctext x='168' y='232' fill='rgba(232,237,240,0.12)'%3E%E2%99%A0%3C/text%3E%3C/g%3E%3C/svg%3E");
  background-size: auto, auto, 280px 280px;
  background-repeat: no-repeat, no-repeat, repeat;
}

.admin.is-login {
  max-width: none;
  padding: 0;
  display: grid;
  place-items: center;
}

.login-screen {
  width: min(420px, calc(100% - 32px));
  padding:
    max(24px, env(safe-area-inset-top, 0px))
    max(16px, env(safe-area-inset-right, 0px))
    max(24px, env(safe-area-inset-bottom, 0px))
    max(16px, env(safe-area-inset-left, 0px));
}

.login-card {
  display: grid;
  gap: 14px;
  padding: 28px 24px 22px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 18px;
  background: rgba(14, 20, 17, 0.82);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.4);
}

.login-lead {
  margin: 0;
  color: var(--text-dim);
  font-size: 14px;
  line-height: 1.55;
}

.back-link,
.back-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-decoration: none;
  color: var(--text-dim);
  border: 1px solid var(--line);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.04);
  transition: color 0.15s ease, border-color 0.15s ease, background 0.15s ease;
}

.back-link {
  margin-top: 4px;
  min-height: 40px;
  font-size: 14px;
}

.back-btn {
  min-height: 36px;
  padding: 6px 14px;
  font-size: 14px;
}

.back-link:hover,
.back-link:visited,
.back-link:active,
.back-btn:hover,
.back-btn:visited,
.back-btn:active {
  color: var(--text);
  border-color: rgba(226, 191, 114, 0.45);
  background: rgba(255, 255, 255, 0.08);
  text-decoration: none;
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
  letter-spacing: 0.14em;
  font-size: 12px;
}

h1 {
  margin: 0;
  font-size: clamp(24px, 5.5vw, 30px);
  line-height: 1.15;
}

h2 {
  margin: 0;
  font-size: 18px;
}

.head-sub,
.hint-line,
.meta {
  margin: 6px 0 0;
  color: var(--text-dim);
  font-size: 13px;
}

.head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
  align-items: center;
}

.banner {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: rgba(0, 0, 0, 0.16);
}

.error {
  color: var(--danger);
}

.ok {
  color: #8fd4ff;
}

.narrow {
  max-width: 440px;
}

.login-card .form-grid {
  margin-top: 4px;
}

.section-head {
  margin-bottom: 14px;
}

.section-head h2 {
  margin: 0 0 4px;
}

.form-grid {
  display: grid;
  gap: 12px;
}

.form-grid label,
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
  min-width: 140px;
}

.toolbar-btn {
  min-height: 40px;
}

input,
.select-wrap select {
  width: 100%;
  box-sizing: border-box;
  min-height: 40px;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--text);
  font-size: 16px;
}

.select-wrap {
  position: relative;
}

.select-wrap::after {
  content: '';
  position: absolute;
  right: 14px;
  top: 50%;
  width: 8px;
  height: 8px;
  border-right: 2px solid var(--text-dim);
  border-bottom: 2px solid var(--text-dim);
  transform: translateY(-65%) rotate(45deg);
  pointer-events: none;
}

.select-wrap select {
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
  padding-right: 36px;
  cursor: pointer;
}

.select-wrap select:focus,
input:focus {
  outline: 2px solid rgba(226, 191, 114, 0.45);
  outline-offset: 1px;
}

.data-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}

.data-row {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.14);
}

.data-row.clickable {
  cursor: pointer;
}

.data-row.clickable:hover,
.data-row.clickable:focus-visible {
  border-color: rgba(226, 191, 114, 0.35);
  background: rgba(255, 255, 255, 0.04);
}

.row-live {
  border-color: rgba(143, 212, 255, 0.28);
  background: rgba(143, 212, 255, 0.06);
}

.data-main {
  min-width: 0;
  flex: 1;
}

.data-title {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
}

.row-actions.spread {
  margin: 8px 0 4px;
}

.chevron {
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.badge {
  display: inline-flex;
  align-items: center;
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

.badge.soft {
  opacity: 0.9;
}

.danger-btn {
  color: var(--danger);
}

.full {
  width: 100%;
  min-height: 40px;
  margin-top: 8px;
}

.empty {
  padding: 28px 12px;
  text-align: center;
  color: var(--text-dim);
  font-size: 14px;
  border: 1px dashed var(--line);
  border-radius: 12px;
}

.empty.small {
  padding: 14px 10px;
  font-size: 13px;
}

.muted {
  color: var(--text-dim);
  font-size: 12px;
}

.live-dot {
  color: #8fd4ff;
}

.off-dot {
  color: var(--danger);
}

.modal-root {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding:
    max(16px, env(safe-area-inset-top, 0px))
    max(16px, env(safe-area-inset-right, 0px))
    max(16px, env(safe-area-inset-bottom, 0px))
    max(16px, env(safe-area-inset-left, 0px));
  background: rgba(0, 0, 0, 0.58);
  overflow: auto;
  -webkit-overflow-scrolling: touch;
}

.modal {
  width: min(560px, 100%);
  max-height: min(820px, calc(100dvh - 32px));
  margin: auto;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
  box-sizing: border-box;
  padding: 18px 16px 20px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 18px;
  background: rgba(14, 20, 17, 0.96);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
}

.modal-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: start;
  margin-bottom: 16px;
}

.modal-head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.detail-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 12px;
}

.user-chips-panel {
  margin: 14px 0;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.18);
}

.user-chips-panel .block-title {
  margin-top: 0;
}

.user-chips-panel .toolbar {
  align-items: end;
}

.detail-grid > div {
  padding: 10px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: rgba(0, 0, 0, 0.18);
  font-size: 13px;
}

.k {
  display: block;
  margin-bottom: 4px;
  color: var(--text-dim);
  font-size: 11px;
}

.card-row {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.card-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2.1em;
  padding: 2px 7px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.06);
  color: #f2f4ef;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.card-chip.red {
  color: #ff7b7b;
  border-color: rgba(255, 123, 123, 0.35);
}

.card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.hand-block {
  padding: 10px 12px !important;
}

.hand-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 4px;
}

.tag-row {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
}

.mini-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text);
  font-size: 11px;
}

.mini-tag.soft {
  color: var(--text-dim);
}

.mini-tag.ok {
  color: #8dffb0;
  border-color: rgba(141, 255, 176, 0.35);
}

.reason {
  color: var(--gold);
  font-weight: 700;
}

.pot-row,
.player-row {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed rgba(255, 255, 255, 0.1);
}

.players-block {
  margin-top: 6px;
}

.block-sub {
  margin: 10px 0 4px;
  color: var(--gold);
  font-size: 12px;
  font-weight: 700;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 8px;
  margin-top: 8px;
}

.stat-grid > div {
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: rgba(0, 0, 0, 0.22);
  font-size: 13px;
  color: var(--text);
}

.legacy-note {
  margin: 6px 0 0;
  color: #ffcc80;
  font-size: 12px;
}

.id-chip {
  font-size: 11px;
  word-break: break-all;
}

.block-title {
  margin: 18px 0 8px;
  font-size: 14px;
  color: var(--gold);
}

.mini-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}

.mini-list li {
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: rgba(0, 0, 0, 0.16);
  font-size: 13px;
}

.mini-list .meta {
  margin-top: 4px;
}

.linkish-btn {
  display: inline;
  min-height: 0;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--gold);
  text-decoration: underline;
  cursor: pointer;
}

.linkish {
  cursor: pointer;
}

.linkish:hover {
  border-color: rgba(226, 191, 114, 0.4);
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

  .toolbar-btn,
  .row-actions {
    width: 100%;
  }

  .data-row {
    flex-direction: column;
    align-items: stretch;
  }

  .detail-grid {
    grid-template-columns: 1fr;
  }

  .modal {
    width: 100%;
    max-height: calc(100dvh - 24px);
    border-radius: 16px;
  }
}
</style>
