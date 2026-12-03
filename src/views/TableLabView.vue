<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { usePanelOpen } from '../ui/panelOpen.js'
import { TableLab } from '../three/TableLab.js'

const router = useRouter()
const host = ref(null)

const compactDefault = (() => {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(max-width: 900px), (orientation: landscape) and (max-height: 520px)').matches
})()
const { open: leftOpen, toggle: toggleLeft } = usePanelOpen('tableLab.left', !compactDefault)
const { open: rightOpen, toggle: toggleRight } = usePanelOpen('tableLab.right', !compactDefault)

const preview = ref('')
const importText = ref('')
const canUndo = ref(false)
const canRedo = ref(false)
const note = ref('侧视看围边厚度与杯托深度 · ⌘Z 撤销 · 复制 JSON 发给 AI')

const tableA = ref(1.9)
const tableB = ref(1)
const tableHeight = ref(0.7)
const tableRail = ref(0.2)
const dealerNotch = ref(0.3)
const betMargin = ref(0.3)
const betBand = ref(0.012)

const railDepth = ref(0.028)
const railBevelT = ref(0.012)
const railBevelS = ref(0.018)
const railYOffset = ref(-0.008)
const skirtDepth = ref(0.055)
const skirtThickness = ref(0.045)

const cupEnabled = ref(true)
const cupDepth = ref(0.085)
const cupMouthR = ref(0.058)
const cupWallTopR = ref(0.054)
const cupWallBotR = ref(0.046)
const cupLip = ref(0.006)
const cupInset = ref(0.55)

const pedTopR = ref(0.28)
const pedBotR = ref(0.42)
const pedBaseTopR = ref(0.75)
const pedBaseBotR = ref(0.8)
const pedBaseH = ref(0.05)

const showDividers = ref(true)
const showSeatNumbers = ref(true)
const skyMode = ref('night')
const skyBrightness = ref(1)

let lab = null
let poll = null
let pushing = false

function syncFromLab() {
  if (!lab || pushing) return
  const p = lab.params
  tableA.value = p.table.a
  tableB.value = p.table.b
  tableHeight.value = p.table.height
  tableRail.value = p.table.rail
  dealerNotch.value = p.table.dealerNotch
  betMargin.value = p.bettingLine.margin
  betBand.value = p.bettingLine.band

  railDepth.value = p.railProfile.depth
  railBevelT.value = p.railProfile.bevelThickness
  railBevelS.value = p.railProfile.bevelSize
  railYOffset.value = p.railProfile.yOffset
  skirtDepth.value = p.railProfile.skirtDepth ?? 0.055
  skirtThickness.value = p.railProfile.skirtThickness ?? 0.045

  cupEnabled.value = !!p.cupWell.enabled
  cupDepth.value = p.cupWell.depth
  cupMouthR.value = p.cupWell.mouthR
  cupWallTopR.value = p.cupWell.wallTopR
  cupWallBotR.value = p.cupWell.wallBotR
  cupLip.value = p.cupWell.lipTube
  cupInset.value = p.cupWell.railInset

  pedTopR.value = p.pedestal.topR
  pedBotR.value = p.pedestal.botR
  pedBaseTopR.value = p.pedestal.baseTopR
  pedBaseBotR.value = p.pedestal.baseBotR
  pedBaseH.value = p.pedestal.baseH

  showDividers.value = !!p.showDividers
  showSeatNumbers.value = !!p.showSeatNumbers
  skyMode.value = lab.getSkyMode?.() ?? skyMode.value

  preview.value = lab.exportJSON()
  canUndo.value = lab.canUndo()
  canRedo.value = lab.canRedo()
}

function setSky(mode) {
  if (!lab) return
  skyMode.value = lab.setSkyMode(mode)
}

function pushSkyBrightness() {
  lab?.setSkyBrightness?.(skyBrightness.value)
}

function pushAll() {
  if (!lab) return
  pushing = true
  lab.setParams({
    table: {
      a: tableA.value,
      b: tableB.value,
      height: tableHeight.value,
      rail: tableRail.value,
      dealerNotch: dealerNotch.value,
    },
    bettingLine: { margin: betMargin.value, band: betBand.value },
    railProfile: {
      depth: railDepth.value,
      bevelThickness: railBevelT.value,
      bevelSize: railBevelS.value,
      yOffset: railYOffset.value,
      skirtDepth: skirtDepth.value,
      skirtThickness: skirtThickness.value,
    },
    cupWell: {
      enabled: cupEnabled.value,
      depth: cupDepth.value,
      mouthR: cupMouthR.value,
      wallTopR: cupWallTopR.value,
      wallBotR: cupWallBotR.value,
      lipTube: cupLip.value,
      railInset: cupInset.value,
    },
    pedestal: {
      topR: pedTopR.value,
      botR: pedBotR.value,
      baseTopR: pedBaseTopR.value,
      baseBotR: pedBaseBotR.value,
      baseH: pedBaseH.value,
    },
    showDividers: showDividers.value,
    showSeatNumbers: showSeatNumbers.value,
  })
  pushing = false
  syncFromLab()
}

function undo() {
  lab?.undo()
  syncFromLab()
}

function redo() {
  lab?.redo()
  syncFromLab()
}

function resetAll() {
  lab?.reset()
  syncFromLab()
  note.value = '已重置为仓库默认'
}

function saveLocal() {
  if (!lab) return
  setJson(PrefKey.tableLab, JSON.parse(lab.exportJSON()))
  note.value = '已存本地'
}

function loadLocal() {
  const data = getJson(PrefKey.tableLab, null)
  if (!data || !lab) {
    note.value = '本地没有存档'
    return
  }
  lab.importJSON(data)
  syncFromLab()
  note.value = '已读本地'
}

async function copyJson() {
  if (!lab) return
  const text = lab.exportJSON()
  preview.value = text
  try {
    await navigator.clipboard.writeText(text)
    note.value = 'JSON 已复制，发给 AI 覆盖正式牌桌'
  } catch {
    note.value = '复制失败，请从预览框手动复制'
  }
}

function applyImport() {
  if (!lab || !importText.value.trim()) return
  try {
    lab.importJSON(importText.value)
    syncFromLab()
    note.value = '已应用 JSON'
  } catch (e) {
    note.value = `JSON 无效：${e.message || e}`
  }
}

function onKey(event) {
  const meta = event.metaKey || event.ctrlKey
  if (meta && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    if (event.shiftKey) redo()
    else undo()
  }
}

onMounted(() => {
  lab = new TableLab(host.value)
  const local = getJson(PrefKey.tableLab, null)
  if (local) {
    try {
      lab.importJSON(local, { recordHistory: false })
    } catch {
      // keep committed defaults
    }
  }
  syncFromLab()
  poll = setInterval(syncFromLab, 400)
  window.addEventListener('keydown', onKey)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  if (poll) clearInterval(poll)
  lab?.dispose()
  lab = null
})
</script>

<template>
  <div class="lab">
    <header class="bar">
      <button type="button" class="ghost" @click="router.push({ name: 'lobby' })">← 大厅</button>
      <div class="titles">
        <strong>牌桌实验室</strong>
        <span>调桌面尺寸 / 围边剖面 / 杯托深度 · 复制 JSON 发给 AI</span>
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
        <span>桌面 / 围边</span>
        <span class="chev">{{ leftOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="leftOpen" class="panel-body">
        <p class="hint">围边厚度 ≈ depth + 2×bevelThickness。侧着看最清楚。</p>
        <div class="nums">
          <label>a 半长 <input v-model.number="tableA" type="number" step="0.05" @change="pushAll" /></label>
          <label>b 半宽 <input v-model.number="tableB" type="number" step="0.05" @change="pushAll" /></label>
          <label>桌高 <input v-model.number="tableHeight" type="number" step="0.01" @change="pushAll" /></label>
          <label>围边宽 <input v-model.number="tableRail" type="number" step="0.01" @change="pushAll" /></label>
          <label>荷官凹 <input v-model.number="dealerNotch" type="number" step="0.02" @change="pushAll" /></label>
          <label>金线边距 <input v-model.number="betMargin" type="number" step="0.02" @change="pushAll" /></label>
          <label>金线宽 <input v-model.number="betBand" type="number" step="0.002" @change="pushAll" /></label>
        </div>
        <p class="label">围边剖面</p>
        <div class="nums">
          <label>挤出深 <input v-model.number="railDepth" type="number" step="0.002" @change="pushAll" /></label>
          <label>斜角厚 <input v-model.number="railBevelT" type="number" step="0.002" @change="pushAll" /></label>
          <label>斜角宽 <input v-model.number="railBevelS" type="number" step="0.002" @change="pushAll" /></label>
          <label>Y 偏移 <input v-model.number="railYOffset" type="number" step="0.002" @change="pushAll" /></label>
          <label>裙边高 <input v-model.number="skirtDepth" type="number" step="0.005" @change="pushAll" /></label>
          <label>裙边厚 <input v-model.number="skirtThickness" type="number" step="0.005" @change="pushAll" /></label>
        </div>
        <p class="note">{{ note }}</p>
      </div>
    </aside>

    <aside class="panel panel-right" :class="{ collapsed: !rightOpen }">
      <button type="button" class="panel-head" @click="toggleRight">
        <span>杯托 / 立柱</span>
        <span class="chev">{{ rightOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="rightOpen" class="panel-body">
        <div class="row">
          <button type="button" :class="{ active: cupEnabled }" @click="cupEnabled = !cupEnabled; pushAll()">
            杯托 {{ cupEnabled ? '开' : '关' }}
          </button>
          <button type="button" :class="{ active: showDividers }" @click="showDividers = !showDividers; pushAll()">
            分区线
          </button>
          <button type="button" :class="{ active: showSeatNumbers }" @click="showSeatNumbers = !showSeatNumbers; pushAll()">
            座号
          </button>
        </div>
        <p class="label">天空</p>
        <div class="row">
          <button type="button" :class="{ active: skyMode === 'day' }" @click="setSky('day')">白天</button>
          <button type="button" :class="{ active: skyMode === 'night' }" @click="setSky('night')">夜晚</button>
        </div>
        <div class="nums">
          <label>亮度 <input v-model.number="skyBrightness" type="number" step="0.05" min="0.6" max="1.4" @change="pushSkyBrightness" /></label>
        </div>
        <div class="nums">
          <label>井深 <input v-model.number="cupDepth" type="number" step="0.005" @change="pushAll" /></label>
          <label>口半径 <input v-model.number="cupMouthR" type="number" step="0.002" @change="pushAll" /></label>
          <label>壁上径 <input v-model.number="cupWallTopR" type="number" step="0.002" @change="pushAll" /></label>
          <label>壁下径 <input v-model.number="cupWallBotR" type="number" step="0.002" @change="pushAll" /></label>
          <label>铜圈粗 <input v-model.number="cupLip" type="number" step="0.001" @change="pushAll" /></label>
          <label>轨上位置 <input v-model.number="cupInset" type="number" step="0.02" @change="pushAll" /></label>
        </div>
        <p class="label">金属立柱</p>
        <div class="nums">
          <label>柱顶径 <input v-model.number="pedTopR" type="number" step="0.02" @change="pushAll" /></label>
          <label>柱底径 <input v-model.number="pedBotR" type="number" step="0.02" @change="pushAll" /></label>
          <label>座顶径 <input v-model.number="pedBaseTopR" type="number" step="0.02" @change="pushAll" /></label>
          <label>座底径 <input v-model.number="pedBaseBotR" type="number" step="0.02" @change="pushAll" /></label>
          <label>座厚 <input v-model.number="pedBaseH" type="number" step="0.01" @change="pushAll" /></label>
        </div>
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

button:disabled {
  opacity: 0.4;
  cursor: default;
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
  min-height: 64px;
}
</style>
