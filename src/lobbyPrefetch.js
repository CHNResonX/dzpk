import { unlockSpeech } from './audio/callouts.js'
import { unlockAudio } from './audio/sfx.js'
import { PRESET_AVATARS } from '../shared/avatars.js'
import { prefetchReactionClipFiles } from './three/polyforkClips.js'
import { prefetchCharacterGlb } from './three/seatedCharacter.js'

let started = false
let gestureBound = false

function idle(fn, timeoutMs = 1800) {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => fn(), { timeout: timeoutMs })
    return
  }
  setTimeout(fn, Math.min(800, timeoutMs))
}

/** First user gesture: unlock audio pipelines (browser autoplay policy). */
export function bindLobbyAudioUnlock(root = typeof document !== 'undefined' ? document : null) {
  if (gestureBound || !root) return
  gestureBound = true
  const once = () => {
    unlockAudio()
    unlockSpeech()
    root.removeEventListener('pointerdown', once)
    root.removeEventListener('keydown', once)
  }
  root.addEventListener('pointerdown', once, { passive: true })
  root.addEventListener('keydown', once)
}

/**
 * Warm table route + common 3D/audio assets while the player is still in the lobby.
 * Safe to call multiple times; runs once.
 */
export function startLobbyPrefetch() {
  if (started) return
  started = true
  bindLobbyAudioUnlock()

  idle(() => {
    import('./views/TableView.vue').catch(() => {})
    prefetchReactionClipFiles().catch(() => {})
    // One default character GLB — full roster is too heavy for lobby.
    const first = PRESET_AVATARS[0]?.id
    if (first) prefetchCharacterGlb(first).catch(() => {})
  })
}

/** Prefetch characters already seated at a joined table before navigating. */
export function prefetchOccupiedCharacters(characterIds = []) {
  const unique = [...new Set(characterIds.filter(Boolean))]
  return Promise.all(unique.slice(0, 9).map((id) => prefetchCharacterGlb(id)))
}
