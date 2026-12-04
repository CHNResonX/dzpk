import * as THREE from 'three'
import { createSeatedCharacter } from './seatedCharacter.js'
import { getActiveSitPose } from './sitPose.js'

/** Approximate head height in chair-local space for nameplates. */
export const PLAYER_LABEL_HEIGHT = 1.55

/**
 * Seated Polyfork player on a chair — drop-in replacement for AvatarBillboard.
 * Parent should be the seat's chair.group (local +Z toward table).
 */
export class PlayerFigure {
  /**
   * @param {THREE.Object3D} parent
   */
  constructor(parent) {
    this.parent = parent
    /** Anchor used by PokerScene for nameplate Y (chair-local). */
    this.mesh = new THREE.Object3D()
    this.mesh.position.y = PLAYER_LABEL_HEIGHT
    parent.add(this.mesh)

    /** @type {THREE.Group | null} */
    this.figure = null
    this.characterId = null
    this.hidden = false
    this.hasArt = false
  }

  applyFigureOffset() {
    if (!this.figure) return
    const f = this.figure.userData.getFigureOffset?.() || getActiveSitPose()?.figure || {}
    this.figure.position.set(f.x ?? 0, f.y ?? 0, f.z ?? 0)
    this.figure.rotation.set(0, THREE.MathUtils.degToRad(f.yawDeg ?? 0), 0)
    const scale = f.scale ?? 1
    this.figure.scale.setScalar(scale)
  }

  clearFigure() {
    if (!this.figure) return
    this.figure.userData.dispose?.()
    this.figure.removeFromParent()
    this.figure = null
    this.characterId = null
    this.hasArt = false
  }

  /**
   * @param {{ characterId?: string | null } | null} avatar
   * @param {unknown} _images ignored (legacy paper-avatar images)
   * @param {boolean} hidden hide when this is the viewer's own seat
   */
  set(avatar, _images, hidden) {
    this.hidden = Boolean(hidden)
    const id = avatar?.characterId || null

    if (!id) {
      this.clearFigure()
      return
    }

    if (id !== this.characterId) {
      this.clearFigure()
      this.characterId = id
      // Per-seat phase + pose jitter so a full table does not breathe in sync.
      const figure = createSeatedCharacter(id, { animate: true, vary: true, seed: id })
      this.parent.add(figure)
      this.figure = figure
      this.hasArt = true
      this.applyFigureOffset()
    }

    if (this.figure) {
      this.figure.visible = !this.hidden
      this.applyFigureOffset()
    }
  }

  /** Instant first-person hide/show without touching character identity. */
  setHidden(hidden) {
    this.hidden = Boolean(hidden)
    if (this.figure) this.figure.visible = !this.hidden
  }

  /**
   * @param {'agree' | 'nod' | 'shake' | 'fold' | 'armsFolded'} kind
   * @param {number} [duration]
   */
  playReaction(kind, duration) {
    if (!this.figure || this.hidden) return
    this.figure.userData.playReaction?.(kind, duration)
  }

  update(_camera, time, _serverNow, _smoke, dt = 0) {
    if (!this.figure || this.hidden) return
    this.figure.userData.update?.(time, dt)
  }

  dispose() {
    this.clearFigure()
    this.mesh.removeFromParent()
  }
}
