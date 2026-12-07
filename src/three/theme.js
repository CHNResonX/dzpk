/** Read a shared CSS color token for Three.js materials and canvas textures. */
export function themeColor(name, fallback) {
  if (typeof document === 'undefined') return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}
