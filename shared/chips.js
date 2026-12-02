/** Smallest round-chip face value. */
export const MIN_CHIP_VALUE = 1000

/** Round-chip ladder (largest first). Square plaques are separate, via dealer exchange. */
export const ROUND_CHIP_VALUES = [100000, 50000, 10000, 5000, 1000]

/**
 * Default single acrylic-plaque denomination.
 * Must be ≤ default buy-in (100k) so a fresh stack can exchange at least one.
 * Overridable per room via `config.plaqueValue`.
 */
export const DEFAULT_PLAQUE_VALUE = 100000

export const PLAQUE_VALUE_OPTIONS = [
  { value: 50000, label: '50k' },
  { value: 100000, label: '100k' },
  { value: 200000, label: '200k' },
  { value: 500000, label: '500k' },
]

/** @deprecated use DEFAULT_PLAQUE_VALUE — kept for older imports */
export const PLAQUE_VALUE = DEFAULT_PLAQUE_VALUE

/** Chip-face / plaque labels — Latin units only (no 万). */
export function formatChipValue(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0))
  if (n >= 1000000) {
    const m = n / 1000000
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1).replace(/\.0$/, '')}M`
  }
  if (n >= 1000) {
    const k = n / 1000
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1).replace(/\.0$/, '')}k`
  }
  return String(n)
}

export function normalizePlaqueValue(value) {
  const n = Math.floor(Number(value) || 0)
  if (PLAQUE_VALUE_OPTIONS.some((opt) => opt.value === n)) return n
  // Allow custom values that are multiples of 50k and ≥ 50k.
  if (n >= 50000 && n % 50000 === 0) return n
  return DEFAULT_PLAQUE_VALUE
}

/** How many plaques this stack can hold at most. */
export function maxPlaquesForStack(stack, plaqueValue = DEFAULT_PLAQUE_VALUE) {
  const unit = normalizePlaqueValue(plaqueValue)
  return Math.floor(Math.max(0, Math.floor(Number(stack) || 0)) / unit)
}

/** Clamp plaque count so it never exceeds the player's total stack. */
export function clampPlaques(plaques, stack, plaqueValue = DEFAULT_PLAQUE_VALUE) {
  const max = maxPlaquesForStack(stack, plaqueValue)
  return Math.min(Math.max(0, Math.floor(Number(plaques) || 0)), max)
}

/** Loose round-chip value after reserving plaques. */
export function looseChipValue(stack, plaques, plaqueValue = DEFAULT_PLAQUE_VALUE) {
  const unit = normalizePlaqueValue(plaqueValue)
  const p = clampPlaques(plaques, stack, unit)
  return Math.max(0, Math.floor(Number(stack) || 0) - p * unit)
}
