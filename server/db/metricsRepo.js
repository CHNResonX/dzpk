import { query } from './pool.js'

const SH_TZ = 'Asia/Shanghai'

export async function recordVisit({ visitorId, userId = null, path = '/', ip = null, userAgent = '' }) {
  const vid = String(visitorId || '').trim().slice(0, 80)
  if (!vid) return null
  const { rows } = await query(
    `INSERT INTO site_visits (visitor_id, user_id, path, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, created_at`,
    [
      vid,
      userId || null,
      String(path || '/').slice(0, 200),
      ip ? String(ip).slice(0, 64) : null,
      String(userAgent || '').slice(0, 400) || null,
    ],
  )
  return rows[0] || null
}

/** Aggregate visit / DAU figures in Asia/Shanghai calendar days. */
export async function siteTrafficStats() {
  const { rows: today } = await query(
    `SELECT
       count(*)::int AS visits_today,
       count(DISTINCT visitor_id)::int AS dau_today,
       count(DISTINCT user_id)::int AS logged_in_dau_today
     FROM site_visits
     WHERE (created_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date`,
    [SH_TZ],
  )
  const { rows: week } = await query(
    `SELECT
       count(*)::int AS visits_7d,
       count(DISTINCT visitor_id)::int AS dau_7d_unique
     FROM site_visits
     WHERE created_at >= ((now() AT TIME ZONE $1)::date - 6) AT TIME ZONE $1`,
    [SH_TZ],
  )
  const { rows: series } = await query(
    `SELECT
       (created_at AT TIME ZONE $1)::date AS day,
       count(*)::int AS visits,
       count(DISTINCT visitor_id)::int AS dau
     FROM site_visits
     WHERE created_at >= ((now() AT TIME ZONE $1)::date - 6) AT TIME ZONE $1
     GROUP BY 1
     ORDER BY 1 ASC`,
    [SH_TZ],
  )
  return {
    today: today[0] || { visits_today: 0, dau_today: 0, logged_in_dau_today: 0 },
    week: week[0] || { visits_7d: 0, dau_7d_unique: 0 },
    last7Days: series,
    timezone: SH_TZ,
  }
}
