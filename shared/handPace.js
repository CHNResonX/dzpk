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

/** Room-wide showdown pacing: the server timer and every client use the same profile. */
export const DEFAULT_SHOWDOWN_PACE = 'medium'
export const SHOWDOWN_PACE_PROFILES = Object.freeze({
  fast: Object.freeze({ interactMs: 2600, restMs: 1400, tailMs: 600 }),
  medium: Object.freeze({ interactMs: 3600, restMs: 2000, tailMs: 700 }),
  slow: Object.freeze({ interactMs: 4800, restMs: 2800, tailMs: 1000 }),
})

export function normalizeShowdownPace(value) {
  return Object.hasOwn(SHOWDOWN_PACE_PROFILES, value) ? value : DEFAULT_SHOWDOWN_PACE
}

/** Fast-profile aliases retained for older imports and lab scenarios. */
export const SHOWDOWN_INTERACT_STOP_MS = SHOWDOWN_PACE_PROFILES.fast.interactMs
export const SHOWDOWN_REST_STOP_MS = SHOWDOWN_PACE_PROFILES.fast.restMs

/**
 * @deprecated Prefer SHOWDOWN_INTERACT_STOP_MS. Kept as alias for older imports.
 * Equals the interact beat so a naive `stops * SHOWDOWN_TOUR_STOP_MS` overestimate
 * never under-waits the client (safe for server if rest count unknown).
 */
export const SHOWDOWN_TOUR_STOP_MS = SHOWDOWN_INTERACT_STOP_MS

/** Fast-profile cushion after client cleanup before auto-deal. */
export const SHOWDOWN_TOUR_TAIL_MS = SHOWDOWN_PACE_PROFILES.fast.tailMs

/**
 * Client-aligned tour duration estimate for next-hand wait.
 * @param {number} interactStopCount boardInteract beats
 * @param {number} restStopCount rest-group beats (0 or 1 in current design)
 */
export function estimateShowdownTourMs(
  interactStopCount,
  restStopCount = 0,
  pace = DEFAULT_SHOWDOWN_PACE,
) {
  const interact = Math.max(0, Number(interactStopCount) || 0)
  const rest = Math.max(0, Number(restStopCount) || 0)
  const profile = SHOWDOWN_PACE_PROFILES[normalizeShowdownPace(pace)]
  return (
    interact * profile.interactMs +
    rest * profile.restMs +
    profile.tailMs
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
