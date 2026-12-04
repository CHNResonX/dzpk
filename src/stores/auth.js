import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { getString, setString } from '../prefs.js'

const TOKEN_KEY = 'dzpk.authToken'

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`)
  return data
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref(null)
  const token = ref(getString(TOKEN_KEY, '') || '')
  const ready = ref(false)
  const busy = ref(false)
  const error = ref('')
  const kickNotice = ref('')
  /** Live table still holding this account (from /me or presence). */
  const activeRoom = ref(null)
  /** After an intentional leave, ignore auto-resume for this code briefly. */
  const resumeSuppressedCode = ref('')
  let resumeSuppressTimer = null

  const isLoggedIn = computed(() => Boolean(user.value?.id))
  const isAdmin = computed(() => user.value?.role === 'admin')
  const canCreateHumanRoom = computed(() => isLoggedIn.value)

  let sessionPingTimer = null
  const SESSION_PING_MS = 20000
  /** Ignore sessionReplaced briefly after password change (server kicks old sockets). */
  let suppressKickUntil = 0

  function setActiveRoom(next) {
    const code = String(next?.code || '')
    if (/^\d{6}$/.test(code) && code === resumeSuppressedCode.value) {
      activeRoom.value = null
      return
    }
    activeRoom.value = /^\d{6}$/.test(code) ? next : null
  }

  function suppressResume(code, ms = 120000) {
    const key = String(code || '')
    resumeSuppressedCode.value = /^\d{6}$/.test(key) ? key : ''
    if (activeRoom.value?.code === resumeSuppressedCode.value) activeRoom.value = null
    clearTimeout(resumeSuppressTimer)
    resumeSuppressTimer = setTimeout(() => {
      resumeSuppressedCode.value = ''
      resumeSuppressTimer = null
    }, Math.max(5000, ms))
  }

  function persistToken(next) {
    token.value = next || ''
    if (next) setString(TOKEN_KEY, next)
    else {
      try {
        localStorage.removeItem(TOKEN_KEY)
      } catch {
        // ignore
      }
    }
  }

  function clearSessionPing() {
    clearInterval(sessionPingTimer)
    sessionPingTimer = null
  }

  function startSessionPing() {
    clearSessionPing()
    sessionPingTimer = setInterval(() => {
      if (!token.value) return
      api('/api/auth/me', { token: token.value })
        .then((data) => {
          if (!data.user) {
            forceLogout('登录已失效，请重新登录')
            return
          }
          user.value = data.user
          setActiveRoom(data.activeRoom)
        })
        .catch(() => {})
    }, SESSION_PING_MS)
  }

  function syncPresence(loggedIn) {
    // Lazy import avoids a circular init with room.js (which imports auth).
    import('./room.js')
      .then(({ useRoomStore }) => {
        const room = useRoomStore()
        if (loggedIn) room.startPresence()
        else room.stopPresence()
      })
      .catch(() => {})
    if (loggedIn) startSessionPing()
    else clearSessionPing()
  }

  function forceLogout(reason = '') {
    if (Date.now() < suppressKickUntil) return
    kickNotice.value = String(reason || '')
    syncPresence(false)
    user.value = null
    activeRoom.value = null
    persistToken('')
  }

  async function refreshMe() {
    if (!token.value) {
      user.value = null
      activeRoom.value = null
      ready.value = true
      syncPresence(false)
      return null
    }
    try {
      const data = await api('/api/auth/me', { token: token.value })
      user.value = data.user
      setActiveRoom(data.activeRoom)
      if (!data.user) {
        persistToken('')
        activeRoom.value = null
        syncPresence(false)
        return null
      }
      syncPresence(true)
      return data.user
    } catch {
      user.value = null
      activeRoom.value = null
      persistToken('')
      syncPresence(false)
      return null
    } finally {
      ready.value = true
    }
  }

  async function login(username, password) {
    busy.value = true
    error.value = ''
    kickNotice.value = ''
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { username, password },
      })
      persistToken(data.token)
      user.value = data.user
      syncPresence(true)
      return data.user
    } catch (e) {
      error.value = e.message
      throw e
    } finally {
      busy.value = false
    }
  }

  async function sendEmailCode(email) {
    busy.value = true
    error.value = ''
    try {
      return await api('/api/auth/email-code', {
        method: 'POST',
        body: { email },
      })
    } catch (e) {
      error.value = e.message
      throw e
    } finally {
      busy.value = false
    }
  }

  async function register({ email, emailCode, password, displayName, inviteCode }) {
    busy.value = true
    error.value = ''
    try {
      const data = await api('/api/auth/register', {
        method: 'POST',
        body: { email, emailCode, password, displayName, inviteCode },
      })
      persistToken(data.token)
      user.value = data.user
      kickNotice.value = ''
      syncPresence(true)
      return data.user
    } catch (e) {
      error.value = e.message
      throw e
    } finally {
      busy.value = false
    }
  }

  async function logout() {
    kickNotice.value = ''
    syncPresence(false)
    try {
      if (token.value) await api('/api/auth/logout', { method: 'POST', token: token.value })
    } catch {
      // ignore
    }
    user.value = null
    activeRoom.value = null
    persistToken('')
  }

  async function changeDisplayName(displayName) {
    busy.value = true
    error.value = ''
    try {
      const data = await api('/api/auth/change-display-name', {
        method: 'POST',
        token: token.value,
        body: { displayName },
      })
      if (data.user) user.value = data.user
      return data.user
    } catch (e) {
      error.value = e.message
      throw e
    } finally {
      busy.value = false
    }
  }

  async function changePassword(currentPassword, newPassword) {
    busy.value = true
    error.value = ''
    // Server kicks all sockets for this user; keep this tab logged in with the new token.
    suppressKickUntil = Date.now() + 5000
    try {
      const data = await api('/api/auth/change-password', {
        method: 'POST',
        token: token.value,
        body: { currentPassword, newPassword },
      })
      if (data.token) persistToken(data.token)
      kickNotice.value = ''
      const me = await refreshMe()
      if (!me) throw new Error('密码已更新，请重新登录')
      return true
    } catch (e) {
      error.value = e.message
      throw e
    } finally {
      suppressKickUntil = Date.now() + 2000
      busy.value = false
    }
  }

  function adminFetch(path, options = {}) {
    if (!token.value) return Promise.reject(new Error('请先登录'))
    return api(path, { ...options, token: token.value })
  }

  return {
    user,
    token,
    ready,
    busy,
    error,
    kickNotice,
    activeRoom,
    resumeSuppressedCode,
    isLoggedIn,
    isAdmin,
    canCreateHumanRoom,
    setActiveRoom,
    suppressResume,
    refreshMe,
    login,
    sendEmailCode,
    register,
    logout,
    forceLogout,
    changeDisplayName,
    changePassword,
    adminFetch,
  }
})
