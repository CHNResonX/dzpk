/**
 * Live-table hand pace (对局节奏).
 * Defaults match the hand lab; optional override: src/handLab/saved-hand-pace.json.
 *
 * Not wired here on purpose (avoid clashing with recent live fixes):
 * - lookMs → still driven by holeAnimBudget / 咪牌
 * - actionGapMs → camera follow stays on its own path
 *
 * Live next-hand timing follows the client showdown tour; no fixed read floor.
 */

/** Chip-winner / board-interact beat — time to read the made hand. */
export const SHOWDOWN_INTERACT_STOP_MS = 2600

/** Rest-group reveal beat (HUD together, no board interact). */
export const SHOWDOWN_REST_STOP_MS = 1400

/**
 * @deprecated Prefer SHOWDOWN_INTERACT_STOP_MS. Kept as alias for older imports.
 * Equals the interact beat so a naive `stops * SHOWDOWN_TOUR_STOP_MS` overestimate
 * never under-waits the client (safe for server if rest count unknown).
 */
export const SHOWDOWN_TOUR_STOP_MS = SHOWDOWN_INTERACT_STOP_MS

/** Small network/UI cushion after the client tour before auto-deal. */
export const SHOWDOWN_TOUR_TAIL_MS = 350

/**
 * Client-aligned tour duration estimate for next-hand wait.
 * @param {number} interactStopCount boardInteract beats
 * @param {number} restStopCount rest-group beats (0 or 1 in current design)
 */
export function estimateShowdownTourMs(interactStopCount, restStopCount = 0) {
  const interact = Math.max(0, Number(interactStopCount) || 0)
  const rest = Math.max(0, Number(restStopCount) || 0)
  return (
    interact * SHOWDOWN_INTERACT_STOP_MS +
    rest * SHOWDOWN_REST_STOP_MS +
    SHOWDOWN_TOUR_TAIL_MS
  )
}

export const DEFAULT_HAND_PACE = Object.freeze({
  lookMs: 5000,
  streetLingerMs: 2000,
  runoutLingerMs: 1000,
  showdownLingerMs: 900,
  /** Legacy lab preview value; live next-hand timing is driven by the tour. */
  showdownReadMs: 0,
  betweenHandsMs: 0,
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
