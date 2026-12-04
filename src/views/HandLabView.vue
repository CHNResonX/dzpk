<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  HAND_LAB_GROUPS,
  HAND_LAB_PARAMS,
  STREET_LABEL,
  beatAt,
  buildHandBeats,
  defaultHandLab,
  formatParam,
  normalizeHandLab,
} from '../handLab/model.js'
import { buildLabScene } from '../handLab/sceneState.js'
import { PrefKey, getJson, setJson } from '../prefs.js'
import { PokerScene } from '../three/PokerScene.js'

const router = useRouter()
const params = reactive(normalizeHandLab(getJson(PrefKey.handLab, null)))
const script = ref('street')
const speed = ref(1)
const playing = ref(false)
const cursorMs = ref(0)
const note = ref('正式牌桌。播放后会发牌、咪牌，再跟着正在行动的人看。')
const stageEl = ref(null)
const handId = ref(1)
const snapCards = ref(false)

let scene = null
let raf = 0
let playStart = 0
let originMs = 0

const beats = computed(() => buildHandBeats(params, script.value))
const placed = computed(() => beatAt(beats.value, cursorMs.value))
const beat = computed(() => placed.value.beat)
const streetName = computed(() => STREET_LABEL[beat.value?.street] || '')
const progress = computed(() => {
  const total = placed.value.total || 1
  return Math.min(1, cursorMs.value / total)
})
const groups = computed(() =>
  HAND_LAB_GROUPS.map((group) => ({
    ...group,
    params: HAND_LAB_PARAMS.filter((spec) => spec.group === group.id),
  })),
)

const timeline = computed(() => {
  const total = placed.value.total || 1
  let start = 0
  return beats.value.map((item, index) => {
    const width = (item.ms / total) * 100
    const seg = { ...item, index, start, width }
    start += item.ms
    return seg
  })
})

function stopRaf() {
  cancelAnimationFrame(raf)
  raf = 0
}

function tick(now) {
  const at = originMs + (now - playStart) * speed.value
  const total = placed.value.total
  if (at >= total) {
    cursorMs.value = total
    playing.value = false
    stopRaf()
    return
  }
  cursorMs.value = at
  raf = requestAnimationFrame(tick)
}

function syncScene() {
  if (!scene) return
  scene.update(
    buildLabScene({
      beats: beats.value,
      index: placed.value.index,
      localMs: placed.value.local,
      handId: handId.value,
      instantCards: snapCards.value,
      shotSeconds: params.shotSeconds,
      timeBankSeconds: params.timeBankSeconds,
    }),
  )
}

function play() {
  const total = placed.value.total
  if (!total) return
  if (cursorMs.value >= total - 1) {
    cursorMs.value = 0
    handId.value += 1
  }
  originMs = cursorMs.value
  playStart = performance.now()
  playing.value = true
  stopRaf()
  raf = requestAnimationFrame(tick)
}

function pause() {
  playing.value = false
  stopRaf()
}

function togglePlay() {
  if (playing.value) pause()
  else play()
}

function replay() {
  pause()
  cursorMs.value = 0
  handId.value += 1
  snapCards.value = false
  syncScene()
  play()
}

function seek(ms) {
  pause()
  cursorMs.value = Math.max(0, ms)
  handId.value += 1
  snapCards.value = beat.value?.kind !== 'look'
  syncScene()
  snapCards.value = false
}

function seekRatio(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const ratio = rect.width ? (event.clientX - rect.left) / rect.width : 0
  seek(placed.value.total * Math.min(1, Math.max(0, ratio)))
}

watch(script, () => {
  pause()
  cursorMs.value = 0
  handId.value += 1
  snapCards.value = false
})

watch(speed, () => {
  if (!playing.value) return
  originMs = cursorMs.value
  playStart = performance.now()
})

watch(
  params,
  () => {
    pause()
    const total = buildHandBeats(params, script.value).reduce((sum, item) => sum + item.ms, 0)
    if (cursorMs.value > total) cursorMs.value = 0
  },
  { deep: true },
)

function resetAll() {
  pause()
  Object.assign(params, defaultHandLab())
  cursorMs.value = 0
  note.value = '已回到正式牌桌节奏（saved-hand-pace）'
}

function saveLocal() {
  setJson(PrefKey.handLab, { ...params })
  note.value = '已存本地预览。要上线：复制 JSON 覆盖 saved-hand-pace.json 再部署。'
}

function loadLocal() {
  const data = getJson(PrefKey.handLab, null)
  if (!data) {
    note.value = '本地没有存档'
    return
  }
  pause()
  Object.assign(params, normalizeHandLab(data))
  cursorMs.value = 0
  note.value = '已读本地'
}

async function copyJson() {
  const text = JSON.stringify(params, null, 2)
  try {
    await navigator.clipboard.writeText(text)
    note.value = 'JSON 已复制。要加参数时，把这段一起发过来。'
  } catch {
    note.value = '复制失败，请从预览里手动复制'
  }
}

watch(
  () => [placed.value.index, placed.value.local, handId.value, script.value],
  () => {
    if (snapCards.value) return
    syncScene()
  },
)

onMounted(() => {
  scene = new PokerScene(stageEl.value, {})
  syncScene()
  requestAnimationFrame(() => scene?.resize?.())
})

onBeforeUnmount(() => {
  stopRaf()
  scene?.dispose()
  scene = null
})
</script>

<template>
  <div class="lab">
    <header class="bar">
      <button type="button" class="ghost" @click="router.push({ name: 'lobby' })">← 大厅</button>
      <div class="titles">
        <strong>对局实验室</strong>
        <span>节奏已接正式桌（saved-hand-pace）。播放预览；改完复制 JSON 覆盖仓库文件再部署。</span>
      </div>
      <div class="bar-actions">
        <button type="button" @click="resetAll">重置</button>
        <button type="button" @click="loadLocal">读本地</button>
        <button type="button" @click="saveLocal">存本地</button>
        <button type="button" class="primary" @click="copyJson">复制 JSON</button>
      </div>
    </header>

    <div class="workspace">
      <section class="stage-wrap">
        <div class="status">
          <p class="layer hand">
            <span>整局</span>
            {{ streetName }}
            <em v-if="beat?.layer === 'hand'">{{ beat.title }}</em>
          </p>
          <p class="layer turn">
            <span>玩家</span>
            <template v-if="beat?.kind === 'act'">{{ beat.title }} · {{ beat.detail }}</template>
            <template v-else-if="beat?.kind === 'gap'">换人空隙</template>
            <template v-else>这一步没有人在行动</template>
          </p>
        </div>

        <div ref="stageEl" class="stage-host">
          <p v-if="beat?.kind === 'showdown'" class="pause-banner">即将摊牌</p>
        </div>

        <div class="transport">
          <button type="button" class="primary" @click="togglePlay">{{ playing ? '暂停' : '播放' }}</button>
          <button type="button" @click="replay">重头播</button>
          <div class="modes" role="group" aria-label="样例牌局">
            <button type="button" :class="{ on: script === 'street' }" @click="script = 'street'">普通一手</button>
            <button type="button" :class="{ on: script === 'runout' }" @click="script = 'runout'">全下连发</button>
          </div>
          <div class="modes" role="group" aria-label="预览速度">
            <button type="button" :class="{ on: speed === 1 }" @click="speed = 1">1×</button>
            <button type="button" :class="{ on: speed === 2 }" @click="speed = 2">2×</button>
          </div>
        </div>

        <button type="button" class="timeline" aria-label="时间线" @click="seekRatio">
          <span
            v-for="seg in timeline"
            :key="seg.index"
            class="seg"
            :class="[seg.layer, { current: seg.index === placed.index }]"
            :style="{ width: `${Math.max(seg.width, 0.4)}%` }"
            :title="`${seg.title} ${seg.detail}`"
          />
          <i class="playhead" :style="{ left: `${progress * 100}%` }" />
        </button>
        <p class="now">{{ beat?.title }} · {{ beat?.detail }}</p>
        <p class="note">{{ note }}</p>
      </section>

      <aside class="panel">
        <section v-for="group in groups" :key="group.id" class="group">
          <header>
            <h2>{{ group.title }}</h2>
            <p>{{ group.lead }}</p>
          </header>
          <label v-for="spec in group.params" :key="spec.key" class="field">
            <span class="field-top">
              <span>{{ spec.label }}</span>
              <strong>{{ formatParam(spec, params[spec.key]) }}</strong>
            </span>
            <input
              v-model.number="params[spec.key]"
              type="range"
              :min="spec.min"
              :max="spec.max"
              :step="spec.step"
            />
            <small>{{ spec.hint }}</small>
          </label>
        </section>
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
  background:
    radial-gradient(1200px 500px at 20% -10%, rgba(31, 122, 80, 0.28), transparent 60%),
    var(--bg);
  color: var(--text);
}

.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--line);
}

.titles {
  display: grid;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.titles span,
.note,
.now,
.group p,
.field small {
  color: var(--text-dim);
  font-size: 13px;
}

.bar-actions,
.transport,
.modes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.workspace {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  min-height: 0;
}

.stage-wrap {
  display: grid;
  align-content: start;
  gap: 14px;
  padding: 16px;
}

.status {
  display: grid;
  gap: 8px;
}

.layer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
}

.layer span {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
}

.layer.hand span {
  background: rgba(226, 191, 114, 0.2);
  color: var(--gold);
}

.layer.turn span {
  background: rgba(31, 122, 80, 0.45);
}

.layer em {
  font-style: normal;
  color: var(--gold);
}

.stage-host {
  position: relative;
  height: min(68vh, 760px);
  min-height: 460px;
  overflow: hidden;
  border-radius: 16px;
  background: #070b09;
}

.pause-banner {
  position: absolute;
  left: 50%;
  top: 18%;
  z-index: 3;
  margin: 0;
  padding: 8px 16px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.62);
  color: #f3e6c8;
  font-size: 16px;
  letter-spacing: 0.08em;
  pointer-events: none;
  transform: translateX(-50%);
  white-space: nowrap;
}

.felt {
  position: relative;
  height: min(460px, 58vh);
  border: 10px solid rgba(226, 191, 114, 0.35);
  border-radius: 180px;
  background: radial-gradient(circle at 50% 45%, #1f7a50, #0d3d28 72%);
  box-shadow: inset 0 0 40px rgba(0, 0, 0, 0.28);
}

.board,
.pot {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
}

.board {
  top: 42%;
  display: flex;
  gap: 6px;
}

.card {
  width: 42px;
  height: 58px;
  display: grid;
  place-items: center;
  border: 1px dashed rgba(255, 255, 255, 0.28);
  border-radius: 6px;
  color: transparent;
  font-weight: 700;
}

.card.on {
  border-style: solid;
  background: #f4f1e8;
  color: #1a1a1a;
}

.card.on.red {
  color: #b42318;
}

.pot {
  top: 62%;
  margin: 0;
  color: rgba(255, 255, 255, 0.82);
  font-size: 13px;
}

.seat {
  position: absolute;
  width: 112px;
  display: grid;
  justify-items: center;
  gap: 1px;
  padding: 8px 8px 7px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 12px;
  background: rgba(8, 12, 10, 0.82);
  text-align: center;
}

.seat strong,
.seat span,
.seat em,
.seat small {
  line-height: 1.25;
}

.seat span,
.seat small {
  color: var(--text-dim);
  font-size: 12px;
}

.seat em {
  font-style: normal;
  color: var(--gold);
  font-size: 13px;
}

.seat.acting {
  border-color: #8fd9b0;
  box-shadow: 0 0 0 3px rgba(143, 217, 176, 0.35);
}

.seat.folded {
  opacity: 0.38;
}

.seat-0 { left: 50%; bottom: 6%; transform: translateX(-50%); }
.seat-1 { left: 4%; top: 50%; transform: translateY(-50%); }
.seat-2 { left: 50%; top: 6%; transform: translateX(-50%); }
.seat-3 { right: 4%; top: 50%; transform: translateY(-50%); }

.timeline {
  position: relative;
  display: flex;
  width: 100%;
  height: 28px;
  padding: 0;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
}

.seg {
  height: 100%;
  border-right: 1px solid rgba(0, 0, 0, 0.35);
}

.seg.hand { background: rgba(226, 191, 114, 0.75); }
.seg.turn { background: rgba(31, 122, 80, 0.9); }
.seg.current { outline: 2px solid white; outline-offset: -2px; }

.playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: white;
  pointer-events: none;
}

.modes button.on {
  border-color: var(--gold);
  color: var(--gold);
}

.panel {
  overflow: auto;
  padding: 8px 16px 28px;
  border-left: 1px solid var(--line);
  background: rgba(8, 12, 10, 0.45);
}

.group + .group {
  margin-top: 18px;
}

.group h2 {
  margin: 12px 0 0;
  font-size: 16px;
}

.group p {
  margin: 4px 0 10px;
}

.field {
  display: grid;
  gap: 4px;
  margin: 0 0 12px;
}

.field-top {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 14px;
}

.field input {
  width: 100%;
  accent-color: var(--felt);
}

.now,
.note {
  margin: 0;
}

@media (max-width: 980px) {
  .workspace {
    grid-template-columns: 1fr;
  }

  .panel {
    border-left: 0;
    border-top: 1px solid var(--line);
  }

  .felt {
    height: 420px;
  }

  .seat {
    width: 92px;
  }
}
</style>
