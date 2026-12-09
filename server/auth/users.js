import { randomBytes, randomInt } from 'node:crypto'
import { validateDisplayName, validateQqEmail } from '../../shared/names.js'
import { query, withTransaction } from '../db/pool.js'
import { hashPassword, hashToken, newInviteCode, newSessionToken, verifyPassword } from './crypto.js'
import { mailConfigured, sendQqVerificationEmailSoon } from './mail.js'
import { getRegisterEmailMasterCode } from './settings.js'

const SESSION_DAYS = () => Math.max(1, Number(process.env.SESSION_DAYS || 15))
const CODE_TTL_MS = 5 * 60 * 1000
const CODE_COOLDOWN_MS = 60 * 1000
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const loginBuckets = new Map()
let loginBucketsPrunedAt = 0

function normalizedIp(raw) {
  return String(raw || 'unknown').trim().slice(0, 128) || 'unknown'
}

function loginKeys(ip, login) {
  return [
    { key: hashToken(`login-ip:${ip}`), max: 30 },
    {
      key: hashToken(
        `login-account:${ip}:${String(login || '').trim().toLowerCase().slice(0, 320)}`,
      ),
      max: 5,
    },
  ]
}

function pruneLoginBuckets(now = Date.now()) {
  if (now - loginBucketsPrunedAt < 60_000 && loginBuckets.size <= 20_000) return
  loginBucketsPrunedAt = now
  for (const [key, bucket] of loginBuckets) {
    if (bucket.windowEndsAt <= now) loginBuckets.delete(key)
  }
  while (loginBuckets.size > 20_000) loginBuckets.delete(loginBuckets.keys().next().value)
}

function assertLoginAllowed(keys) {
  const now = Date.now()
  pruneLoginBuckets(now)
  if (keys.some(({ key }) => (loginBuckets.get(key)?.blockedUntil || 0) > now)) {
    throw Object.assign(new Error('登录尝试过多，请 15 分钟后再试'), { status: 429 })
  }
}

function recordFailedLogin(keys) {
  const now = Date.now()
  for (const { key, max } of keys) {
    let bucket = loginBuckets.get(key)
    if (!bucket || bucket.windowEndsAt <= now) {
      bucket = { failures: 0, windowEndsAt: now + LOGIN_WINDOW_MS, blockedUntil: 0 }
    }
    bucket.failures += 1
    if (bucket.failures >= max) bucket.blockedUntil = now + LOGIN_WINDOW_MS
    loginBuckets.delete(key)
    loginBuckets.set(key, bucket)
  }
  pruneLoginBuckets(now)
}

function clearAccountLoginFailures(keys) {
  if (keys[1]) loginBuckets.delete(keys[1].key)
}

export function publicUser(row) {
  if (!row) return null
  return {
    id: row.id,
    username: row.username,
    email: row.email || null,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    lastSeenAt: row.last_seen_at || null,
  }
}

export async function findUserByUsername(username) {
  const { rows } = await query('SELECT * FROM users WHERE username = $1', [String(username || '').trim()])
  return rows[0] || null
}

export async function findUserByEmail(email) {
  const { rows } = await query('SELECT * FROM users WHERE email = $1', [String(email || '').trim().toLowerCase()])
  return rows[0] || null
}

export async function findUserByLogin(login) {
  const value = String(login || '').trim()
  if (!value) return null
  if (value.includes('@')) return findUserByEmail(value.toLowerCase())
  return findUserByUsername(value)
}

export async function findUserById(id) {
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [id])
  return rows[0] || null
}

export async function getUserLastSeenAt(userId) {
  const { rows } = await query(
    `SELECT last_seen_at
     FROM sessions
     WHERE user_id = $1
     ORDER BY last_seen_at DESC
     LIMIT 1`,
    [userId],
  )
  return rows[0]?.last_seen_at || null
}

export async function createSession(userId, { ip, userAgent } = {}) {
  // Single-session / kick-previous: a new login replaces every older session.
  await query('DELETE FROM sessions WHERE user_id = $1', [userId])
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

/** Accounts with a fresh session heartbeat — fallback “已登录” for admin. */
export async function listRecentSessionPresence({ withinSeconds = 120 } = {}) {
  const windowSec = Math.min(600, Math.max(30, Number(withinSeconds) || 120))
  const { rows } = await query(
    `SELECT DISTINCT ON (u.id)
       u.id AS user_id,
       u.display_name,
       u.username,
       s.last_seen_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.expires_at > now()
       AND s.last_seen_at > now() - ($1::text || ' seconds')::interval
       AND u.status = 'active'
     ORDER BY u.id, s.last_seen_at DESC`,
    [String(windowSec)],
  )
  return rows.map((row) => ({
    userId: row.user_id,
    name: row.display_name || row.username || '用户',
    status: 'online',
    connected: true,
    roomCode: null,
    mode: null,
    stage: null,
    seat: null,
    stack: null,
    at: row.last_seen_at ? new Date(row.last_seen_at).getTime() : Date.now(),
    source: 'session',
  }))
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
    expiresAt: row.expires_at,
    user: publicUser(row),
  }
}

export async function login(username, password, meta = {}) {
  const ip = normalizedIp(meta.ip)
  const keys = loginKeys(ip, username)
  assertLoginAllowed(keys)
  const passwordValue = String(password || '')
  if (String(username || '').length > 320 || passwordValue.length > 72) {
    recordFailedLogin(keys)
    throw Object.assign(new Error('邮箱/账号或密码不对'), { status: 401 })
  }
  try {
    const user = await findUserByLogin(username)
    if (!user || user.status !== 'active' || !(await verifyPassword(passwordValue, user.password_hash))) {
      throw Object.assign(new Error('邮箱/账号或密码不对'), { status: 401 })
    }
    await query('UPDATE users SET last_login_at = now(), updated_at = now() WHERE id = $1', [user.id])
    const session = await createSession(user.id, { ...meta, ip })
    clearAccountLoginFailures(keys)
    return { user: publicUser(user), ...session }
  } catch (error) {
    if (error?.status === 401) recordFailedLogin(keys)
    throw error
  }
}

function sixDigitCode() {
  return String(randomInt(100000, 1000000))
}

export async function requestRegisterEmailCode(emailRaw, meta = {}) {
  const emailCheck = validateQqEmail(emailRaw)
  if (!emailCheck.ok) throw Object.assign(new Error(emailCheck.error), { status: 400 })

  const email = emailCheck.email
  const existing = await findUserByEmail(email)
  if (existing) throw Object.assign(new Error('该 QQ 邮箱已注册'), { status: 409 })

  // No SMTP: still allow the register form when a master code is configured.
  if (!mailConfigured()) {
    if (!(await getRegisterEmailMasterCode())) {
      throw Object.assign(new Error('邮件服务未配置，请联系管理员'), { status: 503 })
    }
    return {
      ok: true,
      email,
      expiresInSec: Math.floor(CODE_TTL_MS / 1000),
      mailSkipped: true,
    }
  }

  const code = sixDigitCode()
  const codeHash = hashToken(code)
  const ip = normalizedIp(meta.ip)
  await withTransaction(async (client) => {
    const lockKeys = [`email-send-ip:${ip}`, `email-send-to:${email}`].sort()
    for (const key of lockKeys) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
    }
    const count = await client.query(
      `SELECT count(*)::int AS count
       FROM email_verifications
       WHERE ip = $1 AND created_at >= now() - interval '24 hours'`,
      [ip],
    )
    if ((count.rows[0]?.count || 0) >= 20) {
      throw Object.assign(new Error('此网络地址 24 小时内最多发送 20 次验证码'), { status: 429 })
    }
    const recent = await client.query(
      `SELECT created_at FROM email_verifications
       WHERE email = $1 AND purpose = 'register'
       ORDER BY created_at DESC LIMIT 1`,
      [email],
    )
    if (recent.rows[0]) {
      const elapsed = Date.now() - new Date(recent.rows[0].created_at).getTime()
      if (elapsed < CODE_COOLDOWN_MS) {
        const wait = Math.ceil((CODE_COOLDOWN_MS - elapsed) / 1000)
        throw Object.assign(new Error(`发送太频繁，请 ${wait} 秒后再试`), { status: 429 })
      }
    }
    await client.query(
      `INSERT INTO email_verifications (email, purpose, code_hash, expires_at, ip)
       VALUES ($1, 'register', $2, now() + ($3::text || ' milliseconds')::interval, $4)`,
      [email, codeHash, String(CODE_TTL_MS), ip],
    )
  })
  // QQ SMTP often takes several seconds; respond first, deliver in the background.
  sendQqVerificationEmailSoon(email, code)
  return { ok: true, email, expiresInSec: Math.floor(CODE_TTL_MS / 1000) }
}

async function consumeRegisterEmailCode(client, email, codeRaw) {
  const code = String(codeRaw || '').trim()
  if (!/^\d{6}$/.test(code)) {
    throw Object.assign(new Error('请输入 6 位邮箱验证码'), { status: 400 })
  }
  const master = await getRegisterEmailMasterCode()
  if (master && code === master) return

  const { rows } = await client.query(
    `SELECT * FROM email_verifications
     WHERE email = $1 AND purpose = 'register' AND consumed_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE`,
    [email],
  )
  const row = rows[0]
  if (!row) throw Object.assign(new Error('请先获取邮箱验证码'), { status: 400 })
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw Object.assign(new Error('验证码已过期，请重新获取'), { status: 400 })
  }
  if (row.attempts >= 8) {
    throw Object.assign(new Error('验证码尝试过多，请重新获取'), { status: 400 })
  }
  await client.query(`UPDATE email_verifications SET attempts = attempts + 1 WHERE id = $1`, [row.id])
  if (row.code_hash !== hashToken(code)) {
    // Return the validation failure so the surrounding transaction can commit
    // the attempt counter before the API responds with the error.
    return Object.assign(new Error('邮箱验证码不正确'), { status: 400 })
  }
  await client.query(`UPDATE email_verifications SET consumed_at = now() WHERE id = $1`, [row.id])
  return null
}

export async function registerWithInvite(
  { email, emailCode, password, displayName, inviteCode },
  meta = {},
) {
  const emailCheck = validateQqEmail(email)
  if (!emailCheck.ok) throw Object.assign(new Error(emailCheck.error), { status: 400 })
  const nameCheck = validateDisplayName(displayName)
  if (!nameCheck.ok) throw Object.assign(new Error(nameCheck.error), { status: 400 })

  const cleanPass = String(password || '')
  const invite = String(inviteCode || '').trim().toUpperCase()
  if (cleanPass.length < 8 || cleanPass.length > 72) {
    throw Object.assign(new Error('密码需 8–72 位'), { status: 400 })
  }
  if (!invite) throw Object.assign(new Error('需要邀请码才能注册'), { status: 400 })

  const qqEmail = emailCheck.email
  const cleanName = nameCheck.name
  const registrationIp = normalizedIp(meta.ip)
  // Login id = QQ email; keeps one identity for mid-scale accounts.
  const username = qqEmail

  const result = await withTransaction(async (client) => {
    // Serialize registrations per client IP so simultaneous requests cannot
    // race past the rolling 24-hour account creation cap.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `register-ip:${registrationIp}`,
    ])
    const rate = await client.query(
      `SELECT count(*)::int AS count
       FROM audit_logs
       WHERE action = 'user.register'
         AND ip = $1
         AND created_at >= now() - interval '24 hours'`,
      [registrationIp],
    )
    if ((rate.rows[0]?.count || 0) >= 5) {
      throw Object.assign(new Error('此网络地址 24 小时内最多注册 5 个账号'), { status: 429 })
    }

    const emailCodeError = await consumeRegisterEmailCode(client, qqEmail, emailCode)
    if (emailCodeError) return { error: emailCodeError }

    const inviteRes = await client.query(`SELECT * FROM invite_codes WHERE code = $1 FOR UPDATE`, [
      invite,
    ])
    const inviteRow = inviteRes.rows[0]
    if (!inviteRow || inviteRow.revoked_at) {
      throw Object.assign(new Error('邀请码无效'), { status: 400 })
    }
    if (inviteRow.expires_at && new Date(inviteRow.expires_at).getTime() <= Date.now()) {
      throw Object.assign(new Error('邀请码已过期'), { status: 400 })
    }
    if (inviteRow.max_uses > 0 && inviteRow.used_count >= inviteRow.max_uses) {
      throw Object.assign(new Error('邀请码已用完'), { status: 400 })
    }

    const exists = await client.query(
      `SELECT 1 FROM users WHERE username = $1 OR email = $2`,
      [username, qqEmail],
    )
    if (exists.rowCount) throw Object.assign(new Error('该 QQ 邮箱已注册'), { status: 409 })

    const passwordHash = await hashPassword(cleanPass)
    const userRes = await client.query(
      `INSERT INTO users (username, email, password_hash, display_name, role, status)
       VALUES ($1, $2, $3, $4, 'user', 'active')
       RETURNING *`,
      [username, qqEmail, passwordHash, cleanName],
    )
    const user = userRes.rows[0]

    await client.query(`INSERT INTO invite_redemptions (invite_id, user_id) VALUES ($1, $2)`, [
      inviteRow.id,
      user.id,
    ])
    await client.query(`UPDATE invite_codes SET used_count = used_count + 1 WHERE id = $1`, [
      inviteRow.id,
    ])
    await client.query(
      `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
       VALUES ($1, 'user.register', 'user', $2, $3::jsonb, $4)`,
      [
        user.id,
        user.id,
        JSON.stringify({ inviteId: inviteRow.id, code: invite, email: qqEmail }),
        registrationIp,
      ],
    )
    return { user }
  })

  if (result.error) throw result.error
  const session = await createSession(result.user.id, meta)
  return { user: publicUser(result.user), ...session }
}

export async function changeDisplayName(userId, displayName) {
  const user = await findUserById(userId)
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 })
  if (user.status !== 'active') {
    throw Object.assign(new Error('账号已停用'), { status: 403 })
  }
  const nameCheck = validateDisplayName(displayName)
  if (!nameCheck.ok) throw Object.assign(new Error(nameCheck.error), { status: 400 })
  if (nameCheck.name === user.display_name) {
    return publicUser(user)
  }
  const { rows } = await query(
    `UPDATE users
     SET display_name = $2, updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [userId, nameCheck.name],
  )
  return publicUser(rows[0])
}

export async function changePassword(userId, currentPassword, nextPassword) {
  const user = await findUserById(userId)
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 })
  const ok = await verifyPassword(currentPassword, user.password_hash)
  if (!ok) throw Object.assign(new Error('当前密码不对'), { status: 400 })
  const next = String(nextPassword || '')
  if (next.length < 8 || next.length > 72) {
    throw Object.assign(new Error('新密码需 8–72 位'), { status: 400 })
  }
  if (next === String(currentPassword || '')) {
    throw Object.assign(new Error('新密码不能与当前密码相同'), { status: 400 })
  }
  const passwordHash = await hashPassword(next)
  await query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [
    userId,
    passwordHash,
  ])
  // createSession() will wipe remaining sessions when the caller re-issues one.
  await query(`DELETE FROM sessions WHERE user_id = $1`, [userId])
  return true
}

/**
 * Admin-only direct reset: overwrite the password without the old one.
 * Old sessions are wiped; the caller should kick live sockets afterwards.
 */
export async function resetPasswordByAdmin(userId, nextPassword) {
  const user = await findUserById(userId)
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 })
  const next = String(nextPassword || '')
  if (next.length < 8 || next.length > 72) {
    throw Object.assign(new Error('新密码需 8–72 位'), { status: 400 })
  }
  const passwordHash = await hashPassword(next)
  await query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [
    userId,
    passwordHash,
  ])
  await query(`DELETE FROM sessions WHERE user_id = $1`, [userId])
  return true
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
    where = `WHERE u.username ILIKE $1 OR u.display_name ILIKE $1 OR COALESCE(u.email::text, '') ILIKE $1`
  }
  params.push(Math.min(200, Math.max(1, Number(limit) || 50)))
  params.push(Math.max(0, Number(offset) || 0))
  const { rows } = await query(
    `SELECT u.id, u.username, u.email, u.display_name, u.role, u.status,
            u.created_at, u.last_login_at, s.last_seen_at
     FROM users u
     LEFT JOIN LATERAL (
       SELECT last_seen_at
       FROM sessions
       WHERE user_id = u.id
       ORDER BY last_seen_at DESC
       LIMIT 1
     ) s ON true
     ${where}
     ORDER BY u.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  )
  return rows.map(publicUser)
}

export async function setUserStatus(userId, status, actorId, ip) {
  if (!['active', 'disabled'].includes(status)) {
    throw Object.assign(new Error('无效状态'), { status: 400 })
  }
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE users SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [userId, status],
    )
    if (!rows[0]) throw Object.assign(new Error('用户不存在'), { status: 404 })
    if (status === 'disabled') {
      await client.query('DELETE FROM sessions WHERE user_id = $1', [userId])
    }
    await client.query(
      `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
       VALUES ($1, 'user.status', 'user', $2, $3::jsonb, $4)`,
      [actorId, userId, JSON.stringify({ status }), ip || null],
    )
    return publicUser(rows[0])
  })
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
