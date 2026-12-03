import { ref } from 'vue'
import { useAuthStore } from './auth.js'

const RECONNECT_MS = 1200

function socketUrl() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${location.host}/ws`
}

/** Shared admin WebSocket: live room list + optional room detail push. */
export function useAdminRealtime() {
  const auth = useAuthStore()
  const connected = ref(false)
  const liveRooms = ref([])
  const liveCount = ref(0)
  const onlineUsers = ref([])
  const onlineUserCount = ref(0)
  const lastPushAt = ref(null)
  const watchingCode = ref('')
  const roomDetail = ref(null)
  const error = ref('')

  let socket = null
  let reconnectTimer = null
  let stopped = true

  function clearReconnect() {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  function handleMessage(message) {
    switch (message.type) {
      case 'adminUpdate':
        liveRooms.value = (message.rooms || []).map((r) => ({
          ...r,
          online: true,
          live: true,
          stale: false,
        }))
        liveCount.value = Number(message.liveCount ?? liveRooms.value.length)
        onlineUsers.value = Array.isArray(message.onlineUsers) ? message.onlineUsers : []
        onlineUserCount.value = Number(
          message.onlineUserCount ??
            onlineUsers.value.filter((u) => u.status === 'playing' || u.status === 'online').length,
        )
        lastPushAt.value = new Date(message.at || Date.now())
        break
      case 'adminRoom':
        if (message.code && message.code === watchingCode.value) {
          roomDetail.value = message.room
          lastPushAt.value = new Date(message.at || Date.now())
        }
        break
      case 'sessionReplaced':
        try {
          auth.forceLogout(message.reason || '账号在其他地方登录了')
        } catch {
          // ignore
        }
        unwatch()
        break
      case 'error':
        error.value = message.message || '后台推送出错'
        break
      default:
        break
    }
  }

  function send(payload) {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload))
    }
  }

  function watch() {
    stopped = false
    error.value = ''
    clearReconnect()
    if (socket?.readyState === WebSocket.OPEN || socket?.readyState === WebSocket.CONNECTING) {
      if (socket.readyState === WebSocket.OPEN) {
        send({ type: 'adminWatch', token: auth.token || '' })
      }
      return
    }

    const ws = new WebSocket(socketUrl())
    socket = ws
    ws.addEventListener('open', () => {
      if (socket !== ws || stopped) return
      connected.value = true
      send({ type: 'adminWatch', token: auth.token || '' })
      if (watchingCode.value) {
        send({ type: 'adminWatchRoom', code: watchingCode.value })
      }
    })
    ws.addEventListener('message', (event) => {
      try {
        handleMessage(JSON.parse(event.data))
      } catch {
        // ignore
      }
    })
    ws.addEventListener('close', () => {
      if (socket !== ws) return
      socket = null
      connected.value = false
      if (stopped) return
      clearReconnect()
      reconnectTimer = setTimeout(() => watch(), RECONNECT_MS)
    })
    ws.addEventListener('error', () => {
      // close handler reconnects
    })
  }

  function unwatch() {
    stopped = true
    clearReconnect()
    watchingCode.value = ''
    roomDetail.value = null
    if (socket?.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: 'adminUnwatch' }))
      } catch {
        // ignore
      }
      socket.close()
    }
    socket = null
    connected.value = false
  }

  function watchRoom(code) {
    watchingCode.value = /^\d{6}$/.test(String(code || '')) ? String(code) : ''
    roomDetail.value = null
    send({ type: 'adminWatchRoom', code: watchingCode.value || '' })
  }

  function clearRoomWatch() {
    watchingCode.value = ''
    roomDetail.value = null
    send({ type: 'adminWatchRoom', code: '' })
  }

  return {
    connected,
    liveRooms,
    liveCount,
    onlineUsers,
    onlineUserCount,
    lastPushAt,
    watchingCode,
    roomDetail,
    error,
    watch,
    unwatch,
    watchRoom,
    clearRoomWatch,
  }
}
