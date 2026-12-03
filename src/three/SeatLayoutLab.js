import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { SEAT_COUNT } from '../../shared/cards.js'
import { createBackdrop } from './backdrop.js'
import { createSky, getSavedSkyMode } from './sky.js'
import { createChair, CHAIR_SCALE } from './chair.js'
import {
  DEALER_SCALE,
  DEALER_SIT_HIP_Y,
  DEALER_CHAIR_SCALE,
  DEALER_PEDESTAL_SCALE_Y,
  applyDealerStoolPedestal,
} from './dealer.js'
import { createSeatedCharacter, DEALER_MODELS, PLAYER_MODELS } from './seatedCharacter.js'
import { getActiveSitPose, onSitPoseChange, setActiveSitPose } from './sitPose.js'
import savedSitPose from './poseLab/saved-sit-pose.json'
import { createTable, TABLE, BETTING_LINE, invalidateTableCaches } from './table.js'
import {
  SEAT_OUTSET,
  SEAT5_ZONE,
  DEALER_STAND,
  DEALER_FIGURE,
  createZoneDividers,
  createSeatZoneNumbers,
  createRailCupWells,
  getCupWellAnchors,
  getDealerLayout,
  invalidateLayoutCaches,
  seatChairPosition,
  seatEdgeCenter,
} from './tableLayout.js'
import savedSeatLayout from './poseLab/saved-seat-layout.json'

const HISTORY_LIMIT = 80
const STOOL_URL = '/models/slot-machine-stool.glb'
const gltfLoader = new GLTFLoader()
/** @type {Promise<THREE.Object3D> | null} */
let stoolTemplatePromise = null

function loadStoolTemplate() {
  if (!stoolTemplatePromise) {
    stoolTemplatePromise = gltfLoader.loadAsync(STOOL_URL).then((gltf) => {
      gltf.scene.traverse((object) => {
        if (!object.isMesh) return
        object.castShadow = false
        object.receiveShadow = false
      })
      return gltf.scene
    })
  }
  return stoolTemplatePromise
}

function round(n, digits = 4) {
  const p = 10 ** digits
  return Math.round(n * p) / p
}

function clonePlain(obj) {
  return JSON.parse(JSON.stringify(obj))
}

function emptySeatTune() {
  const sit = getActiveSitPose()
  return {
    /** Along outward normal (m): + = farther from table. */
    n: 0,
    /** Along edge tangent (m): + = toward higher seat index. */
    t: 0,
    y: 0,
    yawDeg: 0,
    /** Character local offset on the chair: +X 右, +Y 上, +Z 靠背方向. */
    figureX: sit.figure?.x ?? 0,
    figureY: sit.figure?.y ?? 0,
    figureZ: sit.figure?.z ?? -0.05,
    /** Per-seat hip bone height; null → use global sitHipY. */
    sitHipY: sit.sitHipY ?? null,
    scale: 1,
    modelId: sit.modelId || PLAYER_MODELS[0]?.id || DEALER_MODELS[0].id,
  }
}

function defaultSeats() {
  const sit = getActiveSitPose()
  const roster = PLAYER_MODELS.length ? PLAYER_MODELS : DEALER_MODELS
  return Array.from({ length: SEAT_COUNT }, (_, i) => ({
    ...emptySeatTune(),
    // Keep variety in seat lab unless a synced model is locked in.
    modelId: sit.modelId || roster[i % roster.length].id,
  }))
}

function defaultParams() {
  const sit = getActiveSitPose()
  const saved = savedSeatLayout
  const seatsFromSaved = Array.isArray(saved.seats)
    ? saved.seats.map((s) => {
        const { index: _i, seatNo: _n, ...rest } = s
        return { ...emptySeatTune(), ...rest }
      })
    : defaultSeats()
  return {
    table: { ...(saved.table || { a: TABLE.a, b: TABLE.b, height: TABLE.height, rail: TABLE.rail, dealerNotch: TABLE.dealerNotch }) },
    bettingLine: { margin: saved.bettingLine?.margin ?? BETTING_LINE.margin },
    seatOutset: {
      chair: saved.seatOutset?.chair ?? SEAT_OUTSET.chair,
      avatar: saved.seatOutset?.avatar ?? SEAT_OUTSET.avatar,
    },
    chairScale: saved.chairScale ?? sit.chair?.scale ?? CHAIR_SCALE,
    figureScale: saved.figureScale ?? sit.figure?.scale ?? DEALER_SCALE,
    sitHipY: saved.sitHipY ?? sit.sitHipY ?? 0.68,
    /** 5号区：width>0 用绝对弧长(m)，否则用 share × (弧长/9). */
    seat5Zone: {
      width: saved.seat5Zone?.width ?? SEAT5_ZONE.width,
      share: saved.seat5Zone?.share ?? SEAT5_ZONE.share,
    },
    seats: seatsFromSaved,
    dealer: {
      x: saved.dealer?.x ?? DEALER_STAND.x,
      y: saved.dealer?.y ?? DEALER_STAND.y,
      z: saved.dealer?.z ?? DEALER_STAND.z,
      yawDeg: saved.dealer?.yawDeg ?? DEALER_STAND.yawDeg,
      scale: saved.dealer?.scale ?? DEALER_STAND.scale,
      figureX: saved.dealer?.figureX ?? DEALER_FIGURE.x,
      figureY: saved.dealer?.figureY ?? DEALER_FIGURE.y,
      figureZ: saved.dealer?.figureZ ?? DEALER_FIGURE.z,
      chairScale: saved.dealer?.chairScale ?? DEALER_CHAIR_SCALE,
      pedestalScaleY: saved.dealer?.pedestalScaleY ?? DEALER_PEDESTAL_SCALE_Y,
      figureScale: saved.dealer?.figureScale ?? DEALER_SCALE,
      sitHipY: saved.dealer?.sitHipY ?? DEALER_SIT_HIP_Y,
      modelId: saved.dealer?.modelId || sit.modelId || DEALER_MODELS[0].id,
    },
  }
}

/**
 * Live layout lab: resize the stadium table, nudge seats, place seated
 * Polyfork characters on every chair, then copy JSON for the agent.
 */
export class SeatLayoutLab {
  constructor(container) {
    this.container = container
    this.params = defaultParams()
    this.selected = 4 // seat 5 (1-based) — centre player view
    /** 'root' = chair+person unit; 'figure' = person only (前后左右坐高). */
    this.editTarget = 'figure'
    this.mode = 'translate'
    this.note = ''
    this._suppressHistory = true
    this._undoStack = []
    this._redoStack = []
    this._dragHistoryPushed = false

    this._tableSnap = clonePlain({
      table: { ...TABLE },
      betting: { ...BETTING_LINE },
      outset: { ...SEAT_OUTSET },
      seat5Zone: { ...SEAT5_ZONE },
    })

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    // Lab skips shadows — 9 skinned figures + chairs would stall the tab.
    this.renderer.shadowMap.enabled = false
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    container.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x07090b)
    this.scene.fog = new THREE.Fog(0x07090b, 12, 28)

    this.camera = new THREE.PerspectiveCamera(48, 1, 0.05, 80)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.minDistance = 1.2
    this.controls.maxDistance = 14
    this.controls.maxPolarAngle = 1.42
    this.controls.target.set(0, 0.9, 0)
    this.camera.position.set(0, 4.2, 5.2)

    this.transform = new TransformControls(this.camera, this.renderer.domElement)
    this.transform.setSpace('world')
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
        this.captureSelectedFromMesh()
      }
    })
    this.transform.addEventListener('objectChange', () => {
      this.captureSelectedFromMesh()
    })
    this.scene.add(this.transform.getHelper())

    this.clock = new THREE.Clock()
    this.tableGroup = null
    this.decorGroup = null
    this.seatNodes = []
    this.dealerNode = null

    // Force committed sit pose (mirrored arms) so stale prefs can't raise one hand.
    setActiveSitPose(savedSitPose, { notify: false, mirrorArms: true })

    this.applyGlobalsToModules()
    this.rebuildTable()
    this.rebuildSeats()
    this.rebuildDealer()
    this.select(this.selected)
    this._suppressHistory = false
    this._undoStack = []
    this._redoStack = []

    // When character-pose lab hits「同步到牌桌玩家」, refresh bone pose + chair offsets.
    this._unsubSitPose = onSitPoseChange((pose) => this.applySyncedSitPose(pose))

    this.onKeyDown = this.onKeyDown.bind(this)
    window.addEventListener('keydown', this.onKeyDown)
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()
    this.renderer.setAnimationLoop(this.renderFrame)
  }

  historyEntry() {
    return {
      selected: this.selected,
      params: clonePlain(this.params),
    }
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

  applyHistoryEntry(entry) {
    if (!entry) return
    this._suppressHistory = true
    const prev = this.params
    const next = clonePlain(entry.params)
    const shapeChanged =
      prev.table.a !== next.table.a ||
      prev.table.b !== next.table.b ||
      prev.table.height !== next.table.height ||
      prev.table.rail !== next.table.rail ||
      prev.table.dealerNotch !== next.table.dealerNotch ||
      prev.bettingLine.margin !== next.bettingLine.margin

    this.params = next
    this.selected = entry.selected
    this.applyGlobalsToModules()
    if (shapeChanged) this.rebuildTable()

    for (let i = 0; i < SEAT_COUNT; i++) {
      if (prev.seats[i]?.modelId !== next.seats[i]?.modelId) this.replaceSeatFigure(i)
    }
    if (prev.dealer?.modelId !== next.dealer?.modelId) this.replaceDealerFigure()

    this.layoutSeats()
    this.layoutDealer()
    this.select(this.selected)
    this._suppressHistory = false
  }

  undo() {
    if (!this.canUndo()) return false
    this._redoStack.push(this.historyEntry())
    this.applyHistoryEntry(this._undoStack.pop())
    return true
  }

  redo() {
    if (!this.canRedo()) return false
    this._undoStack.push(this.historyEntry())
    this.applyHistoryEntry(this._redoStack.pop())
    return true
  }

  applyGlobalsToModules() {
    const { table, bettingLine, seatOutset, seat5Zone } = this.params
    Object.assign(TABLE, table)
    BETTING_LINE.margin = bettingLine.margin
    Object.assign(SEAT_OUTSET, seatOutset)
    Object.assign(SEAT5_ZONE, seat5Zone)
    invalidateTableCaches()
    invalidateLayoutCaches()
  }

  /** Apply shared sit-pose (bones already via createSeatedCharacter); copy chair-relative offsets. */
  applySyncedSitPose(pose = getActiveSitPose()) {
    if (!pose) return
    this.params.sitHipY = pose.sitHipY ?? this.params.sitHipY
    if (pose.chair?.scale != null) this.params.chairScale = pose.chair.scale
    if (pose.figure?.scale != null) this.params.figureScale = pose.figure.scale
    for (const seat of this.params.seats) {
      seat.figureX = pose.figure?.x ?? 0
      seat.figureY = pose.figure?.y ?? 0
      seat.figureZ = pose.figure?.z ?? -0.05
      seat.sitHipY = pose.sitHipY ?? null
    }
    this.layoutSeats()
    for (const node of this.seatNodes) {
      node.figure.userData.clearLocalPose?.()
      node.figure.userData.refreshPose?.()
    }
    if (this.dealerNode?.figure) {
      this.params.dealer.figureX = pose.figure?.x ?? 0
      this.params.dealer.figureY = pose.figure?.y ?? 0
      this.params.dealer.figureZ = pose.figure?.z ?? -0.05
      this.params.dealer.sitHipY = pose.sitHipY ?? this.params.dealer.sitHipY
      if (pose.figure?.scale != null) this.params.dealer.figureScale = pose.figure.scale
      if (pose.chair?.scale != null) this.params.dealer.chairScale = pose.chair.scale
      this.layoutDealer()
      this.dealerNode.figure.userData.clearLocalPose?.()
      this.dealerNode.figure.userData.refreshPose?.()
    }
  }

  /**
   * Remove a subgraph.
   * `deep`: also dispose geometries/materials (table/decor only).
   * Never deep-dispose seat/dealer GLBs — their textures are cached/shared.
   */
  disposeObject(root, { deep = false } = {}) {
    if (!root) return
    root.traverse((object) => {
      object.userData?.dispose?.()
      const localLabel = object.userData?.isLabel
      if (!deep && !localLabel) return
      object.geometry?.dispose()
      if (!object.material) return
      const list = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of list) {
        if (localLabel || deep) material.map?.dispose()
        material.dispose()
      }
    })
    this.scene.remove(root)
  }

  rebuildTable() {
    this.disposeObject(this.tableGroup, { deep: true })
    this.disposeObject(this.decorGroup, { deep: true })
    this.tableGroup = createTable({ cupHoles: getCupWellAnchors() })
    this.scene.add(this.tableGroup)

    this.decorGroup = new THREE.Group()
    this.decorGroup.add(createZoneDividers())
    this.decorGroup.add(createSeatZoneNumbers())
    this.decorGroup.add(createRailCupWells())
    this.scene.add(this.decorGroup)

    if (!this.backdrop) {
      this.hemi = new THREE.HemisphereLight(0xfff6e8, 0x1a1510, 0.55)
      this.scene.add(this.hemi)
      this.sky = createSky({ mode: getSavedSkyMode() })
      this.sky.userData.bindScene(this.scene, { renderer: this.renderer, hemi: this.hemi })
      this.scene.add(this.sky)

      this.backdrop = createBackdrop()
      this.scene.add(this.backdrop)
      const spot = new THREE.SpotLight(0xfff1d6, 55, 0, 0.75, 0.55, 2)
      spot.position.set(0, 5.8, 0.3)
      spot.target.position.set(0, TABLE.height, 0)
      this.scene.add(spot, spot.target)
      this.ambient = new THREE.AmbientLight(0x2a3040, 0.35)
      this.scene.add(this.ambient)
    }
  }

  replaceSeatFigure(index) {
    const node = this.seatNodes[index]
    if (!node) return
    node.figure.userData.dispose?.()
    node.figureMount.remove(node.figure)
    const tune = this.params.seats[index]
    const figure = createSeatedCharacter(tune.modelId, {
      animate: this.selected === index,
    })
    figure.userData.setSitHipY(tune.sitHipY ?? this.params.sitHipY)
    node.figureMount.add(figure)
    node.figure = figure
  }

  rebuildSeats() {
    for (const node of this.seatNodes) {
      this.disposeObject(node.root)
    }
    this.seatNodes = []

    for (let index = 0; index < SEAT_COUNT; index++) {
      const tune = this.params.seats[index]
      const root = new THREE.Group()
      root.name = `seat-${index + 1}`

      const chair = createChair()
      chair.group.scale.setScalar(this.params.chairScale)
      root.add(chair.group)

      const figureMount = new THREE.Group()
      figureMount.name = 'figure-mount'
      root.add(figureMount)

      // Static sit by default; only the selected seat animates (see select()).
      const figure = createSeatedCharacter(tune.modelId, { animate: false })
      figure.userData.setSitHipY(tune.sitHipY ?? this.params.sitHipY)
      figureMount.add(figure)

      const label = this.makeSeatLabel(index + 1)
      label.position.set(0, 1.55, 0)
      root.add(label)

      this.scene.add(root)
      this.seatNodes.push({
        index,
        root,
        chair,
        figureMount,
        figure,
        label,
      })
    }
    this.layoutSeats()
  }

  makeSeatLabel(n) {
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 128
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'rgba(0,0,0,0.45)'
    ctx.beginPath()
    ctx.arc(64, 64, 54, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#ffe7a0'
    const text = String(n)
    const numeric = /^\d+$/.test(text)
    ctx.font = numeric ? '700 64px Georgia, serif' : '700 52px "PingFang SC", "Hiragino Sans GB", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 64, numeric ? 68 : 66)
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.28, 0.28),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
    )
    mesh.userData.isLabel = true
    return mesh
  }

  layoutSeats() {
    for (const node of this.seatNodes) {
      const tune = this.params.seats[node.index]
      const base = seatChairPosition(node.index)
      const zone = seatEdgeCenter(node.index)
      // Outward from table: base already uses SEAT_OUTSET.chair; add n/t in zone frame.
      const dx = base.x - zone.x
      const dz = base.z - zone.z
      const ol = Math.hypot(dx, dz) || 1
      const ox = dx / ol
      const oz = dz / ol
      // Tangent ≈ rotate outward 90° (left when facing table).
      const tx = -oz
      const tz = ox

      node.root.position.set(
        base.x + ox * tune.n + tx * tune.t,
        tune.y,
        base.z + oz * tune.n + tz * tune.t,
      )
      node.root.lookAt(zone.x, tune.y, zone.z)
      node.root.rotateY(THREE.MathUtils.degToRad(tune.yawDeg))

      node.chair.group.scale.setScalar(this.params.chairScale)
      node.figure.scale.setScalar(this.params.figureScale * tune.scale)
      node.figure.position.set(tune.figureX ?? 0, tune.figureY ?? 0, tune.figureZ ?? 0)
      node.figure.userData.setSitHipY?.(tune.sitHipY ?? this.params.sitHipY)
    }
  }

  replaceDealerFigure() {
    if (!this.dealerNode) return
    const d = this.params.dealer
    this.dealerNode.figure.userData.dispose?.()
    this.dealerNode.figureMount.remove(this.dealerNode.figure)
    const figure = createSeatedCharacter(d.modelId, {
      animate: this.selected === 'dealer',
    })
    figure.userData.setSitHipY(d.sitHipY ?? DEALER_SIT_HIP_Y)
    this.dealerNode.figureMount.add(figure)
    this.dealerNode.figure = figure
  }

  rebuildDealer() {
    this.disposeObject(this.dealerNode?.root)
    const root = new THREE.Group()
    root.name = 'dealer'

    const chairRoot = new THREE.Group()
    chairRoot.name = 'dealer-stool'
    root.add(chairRoot)
    loadStoolTemplate()
      .then((template) => {
        if (!this.dealerNode || this.dealerNode.root !== root) return
        const stool = template.clone(true)
        stool.name = 'slot-stool'
        chairRoot.add(stool)
        applyDealerStoolPedestal(chairRoot, this.params.dealer.pedestalScaleY ?? DEALER_PEDESTAL_SCALE_Y)
      })
      .catch((error) => console.warn('[seat-lab] stool load failed', error))

    const figureMount = new THREE.Group()
    figureMount.name = 'dealer-figure-mount'
    root.add(figureMount)

    const d = this.params.dealer
    const figure = createSeatedCharacter(d.modelId, { animate: false })
    figure.userData.setSitHipY(d.sitHipY ?? DEALER_SIT_HIP_Y)
    figureMount.add(figure)

    const label = this.makeSeatLabel('荷')
    label.position.set(0, 1.7, 0)
    root.add(label)

    this.scene.add(root)
    this.dealerNode = { root, chairRoot, figureMount, figure, label }
    this.layoutDealer()
  }

  layoutDealer() {
    if (!this.dealerNode) return
    const d = this.params.dealer
    const fallback = getDealerLayout()
    this.dealerNode.root.position.set(
      d.x ?? fallback.stand.x,
      d.y ?? fallback.stand.y,
      d.z ?? fallback.stand.z,
    )
    this.dealerNode.root.rotation.set(0, THREE.MathUtils.degToRad(d.yawDeg || 0), 0)
    this.dealerNode.root.scale.setScalar(d.scale || 1)
    this.dealerNode.chairRoot.scale.setScalar(d.chairScale ?? DEALER_CHAIR_SCALE)
    applyDealerStoolPedestal(this.dealerNode.chairRoot, d.pedestalScaleY ?? DEALER_PEDESTAL_SCALE_Y)
    this.dealerNode.figure.position.set(d.figureX ?? 0, d.figureY ?? 0, d.figureZ ?? -0.05)
    this.dealerNode.figure.scale.setScalar(d.figureScale ?? DEALER_SCALE)
    this.dealerNode.figure.userData.setSitHipY?.(d.sitHipY ?? DEALER_SIT_HIP_Y)
  }

  /**
   * Apply table / outset / nudge / scale changes.
   * Rebuilds the stadium mesh only when shape-related fields change.
   */
  setTableParams(partial, { recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory()
    let shapeDirty = false
    if (partial.table) {
      for (const key of Object.keys(partial.table)) {
        if (this.params.table[key] !== partial.table[key]) shapeDirty = true
      }
      Object.assign(this.params.table, partial.table)
    }
    if (partial.bettingLine) {
      if (partial.bettingLine.margin !== this.params.bettingLine.margin) shapeDirty = true
      Object.assign(this.params.bettingLine, partial.bettingLine)
    }
    if (partial.seatOutset) Object.assign(this.params.seatOutset, partial.seatOutset)
    if (partial.seat5Zone) Object.assign(this.params.seat5Zone, partial.seat5Zone)
    if (partial.chairScale != null) this.params.chairScale = partial.chairScale
    if (partial.figureScale != null) this.params.figureScale = partial.figureScale
    if (partial.sitHipY != null) this.params.sitHipY = partial.sitHipY

    this.applyGlobalsToModules()
    // Table shape or seat-5 share/width both need dividers redrawn.
    if (shapeDirty || partial.seat5Zone) this.rebuildTable()
    this.layoutSeats()
    this.layoutDealer()
    this.select(this.selected)
  }

  setSeatTune(index, partial, { recordHistory = true } = {}) {
    const tune = this.params.seats[index]
    if (!tune) return
    if (recordHistory) this.pushHistory()
    const modelChanged = partial.modelId && partial.modelId !== tune.modelId
    Object.assign(tune, partial)
    if (modelChanged) this.replaceSeatFigure(index)
    this.layoutSeats()
    if (this.selected === index) this.select(index)
  }

  setDealerTune(partial, { recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory()
    const modelChanged = partial.modelId && partial.modelId !== this.params.dealer.modelId
    Object.assign(this.params.dealer, partial)
    if (modelChanged) this.replaceDealerFigure()
    this.layoutDealer()
    if (this.selected === 'dealer') this.select('dealer')
  }

  setEditTarget(target) {
    this.editTarget = target === 'root' ? 'root' : 'figure'
    // Person offsets are in chair-local axes; whole seat uses world for dealer XYZ.
    this.transform.setSpace(this.editTarget === 'figure' || this.mode === 'rotate' ? 'local' : 'world')
    this.select(this.selected)
  }

  select(target) {
    this.selected = target
    this.transform.detach()
    for (const node of this.seatNodes) {
      node.figure.userData.setAnimate?.(node.index === target)
    }
    this.dealerNode?.figure.userData.setAnimate?.(target === 'dealer')

    const attachFigure = this.editTarget === 'figure'
    if (target === 'dealer') {
      if (!this.dealerNode) return
      this.transform.attach(attachFigure ? this.dealerNode.figure : this.dealerNode.root)
      return
    }
    const node = this.seatNodes[target]
    if (!node) return
    this.transform.attach(attachFigure ? node.figure : node.root)
  }

  setTransformMode(mode) {
    this.mode = mode
    this.transform.setMode(mode)
    this.transform.setSpace(
      mode === 'rotate' || this.editTarget === 'figure' ? 'local' : 'world',
    )
  }

  captureSelectedFromMesh() {
    if (this.selected === 'dealer') {
      if (!this.dealerNode) return
      if (this.editTarget === 'figure') {
        const f = this.dealerNode.figure.position
        this.params.dealer.figureX = round(f.x)
        this.params.dealer.figureY = round(f.y)
        this.params.dealer.figureZ = round(f.z)
        if (this.mode === 'scale') {
          this.params.dealer.figureScale = round(this.dealerNode.figure.scale.x, 3)
        }
        return
      }
      const root = this.dealerNode.root
      this.params.dealer.x = round(root.position.x)
      this.params.dealer.y = round(root.position.y)
      this.params.dealer.z = round(root.position.z)
      this.params.dealer.yawDeg = round(THREE.MathUtils.radToDeg(root.rotation.y), 2)
      this.params.dealer.scale = round(root.scale.x, 3)
      return
    }
    const node = this.seatNodes[this.selected]
    if (!node) return
    const tune = this.params.seats[node.index]
    if (this.editTarget === 'figure') {
      tune.figureX = round(node.figure.position.x)
      tune.figureY = round(node.figure.position.y)
      tune.figureZ = round(node.figure.position.z)
      if (this.mode === 'scale') {
        tune.scale = round(
          node.figure.scale.x / Math.max(this.params.figureScale, 0.01),
          3,
        )
        node.figure.scale.setScalar(this.params.figureScale * tune.scale)
      }
      return
    }
    const zone = seatEdgeCenter(node.index)
    const base = seatChairPosition(node.index)
    const dx = base.x - zone.x
    const dz = base.z - zone.z
    const ol = Math.hypot(dx, dz) || 1
    const ox = dx / ol
    const oz = dz / ol
    const tx = -oz
    const tz = ox
    const px = node.root.position.x - base.x
    const pz = node.root.position.z - base.z
    tune.n = round(px * ox + pz * oz)
    tune.t = round(px * tx + pz * tz)
    tune.y = round(node.root.position.y)
    const probe = new THREE.Object3D()
    probe.position.copy(node.root.position)
    probe.lookAt(zone.x, node.root.position.y, zone.z)
    let dYaw = node.root.rotation.y - probe.rotation.y
    dYaw = THREE.MathUtils.euclideanModulo(dYaw + Math.PI, Math.PI * 2) - Math.PI
    tune.yawDeg = round(THREE.MathUtils.radToDeg(dYaw), 2)
    if (this.mode === 'scale') {
      tune.scale = round(node.root.scale.x / Math.max(this.params.chairScale, 0.01), 3)
      node.root.scale.setScalar(1)
      node.figure.scale.setScalar(this.params.figureScale * tune.scale)
    }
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
      const modes = ['translate', 'rotate', 'scale']
      this.setTransformMode(modes[Number(event.key) - 1])
    }
    if (event.key === '[') {
      if (this.selected === 'dealer') this.select(SEAT_COUNT - 1)
      else if (this.selected === 0) this.select('dealer')
      else this.select(this.selected - 1)
    }
    if (event.key === ']') {
      if (this.selected === 'dealer') this.select(0)
      else if (this.selected === SEAT_COUNT - 1) this.select('dealer')
      else this.select(this.selected + 1)
    }
  }

  exportJSON() {
    return JSON.stringify(
      {
        table: { ...this.params.table },
        bettingLine: { ...this.params.bettingLine },
        seatOutset: { ...this.params.seatOutset },
        chairScale: this.params.chairScale,
        figureScale: this.params.figureScale,
        sitHipY: this.params.sitHipY,
        seat5Zone: { ...this.params.seat5Zone },
        seats: this.params.seats.map((s, index) => ({ index, seatNo: index + 1, ...s })),
        dealer: { ...this.params.dealer },
      },
      null,
      2,
    )
  }

  importJSON(text, { recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory()
    const data = typeof text === 'string' ? JSON.parse(text) : text
    if (data.table) Object.assign(this.params.table, data.table)
    if (data.bettingLine) Object.assign(this.params.bettingLine, data.bettingLine)
    if (data.seatOutset) Object.assign(this.params.seatOutset, data.seatOutset)
    if (data.chairScale != null) this.params.chairScale = data.chairScale
    if (data.figureScale != null) this.params.figureScale = data.figureScale
    if (data.sitHipY != null) this.params.sitHipY = data.sitHipY
    if (data.seat5Zone) Object.assign(this.params.seat5Zone, data.seat5Zone)
    if (Array.isArray(data.seats)) {
      for (const seat of data.seats) {
        const i = seat.index ?? (seat.seatNo != null ? seat.seatNo - 1 : -1)
        if (i < 0 || i >= SEAT_COUNT) continue
        const { index: _i, seatNo: _n, ...rest } = seat
        Object.assign(this.params.seats[i], rest)
      }
    }
    if (data.dealer) Object.assign(this.params.dealer, data.dealer)

    this.applyGlobalsToModules()
    this.rebuildTable()
    this.rebuildSeats()
    this.rebuildDealer()
    this.select(this.selected)
  }

  resetDefaults({ recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory()
    this.params = defaultParams()
    this.applyGlobalsToModules()
    this.rebuildTable()
    this.rebuildSeats()
    this.rebuildDealer()
    this.select(this.selected)
  }

  describeSelected() {
    if (this.selected === 'dealer') {
      return { kind: 'dealer', ...this.params.dealer }
    }
    return {
      kind: 'seat',
      seatNo: this.selected + 1,
      ...this.params.seats[this.selected],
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
    // Only the selected figure runs the soft idle pose.
    if (this.selected === 'dealer') {
      this.dealerNode?.figure.userData.update?.(time, dt)
    } else {
      this.seatNodes[this.selected]?.figure.userData.update?.(time, dt)
    }
    for (const node of this.seatNodes) {
      if (node.label) node.label.quaternion.copy(this.camera.quaternion)
    }
    if (this.dealerNode?.label) this.dealerNode.label.quaternion.copy(this.camera.quaternion)
    this.sky?.userData.update?.(time)
    this.backdrop?.userData.update?.(time)
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.renderer.setAnimationLoop(null)
    this._unsubSitPose?.()
    window.removeEventListener('keydown', this.onKeyDown)
    this.resizeObserver.disconnect()
    this.transform.dispose()
    this.controls.dispose()
    for (const node of this.seatNodes) node.figure?.userData.dispose?.()
    this.dealerNode?.figure?.userData.dispose?.()
    this.renderer.dispose()
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement)
    }
    // Restore production module constants.
    Object.assign(TABLE, this._tableSnap.table)
    Object.assign(BETTING_LINE, this._tableSnap.betting)
    Object.assign(SEAT_OUTSET, this._tableSnap.outset)
    Object.assign(SEAT5_ZONE, this._tableSnap.seat5Zone)
    invalidateTableCaches()
    invalidateLayoutCaches()
  }
}
