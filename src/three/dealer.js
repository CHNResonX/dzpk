import * as THREE from 'three'

const UP = new THREE.Vector3(0, 1, 0)

function lathe(points, material, segments = 56) {
  return new THREE.Mesh(
    new THREE.LatheGeometry(
      points.map(([radius, y]) => new THREE.Vector2(radius, y)),
      segments,
    ),
    material,
  )
}

function limb(material, from, to, fromRadius, toRadius, segments = 16) {
  const direction = new THREE.Vector3().subVectors(to, from)
  const length = direction.length()
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(toRadius, fromRadius, Math.max(length, 0.001), segments),
    material,
  )
  mesh.position.copy(from).addScaledVector(direction, 0.5)
  mesh.quaternion.setFromUnitVectors(UP, direction.clone().normalize())
  return mesh
}

function joint(material, at, radius, segments = 14) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, segments, segments), material)
  mesh.position.copy(at)
  return mesh
}

function createHand(side, skin, nail) {
  const hand = new THREE.Group()
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.018, 16, 12), skin)
  palm.scale.set(1.55, 0.48, 1.0)
  palm.position.set(0, 0, 0.012)
  hand.add(palm)

  const fingers = [
    { x: -0.03, length: 0.06, curl: 0.018 },
    { x: -0.01, length: 0.068, curl: 0.014 },
    { x: 0.01, length: 0.066, curl: 0.015 },
    { x: 0.03, length: 0.056, curl: 0.02 },
  ]
  for (const finger of fingers) {
    const x = finger.x * side
    const root = new THREE.Vector3(x, 0.002, 0.03)
    const mid = new THREE.Vector3(x, -finger.curl * 0.4, 0.03 + finger.length * 0.5)
    const tip = new THREE.Vector3(x, -finger.curl, 0.03 + finger.length)
    const nailMesh = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 8, 6), nail)
    nailMesh.scale.set(1.15, 0.35, 1.45)
    nailMesh.position.copy(tip).add(new THREE.Vector3(0, 0.0035, 0.002))
    hand.add(
      limb(skin, root, mid, 0.009, 0.0075),
      joint(skin, mid, 0.0075),
      limb(skin, mid, tip, 0.007, 0.005),
      joint(skin, tip, 0.0052),
      nailMesh,
    )
  }

  const thumbRoot = new THREE.Vector3(-0.026 * side, 0, 0.008)
  const thumbMid = new THREE.Vector3(-0.048 * side, -0.006, 0.028)
  const thumbTip = new THREE.Vector3(-0.042 * side, -0.014, 0.052)
  const thumbNail = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 6), nail)
  thumbNail.scale.set(1.1, 0.35, 1.3)
  thumbNail.position.copy(thumbTip)
  hand.add(
    limb(skin, thumbRoot, thumbMid, 0.01, 0.008),
    joint(skin, thumbMid, 0.008),
    limb(skin, thumbMid, thumbTip, 0.007, 0.005),
    joint(skin, thumbTip, 0.005),
    thumbNail,
  )
  return hand
}

function createArm(side, skin, gloss, nail) {
  const arm = new THREE.Group()
  arm.position.set(0.15 * side, 1.4, 0.02)

  const shoulder = new THREE.Vector3(0, 0, 0)
  const elbow = new THREE.Vector3(0.04 * side, -0.22, 0.06)
  const wrist = new THREE.Vector3(0.01 * side, -0.36, 0.28)

  const bracelet = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.004, 8, 20), gloss)
  const forearmDir = new THREE.Vector3().subVectors(wrist, elbow).normalize()
  bracelet.position.copy(wrist).addScaledVector(forearmDir, -0.03)
  bracelet.quaternion.setFromUnitVectors(UP, forearmDir)

  const hand = createHand(side, skin, nail)
  hand.position.copy(wrist)
  hand.rotation.x = 1.05
  hand.rotation.y = 0.15 * side
  hand.rotation.z = 0.1 * side

  arm.add(
    joint(skin, shoulder, 0.046),
    limb(skin, shoulder, elbow, 0.04, 0.03),
    joint(skin, elbow, 0.03),
    limb(skin, elbow, wrist, 0.028, 0.022),
    bracelet,
    hand,
  )
  return arm
}

function createLeg(side, skin, gloss, sheer) {
  const leg = new THREE.Group()
  const hip = new THREE.Vector3(0.072 * side, 0.8, 0)
  const knee = new THREE.Vector3(0.068 * side, 0.45, 0.025)
  const ankle = new THREE.Vector3(0.06 * side, 0.1, -0.01)

  leg.add(
    limb(sheer, hip, knee, 0.068, 0.042),
    joint(sheer, knee, 0.042),
    limb(sheer, knee, ankle, 0.04, 0.026),
    joint(skin, ankle, 0.026),
  )

  const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.022, 0.15), gloss)
  shoe.position.set(ankle.x, 0.05, 0.038)
  shoe.rotation.x = 0.42
  const heel = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.01, 0.088, 10), gloss)
  heel.position.set(ankle.x, 0.038, -0.03)
  const toe = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 8), gloss)
  toe.scale.set(1.05, 0.38, 1.25)
  toe.position.set(ankle.x, 0.052, 0.09)
  leg.add(shoe, heel, toe)
  return leg
}

function createJapaneseHead(skin, hairMat, lip, gloss, accent, blushMat) {
  const head = new THREE.Group()
  head.position.y = 1.58

  // Compact East-Asian skull + soft jaw, continuous with the neck.
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.078, 36, 28), skin)
  skull.scale.set(0.93, 1.1, 0.95)
  skull.position.y = 0.1
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.048, 22, 16), skin)
  jaw.scale.set(0.92, 0.58, 0.8)
  jaw.position.set(0, 0.028, 0.022)
  const chin = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 10), skin)
  chin.scale.set(1.1, 0.7, 1)
  chin.position.set(0, 0.01, 0.05)

  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), skin)
    cheek.scale.set(0.65, 0.8, 0.65)
    cheek.position.set(0.052 * side, 0.068, 0.048)
    const blush = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), blushMat)
    blush.scale.set(1.2, 0.7, 0.4)
    blush.position.set(0.048 * side, 0.06, 0.068)
    head.add(cheek, blush)
  }

  // Long straight black hair with heavy bangs.
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.088, 32, 24), hairMat)
  hairCap.scale.set(1.08, 1.05, 1.1)
  hairCap.position.set(0, 0.115, -0.018)
  const bangs = new THREE.Mesh(new THREE.SphereGeometry(0.05, 18, 12), hairMat)
  bangs.scale.set(1.85, 0.5, 0.6)
  bangs.position.set(0, 0.16, 0.055)
  for (const side of [-1, 1]) {
    const fringe = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), hairMat)
    fringe.scale.set(0.65, 1.55, 0.5)
    fringe.position.set(0.05 * side, 0.125, 0.062)
    head.add(fringe)
  }

  const longLocks = [-1, 1].flatMap((side) =>
    [
      [0.082, 0.02, 0.05, 1.9],
      [0.078, -0.1, 0.042, 2.1],
      [0.07, -0.24, 0.034, 1.8],
      [0.058, -0.36, 0.028, 1.4],
    ].map(([x, y, r, sy]) => {
      const lock = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), hairMat)
      lock.scale.set(0.7, sy, 0.65)
      lock.position.set(x * side, y, side * 0.005)
      return lock
    }),
  )
  const backHair = new THREE.Mesh(new THREE.SphereGeometry(0.068, 18, 14), hairMat)
  backHair.scale.set(1.15, 2.0, 0.75)
  backHair.position.set(0, -0.08, -0.05)
  const backTip = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), hairMat)
  backTip.scale.set(1.1, 1.6, 0.7)
  backTip.position.set(0, -0.28, -0.04)

  // Large almond eyes.
  const eyeWhite = new THREE.MeshStandardMaterial({ color: 0xfff8f2, roughness: 0.22 })
  const irisMat = new THREE.MeshStandardMaterial({ color: 0x1c1410, roughness: 0.25 })
  const browMat = new THREE.MeshStandardMaterial({ color: 0x14100e, roughness: 0.5 })
  const eyes = [-0.03, 0.03].map((x) => {
    const eye = new THREE.Group()
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.019, 14, 12), eyeWhite)
    white.scale.set(1.45, 1.05, 0.36)
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.011, 12, 10), irisMat)
    iris.position.z = 0.007
    const highlight = new THREE.Mesh(
      new THREE.SphereGeometry(0.004, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.1 }),
    )
    highlight.position.set(0.004, 0.005, 0.014)
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.005, 0.008), browMat)
    lid.position.set(0, 0.016, 0.008)
    lid.rotation.z = x > 0 ? -0.22 : 0.22
    const lash = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.003, 0.005), browMat)
    lash.position.set(0, 0.011, 0.013)
    eye.add(white, iris, highlight, lid, lash)
    eye.position.set(x, 0.108, 0.072)
    return eye
  })

  // Soft brows
  for (const side of [-1, 1]) {
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.004, 0.006), browMat)
    brow.position.set(0.03 * side, 0.132, 0.07)
    brow.rotation.z = side > 0 ? -0.25 : 0.25
    head.add(brow)
  }

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), skin)
  nose.scale.set(0.5, 0.9, 1.1)
  nose.position.set(0, 0.07, 0.086)
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.022, 0.009), skin)
  bridge.position.set(0, 0.088, 0.078)

  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 8), lip)
  mouth.scale.set(1.65, 0.4, 0.55)
  mouth.position.set(0, 0.036, 0.074)
  const lowerLip = new THREE.Mesh(new THREE.SphereGeometry(0.01, 10, 8), lip)
  lowerLip.scale.set(1.35, 0.38, 0.6)
  lowerLip.position.set(0, 0.027, 0.076)

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), skin)
    ear.scale.set(0.38, 1.05, 0.55)
    ear.position.set(0.074 * side, 0.092, 0.004)
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.011, 0.0025, 8, 18), gloss)
    hoop.rotation.y = Math.PI / 2
    hoop.position.set(0.08 * side, 0.07, 0.01)
    const drop = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 6), accent)
    drop.position.set(0.08 * side, 0.052, 0.01)
    head.add(ear, hoop, drop)
  }

  head.add(
    skull,
    jaw,
    chin,
    hairCap,
    bangs,
    backHair,
    backTip,
    ...longLocks,
    nose,
    bridge,
    mouth,
    lowerLip,
    ...eyes,
  )
  return head
}

/**
 * Japanese female dealer — long black hair, fitted dress, facing +z.
 * Call `update(time, dealing, dt)` every frame.
 */
/** Slightly larger than real scale to match the oversized table / chairs. */
export const DEALER_SCALE = 1.16

export function createDealer() {
  const group = new THREE.Group()
  group.scale.setScalar(DEALER_SCALE)
  const skin = new THREE.MeshStandardMaterial({ color: 0xf2cbb0, roughness: 0.48 })
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x0e0b09, roughness: 0.48 })
  const lip = new THREE.MeshStandardMaterial({ color: 0xc84e5a, roughness: 0.32 })
  const nail = new THREE.MeshStandardMaterial({ color: 0xd66a74, roughness: 0.28 })
  const dress = new THREE.MeshStandardMaterial({ color: 0x0e0c12, roughness: 0.3, metalness: 0.18 })
  const accent = new THREE.MeshStandardMaterial({ color: 0xb01028, roughness: 0.3, metalness: 0.28 })
  const gloss = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.2, metalness: 0.9 })
  const blushMat = new THREE.MeshStandardMaterial({
    color: 0xf0a0a8,
    roughness: 0.6,
    transparent: true,
    opacity: 0.45,
  })
  const sheer = new THREE.MeshStandardMaterial({
    color: 0xf2cbb0,
    roughness: 0.52,
    transparent: true,
    opacity: 0.9,
  })

  const torso = new THREE.Group()
  torso.scale.z = 0.68
  // Hourglass dress + continuous neck into head.
  torso.add(
    lathe(
      [
        [0, 0.55],
        [0.205, 0.55],
        [0.22, 0.7],
        [0.2, 0.86],
        [0.145, 0.98],
        [0.115, 1.06],
        [0.15, 1.16],
        [0.178, 1.26],
        [0.165, 1.34],
        [0.1, 1.38],
        [0, 1.38],
      ],
      dress,
    ),
    lathe(
      [
        [0, 1.34],
        [0.095, 1.34],
        [0.11, 1.4],
        [0.085, 1.46],
        [0.048, 1.5],
        [0.038, 1.54],
        [0.036, 1.58],
        [0.028, 1.6],
        [0, 1.605],
      ],
      skin,
    ),
  )

  // Bust volume under the dress.
  for (const side of [-1, 1]) {
    const bust = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), dress)
    bust.scale.set(0.95, 0.85, 0.7)
    bust.position.set(0.055 * side, 1.28, 0.08)
    torso.add(bust)
  }

  const vLeft = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.2, 0.008), accent)
  vLeft.position.set(-0.032, 1.28, 0.125)
  vLeft.rotation.z = 0.38
  const vRight = vLeft.clone()
  vRight.position.x = 0.032
  vRight.rotation.z = -0.38

  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.012, 12, 48), gloss)
  belt.rotation.x = Math.PI / 2
  belt.position.y = 1.06
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.024, 0.016), gloss)
  buckle.position.set(0, 1.06, 0.125)
  const choker = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.005, 10, 28), gloss)
  choker.rotation.x = Math.PI / 2
  choker.position.y = 1.555
  const pendant = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), accent)
  pendant.position.set(0, 1.53, 0.042)
  torso.add(belt, buckle, choker, pendant, vLeft, vRight)

  const head = createJapaneseHead(skin, hairMat, lip, gloss, accent, blushMat)

  for (const side of [-1, 1]) {
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.15, 8), dress)
    strap.position.set(0.095 * side, 1.4, 0.015)
    strap.rotation.z = -0.58 * side
    strap.rotation.x = 0.12
    group.add(strap)
  }

  const rightArm = createArm(-1, skin, gloss, nail)
  const leftArm = createArm(1, skin, gloss, nail)
  group.add(torso, head, rightArm, leftArm, createLeg(-1, skin, gloss, sheer), createLeg(1, skin, gloss, sheer))

  group.traverse((object) => {
    if (object.isMesh) object.castShadow = true
  })

  let armSwing = 0
  const headBaseY = head.position.y
  group.userData.update = (time, dealing, dt) => {
    const breath = Math.sin(time * 1.5) * 0.005
    torso.scale.y = 1 + breath
    head.position.y = headBaseY + breath * 1.4
    head.rotation.y = Math.sin(time * 0.65) * 0.05
    const target = dealing ? -0.26 + Math.sin(time * 16) * 0.15 : 0
    armSwing += (target - armSwing) * Math.min(1, dt * 10)
    rightArm.rotation.x = armSwing
    leftArm.rotation.x = armSwing * 0.22
  }
  return group
}
