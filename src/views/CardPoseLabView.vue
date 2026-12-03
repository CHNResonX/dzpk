<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { usePanelOpen } from '../ui/panelOpen.js'
import EdgeRingSlider from '../components/EdgeRingSlider.vue'
import {
  BEND_AMOUNT_MAX,
  BEND_MODES,
  emptyBendState,
} from '../three/cards.js'
import { emptyPeekAnim } from '../three/holePoses.js'
import savedHolePoses from '../three/poseLab/saved-hole-poses.json'
import { CardPoseLab } from '../three/CardPoseLab.js'

const router = useRouter()
const host = ref(null)

const compactDefault = (() => {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(max-width: 900px), (orientation: landscape) and (max-height: 520px)').matches
})()
const { open: leftOpen, toggle: toggleLeft } = usePanelOpen('poseLab.left', !compactDefault)
const { open: rightOpen, toggle: toggleRight } = usePanelOpen('poseLab.right', !compactDefault)
const moreOpen = ref(false)

const stage = ref('flat')
const selected = ref(0)
const mode = ref('rotate')
const faceUp = ref(false)
const note = ref('拖动手柄调姿态 · ⌘Z 撤销 · ⇧⌘Z 重做 · 调好后复制 JSON 发给我')
const preview = ref('')
const importText = ref('')
const selectedInfo = ref(null)
const canUndo = ref(false)
const canRedo = ref(false)

const tiltDeg = ref(0)
const yawDeg = ref(0)
const rollDeg = ref(0)
const scale = ref(1.42)
const posX = ref(0)
const posY = ref(0)
const posZ = ref(0)
const bendState = ref(emptyBendState())
const peekAnim = ref(emptyPeekAnim())
const animPlaying = ref(false)

let lab = null
let poll = null
/** Avoid pushHistory spam while dragging bend sliders. */
let bendDragging = false

const stages = [
  { id: 'flat', label: '落地平铺', short: '平铺' },
  { id: 'peek', label: '咪牌翘起', short: '咪牌' },
  { id: 'rest', label: '最终停留', short: '停留' },
]

const bendModes = BEND_MODES
const bendAmountMax = BEND_AMOUNT_MAX

const stageHint = computed(() => {
  if (stage.value === 'flat') return '发牌落在桌面：背面朝上、平铺'
  if (stage.value === 'peek') return '咪牌：选形式 → 圆盘拖基点/翘起点 → 左侧调动画'
  return '翻面后的最终手牌姿态'
})

function refreshPanel() {
  if (!lab) return
  stage.value = lab.stage
  selected.value = lab.selected
  canUndo.value = lab.canUndo()
  canRedo.value = lab.canRedo()
  animPlaying.value = lab.isAnimPlaying()
  peekAnim.value = lab.getPeekAnim()
  preview.value = lab.exportJSON()
  const info = lab.describeSelected()
  selectedInfo.value = info
  if (!info) return
  faceUp.value = info.faceUp
  bendState.value = { ...emptyBendState(), ...(info.bendControls || lab.getBendControls()) }
  tiltDeg.value = info.deg.tilt
  yawDeg.value = info.deg.yaw
  rollDeg.value = info.deg.roll
  scale.value = info.scale
  posX.value = info.position.x
  posY.value = info.position.y
  posZ.value = info.position.z
}

function undo() {
  if (!lab?.undo()) return
  note.value = '已撤销'
  refreshPanel()
}

function redo() {
  if (!lab?.redo()) return
  note.value = '已重做'
  refreshPanel()
}

function setStage(id) {
  stage.value = id
  lab?.setStage(id)
  refreshPanel()
}

function selectCard(slot) {
  selected.value = slot
  lab?.selectCard(slot)
  refreshPanel()
}

function setMode(next) {
  mode.value = next
  lab?.setTransformMode(next)
}

function onFaceUp(event) {
  lab?.setSelectedFaceUp(event.target.checked)
  refreshPanel()
}

function onBendPointerDown() {
  if (!lab || bendDragging) return
  bendDragging = true
  lab.pushHistory()
}

function onBendPointerUp() {
  bendDragging = false
  refreshPanel()
}

function onBendMode(modeId) {
  bendState.value = { ...bendState.value, mode: modeId }
  lab?.setBendMode(modeId)
  refreshPanel()
}

function onHingeTUpdate(t) {
  bendState.value = { ...bendState.value, hingeT: t }
  lab?.setBendHingeT(t, { recordHistory: false })
}

function onTipTUpdate(t) {
  bendState.value = { ...bendState.value, tipT: t }
  lab?.setBendTipT(t, { recordHistory: false })
}

function onBendAmountInput(event) {
  const value = Number(event.target.value)
  bendState.value = { ...bendState.value, amount: value }
  lab?.setBendAmount(value, { recordHistory: false })
}

function onBendAmountChange(event) {
  const value = Number(event.target.value)
  bendState.value = { ...bendState.value, amount: value }
  lab?.setBendAmount(value, { recordHistory: false })
  refreshPanel()
}

function resetBendControls() {
  lab?.setBendControls(emptyBendState())
  note.value = '已清零当前牌翘曲'
  refreshPanel()
}

function invertBendAmount() {
  if (!lab) return
  const cur = lab.getBendControls()
  lab.setBendAmount(-(Number(cur.amount) || 0))
  note.value = '已将幅度取反'
  refreshPanel()
}

function patchPeekAnim(partial) {
  peekAnim.value = { ...peekAnim.value, ...partial }
  lab?.setPeekAnim(partial)
}

function onAnimNumber(key, event) {
  const value = Number(event.target.value)
  patchPeekAnim({ [key]: value })
}

function playPeekAnim() {
  if (!lab) return
  lab.playPeekAnim()
  note.value = '预览：落地 → 咪牌 → 停顿 → 翻到停留'
  animPlaying.value = true
}

function stopPeekAnim() {
  lab?.stopPeekAnim()
  note.value = '已停止动画预览'
  refreshPanel()
}

function pushNumbers() {
  if (!lab) return
  const toRad = (d) => (Number(d) * Math.PI) / 180
  lab.setSelectedNumbers({
    tilt: toRad(tiltDeg.value),
    yaw: toRad(yawDeg.value),
    roll: toRad(rollDeg.value),
    scale: scale.value,
    x: posX.value,
    y: posY.value,
    z: posZ.value,
  })
  refreshPanel()
}

function resetStage() {
  lab?.resetStageFromCodeDefaults(stage.value)
  note.value = `已重置「${stages.find((s) => s.id === stage.value)?.label}」为代码默认`
  refreshPanel()
}

function saveLocal() {
  if (!lab) return
  setJson(PrefKey.holePoseLab, lab.snapshot())
  note.value = '已保存到浏览器本地'
  refreshPanel()
}

function loadLocal() {
  const data = getJson(PrefKey.holePoseLab, null)
  if (!data?.stages || !lab) {
    note.value = '本地还没有保存过'
    return
  }
  lab.replaceAllPoses(
    data.stages,
    data.stage || stage.value,
    data.bendControlsByStage || data.bendByStage,
    data.peekAnim || null,
  )
  note.value = '已从本地加载'
  refreshPanel()
}

async function copyJson() {
  const text = lab?.exportJSON() || '{}'
  preview.value = text
  importText.value = text
  try {
    await navigator.clipboard.writeText(text)
    note.value = '已复制全部阶段 JSON，直接发给我即可'
  } catch {
    note.value = '复制失败，请手动选中下方 JSON'
  }
}

function fillImportFromCurrent() {
  const text = lab?.exportJSON() || '{}'
  preview.value = text
  importText.value = text
  note.value = '已填入当前姿态 JSON，可改完再点「应用 JSON」'
}

function parsePosePayload(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!data || typeof data !== 'object') throw new Error('不是对象')
  const stages = data.stages ?? data
  for (const key of ['flat', 'peek', 'rest']) {
    if (!Array.isArray(stages[key]) || stages[key].length < 2) {
      throw new Error(`缺少 stages.${key}（两张牌）`)
    }
    for (const card of stages[key]) {
      if (!card?.position || typeof card.tilt !== 'number' || typeof card.yaw !== 'number') {
        throw new Error(`${key} 里牌姿态字段不完整`)
      }
    }
  }
  return {
    stages,
    stage: data.stage,
    bendControlsByStage: data.bendControlsByStage || null,
    peekAnim: data.peekAnim || null,
  }
}

function applyImportJson() {
  if (!lab) return
  try {
    const { stages, stage: nextStage, bendControlsByStage, peekAnim: anim } = parsePosePayload(
      importText.value.trim(),
    )
    lab.replaceAllPoses(stages, nextStage || stage.value, bendControlsByStage, anim)
    note.value = '已应用粘贴的 JSON'
    refreshPanel()
    importText.value = lab.exportJSON()
  } catch (e) {
    note.value = `JSON 无效：${e.message || e}`
  }
}

async function pasteImportJson() {
  try {
    const text = await navigator.clipboard.readText()
    if (!text?.trim()) {
      note.value = '剪贴板是空的'
      return
    }
    importText.value = text
    applyImportJson()
  } catch {
    note.value = '无法读剪贴板，请手动粘贴到下方再点「应用 JSON」'
  }
}

onMounted(() => {
  if (!host.value) return
  lab = new CardPoseLab(host.value)
  lab.setTransformMode(mode.value)
  // Prefer committed lab file over stale browser localStorage.
  try {
    const { stages, stage: nextStage, bendControlsByStage, peekAnim: anim } =
      parsePosePayload(savedHolePoses)
    lab.replaceAllPoses(stages, nextStage || stage.value, bendControlsByStage, anim)
    setJson(PrefKey.holePoseLab, lab.snapshot())
    note.value = '已载入仓库手牌姿态'
  } catch {
    /* keep code defaults if committed file is incomplete */
  }
  refreshPanel()
  importText.value = lab.exportJSON()
  poll = window.setInterval(refreshPanel, 250)
})

onUnmounted(() => {
  clearInterval(poll)
  poll = null
  lab?.dispose()
  lab = null
})

watch(selected, () => refreshPanel())
</script>

<template>
  <div class="lab" :class="{ 'more-open': moreOpen }">
    <header class="bar">
      <button type="button" class="ghost" @click="router.push({ name: 'lobby' })">
        <span class="full">← 大厅</span>
        <span class="short">←</span>
      </button>
      <div class="titles">
        <strong>手牌姿态实验室</strong>
        <span>{{ stageHint }}</span>
      </div>
      <div class="bar-actions">
        <button type="button" :disabled="!canUndo" title="撤销" @click="undo">撤销</button>
        <button type="button" :disabled="!canRedo" title="重做" @click="redo">重做</button>
        <button type="button" class="primary" title="复制 JSON" @click="copyJson">
          <span class="full">复制 JSON</span>
          <span class="short">复制</span>
        </button>
        <button
          type="button"
          class="more-toggle"
          :class="{ active: moreOpen }"
          :aria-expanded="moreOpen"
          @click="moreOpen = !moreOpen"
        >
          更多
        </button>
      </div>
      <div v-if="moreOpen" class="more-sheet">
        <button type="button" @click="resetStage(); moreOpen = false">重置阶段</button>
        <button type="button" @click="loadLocal(); moreOpen = false">读本地</button>
        <button type="button" @click="saveLocal(); moreOpen = false">存本地</button>
        <button type="button" @click="pasteImportJson(); moreOpen = false">粘贴应用</button>
      </div>
    </header>

    <div ref="host" class="viewport" />

    <aside class="panel panel-left" :class="{ collapsed: !leftOpen }">
      <button type="button" class="panel-head" @click="toggleLeft">
        <span>动画</span>
        <span class="chev">{{ leftOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="leftOpen" class="panel-body">
        <p class="hint desk-only">调完点预览；复制 JSON 里的 peekAnim 覆盖代码。</p>

        <div class="block">
          <span class="label">先翘</span>
          <div class="row">
            <button
              type="button"
              :class="{ active: peekAnim.firstSlot === 0 }"
              @click="patchPeekAnim({ firstSlot: 0 })"
            >
              左先
            </button>
            <button
              type="button"
              :class="{ active: peekAnim.firstSlot === 1 }"
              @click="patchPeekAnim({ firstSlot: 1 })"
            >
              右先
            </button>
          </div>
        </div>

        <div class="block nums anim-nums">
          <span class="label">时间（秒）</span>
          <label>
            错开
            <input
              type="number"
              min="0"
              step="0.01"
              :value="peekAnim.stagger"
              @change="onAnimNumber('stagger', $event)"
            />
          </label>
          <label>
            翘起
            <input
              type="number"
              min="0.05"
              step="0.05"
              :value="peekAnim.tipDuration"
              @change="onAnimNumber('tipDuration', $event)"
            />
          </label>
          <label>
            停顿
            <input
              type="number"
              min="0"
              step="0.05"
              :value="peekAnim.holdDuration"
              @change="onAnimNumber('holdDuration', $event)"
            />
          </label>
          <label>
            翻面
            <input
              type="number"
              min="0.05"
              step="0.05"
              :value="peekAnim.settleDuration"
              @change="onAnimNumber('settleDuration', $event)"
            />
          </label>
          <label>
            落地延迟
            <input
              type="number"
              min="0"
              step="0.05"
              :value="peekAnim.delayAfterLand"
              @change="onAnimNumber('delayAfterLand', $event)"
            />
          </label>
          <label>
            抬起
            <input
              type="number"
              min="0"
              step="0.005"
              :value="peekAnim.flipLift"
              @change="onAnimNumber('flipLift', $event)"
            />
          </label>
        </div>

        <div class="row">
          <button type="button" class="primary" :disabled="animPlaying" @click="playPeekAnim">
            预览
          </button>
          <button type="button" :disabled="!animPlaying" @click="stopPeekAnim">停</button>
        </div>
      </div>
    </aside>

    <aside class="panel panel-right" :class="{ collapsed: !rightOpen }">
      <button type="button" class="panel-head" @click="toggleRight">
        <span>姿态</span>
        <span class="chev">{{ rightOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="rightOpen" class="panel-body">
        <p class="note">{{ note }}</p>

        <div class="block">
          <span class="label">阶段</span>
          <div class="row">
            <button
              v-for="s in stages"
              :key="s.id"
              type="button"
              :class="{ active: stage === s.id }"
              @click="setStage(s.id)"
            >
              <span class="full">{{ s.label }}</span>
              <span class="short">{{ s.short }}</span>
            </button>
          </div>
        </div>

        <div class="block">
          <span class="label">选牌 · 手柄</span>
          <div class="row">
            <button type="button" :class="{ active: selected === 0 }" @click="selectCard(0)">左</button>
            <button type="button" :class="{ active: selected === 1 }" @click="selectCard(1)">右</button>
            <button type="button" :class="{ active: mode === 'translate' }" @click="setMode('translate')">
              移
            </button>
            <button type="button" :class="{ active: mode === 'rotate' }" @click="setMode('rotate')">
              转
            </button>
            <button type="button" :class="{ active: mode === 'scale' }" @click="setMode('scale')">
              缩
            </button>
          </div>
          <label class="check">
            <input type="checkbox" :checked="faceUp" @change="onFaceUp" />
            正面朝上
          </label>
        </div>

        <div class="block bend">
          <span class="label">翘曲 · {{ selected === 0 ? '左' : '右' }}</span>
          <div class="bend-radios">
            <label v-for="m in bendModes" :key="m.id" class="bend-radio">
              <input
                type="radio"
                name="bend-mode"
                :value="m.id"
                :checked="bendState.mode === m.id"
                @change="onBendMode(m.id)"
              />
              {{ m.label }}
            </label>
          </div>

          <div class="ring-row">
            <EdgeRingSlider
              label="基点"
              :model-value="bendState.hingeT"
              @update:model-value="onHingeTUpdate"
              @dragstart="onBendPointerDown"
              @dragend="onBendPointerUp"
            />
            <EdgeRingSlider
              label="翘起"
              :model-value="bendState.tipT"
              @update:model-value="onTipTUpdate"
              @dragstart="onBendPointerDown"
              @dragend="onBendPointerUp"
            />
          </div>

          <div class="bend-row">
            <span>幅度</span>
            <input
              type="range"
              :min="-bendAmountMax"
              :max="bendAmountMax"
              step="0.01"
              :value="bendState.amount || 0"
              @pointerdown="onBendPointerDown"
              @pointerup="onBendPointerUp"
              @input="onBendAmountInput"
              @change="onBendAmountChange"
            />
            <strong>{{ Number(bendState.amount || 0).toFixed(2) }}</strong>
          </div>
          <div class="row">
            <button type="button" @click="invertBendAmount">取反</button>
            <button type="button" class="ghost-inline" @click="resetBendControls">清零</button>
          </div>
        </div>

        <div class="block nums">
          <span class="label">数值</span>
          <label>tilt <input v-model.number="tiltDeg" type="number" step="0.5" @change="pushNumbers" /></label>
          <label>yaw <input v-model.number="yawDeg" type="number" step="0.5" @change="pushNumbers" /></label>
          <label>roll <input v-model.number="rollDeg" type="number" step="0.5" @change="pushNumbers" /></label>
          <label>scale <input v-model.number="scale" type="number" step="0.01" @change="pushNumbers" /></label>
          <label>x <input v-model.number="posX" type="number" step="0.001" @change="pushNumbers" /></label>
          <label>y <input v-model.number="posY" type="number" step="0.001" @change="pushNumbers" /></label>
          <label>z <input v-model.number="posZ" type="number" step="0.001" @change="pushNumbers" /></label>
        </div>

        <div class="block">
          <span class="label">JSON</span>
          <div class="row">
            <button type="button" @click="fillImportFromCurrent">填入</button>
            <button type="button" @click="pasteImportJson">粘贴</button>
            <button type="button" class="primary" @click="applyImportJson">应用</button>
          </div>
          <textarea
            v-model="importText"
            rows="8"
            spellcheck="false"
            placeholder="粘贴姿态 JSON 后点「应用」"
          />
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
  color: #f2ebe0;
  overflow: hidden;
}

.bar {
  position: absolute;
  z-index: 3;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  background: linear-gradient(to bottom, rgba(7, 9, 11, 0.92), rgba(7, 9, 11, 0.35));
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
  font-size: 15px;
}

.titles span {
  font-size: 12px;
  color: #b7aa98;
}

.bar-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.more-sheet {
  position: absolute;
  top: calc(100% - 4px);
  right: 14px;
  z-index: 4;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-width: min(360px, calc(100vw - 28px));
  padding: 8px;
  border: 1px solid rgba(255, 231, 160, 0.22);
  border-radius: 10px;
  background: rgba(12, 14, 16, 0.94);
  pointer-events: auto;
}

.short {
  display: none;
}

.viewport {
  position: absolute;
  inset: 0;
}

.panel {
  position: absolute;
  z-index: 3;
  top: 64px;
  right: 12px;
  bottom: 12px;
  width: min(340px, calc(100vw - 24px));
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid rgba(255, 231, 160, 0.18);
  border-radius: 12px;
  background: rgba(12, 14, 16, 0.88);
  backdrop-filter: blur(8px);
}

.panel.collapsed {
  bottom: auto;
  width: auto;
  min-width: 88px;
  padding: 6px 8px;
  overflow: visible;
}

.panel-right {
  right: 12px;
}

.panel-left {
  right: auto;
  left: 12px;
  width: min(280px, calc(100vw - 24px));
  bottom: auto;
  max-height: calc(100dvh - 76px);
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
  border-radius: 0;
  background: transparent;
  color: #ffe7a0;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.panel.collapsed .panel-head {
  margin: 0;
}

.panel-head:hover {
  background: transparent;
}

.chev {
  font-size: 11px;
  font-weight: 500;
  color: #b7aa98;
}

.panel-body {
  display: flex;
  flex-direction: column;
}

.anim-nums label {
  grid-template-columns: 72px 1fr;
}

.note {
  margin: 0 0 12px;
  font-size: 12px;
  color: #ffe7a0;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 14px;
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
  background: rgba(255, 255, 255, 0.04);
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

button:disabled {
  opacity: 0.35;
  cursor: default;
}

button.ghost {
  border-color: transparent;
  background: transparent;
}

.check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.nums label {
  display: grid;
  grid-template-columns: 48px 1fr;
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
  min-height: 180px;
}

.hint {
  margin: 0;
  font-size: 11px;
  color: #9a8f80;
}

.ring-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin: 4px 0 8px;
}

.bend-radios {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 10px;
}

.bend-radio {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #e6dcc8;
  cursor: pointer;
}

.bend-radio input {
  accent-color: #ffe7a0;
}

.row.wrap {
  flex-wrap: wrap;
}

.bend-map {
  margin: 0;
  font-size: 11px;
  letter-spacing: 0.04em;
  color: #cbbba6;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.bend-row {
  display: grid;
  grid-template-columns: 40px 1fr 40px;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  color: #cbbba6;
}

.bend-row input[type='range'] {
  width: 100%;
}

.bend-row strong {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: #ffe7a0;
}

.ghost-inline {
  align-self: flex-start;
  border-color: transparent;
  background: transparent;
  color: #b7aa98;
  padding: 4px 0;
}

/* Phone / narrow: shorter labels, thinner chrome */
@media (max-width: 900px) {
  .full {
    display: none;
  }

  .short {
    display: inline;
  }

  .titles span,
  .desk-only {
    display: none;
  }

  .bar {
    gap: 8px;
    padding: 8px 10px;
  }

  .titles strong {
    font-size: 13px;
  }

  .bar-actions {
    gap: 6px;
  }

  .bar-actions button {
    padding: 6px 8px;
    font-size: 12px;
  }

  button {
    padding: 6px 8px;
    font-size: 12px;
  }

  .panel {
    top: 52px;
    max-height: calc(100dvh - 64px);
  }
}

/* Portrait phone: stack tools at bottom when open */
@media (max-width: 720px) and (orientation: portrait) {
  .panel-left:not(.collapsed) {
    top: auto;
    left: 8px;
    right: auto;
    bottom: 8px;
    width: calc(50vw - 12px);
    max-height: 40vh;
  }

  .panel-right:not(.collapsed) {
    top: auto;
    left: auto;
    right: 8px;
    bottom: 8px;
    width: calc(50vw - 12px);
    max-height: 40vh;
  }

  .panel.collapsed {
    top: auto;
    bottom: 8px;
  }

  .panel-left.collapsed {
    left: 8px;
    right: auto;
  }

  .panel-right.collapsed {
    right: 8px;
    left: auto;
  }
}

/* Landscape phone: side chips / slim drawers, leave canvas clear */
@media (orientation: landscape) and (max-height: 520px) {
  .full {
    display: none;
  }

  .short {
    display: inline;
  }

  .titles span,
  .desk-only {
    display: none;
  }

  .bar {
    gap: 6px;
    padding: 6px 8px;
  }

  .titles strong {
    font-size: 12px;
  }

  .bar-actions button,
  button {
    padding: 5px 7px;
    font-size: 11px;
    border-radius: 6px;
  }

  .more-sheet {
    top: calc(100% - 2px);
    right: 8px;
  }

  .panel {
    top: 44px;
    bottom: 8px;
    max-height: calc(100dvh - 52px);
    border-radius: 10px;
    padding: 8px 10px;
  }

  .panel-left:not(.collapsed) {
    left: 8px;
    width: min(240px, 42vw);
  }

  .panel-right:not(.collapsed) {
    right: 8px;
    width: min(280px, 46vw);
  }

  .panel.collapsed {
    top: 44px;
    bottom: auto;
    width: auto;
    min-width: 72px;
    padding: 4px 6px;
  }

  .panel-left.collapsed {
    left: 8px;
  }

  .panel-right.collapsed {
    right: 8px;
  }

  .panel-head {
    font-size: 12px;
    margin-bottom: 6px;
  }

  .note {
    margin-bottom: 8px;
    font-size: 11px;
  }

  .block {
    margin-bottom: 10px;
    gap: 6px;
  }

  .ring-row {
    transform: scale(0.92);
    transform-origin: top center;
  }

  textarea {
    min-height: 96px;
  }
}
</style>
