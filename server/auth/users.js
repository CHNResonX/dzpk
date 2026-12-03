import { randomBytes } from 'node:crypto'
import { query, withTransaction } from '../db/pool.js'
import { hashPassword, hashToken, newInviteCode, newSessionToken, verifyPassword } from './crypto.js'

const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/
const SESSION_DAYS = () => Math.max(1, Number(process.env.SESSION_DAYS || 30))

export function publicUser(row) {
  if (!row) return null
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  }
}

export async function findUserByUsername(username) {
  const { rows } = await query('SELECT * FROM users WHERE username = $1', [String(username || '').trim()])
  return rows[0] || null
}

export async function findUserById(id) {
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [id])
  return rows[0] || null
}

export async function createSession(userId, { ip, userAgent } = {}) {
  const token = newSessionToken()
  const tokenHash = hashToken(token)
  const days = SESSION_DAYS()
  const { rows } = await query(
    `INSERT INTO sessions (user_id, token_hash, expires_at, ip, user_agent)
     VALUES ($1, $2, now() + ($3::text || ' days')::interval, $4, $5)
     RETURNING id, expires_at`,
    [userId, tokenHash, String(days), ip || null, (userAgent || '').slice(0, 400) || null],
  )
  return { token, expiresAt: rows[0].expires_at, sessionId: rows[0].id }
}

export async function revokeSessionByToken(token) {
  if (!token) return
  await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)])
}

export async function authFromToken(token) {
  if (!token) return null
  const { rows } = await query(
    `SELECT s.id AS session_id, s.expires_at, u.*
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1
     LIMIT 1`,
    [hashToken(token)],
  )
  const row = rows[0]
  if (!row) return null
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await query('DELETE FROM sessions WHERE id = $1', [row.session_id])
    return null
  }
  if (row.status !== 'active') return null
  await query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.session_id])
  return {
    sessionId: row.session_id,
    user: publicUser(row),
  }
}

export async function login(username, password, meta = {}) {
  const user = await findUserByUsername(username)
  if (!user) throw Object.assign(new Error('用户名或密码不对'), { status: 401 })
  if (user.status !== 'active') throw Object.assign(new Error('账号已停用'), { status: 403 })
  const ok = await verifyPassword(password, user.password_hash)
  if (!ok) throw Object.assign(new Error('用户名或密码不对'), { status: 401 })
  await query('UPDATE users SET last_login_at = now(), updated_at = now() WHERE id = $1', [user.id])
  const session = await createSession(user.id, meta)
  return { user: publicUser(user), ...session }
}

export async function registerWithInvite({ username, password, displayName, inviteCode }, meta = {}) {
  const cleanUser = String(username || '').trim()
  const cleanPass = String(password || '')
  const cleanName = String(displayName || cleanUser).trim().slice(0, 24) || cleanUser
  const code = String(inviteCode || '').trim().toUpperCase()

  if (!USERNAME_RE.test(cleanUser)) {
    throw Object.assign(new Error('用户名需 3–24 位字母数字或下划线'), { status: 400 })
  }
  if (cleanPass.length < 8 || cleanPass.length > 72) {
    throw Object.assign(new Error('密码需 8–72 位'), { status: 400 })
  }
  if (!code) throw Object.assign(new Error('需要邀请码才能注册'), { status: 400 })

  const passwordHash = await hashPassword(cleanPass)

  const result = await withTransaction(async (client) => {
    const inviteRes = await client.query(
      `SELECT * FROM invite_codes WHERE code = $1 FOR UPDATE`,
      [code],
    )
    const invite = inviteRes.rows[0]
    if (!invite || invite.revoked_at) {
      throw Object.assign(new Error('邀请码无效'), { status: 400 })
    }
    if (invite.expires_at && new Date(invite.expires_at).getTime() <= Date.now()) {
      throw Object.assign(new Error('邀请码已过期'), { status: 400 })
    }
    if (invite.max_uses > 0 && invite.used_count >= invite.max_uses) {
      throw Object.assign(new Error('邀请码已用完'), { status: 400 })
    }

    const exists = await client.query('SELECT 1 FROM users WHERE username = $1', [cleanUser])
    if (exists.rowCount) throw Object.assign(new Error('用户名已被占用'), { status: 409 })

    const userRes = await client.query(
      `INSERT INTO users (username, password_hash, display_name, role, status)
       VALUES ($1, $2, $3, 'user', 'active')
       RETURNING *`,
      [cleanUser, passwordHash, cleanName],
    )
    const user = userRes.rows[0]

    await client.query(
      `INSERT INTO invite_redemptions (invite_id, user_id) VALUES ($1, $2)`,
      [invite.id, user.id],
    )
    await client.query(
      `UPDATE invite_codes SET used_count = used_count + 1 WHERE id = $1`,
      [invite.id],
    )
    await client.query(
      `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
       VALUES ($1, 'user.register', 'user', $2, $3::jsonb, $4)`,
      [user.id, user.id, JSON.stringify({ inviteId: invite.id, code }), meta.ip || null],
    )
    return user
  })

  const session = await createSession(result.id, meta)
  return { user: publicUser(result), ...session }
}

export async function ensureBootstrapAdmin() {
  const { rows } = await query(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)
  if (rows.length) return null

  const username = String(process.env.ADMIN_USERNAME || 'admin').trim() || 'admin'
  let password = String(process.env.ADMIN_PASSWORD || '')
  if (!password || password === 'change-me-now') {
    password = randomBytes(12).toString('base64url')
    console.warn(`[dzpk] ADMIN_PASSWORD unset — generated once: ${password}`)
  }
  const passwordHash = await hashPassword(password)
  const displayName = '管理员'
  const { rows: created } = await query(
    `INSERT INTO users (username, password_hash, display_name, role, status)
     VALUES ($1, $2, $3, 'admin', 'active')
     ON CONFLICT (username) DO UPDATE
       SET role = 'admin', status = 'active', password_hash = EXCLUDED.password_hash, updated_at = now()
     RETURNING *`,
    [username, passwordHash, displayName],
  )
  const invite = newInviteCode()
  await query(
    `INSERT INTO invite_codes (code, created_by, max_uses, note)
     VALUES ($1, $2, 5, 'bootstrap seed')
     ON CONFLICT (code) DO NOTHING`,
    [invite, created[0].id],
  )
  console.log(`[dzpk] bootstrap admin ready: ${username}`)
  return publicUser(created[0])
}

export async function listUsers({ limit = 50, offset = 0, q = '' } = {}) {
  const needle = String(q || '').trim()
  const params = []
  let where = ''
  if (needle) {
    params.push(`%${needle}%`)
    where = `WHERE username ILIKE $1 OR display_name ILIKE $1`
  }
  params.push(Math.min(200, Math.max(1, Number(limit) || 50)))
  params.push(Math.max(0, Number(offset) || 0))
  const { rows } = await query(
    `SELECT id, username, display_name, role, status, created_at, last_login_at
     FROM users
     ${where}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  )
  return rows.map(publicUser)
}

export async function setUserStatus(userId, status, actorId, ip) {
  if (!['active', 'disabled'].includes(status)) {
    throw Object.assign(new Error('无效状态'), { status: 400 })
  }
  const { rows } = await query(
    `UPDATE users SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`,
    [userId, status],
  )
  if (!rows[0]) throw Object.assign(new Error('用户不存在'), { status: 404 })
  if (status === 'disabled') {
    await query('DELETE FROM sessions WHERE user_id = $1', [userId])
  }
  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
     VALUES ($1, 'user.status', 'user', $2, $3::jsonb, $4)`,
    [actorId, userId, JSON.stringify({ status }), ip || null],
  )
  return publicUser(rows[0])
}

export async function createInvite({ createdBy, maxUses = 1, note = '', expiresAt = null }, ip) {
  const code = newInviteCode()
  const { rows } = await query(
    `INSERT INTO invite_codes (code, created_by, max_uses, note, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [code, createdBy, Math.max(0, Number(maxUses) || 1), String(note || '').slice(0, 200), expiresAt],
  )
  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
     VALUES ($1, 'invite.create', 'invite', $2, $3::jsonb, $4)`,
    [createdBy, rows[0].id, JSON.stringify({ code, maxUses: rows[0].max_uses }), ip || null],
  )
  return rows[0]
}

export async function listInvites({ limit = 50, offset = 0 } = {}) {
  const { rows } = await query(
    `SELECT i.*, u.username AS created_by_username
     FROM invite_codes i
     LEFT JOIN users u ON u.id = i.created_by
     ORDER BY i.created_at DESC
     LIMIT $1 OFFSET $2`,
    [Math.min(200, Math.max(1, Number(limit) || 50)), Math.max(0, Number(offset) || 0)],
  )
  return rows
}

export async function revokeInvite(inviteId, actorId, ip) {
  const { rows } = await query(
    `UPDATE invite_codes SET revoked_at = now()
     WHERE id = $1 AND revoked_at IS NULL
     RETURNING *`,
    [inviteId],
  )
  if (!rows[0]) throw Object.assign(new Error('邀请码不存在或已作废'), { status: 404 })
  await query(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
     VALUES ($1, 'invite.revoke', 'invite', $2, '{}'::jsonb, $3)`,
    [actorId, inviteId, ip || null],
  )
  return rows[0]
}
