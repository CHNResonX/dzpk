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

  const isLoggedIn = computed(() => Boolean(user.value?.id))
  const isAdmin = computed(() => user.value?.role === 'admin')
  const canCreateHumanRoom = computed(() => isLoggedIn.value)

  let sessionPingTimer = null
  const SESSION_PING_MS = 20000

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
    kickNotice.value = String(reason || '')
    syncPresence(false)
    user.value = null
    persistToken('')
  }

  async function refreshMe() {
    if (!token.value) {
      user.value = null
      ready.value = true
      syncPresence(false)
      return null
    }
    try {
      const data = await api('/api/auth/me', { token: token.value })
      user.value = data.user
      if (!data.user) {
        persistToken('')
        syncPresence(false)
        return null
      }
      syncPresence(true)
      return data.user
    } catch {
      user.value = null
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
    try {
      const data = await api('/api/auth/change-password', {
        method: 'POST',
        token: token.value,
        body: { currentPassword, newPassword },
      })
      if (data.token) persistToken(data.token)
      return true
    } catch (e) {
      error.value = e.message
      throw e
    } finally {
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
    isLoggedIn,
    isAdmin,
    canCreateHumanRoom,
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
