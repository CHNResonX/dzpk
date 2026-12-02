<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { unlockSpeech } from '../audio/callouts.js'

const props = defineProps({
  legal: { type: Object, required: true },
  pot: { type: Number, required: true },
  stack: { type: Number, required: true },
  bet: { type: Number, required: true },
  deadline: { type: Number, default: null },
  clockOffset: { type: Number, default: 0 },
  actionSeconds: { type: Number, default: 30 },
  /** Real length of this turn’s clock (ms); falls back to actionSeconds. */
  actionDurationMs: { type: Number, default: null },
  /** `shot` = normal clock, `bank` = hourglass time bank. */
  actionPhase: { type: String, default: 'shot' },
})
const emit = defineEmits(['act'])

const POT_FRACTIONS = [
  { label: '½池', value: 0.5 },
  { label: '¾池', value: 0.75 },
  { label: '底池', value: 1 },
]

const raiseTo = ref(props.legal.minRaiseTo)
const focus = ref({ row: 1, col: 1 })

watch(
  () => [props.legal.minRaiseTo, props.legal.maxRaiseTo, props.legal.currentBet],
  () => (raiseTo.value = props.legal.minRaiseTo),
)

const callAllIn = computed(() => !props.legal.canCheck && props.legal.toCall >= props.stack)
const raiseIsAllIn = computed(() => raiseTo.value >= props.legal.maxRaiseTo)
const raiseVerb = computed(() => (props.legal.isBet ? '下注' : '加注到'))
const sliderStep = computed(() => Math.max(1, Math.round((props.legal.maxRaiseTo - props.legal.minRaiseTo) / 100)))
const canShowRaise = computed(() => props.legal.canRaise && !callAllIn.value)

/**
 * Selectable grid for WASD / IJKL:
 * row 0 = pot presets (only when raising is available)
 * row 1 = fold / check-call / raise
 */
const grid = computed(() => {
  const rows = []
  if (canShowRaise.value) {
    rows.push([
      ...POT_FRACTIONS.map((f) => ({
        id: `pot-${f.value}`,
        label: f.label,
        kind: 'preset',
        amount: potRaise(f.value),
      })),
      { id: 'pot-all', label: '全下', kind: 'preset-allin' },
    ])
  }
  const actions = [{ id: 'fold', label: '弃牌', en: 'Fold', kind: 'fold', className: 'fold' }]
  if (props.legal.canCheck) {
    actions.push({ id: 'check', label: '过牌', en: 'Check', kind: 'check' })
  } else {
    actions.push({
      id: 'call',
      // Short stack: label says 全下 but this is still a call (shove into toCall), not a raise.
      label: callAllIn.value ? `全下 ${props.legal.toCall}` : `跟注 ${props.legal.toCall}`,
      en: callAllIn.value ? 'All-in' : 'Call',
      kind: 'call',
      className: callAllIn.value ? 'allin' : '',
    })
  }
  if (canShowRaise.value) {
    actions.push({
      id: 'raise',
      label: raiseIsAllIn.value ? `全下 ${props.legal.maxRaiseTo}` : `${raiseVerb.value} ${raiseTo.value}`,
      en: raiseIsAllIn.value ? 'All-in' : props.legal.isBet ? 'Bet' : 'Raise',
      kind: 'raise',
      className: 'primary',
    })
  }
  rows.push(actions)
  return rows
})

watch(
  grid,
  (rows) => {
    const maxRow = rows.length - 1
    let { row, col } = focus.value
    row = Math.min(Math.max(0, row), maxRow)
    // Prefer landing on check/call when the bar first opens.
    if (col < 0 || col >= rows[row].length) {
      const prefer = rows[row].findIndex((cell) => cell.kind === 'check' || cell.kind === 'call')
      col = prefer >= 0 ? prefer : Math.min(col, rows[row].length - 1)
    }
    focus.value = { row, col }
  },
  { immediate: true },
)

function potRaise(fraction) {
  const { currentBet, toCall, minRaiseTo, maxRaiseTo } = props.legal
  const target = currentBet + Math.round(fraction * (props.pot + toCall))
  return Math.min(maxRaiseTo, Math.max(minRaiseTo, target))
}

function setRaise(value) {
  const { minRaiseTo, maxRaiseTo } = props.legal
  raiseTo.value = Math.min(maxRaiseTo, Math.max(minRaiseTo, Math.round(Number(value) || 0)))
}

function isFocused(row, col) {
  return focus.value.row === row && focus.value.col === col
}

function move(dx, dy) {
  const rows = grid.value
  let { row, col } = focus.value
  if (dy) {
    row = (row + dy + rows.length) % rows.length
    col = Math.min(col, rows[row].length - 1)
  }
  if (dx) {
    const len = rows[row].length
    col = (col + dx + len) % len
  }
  focus.value = { row, col }
}

function confirm() {
  const cell = grid.value[focus.value.row]?.[focus.value.col]
  if (!cell) return
  unlockSpeech()
  if (cell.kind === 'fold') emit('act', { type: 'fold' })
  else if (cell.kind === 'check') emit('act', { type: 'check' })
  else if (cell.kind === 'call') emit('act', { type: 'call' })
  else if (cell.kind === 'allin' || cell.kind === 'preset-allin') emit('act', { type: 'allin' })
  else if (cell.kind === 'preset') {
    setRaise(cell.amount)
    emit('act', cell.amount >= props.legal.maxRaiseTo ? { type: 'allin' } : { type: 'raise', amount: cell.amount })
  } else if (cell.kind === 'raise') {
    if (raiseIsAllIn.value) emit('act', { type: 'allin' })
    else emit('act', { type: 'raise', amount: raiseTo.value })
  }
}

function onKey(event) {
  const tag = event.target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return

  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  const code = event.code

  const left = key === 'a' || key === 'j' || code === 'ArrowLeft'
  const right = key === 'd' || key === 'l' || code === 'ArrowRight'
  const up = key === 'w' || key === 'i' || code === 'ArrowUp'
  const down = key === 's' || key === 'k' || code === 'ArrowDown'

  if (left || right || up || down) {
    event.preventDefault()
    move(left ? -1 : right ? 1 : 0, up ? -1 : down ? 1 : 0)
    return
  }
  if (code === 'Space' || key === ' ') {
    event.preventDefault()
    confirm()
  }
}

const now = ref(Date.now())
const ticker = setInterval(() => (now.value = Date.now()), 200)
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  clearInterval(ticker)
})
const secondsLeft = computed(() => {
  if (!props.deadline) return null
  return Math.max(0, (props.deadline - (now.value + props.clockOffset)) / 1000)
})
const turnSeconds = computed(() => {
  if (Number.isFinite(props.actionDurationMs) && props.actionDurationMs > 0) {
    return props.actionDurationMs / 1000
  }
  return Math.max(1, props.actionSeconds || 30)
})
const timeShare = computed(() =>
  secondsLeft.value === null ? 1 : Math.min(1, secondsLeft.value / turnSeconds.value),
)
const usingBank = computed(() => props.actionPhase === 'bank')
</script>

<template>
  <section class="action-bar">
    <div
      class="clock"
      :class="{ urgent: secondsLeft !== null && secondsLeft < 8, bank: usingBank }"
    >
      <span class="clock-fill" :style="{ transform: `scaleX(${timeShare})` }" />
    </div>
    <p class="turn-line">
      轮到你了
      <span v-if="usingBank" class="bank-tag">沙漏</span>
      <span v-if="secondsLeft !== null" class="seconds">{{ Math.ceil(secondsLeft) }}s</span>
      <span class="spacer" />
      <span class="dim">筹码 {{ stack }}<template v-if="bet"> · 已下 {{ bet }}</template></span>
    </p>
    <p class="keys">
      <kbd>WASD</kbd> 或 <kbd>IJKL</kbd> 选择 · <kbd>空格</kbd> 确定
    </p>

    <div v-if="canShowRaise" class="raise">
      <div class="presets">
        <button
          v-for="(cell, col) in grid[0]"
          :key="cell.id"
          type="button"
          :class="{ focused: isFocused(0, col) }"
          @mouseenter="focus = { row: 0, col }"
          @click="focus = { row: 0, col }; confirm()"
        >
          {{ cell.label }}
        </button>
      </div>
      <div class="slider-row">
        <input
          type="range"
          :min="legal.minRaiseTo"
          :max="legal.maxRaiseTo"
          :step="sliderStep"
          :value="raiseTo"
          @input="setRaise($event.target.value)"
        />
        <input
          class="amount"
          type="number"
          :min="legal.minRaiseTo"
          :max="legal.maxRaiseTo"
          :value="raiseTo"
          @change="setRaise($event.target.value)"
        />
      </div>
    </div>

    <div class="buttons">
      <button
        v-for="(cell, col) in grid[grid.length - 1]"
        :key="cell.id"
        type="button"
        :class="[cell.className, { focused: isFocused(grid.length - 1, col) }]"
        @mouseenter="focus = { row: grid.length - 1, col }"
        @click="focus = { row: grid.length - 1, col }; confirm()"
      >
        {{ cell.label }}
        <span v-if="cell.en" class="en">{{ cell.en }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.action-bar {
  display: grid;
  gap: 10px;
  width: 100%;
}

.clock {
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
}

.clock-fill {
  display: block;
  height: 100%;
  background: var(--gold);
  transform-origin: left;
  transition: transform 0.2s linear;
}

.clock.urgent .clock-fill {
  background: var(--danger);
}

.clock.bank .clock-fill {
  background: linear-gradient(90deg, #ffb060, #ff7a30);
}

.bank-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 140, 60, 0.2);
  color: #ffb060;
  font-size: 12px;
}

.turn-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  font-weight: 600;
}

.seconds {
  color: var(--gold);
  font-variant-numeric: tabular-nums;
}

.spacer {
  flex: 1;
}

.dim {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 400;
}

.keys {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  margin: 0;
  color: var(--text-dim);
  font-size: 11px;
}

.keys kbd {
  margin-left: 0;
}

.raise {
  display: grid;
  gap: 8px;
}

.presets {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
}

.presets button {
  padding: 4px 0;
  font-size: 12px;
}

.slider-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.slider-row input[type='range'] {
  flex: 1;
  accent-color: var(--gold);
}

.amount {
  width: 78px;
  padding: 4px 6px;
  font-variant-numeric: tabular-nums;
}

.buttons {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 8px;
}

.fold {
  color: #ff9a8a;
}

.en {
  margin-left: 4px;
  color: var(--text-dim);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

kbd {
  margin-left: 6px;
  padding: 0 5px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 4px;
  color: var(--text-dim);
  font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
}

button.focused {
  border-color: var(--gold);
  box-shadow: 0 0 0 2px rgba(226, 191, 114, 0.35);
  background: rgba(226, 191, 114, 0.12);
}

@media (max-width: 720px) {
  .action-bar {
    gap: 8px;
  }

  .keys {
    display: none;
  }

  .turn-line {
    font-size: 14px;
  }

  .presets button,
  .buttons button {
    min-height: 44px;
    padding: 8px 6px;
    font-size: 14px;
  }

  .en {
    display: block;
    margin: 2px 0 0;
    font-size: 10px;
  }

  .amount {
    width: 64px;
  }
}
</style>
