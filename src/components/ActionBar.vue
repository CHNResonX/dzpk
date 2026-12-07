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
const quickRaises = computed(() => {
  if (!canShowRaise.value) return []
  const call = props.legal.toCall
  const potAfterCall = Math.max(0, props.pot + call)
  const base = props.legal.currentBet + call
  return [
    { id: 'half-pot', label: '半池', amount: base + Math.round(potAfterCall / 2) },
    { id: 'pot', label: '底池', amount: base + potAfterCall },
    { id: 'double-pot', label: '2倍池', amount: base + potAfterCall * 2 },
  ].map((item) => ({
    ...item,
    amount: Math.min(props.legal.maxRaiseTo, Math.max(props.legal.minRaiseTo, item.amount)),
  }))
})
const sliderStep = computed(() =>
  Math.max(1, Math.round((props.legal.maxRaiseTo - props.legal.minRaiseTo) / 100)),
)
const canShowRaise = computed(() => props.legal.canRaise && !callAllIn.value)

/** One row: fold / check-call / raise / all-in. */
const actions = computed(() => {
  const cells = [{ id: 'fold', label: '盖牌', kind: 'fold', className: 'fold' }]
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

function quickRaise(amount) {
  unlockSpeech()
  if (amount >= props.legal.maxRaiseTo) emit('act', { type: 'allin' })
  else emit('act', { type: 'raise', amount })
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
    <div v-if="quickRaises.length" class="quick-raises" aria-label="快捷下注额度">
      <button
        v-for="item in quickRaises"
        :key="item.id"
        type="button"
        @click="quickRaise(item.amount)"
      >
        {{ item.label }} {{ formatChipValue(item.amount) }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.action-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: max-content;
  max-width: min(720px, calc(100vw - 24px));
  padding: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 12px;
  background: rgba(8, 12, 10, 0.82);
  pointer-events: auto;
}

.quick-raises {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.quick-raises button {
  min-height: 32px;
  padding: 6px 10px;
  border: 1px solid rgba(226, 191, 114, 0.28);
  border-radius: 8px;
  background: rgba(226, 191, 114, 0.08);
  color: #f4e7c3;
  font-size: 13px;
  font-weight: 650;
  white-space: nowrap;
}

.quick-raises button:hover {
  background: rgba(226, 191, 114, 0.18);
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.row > button {
  min-height: 44px;
  min-width: 88px;
  padding: 10px 18px;
  border-radius: 10px;
  border-color: rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.08);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
}

.row > button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
}

.raise-side {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: 2px;
  padding-left: 10px;
  border-left: 1px solid rgba(255, 255, 255, 0.12);
}

.raise-slider {
  width: 128px;
  height: 28px;
  margin: 0;
  accent-color: var(--gold);
}

.amount {
  width: 84px;
  height: 40px;
  padding: 0 8px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.08);
  color: #f4e7c3;
  font-size: 15px;
  font-weight: 700;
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
    height: auto;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    box-sizing: border-box;
    overflow: visible;
  }

  .row {
    min-height: 36px;
    gap: 5px;
    align-items: stretch;
  }

  .row > button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    min-height: 0;
    min-width: 64px;
    padding: 0 12px;
    border: 0;
    border-radius: 8px;
    color: #fff;
    font-size: 13px;
    line-height: 1;
    box-sizing: border-box;
    /* Default solid for check / call */
    background: #3a4550;
  }

  .quick-raises {
    flex-wrap: nowrap;
    overflow-x: auto;
    max-width: calc(100vw - 16px);
    scrollbar-width: none;
  }

  .quick-raises::-webkit-scrollbar {
    display: none;
  }

  .quick-raises button {
    flex: 0 0 auto;
    min-height: 30px;
    padding: 0 9px;
    font-size: 12px;
  }

  .row > button:hover:not(:disabled) {
    filter: brightness(1.08);
  }

  .row > button.fold {
    color: #fff;
    background: #c45a4a;
  }

  .row > button.primary,
  .row > button.primary:hover:not(:disabled) {
    background: #1f7a50;
  }

  .row > button.allin {
    color: #1a1408;
    background: #e2bf72;
  }

  .row > button.focused {
    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.85);
  }

  .row > button.primary.focused {
    background: #26905f;
  }

  .raise-side {
    height: 100%;
    gap: 6px;
    align-items: stretch;
    margin-left: 0;
    padding-left: 6px;
    padding-right: 0;
    border-left: 0;
  }

  .raise-slider {
    width: 128px;
    height: auto;
    align-self: center;
  }

  /* Beat global mobile `input { min-height: 44px; padding: 10px … }` so it fits the 36px bar. */
  .raise-side .amount {
    width: 64px;
    height: 100%;
    min-height: 0;
    padding: 0 6px;
    border: 0;
    border-radius: 8px;
    background: #3a4550;
    color: #f4e7c3;
    font-size: 16px;
    line-height: 36px;
    box-sizing: border-box;
  }

  .raise-side .amount:focus {
    box-shadow: 0 0 0 2px var(--gold);
  }
}
</style>
