import { query, withTransaction } from './pool.js'

export const INITIAL_ACCOUNT_CHIPS = 100_000

function safeChips(value) {
  const amount = Number(value)
  return Number.isSafeInteger(amount) ? Math.max(0, amount) : 0
}

export async function getAccountChipBalance(userId) {
  await query(
    `INSERT INTO account_chip_wallets (user_id, balance)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, INITIAL_ACCOUNT_CHIPS],
  )
  const { rows } = await query(
    'SELECT balance FROM account_chip_wallets WHERE user_id = $1',
    [userId],
  )
  return safeChips(rows[0]?.balance)
}

export async function setAccountChipBalance(userId, balance) {
  const next = safeChips(balance)
  await query(
    `INSERT INTO account_chip_wallets (user_id, balance, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (user_id) DO UPDATE
       SET balance = EXCLUDED.balance, updated_at = now()`,
    [userId, next],
  )
  return next
}

/** Idempotent daily top-up grant keyed to a persisted room action. */
export async function grantAccountRebuy(userId, eventKey, requestedAmount, dailyCap) {
  const requested = safeChips(requestedAmount)
  const cap = safeChips(dailyCap)
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `account-rebuy:${userId}`,
    ])
    const existing = await client.query(
      `SELECT amount FROM account_rebuy_grants
       WHERE user_id = $1 AND event_key = $2`,
      [userId, eventKey],
    )
    if (existing.rows[0]) return safeChips(existing.rows[0].amount)

    const used = await client.query(
      `SELECT COALESCE(sum(amount), 0)::numeric AS amount
       FROM account_rebuy_grants
       WHERE user_id = $1 AND created_at >= now() - interval '24 hours'`,
      [userId],
    )
    const alreadyGranted = safeChips(used.rows[0]?.amount)
    const amount = Math.min(requested, Math.max(0, cap - alreadyGranted))
    await client.query(
      `INSERT INTO account_rebuy_grants (user_id, event_key, amount)
       VALUES ($1, $2, $3)`,
      [userId, eventKey, amount],
    )
    return amount
  })
}
