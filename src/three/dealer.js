import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { applyLowPowerModelRoot, enableSceneShadows } from './graphicsQuality.js'
import { getActiveSitPose } from './sitPose.js'
import { DEALER_FIGURE } from './tableLayout.js'

/** Character scale — tuned with seat-layout lab. */
export const DEALER_SCALE = 1
/** Slot-machine stool from the same Polyfork kit. */
export const DEALER_CHAIR_SCALE = 1.24
/**
 * Vertical scale of the stool pedestal only (seat/swivel stay attached).
 * Authoring: pedestal ≈0.48m, swivel at y=0.45. Use this to match player
 * armchair seat height without blowing up the whole stool.
 */
export const DEALER_PEDESTAL_SCALE_Y = 0.54
/** Default local hip height while seated (before DEALER_SCALE). Tuned for slot stool. */
export const DEALER_SIT_HIP_Y = 0.68
/** Seconds between idle outfit rotations when nobody is dealing. */
const IDLE_ROTATE_S = 75

/** Authored swivel height on the unscaled slot-machine stool. */
const STOOL_SWIVEL_Y = 0.45

export const DEALER_MODELS = [
  { id: 'blackjack-dealer', url: '/models/dealers/blackjack-dealer.glb', label: '荷官' },
  { id: 'cocktail-server', url: '/models/dealers/cocktail-server.glb', label: '侍应' },
  { id: 'showgirl', url: '/models/dealers/showgirl.glb', label: '秀女郎' },
]

const CHAIR_URL = '/models/slot-machine-stool.glb'

/**
 * Stretch only the stool support column; keep the seat on top of it.
 * Safe to call before or after the GLB is attached (no-op if parts missing).
 */
export function applyDealerStoolPedestal(root, scaleY = DEALER_PEDESTAL_SCALE_Y) {
  if (!root) return
  const s = Math.max(0.35, Number(scaleY) || 1)
  const pedestal = root.getObjectByName('pedestal')
  const swivel = root.getObjectByName('swivel')
  if (pedestal) pedestal.scale.set(1, s, 1)
  if (swivel) swivel.position.y = STOOL_SWIVEL_Y * s
}

const loader = new GLTFLoader()
/** @type {Map<string, Promise<{ scene: THREE.Object3D, animations: THREE.AnimationClip[] }>>} */
const cache = new Map()

function loadModel(url) {
  let pending = cache.get(url)
  if (!pending) {
    pending = loader.loadAsync(url).then((gltf) => {
      if (enableSceneShadows()) {
        gltf.scene.traverse((object) => {
          if (!object.isMesh) return
          object.castShadow = true
          object.receiveShadow = true
          if (object.material) {
            const materials = Array.isArray(object.material) ? object.material : [object.material]
            for (const material of materials) {
              if (material.roughness != null) material.roughness = Math.min(material.roughness ?? 0.6, 0.65)
            }
          }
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

function playClip(mixer, clips, name, { loop = THREE.LoopRepeat, fade = 0.3 } = {}) {
  const clip = clips.find((c) => c.name === name) ?? clips[0]
  if (!clip) return null
  const next = mixer.clipAction(clip)
  next.reset()
  next.setLoop(loop, Infinity)
  next.clampWhenFinished = loop === THREE.LoopOnce
  next.enabled = true
  if (fade > 0 && mixer._activeAction && mixer._activeAction !== next) {
    mixer._activeAction.fadeOut(fade)
    next.reset().fadeIn(fade).play()
  } else {
    next.play()
  }
  mixer._activeAction = next
  return next
}

function collectBones(root) {
  /** @type {Record<string, THREE.Bone>} */
  const bones = {}
  root.traverse((object) => {
    if (object.isBone) bones[object.name] = object
  })
  return bones
}

/**
 * Full seated pose. Standing Idle spine/legs fight a sit, so we rewrite them
 * after the mixer and keep Idle only as a soft arm/shoulder base.
 * Bone axes are identity at rest; −X on the thigh swings it toward +Z.
 */
function applySeatedPose(bones, time, dealing, armSwing, lean, fidgetBurst, sitHipY) {
  const breath = Math.sin(time * 1.5) * 0.015
  const fidget = Math.sin(time * 1.1) * 0.025 + fidgetBurst * 0.04
  const shift = Math.sin(time * 0.55) * 0.035
  const lookY = Math.sin(time * 0.65) * 0.22 + Math.sin(time * 0.21) * 0.1
  const lookX = Math.sin(time * 0.85) * 0.05

  if (bones.Hips) {
    bones.Hips.position.y = sitHipY
    bones.Hips.position.x = shift * 0.02
    bones.Hips.position.z = 0
    bones.Hips.rotation.set(0.08 + lean * 0.2 + fidget * 0.3, shift * 0.25, shift * 0.12)
  }

  // Torso upright toward the table (rewrite Idle's standing spine).
  if (bones.Spine) bones.Spine.rotation.set(0.2 + lean * 0.25 + breath, lookY * 0.15, 0)
  if (bones.Spine1) bones.Spine1.rotation.set(0.1 + lean * 0.15 + breath * 0.5, lookY * 0.2, 0)
  if (bones.Spine2) bones.Spine2.rotation.set(0.06 + lean * 0.08, lookY * 0.25, 0)
  if (bones.Neck) bones.Neck.rotation.set(0.05 + lean * 0.08 + lookX * 0.4, lookY * 0.45, 0)
  if (bones.Head) bones.Head.rotation.set(lookX - lean * 0.05, lookY, Math.sin(time * 0.4) * 0.03)

  const thigh = -1.12 + fidget * 0.35
  const shin = 1.58 - fidget * 0.25
  const foot = -0.42

  if (bones.LeftUpLeg) bones.LeftUpLeg.rotation.set(thigh, 0.04 + shift * 0.12, 0.03)
  if (bones.LeftLeg) bones.LeftLeg.rotation.set(shin, 0, 0)
  if (bones.LeftFoot) bones.LeftFoot.rotation.set(foot, 0.04, 0)
  if (bones.LeftToeBase) bones.LeftToeBase.rotation.set(0.12, 0, 0)

  if (bones.RightUpLeg) bones.RightUpLeg.rotation.set(thigh, -0.04 + shift * 0.12, -0.03)
  if (bones.RightLeg) bones.RightLeg.rotation.set(shin, 0, 0)
  if (bones.RightFoot) bones.RightFoot.rotation.set(foot, -0.04, 0)
  if (bones.RightToeBase) bones.RightToeBase.rotation.set(0.12, 0, 0)

  // Arms from shared sit pose (both hands rest mirrored); dealing lifts the right hand.
  const deal = armSwing
  const armBones = getActiveSitPose()?.bones || {}
  const lSh = armBones.LeftShoulder || { rx: 0.31416, ry: 0, rz: 0.1 }
  const rSh = armBones.RightShoulder || { rx: 0.31416, ry: 0, rz: -0.1 }
  const lArm = armBones.LeftArm || { rx: -0.31416, ry: -1.20428, rz: -0.27925 }
  const rArm = armBones.RightArm || { rx: -0.31416, ry: 1.20428, rz: 0.27925 }
  const lFore = armBones.LeftForeArm || { rx: -0.5236, ry: -0.94248, rz: 0.05 }
  const rFore = armBones.RightForeArm || { rx: -0.5236, ry: 0.94248, rz: -0.05 }
  const lHand = armBones.LeftHand || { rx: 0.2, ry: 0, rz: 0.1 }
  const rHand = armBones.RightHand || { rx: 0.2, ry: 0, rz: -0.1 }

  if (bones.LeftShoulder) bones.LeftShoulder.rotation.set(lSh.rx, lSh.ry, lSh.rz)
  if (bones.RightShoulder) bones.RightShoulder.rotation.set(rSh.rx, rSh.ry, rSh.rz)

  if (bones.LeftArm) {
    bones.LeftArm.rotation.set(lArm.rx + Math.sin(time * 1.4) * 0.04, lArm.ry, lArm.rz)
  }
  if (bones.LeftForeArm) {
    bones.LeftForeArm.rotation.set(lFore.rx, lFore.ry + Math.sin(time * 1.2) * 0.06, lFore.rz)
  }
  if (bones.LeftHand) bones.LeftHand.rotation.set(lHand.rx, lHand.ry, lHand.rz)

  if (bones.RightArm) {
    bones.RightArm.rotation.set(rArm.rx + deal * 1.05, rArm.ry, rArm.rz + deal * 0.15)
  }
  if (bones.RightForeArm) {
    bones.RightForeArm.rotation.set(rFore.rx, rFore.ry + deal * 0.55, rFore.rz)
  }
  if (bones.RightHand) bones.RightHand.rotation.set(rHand.rx, rHand.ry, rHand.rz)
}

/**
 * Seated Polyfork dealers on a matching table-game chair — three outfits rotate.
 * Call `update(time, dealing, dt)` every frame.
 */
export function createDealer() {
  const group = new THREE.Group()

  const chairRoot = new THREE.Group()
  chairRoot.scale.setScalar(DEALER_CHAIR_SCALE)
  group.add(chairRoot)

  const stage = new THREE.Group()
  stage.scale.setScalar(DEALER_SCALE)
  // Local offset on the stool — from seat-layout lab (DEALER_FIGURE).
  stage.position.set(DEALER_FIGURE.x, DEALER_FIGURE.y, DEALER_FIGURE.z)
  group.add(stage)

  /** @type {{ id: string, root: THREE.Object3D, mixer: THREE.AnimationMixer, clips: THREE.AnimationClip[], bones: Record<string, THREE.Bone> }[]} */
  const variants = []
  let index = Math.floor(Math.random() * DEALER_MODELS.length)
  let ready = false
  let wasDealing = false
  let idleRotateAt = IDLE_ROTATE_S
  let rotateCooldown = 0
  let armSwing = 0
  let lean = 0
  let fidgetTimer = 4 + Math.random() * 6
  let fidgetBurst = 0
  let sitHipY = DEALER_SIT_HIP_Y
  let pedestalScaleY = DEALER_PEDESTAL_SCALE_Y
  /** When true, outfits still idle-rotate; lab locks a single outfit. */
  let allowAutoRotate = true
  /** Applied once GLBs finish loading (layout lab may set before ready). */
  let pendingVariantId = null

  const show = (nextIndex) => {
    if (!variants.length) return
    index = ((nextIndex % variants.length) + variants.length) % variants.length
    for (let i = 0; i < variants.length; i++) {
      const on = i === index
      variants[i].root.visible = on
      if (on) playClip(variants[i].mixer, variants[i].clips, 'Idle')
    }
    idleRotateAt = IDLE_ROTATE_S
    rotateCooldown = 35
  }

  const advance = () => {
    if (!allowAutoRotate || variants.length < 2 || rotateCooldown > 0) return
    show(index + 1)
  }

  Promise.all([
    loadModel(CHAIR_URL),
    ...DEALER_MODELS.map((model) => loadModel(model.url).then((asset) => ({ model, asset }))),
  ])
    .then(([chairAsset, ...loaded]) => {
      const chair = chairAsset.scene
      chair.name = 'dealer-chair'
      chairRoot.add(chair)
      applyDealerStoolPedestal(chairRoot, pedestalScaleY)

      for (const { model, asset } of loaded) {
        const root = asset.scene
        root.name = model.id
        root.visible = false
        stage.add(root)

        const mixer = new THREE.AnimationMixer(root)
        const clips = asset.animations
        const bones = collectBones(root)
        variants.push({ id: model.id, root, mixer, clips, bones })
      }
      ready = true
      if (pendingVariantId) {
        const locked = variants.findIndex((v) => v.id === pendingVariantId)
        show(locked >= 0 ? locked : index)
      } else {
        show(index)
      }
    })
    .catch((error) => {
      console.warn('[dealer] failed to load GLB models', error)
    })

  group.userData.update = (time, dealing, dt) => {
    if (!ready) return

    rotateCooldown = Math.max(0, rotateCooldown - dt)

    if (dealing && !wasDealing) advance()
    wasDealing = dealing

    if (!dealing) {
      idleRotateAt -= dt
      if (idleRotateAt <= 0) advance()
    } else {
      idleRotateAt = IDLE_ROTATE_S
    }

    // Occasional fidget burst so Idle doesn't look stuck.
    fidgetTimer -= dt
    if (fidgetTimer <= 0) {
      fidgetBurst = 1
      fidgetTimer = 5 + Math.random() * 8
    }
    fidgetBurst = Math.max(0, fidgetBurst - dt * 0.7)

    const leanTarget = dealing ? 0.55 : 0.12 + Math.sin(time * 0.35) * 0.06 + fidgetBurst * 0.2
    lean += (leanTarget - lean) * Math.min(1, dt * 3)

    const armTarget = dealing ? -0.7 + Math.sin(time * 15) * 0.32 : Math.sin(time * 1.8) * 0.04 * fidgetBurst
    armSwing += (armTarget - armSwing) * Math.min(1, dt * 10)

    const current = variants[index]
    if (!current) return

    // Advance Idle so face / micro-channels stay alive, then overwrite body for sit.
    const action = current.mixer._activeAction
    if (action) action.timeScale = dealing ? 1.25 : 1 + fidgetBurst * 0.25
    current.mixer.update(dt)
    applySeatedPose(current.bones, time, dealing, armSwing, lean, fidgetBurst, sitHipY)

    // Soft chair / body sway.
    stage.rotation.y = Math.sin(time * 0.4) * 0.03
    const swivel = chairRoot.getObjectByName('swivel')
    if (swivel) swivel.rotation.y = Math.sin(time * 0.28) * 0.1 + Math.sin(time * 0.09) * 0.05
  }

  group.userData.getVariantId = () => variants[index]?.id ?? null
  group.userData.setVariantId = (id) => {
    pendingVariantId = id
    allowAutoRotate = false
    if (!ready) return true
    const next = variants.findIndex((v) => v.id === id)
    if (next < 0) return false
    show(next)
    return true
  }
  group.userData.setAutoRotate = (on) => {
    allowAutoRotate = Boolean(on)
  }
  group.userData.setSitHipY = (y) => {
    sitHipY = y
  }
  group.userData.getSitHipY = () => sitHipY
  group.userData.setPedestalScaleY = (s) => {
    pedestalScaleY = Math.max(0.35, Number(s) || 1)
    applyDealerStoolPedestal(chairRoot, pedestalScaleY)
  }
  group.userData.getPedestalScaleY = () => pedestalScaleY
  group.userData.getStage = () => stage
  group.userData.getChairRoot = () => chairRoot
  group.userData.advance = advance

  return group
}
