import { ensureBootstrapAdmin } from './auth/users.js'
import { migrate } from './db/migrate.js'
import { getPool } from './db/pool.js'

export async function bootDatabase() {
  const pool = getPool()
  await pool.query('SELECT 1')
  await migrate()
  await ensureBootstrapAdmin()
  console.log('[dzpk] database ready')
}
