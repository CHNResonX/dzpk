import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createBackdrop } from './backdrop.js'
import { CARD_SIZE, createCard, disposeCard, setCardFace } from './cards.js'
import { createChipStack, setChipStack } from './chips.js'
import { CARD_Y, restKeyframePlacement } from './holePoses.js'
import { createHourglass } from './hourglass.js'
import { createSky, getSavedSkyMode } from './sky.js'
import { TABLE, createTable, invalidateTableCaches } from './table.js'
import {
  SEAT_CAMERA,
  createRailCupWells,
  createSeatZoneNumbers,
  getCupWellAnchors,
  getSeatLayout as rawSeatLayout,
  invalidateLayoutCaches,
  seatCameraPose,
} from './tableLayout.js'
import {
  SLOT_IDS,
  SLOT_ITEMS,
  SLOT_META,
  createSeatSlotOverlays,
  enrichSeatLayout,
  exportSlotAssignJSON,
  getSlotAssign,
  isValidSlotSelection,
  resetSlotAssign,
  setSlotAssign,
} from './seatSlots.js'

function labSeatLayout(seatIndex) {
  return enrichSeatLayout(seatIndex, rawSeatLayout(seatIndex, CARD_Y), CARD_Y)
}

function createLabButtonDisc() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f6f3ea'
  ctx.fillRect(0, 0, 128, 128)
  ctx.fillStyle = '#16161a'
  ctx.font = '800 78px Georgia, serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('D', 64, 68)
  const top = new THREE.CanvasTexture(canvas)
  top.colorSpace = THREE.SRGBColorSpace
  const side = new THREE.MeshStandardMaterial({ color: 0xe9e4d8, roughness: 0.4 })
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.018, 40), [
    side,
    new THREE.MeshStandardMaterial({ map: top, roughness: 0.4 }),
    side,
  ])
  disc.userData.isLabButton = true
  return disc
}

function disposeMarkerTree(root) {
  if (!root) return
  root.traverse((object) => {
    if (object.userData?.isCard) {
      disposeCard(object)
      return
    }
    object.geometry?.dispose()
    const material = object.material
    if (!material) return
    const list = Array.isArray(material) ? material : [material]
    for (const m of list) {
      m.map?.dispose()
      m.dispose()
    }
  })
}

/**
 * Lab: paint A–O seat cells, assign hole/stack/bet/button/hourglass
 * to one cell or two consecutive cells.
 */
export class SeatSlotLab {
  constructor(host) {
    this.host = host
    this.seatIndex = 4
    this.selectedSlots = []
    this.activeItem = 'hole'
    this.assign = getSlotAssign()

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setClearColor(0x07090b, 1)
    this.renderer.shadowMap.enabled = false
    this.host.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    // Match in-table first-person FOV feel.
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 80)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.enablePan = false
    this.controls.minDistance = 0.15
    this.controls.maxDistance = 1.35
    this.controls.maxPolarAngle = 1.35
    this.controls.minPolarAngle = 0.35

    this.raycaster = new THREE.Raycaster()
    this.pointer = new THREE.Vector2()
    this.clock = new THREE.Clock()
    this.slotRoot = null
    this.markerRoot = null
    this._raf = 0

    invalidateTableCaches()
    invalidateLayoutCaches()

    this.hemi = new THREE.HemisphereLight(0xfff6e8, 0x1a1510, 0.55)
    this.scene.add(this.hemi)
    this.sky = createSky({ mode: getSavedSkyMode() })
    this.sky.userData.bindScene(this.scene, { renderer: this.renderer, hemi: this.hemi })
    this.scene.add(this.sky)
    this.backdrop = createBackdrop()
    this.scene.add(this.backdrop)

    const spot = new THREE.SpotLight(0xfff1d6, 50, 0, 0.75, 0.55, 2)
    spot.position.set(0, 5.5, 0.4)
    spot.target.position.set(0, TABLE.height, 0)
    this.scene.add(spot, spot.target)
    this.scene.add(new THREE.AmbientLight(0x2a3040, 0.4))

    this.tableGroup = createTable({ cupHoles: getCupWellAnchors() })
    this.scene.add(this.tableGroup)
    this.scene.add(createSeatZoneNumbers())
    this.scene.add(createRailCupWells())

    this.rebuildSlots()
    this.rebuildMarkers()
    this.aimSeatCamera()

    this.onResize = () => this.resize()
    this.onPointer = (e) => this.handlePointer(e)
    window.addEventListener('resize', this.onResize)
    this.renderer.domElement.addEventListener('pointerdown', this.onPointer)
    this.resize()
    this.tick = this.tick.bind(this)
    this._raf = requestAnimationFrame(this.tick)
  }

  /** Snap to the selected seat’s first-person apron view (same as table play). */
  aimSeatCamera() {
    const pose = seatCameraPose(this.seatIndex, SEAT_CAMERA.eyeY)
    this.camera.position.copy(pose.position)
    this.controls.target.copy(pose.target)
    this.controls.update()
    this.camera.lookAt(this.controls.target)
  }

  rebuildSlots() {
    if (this.slotRoot) {
      this.scene.remove(this.slotRoot)
      this.slotRoot.traverse((o) => {
        o.geometry?.dispose()
        if (o.material) {
          const list = Array.isArray(o.material) ? o.material : [o.material]
          for (const m of list) {
            m.map?.dispose()
            m.dispose()
          }
        }
      })
    }
    this.slotRoot = new THREE.Group()
    // Show all seats faintly; focus seat brighter via selection highlight.
    for (let i = 0; i < 9; i++) {
      const overlays = createSeatSlotOverlays(i)
      overlays.traverse((o) => {
        if (o.isMesh && o.material && o.userData.slotId && !o.material.map) {
          o.material = o.material.clone()
          o.material.opacity = i === this.seatIndex ? 0.28 : 0.08
        }
      })
      this.slotRoot.add(overlays)
    }
    this.scene.add(this.slotRoot)
    this.refreshSelectionStyle()
  }

  rebuildMarkers() {
    if (this.markerRoot) {
      this.scene.remove(this.markerRoot)
      disposeMarkerTree(this.markerRoot)
    }
    this.markerRoot = new THREE.Group()
    this.markerRoot.name = 'slot-props'
    this._labHourglass = null
    this._labHourglassPose = null

    const layout = labSeatLayout(this.seatIndex)
    for (const item of SLOT_ITEMS) {
      const active = item.id === this.activeItem
      const prop = this.buildItemProp(item.id, layout, active)
      if (prop) this.markerRoot.add(prop)
    }
    this.scene.add(this.markerRoot)
  }

  /**
   * Props use the same enriched seat layout as PokerScene
   * (hole rest keyframes, stackYaw, my-seat bet offset, button, hourglass).
   */
  buildItemProp(itemId, layout, active) {
    const root = new THREE.Group()
    root.userData.itemId = itemId
    let ringAt = null

    if (itemId === 'hole') {
      const codes = ['As', 'Kh']
      for (let i = 0; i < 2; i++) {
        const card = createCard()
        card.userData.isCard = true
        setCardFace(card, codes[i])
        const place = restKeyframePlacement(layout, i)
        card.position.copy(place.position)
        card.rotation.set(place.tilt, place.yaw, place.roll || 0, 'YXZ')
        card.scale.setScalar(place.scale)
        root.add(card)
      }
      ringAt = layout.hole.clone()
    } else if (itemId === 'stack') {
      const stack = createChipStack()
      setChipStack(stack, 85000, 2000, { plaques: 0, cluster: true, region: layout.stackRegion })
      stack.position.copy(layout.stack)
      stack.rotation.y = layout.stackYaw
      root.add(stack)
      ringAt = layout.stack.clone()
    } else if (itemId === 'bet') {
      const stack = createChipStack()
      setChipStack(stack, 6000, 2000, {
        messy: true,
        layoutSalt: this.seatIndex + 3,
        arcRadius: layout.arcRadius,
      })
      stack.position.copy(layout.bet)
      stack.rotation.y = layout.betYaw ?? layout.stackYaw
      root.add(stack)
      ringAt = layout.bet.clone()
    } else if (itemId === 'play' && layout.play) {
      const stack = createChipStack()
      setChipStack(stack, 12000, 2000, { plaques: 0, messy: true, layoutSalt: this.seatIndex + 11 })
      stack.position.copy(layout.play)
      stack.rotation.y = layout.playYaw ?? layout.stackYaw
      root.add(stack)
      ringAt = layout.play.clone()
    } else if (itemId === 'button') {
      const disc = createLabButtonDisc()
      disc.position.copy(layout.button)
      root.add(disc)
      ringAt = layout.button.clone()
    } else if (itemId === 'hourglass') {
      const glass = createHourglass()
      glass.userData.appear = 1
      glass.userData.targetAppear = 1
      const spot = layout.hourglass || layout.button
      const yaw = layout.hourglassYaw ?? layout.holeYaw ?? layout.yaw
      this._labHourglassPose = {
        x: spot.x,
        y: CARD_Y + 0.14,
        z: spot.z,
        yaw,
      }
      glass.userData.update?.(0.05, {
        active: true,
        level: 0.62,
        ...this._labHourglassPose,
      })
      glass.visible = true
      glass.scale.setScalar(1)
      root.add(glass)
      this._labHourglass = glass
      ringAt = spot.clone()
    }

    if (active && ringAt) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.08, 0.11, 40),
        new THREE.MeshBasicMaterial({
          color: 0xffe08a,
          transparent: true,
          opacity: 0.7,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.copy(ringAt)
      ring.position.y = CARD_Y + 0.0015
      root.add(ring)
    }

    return root
  }

  setSeatIndex(index) {
    this.seatIndex = ((index % 9) + 9) % 9
    this.selectedSlots = []
    this.rebuildSlots()
    this.rebuildMarkers()
    this.aimSeatCamera()
  }

  setActiveItem(id) {
    this.activeItem = id
    // Load current assignment into selection for editing.
    this.selectedSlots = [...(this.assign[id] || [])]
    this.refreshSelectionStyle()
  }

  toggleSlot(slotId) {
    if (!SLOT_META[slotId]) return { ok: false, reason: '无效格' }
    const cur = this.selectedSlots
    let next
    if (!cur.length || cur.length >= 4) {
      next = [slotId]
    } else {
      next = [...cur, slotId]
      if (!isValidSlotSelection(next)) next = [slotId]
    }
    this.selectedSlots = next
    this.refreshSelectionStyle()
    return { ok: true, slots: next }
  }

  applySelectionToItem() {
    if (!this.selectedSlots.length) return { ok: false, reason: '先点选 1～4 个相连格' }
    if (!isValidSlotSelection(this.selectedSlots)) {
      return { ok: false, reason: '最多 4 格，须左右或上下相连' }
    }
    this.assign = setSlotAssign({ [this.activeItem]: [...this.selectedSlots] })
    this.rebuildMarkers()
    return { ok: true, assign: this.assign }
  }

  clearItem(itemId) {
    // Keep a sensible default of one cell rather than empty.
    const fallback = { hole: ['E'], stack: ['F'], bet: ['B'], play: ['A'], button: ['A'], hourglass: ['C'] }
    this.assign = setSlotAssign({ [itemId]: fallback[itemId] || ['E'] })
    if (this.activeItem === itemId) this.selectedSlots = [...this.assign[itemId]]
    this.rebuildMarkers()
    this.refreshSelectionStyle()
  }

  reset() {
    this.assign = resetSlotAssign()
    this.selectedSlots = [...(this.assign[this.activeItem] || [])]
    this.rebuildMarkers()
    this.refreshSelectionStyle()
  }

  refreshSelectionStyle() {
    if (!this.slotRoot) return
    this.slotRoot.traverse((o) => {
      if (!o.isMesh || !o.userData.slotId || o.material?.map) return
      const id = o.userData.slotId
      const seat = o.userData.seat
      const selected = seat === this.seatIndex && this.selectedSlots.includes(id)
      const assigned = seat === this.seatIndex && Object.values(this.assign).some((arr) => arr.includes(id))
      o.material.opacity = seat !== this.seatIndex ? 0.08 : selected ? 0.55 : assigned ? 0.34 : 0.2
      const meta = SLOT_META[id]
      const idle =
        meta?.band === 'front' ? (meta.row === 0 ? 0xd4a03d : 0xc46b3a) : 0x3d8fd4
      o.material.color.setHex(selected ? 0xffe08a : idle)
    })
  }

  handlePointer(event) {
    const rect = this.renderer.domElement.getBoundingClientRect()
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const meshes = []
    this.slotRoot?.traverse((o) => {
      if (o.isMesh && o.userData.slotId && o.userData.seat === this.seatIndex && !o.material?.map) {
        meshes.push(o)
      }
    })
    const hits = this.raycaster.intersectObjects(meshes, false)
    if (!hits.length) return
    this.toggleSlot(hits[0].object.userData.slotId)
  }

  exportJSON() {
    return exportSlotAssignJSON()
  }

  importJSON(text) {
    const data = typeof text === 'string' ? JSON.parse(text) : text
    this.assign = setSlotAssign(data.assign || data, { replace: true })
    this.selectedSlots = [...(this.assign[this.activeItem] || [])]
    this.rebuildMarkers()
    this.refreshSelectionStyle()
  }

  resize() {
    const w = this.host.clientWidth || 1
    const h = this.host.clientHeight || 1
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h, false)
  }

  tick() {
    this._raf = requestAnimationFrame(this.tick)
    const dt = Math.min(this.clock.getDelta(), 0.05)
    const t = this.clock.elapsedTime
    this.sky?.userData.update?.(t)
    this.backdrop?.userData.update?.(t)
    if (this._labHourglass && this._labHourglassPose) {
      this._labHourglass.userData.update?.(dt, {
        active: true,
        level: 0.55 + Math.sin(t * 0.4) * 0.08,
        ...this._labHourglassPose,
      })
    }
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    cancelAnimationFrame(this._raf)
    window.removeEventListener('resize', this.onResize)
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointer)
    this.controls.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}

export { SLOT_IDS, SLOT_ITEMS, SLOT_META }
