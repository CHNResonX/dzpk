import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { PrefKey, getJson, getString, setJson, setString } from '../prefs.js'
import { useAuthStore } from './auth.js'

/** Persisted identity — localStorage so refresh / reopen can reclaim the same seat. */
const PLAYER_ID_KEY = 'dzpk.playerId'
const RECONNECT_DELAY_MS = 1500
const ERROR_VISIBLE_MS = 3000
const REPLACED_CLOSE_CODE = 4000
const ROOM_CLOSED_CODE = 4001
const MOVED_ROOM_CODE = 4003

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
  /** True while entering/rejoining until the next room state lands. */
  const syncing = ref(false)
  /** Ephemeral seat flourishes `{ seat, action, reverse, playerId, _t }`. */
  const chipPlayEvent = shallowRef(null)

  const PRESENCE_MS = 25000

  let socket = null
  let opening = null
  let pendingJoin = null
  let reconnectTimer = null
  let errorTimer = null
  const stayInRoom = ref(false)
  let presenceTimer = null
  let wantPresence = false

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
    () => syncing.value || (stayInRoom.value && connection.value !== 'open'),
  )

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
        if (wantPresence) announcePresence()
        break
      case 'joined':
        roomCode.value = message.code
        playerId.value = message.playerId
        writeRoomPlayerId(message.code, message.playerId)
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
        clockOffset.value = message.state.serverNow - Date.now()
        room.value = message.state
        syncing.value = false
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
    roomClosedReason.value = String(reason || '这张牌桌已被关闭')
    room.value = null
    roomCode.value = ''
  }

  function connect() {
    if (socket?.readyState === WebSocket.OPEN) return Promise.resolve()
    if (opening) return opening

    connection.value = 'connecting'
    const ws = new WebSocket(socketUrl())
    socket = ws
    opening = new Promise((resolve, reject) => {
      ws.addEventListener('open', () => {
        connection.value = 'open'
        opening = null
        if (wantPresence) announcePresence()
        resolve()
      })
      ws.addEventListener('message', (event) => handleMessage(JSON.parse(event.data)))
      ws.addEventListener('close', (event) => {
        if (socket !== ws) return
        socket = null
        connection.value = 'closed'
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
          return
        }
        if (event.code === ROOM_CLOSED_CODE) {
          if (!roomClosedReason.value) markRoomClosed('管理员已强制关闭此牌桌')
          return
        }
        if (event.code === MOVED_ROOM_CODE) {
          // Already joined another table on a newer socket; do not clear that session.
          stayInRoom.value = false
          syncing.value = false
          return
        }
        if (stayInRoom.value) syncing.value = true
        if (stayInRoom.value || wantPresence) scheduleReconnect()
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

  function scheduleReconnect() {
    clearTimeout(reconnectTimer)
    if (stayInRoom.value) syncing.value = true
    reconnectTimer = setTimeout(async () => {
      try {
        await connect()
        if (wantPresence) announcePresence()
        if (!stayInRoom.value) return
        syncing.value = true
        const code = roomCode.value
        const id = readRoomPlayerId(code) || playerId.value
        send({
          type: 'join',
          code,
          name: playerName.value,
          playerId: id,
          token: authToken(),
        })
      } catch {
        // The close handler schedules the next attempt.
      }
    }, RECONNECT_DELAY_MS)
  }

  function send(message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    else showError('还没连上牌桌服务')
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
    if (roomCode.value && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'leave' }))
    }
    room.value = null
    roomCode.value = ''
    roomClosedReason.value = ''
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
    reconnecting,
    chipPlayEvent,
    mySeat,
    isHost,
    me,
    connect,
    createRoom,
    createBotRoom,
    joinRoom,
    leaveRoom,
    startPresence,
    stopPresence,
    announcePresence,
    sit: (seat, characterId) => send({ type: 'sit', seat, characterId }),
    chooseCharacter: (characterId) => send({ type: 'chooseCharacter', characterId }),
    stand: () => send({ type: 'stand' }),
    startHand: () => send({ type: 'startHand' }),
    act: (action) => send({ type: 'act', action }),
    rebuy: () => send({ type: 'rebuy' }),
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
    readyNextHand: () => send({ type: 'readyNextHand' }),
  }
})
