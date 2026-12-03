/**
 * Coarse device tier for WebGL cost (DPR, shadows, bend mesh).
 * Touch phones / small viewports → low; otherwise high.
 */
export function isLowPowerGpu() {
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia('(hover: none) and (max-width: 1100px)').matches) return true
    if (window.matchMedia('(max-width: 720px)').matches) return true
  } catch {
    // ignore
  }
  return Number(navigator.maxTouchPoints) > 1 && window.innerWidth <= 1100
}

export function renderPixelRatio() {
  const dpr = Number(window.devicePixelRatio) || 1
  // Do not crush DPR on phones — that makes hole cards unreadable.
  // Perf savings stay on bend mesh / shadows / antialias instead.
  return Math.min(dpr, 2)
}

export function shadowMapSize() {
  return isLowPowerGpu() ? 1024 : 2048
}
