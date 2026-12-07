import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { applyLowPowerModelRoot, enableSceneShadows } from './graphicsQuality.js'

/** Tuned in seat-layout lab with the enlarged felt. */
export const CHAIR_SCALE = 1

const ARMCHAIR_URL = '/models/armchair.glb'
const loader = new GLTFLoader()

/** @type {Promise<THREE.Object3D> | null} */
let templatePromise = null

function loadArmchairTemplate() {
  if (!templatePromise) {
    templatePromise = loader.loadAsync(ARMCHAIR_URL).then((gltf) => {
      if (enableSceneShadows()) {
        gltf.scene.traverse((object) => {
          if (!object.isMesh) return
          object.castShadow = true
          object.receiveShadow = true
          if (object.material?.roughness != null) {
            object.material.roughness = Math.min(object.material.roughness ?? 0.6, 0.7)
          }
        })
      } else {
        applyLowPowerModelRoot(gltf.scene)
      }
      return gltf.scene
    })
  }
  return templatePromise
}

function cloneChairModel(template) {
  const root = template.clone(true)
  root.traverse((object) => {
    if (!object.isMesh) return
    // Unique materials so seat status tint doesn't bleed across chairs.
    if (Array.isArray(object.material)) {
      object.material = object.material.map((material) => material.clone())
    } else if (object.material) {
      object.material = object.material.clone()
    }
  })
  return root
}

function gatherMaterials(root) {
  const materials = []
  root.traverse((object) => {
    if (!object.isMesh || !object.material) return
    const list = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of list) {
      if (!materials.includes(material)) materials.push(material)
    }
  })
  return materials
}

/**
 * Polyfork armchair — local +Z faces the table (via lookAt in PokerScene).
 * Returns the same shape as the old procedural chair.
 */
export function createChair() {
  const group = new THREE.Group()
  group.scale.setScalar(CHAIR_SCALE)

  const materials = []
  const hitMeshes = []
  let showdownWinner = false

  // Invisible proxy so seats stay clickable before the GLB finishes loading.
  const proxy = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 0.85, 0.65),
    new THREE.MeshBasicMaterial({ visible: false }),
  )
  proxy.position.y = 0.42
  group.add(proxy)
  hitMeshes.push(proxy)

  function applyLeatherTint() {
    for (const material of materials) {
      // The chair model carries a brown leather albedo map. Remove it so all
      // seats render as a uniform gray instead of a gray tint over brown grain.
      material.map = null
      material.vertexColors = false
      if ('emissiveMap' in material) material.emissiveMap = null
      if (material.color) material.color.setHex(showdownWinner ? 0x9a7428 : 0x080b0e)
      if (material.emissive) material.emissive.setHex(showdownWinner ? 0x8a6418 : 0x000000)
      material.needsUpdate = true
    }
  }

  loadArmchairTemplate()
    .then((template) => {
      const model = cloneChairModel(template)
      model.name = 'player-armchair'
      group.add(model)
      materials.push(...gatherMaterials(model))
      // Re-apply after async load — PokerScene often setStatus before materials exist.
      applyLeatherTint()
      // Keep the invisible proxy as the stable raycast target (PokerScene
      // snapshots hitMeshes at build time; GLB meshes arrive later).
    })
    .catch((error) => {
      console.warn('[chair] failed to load armchair GLB', error)
    })

  return {
    group,
    hitMeshes,
    setStatus(_nextStatus, _nextHovered = false) {
      // Keep seat appearance identical for empty, occupied and local seats.
      applyLeatherTint()
    },
    setShowdownWinner(active) {
      showdownWinner = Boolean(active)
      applyLeatherTint()
    },
  }
}
