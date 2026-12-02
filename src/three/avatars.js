import * as THREE from 'three'
import { AVATAR_CANVAS } from '../../shared/avatars.js'
import { cigaretteProgress, composeAvatar } from '../avatars/compose.js'
import { resolveAvatar } from '../avatars/library.js'

export const AVATAR_HEIGHT = 1.12
const AVATAR_WIDTH = (AVATAR_HEIGHT * AVATAR_CANVAS.width) / AVATAR_CANVAS.height
const WRIST_HEIGHT = 0.9
const BURN_REDRAW_S = 1
const SMOKE_INTERVAL_S = 0.16
const SMOKE_LIFE_S = 2.6
const SMOKE_POOL = 90

function smokeTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(235,235,240,0.9)')
  g.addColorStop(0.5, 'rgba(210,210,220,0.35)')
  g.addColorStop(1, 'rgba(200,200,210,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export class SmokeSystem {
  constructor(scene) {
    this.texture = smokeTexture()
    this.particles = []
    for (let i = 0; i < SMOKE_POOL; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false, opacity: 0 }),
      )
      sprite.visible = false
      scene.add(sprite)
      this.particles.push({ sprite, age: 0, velocity: new THREE.Vector3() })
    }
    this.cursor = 0
  }

  emit(position) {
    const particle = this.particles[this.cursor]
    this.cursor = (this.cursor + 1) % this.particles.length
    particle.age = 0
    particle.sprite.position.copy(position)
    particle.velocity.set((Math.random() - 0.5) * 0.04, 0.11 + Math.random() * 0.05, (Math.random() - 0.5) * 0.04)
    particle.sprite.visible = true
  }

  update(dt, time) {
    for (const particle of this.particles) {
      if (!particle.sprite.visible) continue
      particle.age += dt
      const t = particle.age / SMOKE_LIFE_S
      if (t >= 1) {
        particle.sprite.visible = false
        continue
      }
      const { sprite, velocity } = particle
      sprite.position.addScaledVector(velocity, dt)
      sprite.position.x += Math.sin(time * 2 + particle.age * 3) * 0.02 * dt
      sprite.scale.setScalar(0.04 + t * 0.2)
      sprite.material.opacity = 0.5 * Math.sin(Math.PI * Math.min(1, t * 1.4)) * (1 - t)
    }
  }

  dispose() {
    for (const { sprite } of this.particles) {
      sprite.removeFromParent()
      sprite.material.dispose()
    }
    this.texture.dispose()
  }
}

/** A flat character that turns about its vertical axis to always face the viewer. */
export class AvatarBillboard {
  constructor(parent, position) {
    this.canvas = document.createElement('canvas')
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.texture.anisotropy = 4
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(AVATAR_WIDTH, AVATAR_HEIGHT),
      new THREE.MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        depthWrite: false,
        alphaTest: 0.02,
        toneMapped: false,
      }),
    )
    this.mesh.position.copy(position)
    // Face the table centre — not the camera — so seats don't all stare at you.
    this.mesh.rotation.y = Math.atan2(-position.x, -position.z)
    this.mesh.visible = false
    this.mesh.renderOrder = 1
    parent.add(this.mesh)

    this.avatar = null
    this.images = {}
    this.key = ''
    this.tip = null
    this.lastBurnDraw = -Infinity
    this.nextPuff = 0
    this.hidden = false
  }

  set(avatar, images, hidden, serverNow) {
    this.avatar = avatar ?? null
    this.images = images
    this.hidden = hidden
    const key = JSON.stringify([avatar, avatar?.imageHash && Boolean(images[avatar.imageHash])])
    if (key !== this.key) {
      this.key = key
      this.redraw(serverNow)
    }
    this.mesh.visible = Boolean(this.avatar?.characterId) && !hidden && this.hasArt
  }

  redraw(now) {
    const resolved = resolveAvatar(this.avatar, this.images, () => {
      this.key = ''
      this.set(this.avatar, this.images, this.hidden, now)
    })
    this.hasArt = Boolean(resolved?.base)
    if (!this.hasArt) {
      this.tip = null
      return
    }
    const progress = cigaretteProgress(this.avatar.cigarette, now)
    const { tip } = composeAvatar(this.canvas, {
      base: resolved.base,
      anchors: resolved.anchors,
      accessories: this.avatar.accessories,
      progress,
    })
    this.tip = tip
    this.texture.needsUpdate = true

    const wristY = resolved.anchors.wrist.y
    this.mesh.position.y = THREE.MathUtils.clamp(WRIST_HEIGHT + (wristY - 0.5) * AVATAR_HEIGHT, 1.0, 1.5)
  }

  update(camera, time, serverNow, smoke) {
    if (!this.mesh.visible) return

    if (!this.avatar.cigarette) return
    if (time - this.lastBurnDraw > BURN_REDRAW_S) {
      this.lastBurnDraw = time
      this.redraw(serverNow)
    }
    if (this.tip && time >= this.nextPuff) {
      this.nextPuff = time + SMOKE_INTERVAL_S * (0.7 + Math.random() * 0.6)
      const local = new THREE.Vector3(
        (this.tip.x - 0.5) * AVATAR_WIDTH,
        (0.5 - this.tip.y) * AVATAR_HEIGHT,
        0.01,
      )
      smoke.emit(this.mesh.localToWorld(local))
    }
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.texture.dispose()
  }
}
