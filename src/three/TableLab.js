import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createBackdrop } from './backdrop.js'
import { SKY, createSky, getSavedSkyMode, saveSkyMode } from './sky.js'
import {
  BETTING_LINE,
  CUP_WELL,
  PEDESTAL,
  RAIL_PROFILE,
  TABLE,
  createTable,
  invalidateTableCaches,
  railCrownY,
} from './table.js'
import {
  createRailCupWells,
  createSeatZoneNumbers,
  createZoneDividers,
  getCupWellAnchors,
  invalidateLayoutCaches,
} from './tableLayout.js'
import savedTable from './poseLab/saved-table.json'

const HISTORY_LIMIT = 60

function round(n, digits = 4) {
  const p = 10 ** digits
  return Math.round(n * p) / p
}

function clonePlain(obj) {
  return JSON.parse(JSON.stringify(obj))
}

function defaultParams() {
  const saved = savedTable || {}
  return {
    table: {
      a: saved.table?.a ?? TABLE.a,
      b: saved.table?.b ?? TABLE.b,
      height: saved.table?.height ?? TABLE.height,
      rail: saved.table?.rail ?? TABLE.rail,
      dealerNotch: saved.table?.dealerNotch ?? TABLE.dealerNotch,
    },
    bettingLine: {
      margin: saved.bettingLine?.margin ?? BETTING_LINE.margin,
      band: saved.bettingLine?.band ?? BETTING_LINE.band,
    },
    railProfile: {
      depth: saved.railProfile?.depth ?? RAIL_PROFILE.depth,
      bevelThickness: saved.railProfile?.bevelThickness ?? RAIL_PROFILE.bevelThickness,
      bevelSize: saved.railProfile?.bevelSize ?? RAIL_PROFILE.bevelSize,
      bevelSegments: saved.railProfile?.bevelSegments ?? RAIL_PROFILE.bevelSegments,
      yOffset: saved.railProfile?.yOffset ?? RAIL_PROFILE.yOffset,
      color: saved.railProfile?.color ?? RAIL_PROFILE.color,
      skirtDepth: saved.railProfile?.skirtDepth ?? RAIL_PROFILE.skirtDepth,
      skirtThickness: saved.railProfile?.skirtThickness ?? RAIL_PROFILE.skirtThickness,
    },
    cupWell: {
      enabled: saved.cupWell?.enabled ?? CUP_WELL.enabled,
      depth: saved.cupWell?.depth ?? CUP_WELL.depth,
      mouthR: saved.cupWell?.mouthR ?? CUP_WELL.mouthR,
      wallTopR: saved.cupWell?.wallTopR ?? CUP_WELL.wallTopR,
      wallBotR: saved.cupWell?.wallBotR ?? CUP_WELL.wallBotR,
      lipTube: saved.cupWell?.lipTube ?? CUP_WELL.lipTube,
      railInset: saved.cupWell?.railInset ?? CUP_WELL.railInset,
    },
    pedestal: {
      topR: saved.pedestal?.topR ?? PEDESTAL.topR,
      botR: saved.pedestal?.botR ?? PEDESTAL.botR,
      baseTopR: saved.pedestal?.baseTopR ?? PEDESTAL.baseTopR,
      baseBotR: saved.pedestal?.baseBotR ?? PEDESTAL.baseBotR,
      baseH: saved.pedestal?.baseH ?? PEDESTAL.baseH,
    },
    showDividers: saved.showDividers !== false,
    showSeatNumbers: saved.showSeatNumbers !== false,
  }
}

/**
 * Live table look lab: stadium size, padded-rail cross-section, cup wells,
 * pedestal. Copy JSON for the agent to cover production defaults.
 */
export class TableLab {
  constructor(canvasHost) {
    this.host = canvasHost
    this.params = defaultParams()
    this.history = []
    this.future = []
    this._applying = false

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setClearColor(0x07090b, 1)
    this.renderer.shadowMap.enabled = false
    this.host.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 80)
    // Side-low view so rail thickness + cup depth read clearly.
    this.camera.position.set(2.6, 1.35, 2.4)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.target.set(0, this.params.table.height * 0.85, 0)
    this.controls.maxPolarAngle = Math.PI * 0.49
    this.controls.minDistance = 1.2
    this.controls.maxDistance = 12

    this.clock = new THREE.Clock()
    this.tableGroup = null
    this.decorGroup = null
    this.backdrop = null
    this.sky = null
    this.hemi = null
    this._raf = 0

    this.applyToModules()
    this.rebuild()
    this.onResize = () => this.resize()
    window.addEventListener('resize', this.onResize)
    this.resize()
    this.tick = this.tick.bind(this)
    this._raf = requestAnimationFrame(this.tick)
  }

  canUndo() {
    return this.history.length > 0
  }

  canRedo() {
    return this.future.length > 0
  }

  pushHistory() {
    if (this._applying) return
    this.history.push(clonePlain(this.params))
    if (this.history.length > HISTORY_LIMIT) this.history.shift()
    this.future.length = 0
  }

  undo() {
    if (!this.history.length) return
    this.future.push(clonePlain(this.params))
    this.params = this.history.pop()
    this.applyToModules()
    this.rebuild()
  }

  redo() {
    if (!this.future.length) return
    this.history.push(clonePlain(this.params))
    this.params = this.future.pop()
    this.applyToModules()
    this.rebuild()
  }

  applyToModules() {
    Object.assign(TABLE, this.params.table)
    Object.assign(BETTING_LINE, this.params.bettingLine)
    Object.assign(RAIL_PROFILE, this.params.railProfile)
    Object.assign(CUP_WELL, this.params.cupWell)
    Object.assign(PEDESTAL, this.params.pedestal)
    invalidateTableCaches()
    invalidateLayoutCaches()
  }

  disposeObject(root) {
    if (!root) return
    root.traverse((object) => {
      object.geometry?.dispose()
      if (!object.material) return
      const list = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of list) {
        material.map?.dispose()
        material.dispose()
      }
    })
    this.scene.remove(root)
  }

  rebuild() {
    this.disposeObject(this.tableGroup)
    this.disposeObject(this.decorGroup)
    this.tableGroup = createTable({ cupHoles: getCupWellAnchors() })
    this.scene.add(this.tableGroup)

    this.decorGroup = new THREE.Group()
    if (this.params.showDividers) this.decorGroup.add(createZoneDividers())
    if (this.params.showSeatNumbers) this.decorGroup.add(createSeatZoneNumbers())
    this.decorGroup.add(createRailCupWells())
    this.scene.add(this.decorGroup)

    if (!this.backdrop) {
      this.hemi = new THREE.HemisphereLight(0xfff6e8, 0x1a1510, 0.6)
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
      this.scene.add(new THREE.AmbientLight(0x2a3040, 0.4))
      // Rim light to read cup-well depth.
      const rim = new THREE.DirectionalLight(0xffe8c8, 0.55)
      rim.position.set(-2.5, 2.2, 1.5)
      this.scene.add(rim)
    }

    this.controls.target.set(0, railCrownY(TABLE.height) * 0.92, -TABLE.b * 0.15)
  }

  setSkyMode(mode) {
    const next = saveSkyMode(mode)
    this.sky?.userData.setMode?.(next)
    return next
  }

  getSkyMode() {
    return this.sky?.userData.getMode?.() ?? getSavedSkyMode()
  }

  setSkyBrightness(value) {
    SKY.brightness = Math.min(1.4, Math.max(0.6, Number(value) || 1))
    this.sky?.userData.applyTuning?.()
  }

  setParams(partial, { recordHistory = true } = {}) {
    if (recordHistory) this.pushHistory()
    if (partial.table) Object.assign(this.params.table, partial.table)
    if (partial.bettingLine) Object.assign(this.params.bettingLine, partial.bettingLine)
    if (partial.railProfile) Object.assign(this.params.railProfile, partial.railProfile)
    if (partial.cupWell) Object.assign(this.params.cupWell, partial.cupWell)
    if (partial.pedestal) Object.assign(this.params.pedestal, partial.pedestal)
    if (partial.showDividers != null) this.params.showDividers = !!partial.showDividers
    if (partial.showSeatNumbers != null) this.params.showSeatNumbers = !!partial.showSeatNumbers
    this.applyToModules()
    this.rebuild()
  }

  reset() {
    this.pushHistory()
    this.params = defaultParams()
    this.applyToModules()
    this.rebuild()
  }

  exportJSON() {
    const p = this.params
    return JSON.stringify(
      {
        kind: 'dzpk-table',
        version: 1,
        table: {
          a: round(p.table.a),
          b: round(p.table.b),
          height: round(p.table.height),
          rail: round(p.table.rail),
          dealerNotch: round(p.table.dealerNotch),
        },
        bettingLine: {
          margin: round(p.bettingLine.margin),
          band: round(p.bettingLine.band, 4),
        },
        railProfile: {
          depth: round(p.railProfile.depth, 4),
          bevelThickness: round(p.railProfile.bevelThickness, 4),
          bevelSize: round(p.railProfile.bevelSize, 4),
          bevelSegments: p.railProfile.bevelSegments,
          yOffset: round(p.railProfile.yOffset, 4),
          color: p.railProfile.color,
          skirtDepth: round(p.railProfile.skirtDepth ?? 0, 4),
          skirtThickness: round(p.railProfile.skirtThickness ?? 0, 4),
        },
        cupWell: {
          enabled: !!p.cupWell.enabled,
          depth: round(p.cupWell.depth, 4),
          mouthR: round(p.cupWell.mouthR, 4),
          wallTopR: round(p.cupWell.wallTopR, 4),
          wallBotR: round(p.cupWell.wallBotR, 4),
          lipTube: round(p.cupWell.lipTube, 4),
          railInset: round(p.cupWell.railInset, 4),
        },
        pedestal: {
          topR: round(p.pedestal.topR, 4),
          botR: round(p.pedestal.botR, 4),
          baseTopR: round(p.pedestal.baseTopR, 4),
          baseBotR: round(p.pedestal.baseBotR, 4),
          baseH: round(p.pedestal.baseH, 4),
        },
        showDividers: !!p.showDividers,
        showSeatNumbers: !!p.showSeatNumbers,
      },
      null,
      2,
    )
  }

  importJSON(text, { recordHistory = true } = {}) {
    const data = typeof text === 'string' ? JSON.parse(text) : text
    if (recordHistory) this.pushHistory()
    if (data.table) Object.assign(this.params.table, data.table)
    if (data.bettingLine) Object.assign(this.params.bettingLine, data.bettingLine)
    if (data.railProfile) Object.assign(this.params.railProfile, data.railProfile)
    if (data.cupWell) Object.assign(this.params.cupWell, data.cupWell)
    if (data.pedestal) Object.assign(this.params.pedestal, data.pedestal)
    if (data.showDividers != null) this.params.showDividers = !!data.showDividers
    if (data.showSeatNumbers != null) this.params.showSeatNumbers = !!data.showSeatNumbers
    this.applyToModules()
    this.rebuild()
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
    const t = this.clock.getElapsedTime()
    this.sky?.userData.update?.(t)
    this.backdrop?.userData.update?.(t)
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    cancelAnimationFrame(this._raf)
    window.removeEventListener('resize', this.onResize)
    this.controls.dispose()
    this.disposeObject(this.tableGroup)
    this.disposeObject(this.decorGroup)
    this.disposeObject(this.backdrop)
    this.disposeObject(this.sky)
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
