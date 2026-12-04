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

const raiseTo = ref(props.legal.minRaiseTo)
const focus = ref(1)

watch(
  () => [props.legal?.minRaiseTo, props.legal?.maxRaiseTo, props.legal?.currentBet],
  () => {
    raiseTo.value = props.legal.minRaiseTo
  },
)

const callAllIn = computed(() => !props.legal.canCheck && props.legal.toCall >= props.stack)
const raiseIsAllIn = computed(() => raiseTo.value >= props.legal.maxRaiseTo)
const raiseVerb = computed(() => (props.legal.isBet ? '下注' : '加注到'))
const sliderStep = computed(() =>
  Math.max(1, Math.round((props.legal.maxRaiseTo - props.legal.minRaiseTo) / 100)),
)
const canShowRaise = computed(() => props.legal.canRaise && !callAllIn.value)

/** One row: fold / check-call / raise / all-in. */
const actions = computed(() => {
  const cells = [{ id: 'fold', label: '弃牌', kind: 'fold', className: 'fold' }]
  if (props.legal.canCheck) {
    cells.push({ id: 'check', label: '过牌', kind: 'check', className: '' })
  } else if (!callAllIn.value) {
    cells.push({
      id: 'call',
      label: `跟注 ${formatChipValue(props.legal.toCall)}`,
      kind: 'call',
      className: '',
    })
  }
  if (canShowRaise.value) {
    cells.push({
      id: 'raise',
      label: `${raiseVerb.value} ${formatChipValue(raiseTo.value)}`,
      kind: 'raise',
      className: 'primary',
    })
  }
  if (canShowRaise.value || callAllIn.value) {
    cells.push({
      id: 'allin',
      label: `全下 ${formatChipValue(props.legal.maxRaiseTo || props.legal.toCall || props.stack)}`,
      kind: 'allin',
      className: 'allin',
    })
  }
  return cells
})

watch(
  actions,
  (cells) => {
    let col = focus.value
    if (col < 0 || col >= cells.length) {
      const prefer = cells.findIndex((cell) => cell.kind === 'check' || cell.kind === 'call')
      col = prefer >= 0 ? prefer : Math.min(Math.max(0, col), cells.length - 1)
    }
    focus.value = col
  },
  { immediate: true },
)

function setRaise(value) {
  const { minRaiseTo, maxRaiseTo } = props.legal
  raiseTo.value = Math.min(maxRaiseTo, Math.max(minRaiseTo, Math.round(Number(value) || 0)))
}

function focusedCell() {
  return actions.value[focus.value] ?? null
}

function nudgeRaise(direction, coarse) {
  const span = Math.max(0, props.legal.maxRaiseTo - props.legal.minRaiseTo)
  const fine = sliderStep.value
  const coarseStep = Math.max(fine * 5, Math.round(span / 16) || fine)
  setRaise(raiseTo.value + direction * (coarse ? coarseStep : fine))
}

function move(dx) {
  const len = actions.value.length
  if (!len) return
  focus.value = (focus.value + dx + len) % len
}

function confirm() {
  const cell = actions.value[focus.value]
  if (!cell) return
  unlockSpeech()
  if (cell.kind === 'fold') emit('act', { type: 'fold' })
  else if (cell.kind === 'check') emit('act', { type: 'check' })
  else if (cell.kind === 'call') emit('act', { type: 'call' })
  else if (cell.kind === 'allin') emit('act', { type: 'allin' })
  else if (cell.kind === 'raise') {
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

  if (left || right) {
    event.preventDefault()
    move(left ? -1 : 1)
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
    <div class="row">
      <button
        v-for="(cell, col) in actions"
        :key="cell.id"
        type="button"
        :class="[cell.className, { focused: focus === col }]"
        @mouseenter="focus = col"
        @click="focus = col; confirm()"
      >
        {{ cell.label }}
      </button>
      <div v-if="canShowRaise" class="raise-side">
        <input
          class="raise-slider"
          type="range"
          :min="legal.minRaiseTo"
          :max="legal.maxRaiseTo"
          :step="sliderStep"
          :value="raiseTo"
          aria-label="加注额度"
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
  </section>
</template>

<style scoped>
.action-bar {
  width: max-content;
  max-width: min(560px, calc(100vw - 24px));
  padding: 3px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  background: rgba(8, 12, 10, 0.82);
  pointer-events: auto;
}

.row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.row > button {
  min-height: 30px;
  min-width: 64px;
  padding: 4px 12px;
  border-radius: 6px;
  border-color: rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.08);
  font-size: 13px;
  line-height: 1.2;
  white-space: nowrap;
}

.row > button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
}

.raise-side {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: 2px;
  padding-left: 6px;
  border-left: 1px solid rgba(255, 255, 255, 0.12);
}

.raise-slider {
  width: 96px;
  height: 20px;
  margin: 0;
  accent-color: var(--gold);
}

.amount {
  width: 64px;
  height: 28px;
  padding: 0 4px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.08);
  color: #f4e7c3;
  font-size: 12px;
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
}

.fold {
  color: #ff9a8a;
}

.allin {
  color: #ffd27a;
  border-color: rgba(255, 210, 122, 0.4);
}

.row > button.primary,
.row > button.primary:hover:not(:disabled) {
  background: rgba(31, 122, 80, 0.82);
  border-color: transparent;
}

.row > button.primary:hover:not(:disabled) {
  background: #26905f;
}

button.focused {
  border-color: var(--gold);
  box-shadow: 0 0 0 1px rgba(226, 191, 114, 0.35);
  background: rgba(226, 191, 114, 0.16);
}

.row > button.primary.focused {
  background: #26905f;
}

@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .action-bar {
    max-width: min(560px, calc(100vw - 16px));
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
  }

  .row {
    gap: 4px;
  }

  .row > button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 26px;
    min-width: 0;
    padding: 3px 8px;
    border-radius: 8px;
    font-size: 12px;
    line-height: 1;
  }

  .raise-side {
    gap: 4px;
  }

  .raise-slider {
    width: 72px;
    height: 20px;
  }

  .amount {
    width: 50px;
    height: 26px;
    min-height: 26px;
    border-radius: 8px;
    font-size: 12px;
  }
}
</style>
