import { randomInt, randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { PRESET_AVATARS, isPresetId } from '../shared/avatars.js'
import { HIDDEN_CARD, normalizeDeckMode, SEAT_COUNT } from '../shared/cards.js'
import {
  DEFAULT_PLAQUE_VALUE,
  clampPlaques,
  formatChipValue,
  looseChipValue,
  normalizePlaqueValue,
} from '../shared/chips.js'
import {
  DEFAULT_CONFIG,
  GameError,
  HAND_PACE,
  estimateShowdownTourMs,
  normalizeShowdownPace,
  act,
  clearStreetLinger,
  continueAfterStreetLinger,
  emptyHand,
  forceFold,
  isHandLive,
  isStreetLingering,
  legalActions,
  buildPots,
  potTotal,
  startHand,
  timeoutAction,
} from './holdem.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_PEEK_ANIM, holeLookUntilMs } from '../shared/holeAnimBudget.js'
import { splitIntegerPot } from '../shared/potSplit.js'
import { authFromToken, listRecentSessionPresence } from './auth/users.js'
import { getRoomSecuritySettings, ROOM_SECURITY_DEFAULTS } from './auth/settings.js'
import { bearerToken } from './http/util.js'
import { BOT_STYLES, chooseBotAction, pickBotNickname } from './bot.js'
import { closeRoomByCode, insertHandRecord, upsertLiveRoom } from './db/roomsRepo.js'
import {
  addAccountChipBalance,
  grantAccountRebuy,
  getAccountChipBalance,
  getAccountChipWallet,
  setAccountChipBalance,
} from './db/chipsRepo.js'
import { createStore, recordHand, restoreRoom } from './persist.js'
import { emptyStats, noteHandResult, statsView } from '../shared/stats.js'

const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000
/** How long bots wait before acting — UI still shows the full shot clock. */
const BOT_THINK_MS = { min: HAND_PACE.botThinkMinMs, max: HAND_PACE.botThinkMaxMs }
/** Idle gap between hands when not coming off a showdown tour. */
const NEXT_HAND_MS = { idle: HAND_PACE.betweenHandsMs }
/** Let players register a fold win and its chip payout before the next deal starts. */
const FOLD_RESULT_HOLD_MS = 3200
const AWAY_ACTION_MS = HAND_PACE.awayActMs
const HEARTBEAT_MS = 30 * 1000
/** 语音心跳超时：客户端每 8 秒上报一次，连续约 7 次没上报才判掉麦。 */
const VOICE_TIMEOUT_MS = 60 * 1000
const VOICE_SWEEP_MS = 15 * 1000

/**
 * 运维可配的 TURN/STUN 列表，随 `hello` 下发给客户端。
 * - ICE_SERVERS：完整 JSON（RTCIceServer[]），优先；
 * - TURN_URL / TURN_USERNAME / TURN_PASSWORD：快速配一个 TURN（多个地址用逗号分隔）。
 * 对称 NAT / 移动网络下只有 STUN 时容易连不上，补 TURN 最有效。
 */
const VOICE_ICE_SERVERS = (() => {
  const servers = []
  const raw = String(process.env.ICE_SERVERS || '').trim()
  if (raw) {
    try {
      const list = JSON.parse(raw)
      if (Array.isArray(list)) servers.push(...list.filter((item) => item?.urls))
    } catch (error) {
      console.error('[dzpk] ICE_SERVERS 不是合法 JSON，已忽略', error)
    }
  }
  const urls = String(process.env.TURN_URL || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  if (urls.length) {
    servers.push({
      urls,
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_PASSWORD || '',
    })
  }
  return servers
})()
const NAME_MAX_LENGTH = 12
const MAX_WS_MESSAGE_HARD_KB = 256
/** 房间聊天：保留最近多少条、单条最长多少字、同一人最短发言间隔。 */
const CHAT_KEEP = 80
const CHAT_MAX_LENGTH = 160
const CHAT_MIN_INTERVAL_MS = 500

/**
 * Client HUD tour beat counts — mirrors PokerScene.collectShowdownStops:
 * each chip-winner = 1 interact stop; remaining open hands = 1 rest stop.
 * @returns {{ interact: number, rest: number }}
 */
function showdownTourBeatCounts(room) {
  const hand = room.hand
  if (!hand || hand.stage !== 'showdown' || hand.result?.byFold) {
    return { interact: 0, rest: 0 }
  }
  const openIds = []
  for (const [playerId, state] of hand.players) {
    if (state.folded) continue
    const cards = hand.holes.get(playerId) ?? []
    if (cards.length >= 2) openIds.push(playerId)
  }
  if (!openIds.length) return { interact: 0, rest: 0 }
  const winnerIds = new Set()
  for (const pot of hand.result?.pots ?? []) {
    for (const w of pot.winners ?? []) {
      if (w != null) winnerIds.add(typeof w === 'object' ? w.playerId ?? w.seat : w)
    }
  }
  const paid = openIds.filter((id) => winnerIds.has(id)).length
  const restPlayers = openIds.length - paid
  if (paid > 0) {
    return { interact: paid, rest: restPlayers > 0 ? 1 : 0 }
  }
  // No winner tags — client falls back to one interact beat per open hand.
  return { interact: openIds.length, rest: 0 }
}

/** Follow the client tour duration; only retain a short sync cushion. */
function showdownNextHandDelay(room) {
  if (room.hand?.result?.byFold) return FOLD_RESULT_HOLD_MS
  const { interact, rest } = showdownTourBeatCounts(room)
  const tourMs =
    interact + rest > 0
      ? estimateShowdownTourMs(interact, rest, room.config?.showdownPace)
      : 0
  return tourMs
}

function loadPeekAnimFromLab() {
  try {
    const file = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../src/three/poseLab/saved-hole-poses.json',
    )
    const peekAnim = JSON.parse(readFileSync(file, 'utf8')).peekAnim
    return peekAnim && typeof peekAnim === 'object' ? { ...DEFAULT_PEEK_ANIM, ...peekAnim } : DEFAULT_PEEK_ANIM
  } catch {
    return DEFAULT_PEEK_ANIM
  }
}

const PEEK_ANIM = loadPeekAnimFromLab()

class RoomError extends Error {}

const isUserError = (error) => error instanceof RoomError || error instanceof GameError

function cleanName(value) {
  const name = String(value ?? '').trim().slice(0, NAME_MAX_LENGTH)
  return name || '玩家'
}

function emptyAvatar() {
  return { characterId: null }
}

function send(socket, message) {
  if (socket && socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
}

export function createRoomHub({ getShareUrls = () => [] } = {}) {
  const rooms = new Map()
  const adminSockets = new Set()
  let adminNotifyTimer = null
  const store = createStore()
  store.attach(rooms)
  let securitySettings = { ...ROOM_SECURITY_DEFAULTS }
  const walletSyncs = new Map()
  const accountJoinLocks = new Map()
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_MESSAGE_HARD_KB * 1024 })
  const securityReady = getRoomSecuritySettings()
    .then((settings) => updateSecuritySettings(settings))
    .catch((error) => console.error('[dzpk] load room security settings', error))

  function updateSecuritySettings(settings = {}) {
    const bounded = (value, fallback, min, max) => {
      const number = Number(value)
      return Number.isInteger(number) ? Math.min(max, Math.max(min, number)) : fallback
    }
    securitySettings = {
      maxGuestBots: bounded(settings.maxGuestBots, ROOM_SECURITY_DEFAULTS.maxGuestBots, 0, 8),
      maxOpenRooms: bounded(settings.maxOpenRooms, ROOM_SECURITY_DEFAULTS.maxOpenRooms, 1, 100),
      maxWsMessageKb: bounded(
        settings.maxWsMessageKb,
        ROOM_SECURITY_DEFAULTS.maxWsMessageKb,
        32,
        MAX_WS_MESSAGE_HARD_KB,
      ),
      dailyRebuyCap: bounded(
        settings.dailyRebuyCap,
        ROOM_SECURITY_DEFAULTS.dailyRebuyCap,
        0,
        100_000_000,
      ),
    }
    // The WebSocket parser retains a fixed hard cap (256 KB); the per-message
    // check above applies the admin-selected limit immediately to all sockets.
    return { ...securitySettings }
  }
  function queueAccountWallet(userId, balance) {
    if (!userId) return Promise.resolve()
    const nextBalance = Math.max(0, Math.floor(Number(balance) || 0))
    const previous = walletSyncs.get(userId) || Promise.resolve()
    const next = previous
      .catch(() => {})
      .then(() => setAccountChipBalance(userId, nextBalance))
    walletSyncs.set(userId, next)
    const cleanup = () => {
      if (walletSyncs.get(userId) === next) walletSyncs.delete(userId)
    }
    void next.then(cleanup, cleanup)
    return next
  }

  /**
   * 账户口径 = 桌上筹码 + 桌外余额 + 本手还没弃牌的下注。
   * 下注离桌进池时不算「输掉」，否则账户会在一手牌中途莫名变小；
   * 弃牌后那部分立刻算损失，账户随之下降。
   */
  function liveCommitted(room, playerId) {
    const hand = room?.hand
    if (!hand || !isHandLive(hand)) return 0
    const state = hand.players.get(playerId)
    if (!state || state.folded) return 0
    return Math.max(0, Math.floor(Number(state.total) || 0))
  }

  function playerAccountChips(room, player) {
    return (
      (Number(player.stack) || 0) +
      (Number(player.walletReserve) || 0) +
      liveCommitted(room, player.id)
    )
  }

  function syncPlayerWallet(player, room) {
    if (!player?.userId || player.bot || player.practice) return Promise.resolve()
    const resolved = room || roomByPlayerId(player.id)
    return queueAccountWallet(
      player.userId,
      resolved
        ? playerAccountChips(resolved, player)
        : (Number(player.stack) || 0) + (Number(player.walletReserve) || 0),
    )
  }

  function roomByPlayerId(playerId) {
    for (const room of rooms.values()) {
      if (room.players.has(playerId)) return room
    }
    return null
  }

  function syncRoomWallets(room) {
    for (const player of room.players.values()) {
      void syncPlayerWallet(player, room).catch((error) => {
        console.error('[dzpk] account chip sync failed', error)
      })
    }
  }

  async function flushAccountWallet(userId) {
    await walletSyncs.get(userId)?.catch(() => {})
  }

  /** Push the latest account balance to a lobby/presence socket (if any). */
  function notifyWallet(userId, balance, delta = 0) {
    if (!userId) return
    const row = presenceByUser.get(userId)
    if (!row?.socket) return
    send(row.socket, {
      type: 'wallet',
      balance: Math.max(0, Math.floor(Number(balance) || 0)),
      delta: Math.floor(Number(delta) || 0),
    })
  }

  async function grantAccountChips(userId, amount) {
    const chips = Math.floor(Number(amount))
    if (!Number.isSafeInteger(chips) || chips <= 0 || chips > 1_000_000_000) {
      throw new RoomError('补码数量需为 1–1,000,000,000 的整数')
    }
    return withAccountJoinLock(userId, async () => {
      const active = [...rooms.values()]
        .map((room) => ({
          room,
          player: [...room.players.values()].find((candidate) => candidate.userId === userId && !candidate.bot),
        }))
        // 人机练习房不挂账户，补码直接记进账户余额即可。
        .find((entry) => entry.player && entry.room.mode !== 'bots')
      if (!active) {
        await flushAccountWallet(userId)
        const balance = await addAccountChipBalance(userId, chips)
        notifyWallet(userId, balance, chips)
        return { balance, activeRoom: null }
      }
      const target = active.player
      // 账户筹码只记到账户（桌外余额），不直接撑大桌上筹码，保持买入上限公平；
      // 客户端「账户」数字会随广播即时变化，入座/补码时再按买入上限带入。
      target.walletReserve = Math.max(0, Math.floor(Number(target.walletReserve) || 0)) + chips
      syncPlayerPlaques(target, active.room)
      await syncPlayerWallet(target, active.room)
      store.schedule()
      broadcast(active.room)
      const balance = (Number(target.stack) || 0) + (Number(target.walletReserve) || 0)
      notifyWallet(userId, balance, chips)
      return { balance, activeRoom: active.room.code }
    })
  }

  async function withAccountJoinLock(userId, action) {
    const previous = accountJoinLocks.get(userId) || Promise.resolve()
    let release
    const barrier = new Promise((resolve) => {
      release = resolve
    })
    const current = previous.catch(() => {}).then(() => barrier)
    accountJoinLocks.set(userId, current)
    await previous.catch(() => {})
    try {
      return await action()
    } finally {
      release()
      if (accountJoinLocks.get(userId) === current) accountJoinLocks.delete(userId)
    }
  }

  async function recoverPendingRebuys() {
    for (const room of rooms.values()) {
      for (const player of room.players.values()) {
        const pending = player.pendingRebuy
        if (!pending || !player.userId || player.bot) continue
        const granted = await grantAccountRebuy(
          player.userId,
          pending.key,
          pending.requested,
          pending.cap,
        )
        if (granted > 0) {
          player.stack += granted
          player.rebuySeq = Math.max(Number(player.rebuySeq) || 0, Number(pending.seq) || 0)
          syncPlayerPlaques(player, room)
        }
        player.pendingRebuy = null
        store.schedule()
      }
    }
  }

  const roomsReady = store.load().then(async (saved) => {
    for (const snapshot of saved) {
      if (!snapshot?.code || rooms.has(snapshot.code)) continue
      const room = restoreRoom(snapshot)
      for (const player of room.players.values()) {
        player.practice = room.mode === 'bots'
      }
      rooms.set(snapshot.code, room)
      syncRoomDb(room)
    }
    await securityReady
    await recoverPendingRebuys()
    for (const room of rooms.values()) syncRoomWallets(room)
    if (saved.length) console.log(`[dzpk] restored ${rooms.size} room(s)`)
    scheduleAdminNotify()
  }).catch((error) => console.error('[dzpk] restore rooms', error))
  const ready = Promise.all([securityReady, roomsReady])
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.isAlive === false) {
        socket.terminate()
        continue
      }
      socket.isAlive = false
      socket.ping()
    }
  }, HEARTBEAT_MS)
  const voiceSweep = setInterval(() => sweepVoiceHeartbeats(Date.now()), VOICE_SWEEP_MS)

  /** userId → { userId, name, socket, at } — logged-in clients (lobby/table). */
  const presenceByUser = new Map()

  function clearPresenceSocket(socket) {
    const userId = socket.presenceUserId
    if (!userId) return
    const row = presenceByUser.get(userId)
    if (row?.socket === socket) {
      presenceByUser.delete(userId)
      scheduleAdminNotify()
    }
    socket.presenceUserId = null
  }

  function setPresence(socket, account) {
    const user = account?.user
    if (!user?.id) {
      clearPresenceSocket(socket)
      return null
    }
    const prev = presenceByUser.get(user.id)
    if (prev?.socket && prev.socket !== socket && prev.socket.readyState === prev.socket.OPEN) {
      // Newer tab wins; drop the older presence binding.
      prev.socket.presenceUserId = null
    }
    socket.presenceUserId = user.id
    presenceByUser.set(user.id, {
      userId: user.id,
      name: user.displayName || user.username || '用户',
      socket,
      at: Date.now(),
    })
    scheduleAdminNotify()
    return presenceByUser.get(user.id)
  }

  wss.on('connection', (socket, request) => {
    let session = null
    socket.isAlive = true
    socket.cookieToken = request?.headers ? bearerToken(request) : ''
    socket.adminWatch = false
    socket.adminRoomCode = null
    socket.presenceUserId = null
    socket.on('pong', () => {
      socket.isAlive = true
    })

    send(socket, { type: 'hello', shareUrls: getShareUrls(request), iceServers: VOICE_ICE_SERVERS })

    // Run one message at a time. Overlapping presence + join was wiping session:
    // presence started with session=null and finished after join, writing null back.
    let inbound = Promise.resolve()
    let pendingMessages = 0
    let messageWindowStartedAt = Date.now()
    let messageWindowCount = 0
    socket.on('message', (raw) => {
      const now = Date.now()
      if (now - messageWindowStartedAt >= 10_000) {
        messageWindowStartedAt = now
        messageWindowCount = 0
      }
      messageWindowCount += 1
      if (messageWindowCount > 120) {
        socket.close(1008, 'message rate too high')
        return
      }
      const size = Buffer.isBuffer(raw) ? raw.byteLength : Buffer.byteLength(raw.toString())
      if (size > securitySettings.maxWsMessageKb * 1024) {
        socket.close(1009, 'message too large')
        return
      }
      if (pendingMessages >= 64) {
        socket.close(1008, 'message rate too high')
        return
      }
      let message
      try {
        message = JSON.parse(raw.toString())
      } catch {
        return
      }
      if (!message || typeof message !== 'object' || Array.isArray(message)) return
      pendingMessages += 1
      inbound = inbound
        .then(async () => {
          if (socket.readyState !== socket.OPEN) return
          const next = await handleMessage(socket, session, message)
          // undefined = leave session as-is (presence / admin pings).
          if (next !== undefined) session = next
        })
        .catch((error) => {
          if (!isUserError(error)) console.error('[dzpk]', error)
          send(socket, {
            type: 'error',
            message: isUserError(error) ? error.message : '服务器出错了',
          })
        })
        .finally(() => {
          pendingMessages = Math.max(0, pendingMessages - 1)
        })
    })

    socket.on('close', () => {
      adminSockets.delete(socket)
      socket.adminWatch = false
      socket.adminRoomCode = null
      clearPresenceSocket(socket)
      if (session) disconnect(session.room, session.player, socket)
    })
  })

  function onlineCountOf(rows) {
    return rows.filter((u) => u.status === 'playing' || u.status === 'online').length
  }

  async function buildAdminOnlineUsers() {
    const byUser = new Map(listOnlineUsers().map((u) => [u.userId, u]))
    try {
      const recent = await listRecentSessionPresence({ withinSeconds: 120 })
      for (const row of recent) {
        if (!row?.userId || byUser.has(row.userId)) continue
        byUser.set(row.userId, row)
      }
    } catch (error) {
      console.error('[dzpk] session presence merge', error)
    }
    const rank = { playing: 0, online: 1, away: 2 }
    return [...byUser.values()].sort((a, b) => {
      const ra = rank[a.status] ?? 9
      const rb = rank[b.status] ?? 9
      if (ra !== rb) return ra - rb
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh')
    })
  }

  async function sendAdminSnapshot(socket) {
    const live = listLiveRooms()
    const onlineUsers = await buildAdminOnlineUsers()
    send(socket, {
      type: 'adminUpdate',
      rooms: live,
      liveCount: live.length,
      onlineUsers,
      onlineUserCount: onlineCountOf(onlineUsers),
      at: Date.now(),
    })
    if (socket.adminRoomCode) {
      send(socket, {
        type: 'adminRoom',
        code: socket.adminRoomCode,
        room: getLiveRoomDetail(socket.adminRoomCode),
        at: Date.now(),
      })
    }
  }

  function flushAdminNotify() {
    adminNotifyTimer = null
    if (!adminSockets.size) return
    buildAdminOnlineUsers()
      .then((onlineUsers) => {
        const live = listLiveRooms()
        const payload = {
          type: 'adminUpdate',
          rooms: live,
          liveCount: live.length,
          onlineUsers,
          onlineUserCount: onlineCountOf(onlineUsers),
          at: Date.now(),
        }
        for (const socket of [...adminSockets]) {
          if (socket.readyState !== socket.OPEN) {
            adminSockets.delete(socket)
            continue
          }
          send(socket, payload)
          if (socket.adminRoomCode) {
            send(socket, {
              type: 'adminRoom',
              code: socket.adminRoomCode,
              room: getLiveRoomDetail(socket.adminRoomCode),
              at: Date.now(),
            })
          }
        }
      })
      .catch((error) => console.error('[dzpk] admin notify', error))
  }

  /**
   * Kick previous device sockets when the same account logs in elsewhere.
   * Keep the table seat so the new session can reclaim the same hand/room;
   * only detach the old socket (do not leave/stand mid-hand).
   */
  function kickUserConnections(userId, { reason = '账号在其他地方登录了' } = {}) {
    if (!userId) return
    const row = presenceByUser.get(userId)
    if (row?.socket) {
      try {
        send(row.socket, { type: 'sessionReplaced', reason })
      } catch {
        // ignore
      }
      try {
        row.socket.close(4002, 'session replaced')
      } catch {
        // ignore
      }
      clearPresenceSocket(row.socket)
    }
    for (const room of rooms.values()) {
      for (const player of [...room.players.values()]) {
        if (player.userId !== userId || player.bot) continue
        const sock = player.socket
        if (sock) {
          try {
            send(sock, { type: 'sessionReplaced', reason })
          } catch {
            // ignore
          }
        }
        markHumanOffline(room, player, sock)
      }
    }
    scheduleAdminNotify()
  }

  /**
   * Drop a human's socket but keep their room identity.
   * Live hand: keep the seat until the hand ends (flushOfflineHumans).
   * Between hands: stand immediately so the seat is free; player shell stays for reclaim.
   */
  function markHumanOffline(room, player, socket = null) {
    if (!player || player.bot) return
    const sock = socket || player.socket
    // Clear before close so the socket `close` handler does not treat this as a normal disconnect.
    player.socket = null
    player.connected = false
    if (sock) {
      try {
        sock.close(4002, 'session replaced')
      } catch {
        // ignore
      }
    }
    if (isHandLive(room.hand)) {
      if (room.hand.toAct === player.seat) {
        room.turnSeq++
        scheduleTurn(room)
      }
      trySkipShowdownWait(room)
    } else if (player.seat != null) {
      stand(room, player)
    }
    broadcast(room)
    if (!hasConnectedHuman(room)) {
      clearTimeout(room.cleanupTimer)
      room.cleanupTimer = setTimeout(() => {
        rooms.delete(room.code)
        syncRoomDb(room, 'closed')
        closeRoomByCode(room.code).catch((error) => console.error('[dzpk] ttl close db', error))
        store.schedule()
        scheduleAdminNotify()
      }, EMPTY_ROOM_TTL_MS)
    }
    scheduleAdminNotify()
  }

  function scheduleAdminNotify() {
    if (!adminSockets.size) return
    if (adminNotifyTimer) return
    adminNotifyTimer = setTimeout(flushAdminNotify, 120)
  }

  async function handleMessage(socket, session, message) {
    await ready
    if (message.type === 'presence') {
      const account = await authFromToken(message.token || socket.cookieToken || '')
      if (!account?.user) {
        clearPresenceSocket(socket)
        send(socket, { type: 'presence', ok: false })
        return undefined
      }
      setPresence(socket, account)
      send(socket, {
        type: 'presence',
        ok: true,
        activeRoom: findActiveRoomForUser(account.user.id),
      })
      // 一上线就把账户余额推给大厅，首页不必等 20s 轮询。
      try {
        const wallet = await getAccountChipWallet(account.user.id)
        send(socket, { type: 'wallet', balance: wallet.balance, delta: 0 })
      } catch (error) {
        console.error('[dzpk] presence wallet push failed', error)
      }
      return undefined
    }

    if (message.type === 'presenceClear') {
      clearPresenceSocket(socket)
      return undefined
    }

    if (message.type === 'adminWatch') {
      const account = await authFromToken(message.token || socket.cookieToken || '')
      if (account?.user?.role !== 'admin') {
        throw new RoomError('需要管理员权限')
      }
      socket.adminWatch = true
      adminSockets.add(socket)
      // Admin page counts as logged-in presence too.
      setPresence(socket, account)
      sendAdminSnapshot(socket)
      return undefined
    }

    if (message.type === 'adminUnwatch') {
      adminSockets.delete(socket)
      socket.adminWatch = false
      socket.adminRoomCode = null
      clearPresenceSocket(socket)
      return undefined
    }

    if (message.type === 'adminWatchRoom') {
      if (!socket.adminWatch) throw new RoomError('请先订阅后台推送')
      const code = String(message.code || '')
      socket.adminRoomCode = /^\d{6}$/.test(code) ? code : null
      send(socket, {
        type: 'adminRoom',
        code: socket.adminRoomCode,
        room: socket.adminRoomCode ? getLiveRoomDetail(socket.adminRoomCode) : null,
        at: Date.now(),
      })
      return undefined
    }

    if (message.type === 'create' || message.type === 'join') {
      const account = await authFromToken(message.token || socket.cookieToken || '')
      const mode = message.mode === 'bots' ? 'bots' : 'human'

      let room
      if (message.type === 'create') {
        if (rooms.size >= securitySettings.maxOpenRooms) {
          throw new RoomError(`当前开放牌桌已达上限（${securitySettings.maxOpenRooms} 桌）`)
        }
        if (mode === 'human' && !account?.user) {
          throw new RoomError('需要邀请码注册并登录后，才能创建真人牌局')
        }
        room = createRoom({
          mode,
          hostUserId: account?.user?.id || null,
          title: mode === 'bots' ? '人机练习房' : cleanName(message.title || ''),
        })
        if (mode === 'bots') {
          const initialBots = account?.user ? 5 : securitySettings.maxGuestBots
          for (let i = 0; i < initialBots; i++) {
            try {
              addBot(room)
            } catch {
              break
            }
          }
        }
      } else {
        room = rooms.get(String(message.code ?? ''))
        if (!room) throw new RoomError('没有这个牌桌编号')
        if (room.mode === 'human' && !account?.user) {
          throw new RoomError('登录后才能加入真人牌局；游客只能进人机房')
        }
      }

      const join = async () => {
        if (account?.user?.id && hasUnsettledAllIn(account.user.id, room)) {
          throw new RoomError('当前牌局正在结算，请稍后再进入其他牌桌')
        }
        if (session && session.room !== room) leave(session.room, session.player)
        if (account?.user?.id) await releaseUserFromOtherRooms(account.user.id, room, socket)
        await flushAccountWallet(account?.user?.id)
        return attachPlayer(room, socket, message, account)
      }
      const player = account?.user?.id
        ? await withAccountJoinLock(account.user.id, join)
        : await join()
      if (account?.user) setPresence(socket, account)
      send(socket, {
        type: 'joined',
        code: room.code,
        playerId: player.id,
        mode: room.mode,
        userId: player.userId || null,
      })
      // 聊天历史单独推一次，不塞进每次动作都要发的 state。
      if (room.chat?.length) send(socket, { type: 'chatHistory', messages: room.chat })
      broadcast(room)
      return { room, player }
    }

    if (!session) throw new RoomError('请先进入牌桌')
    const { room, player } = session

    switch (message.type) {
      case 'voiceJoin': {
        if (player.bot) return session
        player.voiceOn = true
        player.voiceAt = Date.now()
        send(socket, { type: 'voiceRoster', peers: voiceRosterFor(room, player) })
        // 重连后也广播一次，让对方重新发起协商，尽快恢复通话。
        broadcastVoicePeer(room, player, true)
        return session
      }
      case 'voicePing': {
        if (player.bot) return session
        player.voiceAt = Date.now()
        // 心跳回包顺带带上当前麦上名单，客户端据此自愈（漏掉的补连、已走的断开）。
        send(socket, {
          type: 'voicePong',
          self: Boolean(player.voiceOn),
          peers: player.voiceOn ? voiceRosterFor(room, player) : [],
        })
        return session
      }
      case 'voiceLeave':
        setVoiceActive(room, player, false)
        return session
      case 'voiceSignal': {
        const peerId = String(message.peerId || '')
        const peer = room.players.get(peerId)
        const signal = message.signal
        if (!player.voiceOn || !peer?.voiceOn || !peer.connected || !peer.socket) return session
        if (!isValidVoiceSignal(signal)) throw new RoomError('语音连接信令无效')
        send(peer.socket, { type: 'voiceSignal', peerId: player.id, signal })
        return session
      }
      case 'sit':
        sit(room, player, message.seat, message.characterId)
        break
      case 'chooseCharacter':
        chooseCharacter(room, player, message.characterId)
        break
      case 'stand':
        stand(room, player)
        break
      case 'startHand':
        requireControl(room, player)
        dealNow(room)
        break
      case 'addBot':
        requireControl(room, player, '添加电脑对手')
        if (
          room.mode === 'bots' &&
          !player.userId &&
          [...room.players.values()].filter((candidate) => candidate.bot).length >=
            securitySettings.maxGuestBots
        ) {
          throw new RoomError(`访客人机房最多添加 ${securitySettings.maxGuestBots} 个电脑玩家`)
        }
        addBot(room, message.seat, message.style)
        break
      case 'removeBot':
        requireControl(room, player, '移除电脑对手')
        removeBot(room, message.playerId)
        return session
      case 'kick':
        requireControl(room, player, '踢人')
        kickPlayer(room, message.playerId, player)
        break
      case 'setConfig':
        requireControl(room, player, '修改设置')
        setConfig(room, message.config)
        break
      case 'setRoomHidden':
        requireControl(room, player, '修改大厅可见性')
        room.publicHidden = Boolean(message.hidden)
        store.schedule()
        break
      case 'setAutoDeal':
        requireControl(room, player, '修改发牌')
        room.config.autoDeal = Boolean(message.on)
        if (room.config.autoDeal) scheduleNextHand(room)
        else clearNextHandWait(room)
        break
      case 'setAutoReady':
        requireControl(room, player, '修改准备方式')
        room.config.autoReady = Boolean(message.on)
        // Switching to auto while stuck on manual wait: deal right away.
        if (room.config.autoReady && room.nextHandWaiting) {
          try {
            if (!isHandLive(room.hand) && playersReady(room) >= 2) {
              dealNow(room)
              scheduleTurn(room)
            } else {
              room.nextHandWaiting = false
            }
          } catch (error) {
            if (!isUserError(error)) console.error('[dzpk] auto ready switch', error)
          }
        }
        break
      case 'act':
        act(room, player.id, message.action)
        // Only burn bank time after an on-turn action succeeds.
        consumeTimeBank(room, player.id)
        room.reconnectRestoreUsed = false
        room.turnSeq++
        break
      case 'rebuy':
        await rebuy(room, player)
        break
      case 'secureChips':
        await secureChips(room, player)
        break
      case 'exchangePlaques':
        exchangePlaques(room, player, message.count)
        break
      case 'readyNextHand':
        readyNextHand(room, player)
        broadcast(room)
        return session
      case 'chipPlay':
        // Flourish-only: broadcast to peers, no table-state rewrite.
        chipPlay(room, player, message)
        return session
      case 'chat': {
        // 聊天不进 state 广播（state 每个动作都推一次），只单独广播这一条。
        pushChat(room, player, message.text)
        return session
      }
      case 'leave':
        await leave(room, player)
        return null
      default:
        throw new RoomError('未知操作')
    }

    scheduleTurn(room)
    scheduleNextHand(room)
    broadcast(room)
    return session
  }

  /** One row or two. Assigned once per player and kept until the next tidy. */
  function ensureRailLayout(player) {
    if (player.railRows === 1 || player.railRows === 2) {
      player.railSalt = Math.max(1, Math.floor(Number(player.railSalt) || 1))
      return player
    }
    player.railRows = Math.random() < 0.5 ? 1 : 2
    player.railSalt = 1 + Math.floor(Math.random() * 90000)
    store.schedule()
    return player
  }

  /** Seat flourish (shuffle / tidy) — peers play the same local animation. */
  function chipPlay(room, player, message) {
    if (player.seat === null) throw new RoomError('入座后才能玩弄筹码')
    const action = message.action === 'tidy' ? 'tidy' : 'shuffle'
    ensureRailLayout(player)
    if (action === 'tidy') {
      const rows = Number(message.rows) === 1 ? 1 : 2
      const salt = Math.max(1, Math.floor(Number(message.layoutSalt) || 0) || 1 + Math.floor(Math.random() * 90000))
      player.railRows = rows
      player.railSalt = salt
      store.schedule()
    }
    const payload = {
      type: 'chipPlay',
      seat: player.seat,
      playerId: player.id,
      action,
      reverse: Boolean(message.reverse),
      rows: player.railRows === 1 ? 1 : 2,
      layoutSalt: Math.max(1, Math.floor(Number(player.railSalt) || 1)),
    }
    for (const other of room.players.values()) send(other.socket, payload)
  }

  function playersReady(room) {
    return room.seats.filter((id) => id && room.players.get(id)?.stack > 0).length
  }

  function clearNextHandWait(room) {
    clearTimeout(room.nextHandTimer)
    room.nextHandTimer = null
    room.nextHandAt = null
    room.nextHandWaiting = false
    room.nextHandReady = new Set()
  }

  function isAutoReady(room) {
    return room.config?.autoReady !== false
  }

  /** Seated humans who must ready before the next hand (manual mode / early skip). */
  function humansWaitingNext(room) {
    return room.seats.filter((id) => {
      if (!id) return false
      const player = room.players.get(id)
      return Boolean(player && !player.bot && player.connected && player.seat != null)
    })
  }

  function dealNow(room) {
    clearNextHandWait(room)
    room.reconnectRestoreUsed = false
    if (room.pendingConfig) {
      room.config = { ...room.config, ...room.pendingConfig }
      room.pendingConfig = null
      for (const player of room.players.values()) syncPlayerPlaques(player, room)
    }
    topUpBots(room)
    startHand(room, (size) => randomInt(size))
    // Hold shot clock until client hole deal + 咪牌 finish.
    room.hand.lookUntil = Date.now() + holeLookUntilMs(room.hand.dealOrder?.length, PEEK_ANIM)
  }

  /** Auto-deal once two stacks are seated; after showdown wait a beat so the result can be read. */
  function scheduleNextHand(room) {
    flushPendingLeaves(room)
    clearNextHandWait(room)
    if (!room.config.autoDeal || isHandLive(room.hand) || playersReady(room) < 2) return
    // Street linger still showing final bets / hiding new board — wait for scheduleTurn.
    if (isStreetLingering(room.hand)) return

    const showdownWait = room.hand.stage === 'showdown'
    const delay = showdownWait ? showdownNextHandDelay(room) : NEXT_HAND_MS.idle
    room.nextHandAt = Date.now() + delay
    room.nextHandWaiting = false
    if (showdownWait) room.nextHandReady = new Set()
    room.nextHandTimer = setTimeout(() => {
      room.nextHandTimer = null
      room.nextHandAt = null
      if (!room.config.autoDeal || isHandLive(room.hand) || playersReady(room) < 2) {
        room.nextHandReady = new Set()
        room.nextHandWaiting = false
        broadcast(room)
        return
      }
      // Manual ready only matters when a seated human must press ready.
      // All-AI tables (spectators only) always auto-deal — ignore audience ready.
      const needHumans = showdownWait && !isAutoReady(room) && humansWaitingNext(room).length > 0
      if (needHumans) {
        room.nextHandWaiting = true
        if (trySkipShowdownWait(room)) {
          broadcast(room)
          return
        }
        broadcast(room)
        return
      }
      room.nextHandReady = new Set()
      room.nextHandWaiting = false
      try {
        dealNow(room)
        scheduleTurn(room)
        broadcast(room)
      } catch (error) {
        if (!isUserError(error)) console.error('[dzpk] auto deal', error)
        broadcast(room)
      }
    }, delay)
  }

  /** If every seated connected human is ready, deal the next hand. */
  function trySkipShowdownWait(room) {
    if (room.hand.stage !== 'showdown') return false
    if (!room.nextHandAt && !room.nextHandWaiting) return false
    // Ready signals never cut short the read tour; they only skip manual waiting afterward.
    if (room.nextHandAt && Date.now() < room.nextHandAt) return false
    const needed = humansWaitingNext(room)
    // No seated humans (all AI / spectators only): never skip on audience ready —
    // the showdown timer deals on its own.
    if (!needed.length) return false
    const ready = room.nextHandReady ?? new Set()
    if (!needed.every((id) => ready.has(id))) return false
    try {
      dealNow(room)
      scheduleTurn(room)
      return true
    } catch (error) {
      if (!isUserError(error)) console.error('[dzpk] ready next hand', error)
      return false
    }
  }

  /** Human pressed Space / ready during showdown. Spectators are ignored. */
  function readyNextHand(room, player) {
    if (room.hand.stage !== 'showdown') return
    if (!room.nextHandAt && !room.nextHandWaiting) return
    if (player.bot || player.seat == null) return
    // All-AI table: seated human check already covers this; still no-op if not needed.
    if (!humansWaitingNext(room).includes(player.id)) return
    if (!room.nextHandReady) room.nextHandReady = new Set()
    room.nextHandReady.add(player.id)
    trySkipShowdownWait(room)
  }

  function setConfig(room, patch = {}) {
    const deferUntilNextHand = isHandLive(room.hand) || room.hand.stage === 'showdown'
    const next = { ...room.config, ...(room.pendingConfig ?? {}) }
    if (patch.deckMode != null) next.deckMode = normalizeDeckMode(patch.deckMode)
    if (patch.smallBlind != null) next.smallBlind = clampInt(patch.smallBlind, 1000, 50000)
    if (patch.bigBlind != null) next.bigBlind = clampInt(patch.bigBlind, next.smallBlind * 2, 100000)
    if (patch.buyIn != null) next.buyIn = clampInt(patch.buyIn, next.bigBlind * 20, 5000000)
    if (patch.plaqueValue != null) next.plaqueValue = normalizePlaqueValue(patch.plaqueValue)
    if (patch.actionSeconds != null) next.actionSeconds = clampInt(patch.actionSeconds, 15, 120)
    if (patch.timeBankSeconds != null) next.timeBankSeconds = clampInt(patch.timeBankSeconds, 0, 300)
    if (patch.showdownPace != null) next.showdownPace = normalizeShowdownPace(patch.showdownPace)
    if (patch.autoDeal != null) next.autoDeal = Boolean(patch.autoDeal)
    if (patch.autoReady != null) next.autoReady = Boolean(patch.autoReady)
    if (next.bigBlind < next.smallBlind * 2) next.bigBlind = next.smallBlind * 2
    // Plaque face must be buyable from a full buy-in tray.
    if (next.plaqueValue > next.buyIn) next.plaqueValue = normalizePlaqueValue(next.buyIn)
    if (deferUntilNextHand) {
      room.pendingConfig = {
        deckMode: next.deckMode,
        smallBlind: next.smallBlind,
        bigBlind: next.bigBlind,
        buyIn: next.buyIn,
        plaqueValue: next.plaqueValue,
        actionSeconds: next.actionSeconds,
        timeBankSeconds: next.timeBankSeconds,
        showdownPace: next.showdownPace,
      }
    } else {
      room.config = next
      room.pendingConfig = null
      for (const player of room.players.values()) syncPlayerPlaques(player, room)
    }
  }

  function clampInt(value, min, max) {
    const n = Math.floor(Number(value))
    if (!Number.isFinite(n)) throw new RoomError('数字不对')
    return Math.min(max, Math.max(min, n))
  }

  /** Deduct hourglass time if the player acted during the bank phase. */
  function consumeTimeBank(room, playerId) {
    const { hand } = room
    if (hand.actionPhase !== 'bank' || !hand.bankStartedAt) return
    const player = room.players.get(playerId)
    if (!player || player.bot) return
    const used = (Date.now() - hand.bankStartedAt) / 1000
    player.timeBank = Math.max(0, (Number(player.timeBank) || 0) - used)
    hand.bankStartedAt = null
  }

  function clearTurnTimers(room) {
    clearTimeout(room.turnTimer)
    clearTimeout(room.botThinkTimer)
    room.turnTimer = null
    room.botThinkTimer = null
  }

  function finishTurnCycle(room) {
    room.reconnectRestoreUsed = false
    room.turnSeq++
    scheduleTurn(room)
    scheduleNextHand(room)
    broadcast(room)
  }

  /**
   * Shot clock → optional hourglass (time bank), then timeout.
   * Bots publish the same full shot-clock bar as humans, but act early on botThinkTimer.
   */
  function scheduleTurn(room) {
    const { hand } = room
    // Hold after a street-closing bet/call so clients see chips before board/gather.
    const lingerLeft = Math.max(0, (hand.streetLingerUntil ?? 0) - Date.now())
    if (lingerLeft > 0) {
      const lingerKey = `linger:${hand.id}:${hand.streetLingerUntil}`
      if (room.turnKey === lingerKey) return
      room.turnKey = lingerKey
      clearTurnTimers(room)
      hand.actionDeadline = null
      hand.actionDurationMs = null
      hand.actionPhase = null
      hand.bankStartedAt = null
      room.turnTimer = setTimeout(() => {
        if (room.turnKey !== lingerKey) return
        clearStreetLinger(hand)
        continueAfterStreetLinger(room)
        room.turnKey = ''
        scheduleTurn(room)
        scheduleNextHand(room)
        broadcast(room)
      }, lingerLeft)
      return
    }
    if (hand.streetLingerUntil) clearStreetLinger(hand)

    const key = isHandLive(hand) && hand.toAct !== null ? `${hand.id}:${hand.toAct}:${room.turnSeq}` : ''
    if (key === room.turnKey) return
    room.turnKey = key
    clearTurnTimers(room)
    hand.actionDeadline = null
    hand.actionDurationMs = null
    hand.actionPhase = null
    hand.bankStartedAt = null
    if (!key) return

    // First street after deal: hold the shot clock for the hole-card look window.
    const lookLeft = Math.max(0, (hand.lookUntil ?? 0) - Date.now())
    if (lookLeft > 0) {
      room.turnTimer = setTimeout(() => {
        if (room.turnKey !== key) return
        hand.lookUntil = null
        room.turnKey = ''
        scheduleTurn(room)
        broadcast(room)
      }, lookLeft)
      return
    }
    hand.lookUntil = null

    const playerId = room.seats[hand.toAct]
    const player = room.players.get(playerId)
    const bot = player?.bot
    const away = player && !player.bot && !player.connected
    // Everyone (including bots) shows the full shot clock on the client.
    const shotMs = away
      ? AWAY_ACTION_MS
      : Math.max(1, (room.config.actionSeconds ?? 30) * 1000)

    if (player && !bot && player.timeBank == null) {
      player.timeBank = room.config.timeBankSeconds ?? 60
    }

    hand.actionPhase = 'shot'
    hand.actionDurationMs = shotMs
    hand.actionDeadline = Date.now() + shotMs
    hand.bankStartedAt = null
    room.turnTimer = setTimeout(() => onTurnExpired(room, key, playerId), shotMs)

    if (bot) {
      const thinkMs = Math.min(shotMs - 200, randomInt(BOT_THINK_MS.min, BOT_THINK_MS.max))
      room.botThinkTimer = setTimeout(() => {
        if (room.turnKey !== key) return
        clearTurnTimers(room)
        try {
          const action = chooseBotAction(room, playerId)
          if (action) act(room, playerId, action)
          else timeoutAction(room, playerId)
        } catch (error) {
          console.error('[dzpk] bot turn', error)
          if (legalActions(room, playerId)) {
            try {
              timeoutAction(room, playerId)
            } catch {
              /* ignore */
            }
          }
        }
        finishTurnCycle(room)
      }, Math.max(400, thinkMs))
    }
  }

  function onTurnExpired(room, key, playerId) {
    if (room.turnKey !== key) return
    clearTimeout(room.botThinkTimer)
    room.botThinkTimer = null
    const { hand } = room
    const player = room.players.get(playerId)
    const bot = player?.bot

    try {
      if (bot) {
        // Fallback if the early think timer somehow missed.
        const action = chooseBotAction(room, playerId)
        if (action) act(room, playerId, action)
        else timeoutAction(room, playerId)
      } else if (hand.actionPhase === 'shot' && (Number(player?.timeBank) || 0) > 0) {
        // Shot clock done → burn the hourglass / time bank.
        const bankMs = Math.max(250, Math.round((Number(player.timeBank) || 0) * 1000))
        hand.actionPhase = 'bank'
        hand.actionDurationMs = bankMs
        hand.actionDeadline = Date.now() + bankMs
        hand.bankStartedAt = Date.now()
        room.turnTimer = setTimeout(() => onTurnExpired(room, key, playerId), bankMs)
        broadcast(room)
        return
      } else {
        if (player && hand.actionPhase === 'bank') player.timeBank = 0
        hand.bankStartedAt = null
        timeoutAction(room, playerId)
      }
    } catch (error) {
      console.error('[dzpk] turn', error)
      if (legalActions(room, playerId)) {
        try {
          timeoutAction(room, playerId)
        } catch {
          /* ignore */
        }
      }
    }
    finishTurnCycle(room)
  }

  function addBot(room, seat, styleId) {
    // 真人牌局只允许真实玩家；电脑对手仅限人机练习房。
    if (room.mode !== 'bots') throw new RoomError('真人牌局不允许加入电脑玩家')
    const index = seat === undefined || seat === null ? room.seats.findIndex((s) => !s) : Number(seat)
    if (index < 0) throw new RoomError('座位已经坐满了')
    if (!Number.isInteger(index) || index >= SEAT_COUNT) throw new RoomError('没有这个座位')
    if (room.seats[index]) throw new RoomError('这个位置已经有人了')
    const freePresets = PRESET_AVATARS.filter((preset) => !characterOwner(room, preset.id))
    const characterId = freePresets[Math.floor(Math.random() * freePresets.length)]?.id
    if (!characterId) throw new RoomError('没有空闲的角色给电脑了')
    const style =
      BOT_STYLES.find((s) => s.id === styleId) ??
      BOT_STYLES[Math.floor(Math.random() * BOT_STYLES.length)]
    const usedNames = [...room.players.values()].map((p) => p.name)
    const bot = {
      id: `bot-${randomUUID()}`,
      name: pickBotNickname(usedNames),
      bot: true,
      botStyle: style.id,
      railRows: Math.random() < 0.5 ? 1 : 2,
      railSalt: 1 + Math.floor(Math.random() * 90000),
      seat: index,
      socket: null,
      connected: true,
      stack: room.config.buyIn,
      plaques: 0,
      timeBank: 0,
      stats: emptyStats(),
      avatar: { ...emptyAvatar(), characterId },
    }
    room.players.set(bot.id, bot)
    room.seats[index] = bot.id
  }

  function removeBot(room, playerId) {
    const bot = room.players.get(String(playerId ?? ''))
    if (!bot?.bot) throw new RoomError('这不是电脑玩家')
    leave(room, bot)
  }

  /** Host-only: remove an offline human so their seat (or spectator slot) frees up. */
  function kickPlayer(room, playerId, actor) {
    const target = room.players.get(String(playerId ?? ''))
    if (!target) throw new RoomError('没有这个玩家')
    if (target.bot) throw new RoomError('请用移除电脑')
    if (target.id === actor.id) throw new RoomError('不能踢自己')
    if (target.connected) throw new RoomError('只能踢离线玩家')
    leave(room, target)
  }

  function topUpBots(room) {
    for (const player of room.players.values()) {
      if (player.bot && player.stack < room.config.bigBlind) {
        player.stack = room.config.buyIn
        player.plaques = 0
      }
    }
  }

  function roomPlaqueValue(room) {
    let value = normalizePlaqueValue(room.config?.plaqueValue ?? DEFAULT_PLAQUE_VALUE)
    const buyIn = Math.max(0, Number(room.config?.buyIn) || 0)
    if (buyIn > 0 && value > buyIn) {
      value = normalizePlaqueValue(buyIn)
      room.config.plaqueValue = value
    }
    return value
  }

  function syncPlayerPlaques(player, room) {
    const unit = room ? roomPlaqueValue(room) : DEFAULT_PLAQUE_VALUE
    player.plaques = clampPlaques(player.plaques, player.stack, unit)
  }

  /**
   * Cashier exchange with the dealer: trade loose round chips ↔ one plaque denom.
   * `count` > 0 buys plaques; `count` < 0 breaks plaques back into rounds.
   * Total stack value is unchanged — only the composition changes.
   */
  function exchangePlaques(room, player, count) {
    if (player.seat === null) throw new RoomError('入座后才能和荷官兑换')
    if (isHandLive(room.hand) && room.hand.players.has(player.id)) {
      throw new RoomError('这手牌打完才能兑换筹码')
    }
    const unit = roomPlaqueValue(room)
    const n = Math.trunc(Number(count) || 0)
    if (!n) throw new RoomError('请选择兑换数量')
    syncPlayerPlaques(player, room)
    if (n > 0) {
      const loose = looseChipValue(player.stack, player.plaques, unit)
      const maxBuy = Math.floor(loose / unit)
      if (maxBuy <= 0) throw new RoomError(`零碎筹码不足一张 ${formatChipValue(unit)} 牌片`)
      player.plaques += Math.min(n, maxBuy)
    } else {
      const breakCount = Math.min(-n, player.plaques)
      if (breakCount <= 0) throw new RoomError('没有可拆开的方形牌片')
      player.plaques -= breakCount
    }
    syncPlayerPlaques(player, room)
  }

  async function rebuy(room, player) {
    if (isHandLive(room.hand) && room.hand.players.has(player.id)) {
      throw new RoomError('这手牌打完才能补码')
    }
    if (player.stack >= room.config.bigBlind) throw new RoomError('筹码还够，不用补')
    if (player.userId && !player.bot && !player.practice) {
      const requested = Math.max(0, Math.floor(room.config.buyIn - player.stack))
      let granted = 0
      // 先用自己的账户余额（桌外部分），不够再用每日免费补码额度。
      const reserve = Math.max(0, Math.floor(Number(player.walletReserve) || 0))
      const fromWallet = Math.min(requested, reserve)
      if (fromWallet > 0) {
        player.walletReserve = reserve - fromWallet
        player.stack += fromWallet
        granted += fromWallet
      }
      const remaining = requested - fromWallet
      if (remaining > 0) {
        const seq = (Number(player.rebuySeq) || 0) + 1
        const pending = {
          key: `${player.id}:${seq}`,
          requested: remaining,
          cap: securitySettings.dailyRebuyCap,
          seq,
        }
        player.pendingRebuy = pending
        await store.flush()
        let free = 0
        try {
          free = await grantAccountRebuy(player.userId, pending.key, remaining, pending.cap)
        } catch (error) {
          player.pendingRebuy = null
          // 已经用账户余额补上的部分保留；余额不够、完全没补到时才把错误抛给客户端。
          if (fromWallet <= 0) {
            store.schedule()
            throw error
          }
          console.error('[dzpk] rebuy grant failed, kept wallet-funded part', error)
        }
        player.pendingRebuy = null
        player.rebuySeq = seq
        // 每日免费补码要真正加到桌上筹码，否则额度被消耗却打不了牌。
        if (free > 0) player.stack += free
        granted += free
      }
      if (granted <= 0) {
        store.schedule()
        throw new RoomError('今日补码额度已用完')
      }
    } else {
      // 人机练习房与游客：免费补满买入上限，不消耗账户余额与每日额度。
      player.stack = room.config.buyIn
    }
    player.plaques = 0
    await syncPlayerWallet(player, room)
  }

  /**
   * 把桌上超出买入上限的筹码挪到桌外（仍算总账）。
   * 只动超出 buyIn 的部分；不够 buyIn 就什么都不做，不算补码也不算输赢。
   */
  async function secureChips(room, player) {
    if (player.seat === null) throw new RoomError('入座后才能封存超额筹码')
    if (!player.userId || player.bot) throw new RoomError('游客没有账户，无法封存')
    if (player.practice) throw new RoomError('练习房筹码不计入账户，无需封存')
    if (isHandLive(room.hand) && room.hand.players.has(player.id)) {
      throw new RoomError('这手牌打完才能封存')
    }
    const excess = Math.max(0, Math.floor((Number(player.stack) || 0) - room.config.buyIn))
    if (excess <= 0) throw new RoomError('桌上筹码没超过买入额度，无需封存')
    player.stack = Math.max(0, Math.floor(Number(player.stack) || 0)) - excess
    player.walletReserve = Math.max(0, Math.floor(Number(player.walletReserve) || 0)) + excess
    syncPlayerPlaques(player, room)
    // 总额不变，只是从桌上挪到桌外。
    await syncPlayerWallet(player, room)
  }

  function createRoom({ mode = 'human', hostUserId = null, title = '' } = {}) {
    let code
    do {
      code = String(randomInt(100000, 1000000))
    } while (rooms.has(code))

    const room = {
      code,
      dbId: null,
      mode: mode === 'bots' ? 'bots' : 'human',
      title: title || '',
      hostId: null,
      hostUserId: hostUserId || null,
      players: new Map(),
      seats: Array(SEAT_COUNT).fill(null),
      button: -1,
      hand: emptyHand(),
      config: { ...DEFAULT_CONFIG },
      pendingConfig: null,
      /** 房主关掉「大厅可见」后，这张桌不出现在查看牌桌列表里。 */
      publicHidden: false,
      /** 最近聊天，只留内存；重进房间会推一次历史。 */
      chat: [],
      chatSeq: 0,
      records: [],
      recordedHandId: null,
      cleanupTimer: null,
      turnTimer: null,
      botThinkTimer: null,
      nextHandTimer: null,
      nextHandAt: null,
      nextHandWaiting: false,
      nextHandReady: new Set(),
      turnKey: '',
      turnSeq: 0,
      reconnectRestoreUsed: false,
    }
    rooms.set(code, room)
    syncRoomDb(room, 'open')
    return room
  }

  function roomCounts(room) {
    const humans = [...room.players.values()].filter((p) => !p.bot)
    const seated = room.seats.filter(Boolean).length
    return {
      seatCount: seated,
      playerCount: room.players.size,
      humanCount: humans.length,
    }
  }

  function syncRoomDb(room, status = null) {
    const counts = roomCounts(room)
    const nextStatus =
      status ||
      (isHandLive(room.hand) ? 'live' : 'open')
    upsertLiveRoom({
      id: room.dbId,
      code: room.code,
      hostUserId: room.hostUserId || null,
      mode: room.mode === 'bots' ? 'bots' : 'human',
      status: nextStatus,
      title: room.title || '',
      config: { ...room.config, ...room.pendingConfig },
      ...counts,
      meta: { hostId: room.hostId },
    })
      .then((row) => {
        if (row?.id) room.dbId = row.id
      })
      .catch((error) => console.error('[dzpk] room upsert failed', error))
  }

  /**
   * Find an offline human with this nickname.
   * `seatedOnly` → must still hold a seat (the usual “I refreshed” case).
   * Default nickname「玩家」is ambiguous — only match when unique.
   */
  function findOfflineByName(room, name, { seatedOnly = false, userId = null } = {}) {
    const want = cleanName(name)
    if (!want) return null
    const offline = [...room.players.values()].filter(
      (p) =>
        !p.bot &&
        !p.connected &&
        !p.pendingLeave &&
        (!userId || p.userId === userId) &&
        cleanName(p.name) === want &&
        (!seatedOnly || p.seat != null),
    )
    if (!offline.length) return null
    if (want === '玩家' && offline.length > 1) return null
    return offline.find((p) => p.seat != null) ?? offline[0]
  }

  /** Drop a spectator-only shell left behind by a failed rejoin. */
  function discardOrphanPlayer(room, player) {
    if (!player || player.bot || player.seat != null || player.pendingLeave) return
    if (isHandLive(room.hand) && room.hand.players.has(player.id)) return
    room.players.delete(player.id)
    if (room.hostId === player.id) {
      const humans = [...room.players.values()].filter((p) => !p.bot)
      room.hostId = (humans.find((p) => p.connected) ?? humans[0])?.id ?? null
    }
  }

  async function attachPlayer(room, socket, message, account = null) {
    const accountName = cleanName(account?.user?.displayName || message.name)
    const name = accountName
    let byUser = null
    if (account?.user?.id) {
      byUser = [...room.players.values()].find(
        (p) => !p.bot && p.userId && p.userId === account.user.id,
      )
    }
    let byId = message.playerId ? room.players.get(String(message.playerId)) : null
    // Name-only recovery is safe for authenticated accounts (which are matched by userId).
    // Anonymous bot-room players must present their persisted playerId to reclaim a seat.
    const offlineSeated = account?.user?.id
      ? findOfflineByName(room, name, { seatedOnly: true, userId: account.user.id })
      : null

    let player = byUser || byId
    // Common bug: a previous rejoin created a new spectator id while the real
    // seat is still held by the offline identity — always prefer that seat.
    if (offlineSeated && (!player || (player.seat == null && player !== offlineSeated))) {
      if (player && player !== offlineSeated) discardOrphanPlayer(room, player)
      player = offlineSeated
    }
    if (!player && account?.user?.id) {
      player = findOfflineByName(room, name, { seatedOnly: false, userId: account.user.id })
    }
    let createdPlayer = false
    if (!player) {
      createdPlayer = true
      player = {
        id: randomUUID(),
        userId: account?.user?.id || null,
        name: '',
        seat: null,
        socket: null,
        connected: false,
        stack: 0,
        walletReserve: 0,
        rebuySeq: 0,
        pendingRebuy: null,
        plaques: 0,
        railRows: Math.random() < 0.5 ? 1 : 2,
        railSalt: 1 + Math.floor(Math.random() * 90000),
        stats: emptyStats(),
        avatar: emptyAvatar(),
      }
      room.players.set(player.id, player)
    }
    if (player.walletReserve == null) player.walletReserve = 0
    if (player.rebuySeq == null) player.rebuySeq = 0
    if (player.pendingRebuy === undefined) player.pendingRebuy = null
    // 人机练习房：不挂账户余额，输赢与补码都不影响总账。
    player.practice = room.mode === 'bots'
    if (account?.user?.id) {
      player.userId = account.user.id
      if (createdPlayer && !player.practice) {
        player.walletReserve = await getAccountChipBalance(account.user.id)
      }
    }
    if (!player.stats) player.stats = emptyStats()
    if (player.plaques == null) player.plaques = 0
    syncPlayerPlaques(player, room)
    const previousSocket = player.socket
    if (account?.user?.id) player.userId = account.user.id
    player.name = name || player.name
    player.socket = socket
    player.connected = true
    player.pendingLeave = false
    if (previousSocket && previousSocket !== socket) previousSocket.close(4000, 'replaced')

    if (!room.players.has(room.hostId)) room.hostId = player.id
    if (!room.hostUserId && account?.user?.id) room.hostUserId = account.user.id
    clearTimeout(room.cleanupTimer)
    room.cleanupTimer = null
    // Restore one full shot after disconnect per decision, preventing reconnect loops from
    // resetting the clock repeatedly. A reconnect during look/linger does not consume it.
    if (
      isHandLive(room.hand) &&
      player.seat != null &&
      room.hand.toAct === player.seat &&
      room.hand.actionDeadline != null &&
      !room.reconnectRestoreUsed
    ) {
      room.reconnectRestoreUsed = true
      room.turnSeq++
      scheduleTurn(room)
    }
    return player
  }

  function disconnect(room, player, socket) {
    if (player.socket !== socket) return
    setVoiceActive(room, player, false)
    player.socket = null
    player.connected = false
    // If it's their turn, restart the clock with the shorter away timeout.
    if (isHandLive(room.hand) && room.hand.toAct === player.seat) {
      // Charge elapsed time-bank seconds before switching to the away-action clock.
      consumeTimeBank(room, player.id)
      room.turnSeq++
      scheduleTurn(room)
    }
    // Dropped humans no longer block the showdown Space-skip.
    trySkipShowdownWait(room)
    // Between hands: free the seat immediately; shell stays until reclaim or hand-end flush.
    if (!isHandLive(room.hand) && player.seat != null) {
      stand(room, player)
    }
    broadcast(room)
    scheduleAdminNotify()

    if (hasConnectedHuman(room)) return
    clearTimeout(room.cleanupTimer)
    room.cleanupTimer = setTimeout(() => {
      rooms.delete(room.code)
      syncRoomDb(room, 'closed')
      closeRoomByCode(room.code).catch((error) => console.error('[dzpk] ttl close db', error))
      store.schedule()
      scheduleAdminNotify()
    }, EMPTY_ROOM_TTL_MS)
  }

  /**
   * One account, one table. Joining or creating a room drops every other
   * shell of that account, including an offline seat left after a refresh.
   */
  function releaseUserFromOtherRooms(userId, keepRoom, keepSocket) {
    if (!userId) return
    const keepCode = keepRoom?.code || null
    for (const room of [...rooms.values()]) {
      if (room === keepRoom || room.code === keepCode) continue
      for (const player of [...room.players.values()]) {
        if (player.bot || player.userId !== userId) continue
        const sock = player.socket
        // Detach first so the close handler does not re-enter leave/disconnect.
        player.socket = null
        player.connected = false
        leave(room, player)
        if (!sock || sock === keepSocket || sock.readyState !== sock.OPEN) continue
        try {
          send(sock, {
            type: 'roomClosed',
            code: room.code,
            reason: '你已进入另一张牌桌',
          })
        } catch {
          // ignore
        }
        // 4003 = moved tables. Do not reuse 4001 (admin force-close).
        setTimeout(() => {
          try {
            sock.close(4003, 'moved room')
          } catch {
            // ignore
          }
        }, 120)
      }
    }
  }

  function hasUnsettledAllIn(userId, keepRoom) {
    for (const room of rooms.values()) {
      if (room === keepRoom || !isHandLive(room.hand)) continue
      for (const player of room.players.values()) {
        if (player.userId !== userId || player.bot) continue
        const state = room.hand.players.get(player.id)
        if (state && !state.folded && state.allIn) return true
      }
    }
    return false
  }

  function leave(room, player) {
    setVoiceActive(room, player, false)
    const handState = isHandLive(room.hand) ? room.hand.players.get(player.id) : null
    // All-in leavers stay in room.players until showdown so pot payouts still land.
    const stayForShowdown = Boolean(handState && !handState.folded && handState.allIn)
    stand(room, player)
    if (stayForShowdown) {
      player.pendingLeave = true
      player.connected = false
      player.socket = null
      scheduleTurn(room)
      scheduleNextHand(room)
      broadcast(room)
      return
    }
    removePlayer(room, player)
  }

  /**
   * After a hand: drop all-in leavers, and vacate real players who stayed offline
   * so they no longer occupy a seat into the next hand.
   */
  function flushPendingLeaves(room) {
    if (isHandLive(room.hand)) return
    for (const player of [...room.players.values()]) {
      if (player.bot) continue
      if (player.pendingLeave || !player.connected) {
        if (player.seat != null) stand(room, player)
        removePlayer(room, player)
      }
    }
  }

  function removePlayer(room, player) {
    setVoiceActive(room, player, false)
    if (!player.practice) {
      // 离桌结算：桌上 + 桌外（此时已不在牌局里，下注不会被重复计入）。
      const cashoutBalance =
        (Number(player.stack) || 0) + (Number(player.walletReserve) || 0)
      const cashoutUserId = player.userId
      void syncPlayerWallet(player, room)
        .then(() => {
          // 离桌后把最终余额推回大厅，避免首页显示结算前的旧数字。
          notifyWallet(cashoutUserId, cashoutBalance)
        })
        .catch((error) => {
          console.error('[dzpk] account chip cashout failed', error)
        })
    }
    room.players.delete(player.id)
    player.pendingLeave = false

    const humans = [...room.players.values()].filter((p) => !p.bot)
    if (humans.length === 0) {
      clearTimeout(room.cleanupTimer)
      clearTurnTimers(room)
      clearTimeout(room.nextHandTimer)
      rooms.delete(room.code)
      syncRoomDb(room, 'closed')
      closeRoomByCode(room.code).catch((error) => console.error('[dzpk] close room db', error))
      store.schedule()
      scheduleAdminNotify()
      return
    }
    if (room.hostId === player.id) {
      room.hostId = (humans.find((p) => p.connected) ?? humans[0]).id
    }
    scheduleTurn(room)
    scheduleNextHand(room)
    broadcast(room)
  }

  function hasConnectedHuman(room) {
    return [...room.players.values()].some((p) => p.connected && !p.bot)
  }

  function requireControl(room, player, what = '发牌') {
    const host = room.players.get(room.hostId)
    if (room.hostId !== player.id && host?.connected) throw new RoomError(`只有房主可以${what}`)
  }

  function sit(room, player, seat, characterId) {
    const index = Number(seat)
    if (!Number.isInteger(index) || index < 0 || index >= SEAT_COUNT) {
      throw new RoomError('没有这个座位')
    }
    if (room.seats[index] === player.id) return
    if (room.seats[index]) throw new RoomError('这个位置已经有人了')
    if (inLiveHand(room, player)) throw new RoomError('这手牌打完才能换位置')

    if (characterId !== undefined) chooseCharacter(room, player, characterId)
    else if (!isPresetId(player.avatar.characterId)) {
      const free = firstFreePreset(room)
      if (!free) throw new RoomError('没有空闲的角色了')
      player.avatar.characterId = free
    }

    if (player.seat !== null) room.seats[player.seat] = null
    room.seats[index] = player.id
    player.seat = index
    if (player.stack <= 0) {
      if (player.userId && !player.bot && !player.practice) {
        // 账户筹码按房间买入上限带入；多出来的留在账户里（离桌时赢的也都写回账户）。
        const funded = Math.min(room.config.buyIn, Math.max(0, Math.floor(Number(player.walletReserve) || 0)))
        player.stack = funded
        player.walletReserve = Math.max(0, Math.floor(Number(player.walletReserve) || 0)) - funded
      } else {
        // 人机练习房免费上桌，不占用账户余额。
        player.stack = room.config.buyIn
      }
      player.plaques = 0
    }
    if (player.plaques == null) player.plaques = 0
    syncPlayerPlaques(player, room)
    // Fresh seat → full hourglass bank (session bank, kept across hands).
    if (player.timeBank == null) player.timeBank = room.config.timeBankSeconds ?? 60
  }

  function inLiveHand(room, player) {
    const state = room.hand.players.get(player.id)
    return isHandLive(room.hand) && Boolean(state) && !state.folded
  }

  function characterOwner(room, characterId) {
    return [...room.players.values()].find((p) => p.avatar.characterId === characterId)
  }

  function firstFreePreset(room) {
    return PRESET_AVATARS.find((preset) => !characterOwner(room, preset.id))?.id ?? null
  }

  function chooseCharacter(room, player, characterId) {
    if (!isPresetId(characterId)) throw new RoomError('没有这个角色')
    const owner = characterOwner(room, characterId)
    if (owner && owner !== player) throw new RoomError(`这个角色已经被 ${owner.name} 选了`)
    player.avatar.characterId = characterId
  }

  function avatarView(player) {
    const characterId = isPresetId(player.avatar?.characterId) ? player.avatar.characterId : null
    return { characterId }
  }

  /** Leaving the seat mid-hand folds the hand; chips already in the pot stay there. */
  function stand(room, player) {
    if (player.seat === null) return
    if (isHandLive(room.hand) && room.hand.players.has(player.id)) {
      forceFold(room, player.id)
      room.turnSeq++
    }
    room.seats[player.seat] = null
    player.seat = null
  }

  function cardsFor(hand, playerId, viewerId) {
    const cards = hand.holes.get(playerId) ?? []
    const state = hand.players.get(playerId)
    if (!state || state.folded) return []
    if (playerId === viewerId) return cards
    const shown = hand.stage === 'showdown' && hand.result && !hand.result.byFold
    return shown ? cards : cards.map(() => HIDDEN_CARD)
  }

  /** Preview-only options used to arm an action while another player is acting. */
  function preActionFor(room, playerId) {
    const hand = room.hand
    const state = hand.players.get(playerId)
    const player = room.players.get(playerId)
    if (!isHandLive(hand) || !state || !player || state.folded || state.allIn) return null
    const toCall = Math.max(0, hand.currentBet - state.bet)
    const maxRaiseTo = state.bet + player.stack
    return {
      canFold: true,
      canCheck: toCall === 0,
      canCall: toCall > 0 && player.stack > 0,
      canRaise: maxRaiseTo > hand.currentBet,
      toCall: Math.min(toCall, player.stack),
      minRaiseTo: Math.min(hand.currentBet + hand.minRaise, maxRaiseTo),
      maxRaiseTo,
      currentBet: hand.currentBet,
      isBet: hand.currentBet === 0,
    }
  }

  function orderedWinnerIds(hand, ids) {
    const distance = (id) => {
      const seat = hand.players.get(id)?.seat
      return seat == null ? Number.MAX_SAFE_INTEGER : (seat - hand.button + SEAT_COUNT - 1) % SEAT_COUNT
    }
    return [...ids].sort((a, b) => distance(a) - distance(b))
  }

  function resultView(room) {
    const { result, players } = room.hand
    if (!result) return null
    const seatOf = (id) => players.get(id)?.seat ?? null
    const nameOf = (id) => room.players.get(id)?.name ?? '已离开'

    // Seat → chips won this hand (side pots may split differently).
    const wonAmount = new Map()
    for (const pot of result.pots) {
      const ordered = orderedWinnerIds(room.hand, pot.winners.filter((id) => seatOf(id) != null))
      for (const [id, amount] of splitIntegerPot(pot.amount, ordered)) {
        wonAmount.set(id, (wonAmount.get(id) || 0) + amount)
      }
    }

    /** Everyone who reached the end — showdown hands, or fold-win seats. */
    const lineupIds = new Set([
      ...Object.keys(result.hands ?? {}),
      ...result.pots.flatMap((pot) => pot.winners),
    ])
    const lineup = [...lineupIds]
      .map((id) => {
        const seat = seatOf(id)
        if (seat == null) return null
        const amount = wonAmount.get(id) || 0
        return {
          seat,
          handName: result.hands?.[id] ?? null,
          won: amount > 0,
          amount,
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.seat - b.seat)

    return {
      byFold: result.byFold,
      lineup,
      pots: result.pots.map((pot) => ({
        amount: pot.amount,
        handName: pot.handName,
        cards: Array.isArray(pot.cards) ? pot.cards.slice() : [],
        keyCards: Array.isArray(pot.keyCards) ? pot.keyCards.slice() : [],
        winners: orderedWinnerIds(room.hand, pot.winners).map((id) => ({ seat: seatOf(id), name: nameOf(id) })),
      })),
      hands: Object.fromEntries(Object.entries(result.hands).map(([id, name]) => [seatOf(id), name])),
    }
  }

  function viewFor(room, viewerId) {
    const { hand } = room
    const host = room.players.get(room.hostId)
    const linger = isStreetLingering(hand)
    const viewStage = linger && hand.streetLingerStage != null ? hand.streetLingerStage : hand.stage
    const viewBoard =
      linger && hand.streetLingerBoardLen != null
        ? hand.board.slice(0, hand.streetLingerBoardLen)
        : hand.board
    const viewer = room.players.get(viewerId)
    const practice = room.mode === 'bots'
    // 账户 = 桌上筹码 + 桌外余额 + 本手未弃牌的下注（投进池里的筹码还没输掉，数字不该跳）。
    const committed = viewer ? liveCommitted(room, viewer.id) : 0
    const wallet =
      viewer && !viewer.bot && viewer.userId
        ? practice
          ? {
              // 练习房只看桌上练习筹码，不写回账户；前端会标「练习」。
              balance: Math.max(
                0,
                Math.floor((Number(viewer.stack) || 0) + committed),
              ),
              reserve: 0,
              practice: true,
            }
          : {
              balance: Math.max(0, Math.floor(playerAccountChips(room, viewer))),
              reserve: Math.max(0, Math.floor(Number(viewer.walletReserve) || 0)),
              practice: false,
            }
        : null

    return {
      code: room.code,
      mode: room.mode === 'bots' ? 'bots' : 'human',
      title: room.title || '',
      hostId: room.hostId,
      hostUserId: room.hostUserId || null,
      wallet,
      canControl: viewerId === room.hostId || !host?.connected,
      /** 房主可在大厅「查看牌桌」里隐藏/放出这张桌。 */
      hiddenToLobby: Boolean(room.publicHidden),
      stage: viewStage,
      handId: hand.id,
      board: viewBoard,
      button: room.button,
      dealOrder: hand.dealOrder,
      game: {
        ...room.config,
        pendingConfig: room.pendingConfig ? { ...room.pendingConfig } : null,
        configPending: Boolean(room.pendingConfig),
        pot: potTotal(hand),
        pots: livePots(hand),
        currentBet: linger ? Math.max(...(hand.streetLingerBets ?? [0])) : hand.currentBet,
        toAct: linger ? null : hand.toAct,
        actionDeadline: hand.actionDeadline ?? null,
        actionDurationMs: hand.actionDurationMs ?? null,
        actionPhase: hand.actionPhase ?? null,
        lookUntil: hand.lookUntil ?? null,
        streetLingerUntil: hand.streetLingerUntil ?? null,
        streetPause: linger
          ? hand.stage === 'showdown'
            ? 'showdown'
            : hand.streetLingerBoardLen != null && hand.board.length > hand.streetLingerBoardLen
              ? 'deal'
              : 'bets'
          : null,
        nextHandAt: room.nextHandAt,
        nextHandWaiting: Boolean(room.nextHandWaiting),
        nextHandReady: [...(room.nextHandReady ?? [])],
        nextHandNeed: humansWaitingNext(room),
        autoReady: room.config?.autoReady !== false,
        sbSeat: hand.sbSeat,
        bbSeat: hand.bbSeat,
        result: linger ? null : resultView(room),
        legal: legalActions(room, viewerId),
        preAction: preActionFor(room, viewerId),
        botStyles: BOT_STYLES,
      },
      seats: room.seats.map((playerId, index) => {
        if (!playerId) return { index, playerId: null }
        const player = room.players.get(playerId)
        const state = hand.players.get(playerId)
        return {
          index,
          playerId,
          name: player.name,
          connected: player.connected,
          bot: Boolean(player.bot),
          botStyle: player.botStyle ?? null,
          railRows: ensureRailLayout(player).railRows,
          railSalt: player.railSalt,
          avatar: avatarView(player),
          stack: player.stack,
          plaques: (syncPlayerPlaques(player, room), player.plaques),
          timeBank: Math.max(0, Math.round(Number(player.timeBank) || 0)),
          bet: linger ? (hand.streetLingerBets?.[index] ?? 0) : (state?.bet ?? 0),
          inHand: Boolean(state) && !state.folded,
          folded: Boolean(state?.folded),
          allIn: Boolean(state?.allIn),
          lastAction: linger
            ? (hand.streetLingerActions?.[index] ?? null)
            : (state?.lastAction ?? null),
          stats: statsView(player.stats),
          cards: cardsFor(hand, playerId, viewerId),
        }
      }),
      spectators: [...room.players.values()]
        .filter((player) => player.seat === null)
        .map((player) => ({
          playerId: player.id,
          name: player.name,
          connected: player.connected,
          avatar: avatarView(player),
        })),
      takenCharacters: Object.fromEntries(
        [...room.players.values()]
          .filter((p) => isPresetId(p.avatar?.characterId))
          .map((p) => [p.avatar.characterId, p.id]),
      ),
      records: room.records ?? [],
      serverNow: Date.now(),
    }
  }

  function livePots(hand) {
    if (hand.stage === 'idle') return []
    const pots = hand.result?.pots ?? buildPots(hand)
    // UI only shows a single「底池」total — no 主池/边池 labels.
    return pots.map((pot) => ({ label: '底池', amount: pot.amount }))
  }

  function potWinnerIds(pot) {
    return (pot?.winners || [])
      .map((w) => (typeof w === 'string' ? w : w?.id || w?.playerId))
      .filter(Boolean)
  }

  function applyHandStats(room) {
    const { hand } = room
    if (!hand.result) return
    for (const [playerId, state] of hand.players) {
      const player = room.players.get(playerId)
      if (!player) continue
      const won = hand.result.pots.reduce((sum, pot) => {
        const winners = orderedWinnerIds(hand, potWinnerIds(pot))
        return sum + (splitIntegerPot(pot.amount, winners).get(playerId) || 0)
      }, 0)
      player.stats = noteHandResult(player.stats, {
        voluntary: Boolean(state.vpip),
        raised: Boolean(state.pfr),
        wonAmount: won - state.total,
      })
    }
  }

  async function ensureRoomDbId(room) {
    if (room.dbId) return room.dbId
    const counts = roomCounts(room)
    try {
      const row = await upsertLiveRoom({
        id: room.dbId,
        code: room.code,
        hostUserId: room.hostUserId || null,
        mode: room.mode === 'bots' ? 'bots' : 'human',
        status: isHandLive(room.hand) ? 'live' : room.hand?.stage === 'showdown' ? 'live' : 'open',
        title: room.title || '',
        config: { ...room.config, ...room.pendingConfig },
        ...counts,
        meta: { hostId: room.hostId },
      })
      if (row?.id) room.dbId = row.id
    } catch (error) {
      console.error('[dzpk] ensure room db id', error)
    }
    return room.dbId || null
  }

  function persistHandRecord(room) {
    const snapshot = buildAdminHandSnapshot(room)
    const board = [...(room.hand.board || [])]
    const handNo = room.hand.id
    const code = room.code
    ensureRoomDbId(room)
      .then((roomId) => {
        if (!roomId) {
          console.error('[dzpk] hand record skipped: no room db id', code, handNo)
          return null
        }
        return insertHandRecord({
          roomId,
          roomCode: code,
          handNo,
          board,
          result: snapshot,
        })
      })
      .catch((error) => console.error('[dzpk] hand record db', error))
  }

  /** 房间聊天：清洗文本、限速、写进房间的历史，再单独广播给房间里的所有人。 */
  function pushChat(room, player, raw) {
    if (!player || player.bot) return
    const text = String(raw ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, CHAT_MAX_LENGTH)
    if (!text) return
    const now = Date.now()
    // 手速太快直接丢掉（不报错，避免玩家连点时候弹提示）。
    if (now - (player.chatAt || 0) < CHAT_MIN_INTERVAL_MS) return
    player.chatAt = now
    room.chatSeq = (room.chatSeq || 0) + 1
    const entry = {
      id: `${now}-${room.chatSeq}`,
      playerId: player.id,
      name: player.name || '玩家',
      seat: player.seat,
      text,
      at: now,
    }
    if (!Array.isArray(room.chat)) room.chat = []
    room.chat.push(entry)
    if (room.chat.length > CHAT_KEEP) room.chat.splice(0, room.chat.length - CHAT_KEEP)
    for (const peer of room.players.values()) send(peer.socket, { type: 'chat', message: entry })
  }

  function broadcast(room) {
    if (room.hand.stage === 'showdown' && room.hand.result && room.hand.id !== room.recordedHandId) {
      applyHandStats(room)
      recordHand(room)
      room.recordedHandId = room.hand.id
      persistHandRecord(room)
    }
    for (const player of room.players.values()) {
      send(player.socket, { type: 'state', state: viewFor(room, player.id) })
    }
    syncRoomWallets(room)
    syncRoomDb(room)
    store.schedule()
    scheduleAdminNotify()
  }

  function voiceRosterFor(room, player) {
    return [...room.players.values()]
      .filter((peer) => peer.id !== player.id && peer.connected && peer.voiceOn && !peer.bot)
      .map((peer) => ({ id: peer.id, name: peer.name }))
  }

  /** 清掉长时间没有语音心跳的玩家，避免名单里留下听不到的“僵尸麦”。 */
  function sweepVoiceHeartbeats(now) {
    for (const room of rooms.values()) {
      for (const player of room.players.values()) {
        if (!player.voiceOn) continue
        if (now - (player.voiceAt || 0) <= VOICE_TIMEOUT_MS) continue
        setVoiceActive(room, player, false)
      }
    }
  }

  function broadcastVoicePeer(room, player, joined) {
    const message = {
      type: 'voicePeer',
      peer: { id: player.id, name: player.name },
      joined: Boolean(joined),
    }
    for (const peer of room.players.values()) {
      if (peer.id === player.id || !peer.voiceOn || !peer.connected) continue
      send(peer.socket, message)
    }
  }

  function setVoiceActive(room, player, active) {
    const next = Boolean(active)
    if (Boolean(player.voiceOn) === next) return
    player.voiceOn = next
    player.voiceAt = next ? Date.now() : 0
    if (!next) broadcastVoicePeer(room, player, false)
  }

  function isValidVoiceSignal(signal) {
    if (!signal || typeof signal !== 'object') return false
    if (signal.type === 'description') {
      const description = signal.description
      return Boolean(
        description &&
          (description.type === 'offer' || description.type === 'answer') &&
          typeof description.sdp === 'string' &&
          description.sdp.length <= 24000,
      )
    }
    if (signal.type === 'candidate') {
      const candidate = signal.candidate
      return Boolean(
        candidate &&
          typeof candidate.candidate === 'string' &&
          candidate.candidate.length <= 4096 &&
          (!candidate.sdpMid || String(candidate.sdpMid).length <= 128),
      )
    }
    // 客户端检测到链路异常时，请固定 offer 方重发带 ICE 重启的协商。
    if (signal.type === 'restart') return true
    return false
  }

  function forceCloseRoom(code, reason = '管理员已强制关闭此牌桌') {
    const room = rooms.get(String(code ?? ''))
    if (!room) return false
    clearTimeout(room.cleanupTimer)
    clearTurnTimers(room)
    clearTimeout(room.nextHandTimer)
    const message = {
      type: 'roomClosed',
      code: room.code,
      reason: String(reason || '管理员已强制关闭此牌桌'),
    }
    for (const player of room.players.values()) {
      if (!player.socket) continue
      try {
        send(player.socket, message)
      } catch {
        // ignore
      }
    }
    // Give clients a tick to paint the notice before the socket drops.
    setTimeout(() => {
      for (const player of room.players.values()) {
        if (!player.socket) continue
        try {
          player.socket.close(4001, 'room closed')
        } catch {
          // ignore
        }
      }
    }, 120)
    rooms.delete(room.code)
    syncRoomDb(room, 'closed')
    closeRoomByCode(room.code).catch((error) => console.error('[dzpk] force close db', error))
    store.schedule()
    scheduleAdminNotify()
    return true
  }

  function liveRoomSummary(room) {
    const counts = roomCounts(room)
    const host = room.hostId ? room.players.get(room.hostId) : null
    return {
      id: room.dbId || `live:${room.code}`,
      code: room.code,
      mode: room.mode === 'bots' ? 'bots' : 'human',
      status: isHandLive(room.hand) ? 'live' : 'open',
      title: room.title || '',
      human_count: counts.humanCount,
      seat_count: counts.seatCount,
      player_count: counts.playerCount,
      host_user_id: room.hostUserId || null,
      host_display_name: host?.name || null,
      host_username: null,
      updated_at: new Date().toISOString(),
      live: true,
      stage: room.hand?.stage || 'idle',
      hand_id: room.hand?.id || 0,
    }
  }

  /** Full hand archive for admin history (holes, pots, win reason). */
  function buildAdminHandSnapshot(room) {
    const hand = room.hand
    const result = hand.result || {}
    const potsRaw = Array.isArray(result.pots) ? result.pots : []

    const wonAmount = new Map()
    for (const pot of potsRaw) {
      const winnerIds = (pot.winners || []).map((w) => (typeof w === 'string' ? w : w?.id)).filter(Boolean)
      if (!winnerIds.length) continue
      for (const [id, amount] of splitIntegerPot(pot.amount, orderedWinnerIds(hand, winnerIds))) {
        wonAmount.set(id, (wonAmount.get(id) || 0) + amount)
      }
    }

    const players = [...hand.players.keys()]
      .map((id) => {
        const p = room.players.get(id)
        const state = hand.players.get(id)
        return {
          playerId: id,
          userId: p?.userId || null,
          name: p?.name || '已离开',
          seat: state?.seat ?? p?.seat ?? null,
          bot: Boolean(p?.bot),
          folded: Boolean(state?.folded),
          allIn: Boolean(state?.allIn),
          total: Number(state?.total) || 0,
          lastAction: state?.lastAction ?? null,
          holes: [...(hand.holes.get(id) || [])],
          handName: result.hands?.[id] ?? null,
          won: wonAmount.get(id) || 0,
        }
      })
      .sort((a, b) => (a.seat ?? 99) - (b.seat ?? 99))

    const pots = potsRaw.map((pot, index) => ({
      index,
      amount: pot.amount,
      handName: pot.handName || null,
      cards: Array.isArray(pot.cards) ? [...pot.cards] : [],
      keyCards: Array.isArray(pot.keyCards) ? [...pot.keyCards] : [],
      winners: (pot.winners || []).map((w) => {
        const id = typeof w === 'string' ? w : w?.id
        const p = id ? room.players.get(id) : null
        const state = id ? hand.players.get(id) : null
        return {
          id,
          name: p?.name || w?.name || '已离开',
          bot: Boolean(p?.bot ?? w?.bot),
          seat: state?.seat ?? p?.seat ?? w?.seat ?? null,
        }
      }),
    }))

    return {
      byFold: Boolean(result.byFold),
      winReason: result.byFold
        ? '盖牌获胜'
        : pots.map((p) => p.handName).filter(Boolean).join(' / ') || '摊牌',
      button: hand.button ?? room.button ?? null,
      sbSeat: hand.sbSeat ?? null,
      bbSeat: hand.bbSeat ?? null,
      stageEnded: hand.stage || 'showdown',
      boardLen: (hand.board || []).length,
      potTotal: pots.reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
      players,
      pots,
      hands: result.hands || {},
    }
  }

  /** Admin-facing live snapshot (works even when Postgres is down). */
  function listLiveRooms() {
    return [...rooms.values()].map(liveRoomSummary)
  }

  /**
   * 大厅「查看牌桌」列表：公开桌号与基本参数，点一下就能加入。
   * 只给到桌级信息，不含账号、底牌等隐私。
   */
  function listPublicRooms() {
    return [...rooms.values()]
      .filter((room) => !room.publicHidden)
      .map((room) => {
        const counts = roomCounts(room)
        const host = room.hostId ? room.players.get(room.hostId) : null
        const config = { ...room.config, ...(room.pendingConfig || {}) }
        return {
          code: room.code,
          mode: room.mode === 'bots' ? 'bots' : 'human',
          title: room.title || '',
          host: host?.name || '',
          seated: counts.seatCount,
          humans: counts.humanCount,
          capacity: room.seats.length,
          buyIn: Number(config.buyIn) || 0,
          smallBlind: Number(config.smallBlind) || 0,
          bigBlind: Number(config.bigBlind) || 0,
          deckMode: config.deckMode === 'short' ? 'short' : 'long',
          stage: room.hand?.stage || 'idle',
          live: isHandLive(room.hand),
        }
      })
      .sort((a, b) => {
        // 真人房优先，其次坐着人多的排前面。
        if (a.mode !== b.mode) return a.mode === 'human' ? -1 : 1
        if (b.humans !== a.humans) return b.humans - a.humans
        return a.code.localeCompare(b.code)
      })
  }

  /**
   * Online accounts for admin:
   * - playing: seated in a live room (connected preferred)
   * - online: logged-in via presence / lobby / admin page
   */
  /** Live seat (or spectator shell) still held by this account — used for auto-resume. */
  function findActiveRoomForUser(userId) {
    if (!userId) return null
    for (const room of rooms.values()) {
      for (const player of room.players.values()) {
        if (player.bot || player.userId !== userId) continue
        return {
          code: room.code,
          playerId: player.id,
          seat: player.seat,
          mode: room.mode === 'bots' ? 'bots' : 'human',
          stage: room.hand?.stage || 'idle',
          connected: Boolean(player.connected),
        }
      }
    }
    return null
  }

  function listOnlineUsers() {
    const byUser = new Map()

    for (const row of presenceByUser.values()) {
      if (!row?.userId) continue
      if (row.socket && row.socket.readyState !== row.socket.OPEN) {
        presenceByUser.delete(row.userId)
        continue
      }
      byUser.set(row.userId, {
        userId: row.userId,
        name: row.name,
        status: 'online',
        connected: true,
        roomCode: null,
        mode: null,
        stage: null,
        seat: null,
        stack: null,
        at: row.at || Date.now(),
      })
    }

    for (const room of rooms.values()) {
      for (const player of room.players.values()) {
        if (player.bot || !player.userId) continue
        const prev = byUser.get(player.userId)
        const playing = Boolean(player.connected)
        // Prefer an active seat over lobby-only presence; keep lobby if seat is stale offline.
        if (prev?.status === 'playing' && prev.connected && !playing) continue
        if (prev?.status === 'online' && !playing) {
          // Still logged in; annotate that they remain associated with a table seat.
          byUser.set(player.userId, {
            ...prev,
            roomCode: room.code,
            mode: room.mode === 'bots' ? 'bots' : 'human',
            stage: room.hand?.stage || 'idle',
            seat: player.seat,
            stack: player.stack,
            connected: false,
            status: 'online',
          })
          continue
        }
        byUser.set(player.userId, {
          userId: player.userId,
          name: player.name || prev?.name || '用户',
          status: playing ? 'playing' : prev?.status === 'online' ? 'online' : 'away',
          connected: playing,
          roomCode: room.code,
          mode: room.mode === 'bots' ? 'bots' : 'human',
          stage: room.hand?.stage || 'idle',
          seat: player.seat,
          stack: player.stack,
          at: Date.now(),
        })
      }
    }

    const rank = { playing: 0, online: 1, away: 2 }
    return [...byUser.values()].sort((a, b) => {
      const ra = rank[a.status] ?? 9
      const rb = rank[b.status] ?? 9
      if (ra !== rb) return ra - rb
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh')
    })
  }

  function getLiveRoomDetail(code) {
    const room = rooms.get(String(code ?? ''))
    if (!room) return null
    const summary = liveRoomSummary(room)
    const hand = room.hand
    const players = [...room.players.values()].map((p) => {
      const state = hand?.players?.get(p.id)
      return {
        playerId: p.id,
        userId: p.userId || null,
        name: p.name,
        seat: p.seat,
        stack: p.stack,
        bot: Boolean(p.bot),
        connected: Boolean(p.connected),
        pendingLeave: Boolean(p.pendingLeave),
        stats: p.stats || null,
        folded: Boolean(state?.folded),
        allIn: Boolean(state?.allIn),
        bet: state?.bet ?? 0,
        total: state?.total ?? 0,
        lastAction: state?.lastAction ?? null,
        holes: [...(hand?.holes?.get(p.id) || [])],
        handName: hand?.result?.hands?.[p.id] ?? null,
      }
    })
    return {
      ...summary,
      config: room.config,
      button: room.button,
      sbSeat: hand?.sbSeat ?? null,
      bbSeat: hand?.bbSeat ?? null,
      board: hand?.board || [],
      pot: potTotal(hand),
      to_act: hand?.toAct ?? null,
      action_phase: hand?.actionPhase ?? null,
      action_deadline: hand?.actionDeadline ?? null,
      result: hand?.result ? buildAdminHandSnapshot(room) : null,
      players,
      seats: room.seats.map((id, index) => {
        if (!id) return { index, empty: true }
        const p = room.players.get(id)
        const state = hand?.players?.get(id)
        return {
          index,
          empty: false,
          playerId: id,
          name: p?.name || '—',
          stack: p?.stack ?? 0,
          bot: Boolean(p?.bot),
          connected: Boolean(p?.connected),
          pendingLeave: Boolean(p?.pendingLeave),
          folded: Boolean(state?.folded),
          allIn: Boolean(state?.allIn),
          bet: state?.bet ?? 0,
          total: state?.total ?? 0,
          lastAction: state?.lastAction ?? null,
          holes: [...(hand?.holes?.get(id) || [])],
          handName: hand?.result?.hands?.[id] ?? null,
          isButton: room.button === index,
          isSb: hand?.sbSeat === index,
          isBb: hand?.bbSeat === index,
          toAct: hand?.toAct === index,
        }
      }),
    }
  }

  function handleUpgrade(request, socket, head) {
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request))
  }

  function close() {
    clearInterval(heartbeat)
    clearInterval(voiceSweep)
    clearTimeout(adminNotifyTimer)
    adminNotifyTimer = null
    adminSockets.clear()
    for (const room of rooms.values()) {
      clearTimeout(room.cleanupTimer)
      clearTurnTimers(room)
      clearTimeout(room.nextHandTimer)
    }
    store.flush().catch((error) => console.error('[dzpk] final save', error))
    for (const socket of wss.clients) socket.terminate()
    wss.close()
  }

  return {
    ready,
    handleUpgrade,
    updateSecuritySettings,
    grantAccountChips,
    close,
    forceCloseRoom,
    listLiveRooms,
    listPublicRooms,
    listOnlineUsers,
    getLiveRoomDetail,
    kickUserConnections,
    findActiveRoomForUser,
  }
}

export function isRoomSocketRequest(request) {
  return new URL(request.url ?? '/', 'http://localhost').pathname === '/ws'
}
