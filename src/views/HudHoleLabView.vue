<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { SEAT_COUNT } from '../../shared/cards.js'
import { PrefKey, getJson, setJson } from '../prefs.js'
import {
  exportHudHoleOffsetsJSON,
  getAllHudHoleOffsets,
  getHudHoleOffset,
  isMobileHudHoleLayout,
  replaceHudHoleOffsets,
  resetHudHoleOffsets,
  setHudHoleOffset,
} from '../three/hudHoleOffsets.js'
import savedHudHoles from '../three/poseLab/saved-hud-holes.json'
import savedMobileHudHoles from '../three/poseLab/saved-mobile-hud-holes.json'
import { PokerScene } from '../three/PokerScene.js'

const router = useRouter()
const stageEl = ref(null)
const selected = ref(0)
const note = ref('锁定鸟瞰 · 桌面 3D 手牌不动 · 调信息牌上方 HUD 两张牌的位置')
const preview = ref('')
const importText = ref('')

const offsetX = ref(0)
const offsetY = ref(0.14)
const offsetZ = ref(0)

const STEP = 0.02
const seatButtons = Array.from({ length: SEAT_COUNT }, (_, i) => i)

const NAMES = ['1 号', '2 号', '3 号', '4 号', '5 号', '6 号', '7 号', '8 号', '9 号']
const CAST = [
  'strategist-base',
  'net-mending-fisherman-61e18f',
  'apollo-base',
  'lancer-rider-12d854',
]
const SAMPLE_HOLES = [
  ['As', 'Kh'],
  ['Qd', 'Qc'],
  ['Jh', 'Ts'],
  ['9c', '8c'],
  ['Ad', '2d'],
  ['Kd', '7s'],
  ['5h', '5c'],
  ['Ah', 'Jd'],
  ['3s', '2h'],
]

let scene = null
let pushing = false

const selectedLabel = computed(() => `${selected.value + 1} 号座`)

function sceneState() {
  return {
    handId: 1,
    instantCards: true,
    stage: 'preflop',
    button: 4,
    board: [],
    dealOrder: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    mySeat: null,
    hostId: null,
    clockOffset: 0,
    game: {
      smallBlind: 1000,
      bigBlind: 2000,
      plaqueValue: 100000,
      actionSeconds: 30,
      pot: 0,
      pots: [],
      toAct: null,
      lookSeat: null,
      actionDeadline: null,
      actionDurationMs: 30000,
      actionPhase: 'shot',
      lookUntil: null,
      sbSeat: 3,
      bbSeat: 4,
      result: null,
    },
    seats: Array.from({ length: SEAT_COUNT }, (_, index) => ({
      index,
      playerId: `hud-hole-lab-${index}`,
      name: NAMES[index],
      connected: true,
      bot: true,
      avatar: { characterId: CAST[index % CAST.length] },
      stack: 100000,
      plaques: 0,
      timeBank: 60,
      bet: 0,
      inHand: true,
      folded: false,
      allIn: false,
      lastAction: '',
      railRows: 2,
      railSalt: index + 1,
      cards: SAMPLE_HOLES[index],
    })),
  }
}

function syncPanelFromOffsets() {
  const o = getHudHoleOffset(selected.value)
  pushing = true
  offsetX.value = o.x
  offsetY.value = o.y
  offsetZ.value = o.z
  preview.value = exportHudHoleOffsetsJSON()
  pushing = false
}

function persistDraft() {
  setJson(PrefKey.hudHoleLab, {
    seats: getAllHudHoleOffsets(),
  })
}

function applySelected() {
  if (pushing) return
  setHudHoleOffset(selected.value, {
    x: Number(offsetX.value) || 0,
    y: Number(offsetY.value) || 0,
    z: Number(offsetZ.value) || 0,
  })
  persistDraft()
  preview.value = exportHudHoleOffsetsJSON()
  scene?.setHudHoleLabFocus(selected.value)
}

function selectSeat(index) {
  selected.value = index
  syncPanelFromOffsets()
  scene?.setHudHoleLabFocus(index)
  note.value = `正在调 ${index + 1} 号座 HUD 手牌`
}

function nudge(axis, dir) {
  const key = axis === 'x' ? offsetX : axis === 'y' ? offsetY : offsetZ
  key.value = Math.round((Number(key.value) + dir * STEP) * 1000) / 1000
  applySelected()
}

function resetSeat() {
  offsetX.value = 0
  offsetY.value = 0.14
  offsetZ.value = 0
  applySelected()
  note.value = `${selectedLabel.value} 已归默认`
}

function resetAll() {
  resetHudHoleOffsets()
  setJson(PrefKey.hudHoleLab, null)
  syncPanelFromOffsets()
  scene?.setHudHoleLabFocus(selected.value)
  note.value = '已恢复仓库默认'
}

async function copyJson() {
  const text = exportHudHoleOffsetsJSON()
  preview.value = text
  try {
    await navigator.clipboard.writeText(text)
    const file = isMobileHudHoleLayout()
      ? 'src/three/poseLab/saved-mobile-hud-holes.json'
      : 'src/three/poseLab/saved-hud-holes.json'
    note.value = `已复制。覆盖 ${file} 后发给我，或直接贴回聊天。`
  } catch {
    note.value = '复制失败，请选中下方 JSON 手动复制。'
  }
}

function importJson() {
  try {
    const parsed = JSON.parse(importText.value)
    replaceHudHoleOffsets(parsed)
    persistDraft()
    syncPanelFromOffsets()
    scene?.setHudHoleLabFocus(selected.value)
    note.value = '已导入偏移'
  } catch {
    note.value = 'JSON 解析失败'
  }
}

function onKey(event) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const tag = event.target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  if (event.key === '[' || event.key === 'ArrowLeft') {
    event.preventDefault()
    selectSeat((selected.value + SEAT_COUNT - 1) % SEAT_COUNT)
    return
  }
  if (event.key === ']' || event.key === 'ArrowRight') {
    event.preventDefault()
    selectSeat((selected.value + 1) % SEAT_COUNT)
    return
  }
  if (event.key === 'x' || event.key === 'X') {
    event.preventDefault()
    nudge('x', event.shiftKey ? -1 : 1)
  } else if (event.key === 'y' || event.key === 'Y') {
    event.preventDefault()
    nudge('y', event.shiftKey ? -1 : 1)
  } else if (event.key === 'z' || event.key === 'Z') {
    event.preventDefault()
    nudge('z', event.shiftKey ? -1 : 1)
  }
}

watch([offsetX, offsetY, offsetZ], () => {
  if (pushing) return
  applySelected()
})

onMounted(() => {
  // After a paste into saved-hud-holes.json, stale drafts hide mirrored 6–9 —
  // always take the repo file, then re-seed the draft so further tweaks still persist.
  replaceHudHoleOffsets(isMobileHudHoleLayout() ? savedMobileHudHoles : savedHudHoles)
  setJson(PrefKey.hudHoleLab, { seats: getAllHudHoleOffsets() })

  scene = new PokerScene(stageEl.value, { showAllHudHoles: true })
  scene.update(sceneState())
  syncPanelFromOffsets()
  scene.setHudHoleLabFocus(selected.value)
  requestAnimationFrame(() => scene?.resize?.())
  window.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  scene?.setHudHoleLabFocus(null)
  scene?.dispose()
  scene = null
})
</script>

<template>
  <div class="lab">
    <div class="stage-wrap">
      <div ref="stageEl" class="stage" />
      <aside class="tune">
        <p class="tune-title">HUD 手牌位置</p>
        <p class="tune-help">
          鸟瞰锁定。桌面 3D 牌不动；手牌锚在你调过的信息牌上方，这里只调相对间距。椅本地：+X 右 · +Y 上 · +Z 朝桌。[ ] 换座，X/Y/Z 微调（⇧ 反向）。
        </p>

        <div class="seat-grid">
          <button
            v-for="i in seatButtons"
            :key="i"
            type="button"
            :class="{ active: selected === i }"
            @click="selectSeat(i)"
          >
            {{ i + 1 }}
          </button>
        </div>

        <p class="tune-seat">{{ selectedLabel }}</p>

        <label class="field">
          <span>左右 X <em>{{ offsetX.toFixed(3) }}</em></span>
          <div class="nudge">
            <button type="button" @click="nudge('x', -1)">左</button>
            <input v-model.number="offsetX" type="number" step="0.01" />
            <button type="button" @click="nudge('x', 1)">右</button>
          </div>
        </label>

        <label class="field">
          <span>高低 Y <em>{{ offsetY.toFixed(3) }}</em></span>
          <div class="nudge">
            <button type="button" @click="nudge('y', -1)">低</button>
            <input v-model.number="offsetY" type="number" step="0.01" />
            <button type="button" @click="nudge('y', 1)">高</button>
          </div>
        </label>

        <label class="field">
          <span>前后 Z <em>{{ offsetZ.toFixed(3) }}</em></span>
          <div class="nudge">
            <button type="button" @click="nudge('z', -1)">外</button>
            <input v-model.number="offsetZ" type="number" step="0.01" />
            <button type="button" @click="nudge('z', 1)">内</button>
          </div>
        </label>

        <div class="tune-row">
          <button type="button" @click="resetSeat">本座默认</button>
          <button type="button" @click="resetAll">全部恢复</button>
        </div>
        <div class="tune-row">
          <button type="button" @click="router.push({ name: 'lobby' })">大厅</button>
          <button type="button" class="primary" @click="copyJson">复制 JSON</button>
        </div>

        <p v-if="note" class="tune-help">{{ note }}</p>

        <textarea class="preview" :value="preview" readonly rows="8" />
        <textarea
          v-model="importText"
          class="preview"
          rows="4"
          placeholder="粘贴 JSON 导入…"
        />
        <button type="button" @click="importJson">导入 JSON</button>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.lab {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--text);
}

.stage-wrap {
  position: relative;
  flex: 1;
  min-height: 420px;
}

.stage {
  position: absolute;
  inset: 0;
  background: #070b09;
}

.tune {
  position: absolute;
  z-index: 6;
  left: 16px;
  top: 16px;
  width: min(320px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  overflow: auto;
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: color-mix(in srgb, var(--surface) 92%, transparent);
}

.tune-title {
  margin: 0;
  color: var(--gold);
  font-size: 14px;
  font-weight: 700;
}

.tune-help,
.tune-seat {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
}

.tune-seat {
  color: var(--gold);
  font-weight: 700;
}

.seat-grid {
  display: grid;
  grid-template-columns: repeat(9, minmax(0, 1fr));
  gap: 4px;
}

.seat-grid button {
  min-width: 0;
  padding: 4px 0;
  font-size: 12px;
}

.seat-grid button.active,
.tune-row button.primary {
  border-color: var(--gold);
  color: var(--gold);
}

.field {
  display: grid;
  gap: 4px;
  font-size: 12px;
  color: var(--text-dim);
}

.field span em {
  margin-left: 6px;
  color: var(--gold);
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

.nudge {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 4px;
  align-items: center;
}

.nudge input {
  width: 100%;
  min-width: 0;
  padding: 4px 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.35);
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.tune-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.tune-row button,
.tune > button {
  padding: 4px 8px;
}

.preview {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.4);
  color: var(--text-dim);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.35;
  resize: vertical;
}
</style>
