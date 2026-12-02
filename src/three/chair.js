import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

const LEATHER_COLORS = { empty: 0x4a151c, taken: 0x2a2d33, mine: 0xa67c3a }

function addShadow(mesh) {
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function softBox(w, h, d, radius, material, segments = 3) {
  return addShadow(new THREE.Mesh(new RoundedBoxGeometry(w, h, d, segments, radius), material))
}

/** Soft leather grain. Kept low-contrast so sides don't look blotchy. */
function leatherTexture() {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#bdb7b0'
  ctx.fillRect(0, 0, size, size)
  for (let i = 0; i < 4000; i++) {
    const shade = 170 + Math.floor(Math.random() * 40)
    ctx.fillStyle = `rgba(${shade},${shade - 3},${shade - 6},0.25)`
    ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(1.6, 1.6)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/** Matches the oversized felt (~4×2m) so chairs don’t look like toys. */
export const CHAIR_SCALE = 1.42

/**
 * Casino chair — wide rounded-rect seat, short pedestal.
 * Local +Z faces the table, backrest at −Z.
 */
export function createChair() {
  const group = new THREE.Group()
  group.scale.setScalar(CHAIR_SCALE)
  const map = leatherTexture()
  const leather = new THREE.MeshStandardMaterial({
    color: LEATHER_COLORS.empty,
    map,
    roughness: 0.74,
    metalness: 0.05,
  })
  const leatherPlain = new THREE.MeshStandardMaterial({
    color: LEATHER_COLORS.empty,
    roughness: 0.7,
    metalness: 0.05,
  })
  const stitch = new THREE.MeshStandardMaterial({ color: 0x1a1012, roughness: 0.9 })
  const metal = new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.4, metalness: 0.85 })
  const chrome = new THREE.MeshStandardMaterial({ color: 0xb0b6c0, roughness: 0.2, metalness: 1 })
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.92 })

  const seatW = 0.56
  const seatD = 0.46
  const seatY = 0.3

  const pan = softBox(seatW, 0.045, seatD, 0.04, leather, 4)
  pan.position.set(0, seatY, 0.02)

  const cushion = softBox(seatW - 0.04, 0.055, seatD - 0.04, 0.035, leatherPlain, 4)
  cushion.position.set(0, seatY + 0.042, 0.02)

  for (const [x, z] of [
    [-0.12, 0.08],
    [0.12, 0.08],
    [-0.12, -0.08],
    [0.12, -0.08],
  ]) {
    const button = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 6), stitch))
    button.position.set(x, seatY + 0.075, z + 0.02)
    group.add(button)
  }

  // —— Backrest ——
  const backW = seatW - 0.02
  const backShell = softBox(backW, 0.52, 0.055, 0.028, leather, 3)
  backShell.position.set(0, seatY + 0.38, -0.22)
  backShell.rotation.x = -0.08

  const lumbar = softBox(backW - 0.08, 0.14, 0.04, 0.02, leatherPlain, 3)
  lumbar.position.set(0, seatY + 0.22, -0.175)

  const headroll = softBox(backW - 0.06, 0.07, 0.05, 0.022, leatherPlain, 3)
  headroll.position.set(0, seatY + 0.62, -0.2)

  for (const side of [-1, 1]) {
    const wing = softBox(0.045, 0.42, 0.05, 0.018, leatherPlain, 3)
    wing.position.set((backW * 0.5 - 0.01) * side, seatY + 0.38, -0.16)
    wing.rotation.x = -0.06
    group.add(wing)
  }

  for (const x of [-0.12, 0, 0.12]) {
    for (const y of [seatY + 0.28, seatY + 0.42, seatY + 0.56]) {
      const button = addShadow(new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 6), stitch))
      button.position.set(x, y, -0.185)
      group.add(button)
    }
  }

  // —— Armrests ——
  for (const side of [-1, 1]) {
    const stalk = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.14, 12), chrome))
    stalk.position.set((seatW * 0.5 - 0.04) * side, seatY + 0.1, 0.02)
    const pad = softBox(0.055, 0.035, 0.28, 0.014, leatherPlain, 3)
    pad.position.set((seatW * 0.5 - 0.04) * side, seatY + 0.18, 0.02)
    group.add(stalk, pad)
  }

  // —— Short pedestal ——
  const seatPlate = softBox(0.2, 0.02, 0.18, 0.012, metal, 2)
  seatPlate.position.set(0, seatY - 0.028, 0.02)

  const stemH = 0.14
  const stem = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, stemH, 14), chrome))
  stem.position.set(0, stemH * 0.5 + 0.02, 0.02)

  const hub = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.02, 20), metal))
  hub.position.set(0, 0.028, 0.02)

  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * Math.PI * 2
    const leg = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.12, 10), metal))
    leg.rotation.z = Math.PI / 2
    leg.rotation.y = angle
    leg.position.set(Math.sin(angle) * 0.06, 0.02, Math.cos(angle) * 0.06 + 0.02)
    const wheel = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.009, 12), rubber))
    wheel.rotation.z = Math.PI / 2
    wheel.rotation.y = angle
    wheel.position.set(Math.sin(angle) * 0.12, 0.012, Math.cos(angle) * 0.12 + 0.02)
    group.add(leg, wheel)
  }

  group.add(pan, cushion, backShell, lumbar, headroll, seatPlate, stem, hub)

  const tintTargets = [leather, leatherPlain]

  return {
    group,
    hitMeshes: [cushion, pan, backShell, headroll],
    setStatus(status, hovered) {
      const tint = new THREE.Color(LEATHER_COLORS[status])
      for (const mat of tintTargets) mat.color.copy(tint)
      const glow = status === 'mine' ? 0x2a1d05 : hovered && status === 'empty' ? 0x3a1018 : 0
      for (const mat of tintTargets) mat.emissive.setHex(glow)
    },
  }
}
