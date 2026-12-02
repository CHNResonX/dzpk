import * as THREE from 'three'

/**
 * Table hourglass: turned brass stands, lathed glass bulbs, draining sand.
 * Shown during the action time-bank (沙漏) phase. Does not spin.
 */
export function createHourglass() {
  const group = new THREE.Group()
  group.visible = false

  const brass = new THREE.MeshStandardMaterial({
    color: 0xc9a45a,
    metalness: 0.82,
    roughness: 0.28,
  })
  const brassDark = new THREE.MeshStandardMaterial({
    color: 0x8a6a38,
    metalness: 0.75,
    roughness: 0.38,
  })
  const glass = new THREE.MeshStandardMaterial({
    color: 0xcfe4f2,
    metalness: 0.08,
    roughness: 0.08,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const sandMat = new THREE.MeshStandardMaterial({
    color: 0xe6b64a,
    roughness: 0.9,
    metalness: 0.02,
  })
  const sandDark = new THREE.MeshStandardMaterial({
    color: 0xc99235,
    roughness: 0.92,
    metalness: 0.02,
  })

  // Pedestal plinth
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.012, 32), brassDark)
  base.position.y = -0.108
  base.castShadow = true

  const topPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.008, 32), brass)
  topPlate.position.y = 0.1
  topPlate.castShadow = true
  const topRim = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.0035, 8, 32), brassDark)
  topRim.rotation.x = Math.PI / 2
  topRim.position.y = 0.104

  const botPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.008, 32), brass)
  botPlate.position.y = -0.1
  botPlate.castShadow = true
  const botRim = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.0035, 8, 32), brassDark)
  botRim.rotation.x = Math.PI / 2
  botRim.position.y = -0.096

  // Four slender posts with collar rings + ball finials
  for (const [px, pz] of [
    [-0.034, -0.034],
    [0.034, -0.034],
    [-0.034, 0.034],
    [0.034, 0.034],
  ]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.2, 10), brass)
    post.position.set(px, 0, pz)
    post.castShadow = true
    const midRing = new THREE.Mesh(new THREE.TorusGeometry(0.0055, 0.0016, 6, 12), brassDark)
    midRing.rotation.x = Math.PI / 2
    midRing.position.set(px, 0, pz)
    const topBall = new THREE.Mesh(new THREE.SphereGeometry(0.005, 10, 8), brass)
    topBall.position.set(px, 0.106, pz)
    const botBall = new THREE.Mesh(new THREE.SphereGeometry(0.005, 10, 8), brass)
    botBall.position.set(px, -0.106, pz)
    group.add(post, midRing, topBall, botBall)
  }

  // Classic dual-bulb glass via lathe profile (radius, height)
  const bulbPts = [
    new THREE.Vector2(0.002, 0.078),
    new THREE.Vector2(0.034, 0.072),
    new THREE.Vector2(0.038, 0.055),
    new THREE.Vector2(0.032, 0.032),
    new THREE.Vector2(0.014, 0.012),
    new THREE.Vector2(0.005, 0.002),
    new THREE.Vector2(0.005, -0.002),
    new THREE.Vector2(0.014, -0.012),
    new THREE.Vector2(0.032, -0.032),
    new THREE.Vector2(0.038, -0.055),
    new THREE.Vector2(0.034, -0.072),
    new THREE.Vector2(0.002, -0.078),
  ]
  const bulb = new THREE.Mesh(new THREE.LatheGeometry(bulbPts, 36), glass)
  bulb.renderOrder = 2

  // Neck ring (waist collar)
  const waist = new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.0022, 8, 20), brassDark)
  waist.rotation.x = Math.PI / 2

  // Upper sand cone (shrinks as level drops)
  const upperSand = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.055, 24), sandMat)
  upperSand.position.y = 0.03
  upperSand.rotation.x = Math.PI

  // Lower sand mound (grows as level drops)
  const lowerSand = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.05, 24), sandDark)
  lowerSand.position.y = -0.052
  lowerSand.scale.set(1, 0.1, 1)

  // Falling stream + tiny sparkle beads
  const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0028, 0.036, 8), sandMat)
  stream.position.y = 0

  group.add(base, topPlate, topRim, botPlate, botRim, bulb, waist, upperSand, lowerSand, stream)

  const ud = {
    upperSand,
    lowerSand,
    stream,
    appear: 0,
    targetAppear: 0,
    level: 1,
    yaw: 0,
  }
  group.userData = ud

  /**
   * @param {number} dt
   * @param {{ active: boolean, level: number, x: number, y: number, z: number, yaw?: number }} state
   */
  ud.update = (dt, state) => {
    ud.targetAppear = state.active ? 1 : 0
    ud.appear += (ud.targetAppear - ud.appear) * Math.min(1, dt * 8)
    group.visible = ud.appear > 0.02
    if (!group.visible) return

    const s = 0.58 + 0.42 * ud.appear
    group.scale.setScalar(s)
    group.position.set(state.x, state.y + (1 - ud.appear) * 0.08, state.z)
    // Face the seat (outward); no continuous spin.
    if (state.yaw != null) ud.yaw = state.yaw
    group.rotation.y = ud.yaw

    const level = THREE.MathUtils.clamp(state.level, 0, 1)
    ud.level = level
    const up = Math.max(0.06, level)
    upperSand.scale.set(up, up, up)
    upperSand.visible = level > 0.03
    const low = Math.max(0.1, 1 - level)
    lowerSand.scale.set(low * 0.95, low, low * 0.95)
    stream.visible = level > 0.04 && level < 0.98
  }

  return group
}
