<script setup>
import { computed, onUnmounted, ref } from 'vue'
import { EDGE_CORNER_T, edgeTToNearestCorner, wrapEdgeT } from '../three/cards.js'

const props = defineProps({
  modelValue: { type: Number, default: 0 },
  label: { type: String, default: '' },
})

const emit = defineEmits(['update:modelValue', 'dragstart', 'dragend'])

const SIZE = 132
const CX = SIZE / 2
const CY = SIZE / 2
const R = 46

/** Angle from top, clockwise (rad). t=0(A) → 315° from top-CW. */
function tToAngle(t) {
  return ((7 * Math.PI) / 4 + wrapEdgeT(t) * Math.PI * 2) % (Math.PI * 2)
}

function angleToT(angleFromTopCW) {
  const a = ((angleFromTopCW % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
  return wrapEdgeT((a - (7 * Math.PI) / 4) / (Math.PI * 2))
}

function polar(angleFromTopCW, radius = R) {
  // SVG: 0 at top, CW → x = sin, y = -cos in y-up; with y-down: y = +cos? 
  // top CW: x = sin(θ), y = -cos(θ) in y-up. SVG y-down: x = sin(θ), y = -(-cos) wait
  // θ=0 top: x=0, y=-R in y-up → SVG y = CY - R
  const x = CX + Math.sin(angleFromTopCW) * radius
  const y = CY - Math.cos(angleFromTopCW) * radius
  return { x, y }
}

const corners = ['A', 'B', 'C', 'D'].map((letter) => {
  const t = EDGE_CORNER_T[letter]
  const p = polar(tToAngle(t), R)
  const label = polar(tToAngle(t), R + 16)
  return { letter, t, ...p, lx: label.x, ly: label.y }
})

const knob = computed(() => polar(tToAngle(props.modelValue), R))
const nearest = computed(() => edgeTToNearestCorner(props.modelValue))
const readout = computed(() => `${nearest.value} · ${wrapEdgeT(props.modelValue).toFixed(3)}`)

const svgRef = ref(null)
let dragging = false

function clientToT(clientX, clientY) {
  const el = svgRef.value
  if (!el) return props.modelValue
  const rect = el.getBoundingClientRect()
  const x = ((clientX - rect.left) / rect.width) * SIZE - CX
  const y = ((clientY - rect.top) / rect.height) * SIZE - CY
  // atan2(x, -y): 0 at top, CW positive when y is SVG-down... 
  // Vector from center: (x, y) in SVG. Top is (0,-R). angle from top CW:
  // angle = atan2(x, -y) gives 0 at top, positive toward right (CW in screen if y down? 
  // At top (0,-1): atan2(0,1)=0. At right (1,0): atan2(1,0)=π/2. Yes CW from top.
  const angle = Math.atan2(x, -y)
  return angleToT(angle)
}

function onPointerDown(event) {
  event.preventDefault()
  dragging = true
  emit('dragstart')
  event.currentTarget.setPointerCapture?.(event.pointerId)
  const t = clientToT(event.clientX, event.clientY)
  emit('update:modelValue', t)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
}

function onPointerMove(event) {
  if (!dragging) return
  emit('update:modelValue', clientToT(event.clientX, event.clientY))
}

function onPointerUp() {
  if (!dragging) return
  dragging = false
  emit('dragend')
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
}

function snapCorner(letter) {
  emit('dragstart')
  emit('update:modelValue', EDGE_CORNER_T[letter])
  emit('dragend')
}

onUnmounted(() => {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
})
</script>

<template>
  <div class="ring">
    <div v-if="label" class="ring-label">{{ label }}</div>
    <svg
      ref="svgRef"
      class="ring-svg"
      :viewBox="`0 0 ${SIZE} ${SIZE}`"
      width="132"
      height="132"
      @pointerdown="onPointerDown"
    >
      <circle class="track" :cx="CX" :cy="CY" :r="R" />
      <!-- card-shaped hint -->
      <rect
        class="card-hint"
        :x="CX - 18"
        :y="CY - 26"
        width="36"
        height="52"
        rx="4"
      />
      <g v-for="c in corners" :key="c.letter">
        <circle class="corner-dot" :cx="c.x" :cy="c.y" r="3.5" @pointerdown.stop="snapCorner(c.letter)" />
        <text
          class="corner-letter"
          :x="c.lx"
          :y="c.ly"
          @pointerdown.stop="snapCorner(c.letter)"
        >
          {{ c.letter }}
        </text>
      </g>
      <line class="spoke" :x1="CX" :y1="CY" :x2="knob.x" :y2="knob.y" />
      <circle class="knob" :cx="knob.x" :cy="knob.y" r="8" />
    </svg>
    <div class="ring-readout">{{ readout }}</div>
  </div>
</template>

<style scoped>
.ring {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.ring-label {
  font-size: 11px;
  color: #cbbba6;
}

.ring-svg {
  display: block;
  touch-action: none;
  cursor: grab;
  user-select: none;
}

.ring-svg:active {
  cursor: grabbing;
}

.track {
  fill: none;
  stroke: rgba(255, 231, 160, 0.35);
  stroke-width: 3;
}

.card-hint {
  fill: rgba(255, 231, 160, 0.06);
  stroke: rgba(255, 231, 160, 0.22);
  stroke-width: 1;
  pointer-events: none;
}

.corner-dot {
  fill: #ffe7a0;
  cursor: pointer;
}

.corner-letter {
  fill: #ffe7a0;
  font-size: 11px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: middle;
  cursor: pointer;
  pointer-events: auto;
}

.spoke {
  stroke: rgba(255, 231, 160, 0.45);
  stroke-width: 1.5;
  pointer-events: none;
}

.knob {
  fill: #1a1510;
  stroke: #ffe7a0;
  stroke-width: 2.5;
  filter: drop-shadow(0 0 4px rgba(255, 231, 160, 0.35));
}

.ring-readout {
  font: 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: #9a8f80;
}
</style>
