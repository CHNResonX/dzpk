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
  { value: 50000, label: '5万' },
  { value: 100000, label: '10万' },
  { value: 200000, label: '20万' },
  { value: 500000, label: '50万' },
]

/** @deprecated use DEFAULT_PLAQUE_VALUE — kept for older imports */
export const PLAQUE_VALUE = DEFAULT_PLAQUE_VALUE

/**
 * Display chip values with digits and grouping commas, never shorthand units.
 */
export function formatChipValue(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0))
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** 1 位小数，去掉多余的 .0（128.5 → "128.5"，128.0 → "128"）。 */
function trimOneDecimal(x) {
  return String(Math.round(x * 10) / 10)
}

/**
 * 大额筹码短写法：万 / 亿，用于顶栏、牌桌列表这类空间有限的地方。
 * 1 万以下保留原数字；精确值仍可用 formatChipValue 做 title 提示。
 */
export function formatChipsShort(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0))
  if (n >= 1e8) return `${trimOneDecimal(n / 1e8)}亿`
  if (n >= 1e4) return `${trimOneDecimal(n / 1e4)}万`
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
