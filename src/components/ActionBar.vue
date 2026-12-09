<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatChipValue } from '../../shared/chips.js'
import { unlockSpeech } from '../audio/callouts.js'
import UiButton from './UiButton.vue'

const props = defineProps({
  legal: { type: Object, default: null },
  preAction: { type: Object, default: null },
  canAct: { type: Boolean, default: false },
  turnToken: { type: String, default: '' },
  pot: { type: Number, required: true },
  stack: { type: Number, required: true },
})
const emit = defineEmits(['act'])

const preview = computed(() => props.legal ?? props.preAction ?? {})
const raiseTo = ref(0)
const raisePanelOpen = ref(false)
const raiseTouched = ref(false)
const armedAction = ref('')
const focus = ref(1)
const confirmBlinkOn = ref(false)
const actionPending = ref(false)
let raisePanelTimer = 0
let raiseBlinkTimer = 0
let actionPendingTimer = 0
let lastActionAt = 0
let lastQuickPreset = { id: '', at: 0 }
const ACTION_THROTTLE_MS = 500
const QUICK_PRESET_TAP_MS = 480

function formatRaiseAmount(value) {
  const amount = Math.max(0, Math.floor(Number(value) || 0))
  const compact = (unit, label) => {
    const scaled = amount / unit
    const value = Number.isInteger(scaled) ? scaled : Number(scaled.toFixed(2))
    return `${value}${label}`
  }
  if (amount >= 1000000) return compact(1000000, '百万')
  if (amount >= 10000) return compact(10000, '万')
  if (amount >= 1000) return compact(1000, '千')
  return formatChipValue(amount)
}

const quickRaises = computed(() => {
  if (!preview.value.canRaise) return []
  const call = Math.min(preview.value.toCall ?? 0, props.stack)
  const potAfterCall = Math.max(0, props.pot + call)
  const base = (preview.value.currentBet ?? 0) + call
  return [
    { id: 'allin', label: '全押', amount: preview.value.maxRaiseTo },
    { id: 'pot', label: '底池', amount: base + potAfterCall },
    { id: 'half-pot', label: '1/2 底池', amount: base + Math.round(potAfterCall / 2) },
  ].map((item) => ({
    ...item,
    amount: Math.min(preview.value.maxRaiseTo, Math.max(preview.value.minRaiseTo, item.amount)),
  }))
})

const sliderStep = computed(() =>
  Math.max(1, Math.round(((preview.value.maxRaiseTo ?? 0) - (preview.value.minRaiseTo ?? 0)) / 100)),
)
const raiseIsAllIn = computed(() => raiseTo.value >= (preview.value.maxRaiseTo ?? Infinity))
const callIsAllIn = computed(
  () => !preview.value.canCheck && (preview.value.toCall ?? 0) >= props.stack,
)
const allInOnly = computed(
  () => callIsAllIn.value || (preview.value.canRaise && preview.value.maxRaiseTo <= preview.value.minRaiseTo),
)

const sliderBubbleTop = computed(() => {
  const min = Number(preview.value.minRaiseTo) || 0
  const max = Number(preview.value.maxRaiseTo) || min
  const ratio = max > min ? (raiseTo.value - min) / (max - min) : 0.5
  return `${Math.min(94, Math.max(6, (1 - ratio) * 100))}%`
})

function setRaise(value, touched = true) {
  const min = Number(preview.value.minRaiseTo) || 0
  const max = Number(preview.value.maxRaiseTo) || min
  raiseTo.value = Math.min(max, Math.max(min, Math.round(Number(value) || 0)))
  if (touched) raiseTouched.value = true
}

function presetAmount(id) {
  return quickRaises.value.find((item) => item.id === id)?.amount ?? preview.value.minRaiseTo ?? 0
}

function resetRaisePanelTimer() {
  if (raisePanelTimer) clearTimeout(raisePanelTimer)
  if (raiseBlinkTimer) clearTimeout(raiseBlinkTimer)
  if (!raisePanelOpen.value) return
  raisePanelTimer = setTimeout(() => {
    closeRaisePanel()
    raiseTouched.value = false
    setRaise(preview.value.minRaiseTo, false)
  }, 3000)
  const blinkStartedAt = performance.now()
  const blink = () => {
    if (!raisePanelOpen.value) return
    const elapsed = performance.now() - blinkStartedAt
    if (elapsed >= 3000) {
      confirmBlinkOn.value = false
      raiseBlinkTimer = 0
      return
    }
    confirmBlinkOn.value = !confirmBlinkOn.value
    const progress = elapsed / 3000
    const halfCycleMs = 360 - 310 * progress
    raiseBlinkTimer = setTimeout(blink, halfCycleMs)
  }
  confirmBlinkOn.value = false
  blink()
}

function closeRaisePanel() {
  if (raisePanelTimer) clearTimeout(raisePanelTimer)
  if (raiseBlinkTimer) clearTimeout(raiseBlinkTimer)
  raisePanelTimer = 0
  raiseBlinkTimer = 0
  confirmBlinkOn.value = false
  raisePanelOpen.value = false
}

function choosePreset(id) {
  setRaise(presetAmount(id))
  resetRaisePanelTimer()
}

function activatePreset(id) {
  const now = Date.now()
  const quickConfirm = lastQuickPreset.id === id && now - lastQuickPreset.at <= QUICK_PRESET_TAP_MS
  lastQuickPreset = { id, at: now }
  choosePreset(id)
  if (!quickConfirm) return

  lastQuickPreset = { id: '', at: 0 }
  if (props.canAct) {
    sendAction('raise')
    return
  }
  armedAction.value = 'raise'
  raiseTouched.value = true
  closeRaisePanel()
}

function openRaisePanel() {
  if (!preview.value.canRaise) return
  lastQuickPreset = { id: '', at: 0 }
  setRaise(preview.value.minRaiseTo, false)
  raiseTouched.value = false
  raisePanelOpen.value = true
  resetRaisePanelTimer()
}

watch(
  () => [
    preview.value.minRaiseTo,
    preview.value.maxRaiseTo,
    preview.value.currentBet,
    preview.value.toCall,
    props.pot,
  ],
  () => {
    if (!raiseTouched.value) setRaise(preview.value.minRaiseTo, false)
    else setRaise(raiseTo.value, false)
  },
  { immediate: true },
)
watch(
  () => allInOnly.value,
  (onlyAllIn) => {
    if (onlyAllIn) closeRaisePanel()
  },
)

const actions = computed(() => {
  const toCall = Math.min(preview.value.toCall ?? 0, props.stack)
  const cells = [{ id: 'fold', label: '盖牌', kind: 'fold', className: 'fold' }]
  if (!preview.value.canCheck && (preview.value.toCall ?? 0) > 0) {
    cells.push({
      id: 'call',
      label: `跟注 ${formatRaiseAmount(toCall)}`,
      kind: 'call',
      className: 'call',
    })
  }
  if (preview.value.canCheck) {
    cells.push({ id: 'check', label: '过牌', kind: 'check', className: 'check' })
  }
  if (allInOnly.value) {
    cells.push({
      id: 'raise',
      label: '全下',
      kind: 'allin',
      className: 'allin',
      disabled: false,
    })
  } else {
    cells.push({
      id: 'raise',
      label: raisePanelOpen.value
        ? `确认 ${formatRaiseAmount(raiseTo.value)}`
        : raiseTouched.value || armedAction.value === 'raise'
          ? `加注${formatRaiseAmount(raiseTo.value)}`
          : '加注',
      kind: 'raise',
      className: 'raise',
      disabled: !preview.value.canRaise,
    })
  }
  return cells
})

function setRaiseFromInput(event) {
  setRaise(event.target.value)
  resetRaisePanelTimer()
}

function nudgeRaise(direction) {
  setRaise(raiseTo.value + direction * sliderStep.value)
  resetRaisePanelTimer()
}

function finishSliderAdjustment(event) {
  setRaise(event.target.value)
  resetRaisePanelTimer()
}

function setPreAction(kind, checked) {
  armedAction.value = checked ? kind : ''
  if (checked && props.canAct) triggerArmedAction()
}

function focusedCell() {
  return actions.value[focus.value] ?? null
}

function move(dx) {
  focus.value = (focus.value + dx + actions.value.length) % actions.value.length
}

function sendAction(kind) {
  const now = Date.now()
  if (!props.canAct || actionPending.value || now - lastActionAt < ACTION_THROTTLE_MS) return
  actionPending.value = true
  lastActionAt = now
  if (actionPendingTimer) clearTimeout(actionPendingTimer)
  actionPendingTimer = setTimeout(() => {
    actionPending.value = false
    actionPendingTimer = 0
  }, 1200)
  unlockSpeech()
  armedAction.value = ''
  closeRaisePanel()
  raiseTouched.value = false
  if (kind === 'raise') {
    if (raiseIsAllIn.value) emit('act', { type: 'allin' })
    else emit('act', { type: 'raise', amount: raiseTo.value })
  } else {
    emit('act', { type: kind })
  }
}

function triggerArmedAction() {
  const action = armedAction.value
  if (!props.canAct || !action) return
  const legal = props.legal
  const available =
    action === 'fold' ||
    (action === 'check' && legal?.canCheck) ||
    (action === 'call' && !legal?.canCheck && (legal?.toCall ?? 0) > 0) ||
    (action === 'allin' && (legal?.canRaise || (!legal?.canCheck && (legal?.toCall ?? 0) >= props.stack))) ||
    (action === 'raise' && legal?.canRaise && raiseTo.value >= legal.minRaiseTo && raiseTo.value <= legal.maxRaiseTo)
  if (!available) {
    armedAction.value = ''
    return
  }
  sendAction(action)
}

watch(
  () => props.canAct,
  (active, wasActive) => {
    if (!active) {
      actionPending.value = false
      if (actionPendingTimer) clearTimeout(actionPendingTimer)
      actionPendingTimer = 0
    }
    if (active && !wasActive) triggerArmedAction()
  },
)
watch(
  () => props.turnToken,
  () => {
    if (props.canAct) {
      actionPending.value = false
      if (actionPendingTimer) clearTimeout(actionPendingTimer)
      actionPendingTimer = 0
      triggerArmedAction()
    }
  },
)

function confirmCell(cell) {
  if (!cell || cell.disabled || actionPending.value) return
  if (cell.kind !== 'raise') {
    if (!props.canAct) return
    sendAction(cell.kind)
    return
  }
  if (!raisePanelOpen.value) {
    openRaisePanel()
  } else if (props.canAct) {
    sendAction('raise')
  } else {
    // While waiting for our turn, confirmation stores a raise pre-action.
    // Keep the selected amount visible on the action button until it fires.
    armedAction.value = 'raise'
    raiseTouched.value = true
    closeRaisePanel()
  }
}

function confirm() {
  confirmCell(focusedCell())
}

function onKey(event) {
  const tag = event.target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
  const code = event.code
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if (raisePanelOpen.value && (code === 'ArrowUp' || code === 'ArrowDown')) {
    event.preventDefault()
    nudgeRaise(code === 'ArrowUp' ? 1 : -1)
    return
  }
  if (key === 'a' || key === 'j' || code === 'ArrowLeft') {
    event.preventDefault()
    move(-1)
  } else if (key === 'd' || key === 'l' || code === 'ArrowRight') {
    event.preventDefault()
    move(1)
  } else if (code === 'Space' || key === ' ') {
    event.preventDefault()
    confirm()
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  if (raisePanelTimer) clearTimeout(raisePanelTimer)
  if (raiseBlinkTimer) clearTimeout(raiseBlinkTimer)
  if (actionPendingTimer) clearTimeout(actionPendingTimer)
})
</script>

<template>
  <section
    class="action-bar"
    :class="{ 'is-expanded': raisePanelOpen }"
  >
    <div v-if="raisePanelOpen" class="raise-panel">
      <div class="raise-shortcuts" aria-label="快捷加注额度">
        <UiButton
          v-for="item in quickRaises"
          :key="item.id"
          :class="{ selected: raiseTo === item.amount }"
          @click="activatePreset(item.id)"
        >
          {{ item.label }}
        </UiButton>
        <div class="nudge-buttons" aria-label="微调加注金额">
          <UiButton aria-label="增加加注金额" @click="nudgeRaise(1)">＋</UiButton>
          <UiButton aria-label="减少加注金额" @click="nudgeRaise(-1)">−</UiButton>
        </div>
      </div>
      <div class="raise-control">
        <div class="stack-display">剩余筹码 {{ formatChipValue(stack) }}</div>
        <div class="slider-wrap">
          <div class="slider-bubble" :style="{ top: sliderBubbleTop }">
            {{ formatChipValue(raiseTo) }}
          </div>
          <input
            class="raise-slider"
            type="range"
            :min="preview.minRaiseTo"
            :max="preview.maxRaiseTo"
            :step="sliderStep"
            :value="raiseTo"
            aria-label="拖动选择加注金额"
            @input="setRaiseFromInput"
            @change="finishSliderAdjustment"
          />
        </div>
        <div class="min-raise-display">最低加注 {{ formatChipValue(preview.minRaiseTo) }}</div>
      </div>
    </div>

    <div class="actions-row">
      <div v-for="(cell, col) in actions" :key="cell.id" class="action-choice">
        <div class="action-choice-row" :class="{ 'has-preselect': !canAct }">
          <label
            v-if="!canAct"
            class="preselect"
            :class="`preselect-${cell.className}`"
            :title="`预选${cell.label}`"
          >
            <input
              type="checkbox"
              name="dzpk-pre-action"
              :checked="armedAction === cell.kind"
              :aria-label="`预选${cell.label}`"
              @change="setPreAction(cell.kind, $event.target.checked)"
            />
          </label>
          <UiButton
            :class="[cell.className, { focused: focus === col, 'is-armed': armedAction === cell.kind, 'is-confirming': cell.kind === 'raise' && raisePanelOpen, 'is-confirming-bright': cell.kind === 'raise' && confirmBlinkOn }]"
            :disabled="actionPending || cell.disabled || (cell.kind !== 'raise' && !canAct)"
            @mouseenter="focus = col"
            @click="focus = col; confirmCell(cell)"
          >
            <span class="action-label">{{ cell.label }}</span>
          </UiButton>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.action-bar {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  width: min(calc(100vw - 16px), 320px);
  max-width: calc(100vw - 16px);
  pointer-events: auto;
}

.actions-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
}

.action-choice {
  display: flex;
  width: auto;
  min-width: 0;
  flex-direction: column;
  align-items: center;
}

.action-choice-row {
  position: relative;
  display: flex;
  width: 100%;
  align-items: center;
}

.action-choice-row > .ui-btn,
.raise-shortcuts .ui-btn,
.nudge-buttons .ui-btn {
  width: 100%;
  height: 38px;
  min-height: 38px;
  padding: 3px 4px;
  border: 1px solid transparent;
  border-radius: 8px;
  background:
    repeating-linear-gradient(45deg, rgba(255, 255, 255, 0.13) 0 1px, transparent 1px 9px),
    repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.09) 0 1px, transparent 1px 9px),
    linear-gradient(180deg, color-mix(in srgb, var(--brand-navy-light) 96%, white) 0%, var(--brand-navy) 52%, color-mix(in srgb, var(--brand-navy-light) 96%, white) 100%),
    linear-gradient(180deg, #fff 0%, #e4e9e5 38%, #9ba69f 72%, #59665e 100%);
  background-clip: padding-box, padding-box, padding-box, border-box;
  background-origin: padding-box, padding-box, padding-box, border-box;
  background-size: 14px 14px, 14px 14px, auto, auto;
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.1;
  white-space: normal;
  overflow-wrap: anywhere;
  box-shadow:
    inset 0 2px 1px rgba(255, 255, 255, 0.25),
    inset 0 -3px 4px rgba(0, 0, 0, 0.72),
    0 4px 0 #07131c,
    0 6px 10px rgba(0, 0, 0, 0.38);
  transition: filter 120ms ease, transform 100ms ease, box-shadow 100ms ease;
}

.action-choice-row > .ui-btn {
  flex: 1;
  width: 100%;
  min-width: 0;
  padding-left: 6px;
  text-align: left;
}

.action-label {
  display: -webkit-box;
  max-width: 100%;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  text-overflow: ellipsis;
}

.action-choice-row.has-preselect > .ui-btn { padding-left: 31px; }

.action-choice-row > .ui-btn:hover:not(.is-disabled),
.raise-shortcuts .ui-btn:hover:not(.is-disabled),
.nudge-buttons .ui-btn:hover:not(.is-disabled) {
  filter: brightness(1.12);
}

.action-choice-row > .ui-btn:active:not(.is-disabled),
.raise-shortcuts .ui-btn:active:not(.is-disabled),
.nudge-buttons .ui-btn:active:not(.is-disabled) {
  transform: translateY(2px);
  box-shadow: inset 0 3px 6px rgba(0, 0, 0, 0.72), 0 1px 0 #07131c;
}

.action-choice-row > .ui-btn.fold,
.action-choice-row > .ui-btn.call,
.action-choice-row > .ui-btn.check,
.action-choice-row > .ui-btn.raise {
  color: #fff;
  border-color: transparent;
}

.action-choice-row > .ui-btn.allin {
  color: #fff;
  border-color: transparent;
}

.action-choice-row > .ui-btn.is-disabled {
  color: #fff;
  border-color: transparent;
  background:
    repeating-linear-gradient(45deg, rgba(0, 0, 0, 0.16) 0 1px, transparent 1px 9px) padding-box,
    repeating-linear-gradient(-45deg, rgba(0, 0, 0, 0.12) 0 1px, transparent 1px 9px) padding-box,
    linear-gradient(180deg, color-mix(in srgb, var(--brand-navy-light) 96%, white) 0%, var(--brand-navy) 52%, color-mix(in srgb, var(--brand-navy-light) 96%, white) 100%) padding-box,
    linear-gradient(180deg, #fff 0%, #e4e9e5 38%, #9ba69f 72%, #59665e 100%) border-box;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04), inset 0 -2px 3px rgba(0, 0, 0, 0.7);
  filter: none;
  opacity: 1;
  cursor: not-allowed;
}

.action-choice-row > .ui-btn.is-armed {
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.85);
}

.action-choice-row > .ui-btn.is-confirming {
  transition: filter 70ms linear, box-shadow 70ms linear;
}

.action-choice-row > .ui-btn.is-confirming-bright {
  filter: brightness(1.8);
  box-shadow: 0 0 14px rgba(112, 187, 224, 0.9), 0 0 25px rgba(41, 115, 157, 0.62);
}

.preselect {
  position: absolute;
  z-index: 5;
  left: 7px;
  top: 50%;
  display: inline-flex;
  flex: none;
  width: 20px;
  height: 20px;
  transform: translateY(-50%);
  cursor: pointer;
  user-select: none;
}

.preselect input {
  appearance: none;
  display: grid;
  place-content: center;
  width: 20px;
  height: 20px;
  margin: 0;
  border: 0;
  border-radius: 4px;
  background: var(--brand-info-surface);
  box-shadow: inset 0 2px 5px rgba(0, 0, 0, 0.72), inset 0 -1px 0 rgba(255, 255, 255, 0.12);
  cursor: pointer;
}

.preselect input::after {
  content: '';
  width: 8px;
  height: 5px;
  border: solid #fff;
  border-width: 0 0 2px 2px;
  opacity: 0;
  transform: rotate(-45deg) translate(1px, -1px);
}

.preselect input:checked {
  background: var(--brand-navy);
}

.preselect input:checked::after {
  opacity: 1;
}

.raise-panel {
  align-self: flex-end;
  display: grid;
  grid-template-columns: 92px 150px;
  align-items: stretch;
  gap: 12px;
  width: 254px;
  animation: raise-panel-open 180ms ease-out both;
}

.raise-shortcuts {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.raise-shortcuts .ui-btn {
  width: 92px;
  height: 34px;
  min-height: 34px;
  padding: 4px 6px;
  font-size: 13px;
  border: 1px solid transparent;
  background:
    repeating-linear-gradient(45deg, rgba(255, 255, 255, 0.13) 0 1px, transparent 1px 9px),
    repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.09) 0 1px, transparent 1px 9px),
    linear-gradient(180deg, color-mix(in srgb, var(--brand-navy-light) 96%, white) 0%, var(--brand-navy) 52%, color-mix(in srgb, var(--brand-navy-light) 96%, white) 100%),
    linear-gradient(180deg, #fff 0%, #e4e9e5 38%, #9ba69f 72%, #59665e 100%);
  background-clip: padding-box, padding-box, padding-box, border-box;
  background-origin: padding-box, padding-box, padding-box, border-box;
  background-size: 14px 14px, 14px 14px, auto, auto;
  color: #fff;
}

.raise-shortcuts .ui-btn.selected {
  border-color: transparent;
  background:
    repeating-linear-gradient(45deg, rgba(255, 255, 255, 0.13) 0 1px, transparent 1px 9px),
    repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.09) 0 1px, transparent 1px 9px),
    linear-gradient(180deg, color-mix(in srgb, var(--brand-navy-light) 78%, white) 0%, var(--brand-navy) 52%, color-mix(in srgb, var(--brand-navy-light) 78%, white) 100%),
    linear-gradient(180deg, #fff 0%, #e4e9e5 38%, #9ba69f 72%, #59665e 100%);
  background-clip: padding-box, padding-box, padding-box, border-box;
  background-origin: padding-box, padding-box, padding-box, border-box;
  background-size: 14px 14px, 14px 14px, auto, auto;
  color: #fff;
}

.raise-control {
  display: flex;
  width: 150px;
  box-sizing: border-box;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 7px 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.54);
  text-align: center;
}

.stack-display,
.min-raise-display {
  color: rgba(255, 255, 255, 0.94);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.nudge-buttons {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 2px;
}

.nudge-buttons .ui-btn {
  width: 92px;
  height: 32px;
  min-height: 32px;
  padding: 0;
  border-radius: 8px;
  border: 1px solid transparent;
  background:
    repeating-linear-gradient(45deg, rgba(255, 255, 255, 0.13) 0 1px, transparent 1px 9px),
    repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.09) 0 1px, transparent 1px 9px),
    linear-gradient(180deg, color-mix(in srgb, var(--brand-navy-light) 96%, white) 0%, var(--brand-navy) 52%, color-mix(in srgb, var(--brand-navy-light) 96%, white) 100%),
    linear-gradient(180deg, #fff 0%, #e4e9e5 38%, #9ba69f 72%, #59665e 100%);
  background-clip: padding-box, padding-box, padding-box, border-box;
  background-origin: padding-box, padding-box, padding-box, border-box;
  background-size: 14px 14px, 14px 14px, auto, auto;
  color: #fff;
  font-size: 18px;
}

.slider-wrap {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 146px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.22);
}

.raise-slider {
  width: 28px;
  height: 138px;
  margin: 0;
  accent-color: var(--gold);
  writing-mode: vertical-lr;
  direction: rtl;
  touch-action: none;
}

.slider-bubble {
  position: absolute;
  z-index: 2;
  left: 50%;
  max-width: 112px;
  padding: 4px 7px;
  border: 1px solid rgba(255, 255, 255, 0.48);
  border-radius: 7px;
  background: rgba(10, 14, 12, 0.94);
  color: #f4e7c3;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
  transform: translate(-50%, -50%);
}

@keyframes raise-panel-open {
  from { opacity: 0; transform: translateY(5px); }
  to { opacity: 1; transform: translateY(0); }
}

@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .action-bar {
    width: min(calc(100vw - 16px), 320px);
    gap: 5px;
  }

  .actions-row {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    width: 100%;
  }

  .action-choice { width: auto; }

  .raise-shortcuts { gap: 5px; }

  .preselect,
  .preselect input {
    flex-basis: 18px;
    width: 18px;
    height: 18px;
  }

  .action-choice-row > .ui-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 38px;
    min-height: 38px;
    padding: 3px 4px;
    border-radius: 8px;
    font-size: 11px;
    line-height: 1.05;
    text-align: center;
  }

  .action-choice-row.has-preselect > .ui-btn { padding-left: 28px; }

  .raise-panel {
    grid-template-columns: 82px 132px;
    gap: 8px;
    width: 222px;
  }

  .raise-shortcuts .ui-btn { width: 82px; height: 32px; min-height: 32px; font-size: 12px; }
  .raise-control { width: 132px; }
  .stack-display, .min-raise-display { font-size: 12px; }
  .slider-wrap { height: 130px; }
  .raise-slider { height: 122px; }
  .nudge-buttons .ui-btn { width: 82px; height: 30px; min-height: 30px; }
}
</style>
