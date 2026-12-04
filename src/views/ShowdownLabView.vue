<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { SEAT_COUNT } from '../../shared/cards.js'
import { PokerScene } from '../three/PokerScene.js'

const router = useRouter()
const stageEl = ref(null)
const focus = ref(0)
const arrived = ref(false)
const shot = ref(null)
const shotText = ref('')
const note = ref('')

const ORDER = [0, 1, 2, 3, 5, 6, 7, 8, 4]
const NAMES = ['1 号', '2 号', '3 号', '4 号', '你', '6 号', '7 号', '8 号', '9 号']
const HOLES = [
  ['Ac', '4d'],
  ['Ad', '5c'],
  ['Ah', '6d'],
  ['Kc', '8d'],
  ['As', 'Qd'],
  ['Qh', '8c'],
  ['Jc', 'Jd'],
  ['Tc', '6h'],
  ['9c', '4h'],
]
const CAST = [
  'strategist-base',
  'net-mending-fisherman-61e18f',
  'apollo-base',
  'lancer-rider-12d854',
]

let scene = null
let timer = 0
const saved = {}

function sceneState() {
  return {
    handId: 1,
    instantCards: true,
    stage: 'showdown',
    button: 4,
    board: ['Kh', '7d', '2c', '9s', '3h'],
    dealOrder: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    mySeat: 4,
    hostId: null,
    clockOffset: 0,
    game: {
      smallBlind: 1000,
      bigBlind: 2000,
      plaqueValue: 100000,
      actionSeconds: 30,
      pot: 17000,
      pots: [{ label: '底池', amount: 17000 }],
      toAct: null,
      lookSeat: null,
      actionDeadline: null,
      actionDurationMs: 30000,
      actionPhase: 'shot',
      lookUntil: null,
      sbSeat: 2,
      bbSeat: 6,
      result: { byFold: false, pots: [] },
    },
    seats: Array.from({ length: SEAT_COUNT }, (_, index) => ({
      index,
      playerId: `showdown-lab-${index}`,
      name: NAMES[index],
      connected: true,
      bot: index !== 4,
      avatar: { characterId: CAST[index % CAST.length] },
      stack: 80000,
      plaques: 0,
      timeBank: 60,
      bet: 0,
      inHand: true,
      folded: false,
      allIn: false,
      lastAction: '',
      railRows: 2,
      railSalt: index + 3,
      cards: HOLES[index],
    })),
  }
}

function remember() {
  if (!scene?.cameraTune || scene.cameraGoal) return
  const shot = scene.describeCameraTune(focus.value)
  if (shot) saved[focus.value] = shot
}

function applyShot(next) {
  if (!next) return
  shot.value = next
  shotText.value = JSON.stringify(next, null, 2)
  saved[focus.value] = next
  arrived.value = true
}

function refresh() {
  const ready = Boolean(scene?.cameraTune && !scene?.cameraGoal && scene?.showdownFocus === focus.value)
  arrived.value = ready
  if (!ready) return
  applyShot(scene.describeCameraTune(focus.value))
}

function nudge(delta) {
  if (!scene) return
  if (!scene.cameraTune) scene.openShowdownTune()
  applyShot(scene.nudgeCameraTune(delta))
}

function go(seat) {
  if (!scene) return
  remember()
  focus.value = seat
  arrived.value = false
  shotText.value = ''
  scene.focusShowdownSeat(seat)
}

function step(dir) {
  const at = ORDER.indexOf(focus.value)
  const next = ORDER[(at + dir + ORDER.length) % ORDER.length]
  go(next)
}

function onKey(event) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  step(event.key === 'ArrowRight' ? 1 : -1)
}

async function copyJson() {
  remember()
  const text = JSON.stringify(saved, null, 2)
  try {
    await navigator.clipboard.writeText(text)
    note.value = '已复制。把这段发我，我按你的角度改镜头。'
  } catch {
    note.value = '复制失败，请选中下面的 JSON。'
    shotText.value = text
  }
}

onMounted(() => {
  scene = new PokerScene(stageEl.value, {})
  scene.showdownDirector = true
  scene.update(sceneState())
  go(ORDER[0])
  requestAnimationFrame(() => scene?.resize?.())
  timer = window.setInterval(refresh, 200)
  window.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.clearInterval(timer)
  scene?.dispose()
  scene = null
})
</script>

<template>
  <div class="lab">
    <div class="stage-wrap">
      <div ref="stageEl" class="stage" />
      <aside class="tune">
        <p class="tune-title">视角调整</p>
        <p class="tune-help">
          {{ arrived ? '拖拽旋转 · 滚轮远近 · 右键平移' : '镜头还在飞，飞完就能拖，按钮现在也能用' }}
        </p>
        <div v-if="shot" class="tune-axes">
          <p><span>前后</span> 眼 {{ shot.eyeOutset }} · 看 {{ shot.lookInset }}</p>
          <p><span>左右</span> 眼 {{ shot.eyeAlong }} · 看 {{ shot.lookAlong }}</p>
          <p><span>上下</span> 眼 {{ shot.eyeY }} · 看 {{ shot.lookY }}</p>
        </div>
        <div class="tune-row">
          <span>前后</span>
          <button type="button" @click="nudge({ eyeOutset: -0.05 })">近</button>
          <button type="button" @click="nudge({ eyeOutset: 0.05 })">远</button>
          <span>左右</span>
          <button type="button" @click="nudge({ eyeAlong: -0.05 })">左</button>
          <button type="button" @click="nudge({ eyeAlong: 0.05 })">右</button>
        </div>
        <div class="tune-row">
          <span>眼睛</span>
          <button type="button" @click="nudge({ eyeY: 0.05 })">高</button>
          <button type="button" @click="nudge({ eyeY: -0.05 })">低</button>
          <span>看点</span>
          <button type="button" @click="nudge({ lookY: 0.05 })">高</button>
          <button type="button" @click="nudge({ lookY: -0.05 })">低</button>
        </div>
        <div class="tune-row">
          <button type="button" @click="router.push({ name: 'lobby' })">大厅</button>
          <button type="button" class="primary" @click="copyJson">复制 JSON</button>
        </div>
        <p v-if="note" class="tune-help">{{ note }}</p>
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
  width: min(300px, calc(100vw - 32px));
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
.tune-axes,
.tune-row {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
}

.tune-axes {
  display: grid;
  gap: 2px;
}

.tune-axes p {
  margin: 0;
}

.tune-axes span,
.tune-row span {
  color: var(--gold);
  font-weight: 700;
}

.tune-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.tune-row button {
  min-width: 32px;
  padding: 4px 8px;
}
</style>
