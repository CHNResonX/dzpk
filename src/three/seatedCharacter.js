import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import { isPresetId, PRESET_AVATARS, playerModelUrl } from '../../shared/avatars.js'
import { DEALER_MODELS, DEALER_SCALE } from './dealer.js'
import { applyLowPowerModelRoot, enableSceneShadows } from './graphicsQuality.js'
import { loadReactionClips } from './polyforkClips.js'
import {
  applySitPose,
  getActiveSitPose,
  onSitPoseChange,
  poseSeedUnit,
  varySitPoseForSeat,
} from './sitPose.js'

/** Map UI / showdown kinds → Polyfork clip keys (or procedural fallback). */
const REACTION_KIND = {
  nod: 'agree',
  agree: 'agree',
  shake: 'shake',
  fold: 'fold',
  armsFolded: 'fold',
}

const loader = new GLTFLoader()
/** @type {Map<string, Promise<{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }>>} */
const cache = new Map()

/** Serialize skinned clones — parallel SkeletonUtils.clone of Mixamo GLBs freezes the tab. */
let cloneChain = Promise.resolve()

function loadModel(url) {
  let pending = cache.get(url)
  if (!pending) {
    pending = loader.loadAsync(url).then((gltf) => {
      if (enableSceneShadows()) {
        gltf.scene.traverse((object) => {
          if (!object.isMesh) return
          object.castShadow = true
          object.receiveShadow = true
        })
      } else {
        applyLowPowerModelRoot(gltf.scene)
      }
      return { scene: gltf.scene, animations: gltf.animations ?? [] }
    })
    cache.set(url, pending)
  }
  return pending
}

/** Warm the shared GLB cache (lobby idle prefetch). */
export function prefetchCharacterGlb(characterId) {
  const id = String(characterId || '')
  if (!isPresetId(id)) return Promise.resolve(null)
  return loadModel(playerModelUrl(id)).catch(() => null)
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
 * Uses shared `getActiveSitPose()` so the pose lab can sync to every instance,
 * unless `pose` / `vary` locks a per-seat variant.
 *
 * @param {string} modelId
 * @param {{ animate?: boolean, pose?: object | null, seed?: string | number | null, vary?: boolean }} [options]
 *   `pose` — if set, lock to this pose instead of the global active pose.
 *   `vary` — when true (default for seeded table seats), bake a stable pose variant + time phase.
 *   `seed` — stable id for phase / variant (characterId or seat key).
 */
export function createSeatedCharacter(
  modelId = DEALER_MODELS[0].id,
  { animate = false, pose = null, seed = null, vary = false } = {},
) {
  const group = new THREE.Group()
  const model = resolveCharacterModel(modelId)

  /** @type {{ root: THREE.Object3D, bones: Record<string, THREE.Bone> } | null} */
  let runtime = null
  let sitHipYOverride = null
  const seatSeed = seed != null ? String(seed) : model.id
  const shouldVary = Boolean(vary) && !pose
  let localPose = pose || (shouldVary ? varySitPoseForSeat(getActiveSitPose(), seatSeed) : null)
  let animateLive = animate
  let cancelled = false
  /** Procedural fallback while clips load / if clip missing. */
  /** @type {{ kind: 'nod' | 'shake', elapsed: number, duration: number } | null} */
  let reaction = null
  /** @type {THREE.AnimationMixer | null} */
  let mixer = null
  /** @type {Map<string, THREE.AnimationClip> | null} */
  let reactionClips = null
  /** @type {THREE.AnimationAction | null} */
  let clipAction = null
  let clipPlaying = false
  const timePhase = shouldVary || animate ? poseSeedUnit(seatSeed, 99) * Math.PI * 2 : 0

  const scale = localPose?.figure?.scale ?? getActiveSitPose().figure?.scale ?? DEALER_SCALE
  group.scale.setScalar(scale)

  const resolvePose = () => {
    const base = localPose || getActiveSitPose()
    if (sitHipYOverride == null) return base
    return { ...base, sitHipY: sitHipYOverride }
  }

  const paint = (time = 0) => {
    if (!runtime) return
    // Sit + breath first; mixer then overwrites upper-body tracks for Agree / Shake / Fold.
    applySitPose(runtime.bones, resolvePose(), time + timePhase, {
      animate: animateLive,
      reaction: clipPlaying ? null : reaction,
    })
  }

  const stopClip = () => {
    if (clipAction) {
      clipAction.fadeOut(0.2)
      clipAction = null
    }
    clipPlaying = false
  }

  loadModel(model.url)
    .then((asset) => cloneQueued(asset.scene).then((root) => ({ root, asset })))
    .then(async ({ root }) => {
      if (cancelled) return
      root.name = model.id
      hideConfiguredParts(root, model.hideParts)
      group.add(root)
      const bones = collectBones(root)
      runtime = { root, bones }
      mixer = new THREE.AnimationMixer(root)
      mixer.addEventListener('finished', () => {
        clipPlaying = false
        clipAction = null
      })
      paint(0)
      try {
        reactionClips = await loadReactionClips(bones)
      } catch (error) {
        console.warn('[seatedCharacter] reaction clips', error)
      }
    })
    .catch((error) => {
      console.warn('[seatedCharacter] failed to load', model.url, error)
    })

  const unsub = onSitPoseChange(() => {
    if (pose) return
    if (shouldVary) {
      localPose = varySitPoseForSeat(getActiveSitPose(), seatSeed)
      const nextScale = localPose.figure?.scale ?? DEALER_SCALE
      group.scale.setScalar(nextScale)
    } else if (localPose) {
      return
    }
    paint(0)
  })

  group.userData.modelId = model.id
  group.userData.timePhase = timePhase
  group.userData.getFigureOffset = () => resolvePose().figure || null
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
    localPose = shouldVary ? varySitPoseForSeat(getActiveSitPose(), seatSeed) : null
    paint(0)
  }
  group.userData.setAnimate = (on) => {
    animateLive = Boolean(on)
    if (runtime && !animateLive) paint(0)
  }
  /**
   * Showdown reactions (Polyfork CC0 clips when loaded):
   * `agree`/`nod` · `shake` · `fold`/`armsFolded`
   */
  group.userData.playReaction = (kind, duration = 2.4) => {
    const key = REACTION_KIND[kind]
    if (!key) return
    stopClip()
    reaction = null

    const clip = reactionClips?.get(key)
    if (mixer && clip) {
      const action = mixer.clipAction(clip)
      action.reset()
      action.setLoop(THREE.LoopOnce, 1)
      action.clampWhenFinished = true
      action.fadeIn(0.15).play()
      clipAction = action
      clipPlaying = true
      return
    }

    // Fallback: procedural nod / shake until clips finish loading.
    const proc = key === 'agree' ? 'nod' : 'shake'
    reaction = { kind: proc, elapsed: 0, duration: Math.max(0.6, duration) }
  }
  group.userData.getBones = () => runtime?.bones ?? null
  group.userData.dispose = () => {
    cancelled = true
    unsub()
    stopClip()
    reaction = null
    mixer?.stopAllAction()
    mixer = null
    reactionClips = null
    runtime = null
    while (group.children.length) group.remove(group.children[0])
  }
  group.userData.update = (time, dt = 0) => {
    if (!runtime) return
    if (reaction) {
      reaction.elapsed += Math.max(0, dt)
      if (reaction.elapsed >= reaction.duration) reaction = null
    }
    const busy = Boolean(reaction || clipPlaying)
    if (!animateLive && !localPose && !busy) {
      // Still refresh if global pose changed mid-frame via listener; skip otherwise.
      return
    }
    if (animateLive || busy) paint(time)
    if (mixer && clipPlaying && dt > 0) mixer.update(dt)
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
