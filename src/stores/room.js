import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { PrefKey, getJson, getString, setJson, setString } from '../prefs.js'
import { useAuthStore } from './auth.js'

/** Persisted identity — localStorage so refresh / reopen can reclaim the same seat. */
const PLAYER_ID_KEY = 'dzpk.playerId'
const RECONNECT_DELAY_MS = 1200
const RECONNECT_MAX_MS = 10000
const ROOM_SYNC_TIMEOUT_MS = 10000
const ERROR_VISIBLE_MS = 3000
const REPLACED_CLOSE_CODE = 4000
const ROOM_CLOSED_CODE = 4001
const MOVED_ROOM_CODE = 4003
/** 客户端最多留多少条聊天。 */
const CHAT_KEEP_CLIENT = 200

function socketUrl() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${location.host}/ws`
}

function readPlayerId() {
  try {
    const fromLocal = localStorage.getItem(PLAYER_ID_KEY)
    if (fromLocal) return fromLocal
    // Migrate older session-only ids so one refresh still reconnects.
    const fromSession = sessionStorage.getItem(PLAYER_ID_KEY)
    if (fromSession) {
      localStorage.setItem(PLAYER_ID_KEY, fromSession)
      return fromSession
    }
  } catch {
    // private mode / blocked storage
  }
  return ''
}

function writePlayerId(id) {
  try {
    localStorage.setItem(PLAYER_ID_KEY, id)
  } catch {
    // ignore
  }
  try {
    sessionStorage.setItem(PLAYER_ID_KEY, id)
  } catch {
    // ignore
  }
}

function readRoomPlayerId(code) {
  const key = String(code ?? '')
  if (!/^\d{6}$/.test(key)) return readPlayerId()
  const map = getJson(PrefKey.roomPlayerIds, {}) || {}
  return map[key] || readPlayerId()
}

function writeRoomPlayerId(code, id) {
  writePlayerId(id)
  const key = String(code ?? '')
  if (!/^\d{6}$/.test(key) || !id) return
  const map = { ...(getJson(PrefKey.roomPlayerIds, {}) || {}) }
  map[key] = id
  setJson(PrefKey.roomPlayerIds, map)
}

export const useRoomStore = defineStore('room', () => {
  const connection = ref('idle')
  const shareUrls = ref([])
  const room = ref(null)
  const roomCode = ref('')
  // Same browser keeps one identity; a second tab replaces the first connection.
  const playerId = ref(readPlayerId())
  const playerName = ref(getString(PrefKey.name, ''))
  const lastError = ref('')
  const replaced = ref(false)
  const roomClosedReason = ref('')
  const clockOffset = ref(0)
  /** Viewer's account chip balance (table + reserved), pushed with room state. */
  const wallet = ref(null)
  /** Part of the account balance not currently on the felt. */
  const walletReserve = ref(0)
  /** 人机练习房：上面的 wallet 是练习筹码，不写回账户。 */
  const walletPractice = ref(false)
  /** True while entering/rejoining until the next room state lands. */
  const syncing = ref(false)
  /** How many reconnect tries since the last good link. */
  const reconnectAttempt = ref(0)
  /** Ephemeral seat flourishes `{ seat, action, reverse, playerId, _t }`. */
  const chipPlayEvent = shallowRef(null)
  /** Ephemeral WebRTC voice-room events from the room signaling socket. */
  const voiceEvent = shallowRef(null)
  /** TURN/STUN list from the room server (`hello.iceServers`), empty when unset. */
  const iceServers = ref([])
  /** 房间聊天：房间服只推增量，进桌时补一次历史。 */
  const chatLog = ref([])

  const PRESENCE_MS = 25000

  let socket = null
  let opening = null
  let pendingJoin = null
  let reconnectTimer = null
  let syncWatchdogTimer = null
  let errorTimer = null
  let reconnectingNow = false
  let forceReconnectPending = false
  const stayInRoom = ref(false)
  let presenceTimer = null
  let wantPresence = false
  let netListenersBound = false
  let voiceEventSeq = 0

  const mySeat = computed(() => {
    const seat = room.value?.seats.find((s) => s.playerId && s.playerId === playerId.value)
    return seat ? seat.index : null
  })
  const isHost = computed(() => Boolean(room.value) && room.value.hostId === playerId.value)
  const me = computed(() => {
    if (!room.value) return null
    const seat = room.value.seats.find((s) => s.playerId === playerId.value)
    return seat ?? room.value.spectators.find((p) => p.playerId === playerId.value) ?? null
  })
  /** Real reconnect / enter wait — follows socket + room sync, not a fixed timer. */
  const reconnecting = computed(
    () =>
      syncing.value ||
      connection.value === 'reconnecting' ||
      (stayInRoom.value && connection.value !== 'open'),
  )
  const linkHint = computed(() => {
    if (connection.value === 'reconnecting' || (stayInRoom.value && connection.value === 'closed')) {
      const n = reconnectAttempt.value
      return n > 1 ? `连接已断开，正在重连（第 ${n} 次）…` : '连接已断开，正在重连…'
    }
    if (connection.value === 'connecting' || syncing.value) {
      return room.value ? '正在重连牌桌…' : '正在进入牌桌…'
    }
    return ''
  })

  function showError(message) {
    lastError.value = message
    clearTimeout(errorTimer)
    errorTimer = setTimeout(() => {
      lastError.value = ''
    }, ERROR_VISIBLE_MS)
  }

  function handleMessage(message) {
    switch (message.type) {
      case 'hello':
        shareUrls.value = message.shareUrls ?? []
        if (Array.isArray(message.iceServers)) iceServers.value = message.iceServers
        if (wantPresence) announcePresence()
        break
      case 'joined':
        roomCode.value = message.code
        playerId.value = message.playerId
        writeRoomPlayerId(message.code, message.playerId)
        if (!stayInRoom.value) reconnectAttempt.value = 0
        pendingJoin?.resolve(message.code)
        pendingJoin = null
        if (wantPresence) announcePresence()
        break
      case 'presence':
        if (message.ok === false) {
          try {
            useAuthStore().forceLogout('登录已失效，请重新登录')
          } catch {
            // ignore
          }
        } else {
          try {
            useAuthStore().setActiveRoom(message.activeRoom || null)
          } catch {
            // ignore
          }
        }
        break
      case 'sessionReplaced':
        stayInRoom.value = false
        syncing.value = false
        try {
          useAuthStore().forceLogout(message.reason || '账号在其他地方登录了')
        } catch {
          // ignore
        }
        break
      case 'state':
        clearTimeout(syncWatchdogTimer)
        syncWatchdogTimer = null
        clockOffset.value = message.state.serverNow - Date.now()
        room.value = message.state
        if (message.state.wallet) {
          wallet.value = Math.max(0, Math.floor(Number(message.state.wallet.balance) || 0))
          walletReserve.value = Math.max(0, Math.floor(Number(message.state.wallet.reserve) || 0))
          walletPractice.value = Boolean(message.state.wallet.practice)
          if (!walletPractice.value) {
            try {
              useAuthStore().setChipBalance(wallet.value)
            } catch {
              // ignore
            }
          }
        } else {
          wallet.value = null
          walletReserve.value = 0
          walletPractice.value = false
        }
        syncing.value = false
        reconnectAttempt.value = 0
        if (connection.value !== 'open' && socket?.readyState === WebSocket.OPEN) {
          connection.value = 'open'
        }
        break
      case 'wallet':
        wallet.value = Math.max(0, Math.floor(Number(message.balance) || 0))
        try {
          useAuthStore().setChipBalance(wallet.value)
        } catch {
          // ignore
        }
        break
      case 'chipPlay':
        chipPlayEvent.value = {
          seat: message.seat,
          playerId: message.playerId,
          action: message.action === 'tidy' ? 'tidy' : 'shuffle',
          reverse: Boolean(message.reverse),
          rows: Number(message.rows) === 1 ? 1 : Number(message.rows) === 2 ? 2 : 0,
          layoutSalt: Math.max(0, Math.floor(Number(message.layoutSalt) || 0)),
          _t: Date.now(),
        }
        break
      case 'voiceRoster':
      case 'voicePong':
      case 'voicePeer':
      case 'voiceSignal':
        voiceEvent.value = { ...message, _seq: ++voiceEventSeq }
        break
      case 'chatHistory':
        chatLog.value = Array.isArray(message.messages)
          ? message.messages.slice(-CHAT_KEEP_CLIENT)
          : []
        break
      case 'chat':
        if (message.message?.text) {
          chatLog.value = [...chatLog.value, message.message].slice(-CHAT_KEEP_CLIENT)
        }
        break
      case 'roomClosed':
        // Ignore notices about a different table (e.g. vacated after joining another).
        if (message.code && roomCode.value && String(message.code) !== String(roomCode.value)) break
        markRoomClosed(message.reason || '这张牌桌已被关闭')
        break
      case 'error':
        if (pendingJoin) {
          pendingJoin.reject(new Error(message.message))
          pendingJoin = null
        } else {
          showError(message.message)
        }
        break
    }
  }

  function markRoomClosed(reason) {
    stayInRoom.value = false
    syncing.value = false
    clearTimeout(reconnectTimer)
    clearTimeout(syncWatchdogTimer)
    syncWatchdogTimer = null
    roomClosedReason.value = String(reason || '这张牌桌已被关闭')
    room.value = null
    roomCode.value = ''
    wallet.value = null
    walletReserve.value = 0
    walletPractice.value = false
    chatLog.value = []
  }

  function bindNetListeners() {
    if (netListenersBound || typeof window === 'undefined') return
    netListenersBound = true
    window.addEventListener('online', () => {
      if (stayInRoom.value || wantPresence) scheduleReconnect(true)
    })
    window.addEventListener('offline', () => {
      if (!stayInRoom.value) return
      connection.value = 'reconnecting'
      syncing.value = true
    })
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return
      if (!stayInRoom.value) return
      if (socket?.readyState === WebSocket.OPEN) return
      scheduleReconnect(true)
    })
  }

  function connect() {
    bindNetListeners()
    if (socket?.readyState === WebSocket.OPEN) return Promise.resolve()
    if (opening) return opening

    connection.value = stayInRoom.value ? 'reconnecting' : 'connecting'
    const ws = new WebSocket(socketUrl())
    socket = ws
    opening = new Promise((resolve, reject) => {
      ws.addEventListener('open', () => {
        if (socket !== ws) {
          ws.close()
          return
        }
        connection.value = 'open'
        opening = null
        if (wantPresence) announcePresence()
        resolve()
      })
      ws.addEventListener('message', (event) => {
        if (socket !== ws) return
        handleMessage(JSON.parse(event.data))
      })
      ws.addEventListener('close', (event) => {
        if (socket !== ws) return
        socket = null
        if (opening) {
          opening = null
          reject(new Error('连不上牌桌服务'))
        }
        pendingJoin?.reject(new Error('连接断开了'))
        pendingJoin = null

        if (event.code === REPLACED_CLOSE_CODE) {
          replaced.value = true
          stayInRoom.value = false
          syncing.value = false
          connection.value = 'closed'
          return
        }
        if (event.code === ROOM_CLOSED_CODE) {
          if (!roomClosedReason.value) markRoomClosed('管理员已强制关闭此牌桌')
          connection.value = 'closed'
          return
        }
        if (event.code === MOVED_ROOM_CODE) {
          // Already joined another table on a newer socket; do not clear that session.
          stayInRoom.value = false
          syncing.value = false
          connection.value = 'closed'
          return
        }
        if (stayInRoom.value) {
          connection.value = 'reconnecting'
          syncing.value = true
        } else {
          connection.value = 'closed'
        }
        const immediate = forceReconnectPending
        forceReconnectPending = false
        if (stayInRoom.value || wantPresence) scheduleReconnect(immediate)
      })
      ws.addEventListener('error', () => {
        if (socket !== ws) return
        // close handler drives reconnect; keep a visible reconnecting state.
        if (stayInRoom.value) connection.value = 'reconnecting'
      })
    })
    return opening
  }

  function announcePresence() {
    const token = authToken()
    if (!token || socket?.readyState !== WebSocket.OPEN) return
    socket.send(JSON.stringify({ type: 'presence', token }))
  }

  function clearPresencePulse() {
    clearInterval(presenceTimer)
    presenceTimer = null
  }

  async function startPresence() {
    wantPresence = true
    clearPresencePulse()
    try {
      await connect()
      announcePresence()
    } catch {
      // reconnect loop handles later
    }
    presenceTimer = setInterval(() => {
      if (!wantPresence) return
      if (socket?.readyState === WebSocket.OPEN) announcePresence()
      else connect().catch(() => {})
    }, PRESENCE_MS)
  }

  function stopPresence() {
    wantPresence = false
    clearPresencePulse()
    if (socket?.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: 'presenceClear' }))
      } catch {
        // ignore
      }
    }
  }

  function authToken() {
    try {
      return useAuthStore().token || ''
    } catch {
      return ''
    }
  }

  function scheduleReconnect(immediate = false) {
    clearTimeout(reconnectTimer)
    if (!stayInRoom.value && !wantPresence) return
    if (stayInRoom.value) {
      syncing.value = true
      if (connection.value === 'closed' || connection.value === 'idle') {
        connection.value = 'reconnecting'
      }
    }
    const delay = immediate
      ? 0
      : Math.min(RECONNECT_MAX_MS, Math.round(RECONNECT_DELAY_MS * 1.55 ** reconnectAttempt.value))
    reconnectTimer = setTimeout(() => {
      void tryReconnect()
    }, delay)
  }

  async function tryReconnect() {
    if (reconnectingNow) return
    if (!stayInRoom.value && !wantPresence) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      connection.value = stayInRoom.value ? 'reconnecting' : connection.value
      scheduleReconnect()
      return
    }
    reconnectingNow = true
    if (stayInRoom.value) {
      reconnectAttempt.value += 1
      syncing.value = true
      connection.value = 'reconnecting'
    }
    try {
      await connect()
      if (wantPresence) announcePresence()
      if (!stayInRoom.value) {
        reconnectAttempt.value = 0
        return
      }
      const code = roomCode.value
      if (!/^\d{6}$/.test(String(code || ''))) {
        scheduleReconnect()
        return
      }
      const id = readRoomPlayerId(code) || playerId.value
      syncing.value = true
      await new Promise((resolve, reject) => {
        const request = { resolve: null, reject: null }
        const timer = setTimeout(() => {
          if (pendingJoin === request) pendingJoin = null
          reject(new Error('牌桌同步超时'))
        }, ROOM_SYNC_TIMEOUT_MS)
        request.resolve = (value) => {
          clearTimeout(timer)
          resolve(value)
        }
        request.reject = (error) => {
          clearTimeout(timer)
          reject(error)
        }
        pendingJoin = request
        send({
          type: 'join',
          code,
          name: playerName.value,
          playerId: id,
          token: authToken(),
        })
      })
      connection.value = 'open'
      clearTimeout(syncWatchdogTimer)
      syncWatchdogTimer = setTimeout(() => {
        if (stayInRoom.value && syncing.value && socket?.readyState === WebSocket.OPEN) {
          socket.close(4005, 'room state sync timeout')
        }
      }, ROOM_SYNC_TIMEOUT_MS)
      // syncing clears when the next room state arrives.
    } catch {
      if (stayInRoom.value || wantPresence) scheduleReconnect()
    } finally {
      reconnectingNow = false
    }
  }

  /** Manual retry from the table UI. */
  function reconnectNow() {
    if (!stayInRoom.value && !wantPresence) return
    reconnectAttempt.value = Math.max(0, reconnectAttempt.value - 1)
    scheduleReconnect(true)
  }

  function forceReconnect() {
    if (!stayInRoom.value) return reconnectNow()
    clearTimeout(reconnectTimer)
    syncing.value = true
    connection.value = 'reconnecting'
    const current = socket
    if (!current) {
      scheduleReconnect(true)
      return
    }
    forceReconnectPending = true
    try {
      current?.close(4005, 'manual recovery')
    } catch {
      // A closing/closed socket can be replaced immediately.
    }
  }

  function send(message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    else {
      showError('连接已断开，正在重连…')
      if (stayInRoom.value) scheduleReconnect(true)
    }
  }

  async function enter(message) {
    playerName.value = message.name
    setString(PrefKey.name, message.name)
    replaced.value = false
    roomClosedReason.value = ''
    syncing.value = true
    try {
      await connect()
      const joinId =
        message.type === 'join' ? readRoomPlayerId(message.code) || playerId.value : playerId.value
      const code = await new Promise((resolve, reject) => {
        pendingJoin = { resolve, reject }
        send({ ...message, playerId: joinId, token: authToken() })
      })
      stayInRoom.value = true
      reconnectAttempt.value = 0
      connection.value = 'open'
      if (code) setString(PrefKey.lastRoomCode, code)
      return code
    } catch (error) {
      syncing.value = false
      throw error
    }
  }

  function createRoom(name, { mode = 'human' } = {}) {
    return enter({ type: 'create', name, mode })
  }

  function createBotRoom(name) {
    return enter({ type: 'create', name, mode: 'bots' })
  }

  function joinRoom(code, name) {
    return enter({ type: 'join', code, name })
  }

  function leaveRoom() {
    const leavingCode = roomCode.value
    stayInRoom.value = false
    syncing.value = false
    clearTimeout(reconnectTimer)
    clearTimeout(syncWatchdogTimer)
    syncWatchdogTimer = null
    if (roomCode.value && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'leave' }))
    }
    room.value = null
    roomCode.value = ''
    roomClosedReason.value = ''
    wallet.value = null
    walletReserve.value = 0
    walletPractice.value = false
    chatLog.value = []
    try {
      const auth = useAuthStore()
      if (leavingCode) auth.suppressResume(leavingCode)
      auth.setActiveRoom(null)
    } catch {
      // ignore
    }
  }

  return {
    connection,
    shareUrls,
    room,
    roomCode,
    playerId,
    playerName,
    lastError,
    replaced,
    roomClosedReason,
    clockOffset,
    syncing,
    wallet,
    walletReserve,
    walletPractice,
    reconnecting,
    reconnectAttempt,
    linkHint,
    chipPlayEvent,
    voiceEvent,
    iceServers,
    chatLog,
    mySeat,
    isHost,
    me,
    connect,
    createRoom,
    createBotRoom,
    joinRoom,
    leaveRoom,
    reconnectNow,
    forceReconnect,
    startPresence,
    stopPresence,
    announcePresence,
    sit: (seat, characterId) => send({ type: 'sit', seat, characterId }),
    chooseCharacter: (characterId) => send({ type: 'chooseCharacter', characterId }),
    stand: () => send({ type: 'stand' }),
    startHand: () => send({ type: 'startHand' }),
    act: (action) => send({ type: 'act', action }),
    rebuy: () => send({ type: 'rebuy' }),
    /** 把桌上超过买入上限的筹码挪到桌外（总账不变）。 */
    secureChips: () => send({ type: 'secureChips' }),
    /** Positive count buys plaques; negative breaks plaques into round chips. */
    exchangePlaques: (count) => send({ type: 'exchangePlaques', count }),
    /** Local flourish mirror for peers: shuffle | tidy. */
    chipPlay: (action, { reverse = false, rows = 0, layoutSalt = 0 } = {}) =>
      send({
        type: 'chipPlay',
        action,
        reverse: Boolean(reverse),
        rows: Number(rows) === 1 ? 1 : 2,
        layoutSalt: Math.max(0, Math.floor(Number(layoutSalt) || 0)),
      }),
    addBot: (seat, style) => send({ type: 'addBot', seat, style }),
    removeBot: (playerId) => send({ type: 'removeBot', playerId }),
    kick: (playerId) => send({ type: 'kick', playerId }),
    setConfig: (config) => send({ type: 'setConfig', config }),
    setAutoDeal: (on) => send({ type: 'setAutoDeal', on }),
    setAutoReady: (on) => send({ type: 'setAutoReady', on }),
    /** 房主切换「大厅可见」：hidden=true 时不在查看牌桌列表里出现。 */
    setRoomHidden: (hidden) => send({ type: 'setRoomHidden', hidden }),
    readyNextHand: () => send({ type: 'readyNextHand' }),
    /** 房间聊天：文本在服务端清洗/限速后再广播。 */
    sendChat: (text) => send({ type: 'chat', text: String(text ?? '') }),
    joinVoice: () => send({ type: 'voiceJoin' }),
    leaveVoice: () => send({ type: 'voiceLeave' }),
    keepVoiceAlive: () => send({ type: 'voicePing' }),
    sendVoiceSignal: (peerId, signal) => send({ type: 'voiceSignal', peerId, signal }),
  }
})
