<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { usePanelOpen } from '../ui/panelOpen.js'
import { DEALER_MODELS } from '../three/dealer.js'
import { PLAYER_MODELS } from '../three/seatedCharacter.js'
import savedSeatLayout from '../three/poseLab/saved-seat-layout.json'
import { SeatLayoutLab } from '../three/SeatLayoutLab.js'

const router = useRouter()
const host = ref(null)

const compactDefault = (() => {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(max-width: 900px), (orientation: landscape) and (max-height: 520px)').matches
})()
const { open: leftOpen, toggle: toggleLeft } = usePanelOpen('seatLab.left', !compactDefault)
const { open: rightOpen, toggle: toggleRight } = usePanelOpen('seatLab.right', !compactDefault)

const note = ref('默认「调人物」可拖前后左右坐高 · ⌘Z 撤销 · [ ] 换座')
const preview = ref('')
const importText = ref('')
const mode = ref('translate')
const selected = ref(4)
const canUndo = ref(false)
const canRedo = ref(false)

const tableA = ref(2.05)
const tableB = ref(1.05)
const tableHeight = ref(0.78)
const tableRail = ref(0.2)
const dealerNotch = ref(0.28)
const betMargin = ref(0.28)
const chairOutset = ref(0.68)
const chairScale = ref(1.12)
const figureScale = ref(1.16)
const sitHipY = ref(0.68)
const seat5Share = ref(1.35)
const seat5Width = ref(0)

const editTarget = ref('figure')
const seatN = ref(0)
const seatT = ref(0)
const seatY = ref(0)
const seatYaw = ref(0)
const seatFigureX = ref(0)
const seatFigureY = ref(0)
const seatFigureZ = ref(-0.05)
const seatSitHipY = ref(0.68)
const seatScale = ref(1)
const seatModelId = ref(PLAYER_MODELS[0]?.id ?? DEALER_MODELS[0].id)

const dealerX = ref(0)
const dealerY = ref(0)
const dealerZ = ref(-1.78)
const dealerYaw = ref(0)
const dealerScale = ref(1)
const dealerFigureX = ref(0)
const dealerFigureY = ref(0)
const dealerFigureZ = ref(-0.05)
const dealerChairScale = ref(1.35)
const dealerPedestalScaleY = ref(1)
const dealerFigureScale = ref(1.16)
const dealerSitHipY = ref(0.68)
const dealerModelId = ref(DEALER_MODELS[0].id)

let lab = null
let poll = null
let pushing = false

const seatModels = PLAYER_MODELS
const dealerModels = DEALER_MODELS
const seatButtons = Array.from({ length: 9 }, (_, i) => i)

const selectedLabel = computed(() =>
  selected.value === 'dealer' ? '荷官' : `${selected.value + 1} 号座`,
)

function syncFromLab() {
  if (!lab || pushing) return
  const p = lab.params
  tableA.value = p.table.a
  tableB.value = p.table.b
  tableHeight.value = p.table.height
  tableRail.value = p.table.rail
  dealerNotch.value = p.table.dealerNotch
  betMargin.value = p.bettingLine.margin
  chairOutset.value = p.seatOutset.chair
  chairScale.value = p.chairScale
  figureScale.value = p.figureScale
  sitHipY.value = p.sitHipY
  seat5Share.value = p.seat5Zone.share
  seat5Width.value = p.seat5Zone.width

  selected.value = lab.selected
  mode.value = lab.mode
  editTarget.value = lab.editTarget
  preview.value = lab.exportJSON()
  canUndo.value = lab.canUndo()
  canRedo.value = lab.canRedo()

  if (lab.selected === 'dealer') {
    const d = p.dealer
    dealerX.value = d.x
    dealerY.value = d.y
    dealerZ.value = d.z
    dealerYaw.value = d.yawDeg
    dealerScale.value = d.scale
    dealerFigureX.value = d.figureX ?? 0
    dealerFigureY.value = d.figureY ?? 0
    dealerFigureZ.value = d.figureZ
    dealerChairScale.value = d.chairScale
    dealerPedestalScaleY.value = d.pedestalScaleY ?? 1
    dealerFigureScale.value = d.figureScale
    dealerSitHipY.value = d.sitHipY
    dealerModelId.value = d.modelId
    return
  }
  const s = p.seats[lab.selected]
  seatN.value = s.n
  seatT.value = s.t
  seatY.value = s.y
  seatYaw.value = s.yawDeg
  seatFigureX.value = s.figureX ?? 0
  seatFigureY.value = s.figureY ?? 0
  seatFigureZ.value = s.figureZ
  seatSitHipY.value = s.sitHipY ?? p.sitHipY
  seatScale.value = s.scale
  seatModelId.value = s.modelId
}

function pushTable() {
  if (!lab) return
  pushing = true
  lab.setTableParams({
    table: {
      a: tableA.value,
      b: tableB.value,
      height: tableHeight.value,
      rail: tableRail.value,
      dealerNotch: dealerNotch.value,
    },
    bettingLine: { margin: betMargin.value },
    seatOutset: { chair: chairOutset.value, avatar: lab.params.seatOutset.avatar },
    chairScale: chairScale.value,
    figureScale: figureScale.value,
    sitHipY: sitHipY.value,
    seat5Zone: { share: seat5Share.value, width: seat5Width.value },
  })
  pushing = false
  syncFromLab()
}

function pushSeat() {
  if (!lab || selected.value === 'dealer') return
  pushing = true
  const i = selected.value
  lab.setSeatTune(
    i,
    {
      n: seatN.value,
      t: seatT.value,
      y: seatY.value,
      yawDeg: seatYaw.value,
      figureX: seatFigureX.value,
      figureY: seatFigureY.value,
      figureZ: seatFigureZ.value,
      sitHipY: seatSitHipY.value,
      scale: seatScale.value,
      modelId: seatModelId.value,
    },
    { recordHistory: true },
  )
  pushing = false
  syncFromLab()
}

function pushDealer() {
  if (!lab) return
  pushing = true
  lab.setDealerTune({
    x: dealerX.value,
    y: dealerY.value,
    z: dealerZ.value,
    yawDeg: dealerYaw.value,
    scale: dealerScale.value,
    figureX: dealerFigureX.value,
    figureY: dealerFigureY.value,
    figureZ: dealerFigureZ.value,
    chairScale: dealerChairScale.value,
    pedestalScaleY: dealerPedestalScaleY.value,
    figureScale: dealerFigureScale.value,
    sitHipY: dealerSitHipY.value,
    modelId: dealerModelId.value,
  })
  pushing = false
  syncFromLab()
}

function setEditTarget(target) {
  editTarget.value = target
  lab?.setEditTarget(target)
}

function undo() {
  if (!lab?.undo()) return
  note.value = '已撤销'
  syncFromLab()
}

function redo() {
  if (!lab?.redo()) return
  note.value = '已重做'
  syncFromLab()
}

function selectSeat(i) {
  lab?.select(i)
  syncFromLab()
}

function selectDealer() {
  lab?.select('dealer')
  syncFromLab()
}

function setMode(m) {
  mode.value = m
  lab?.setTransformMode(m)
}

async function copyJson() {
  if (!lab) return
  const text = lab.exportJSON()
  preview.value = text
  try {
    await navigator.clipboard.writeText(text)
    note.value = '已复制 JSON，发给我即可'
  } catch {
    note.value = '复制失败，请从下方文本框手动复制'
  }
}

function applyImport() {
  if (!lab || !importText.value.trim()) return
  try {
    lab.importJSON(importText.value)
    note.value = '已应用 JSON'
    syncFromLab()
  } catch (error) {
    note.value = `JSON 无效：${error.message || error}`
  }
}

function saveLocal() {
  if (!lab) return
  setJson(PrefKey.seatLayoutLab, JSON.parse(lab.exportJSON()))
  note.value = '已存到本地'
}

function loadLocal() {
  const data = getJson(PrefKey.seatLayoutLab, null)
  if (!data) {
    note.value = '本地没有存档'
    return
  }
  lab?.importJSON(data)
  note.value = '已读本地'
  syncFromLab()
}

function resetAll() {
  lab?.resetDefaults()
  note.value = '已重置为默认'
  syncFromLab()
}

onMounted(() => {
  if (!host.value) return
  lab = new SeatLayoutLab(host.value)
  // Prefer committed lab file over stale browser localStorage.
  try {
    lab.importJSON(savedSeatLayout, { recordHistory: false })
    setJson(PrefKey.seatLayoutLab, savedSeatLayout)
  } catch {
    const saved = getJson(PrefKey.seatLayoutLab, null)
    if (saved) {
      try {
        lab.importJSON(saved, { recordHistory: false })
      } catch {
        /* ignore bad cache */
      }
    }
  }
  syncFromLab()
  importText.value = lab.exportJSON()
  poll = window.setInterval(syncFromLab, 500)
})

onUnmounted(() => {
  clearInterval(poll)
  poll = null
  lab?.dispose()
  lab = null
})

watch(mode, (m) => lab?.setTransformMode(m))
</script>

<template>
  <div class="lab">
    <header class="bar">
      <button type="button" class="ghost" @click="router.push({ name: 'lobby' })">← 大厅</button>
      <div class="titles">
        <strong>座位布局实验室</strong>
        <span>调牌桌大小 / 每座人物坐下位置 · 当前：{{ selectedLabel }}</span>
      </div>
      <div class="bar-actions">
        <button type="button" :disabled="!canUndo" title="撤销 ⌘Z" @click="undo">撤销</button>
        <button type="button" :disabled="!canRedo" title="重做 ⇧⌘Z" @click="redo">重做</button>
        <button type="button" @click="resetAll">重置</button>
        <button type="button" @click="loadLocal">读本地</button>
        <button type="button" @click="saveLocal">存本地</button>
        <button type="button" class="primary" @click="copyJson">复制 JSON</button>
      </div>
    </header>

    <div ref="host" class="viewport" />

    <aside class="panel panel-left" :class="{ collapsed: !leftOpen }">
      <button type="button" class="panel-head" @click="toggleLeft">
        <span>牌桌 / 全局</span>
        <span class="chev">{{ leftOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="leftOpen" class="panel-body">
        <p class="hint">5号单独占宽，其余 8 座平分剩下弧长。share=1.35 约等于原先加宽。</p>
        <div class="nums">
          <label>a 半长 <input v-model.number="tableA" type="number" step="0.05" @change="pushTable" /></label>
          <label>b 半宽 <input v-model.number="tableB" type="number" step="0.05" @change="pushTable" /></label>
          <label>height <input v-model.number="tableHeight" type="number" step="0.01" @change="pushTable" /></label>
          <label>rail <input v-model.number="tableRail" type="number" step="0.01" @change="pushTable" /></label>
          <label>notch <input v-model.number="dealerNotch" type="number" step="0.02" @change="pushTable" /></label>
          <label>bet 边距 <input v-model.number="betMargin" type="number" step="0.02" @change="pushTable" /></label>
          <label>椅距 outset <input v-model.number="chairOutset" type="number" step="0.02" @change="pushTable" /></label>
          <label>椅缩放 <input v-model.number="chairScale" type="number" step="0.02" @change="pushTable" /></label>
          <label>人缩放 <input v-model.number="figureScale" type="number" step="0.02" @change="pushTable" /></label>
          <label>坐髋高 <input v-model.number="sitHipY" type="number" step="0.02" @change="pushTable" /></label>
          <label>5号 share <input v-model.number="seat5Share" type="number" step="0.05" @change="pushTable" /></label>
          <label>5号宽 m <input v-model.number="seat5Width" type="number" step="0.05" @change="pushTable" /></label>
        </div>
        <p class="note">{{ note }}</p>
      </div>
    </aside>

    <aside class="panel panel-right" :class="{ collapsed: !rightOpen }">
      <button type="button" class="panel-head" @click="toggleRight">
        <span>座位 / 人物</span>
        <span class="chev">{{ rightOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="rightOpen" class="panel-body">
        <div class="row seats">
          <button
            v-for="i in seatButtons"
            :key="i"
            type="button"
            :class="{ active: selected === i }"
            @click="selectSeat(i)"
          >
            {{ i + 1 }}
          </button>
          <button type="button" :class="{ active: selected === 'dealer' }" @click="selectDealer">荷</button>
        </div>

        <div class="row">
          <button type="button" :class="{ active: editTarget === 'figure' }" @click="setEditTarget('figure')">
            调人物
          </button>
          <button type="button" :class="{ active: editTarget === 'root' }" @click="setEditTarget('root')">
            调整椅
          </button>
          <button type="button" :class="{ active: mode === 'translate' }" @click="setMode('translate')">
            位移 1
          </button>
          <button type="button" :class="{ active: mode === 'rotate' }" @click="setMode('rotate')">
            旋转 2
          </button>
          <button type="button" :class="{ active: mode === 'scale' }" @click="setMode('scale')">
            缩放 3
          </button>
        </div>

        <template v-if="selected === 'dealer'">
          <div class="nums">
            <label>椅 x <input v-model.number="dealerX" type="number" step="0.02" @change="pushDealer" /></label>
            <label>椅 y <input v-model.number="dealerY" type="number" step="0.02" @change="pushDealer" /></label>
            <label>椅 z <input v-model.number="dealerZ" type="number" step="0.02" @change="pushDealer" /></label>
            <label>yaw° <input v-model.number="dealerYaw" type="number" step="1" @change="pushDealer" /></label>
            <label>左右 <input v-model.number="dealerFigureX" type="number" step="0.01" @change="pushDealer" /></label>
            <label>坐高 <input v-model.number="dealerFigureY" type="number" step="0.01" @change="pushDealer" /></label>
            <label>前后 <input v-model.number="dealerFigureZ" type="number" step="0.01" @change="pushDealer" /></label>
            <label>骨髋高 <input v-model.number="dealerSitHipY" type="number" step="0.02" @change="pushDealer" /></label>
            <label>整体缩放 <input v-model.number="dealerScale" type="number" step="0.02" @change="pushDealer" /></label>
            <label>凳缩放 <input v-model.number="dealerChairScale" type="number" step="0.02" @change="pushDealer" /></label>
            <label>立柱高 <input v-model.number="dealerPedestalScaleY" type="number" step="0.02" @change="pushDealer" /></label>
            <label>人缩放 <input v-model.number="dealerFigureScale" type="number" step="0.02" @change="pushDealer" /></label>
          </div>
          <div class="block">
            <span class="label">荷官模型</span>
            <div class="row">
              <button
                v-for="m in dealerModels"
                :key="m.id"
                type="button"
                :class="{ active: dealerModelId === m.id }"
                @click="dealerModelId = m.id; pushDealer()"
              >
                {{ m.label }}
              </button>
            </div>
          </div>
        </template>
        <template v-else>
          <div class="nums">
            <label>外移 n <input v-model.number="seatN" type="number" step="0.02" @change="pushSeat" /></label>
            <label>切向 t <input v-model.number="seatT" type="number" step="0.02" @change="pushSeat" /></label>
            <label>椅 y <input v-model.number="seatY" type="number" step="0.02" @change="pushSeat" /></label>
            <label>yaw° <input v-model.number="seatYaw" type="number" step="1" @change="pushSeat" /></label>
            <label>左右 <input v-model.number="seatFigureX" type="number" step="0.01" @change="pushSeat" /></label>
            <label>坐高 <input v-model.number="seatFigureY" type="number" step="0.01" @change="pushSeat" /></label>
            <label>前后 <input v-model.number="seatFigureZ" type="number" step="0.01" @change="pushSeat" /></label>
            <label>骨髋高 <input v-model.number="seatSitHipY" type="number" step="0.02" @change="pushSeat" /></label>
            <label>人 scale <input v-model.number="seatScale" type="number" step="0.02" @change="pushSeat" /></label>
          </div>
          <div class="block">
            <span class="label">人物模型</span>
            <div class="row">
              <button
                v-for="m in seatModels"
                :key="m.id"
                type="button"
                :class="{ active: seatModelId === m.id }"
                @click="seatModelId = m.id; pushSeat()"
              >
                {{ m.label }}
              </button>
            </div>
          </div>
        </template>

        <div class="block">
          <span class="label">JSON 预览</span>
          <textarea v-model="preview" readonly rows="8" />
          <textarea v-model="importText" rows="4" placeholder="粘贴 JSON 后点应用" />
          <button type="button" @click="applyImport">应用 JSON</button>
        </div>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.lab {
  position: relative;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  background: #07090b;
  color: #e8dfd2;
  font: 14px/1.4 "PingFang SC", "Hiragino Sans GB", sans-serif;
  overflow: hidden;
}

.bar {
  position: absolute;
  z-index: 5;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  background: linear-gradient(180deg, rgba(7, 9, 11, 0.92), rgba(7, 9, 11, 0.55) 70%, transparent);
  pointer-events: none;
}

.bar > * {
  pointer-events: auto;
}

.titles {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.titles strong {
  color: #ffe7a0;
  font-size: 15px;
}

.titles span {
  font-size: 12px;
  color: #b7aa98;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bar-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.viewport {
  position: absolute;
  inset: 0;
}

.panel {
  position: absolute;
  z-index: 4;
  top: 56px;
  right: 12px;
  width: min(320px, calc(100vw - 24px));
  max-height: calc(100dvh - 76px);
  overflow: auto;
  padding: 10px 12px 14px;
  border: 1px solid rgba(255, 231, 160, 0.14);
  border-radius: 12px;
  background: rgba(12, 14, 18, 0.88);
  backdrop-filter: blur(10px);
}

.panel-left {
  right: auto;
  left: 12px;
}

.panel.collapsed {
  width: auto;
  max-height: none;
  padding-bottom: 10px;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  margin: 0 0 8px;
  padding: 4px 2px;
  border: none;
  background: transparent;
  color: #ffe7a0;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.chev {
  font-size: 11px;
  font-weight: 500;
  color: #b7aa98;
}

.panel-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hint,
.note {
  margin: 0;
  font-size: 12px;
  color: #9a8f80;
}

.note {
  color: #ffe7a0;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.label {
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #9a8f80;
}

.row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.seats button {
  min-width: 34px;
  padding: 6px 8px;
}

button {
  border: 1px solid rgba(255, 231, 160, 0.22);
  border-radius: 8px;
  background: rgba(255, 255, 160, 0.04);
  color: inherit;
  padding: 7px 10px;
  font: inherit;
  cursor: pointer;
}

button:hover {
  background: rgba(255, 231, 160, 0.1);
}

button.active,
button.primary {
  border-color: rgba(255, 231, 160, 0.55);
  background: rgba(255, 231, 160, 0.16);
  color: #ffe7a0;
}

button.ghost {
  border-color: transparent;
  background: transparent;
}

.nums label {
  display: grid;
  grid-template-columns: 78px 1fr;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #cbbba6;
}

.nums input,
textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid rgba(255, 231, 160, 0.16);
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.35);
  color: #f2ebe0;
  padding: 6px 8px;
  font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

textarea {
  resize: vertical;
  min-height: 80px;
}
</style>
