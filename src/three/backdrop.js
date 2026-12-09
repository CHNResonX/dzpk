import * as THREE from 'three'
import { drawSuit } from './suitShapes.js'
import { themeColor } from './theme.js'

const SUIT_ORDER = ['s', 'h', 'c', 'd']

function createFloorTexture() {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = themeColor('--brand-floor', '#0c0e11')
  ctx.fillRect(0, 0, size, size)

  SUIT_ORDER.forEach((suit, i) => {
    ctx.fillStyle = suit === 'h' || suit === 'd' ? '#2a1114' : themeColor('--brand-floor-mark', '#171a20')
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

/**
 * Room floor under the table (suit print kept).
 * `lean: true` — smaller disc for the locked overview (still patterned; no floaters).
 */
export function createBackdrop({ lean = false } = {}) {
  const group = new THREE.Group()

  const radius = lean ? 6.5 : 18
  const segments = lean ? 32 : 64
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(radius, segments),
    new THREE.MeshStandardMaterial({ map: createFloorTexture(), roughness: 0.85 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  group.add(floor)

  group.userData.update = () => {}
  return group
}
