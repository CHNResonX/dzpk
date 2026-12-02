import { CUSTOM_AVATAR_ID, PRESET_AVATARS } from '../../shared/avatars.js'
import { drawPreset, presetAnchors } from './presets.js'

const presetCanvases = new Map()
const customImages = new Map()

export function presetById(id) {
  return PRESET_AVATARS.find((preset) => preset.id === id) ?? null
}

export function presetCanvas(id) {
  const preset = presetById(id)
  if (!presetCanvases.has(id)) presetCanvases.set(id, drawPreset(preset?.look ?? preset?.id))
  return presetCanvases.get(id)
}

/**
 * Resolves an avatar to drawable art. Custom images decode asynchronously, so
 * `onReady` fires once the art becomes available; until then `base` is null.
 */
export function resolveAvatar(avatar, images, onReady) {
  if (!avatar?.characterId) return null
  if (avatar.characterId !== CUSTOM_AVATAR_ID) {
    const preset = presetById(avatar.characterId)
    if (!preset) return null
    return { base: presetCanvas(preset.id), anchors: presetAnchors(preset.look ?? preset.id) }
  }

  const src = images[avatar.imageHash]
  if (!src) return { base: null, anchors: avatar.anchors }
  let entry = customImages.get(avatar.imageHash)
  if (!entry) {
    const image = new Image()
    entry = { image, ready: false, waiters: new Set() }
    customImages.set(avatar.imageHash, entry)
    image.onload = () => {
      entry.ready = true
      for (const waiter of entry.waiters) waiter()
      entry.waiters.clear()
    }
    image.src = src
  }
  if (!entry.ready && onReady) entry.waiters.add(onReady)
  return { base: entry.ready ? entry.image : null, anchors: avatar.anchors }
}

export function avatarDisplayName(avatar) {
  if (!avatar?.characterId) return ''
  if (avatar.characterId === CUSTOM_AVATAR_ID) return '自定义形象'
  return presetById(avatar.characterId)?.name ?? ''
}
