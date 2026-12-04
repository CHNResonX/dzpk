import { query } from '../db/pool.js'

export const SETTING_REGISTER_EMAIL_MASTER_CODE = 'register_email_master_code'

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
     WHERE key = $1`,
    [SETTING_REGISTER_EMAIL_MASTER_CODE],
  )
  const row = rows[0]
  const stored = row ? String(row.value ?? '') : null
  const registerEmailMasterCode =
    stored != null ? normalizeMasterCode(stored) : envMasterCode()
  return {
    registerEmailMasterCode,
    registerEmailMasterCodeSource: row ? 'database' : envMasterCode() ? 'env' : 'none',
    updatedAt: row?.updated_at || null,
  }
}

export async function updateAdminSettings({ registerEmailMasterCode } = {}, actorId = null) {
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
  return getAdminSettings()
}
