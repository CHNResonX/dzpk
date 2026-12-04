import * as THREE from 'three'
import { getString, setString, PrefKey } from '../prefs.js'

/** @typedef {'day' | 'night'} SkyMode */

export const SKY_MODES = [
  { id: 'day', label: '白天' },
  { id: 'night', label: '夜晚' },
]

/** Tunable look — table lab / settings can mutate. */
export const SKY = {
  /** @type {SkyMode} */
  mode: 'night',
  /** Soft cloud count (day). */
  cloudCount: 10,
  /** Star point count (night). */
  starCount: 520,
  /** Sun / moon disc scale. */
  sunScale: 1,
  moonScale: 1,
  /** Extra sky brightness (0.6–1.4). */
  brightness: 1,
}

const DAY = {
  zenith: new THREE.Color(0x6eb7e8),
  horizon: new THREE.Color(0xd9eefc),
  fog: new THREE.Color(0xb7d4ea),
  fogNear: 18,
  fogFar: 42,
  hemiSky: 0xc8e4ff,
  hemiGround: 0x8a7a60,
  hemiIntensity: 0.85,
  exposure: 1.18,
}

const NIGHT = {
  zenith: new THREE.Color(0x02040a),
  horizon: new THREE.Color(0x0c1424),
  fog: new THREE.Color(0x07090b),
  fogNear: 12,
  fogFar: 26,
  hemiSky: 0x8899aa,
  hemiGround: 0x0a0806,
  hemiIntensity: 0.5,
  exposure: 1.1,
}

export function getSavedSkyMode() {
  const raw = getString(PrefKey.skyMode, SKY.mode)
  return raw === 'day' ? 'day' : 'night'
}

export function saveSkyMode(mode) {
  const next = mode === 'day' ? 'day' : 'night'
  SKY.mode = next
  setString(PrefKey.skyMode, next)
  return next
}

function makeDomeMaterial(zenith, horizon) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: zenith.clone() },
      bottomColor: { value: horizon.clone() },
      offset: { value: 0.12 },
      exponent: { value: 0.65 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform float offset;
      uniform float exponent;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        float t = max(pow(max(h + offset, 0.0), exponent), 0.0);
        gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0);
      }
    `,
  })
}

function createCloudMesh(rng) {
  const group = new THREE.Group()
  const mat = new THREE.MeshStandardMaterial({
    color: 0xf4f8fc,
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  })
  const blobs = 3 + Math.floor(rng() * 3)
  for (let i = 0; i < blobs; i++) {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), mat)
    const sx = 1.4 + rng() * 1.8
    const sy = 0.45 + rng() * 0.35
    const sz = 1.1 + rng() * 1.4
    mesh.scale.set(sx, sy, sz)
    mesh.position.set((rng() - 0.5) * 2.4, (rng() - 0.5) * 0.35, (rng() - 0.5) * 1.6)
    group.add(mesh)
  }
  return group
}

function createStars(count) {
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    // Upper hemisphere shell.
    const u = Math.random()
    const v = Math.random()
    const theta = u * Math.PI * 2
    const phi = Math.acos(0.08 + v * 0.92) // avoid nadir
    const r = 38 + Math.random() * 6
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta)
    positions[i * 3 + 1] = r * Math.cos(phi)
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)
    const c = 0.75 + Math.random() * 0.25
    colors[i * 3] = c
    colors[i * 3 + 1] = c
    colors[i * 3 + 2] = 0.85 + Math.random() * 0.15
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mat = new THREE.PointsMaterial({
    size: 0.09,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  })
  return new THREE.Points(geo, mat)
}

function mulberry32(seed) {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Large dome + day (sun/clouds) / night (moon/stars) props.
 * Call `setMode` and `applyToScene` when switching; `update(time)` each frame.
 */
export function createSky(options = {}) {
  const group = new THREE.Group()
  group.name = 'sky'

  const mode = options.mode === 'day' || options.mode === 'night' ? options.mode : getSavedSkyMode()
  SKY.mode = mode
  if (options.cloudCount != null) SKY.cloudCount = options.cloudCount
  if (options.starCount != null) SKY.starCount = options.starCount
  if (options.brightness != null) SKY.brightness = options.brightness

  const lowSky = SKY.cloudCount <= 5 || SKY.starCount <= 200
  const domeMat = makeDomeMaterial(NIGHT.zenith, NIGHT.horizon)
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(46, lowSky ? 16 : 32, lowSky ? 12 : 20),
    domeMat,
  )
  dome.renderOrder = -10
  group.add(dome)

  // --- Day layer ---
  const dayLayer = new THREE.Group()
  dayLayer.name = 'sky-day'
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, lowSky ? 12 : 24, lowSky ? 10 : 18),
    new THREE.MeshBasicMaterial({ color: 0xfff2b0 }),
  )
  sun.position.set(18, 22, -12)
  const sunGlow = new THREE.Mesh(
    new THREE.SphereGeometry(2.4, 20, 16),
    new THREE.MeshBasicMaterial({
      color: 0xffe08a,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }),
  )
  sun.add(sunGlow)
  dayLayer.add(sun)

  const sunLight = new THREE.DirectionalLight(0xfff0d0, 0.55)
  sunLight.position.copy(sun.position)
  dayLayer.add(sunLight)

  const clouds = []
  const rng = mulberry32(42)
  for (let i = 0; i < SKY.cloudCount; i++) {
    const cloud = createCloudMesh(rng)
    const ang = (i / SKY.cloudCount) * Math.PI * 2 + rng() * 0.4
    const rad = 16 + rng() * 14
    const y = 10 + rng() * 8
    cloud.position.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad)
    cloud.lookAt(0, y * 0.4, 0)
    cloud.userData.speed = 0.015 + rng() * 0.025
    cloud.userData.radius = rad
    cloud.userData.baseAng = ang
    cloud.userData.baseY = y
    dayLayer.add(cloud)
    clouds.push(cloud)
  }
  group.add(dayLayer)

  // --- Night layer ---
  const nightLayer = new THREE.Group()
  nightLayer.name = 'sky-night'
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(0.85, 24, 18),
    new THREE.MeshStandardMaterial({
      color: 0xe8eef8,
      emissive: 0xb8c4d8,
      emissiveIntensity: 0.65,
      roughness: 0.9,
      metalness: 0,
    }),
  )
  moon.position.set(-16, 18, 10)
  const moonGlow = new THREE.Mesh(
    new THREE.SphereGeometry(1.7, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0xc8d4ee,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    }),
  )
  moon.add(moonGlow)
  nightLayer.add(moon)

  const moonLight = new THREE.DirectionalLight(0xb8c8e8, 0.22)
  moonLight.position.copy(moon.position)
  nightLayer.add(moonLight)

  const stars = createStars(SKY.starCount)
  nightLayer.add(stars)
  group.add(nightLayer)

  /** @type {THREE.Scene | null} */
  let boundScene = null
  /** @type {THREE.WebGLRenderer | null} */
  let boundRenderer = null
  /** @type {THREE.HemisphereLight | null} */
  let boundHemi = null

  const applyPalette = (palette) => {
    const b = SKY.brightness
    domeMat.uniforms.topColor.value.copy(palette.zenith).multiplyScalar(b)
    domeMat.uniforms.bottomColor.value.copy(palette.horizon).multiplyScalar(b)
    if (boundScene) {
      boundScene.background = palette.fog.clone().multiplyScalar(Math.min(1.05, b))
      if (boundScene.fog) {
        boundScene.fog.color.copy(palette.fog)
        boundScene.fog.near = palette.fogNear
        boundScene.fog.far = palette.fogFar
      } else {
        boundScene.fog = new THREE.Fog(palette.fog.getHex(), palette.fogNear, palette.fogFar)
      }
    }
    if (boundHemi) {
      boundHemi.color.setHex(palette.hemiSky)
      boundHemi.groundColor.setHex(palette.hemiGround)
      boundHemi.intensity = palette.hemiIntensity * b
    }
    if (boundRenderer) {
      boundRenderer.toneMappingExposure = palette.exposure * b
    }
  }

  const setMode = (next) => {
    const modeNow = next === 'day' ? 'day' : 'night'
    SKY.mode = modeNow
    dayLayer.visible = modeNow === 'day'
    nightLayer.visible = modeNow === 'night'
    sun.scale.setScalar(SKY.sunScale)
    moon.scale.setScalar(SKY.moonScale)
    applyPalette(modeNow === 'day' ? DAY : NIGHT)
  }

  group.userData.setMode = setMode
  group.userData.getMode = () => SKY.mode
  group.userData.bindScene = (scene, { renderer = null, hemi = null } = {}) => {
    boundScene = scene
    boundRenderer = renderer
    boundHemi = hemi
    setMode(SKY.mode)
  }
  group.userData.applyTuning = () => {
    sun.scale.setScalar(SKY.sunScale)
    moon.scale.setScalar(SKY.moonScale)
    applyPalette(SKY.mode === 'day' ? DAY : NIGHT)
  }
  group.userData.update = (time) => {
    if (dayLayer.visible) {
      for (const cloud of clouds) {
        const ang = cloud.userData.baseAng + time * cloud.userData.speed
        const rad = cloud.userData.radius
        cloud.position.x = Math.cos(ang) * rad
        cloud.position.z = Math.sin(ang) * rad
        cloud.position.y = cloud.userData.baseY + Math.sin(time * 0.2 + rad) * 0.25
      }
      sunGlow.material.opacity = 0.22 + Math.sin(time * 0.7) * 0.04
    }
    if (nightLayer.visible) {
      stars.rotation.y = time * 0.004
      moonGlow.material.opacity = 0.14 + Math.sin(time * 0.5) * 0.03
    }
  }

  setMode(mode)
  return group
}
