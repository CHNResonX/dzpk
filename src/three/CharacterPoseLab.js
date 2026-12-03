import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { createChair, CHAIR_SCALE } from './chair.js'
import { CHARACTER_MODELS, DEALER_MODELS, PLAYER_MODELS } from './seatedCharacter.js'
import { createSeatedCharacter } from './seatedCharacter.js'
import {
  applySitPose,
  cloneSitPose,
  defaultSitPose,
  getActiveSitPose,
  mergeSitPose,
  mirrorArmPoseFromLeft,
  setActiveSitPose,
} from './sitPose.js'
import savedSitPose from './poseLab/saved-sit-pose.json'

const HISTORY_LIMIT = 80

function round(n, digits = 4) {
  const p = 10 ** digits
  return Math.round(n * p) / p
}

/**
 * Off-table studio: ONE armchair + ONE player.
 * Same local frame as the seat lab: chair +Z faces “table” / camera;
 * figureZ < 0 tucks toward the backrest.
 */
export class CharacterPoseLab {
  constructor(container) {
    this.container = container
    this.pose = cloneSitPose(getActiveSitPose())
    this.editTarget = 'figure' // figure | chair
    this.mode = 'translate'
    this._suppressHistory = true
    this._undoStack = []
    this._redoStack = []
    this._dragHistoryPushed = false

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    this.renderer.shadowMap.enabled = false
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    container.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x0a0c10)
    this.scene.fog = new THREE.Fog(0x0a0c10, 6, 16)

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 40)
    // View the chair from the “table” side (+Z), matching seat-lab facing.
    this.camera.position.set(1.4, 1.25, 2.6)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.target.set(0, 0.65, 0)
    this.controls.minDistance = 0.8
    this.controls.maxDistance = 8
    this.controls.maxPolarAngle = 1.45

    this.transform = new TransformControls(this.camera, this.renderer.domElement)
    this.transform.setSpace('local')
    this.transform.setMode('translate')
    this.transform.addEventListener('dragging-changed', (event) => {
      this.controls.enabled = !event.value
      if (event.value) {
        if (!this._dragHistoryPushed) {
          this.pushHistory()
          this._dragHistoryPushed = true
        }
      } else {
        this._dragHistoryPushed = false
        this.captureFromMesh()
      }
    })
    this.transform.addEventListener('objectChange', () => this.captureFromMesh())
    this.scene.add(this.transform.getHelper())

    this.clock = new THREE.Clock()
    this.root = null
    this.chair = null
    this.figure = null

    this.buildStage()
    this.rebuildActor()
    this.applyPoseToActor()
    this.selectEditTarget(this.editTarget)

    this._suppressHistory = false
    this._undoStack = []
    this._redoStack = []

    this.onKeyDown = this.onKeyDown.bind(this)
    window.addEventListener('keydown', this.onKeyDown)
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()
    this.renderer.setAnimationLoop(this.renderFrame)
  }

  buildStage() {
    // Minimal studio — no poker backdrop (avoids extra clutter / “extra chairs”).
    this.scene.add(new THREE.HemisphereLight(0xfff6e8, 0x1a1510, 0.75))
    this.scene.add(new THREE.AmbientLight(0x2a3040, 0.45))
    const key = new THREE.DirectionalLight(0xfff1d6, 1.15)
    key.position.set(2.2, 4, 3)
    this.scene.add(key)

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(2.2, 64),
      new THREE.MeshStandardMaterial({ color: 0x12141a, roughness: 0.92 }),
    )
    floor.rotation.x = -Math.PI / 2
    floor.position.y = 0
    this.scene.add(floor)

    // Soft mark under the single chair.
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 48),
      new THREE.MeshBasicMaterial({ color: 0x2a2218, transparent: true, opacity: 0.55 }),
    )
    pad.rotation.x = -Math.PI / 2
    pad.position.y = 0.002
    this.scene.add(pad)
  }

  clearActor() {
    this.transform.detach()
    if (this.figure) {
      this.figure.userData.dispose?.()
      this.figure = null
    }
    this.chair = null
    if (this.root) {
      this.scene.remove(this.root)
      this.root = null
    }
  }

  rebuildActor() {
    this.clearActor()

    this.root = new THREE.Group()
    this.root.name = 'pose-studio-root'
    this.scene.add(this.root)

    this.chair = createChair()
    this.chair.group.scale.setScalar(this.pose.chair?.scale ?? CHAIR_SCALE)
    // Do NOT flip the chair — keep seat-lab frame: local +Z toward table / camera.
    this.root.add(this.chair.group)

    this.figure = createSeatedCharacter(this.pose.modelId, {
      animate: true,
      pose: this.pose,
    })
    this.root.add(this.figure)
  }

  applyPoseToActor() {
    if (!this.figure) return
    const f = this.pose.figure || {}
    this.figure.position.set(f.x ?? 0, f.y ?? 0, f.z ?? 0)
    this.figure.rotation.set(0, THREE.MathUtils.degToRad(f.yawDeg ?? 0), 0)
    this.figure.scale.setScalar(f.scale ?? 1)
    this.chair?.group.scale.setScalar(this.pose.chair?.scale ?? CHAIR_SCALE)
    this.figure.userData.setPose?.(this.pose)
    const bones = this.figure.userData.getBones?.()
    if (bones) applySitPose(bones, this.pose, this.clock?.elapsedTime ?? 0, { animate: false })
  }

  historyEntry() {
    return cloneSitPose(this.pose)
  }

  pushHistory() {
    if (this._suppressHistory) return
    this._undoStack.push(this.historyEntry())
    if (this._undoStack.length > HISTORY_LIMIT) this._undoStack.shift()
    this._redoStack.length = 0
  }

  canUndo() {
    return this._undoStack.length > 0
  }

  canRedo() {
    return this._redoStack.length > 0
  }

  undo() {
    if (!this.canUndo()) return false
    this._redoStack.push(this.historyEntry())
    this.pose = this._undoStack.pop()
    this.applyPoseToActor()
    return true
  }

  redo() {
    if (!this.canRedo()) return false
    this._undoStack.push(this.historyEntry())
    this.pose = this._redoStack.pop()
    this.applyPoseToActor()
    return true
  }

  setPose(partial, { recordHistory = true, rebuild = false } = {}) {
    if (recordHistory) this.pushHistory()
    const modelChanged = partial.modelId && partial.modelId !== this.pose.modelId
    this.pose = mergeSitPose(this.pose, partial)
    if (rebuild || modelChanged) {
      this.rebuildActor()
      this.selectEditTarget(this.editTarget)
    }
    this.applyPoseToActor()
  }

  setBone(name, degFields, { recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory()
    const rad = {
      rx: THREE.MathUtils.degToRad(degFields.rx ?? 0),
      ry: THREE.MathUtils.degToRad(degFields.ry ?? 0),
      rz: THREE.MathUtils.degToRad(degFields.rz ?? 0),
    }
    if (degFields.px != null) rad.px = degFields.px
    if (degFields.pz != null) rad.pz = degFields.pz
    this.pose = mergeSitPose(this.pose, { bones: { [name]: rad } })
    // Editing either arm keeps the opposite side mirrored.
    if (/^(Left|Right)(Shoulder|Arm|ForeArm|Hand)$/.test(name) && this.pose.bones) {
      this.pose.bones = mirrorArmPoseFromLeft(this.pose.bones)
    }
    this.applyPoseToActor()
  }

  selectEditTarget(target) {
    this.editTarget = target === 'chair' ? 'chair' : 'figure'
    this.transform.detach()
    if (this.editTarget === 'chair' && this.chair) {
      this.transform.attach(this.chair.group)
      this.transform.setSpace('local')
    } else if (this.figure) {
      this.transform.attach(this.figure)
      this.transform.setSpace('local')
    }
  }

  setTransformMode(mode) {
    this.mode = mode
    this.transform.setMode(mode)
    this.transform.setSpace('local')
  }

  captureFromMesh() {
    if (this.editTarget === 'chair' && this.chair) {
      this.pose.chair = this.pose.chair || {}
      this.pose.chair.scale = round(this.chair.group.scale.x, 3)
      return
    }
    if (!this.figure) return
    this.pose.figure = this.pose.figure || {}
    this.pose.figure.x = round(this.figure.position.x)
    this.pose.figure.y = round(this.figure.position.y)
    this.pose.figure.z = round(this.figure.position.z)
    this.pose.figure.yawDeg = round(THREE.MathUtils.radToDeg(this.figure.rotation.y), 2)
    if (this.mode === 'scale') {
      this.pose.figure.scale = round(this.figure.scale.x, 3)
    }
  }

  resetDefaults({ recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory()
    this.pose = defaultSitPose()
    this.rebuildActor()
    this.applyPoseToActor()
    this.selectEditTarget(this.editTarget)
  }

  exportJSON() {
    return JSON.stringify(this.pose, null, 2)
  }

  importJSON(text, { recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory()
    const data = typeof text === 'string' ? JSON.parse(text) : text
    this.pose = mergeSitPose(defaultSitPose(), data)
    // Always keep both hands consistent with the tuned left arm.
    if (this.pose.bones) this.pose.bones = mirrorArmPoseFromLeft(this.pose.bones)
    this.rebuildActor()
    this.applyPoseToActor()
    this.selectEditTarget(this.editTarget)
  }

  /** Push pose to the shared active sit pose → all createSeatedCharacter listeners. */
  syncToTable() {
    if (this.pose.bones) this.pose.bones = mirrorArmPoseFromLeft(this.pose.bones)
    setActiveSitPose(this.pose, { mirrorArms: true })
    return cloneSitPose(getActiveSitPose())
  }

  /** Prefer committed lab file over stale localStorage that may raise one arm. */
  loadCommittedDefaults({ recordHistory = false } = {}) {
    this.importJSON(savedSitPose, { recordHistory })
    this.syncToTable()
  }

  onKeyDown(event) {
    const tag = event.target?.tagName
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    const mod = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    if (mod && key === 'z') {
      if (typing) return
      event.preventDefault()
      if (event.shiftKey) this.redo()
      else this.undo()
      return
    }
    if (typing) return
    if (event.key === '1' || event.key === '2' || event.key === '3') {
      this.setTransformMode(['translate', 'rotate', 'scale'][Number(event.key) - 1])
    }
  }

  resize = () => {
    const w = this.container.clientWidth || 1
    const h = this.container.clientHeight || 1
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h, false)
  }

  renderFrame = () => {
    const dt = Math.min(this.clock.getDelta(), 0.05)
    const time = this.clock.elapsedTime
    this.figure?.userData.update?.(time, dt)
    const bones = this.figure?.userData.getBones?.()
    if (bones) applySitPose(bones, this.pose, time, { animate: true })
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.renderer.setAnimationLoop(null)
    window.removeEventListener('keydown', this.onKeyDown)
    this.resizeObserver.disconnect()
    this.transform.dispose()
    this.controls.dispose()
    this.clearActor()
    this.renderer.dispose()
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement)
    }
  }
}

export { CHARACTER_MODELS, DEALER_MODELS, PLAYER_MODELS }
