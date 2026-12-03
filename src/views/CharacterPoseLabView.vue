<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { usePanelOpen } from '../ui/panelOpen.js'
import { CharacterPoseLab } from '../three/CharacterPoseLab.js'
import { CHARACTER_MODELS, PLAYER_MODELS } from '../three/seatedCharacter.js'
import {
  BONE_AXIS_TITLES,
  SIT_POSE_BONE_GROUPS,
  SIT_POSE_PARAM_HELP,
  boneRadToDeg,
  boneTitle,
  defaultSitPose,
} from '../three/sitPose.js'
import savedSitPose from '../three/poseLab/saved-sit-pose.json'

const router = useRouter()
const host = ref(null)

const compactDefault = (() => {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(max-width: 900px), (orientation: landscape) and (max-height: 520px)').matches
})()
const { open: leftOpen, toggle: toggleLeft } = usePanelOpen('charPose.left', !compactDefault)
const { open: rightOpen, toggle: toggleRight } = usePanelOpen('charPose.right', !compactDefault)

const note = ref('桌外单椅调坐姿/手臂 · 调完点「同步到牌桌玩家」')
const preview = ref('')
const importText = ref('')
const mode = ref('translate')
const editTarget = ref('figure')
const canUndo = ref(false)
const canRedo = ref(false)
const helpOpen = ref(true)

const modelId = ref(PLAYER_MODELS[0]?.id ?? CHARACTER_MODELS[0].id)
const chairScale = ref(1.12)
const figureX = ref(0)
const figureY = ref(0)
const figureZ = ref(-0.05)
const figureYaw = ref(0)
const figureScale = ref(1.16)
const sitHipY = ref(0.68)
const sitAmount = ref(1)

const models = CHARACTER_MODELS
const boneGroups = SIT_POSE_BONE_GROUPS
const paramHelp = SIT_POSE_PARAM_HELP
const axisTitles = BONE_AXIS_TITLES
const boneList = computed(() => boneGroups.flatMap((g) => g.bones))
const titleOf = boneTitle

function degMapFromPose(pose) {
  const map = {}
  for (const name of boneGroups.flatMap((g) => g.bones)) {
    map[name] = boneRadToDeg(pose.bones?.[name])
  }
  return map
}

/** @type {import('vue').Ref<Record<string, { rx: number, ry: number, rz: number, px?: number, pz?: number }>>} */
const boneDeg = ref(degMapFromPose(defaultSitPose()))

let lab = null
let poll = null
let pushing = false

function syncFromLab() {
  if (!lab || pushing) return
  const p = lab.pose
  modelId.value = p.modelId
  chairScale.value = p.chair?.scale ?? 1.12
  figureX.value = p.figure?.x ?? 0
  figureY.value = p.figure?.y ?? 0
  figureZ.value = p.figure?.z ?? 0
  figureYaw.value = p.figure?.yawDeg ?? 0
  figureScale.value = p.figure?.scale ?? 1.16
  sitHipY.value = p.sitHipY
  sitAmount.value = p.sitAmount
  boneDeg.value = degMapFromPose(p)
  mode.value = lab.mode
  editTarget.value = lab.editTarget
  preview.value = lab.exportJSON()
  canUndo.value = lab.canUndo()
  canRedo.value = lab.canRedo()
}

function pushFigure() {
  if (!lab) return
  pushing = true
  lab.setPose({
    modelId: modelId.value,
    chair: { scale: chairScale.value },
    figure: {
      x: figureX.value,
      y: figureY.value,
      z: figureZ.value,
      yawDeg: figureYaw.value,
      scale: figureScale.value,
    },
    sitHipY: sitHipY.value,
    sitAmount: sitAmount.value,
  })
  pushing = false
  syncFromLab()
}

function pushBone(name) {
  if (!lab) return
  pushing = true
  lab.setBone(name, boneDeg.value[name] || { rx: 0, ry: 0, rz: 0 })
  pushing = false
  syncFromLab()
}

function changeModel(id) {
  modelId.value = id
  pushing = true
  lab?.setPose({ modelId: id }, { rebuild: true })
  pushing = false
  syncFromLab()
}

function setMode(m) {
  mode.value = m
  lab?.setTransformMode(m)
}

function setEditTarget(t) {
  editTarget.value = t
  lab?.selectEditTarget(t)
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

async function copyJson() {
  if (!lab) return
  const text = lab.exportJSON()
  preview.value = text
  try {
    await navigator.clipboard.writeText(text)
    note.value = '已复制 JSON'
  } catch {
    note.value = '复制失败，请手动选中下方文本'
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
  setJson(PrefKey.sitPoseLab, JSON.parse(lab.exportJSON()))
  note.value = '已存到本地'
}

function loadLocal() {
  const data = getJson(PrefKey.sitPoseLab, null) || savedSitPose
  if (!data) {
    note.value = '没有存档'
    return
  }
  lab?.importJSON(data)
  note.value = '已读本地 / 默认存档'
  syncFromLab()
}

function resetAll() {
  lab?.resetDefaults()
  note.value = '已重置默认坐姿'
  syncFromLab()
}

function syncToTable() {
  if (!lab) return
  const pose = lab.syncToTable()
  setJson(PrefKey.sitPoseLab, pose)
  preview.value = JSON.stringify(pose, null, 2)
  note.value = '已同步：座位实验室 / 共用坐姿都会更新。复制 JSON 发给我可写入仓库。'
}

onMounted(() => {
  if (!host.value) return
  lab = new CharacterPoseLab(host.value)
  // Prefer committed pose (both hands mirrored). Stale localStorage often re-raises one arm.
  try {
    lab.loadCommittedDefaults({ recordHistory: false })
    setJson(PrefKey.sitPoseLab, JSON.parse(lab.exportJSON()))
  } catch {
    lab.importJSON(savedSitPose, { recordHistory: false })
    lab.syncToTable()
  }
  syncFromLab()
  importText.value = lab.exportJSON()
  poll = window.setInterval(syncFromLab, 400)
})

onUnmounted(() => {
  clearInterval(poll)
  poll = null
  lab?.dispose()
  lab = null
})
</script>

<template>
  <div class="lab">
    <header class="bar">
      <button type="button" class="ghost" @click="router.push({ name: 'lobby' })">← 大厅</button>
      <div class="titles">
        <strong>角色坐姿实验室</strong>
        <span>桌外单椅 · 调与椅子的位置、坐下幅度、手臂/手</span>
      </div>
      <div class="bar-actions">
        <button type="button" :disabled="!canUndo" @click="undo">撤销</button>
        <button type="button" :disabled="!canRedo" @click="redo">重做</button>
        <button type="button" @click="resetAll">重置</button>
        <button type="button" @click="loadLocal">读本地</button>
        <button type="button" @click="saveLocal">存本地</button>
        <button type="button" class="primary" @click="syncToTable">同步到牌桌玩家</button>
        <button type="button" @click="copyJson">复制 JSON</button>
      </div>
    </header>

    <div ref="host" class="viewport" />

    <aside class="panel panel-left" :class="{ collapsed: !leftOpen }">
      <button type="button" class="panel-head" @click="toggleLeft">
        <span>椅子 / 人物位置</span>
        <span class="chev">{{ leftOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="leftOpen" class="panel-body">
        <p class="hint">{{ note }}</p>

        <div class="row">
          <button
            type="button"
            :class="{ active: editTarget === 'figure' }"
            @click="setEditTarget('figure')"
          >
            调人物
          </button>
          <button
            type="button"
            :class="{ active: editTarget === 'chair' }"
            @click="setEditTarget('chair')"
          >
            调椅子缩放
          </button>
        </div>
        <div class="row">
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

        <div class="block">
          <span class="label">模型</span>
          <div class="row">
            <button
              v-for="m in models"
              :key="m.id"
              type="button"
              :class="{ active: modelId === m.id }"
              @click="changeModel(m.id)"
            >
              {{ m.label }}
            </button>
          </div>
        </div>

        <div class="nums">
          <label title="人物在椅子上左右挪"
            >相对椅子·左右 <input v-model.number="figureX" type="number" step="0.01" @change="pushFigure"
          /></label>
          <label title="整个人相对椅面抬高/压低"
            >相对椅子·坐高 <input v-model.number="figureY" type="number" step="0.01" @change="pushFigure"
          /></label>
          <label title="靠近或远离靠背"
            >相对椅子·前后 <input v-model.number="figureZ" type="number" step="0.01" @change="pushFigure"
          /></label>
          <label title="屁股在椅子上左右拧"
            >相对椅子·转向° <input v-model.number="figureYaw" type="number" step="1" @change="pushFigure"
          /></label>
          <label title="人物整体变大变小"
            >人物缩放 <input v-model.number="figureScale" type="number" step="0.02" @change="pushFigure"
          /></label>
          <label title="扶手椅大小"
            >椅子缩放 <input v-model.number="chairScale" type="number" step="0.02" @change="pushFigure"
          /></label>
          <label title="骨骼坐垫基准高度"
            >髋骨高度 <input v-model.number="sitHipY" type="number" step="0.02" @change="pushFigure"
          /></label>
          <label title="蹲坐深浅：大腿/小腿弯曲 + 髋前倾"
            >坐下幅度 <input v-model.number="sitAmount" type="number" step="0.05" min="0" max="1.5" @change="pushFigure"
          /></label>
        </div>

        <div class="block">
          <button type="button" class="panel-head sub" @click="helpOpen = !helpOpen">
            <span>参数说明</span>
            <span class="chev">{{ helpOpen ? '收起' : '展开' }}</span>
          </button>
          <ul v-if="helpOpen" class="help">
            <li v-for="item in paramHelp" :key="item.title">
              <strong>{{ item.title }}</strong> — {{ item.desc }}
            </li>
            <li v-for="name in boneList" :key="name">
              <strong>{{ titleOf(name) }}</strong> — 俯仰° / 左右转° / 侧倾°
            </li>
          </ul>
        </div>
      </div>
    </aside>

    <aside class="panel panel-right" :class="{ collapsed: !rightOpen }">
      <button type="button" class="panel-head" @click="toggleRight">
        <span>关节 / 手臂 / 手</span>
        <span class="chev">{{ rightOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="rightOpen" class="panel-body">
        <div v-for="group in boneGroups" :key="group.id" class="block">
          <span class="label">{{ group.label }}</span>
          <div v-for="name in group.bones" :key="name" class="bone">
            <div class="bone-name" :title="name">{{ titleOf(name) }}</div>
            <div class="nums bone-nums">
              <label :title="'绕 X 轴旋转'"
                >{{ axisTitles.rx }}
                <input
                  v-model.number="boneDeg[name].rx"
                  type="number"
                  step="1"
                  @change="pushBone(name)"
              /></label>
              <label :title="'绕 Y 轴旋转'"
                >{{ axisTitles.ry }}
                <input
                  v-model.number="boneDeg[name].ry"
                  type="number"
                  step="1"
                  @change="pushBone(name)"
              /></label>
              <label :title="'绕 Z 轴旋转'"
                >{{ axisTitles.rz }}
                <input
                  v-model.number="boneDeg[name].rz"
                  type="number"
                  step="1"
                  @change="pushBone(name)"
              /></label>
              <template v-if="name === 'Hips'">
                <label
                  >{{ axisTitles.px }}
                  <input
                    v-model.number="boneDeg[name].px"
                    type="number"
                    step="0.005"
                    @change="pushBone(name)"
                /></label>
                <label
                  >{{ axisTitles.pz }}
                  <input
                    v-model.number="boneDeg[name].pz"
                    type="number"
                    step="0.005"
                    @change="pushBone(name)"
                /></label>
              </template>
            </div>
          </div>
        </div>

        <div class="block">
          <span class="label">参数 JSON（发给 AI 用）</span>
          <textarea v-model="preview" readonly rows="7" />
          <textarea v-model="importText" rows="3" placeholder="粘贴 JSON 后点应用" />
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
  background: #0a0c10;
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
  background: linear-gradient(180deg, rgba(10, 12, 16, 0.94), rgba(10, 12, 16, 0.5) 70%, transparent);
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
  justify-content: flex-end;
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
  width: min(340px, calc(100vw - 24px));
  max-height: calc(100dvh - 76px);
  overflow: auto;
  padding: 10px 12px 14px;
  border: 1px solid rgba(255, 231, 160, 0.14);
  border-radius: 12px;
  background: rgba(12, 14, 18, 0.9);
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

.panel-head.sub {
  margin-top: 4px;
  color: #cbbba6;
  font-weight: 500;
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

.hint {
  margin: 0;
  font-size: 12px;
  color: #ffe7a0;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.label {
  font-size: 11px;
  letter-spacing: 0.06em;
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

button:disabled {
  opacity: 0.35;
  cursor: default;
}

button.ghost {
  border-color: transparent;
  background: transparent;
}

.nums label {
  display: grid;
  grid-template-columns: 7.5em 1fr;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #cbbba6;
}

.bone-nums {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 6px;
}

.bone-nums label {
  grid-template-columns: 4.2em 1fr;
  font-size: 11px;
}

.bone-name {
  font-size: 12px;
  font-weight: 600;
  color: #ffe7a0;
}

.help strong {
  color: #ffe7a0;
  font-weight: 600;
}

.bone {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255, 231, 160, 0.08);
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
  min-height: 70px;
}

.help {
  margin: 0;
  padding-left: 18px;
  font-size: 11px;
  color: #b7aa98;
}

.help code {
  color: #ffe7a0;
  font-size: 10px;
}
</style>
