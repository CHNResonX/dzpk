/**
 * Live-table hand pace (对局节奏).
 * Defaults match the hand lab; optional override: src/handLab/saved-hand-pace.json.
 *
 * Not wired here on purpose (avoid clashing with recent live fixes):
 * - lookMs → still driven by holeAnimBudget / 咪牌
 * - showdownReadMs → live uses NEXT_HAND showdown ready wait (5s)
 * - actionGapMs → camera follow stays on its own path
 */

export const DEFAULT_HAND_PACE = Object.freeze({
  lookMs: 5000,
  streetLingerMs: 2000,
  runoutLingerMs: 1000,
  showdownLingerMs: 900,
  showdownReadMs: 10000,
  betweenHandsMs: 1200,
  actionGapMs: 1600,
  botThinkMinMs: 900,
  botThinkMaxMs: 2200,
  heroThinkMs: 1400,
  awayActMs: 8000,
  shotSeconds: 30,
  timeBankSeconds: 60,
})

const INT_KEYS = Object.keys(DEFAULT_HAND_PACE)

function clampInt(value, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.round(n)
}

/** Merge a raw object onto defaults; unknown keys ignored. */
export function normalizeHandPace(raw) {
  const out = { ...DEFAULT_HAND_PACE }
  if (!raw || typeof raw !== 'object') return out
  for (const key of INT_KEYS) {
    if (raw[key] == null) continue
    out[key] = clampInt(raw[key], DEFAULT_HAND_PACE[key])
  }
  if (out.botThinkMaxMs < out.botThinkMinMs) {
    out.botThinkMaxMs = out.botThinkMinMs
  }
  return out
}
