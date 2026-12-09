import { getAdminSettings, updateAdminSettings } from '../auth/settings.js'
import { addAccountChipBalance, getAccountChipWallet, setAccountInfiniteRebuy } from '../db/chipsRepo.js'
import { query } from '../db/pool.js'
import {
  authFromToken,
  changeDisplayName,
  changePassword,
  createInvite,
  createSession,
  findUserById,
  getUserLastSeenAt,
  listInvites,
  listRecentSessionPresence,
  listUsers,
  login,
  publicUser,
  registerWithInvite,
  requestRegisterEmailCode,
  resetPasswordByAdmin,
  revokeInvite,
  revokeSessionByToken,
  setUserStatus,
} from '../auth/users.js'
import { recordVisit } from '../db/metricsRepo.js'
import {
  closeRoomByCode,
  getRoomByCode,
  listHandsByRoomCode,
  listHandsByUserId,
  listRooms,
  listRoomsByHostUserId,
  roomStats,
} from '../db/roomsRepo.js'
import {
  bearerToken,
  clearSessionCookie,
  clientAllowsLoginCookie,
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

    // 大厅牌桌列表：公开接口，不需要登录。
    if (method === 'GET' && path === '/api/rooms') {
      sendJson(res, 200, { rooms: ctx.hub?.listPublicRooms?.() ?? [], at: Date.now() })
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
      setSessionCookie(res, result.token, result.expiresAt, { persist: clientAllowsLoginCookie(req) })
      sendJson(res, 201, {
        user: result.user,
        token: result.token,
        expiresAt: result.expiresAt,
        chipWallet: await getAccountChipWallet(result.user.id),
      })
      return true
    }

    if (method === 'POST' && path === '/api/auth/login') {
      const body = (await readBody(req)) || {}
      const result = await login(body.username || body.email, body.password, meta(req))
      // Kick-previous single session: drop old sockets after sessions were wiped.
      ctx.hub?.kickUserConnections?.(result.user.id, { reason: '账号在其他地方登录了' })
      setSessionCookie(res, result.token, result.expiresAt, { persist: clientAllowsLoginCookie(req) })
      sendJson(res, 200, {
        user: result.user,
        token: result.token,
        expiresAt: result.expiresAt,
        chipWallet: await getAccountChipWallet(result.user.id),
      })
      return true
    }

    if (method === 'POST' && path === '/api/auth/cookie-consent') {
      const body = (await readBody(req)) || {}
      const allow = body.allow === true || body.allow === '1' || body.allow === 1
      const token = bearerToken(req)
      const auth = token ? await authFromToken(token) : null
      if (auth && token) {
        setSessionCookie(res, token, auth.expiresAt, { persist: allow })
      }
      sendJson(res, 200, { ok: true, allow, expiresAt: auth?.expiresAt || null })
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
      const activeRoom = auth?.user?.id
        ? ctx.hub?.findActiveRoomForUser?.(auth.user.id) || null
        : null
      let chipWallet = null
      if (auth?.user?.id) {
        try {
          chipWallet = await getAccountChipWallet(auth.user.id)
        } catch (error) {
          console.error('[dzpk] me chip wallet', error)
        }
      }
      sendJson(res, 200, {
        user: auth?.user || null,
        activeRoom,
        chipWallet,
        expiresAt: auth?.expiresAt || null,
      })
      return true
    }

    if (method === 'POST' && path === '/api/auth/change-display-name') {
      const auth = await requireUser(req)
      const body = (await readBody(req)) || {}
      const user = await changeDisplayName(auth.user.id, body.displayName)
      sendJson(res, 200, { ok: true, user })
      return true
    }

    if (method === 'POST' && path === '/api/auth/change-password') {
      const auth = await requireUser(req)
      const body = (await readBody(req)) || {}
      await changePassword(auth.user.id, body.currentPassword, body.newPassword)
      ctx.hub?.kickUserConnections?.(auth.user.id, { reason: '密码已修改，请重新登录' })
      // Re-issue a fresh session after wiping old ones.
      const session = await createSession(auth.user.id, meta(req))
      setSessionCookie(res, session.token, session.expiresAt, { persist: clientAllowsLoginCookie(req) })
      sendJson(res, 200, {
        ok: true,
        token: session.token,
        expiresAt: session.expiresAt,
      })
      return true
    }

    if (method === 'POST' && path === '/api/metrics/visit') {
      const body = (await readBody(req)) || {}
      const auth = await authFromToken(bearerToken(req)).catch(() => null)
      const m = meta(req)
      try {
        await recordVisit({
          visitorId: body.visitorId,
          userId: auth?.user?.id || null,
          path: body.path || '/',
          ip: m.ip,
          userAgent: m.userAgent,
        })
        sendJson(res, 200, { ok: true })
      } catch (error) {
        console.error('[dzpk] record visit', error)
        sendJson(res, 200, { ok: false })
      }
      return true
    }

    if (method === 'GET' && path === '/api/admin/stats') {
      await requireAdmin(req)
      sendJson(res, 200, await roomStats())
      return true
    }

    if (method === 'GET' && path === '/api/admin/users') {
      await requireAdmin(req)
      const onlineById = new Map()
      for (const row of ctx.hub?.listOnlineUsers?.() || []) {
        if (row?.userId) onlineById.set(row.userId, row)
      }
      try {
        for (const row of await listRecentSessionPresence({ withinSeconds: 120 })) {
          if (!row?.userId || onlineById.has(row.userId)) continue
          onlineById.set(row.userId, row)
        }
      } catch (error) {
        console.error('[dzpk] admin users session presence', error)
      }
      const onlineUsers = [...onlineById.values()]
      const users = (
        await listUsers({
          limit: url.searchParams.get('limit'),
          offset: url.searchParams.get('offset'),
          q: url.searchParams.get('q'),
        })
      ).map((user) => {
        const presence = onlineById.get(user.id)
        const status = presence?.status || null
        return {
          ...user,
          online: status === 'playing' || status === 'online',
          presence: presence || null,
        }
      })
      const rank = { playing: 0, online: 1, away: 2 }
      users.sort((a, b) => {
        const ra = rank[a.presence?.status] ?? 9
        const rb = rank[b.presence?.status] ?? 9
        if (ra !== rb) return ra - rb
        return String(b.lastLoginAt || '').localeCompare(String(a.lastLoginAt || ''))
      })
      sendJson(res, 200, {
        users,
        onlineUsers,
        onlineUserCount: onlineUsers.filter((u) => u.status === 'playing' || u.status === 'online')
          .length,
      })
      return true
    }

    if (method === 'GET' && path.startsWith('/api/admin/users/')) {
      await requireAdmin(req)
      const userId = path.slice('/api/admin/users/'.length)
      if (!userId || userId.includes('/')) {
        sendJson(res, 404, { error: '接口不存在' })
        return true
      }
      const row = await findUserById(userId)
      if (!row) {
        sendJson(res, 404, { error: '用户不存在' })
        return true
      }
      let hostedRooms = []
      let hands = []
      let lastSeenAt = null
      try {
        hostedRooms = await listRoomsByHostUserId(userId, { limit: 80 })
        hands = await listHandsByUserId(userId, { limit: 80 })
        lastSeenAt = await getUserLastSeenAt(userId)
      } catch (error) {
        console.error('[dzpk] admin user detail db', error)
      }
      let presence =
        (ctx.hub?.listOnlineUsers?.() || []).find((u) => u.userId === userId) || null
      if (!presence) {
        try {
          presence =
            (await listRecentSessionPresence({ withinSeconds: 120 })).find(
              (u) => u.userId === userId,
            ) || null
        } catch (error) {
          console.error('[dzpk] admin user detail session presence', error)
        }
      }
      sendJson(res, 200, {
        user: {
          ...publicUser(row),
          lastSeenAt,
          online: presence?.status === 'playing' || presence?.status === 'online',
          presence,
        },
        chipWallet: await getAccountChipWallet(userId),
        hostedRooms,
        hands,
      })
      return true
    }

    if (method === 'PATCH' && path.startsWith('/api/admin/users/')) {
      const auth = await requireAdmin(req)
      const userId = path.slice('/api/admin/users/'.length)
      const body = (await readBody(req)) || {}
      let user = body.status
        ? await setUserStatus(userId, body.status, auth.user.id, clientIp(req))
        : publicUser(await findUserById(userId))
      if (!user) {
        sendJson(res, 404, { error: '用户不存在' })
        return true
      }
      if (body.status === 'disabled') {
        ctx.hub?.kickUserConnections?.(userId, { reason: '账号已停用' })
      }
      let chipGrant = null
      let passwordReset = false
      if (body.password !== undefined) {
        await resetPasswordByAdmin(userId, body.password)
        passwordReset = true
        await query(
          `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
           VALUES ($1, 'account.password.reset', 'user', $2, $3::jsonb, $4)`,
          [auth.user.id, userId, JSON.stringify({ by: 'admin' }), clientIp(req)],
        )
        // 旧会话已清空；在线 socket 一并断开，让玩家用新密码重新登录。
        if (userId !== auth.user.id) {
          ctx.hub?.kickUserConnections?.(userId, { reason: '密码已被管理员重置，请重新登录' })
        }
      }
      if (body.chipGrant !== undefined) {
        const amount = Number(body.chipGrant)
        if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000) {
          throw Object.assign(new Error('补码数量需为 1–1,000,000,000 的整数'), { status: 400 })
        }
        chipGrant = ctx.hub?.grantAccountChips
          ? await ctx.hub.grantAccountChips(userId, amount)
          : { balance: await addAccountChipBalance(userId, amount), activeRoom: null }
        await query(
          `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
           VALUES ($1, 'account.chips.grant', 'user', $2, $3::jsonb, $4)`,
          [
            auth.user.id,
            userId,
            JSON.stringify({ amount, balance: chipGrant.balance, activeRoom: chipGrant.activeRoom }),
            clientIp(req),
          ],
        )
      }
      if (body.infiniteRebuy !== undefined) {
        if (typeof body.infiniteRebuy !== 'boolean') {
          throw Object.assign(new Error('无限补码状态无效'), { status: 400 })
        }
        const chipWallet = await setAccountInfiniteRebuy(userId, body.infiniteRebuy)
        await query(
          `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
           VALUES ($1, 'account.rebuy.unlimited', 'user', $2, $3::jsonb, $4)`,
          [auth.user.id, userId, JSON.stringify({ enabled: body.infiniteRebuy }), clientIp(req)],
        )
        sendJson(res, 200, { user, chipWallet, chipGrant, passwordReset })
        return true
      }
      sendJson(res, 200, {
        user,
        chipWallet: await getAccountChipWallet(userId),
        chipGrant,
        passwordReset,
      })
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
      const liveCodes = new Set(live.map((r) => r.code))
      const byCode = new Map()
      for (const row of dbRooms) {
        // DB may still say open/live after process restart; only memory rooms are truly online.
        const online = liveCodes.has(row.code)
        byCode.set(row.code, {
          ...row,
          online,
          live: online,
          status: online ? row.status : row.status === 'closed' ? 'closed' : 'closed',
          stale: !online && row.status !== 'closed',
        })
      }
      for (const row of live) {
        if (status && row.status !== status) continue
        if (mode && row.mode !== mode) continue
        if (q && !`${row.code} ${row.title || ''}`.toLowerCase().includes(q)) continue
        byCode.set(row.code, {
          ...(byCode.get(row.code) || {}),
          ...row,
          online: true,
          live: true,
          stale: false,
        })
      }
      let rooms = [...byCode.values()]
      if (status) rooms = rooms.filter((r) => r.status === status)
      if (mode) rooms = rooms.filter((r) => r.mode === mode)
      rooms.sort((a, b) => {
        const aLive = a.online ? 1 : 0
        const bLive = b.online ? 1 : 0
        if (aLive !== bLive) return bLive - aLive
        return String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
      })
      sendJson(res, 200, { rooms, liveCount: live.length })
      return true
    }

    if (method === 'GET' && path.startsWith('/api/admin/rooms/')) {
      await requireAdmin(req)
      const code = path.slice('/api/admin/rooms/'.length)
      if (!/^\d{6}$/.test(code)) {
        sendJson(res, 400, { error: '无效牌桌编号' })
        return true
      }
      const live = ctx.hub?.getLiveRoomDetail?.(code) || null
      let dbRoom = null
      let hands = []
      try {
        dbRoom = await getRoomByCode(code)
        hands = await listHandsByRoomCode(code, { limit: 100 })
      } catch (error) {
        console.error('[dzpk] admin room detail db', error)
      }
      if (!live && !dbRoom) {
        sendJson(res, 404, { error: '没有这个牌桌' })
        return true
      }
      sendJson(res, 200, {
        room: {
          ...(dbRoom || {}),
          ...(live || {}),
          code,
          live: Boolean(live),
        },
        hands,
      })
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

    if (method === 'GET' && path === '/api/admin/settings') {
      await requireAdmin(req)
      sendJson(res, 200, { settings: await getAdminSettings() })
      return true
    }

    if (method === 'PATCH' && path === '/api/admin/settings') {
      const auth = await requireAdmin(req)
      const body = await readBody(req)
      const settings = await updateAdminSettings(
        {
          registerEmailMasterCode: body.registerEmailMasterCode,
          maxGuestBots: body.maxGuestBots,
          maxOpenRooms: body.maxOpenRooms,
          maxWsMessageKb: body.maxWsMessageKb,
          dailyRebuyCap: body.dailyRebuyCap,
        },
        auth.user.id,
      )
      ctx.hub?.updateSecuritySettings?.(settings)
      sendJson(res, 200, { settings })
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
