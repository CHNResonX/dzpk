import * as THREE from 'three'
import { drawSuit, suitShapes } from './suitShapes.js'

const SUIT_ORDER = ['s', 'h', 'c', 'd']
const RING_RADIUS = 10.5
const SUIT_COUNT = 12

function createFloorTexture() {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#0c0e11'
  ctx.fillRect(0, 0, size, size)

  SUIT_ORDER.forEach((suit, i) => {
    ctx.fillStyle = suit === 'h' || suit === 'd' ? '#2a1114' : '#171a20'
    drawSuit(ctx, suit, (i % 2) * 128 + 64, Math.floor(i / 2) * 128 + 64, 30)
  })

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(18, 18)
  texture.anisotropy = 8
  return texture
}

/** Dark floor printed with suits plus a ring of large floating suit sculptures. */
export function createBackdrop() {
  const group = new THREE.Group()

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(18, 64),
    new THREE.MeshStandardMaterial({ map: createFloorTexture(), roughness: 0.85 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  group.add(floor)

  const materials = {
    dark: new THREE.MeshStandardMaterial({
      color: 0x2a2d34,
      metalness: 0.85,
      roughness: 0.28,
      emissive: 0x0b0c10,
    }),
    red: new THREE.MeshStandardMaterial({
      color: 0xb0182c,
      metalness: 0.5,
      roughness: 0.3,
      emissive: 0x3a0610,
    }),
  }
  const geometries = Object.fromEntries(
    SUIT_ORDER.map((suit) => {
      const geometry = new THREE.ExtrudeGeometry(suitShapes(suit), {
        depth: 0.28,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.05,
        bevelSegments: 4,
        curveSegments: 32,
      })
      geometry.center()
      return [suit, geometry]
    }),
  )

  const floaters = []
  for (let i = 0; i < SUIT_COUNT; i++) {
    const suit = SUIT_ORDER[i % SUIT_ORDER.length]
    const angle = (i / SUIT_COUNT) * Math.PI * 2 + Math.PI / SUIT_COUNT
    const baseY = 3.2 + (i % 2) * 1.5

    const pivot = new THREE.Group()
    pivot.position.set(Math.cos(angle) * RING_RADIUS, baseY, Math.sin(angle) * RING_RADIUS)
    pivot.lookAt(0, baseY, 0)

    const mesh = new THREE.Mesh(
      geometries[suit],
      suit === 'h' || suit === 'd' ? materials.red : materials.dark,
    )
    mesh.scale.setScalar(1.7 - (i % 3) * 0.25)
    pivot.add(mesh)
    group.add(pivot)
    floaters.push({ pivot, mesh, baseY, phase: i * 1.7 })
  }

  const lights = [
    [0xff3344, -7, 3.5, -5],
    [0xff3344, 7, 3.5, 5],
    [0x7f9cff, 7, 3.5, -5],
    [0x7f9cff, -7, 3.5, 5],
  ]
  for (const [color, x, y, z] of lights) {
    const light = new THREE.PointLight(color, 26, 0, 2)
    light.position.set(x, y, z)
    group.add(light)
  }

  group.userData.update = (time) => {
    for (const { pivot, mesh, baseY, phase } of floaters) {
      pivot.position.y = baseY + Math.sin(time * 0.6 + phase) * 0.18
      mesh.rotation.y = Math.sin(time * 0.35 + phase) * 0.6
    }
  }
  return group
}
