/**
 * Coarse device tier for WebGL cost (DPR, shadows, bend mesh, character GLBs).
 * Touch phones / small viewports → low; otherwise high.
 *
 * Policy on low-power:
 * - Cards + chips stay sharp (anisotropy / DPR).
 * - Characters, dealer, chairs, sky can look cheaper.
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
  // Mobile tile GPUs can lose their WebGL context if the canvas backing store
  // gets too large; 1.5 DPR keeps cards crisp while reducing peak memory.
  if (isLowPowerGpu()) return Math.min(dpr, 1.5)
  return Math.min(dpr, 2)
}

/** MSAA is expensive on tile GPUs; keep it for PC only. */
export function preferAntialias() {
  return !isLowPowerGpu()
}

/** Main spot shadow map — off/tiny on phones (characters no longer cast anyway). */
export function shadowMapSize() {
  return isLowPowerGpu() ? 512 : 2048
}

export function enableSceneShadows() {
  return !isLowPowerGpu()
}

/** Whole-card bend grid (width × height divisions). */
export function bendMeshSegments() {
  if (isLowPowerGpu()) return { w: 16, h: 24 }
  return { w: 40, h: 56 }
}

/** Card face filtering — keep readable on phones. */
export function cardAnisotropyCap(maxAnisotropy) {
  const max = Math.max(1, Number(maxAnisotropy) || 1)
  if (isLowPowerGpu()) return Math.min(max, 8)
  return max
}

/** Chip / plaque label filtering. */
export function chipAnisotropy() {
  return isLowPowerGpu() ? 4 : 8
}

/** Day/night sky density. */
export function skyPropCounts() {
  if (isLowPowerGpu()) return { cloudCount: 4, starCount: 120 }
  return { cloudCount: 10, starCount: 520 }
}

function softenTexture(texture, anisotropy = 1) {
  if (!texture) return
  texture.anisotropy = anisotropy
  texture.generateMipmaps = true
  if (texture.minFilter === undefined || texture.minFilter === 1008 /* Linear */) {
    // leave as-is if already mipmapped
  }
  texture.needsUpdate = true
}

/**
 * Strip expensive maps / env on character & furniture materials.
 * Keeps albedo `map` + color so models still read, just flatter.
 */
export function softenModelMaterial(material) {
  if (!material || material.userData?.dzpkSoftened) return material
  material.userData = material.userData || {}
  material.userData.dzpkSoftened = true

  softenTexture(material.map, 1)
  // Drop secondary maps — biggest mobile fill-rate win on skinned meshes.
  if (material.normalMap) material.normalMap = null
  if (material.roughnessMap) material.roughnessMap = null
  if (material.metalnessMap) material.metalnessMap = null
  if (material.aoMap) material.aoMap = null
  if (material.emissiveMap) material.emissiveMap = null
  if (material.bumpMap) material.bumpMap = null
  if (material.displacementMap) material.displacementMap = null
  if ('envMap' in material) material.envMap = null
  if ('metalness' in material) material.metalness = 0
  if ('roughness' in material) material.roughness = Math.max(0.75, Number(material.roughness) || 0.75)
  if ('envMapIntensity' in material) material.envMapIntensity = 0
  material.needsUpdate = true
  return material
}

/**
 * Apply low-power mesh settings to a GLB root (characters, dealer, chairs).
 * Safe no-op on desktop.
 */
export function applyLowPowerModelRoot(root) {
  if (!isLowPowerGpu() || !root) return root
  root.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = false
    object.receiveShadow = false
    object.frustumCulled = true
    const mats = Array.isArray(object.material) ? object.material : [object.material]
    for (const mat of mats) softenModelMaterial(mat)
  })
  return root
}
