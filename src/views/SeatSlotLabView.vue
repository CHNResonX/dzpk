<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { usePanelOpen } from '../ui/panelOpen.js'
import { SeatSlotLab, SLOT_ITEMS, SLOT_META } from '../three/SeatSlotLab.js'

const router = useRouter()
const host = ref(null)
const { open: panelOpen, toggle: togglePanel } = usePanelOpen('seatSlotLab.panel', true)

const note = ref('点格子选 1～4 个相连格（可上下、可重复），再点「写入当前物件」')
const preview = ref('')
const importText = ref('')
const seatIndex = ref(4)
const activeItem = ref('hole')
const selectedSlots = ref([])
const assign = ref({})

let lab = null

const gridApron = [
  ['A', 'B', 'C'],
  ['D', 'E', 'F'],
]
const gridFront = [
  ['M', 'N', 'O'],
  ['J', 'K', 'L'],
  ['G', 'H', 'I'],
]

const items = SLOT_ITEMS
const activeLabel = computed(() => items.find((i) => i.id === activeItem.value)?.label || '')

function sync() {
  if (!lab) return
  seatIndex.value = lab.seatIndex
  activeItem.value = lab.activeItem
  selectedSlots.value = [...lab.selectedSlots]
  assign.value = lab.assign
  preview.value = lab.exportJSON()
}

function selectSeat(i) {
  lab?.setSeatIndex(i)
  sync()
}

function selectItem(id) {
  lab?.setActiveItem(id)
  sync()
}

function clickCell(id) {
  lab?.toggleSlot(id)
  sync()
}

function applyAssign() {
  const r = lab?.applySelectionToItem()
  note.value = r?.ok ? `已写入 ${activeLabel.value} → ${lab.selectedSlots.join('+')}` : r?.reason || '失败'
  sync()
}

function resetAll() {
  lab?.reset()
  note.value = '已重置为默认分区'
  sync()
}

function saveLocal() {
  if (!lab) return
  setJson(PrefKey.seatSlotLab, JSON.parse(lab.exportJSON()))
  note.value = '已存本地'
}

function loadLocal() {
  const data = getJson(PrefKey.seatSlotLab, null)
  if (!data || !lab) {
    note.value = '本地没有存档'
    return
  }
  lab.importJSON(data)
  note.value = '已读本地'
  sync()
}

async function copyJson() {
  if (!lab) return
  const text = lab.exportJSON()
  preview.value = text
  try {
    await navigator.clipboard.writeText(text)
    note.value = 'JSON 已复制，发给 AI 覆盖正式布局'
  } catch {
    note.value = '复制失败，请手动复制预览框'
  }
}

function applyImport() {
  if (!lab || !importText.value.trim()) return
  try {
    lab.importJSON(importText.value)
    note.value = '已应用 JSON'
    sync()
  } catch (e) {
    note.value = `JSON 无效：${e.message || e}`
  }
}

function cellClass(id) {
  return {
    active: selectedSlots.value.includes(id),
    used: Object.values(assign.value).some((arr) => arr?.includes?.(id)),
  }
}

function itemSlots(id) {
  return (assign.value[id] || []).join('+') || '—'
}

onMounted(() => {
  lab = new SeatSlotLab(host.value)
  const local = getJson(PrefKey.seatSlotLab, null)
  if (local) {
    try {
      lab.importJSON(local)
    } catch {
      /* keep defaults */
    }
  }
  sync()
})

onUnmounted(() => {
  lab?.dispose()
  lab = null
})
</script>

<template>
  <div class="lab">
    <header class="bar">
      <button type="button" class="ghost" @click="router.push({ name: 'lobby' })">← 大厅</button>
      <div class="titles">
        <strong>座位分区实验室</strong>
        <span>只调 5 号的相对格子 · 九座共用 · 点座位只是换视角</span>
      </div>
      <div class="bar-actions">
        <button type="button" @click="resetAll">重置</button>
        <button type="button" @click="loadLocal">读本地</button>
        <button type="button" @click="saveLocal">存本地</button>
        <button type="button" class="primary" @click="copyJson">复制 JSON</button>
      </div>
    </header>

    <div ref="host" class="viewport" />

    <aside class="panel" :class="{ collapsed: !panelOpen }">
      <button type="button" class="panel-head" @click="togglePanel">
        <span>分区 / 物件</span>
        <span class="chev">{{ panelOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="panelOpen" class="panel-body">
        <p class="hint">
          最多 4 格，左右或上下相连（含跨金线），同一格可再点一次加重，不同物件也能占同一格。
          格子是相对座位的，写在 5 号上会同步到其余座位；上面 1–9 用来换视角看效果。D 钮 =
          Dealer button。D–F 靠自己，A–C 靠金线；G–I 金线外近侧，J–L 更靠底池，M–O 是新增的底池侧行。
        </p>

        <div class="row seats">
          <button
            v-for="i in 9"
            :key="i"
            type="button"
            :class="{ active: seatIndex === i - 1 }"
            @click="selectSeat(i - 1)"
          >
            {{ i }}
          </button>
        </div>

        <p class="label">前方 M–O / J–L / G–I</p>
        <div v-for="(row, ri) in gridFront" :key="'f' + ri" class="grid-row">
          <button
            v-for="id in row"
            :key="id"
            type="button"
            class="cell front"
            :class="cellClass(id)"
            :title="SLOT_META[id].label"
            @click="clickCell(id)"
          >
            {{ id }}
          </button>
        </div>

        <p class="label">围裙 A–F</p>
        <div v-for="(row, ri) in gridApron" :key="'a' + ri" class="grid-row">
          <button
            v-for="id in row"
            :key="id"
            type="button"
            class="cell"
            :class="cellClass(id)"
            :title="SLOT_META[id].label"
            @click="clickCell(id)"
          >
            {{ id }}
          </button>
        </div>

        <p class="note">已选：{{ selectedSlots.join(' + ') || '无' }}</p>

        <p class="label">物件</p>
        <div class="item-list">
          <button
            v-for="it in items"
            :key="it.id"
            type="button"
            :class="{ active: activeItem === it.id }"
            @click="selectItem(it.id)"
          >
            <strong>{{ it.label }}</strong>
            <span>{{ itemSlots(it.id) }}</span>
          </button>
        </div>

        <div class="row">
          <button type="button" class="primary" @click="applyAssign">写入当前物件</button>
        </div>
        <p class="hint">{{ items.find((i) => i.id === activeItem)?.hint }}</p>
        <p class="note">{{ note }}</p>

        <div class="block">
          <span class="label">JSON</span>
          <textarea v-model="preview" readonly rows="7" />
          <textarea v-model="importText" rows="3" placeholder="粘贴 JSON 后应用" />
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
  width: min(340px, calc(100vw - 24px));
  max-height: calc(100dvh - 76px);
  overflow: auto;
  padding: 10px 12px 14px;
  border: 1px solid rgba(255, 231, 160, 0.14);
  border-radius: 12px;
  background: rgba(12, 14, 18, 0.9);
  backdrop-filter: blur(10px);
}
.panel.collapsed {
  width: auto;
  max-height: none;
  padding-bottom: 10px;
}
.panel-head {
  display: flex;
  width: 100%;
  justify-content: space-between;
  border: none;
  background: transparent;
  color: #ffe7a0;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  padding: 4px 2px;
  margin: 0 0 8px;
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
.label {
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #9a8f80;
  margin: 0;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.seats button {
  min-width: 32px;
  padding: 6px 8px;
}
.grid-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.cell {
  padding: 14px 0;
  font-weight: 700;
  font-size: 16px;
}
.cell.front {
  background: rgba(212, 160, 61, 0.08);
}
.cell.active {
  border-color: rgba(255, 231, 160, 0.75);
  background: rgba(255, 224, 138, 0.28);
  color: #ffe7a0;
}
.cell.used:not(.active) {
  box-shadow: inset 0 0 0 1px rgba(120, 180, 255, 0.35);
}
.item-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.item-list button {
  display: flex;
  justify-content: space-between;
  align-items: center;
  text-align: left;
}
.item-list span {
  color: #9a8f80;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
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
.block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid rgba(255, 231, 160, 0.16);
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.35);
  color: #f2ebe0;
  padding: 6px 8px;
  font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  resize: vertical;
}
</style>
