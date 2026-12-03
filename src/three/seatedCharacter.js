import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import { PRESET_AVATARS, playerModelUrl } from '../../shared/avatars.js'
import { DEALER_MODELS, DEALER_SCALE } from './dealer.js'
import { applySitPose, getActiveSitPose, onSitPoseChange } from './sitPose.js'

const loader = new GLTFLoader()
/** @type {Map<string, Promise<{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }>>} */
const cache = new Map()

/** Serialize skinned clones — parallel SkeletonUtils.clone of Mixamo GLBs freezes the tab. */
let cloneChain = Promise.resolve()

function loadModel(url) {
  let pending = cache.get(url)
  if (!pending) {
    pending = loader.loadAsync(url).then((gltf) => {
      gltf.scene.traverse((object) => {
        if (!object.isMesh) return
        object.castShadow = true
        object.receiveShadow = true
      })
      return { scene: gltf.scene, animations: gltf.animations ?? [] }
    })
    cache.set(url, pending)
  }
  return pending
}

function collectBones(root) {
  /** @type {Record<string, THREE.Bone>} */
  const bones = {}
  root.traverse((object) => {
    if (object.isBone) bones[object.name] = object
  })
  return bones
}

function cloneQueued(scene) {
  const run = cloneChain.then(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => {
          resolve(cloneSkinned(scene))
        })
      }),
  )
  cloneChain = run.then(
    () => {},
    () => {},
  )
  return run
}

function hideConfiguredParts(root, hideParts = []) {
  const names = new Set(hideParts)
  root.traverse((object) => {
    if (!object.name) return
    if (names.has(object.name) || object.name.startsWith('attach-')) {
      object.visible = false
    }
  })
}

/**
 * Resolve a Polyfork model id to a loadable entry (dealer or player).
 * @param {string} modelId
 */
export function resolveCharacterModel(modelId) {
  const dealer = DEALER_MODELS.find((m) => m.id === modelId)
  if (dealer) return { id: dealer.id, url: dealer.url, label: dealer.label, hideParts: [] }
  const player = PRESET_AVATARS.find((p) => p.id === modelId)
  if (player) {
    return {
      id: player.id,
      url: playerModelUrl(player.id),
      label: player.name,
      hideParts: player.hideParts ?? [],
    }
  }
  const fallback = DEALER_MODELS[0]
  return { id: fallback.id, url: fallback.url, label: fallback.label, hideParts: [] }
}

/**
 * One seated Polyfork character (no stool).
 * Uses shared `getActiveSitPose()` so the pose lab can sync to every instance.
 *
 * @param {string} modelId
 * @param {{ animate?: boolean, pose?: object | null }} [options]
 *   `pose` — if set, lock to this pose instead of the global active pose.
 */
export function createSeatedCharacter(modelId = DEALER_MODELS[0].id, { animate = false, pose = null } = {}) {
  const group = new THREE.Group()
  const model = resolveCharacterModel(modelId)

  /** @type {{ root: THREE.Object3D, bones: Record<string, THREE.Bone> } | null} */
  let runtime = null
  let sitHipYOverride = null
  let localPose = pose
  let animateLive = animate
  let cancelled = false

  const scale = pose?.figure?.scale ?? getActiveSitPose().figure?.scale ?? DEALER_SCALE
  group.scale.setScalar(scale)

  const resolvePose = () => {
    const base = localPose || getActiveSitPose()
    if (sitHipYOverride == null) return base
    return { ...base, sitHipY: sitHipYOverride }
  }

  const paint = (time = 0) => {
    if (!runtime) return
    applySitPose(runtime.bones, resolvePose(), time, { animate: animateLive })
  }

  loadModel(model.url)
    .then((asset) => cloneQueued(asset.scene).then((root) => ({ root, asset })))
    .then(({ root }) => {
      if (cancelled) return
      root.name = model.id
      hideConfiguredParts(root, model.hideParts)
      group.add(root)
      runtime = { root, bones: collectBones(root) }
      paint(0)
    })
    .catch((error) => {
      console.warn('[seatedCharacter] failed to load', model.url, error)
    })

  const unsub = onSitPoseChange(() => {
    if (localPose) return
    paint(0)
  })

  group.userData.modelId = model.id
  group.userData.setSitHipY = (y) => {
    sitHipYOverride = y
    if (runtime && !animateLive) paint(0)
  }
  group.userData.getSitHipY = () => sitHipYOverride ?? resolvePose().sitHipY
  group.userData.setPose = (next) => {
    localPose = next
    paint(0)
  }
  group.userData.clearLocalPose = () => {
    localPose = null
    paint(0)
  }
  group.userData.setAnimate = (on) => {
    animateLive = Boolean(on)
    if (runtime && !animateLive) paint(0)
  }
  group.userData.getBones = () => runtime?.bones ?? null
  group.userData.dispose = () => {
    cancelled = true
    unsub()
    runtime = null
    while (group.children.length) group.remove(group.children[0])
  }
  group.userData.update = (time, _dt) => {
    if (!runtime) return
    if (!animateLive && !localPose) {
      // Still refresh if global pose changed mid-frame via listener; skip otherwise.
      return
    }
    if (animateLive) paint(time)
  }
  /** Force a static repaint (seat lab after sync). */
  group.userData.refreshPose = () => paint(0)

  return group
}

export const PLAYER_MODELS = PRESET_AVATARS.map((preset) => ({
  id: preset.id,
  url: playerModelUrl(preset.id),
  label: preset.name,
  hideParts: preset.hideParts ?? [],
}))

/** Dealers first, then players — for pose labs. */
export const CHARACTER_MODELS = [...DEALER_MODELS, ...PLAYER_MODELS]

export { DEALER_MODELS }
