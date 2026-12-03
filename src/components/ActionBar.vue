<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatChipValue } from '../../shared/chips.js'
import { unlockSpeech } from '../audio/callouts.js'

const props = defineProps({
  legal: { type: Object, required: true },
  pot: { type: Number, required: true },
  stack: { type: Number, required: true },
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
  () => [props.legal?.foldOnly, props.legal?.minRaiseTo, props.legal?.maxRaiseTo, props.legal?.currentBet],
  () => {
    if (props.legal?.foldOnly) return
    raiseTo.value = props.legal.minRaiseTo
  },
)

const foldOnly = computed(() => Boolean(props.legal?.foldOnly))
const callAllIn = computed(
  () => !foldOnly.value && !props.legal.canCheck && props.legal.toCall >= props.stack,
)
const raiseIsAllIn = computed(() => !foldOnly.value && raiseTo.value >= props.legal.maxRaiseTo)
const raiseVerb = computed(() => (props.legal.isBet ? '下注' : '加注到'))
const sliderStep = computed(() =>
  foldOnly.value
    ? 1
    : Math.max(1, Math.round((props.legal.maxRaiseTo - props.legal.minRaiseTo) / 100)),
)
const canShowRaise = computed(() => !foldOnly.value && props.legal.canRaise && !callAllIn.value)
const potOddsLabel = computed(() => {
  if (foldOnly.value) return ''
  const call = Math.max(0, Number(props.legal.toCall) || 0)
  if (call <= 0) return ''
  const pot = Math.max(0, Number(props.pot) || 0)
  const pct = Math.round((call / (pot + call)) * 100)
  return Number.isFinite(pct) ? `${pct}%` : ''
})
const metaBits = computed(() => {
  if (foldOnly.value) return ['未轮到你也可弃牌']
  const bits = []
  if (props.legal.canCheck) bits.push('可过牌')
  else bits.push(`跟注 ${formatChipValue(props.legal.toCall)}`)
  if (canShowRaise.value) {
    bits.push(`最小${props.legal.isBet ? '下注' : '加注'} ${formatChipValue(props.legal.minRaiseTo)}`)
  }
  if (potOddsLabel.value) bits.push(`底池赔率 ${potOddsLabel.value}`)
  bits.push(`筹码 ${formatChipValue(props.stack)}`)
  return bits
})

/**
 * Selectable grid for WASD / IJKL:
 * row 0 = pot presets (only when raising is available)
 * row 1 = fold / check-call / raise
 */
const grid = computed(() => {
  if (foldOnly.value) {
    return [[{ id: 'fold', label: '弃牌', en: 'Fold', kind: 'fold', className: 'fold' }]]
  }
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
      label: callAllIn.value
        ? `全下 ${formatChipValue(props.legal.toCall)}`
        : `跟注 ${formatChipValue(props.legal.toCall)}`,
      en: callAllIn.value ? 'All-in' : 'Call',
      kind: 'call',
      className: callAllIn.value ? 'allin' : '',
    })
  }
  if (canShowRaise.value) {
    actions.push({
      id: 'raise',
      label: raiseIsAllIn.value
        ? `全下 ${formatChipValue(props.legal.maxRaiseTo)}`
        : `${raiseVerb.value} ${formatChipValue(raiseTo.value)}`,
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

function focusedCell() {
  return grid.value[focus.value.row]?.[focus.value.col] ?? null
}

/** Arrow keys size the raise while 跟注 / 加注 is the selected action. */
function nudgeRaise(direction, coarse) {
  const span = Math.max(0, props.legal.maxRaiseTo - props.legal.minRaiseTo)
  const fine = sliderStep.value
  const coarseStep = Math.max(fine * 5, Math.round(span / 16) || fine)
  setRaise(raiseTo.value + direction * (coarse ? coarseStep : fine))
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
  if (event.metaKey || event.ctrlKey || event.altKey) return

  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  const code = event.code
  const kind = focusedCell()?.kind
  const sizing = canShowRaise.value && (kind === 'call' || kind === 'raise')
  const arrow =
    code === 'ArrowLeft' || code === 'ArrowRight' || code === 'ArrowUp' || code === 'ArrowDown'

  if (arrow && sizing) {
    event.preventDefault()
    const direction = code === 'ArrowRight' || code === 'ArrowUp' ? 1 : -1
    const coarse = code === 'ArrowUp' || code === 'ArrowDown'
    nudgeRaise(direction, coarse)
    return
  }

  if (event.repeat) return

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

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <section class="action-bar">
    <p class="action-meta" aria-label="行动信息">
      <span v-for="(bit, i) in metaBits" :key="i">{{ bit }}</span>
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
      </button>
    </div>
  </section>
</template>

<style scoped>
.action-bar {
  display: grid;
  gap: 8px;
  width: max-content;
  max-width: min(640px, calc(100vw - 24px));
  padding: 10px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 18px;
  background: rgba(8, 12, 10, 0.38);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(18px) saturate(1.25);
  -webkit-backdrop-filter: blur(18px) saturate(1.25);
  pointer-events: auto;
}

.action-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin: 0;
  padding: 0 2px;
  color: rgba(244, 231, 195, 0.78);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}

.action-meta span:not(:last-child)::after {
  content: none;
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

.presets button,
.buttons button {
  min-height: 40px;
  border-color: rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.presets button:hover:not(:disabled),
.buttons button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.18);
}

.presets button {
  padding: 6px 0;
  font-size: 13px;
}

.slider-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.slider-row input[type='range'] {
  flex: 1;
  height: 6px;
  accent-color: var(--gold);
}

.amount {
  width: 92px;
  height: 36px;
  padding: 0 8px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.08);
  color: #f4e7c3;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: center;
  outline: none;
  -moz-appearance: textfield;
  appearance: textfield;
}

.amount::-webkit-outer-spin-button,
.amount::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.amount:focus {
  border-color: var(--gold);
  box-shadow: 0 0 0 2px rgba(226, 191, 114, 0.28);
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

.buttons button.primary,
.buttons button.primary:hover:not(:disabled) {
  background: rgba(31, 122, 80, 0.82);
  border-color: transparent;
}

.buttons button.primary:hover:not(:disabled) {
  background: #26905f;
}

button.focused {
  border-color: var(--gold);
  box-shadow: 0 0 0 2px rgba(226, 191, 114, 0.35);
  background: rgba(226, 191, 114, 0.16);
}

.buttons button.primary.focused {
  background: #26905f;
}

@media (max-width: 720px) {
  .presets button,
  .buttons button {
    min-height: 40px;
    padding: 8px 6px;
    font-size: 14px;
  }

  .amount {
    width: 80px;
  }
}

@media (orientation: landscape) and (max-height: 600px) {
  .action-bar {
    gap: 4px;
  }

  .presets {
    gap: 4px;
  }

  .presets button,
  .buttons button {
    min-height: 36px;
    padding: 6px 4px;
    font-size: 13px;
  }

  .raise {
    gap: 6px;
  }

  .amount {
    width: 72px;
    height: 32px;
    font-size: 13px;
  }
}
</style>
