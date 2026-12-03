/**
 * Client hole-deal + 咪牌 wall-clock budget.
 * Keep in sync with `src/three/poseLab/saved-hole-poses.json` peekAnim
 * and PokerScene DEAL_STAGGER / DEAL_DURATION.
 */

export const HOLE_DEAL_STAGGER_MS = 130
export const HOLE_DEAL_FLY_MS = 420

/** Defaults match saved-hole-poses.json peekAnim. */
export const DEFAULT_PEEK_ANIM = Object.freeze({
  tipDuration: 0.85,
  holdDuration: 0.7,
  settleDuration: 0.75,
  delayAfterLand: 0.55,
  stagger: 0,
})

/** Milliseconds for delay → tip → hold → settle (+ small slack). */
export function holePeekBudgetMs(peekAnim = DEFAULT_PEEK_ANIM, slackMs = 200) {
  const n = (v, fallback) => {
    const x = Number(v)
    return Number.isFinite(x) ? x : fallback
  }
  const tip = Math.max(0.05, n(peekAnim.tipDuration, DEFAULT_PEEK_ANIM.tipDuration))
  const hold = Math.max(0, n(peekAnim.holdDuration, DEFAULT_PEEK_ANIM.holdDuration))
  const settle = Math.max(0.05, n(peekAnim.settleDuration, DEFAULT_PEEK_ANIM.settleDuration))
  const delay = Math.max(0, n(peekAnim.delayAfterLand, DEFAULT_PEEK_ANIM.delayAfterLand))
  const stagger = Math.max(0, n(peekAnim.stagger, DEFAULT_PEEK_ANIM.stagger))
  // Second card may start `stagger` later; budget covers the later card finishing.
  return Math.round((delay + tip + hold + settle + stagger) * 1000) + slackMs
}

/** Full look window after `startHand`: deal flies + peek sequence. */
export function holeLookUntilMs(dealOrderLength, peekAnim = DEFAULT_PEEK_ANIM) {
  const n = Math.max(2, dealOrderLength || 2)
  const dealMs = (2 * n - 1) * HOLE_DEAL_STAGGER_MS + HOLE_DEAL_FLY_MS
  return dealMs + holePeekBudgetMs(peekAnim)
}
