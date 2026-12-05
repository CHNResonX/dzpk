<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { PokerScene } from '../three/PokerScene.js'
import {
  SHOWDOWN_SCENARIOS,
  idleShowdownLabState,
  scenarioById,
} from '../showdownLab/scenarios.js'

const router = useRouter()
const stageEl = ref(null)
const scenarioId = ref(SHOWDOWN_SCENARIOS[0].id)
const handId = ref(1)
const note = ref('选一种获胜方式，点「播放」看摊牌展示。')

let scene = null

const scenario = computed(() => scenarioById(scenarioId.value))
const scenarios = SHOWDOWN_SCENARIOS

function pushState(state) {
  if (!scene) return
  scene.update(state)
  requestAnimationFrame(() => scene?.resize?.())
}

function play() {
  if (!scene) return
  const next = scenarioById(scenarioId.value)
  // Idle first so a replay always tears down the previous tour cleanly.
  handId.value += 1
  pushState(idleShowdownLabState(handId.value))
  // Let one frame settle idle teardown before arming showdown payouts + tour.
  handId.value += 1
  const showdownHandId = handId.value
  requestAnimationFrame(() => {
    if (!scene) return
    pushState(next.build(showdownHandId))
    note.value = `正在播放：${next.title}`
  })
}

function select(id) {
  scenarioId.value = id
  note.value = scenarioById(id).blurb
}

onMounted(() => {
  scene = new PokerScene(stageEl.value, {})
  // Shared overview + sequential HUD showdown tour (board → seats → chips).
  pushState(idleShowdownLabState(handId.value))
  requestAnimationFrame(() => scene?.resize?.())
})

onBeforeUnmount(() => {
  scene?.dispose()
  scene = null
})
</script>

<template>
  <div class="lab">
    <div class="stage-wrap">
      <div ref="stageEl" class="stage" />
      <aside class="panel">
        <p class="title">摊牌展示实验室</p>
        <p class="help">
          德州常见收池方式。你列的三种里：弃牌独赢、平分、单人获胜都对；另外补了「踢脚决胜」和「打公共牌平分」——这两种展示差异最大。
        </p>

        <div class="list">
          <button
            v-for="item in scenarios"
            :key="item.id"
            type="button"
            class="scenario"
            :class="{ active: item.id === scenarioId }"
            @click="select(item.id)"
          >
            <span class="scenario-title">{{ item.title }}</span>
            <span class="scenario-blurb">{{ item.blurb }}</span>
          </button>
        </div>

        <div class="row">
          <button type="button" class="primary" @click="play">播放</button>
          <button type="button" @click="router.push({ name: 'lobby' })">大厅</button>
        </div>
        <p class="help">{{ note }}</p>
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

.panel {
  position: absolute;
  z-index: 6;
  left: 16px;
  top: 16px;
  width: min(320px, calc(100vw - 32px));
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  max-height: calc(100% - 32px);
  overflow: auto;
}

.title {
  margin: 0;
  color: var(--gold);
  font-size: 14px;
  font-weight: 700;
}

.help {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.45;
}

.list {
  display: grid;
  gap: 6px;
}

.scenario {
  display: grid;
  gap: 2px;
  text-align: left;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.scenario.active {
  border-color: var(--gold);
  background: color-mix(in srgb, var(--gold) 12%, transparent);
}

.scenario-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text);
}

.scenario-blurb {
  font-size: 11px;
  color: var(--text-dim);
  line-height: 1.35;
}

.row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.row button {
  min-width: 64px;
  padding: 6px 12px;
}

.row button.primary {
  background: var(--gold);
  color: #1a1408;
  border-color: var(--gold);
  font-weight: 700;
}
</style>
