import {
  authFromToken,
  changePassword,
  createInvite,
  createSession,
  listInvites,
  listUsers,
  login,
  registerWithInvite,
  requestRegisterEmailCode,
  revokeInvite,
  revokeSessionByToken,
  setUserStatus,
} from '../auth/users.js'
import { closeRoomByCode, listRooms, roomStats } from '../db/roomsRepo.js'
import {
  bearerToken,
  clearSessionCookie,
  clientIp,
  readBody,
  sendJson,
  setSessionCookie,
} from './util.js'

function meta(req) {
  return { ip: clientIp(req), userAgent: req.headers['user-agent'] || '' }
}

async function requireUser(req) {
  const token = bearerToken(req)
  const auth = await authFromToken(token)
  if (!auth) throw Object.assign(new Error('请先登录'), { status: 401 })
  return { ...auth, token }
}

async function requireAdmin(req) {
  const auth = await requireUser(req)
  if (auth.user.role !== 'admin') throw Object.assign(new Error('需要管理员权限'), { status: 403 })
  return auth
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{ hub?: any }} [ctx]
 * @returns {Promise<boolean>} true if handled
 */
export async function handleApiRequest(req, res, ctx = {}) {
  const url = new URL(req.url || '/', 'http://localhost')
  if (!url.pathname.startsWith('/api/')) return false

  const method = req.method || 'GET'
  const path = url.pathname.replace(/\/+$/, '') || '/'

  try {
    if (method === 'GET' && path === '/api/health') {
      sendJson(res, 200, { ok: true, service: 'dzpk-api' })
      return true
    }

    if (method === 'POST' && path === '/api/auth/email-code') {
      const body = (await readBody(req)) || {}
      const result = await requestRegisterEmailCode(body.email, meta(req))
      sendJson(res, 200, result)
      return true
    }

    if (method === 'POST' && path === '/api/auth/register') {
      const body = (await readBody(req)) || {}
      const result = await registerWithInvite(
        {
          email: body.email,
          emailCode: body.emailCode,
          password: body.password,
          displayName: body.displayName,
          inviteCode: body.inviteCode,
        },
        meta(req),
      )
      setSessionCookie(res, result.token, result.expiresAt)
      sendJson(res, 201, {
        user: result.user,
        token: result.token,
        expiresAt: result.expiresAt,
      })
      return true
    }

    if (method === 'POST' && path === '/api/auth/login') {
      const body = (await readBody(req)) || {}
      const result = await login(body.username || body.email, body.password, meta(req))
      setSessionCookie(res, result.token, result.expiresAt)
      sendJson(res, 200, {
        user: result.user,
        token: result.token,
        expiresAt: result.expiresAt,
      })
      return true
    }

    if (method === 'POST' && path === '/api/auth/logout') {
      const token = bearerToken(req)
      await revokeSessionByToken(token)
      clearSessionCookie(res)
      sendJson(res, 200, { ok: true })
      return true
    }

    if (method === 'GET' && path === '/api/auth/me') {
      const token = bearerToken(req)
      const auth = await authFromToken(token)
      sendJson(res, 200, { user: auth?.user || null })
      return true
    }

    if (method === 'POST' && path === '/api/auth/change-password') {
      const auth = await requireUser(req)
      const body = (await readBody(req)) || {}
      await changePassword(auth.user.id, body.currentPassword, body.newPassword)
      // Re-issue a fresh session after wiping old ones.
      const session = await createSession(auth.user.id, meta(req))
      setSessionCookie(res, session.token, session.expiresAt)
      sendJson(res, 200, {
        ok: true,
        token: session.token,
        expiresAt: session.expiresAt,
      })
      return true
    }

    if (method === 'GET' && path === '/api/admin/stats') {
      await requireAdmin(req)
      sendJson(res, 200, await roomStats())
      return true
    }

    if (method === 'GET' && path === '/api/admin/users') {
      await requireAdmin(req)
      const users = await listUsers({
        limit: url.searchParams.get('limit'),
        offset: url.searchParams.get('offset'),
        q: url.searchParams.get('q'),
      })
      sendJson(res, 200, { users })
      return true
    }

    if (method === 'PATCH' && path.startsWith('/api/admin/users/')) {
      const auth = await requireAdmin(req)
      const userId = path.slice('/api/admin/users/'.length)
      const body = (await readBody(req)) || {}
      const user = await setUserStatus(userId, body.status, auth.user.id, clientIp(req))
      sendJson(res, 200, { user })
      return true
    }

    if (method === 'GET' && path === '/api/admin/invites') {
      await requireAdmin(req)
      const invites = await listInvites({
        limit: url.searchParams.get('limit'),
        offset: url.searchParams.get('offset'),
      })
      sendJson(res, 200, { invites })
      return true
    }

    if (method === 'POST' && path === '/api/admin/invites') {
      const auth = await requireAdmin(req)
      const body = (await readBody(req)) || {}
      const invite = await createInvite(
        {
          createdBy: auth.user.id,
          maxUses: body.maxUses ?? 1,
          note: body.note || '',
          expiresAt: body.expiresAt || null,
        },
        clientIp(req),
      )
      sendJson(res, 201, { invite })
      return true
    }

    if (method === 'POST' && path.startsWith('/api/admin/invites/') && path.endsWith('/revoke')) {
      const auth = await requireAdmin(req)
      const inviteId = path.slice('/api/admin/invites/'.length, -'/revoke'.length)
      const invite = await revokeInvite(inviteId, auth.user.id, clientIp(req))
      sendJson(res, 200, { invite })
      return true
    }

    if (method === 'GET' && path === '/api/admin/rooms') {
      await requireAdmin(req)
      const status = url.searchParams.get('status')
      const mode = url.searchParams.get('mode')
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase()
      const live = ctx.hub?.listLiveRooms?.() || []
      let dbRooms = []
      try {
        dbRooms = await listRooms({
          status,
          mode,
          q: url.searchParams.get('q'),
          limit: url.searchParams.get('limit'),
          offset: url.searchParams.get('offset'),
        })
      } catch (error) {
        console.error('[dzpk] admin listRooms db failed', error)
      }
      const byCode = new Map()
      for (const row of dbRooms) byCode.set(row.code, row)
      for (const row of live) {
        if (status && row.status !== status) continue
        if (mode && row.mode !== mode) continue
        if (q && !`${row.code} ${row.title || ''}`.toLowerCase().includes(q)) continue
        byCode.set(row.code, { ...(byCode.get(row.code) || {}), ...row })
      }
      const rooms = [...byCode.values()].sort((a, b) => {
        const aLive = a.live || a.status === 'live' || a.status === 'open' ? 1 : 0
        const bLive = b.live || b.status === 'live' || b.status === 'open' ? 1 : 0
        if (aLive !== bLive) return bLive - aLive
        return String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
      })
      sendJson(res, 200, { rooms, liveCount: live.length })
      return true
    }

    if (method === 'POST' && path.startsWith('/api/admin/rooms/') && path.endsWith('/close')) {
      const auth = await requireAdmin(req)
      const code = path.slice('/api/admin/rooms/'.length, -'/close'.length)
      if (ctx.hub?.forceCloseRoom) ctx.hub.forceCloseRoom(code)
      const room = await closeRoomByCode(code, { closedBy: auth.user.id, reason: 'admin' })
      sendJson(res, 200, { room, ok: true })
      return true
    }

    sendJson(res, 404, { error: '接口不存在' })
    return true
  } catch (error) {
    const status = Number(error?.status) || 500
    if (status >= 500) console.error('[dzpk] api', error)
    sendJson(res, status, { error: error?.message || '服务器出错了' })
    return true
  }
}
