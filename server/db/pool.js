import pg from 'pg'

const { Pool } = pg

let pool = null

export function getDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  const user = process.env.PGUSER || 'dzpk'
  const password = process.env.PGPASSWORD || 'dzpk'
  const host = process.env.PGHOST || '127.0.0.1'
  const port = process.env.PGPORT || '5432'
  const database = process.env.PGDATABASE || 'dzpk'
  return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`
}

export function getPool() {
  if (pool) return pool
  pool = new Pool({
    connectionString: getDatabaseUrl(),
    max: Number(process.env.PG_POOL_MAX || 20),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 8_000,
  })
  pool.on('error', (error) => {
    console.error('[dzpk] postgres pool error', error)
  })
  return pool
}

export async function query(text, params) {
  return getPool().query(text, params)
}

export async function withTransaction(fn) {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // ignore
    }
    throw error
  } finally {
    client.release()
  }
}

export async function closePool() {
  if (!pool) return
  const current = pool
  pool = null
  await current.end()
}
