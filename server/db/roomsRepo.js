import { query } from './pool.js'

export async function upsertLiveRoom({
  id,
  code,
  hostUserId = null,
  mode = 'human',
  status = 'open',
  title = '',
  config = {},
  seatCount = 0,
  playerCount = 0,
  humanCount = 0,
  meta = {},
}) {
  const { rows } = await query(
    `INSERT INTO rooms (
       id, code, host_user_id, mode, status, title, config,
       seat_count, player_count, human_count, meta, updated_at, closed_at
     ) VALUES (
       COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7::jsonb,
       $8, $9, $10, $11::jsonb, now(),
       CASE WHEN $5 = 'closed' THEN now() ELSE NULL END
     )
     ON CONFLICT (code) DO UPDATE SET
       host_user_id = COALESCE(EXCLUDED.host_user_id, rooms.host_user_id),
       mode = EXCLUDED.mode,
       status = EXCLUDED.status,
       title = EXCLUDED.title,
       config = EXCLUDED.config,
       seat_count = EXCLUDED.seat_count,
       player_count = EXCLUDED.player_count,
       human_count = EXCLUDED.human_count,
       meta = EXCLUDED.meta,
       updated_at = now(),
       closed_at = CASE
         WHEN EXCLUDED.status = 'closed' THEN COALESCE(rooms.closed_at, now())
         ELSE NULL
       END
     RETURNING *`,
    [
      id || null,
      code,
      hostUserId,
      mode,
      status,
      title || '',
      JSON.stringify(config || {}),
      seatCount,
      playerCount,
      humanCount,
      JSON.stringify(meta || {}),
    ],
  )
  return rows[0]
}

export async function closeRoomByCode(code, meta = {}) {
  const { rows } = await query(
    `UPDATE rooms
     SET status = 'closed',
         updated_at = now(),
         closed_at = COALESCE(closed_at, now()),
         meta = meta || $2::jsonb
     WHERE code = $1
     RETURNING *`,
    [code, JSON.stringify(meta)],
  )
  return rows[0] || null
}

export async function getRoomByCode(code) {
  const { rows } = await query('SELECT * FROM rooms WHERE code = $1', [code])
  return rows[0] || null
}

export async function listRooms({
  status = null,
  mode = null,
  limit = 50,
  offset = 0,
  q = '',
} = {}) {
  const clauses = []
  const params = []
  if (status) {
    params.push(status)
    clauses.push(`status = $${params.length}`)
  }
  if (mode) {
    params.push(mode)
    clauses.push(`mode = $${params.length}`)
  }
  const needle = String(q || '').trim()
  if (needle) {
    params.push(`%${needle}%`)
    clauses.push(`(code ILIKE $${params.length} OR title ILIKE $${params.length})`)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  params.push(Math.min(200, Math.max(1, Number(limit) || 50)))
  params.push(Math.max(0, Number(offset) || 0))
  const { rows } = await query(
    `SELECT r.*, u.username AS host_username, u.display_name AS host_display_name
     FROM rooms r
     LEFT JOIN users u ON u.id = r.host_user_id
     ${where}
     ORDER BY r.updated_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  )
  return rows
}

export async function insertHandRecord({ roomId, roomCode, handNo, board, result }) {
  const { rows } = await query(
    `INSERT INTO hand_records (room_id, room_code, hand_no, board, result)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
     RETURNING id`,
    [roomId, roomCode, handNo, JSON.stringify(board || []), JSON.stringify(result || {})],
  )
  return rows[0]
}

export async function listHandsByRoomCode(code, { limit = 50 } = {}) {
  const { rows } = await query(
    `SELECT id, room_id, room_code, hand_no, board, result, created_at
     FROM hand_records
     WHERE room_code = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [String(code || ''), Math.min(100, Math.max(1, Number(limit) || 50))],
  )
  return rows
}

export async function listHandsByUserId(userId, { limit = 50 } = {}) {
  const { rows } = await query(
    `SELECT id, room_id, room_code, hand_no, board, result, created_at
     FROM hand_records
     WHERE result -> 'players' @> $1::jsonb
     ORDER BY created_at DESC
     LIMIT $2`,
    [JSON.stringify([{ userId }]), Math.min(100, Math.max(1, Number(limit) || 50))],
  )
  return rows
}

export async function listRoomsByHostUserId(userId, { limit = 50 } = {}) {
  const { rows } = await query(
    `SELECT r.*, u.username AS host_username, u.display_name AS host_display_name
     FROM rooms r
     LEFT JOIN users u ON u.id = r.host_user_id
     WHERE r.host_user_id = $1
     ORDER BY r.updated_at DESC
     LIMIT $2`,
    [userId, Math.min(100, Math.max(1, Number(limit) || 50))],
  )
  return rows
}

export async function roomStats() {
  const { rows } = await query(
    `SELECT
       count(*) FILTER (WHERE status <> 'closed')::int AS open_rooms,
       count(*) FILTER (WHERE status = 'live')::int AS live_rooms,
       count(*) FILTER (WHERE mode = 'bots' AND status <> 'closed')::int AS bot_rooms,
       count(*) FILTER (WHERE mode = 'human' AND status <> 'closed')::int AS human_rooms,
       count(*)::int AS total_rooms
     FROM rooms`,
  )
  const users = await query(
    `SELECT
       count(*)::int AS users_total,
       count(*) FILTER (WHERE status = 'active')::int AS users_active,
       count(*) FILTER (WHERE role = 'admin')::int AS admins
     FROM users`,
  )
  const invites = await query(
    `SELECT
       count(*) FILTER (WHERE revoked_at IS NULL)::int AS invites_active,
       count(*) FILTER (
         WHERE revoked_at IS NULL
           AND (max_uses = 0 OR used_count < max_uses)
           AND (expires_at IS NULL OR expires_at > now())
       )::int AS invites_usable
     FROM invite_codes`,
  )
  let traffic = null
  try {
    const { siteTrafficStats } = await import('./metricsRepo.js')
    traffic = await siteTrafficStats()
  } catch (error) {
    console.error('[dzpk] site traffic stats', error)
  }
  return { rooms: rows[0], users: users.rows[0], invites: invites.rows[0], traffic }
}
