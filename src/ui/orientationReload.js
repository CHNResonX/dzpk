/** Refresh once when a touch device changes from portrait to landscape. */
export function watchPortraitToLandscapeReload() {
  const touchDevice = window.matchMedia('(hover: none) and (pointer: coarse)').matches ||
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
  if (!touchDevice) return () => {}

  const orientation = window.matchMedia('(orientation: portrait)')
  let wasPortrait = orientation.matches
  let reloadScheduled = false
  let timer = null

  const check = () => {
    if (reloadScheduled) return
    const isPortrait = orientation.matches
    if (wasPortrait && !isPortrait) {
      reloadScheduled = true
      timer = window.setTimeout(() => {
        if (!orientation.matches) window.location.reload()
        else reloadScheduled = false
      }, 250)
    } else {
      wasPortrait = isPortrait
    }
  }

  window.addEventListener('orientationchange', check)
  window.addEventListener('resize', check, { passive: true })
  window.screen?.orientation?.addEventListener?.('change', check)
  return () => {
    window.removeEventListener('orientationchange', check)
    window.removeEventListener('resize', check)
    window.screen?.orientation?.removeEventListener?.('change', check)
    window.clearTimeout(timer)
  }
}
