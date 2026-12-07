import { query } from '../db/pool.js'

export const SETTING_REGISTER_EMAIL_MASTER_CODE = 'register_email_master_code'
export const ROOM_SECURITY_DEFAULTS = Object.freeze({
  maxGuestBots: 5,
  maxOpenRooms: 10,
  maxWsMessageKb: 64,
  dailyRebuyCap: 500000,
})
const ROOM_SECURITY_KEYS = {
  maxGuestBots: 'max_guest_bots',
  maxOpenRooms: 'max_open_rooms',
  maxWsMessageKb: 'max_ws_message_kb',
  dailyRebuyCap: 'daily_rebuy_cap',
}

const cache = new Map()
const CACHE_MS = 3000

function normalizeMasterCode(raw) {
  const code = String(raw || '').trim()
  return /^\d{6}$/.test(code) ? code : ''
}

function envMasterCode() {
  return normalizeMasterCode(process.env.REGISTER_EMAIL_MASTER_CODE)
}

export function invalidateSettingCache(key) {
  if (key) cache.delete(key)
  else cache.clear()
}

async function readSetting(key) {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  const { rows } = await query(`SELECT value FROM app_settings WHERE key = $1`, [key])
  const value = rows[0] ? String(rows[0].value ?? '') : null
  cache.set(key, { value, at: Date.now() })
  return value
}

async function writeSetting(key, value, actorId = null) {
  await query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by)
     VALUES ($1, $2, now(), $3)
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value,
           updated_at = now(),
           updated_by = EXCLUDED.updated_by`,
    [key, String(value ?? ''), actorId || null],
  )
  invalidateSettingCache(key)
}

/** Effective register bypass code: DB row wins; else env. Empty disables. */
export async function getRegisterEmailMasterCode() {
  const stored = await readSetting(SETTING_REGISTER_EMAIL_MASTER_CODE)
  if (stored != null) return normalizeMasterCode(stored)
  return envMasterCode()
}

export async function getAdminSettings() {
  const { rows } = await query(
    `SELECT key, value, updated_at, updated_by
     FROM app_settings
     WHERE key = ANY($1::text[])`,
    [[SETTING_REGISTER_EMAIL_MASTER_CODE, ...Object.values(ROOM_SECURITY_KEYS)]],
  )
  const values = new Map(rows.map((row) => [row.key, row.value]))
  const row = rows.find((item) => item.key === SETTING_REGISTER_EMAIL_MASTER_CODE)
  const stored = row ? String(row.value ?? '') : null
  const registerEmailMasterCode =
    stored != null ? normalizeMasterCode(stored) : envMasterCode()
  return {
    registerEmailMasterCode,
    registerEmailMasterCodeSource: row ? 'database' : envMasterCode() ? 'env' : 'none',
    updatedAt: row?.updated_at || null,
    maxGuestBots: boundedSetting(
      values.get(ROOM_SECURITY_KEYS.maxGuestBots),
      ROOM_SECURITY_DEFAULTS.maxGuestBots,
      0,
      8,
    ),
    maxOpenRooms: boundedSetting(
      values.get(ROOM_SECURITY_KEYS.maxOpenRooms),
      ROOM_SECURITY_DEFAULTS.maxOpenRooms,
      1,
      100,
    ),
    maxWsMessageKb: boundedSetting(
      values.get(ROOM_SECURITY_KEYS.maxWsMessageKb),
      ROOM_SECURITY_DEFAULTS.maxWsMessageKb,
      32,
      256,
    ),
    dailyRebuyCap: boundedSetting(
      values.get(ROOM_SECURITY_KEYS.dailyRebuyCap),
      ROOM_SECURITY_DEFAULTS.dailyRebuyCap,
      0,
      100_000_000,
    ),
  }
}

export async function getRoomSecuritySettings() {
  const values = await Promise.all(
    Object.entries(ROOM_SECURITY_KEYS).map(async ([name, key]) => [name, await readSetting(key)]),
  )
  const settings = Object.fromEntries(values)
  return {
    maxGuestBots: boundedSetting(
      settings.maxGuestBots,
      ROOM_SECURITY_DEFAULTS.maxGuestBots,
      0,
      8,
    ),
    maxOpenRooms: boundedSetting(
      settings.maxOpenRooms,
      ROOM_SECURITY_DEFAULTS.maxOpenRooms,
      1,
      100,
    ),
    maxWsMessageKb: boundedSetting(
      settings.maxWsMessageKb,
      ROOM_SECURITY_DEFAULTS.maxWsMessageKb,
      32,
      256,
    ),
    dailyRebuyCap: boundedSetting(
      settings.dailyRebuyCap,
      ROOM_SECURITY_DEFAULTS.dailyRebuyCap,
      0,
      100_000_000,
    ),
  }
}

function boundedSetting(raw, fallback, min, max) {
  const value = Number(raw)
  return Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback
}

export async function updateAdminSettings(
  { registerEmailMasterCode, maxGuestBots, maxOpenRooms, maxWsMessageKb, dailyRebuyCap } = {},
  actorId = null,
) {
  if (registerEmailMasterCode !== undefined) {
    const next = String(registerEmailMasterCode ?? '').trim()
    if (next && !/^\d{6}$/.test(next)) {
      throw Object.assign(new Error('万能验证码需为 6 位数字，或留空关闭'), { status: 400 })
    }
    await writeSetting(SETTING_REGISTER_EMAIL_MASTER_CODE, next, actorId)
    await query(
      `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
       VALUES ($1, 'settings.register_email_master_code', 'setting', $2, $3::jsonb, NULL)`,
      [
        actorId || null,
        SETTING_REGISTER_EMAIL_MASTER_CODE,
        JSON.stringify({ enabled: Boolean(next) }),
      ],
    )
  }
  const updates = [
    ['maxGuestBots', maxGuestBots, 0, 8],
    ['maxOpenRooms', maxOpenRooms, 1, 100],
    ['maxWsMessageKb', maxWsMessageKb, 32, 256],
    ['dailyRebuyCap', dailyRebuyCap, 0, 100_000_000],
  ]
  const changed = {}
  for (const [name, raw, min, max] of updates) {
    if (raw === undefined) continue
    const value = Number(raw)
    if (
      raw === null ||
      String(raw).trim() === '' ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    ) {
      throw Object.assign(new Error(`${name} 设置超出允许范围`), { status: 400 })
    }
    changed[name] = value
  }
  if (Object.keys(changed).length) {
    for (const [name, value] of Object.entries(changed)) {
      await writeSetting(ROOM_SECURITY_KEYS[name], value, actorId)
    }
    await query(
      `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, detail, ip)
       VALUES ($1, 'settings.room_security', 'setting', 'room_security', $2::jsonb, NULL)`,
      [actorId || null, JSON.stringify(changed)],
    )
  }
  return getAdminSettings()
}
