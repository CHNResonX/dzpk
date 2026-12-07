/**
 * Pure Showdown Tour helpers (stops, payouts, timing).
 * Kept free of Three/DOM so scripts/test-showdown-tour.mjs can lock the rules in docs/摊牌.md.
 */
import {
  SHOWDOWN_INTERACT_STOP_MS,
  SHOWDOWN_REST_STOP_MS,
  DEFAULT_SHOWDOWN_PACE,
  SHOWDOWN_PACE_PROFILES,
  normalizeShowdownPace,
  estimateShowdownTourMs,
} from './handPace.js'

export {
  SHOWDOWN_INTERACT_STOP_MS,
  SHOWDOWN_REST_STOP_MS,
  DEFAULT_SHOWDOWN_PACE,
  SHOWDOWN_PACE_PROFILES,
  normalizeShowdownPace,
  estimateShowdownTourMs,
}

/**
 * Integer pot split matching server resultView (floor + remainder by seat order).
 * @param {number} amount
 * @param {number[]} seats
 * @returns {Map<number, number>}
 */
export function allocateIntegerPotShares(amount, seats) {
  const list = [...(seats ?? [])]
  const out = new Map()
  const n = list.length
  if (!n) return out
  const total = Math.max(0, Math.floor(Number(amount) || 0))
  const share = Math.floor(total / n)
  let remainder = total - share * n
  for (const seat of list) {
    const extra = remainder > 0 ? 1 : 0
    remainder -= extra
    out.set(seat, share + extra)
  }
  return out
}

/**
 * Chip-winner seats from result (+ optional pending map entries), ascending.
 * @param {object|null|undefined} result
 * @param {Iterable<[number, number]>} [pendingEntries]
 */
export function collectChipWinnerSeats(result, pendingEntries = []) {
  const winners = new Set()
  for (const row of result?.lineup ?? []) {
    if (row?.won && row.seat != null) winners.add(row.seat)
  }
  for (const pot of result?.pots ?? []) {
    for (const w of pot.winners ?? []) {
      if (w?.seat != null) winners.add(w.seat)
    }
  }
  for (const [seat, amount] of pendingEntries) {
    if (amount > 0) winners.add(seat)
  }
  return [...winners].sort((a, b) => a - b)
}

/**
 * Open showdown seats from lineup, else explicit list.
 * @param {object|null|undefined} result
 * @param {number[]} [fallbackOpen]
 */
export function collectOpenShowdownSeats(result, fallbackOpen = []) {
  if (result?.byFold) return []
  const lineup = result?.lineup
  if (Array.isArray(lineup) && lineup.length) {
    return lineup
      .map((row) => row?.seat)
      .filter((seat) => seat != null)
      .sort((a, b) => a - b)
  }
  return [...fallbackOpen].sort((a, b) => a - b)
}

/**
 * HUD tour stops: each chip winner alone (boardInteract), then one rest group.
 * @param {{ byFold?: boolean, openSeats: number[], winnerSeats: number[] }} args
 * @returns {{ seats: number[], boardInteract: boolean }[]}
 */
export function buildHudShowdownStops({ byFold = false, openSeats = [], winnerSeats = [], handRanks = null } = {}) {
  if (byFold) return []
  const open = [...new Set(openSeats)].sort((a, b) => a - b)
  if (!open.length) return []
  const winnerSet = new Set(winnerSeats)
  const rankOf = (seat) => handRanks instanceof Map ? handRanks.get(seat) : handRanks?.[seat]
  const paid = open.filter((seat) => winnerSet.has(seat)).sort((a, b) => {
    const rankDiff = Number(rankOf(b) ?? 0) - Number(rankOf(a) ?? 0)
    return rankDiff || a - b
  })
  // No chip-winner tags — one interact beat per open seat (matches server fallback).
  if (!paid.length) {
    return open.map((seat) => ({ seats: [seat], boardInteract: true }))
  }
  const rest = open.filter((seat) => !winnerSet.has(seat))
  const stops = paid.map((seat) => ({ seats: [seat], boardInteract: true }))
  if (rest.length) stops.push({ seats: rest, boardInteract: false })
  return stops
}

/**
 * Arm presentation pending amounts from result.
 * Prefer lineup[].amount; else per-pot floor+remainder. Never float-divide.
 * @returns {Map<number, number>}
 */
export function armShowdownPendingFromResult(result) {
  const pending = new Map()
  let fromLineup = false
  for (const row of result?.lineup ?? []) {
    if (row?.seat == null) continue
    const amt = Number(row.amount)
    if (!Number.isFinite(amt) || amt <= 0) continue
    const chips = Math.round(amt)
    if (chips <= 0) continue
    pending.set(row.seat, (pending.get(row.seat) || 0) + chips)
    fromLineup = true
  }
  if (fromLineup) return pending

  for (const pot of result?.pots ?? []) {
    const winners = (pot.winners ?? [])
      .map((w) => w?.seat)
      .filter((seat) => seat != null)
    if (!winners.length) continue
    const shares = allocateIntegerPotShares(pot.amount, winners)
    for (const [seat, share] of shares) {
      if (share <= 0) continue
      pending.set(seat, (pending.get(seat) || 0) + share)
    }
  }
  return pending
}

export function showdownStopKeyOf(stop) {
  if (!stop?.seats?.length) return ''
  return `${stop.boardInteract ? 'b' : 'n'}:${stop.seats.join('+')}`
}

export function flattenShowdownStopSeats(stops) {
  const out = []
  for (const stop of stops ?? []) {
    for (const seat of stop?.seats ?? []) {
      if (!out.includes(seat)) out.push(seat)
    }
  }
  return out
}

export function showdownStopDurationMs(stop, pace = DEFAULT_SHOWDOWN_PACE) {
  const profile = SHOWDOWN_PACE_PROFILES[normalizeShowdownPace(pace)]
  return stop?.boardInteract ? profile.interactMs : profile.restMs
}

/** Client tour body duration (no server tail). */
export function clientTourDurationMs(stops, pace = DEFAULT_SHOWDOWN_PACE) {
  let ms = 0
  for (const stop of stops ?? []) ms += showdownStopDurationMs(stop, pace)
  return ms
}

export function countShowdownTourBeats(stops) {
  let interact = 0
  let rest = 0
  for (const stop of stops ?? []) {
    if (stop?.boardInteract) interact += 1
    else rest += 1
  }
  return { interact, rest }
}

/** Server-style wait: max(floor, estimate with tail). */
export function serverShowdownWaitMs(stops, showdownReadMs, pace = DEFAULT_SHOWDOWN_PACE) {
  const { interact, rest } = countShowdownTourBeats(stops)
  const tourMs = interact + rest > 0 ? estimateShowdownTourMs(interact, rest, pace) : 0
  return Math.max(showdownReadMs, tourMs)
}

/**
 * Idempotent payout tracker for unit tests (mirrors showdownPaidSeats gate).
 */
export function createPayoutLedger() {
  const paid = new Set()
  const pending = new Map()
  return {
    arm(map) {
      paid.clear()
      pending.clear()
      for (const [seat, amount] of map) pending.set(seat, amount)
    },
    pay(seat) {
      if (paid.has(seat)) return 0
      paid.add(seat)
      const amount = pending.get(seat) || 0
      pending.delete(seat)
      return amount
    },
    flush() {
      const out = []
      for (const seat of [...pending.keys()]) out.push({ seat, amount: this.pay(seat) })
      return out
    },
    get pendingSize() {
      return pending.size
    },
    get paidSeats() {
      return [...paid]
    },
  }
}
