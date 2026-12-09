import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  SESSION_KEEP_MS,
  cookieConsentAllowed,
  readCookieConsent,
  writeCookieConsent,
} from '../cookieConsent.js'
import { getString, setString } from '../prefs.js'

const TOKEN_KEY = 'dzpk.authToken'
const TOKEN_EXP_KEY = 'dzpk.authTokenExp'
/** Set when they refuse a lasting cookie, so this browser session can still stay logged in. */
const SESSION_OK_KEY = 'dzpk.cookieSession'

function clearStoredToken() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(TOKEN_EXP_KEY)
  } catch {
    // ignore
  }
}

function loginDeadlinePassed() {
  if (!cookieConsentAllowed()) return false
  const expRaw = getString(TOKEN_EXP_KEY, '')
  if (!expRaw) return false
  const exp = Number(expRaw)
  return !Number.isFinite(exp) || Date.now() > exp
}

function readUnexpiredToken() {
  const value = getString(TOKEN_KEY, '')
  if (!value) return ''
  if (loginDeadlinePassed()) {
    try {
      localStorage.removeItem(TOKEN_KEY)
    } catch {
      // ignore
    }
    return ''
  }
  return value
}

function browserSessionOpen() {
  try {
    return sessionStorage.getItem(SESSION_OK_KEY) === '1'
  } catch {
    return false
  }
}

function markBrowserSession() {
  try {
    sessionStorage.setItem(SESSION_OK_KEY, '1')
  } catch {
    // ignore
  }
}

function readSessionToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

/** Allowed: 15-day local copy. Otherwise only this browser session, so a refresh still works. */
function readInitialToken() {
  if (cookieConsentAllowed()) {
    const stored = readUnexpiredToken()
    if (stored) return stored
    return readSessionToken()
  }

  let legacy = ''
  try {
    legacy = localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    legacy = ''
  }
  // Older builds saved the token without asking. Keep this browser session and show the prompt.
  if (legacy && readCookieConsent() !== 'deny') {
    try {
      sessionStorage.setItem(TOKEN_KEY, legacy)
    } catch {
      // ignore
    }
  }
  clearStoredToken()
  return readSessionToken() || (readCookieConsent() === 'deny' ? '' : legacy)
}

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  if (cookieConsentAllowed()) headers['X-Dzpk-Cookie'] = '1'
  // Keep API requests bound to the current hostname and bypass browser-cached
  // permanent redirects from when the alternate domain pointed at the primary.
  const requestUrl = new URL(path, window.location.origin)
  requestUrl.searchParams.set('_site', window.location.hostname)
  const res = await fetch(requestUrl, {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`)
  return data
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref(null)
  const token = ref(readInitialToken())
  const ready = ref(false)
  const busy = ref(false)
  const error = ref('')
  const kickNotice = ref('')
  /** Live table still holding this account (from /me or presence). */
  const activeRoom = ref(null)
  /** Account chip balance (total on table + reserved), from /me or room state. */
  const chipBalance = ref(null)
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

  function setChipBalance(value) {
    const n = Number(value)
    chipBalance.value = Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
  }

  /**
   * 账户余额兜底：界面要显示时如果还没有值，主动拉一次 /me。
   * 登录后、或页面长时间挂在后台回来时都能自愈，不必等 20s 轮询。
   */
  let chipFetch = null
  function ensureChipBalance() {
    if (chipBalance.value != null) return Promise.resolve(chipBalance.value)
    if (!user.value?.id) return Promise.resolve(null)
    if (chipFetch) return chipFetch
    chipFetch = api('/api/auth/me', { token: token.value || undefined })
      .then((data) => {
        if (data?.chipWallet) setChipBalance(data.chipWallet.balance)
        return chipBalance.value
      })
      .catch(() => chipBalance.value)
      .finally(() => {
        chipFetch = null
      })
    return chipFetch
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

  function persistToken(next, expiresAt) {
    token.value = next || ''
    try {
      if (!next) {
        clearStoredToken()
        sessionStorage.removeItem(TOKEN_KEY)
        sessionStorage.removeItem(SESSION_OK_KEY)
        return
      }
      if (cookieConsentAllowed()) {
        const fromServer = expiresAt ? new Date(expiresAt).getTime() : NaN
        const cap = Date.now() + SESSION_KEEP_MS
        const exp = Math.min(cap, Number.isFinite(fromServer) ? fromServer : cap)
        setString(TOKEN_KEY, next)
        setString(TOKEN_EXP_KEY, String(exp))
        sessionStorage.removeItem(TOKEN_KEY)
        return
      }
      clearStoredToken()
      sessionStorage.setItem(TOKEN_KEY, next)
    } catch {
      // Quota / private mode.
    }
  }

  function clearSessionPing() {
    clearInterval(sessionPingTimer)
    sessionPingTimer = null
  }

  function startSessionPing() {
    clearSessionPing()
    sessionPingTimer = setInterval(() => {
      if (loginDeadlinePassed()) {
        expireSavedLogin('登录已失效，请重新登录')
        return
      }
      if (!token.value && !user.value) return
      api('/api/auth/me', { token: token.value || undefined })
        .then((data) => {
          if (!data.user) {
            forceLogout('登录已失效，请重新登录')
            return
          }
          user.value = data.user
          setActiveRoom(data.activeRoom)
          if (data.chipWallet) setChipBalance(data.chipWallet.balance)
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
    chipBalance.value = null
    persistToken('')
  }

  async function dropRemoteSession() {
    try {
      await api('/api/auth/logout', { method: 'POST', token: token.value || undefined })
    } catch {
      // ignore
    }
  }

  async function expireSavedLogin(reason) {
    await dropRemoteSession()
    forceLogout(reason)
  }

  async function refreshMe() {
    if (loginDeadlinePassed()) {
      await expireSavedLogin('登录已失效，请重新登录')
      ready.value = true
      return null
    }
    try {
      const data = await api('/api/auth/me', { token: token.value || undefined })
      if (data.user && readCookieConsent() === 'deny' && !token.value && !browserSessionOpen()) {
        await dropRemoteSession()
        user.value = null
        activeRoom.value = null
        chipBalance.value = null
        syncPresence(false)
        return null
      }
      user.value = data.user
      setActiveRoom(data.activeRoom)
      if (data.chipWallet) setChipBalance(data.chipWallet.balance)
      if (!data.user) {
        if (token.value) persistToken('')
        activeRoom.value = null
        chipBalance.value = null
        syncPresence(false)
        return null
      }
      syncPresence(true)
      return data.user
    } catch {
      user.value = null
      activeRoom.value = null
      chipBalance.value = null
      if (token.value) persistToken('')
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
      persistToken(data.token, data.expiresAt)
      user.value = data.user
      if (data.chipWallet) setChipBalance(data.chipWallet.balance)
      syncPresence(true)
      return data.user
    } catch (e) {
      error.value = e.message
      throw e
    } finally {
      busy.value = false
    }
  }

  async function applyCookieConsent(allow) {
    writeCookieConsent(allow ? 'allow' : 'deny')
    if (allow) {
      try {
        sessionStorage.removeItem(SESSION_OK_KEY)
      } catch {
        // ignore
      }
    } else {
      markBrowserSession()
    }
    let expiresAt = null
    try {
      const data = await api('/api/auth/cookie-consent', {
        method: 'POST',
        token: token.value || undefined,
        body: { allow: Boolean(allow) },
      })
      expiresAt = data.expiresAt || null
    } catch {
      // Older servers have no consent route; the client expiry still applies.
    }
    if (token.value) persistToken(token.value, expiresAt)
    else if (!allow && user.value) markBrowserSession()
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
      persistToken(data.token, data.expiresAt)
      user.value = data.user
      if (data.chipWallet) setChipBalance(data.chipWallet.balance)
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
      await api('/api/auth/logout', { method: 'POST', token: token.value || undefined })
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
      if (data.token) persistToken(data.token, data.expiresAt)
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
    if (!token.value && !user.value) return Promise.reject(new Error('请先登录'))
    return api(path, { ...options, token: token.value || undefined })
  }

  return {
    user,
    token,
    ready,
    busy,
    error,
    kickNotice,
    activeRoom,
    chipBalance,
    resumeSuppressedCode,
    isLoggedIn,
    isAdmin,
    canCreateHumanRoom,
    setActiveRoom,
    setChipBalance,
    ensureChipBalance,
    suppressResume,
    refreshMe,
    applyCookieConsent,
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
