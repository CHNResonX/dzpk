<script setup>
import { ref, watch } from 'vue'
import { calloutFor, speakCallout } from '../audio/callouts.js'

const props = defineProps({
  seats: { type: Array, default: () => [] },
  handId: { type: Number, default: 0 },
  mySeat: { type: Number, default: null },
  /** When false, still speak callouts — only hide the FOLD/CHECK gloss popup. */
  showFlash: { type: Boolean, default: true },
})

const flash = ref(null)
const prev = new Map()
let hideTimer = null
let seq = 0

watch(
  () => [props.handId, props.seats.map((s) => `${s.index}:${s.lastAction ?? ''}`).join('|')],
  () => {
    for (const seat of props.seats) {
      if (!seat?.playerId) continue
      const action = seat.lastAction ?? ''
      const was = prev.get(seat.index)
      prev.set(seat.index, { handId: props.handId, action })
      if (!was) continue
      if (was.handId === props.handId && was.action === action) continue
      if (!action) continue
      const callout = calloutFor(action)
      if (!callout) continue
      show(callout, seat.name, seat.index === props.mySeat)
    }
  },
)

function show(callout, name, mine) {
  // My own actions are spoken in the click/space handler so the browser allows audio.
  if (!mine) speakCallout(callout.say)
  if (!props.showFlash) return
  const id = ++seq
  flash.value = { id, ...callout, name }
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    if (flash.value?.id === id) flash.value = null
  }, callout.tone === 'blind' ? 2800 : 3600)
}
</script>

<template>
  <Transition name="callout">
    <div v-if="flash" :key="flash.id" class="callout" :data-tone="flash.tone">
      <p class="word">{{ flash.word }}</p>
      <p class="zh">{{ flash.zh }} · {{ flash.explain }}</p>
      <p class="who">{{ flash.name }}</p>
    </div>
  </Transition>
</template>

<style scoped>
.callout {
  position: absolute;
  z-index: 5;
  /* Sit under the top HUD, clear of the board in the middle of the table. */
  left: 50%;
  top: 72px;
  transform: translateX(-50%);
  display: grid;
  justify-items: center;
  gap: 2px;
  min-width: min(168px, calc(100vw - 48px));
  max-width: min(260px, calc(100vw - 48px));
  padding: 6px 12px 7px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 10px;
  background: rgba(6, 8, 10, 0.82);
  backdrop-filter: blur(10px);
  pointer-events: none;
  text-align: center;
}

.word {
  margin: 0;
  color: #f4e7bc;
  font-family: 'DIN Alternate', 'Avenir Next Condensed', 'Arial Narrow', Impact, sans-serif;
  font-size: clamp(16px, 2.8vw, 22px);
  font-weight: 800;
  letter-spacing: 0.06em;
  line-height: 1;
  text-shadow: 0 0 16px rgba(226, 191, 114, 0.3);
}

.zh {
  margin: 0;
  max-width: 22em;
  color: #f0f2f5;
  font-size: 14px;
  line-height: 1.3;
}

.who {
  margin: 0;
  color: var(--text-dim);
  font-size: 14px;
}

.callout[data-tone='fold'] .word {
  color: #ff9a8a;
  text-shadow: 0 0 14px rgba(255, 120, 100, 0.3);
}

.callout[data-tone='allin'] .word {
  color: #ffd36a;
  letter-spacing: 0.1em;
}

.callout[data-tone='blind'] .word {
  font-size: clamp(14px, 2.4vw, 18px);
  color: #d7dde8;
  text-shadow: none;
}

.callout-enter-active {
  transition: opacity 0.12s ease-out, transform 0.18s ease-out;
}

.callout-leave-active {
  transition: opacity 0.35s ease-in, transform 0.35s ease-in;
}

.callout-enter-from {
  opacity: 0;
  transform: translate(-50%, -8px) scale(0.94);
}

.callout-leave-to {
  opacity: 0;
  transform: translate(-50%, -12px) scale(1.02);
}

@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .callout {
    top: max(56px, calc(env(safe-area-inset-top, 0px) + 48px));
    left: 50%;
    right: auto;
    width: auto;
    min-width: min(160px, calc(100vw - 32px));
    max-width: min(280px, calc(100vw - 32px));
    transform: translateX(-50%);
    padding: 6px 12px 8px;
    border-radius: var(--radius-panel, 14px);
  }

  .word {
    font-size: clamp(16px, 4.2vw, 18px);
  }

  .zh,
  .who {
    font-size: var(--font-min, 14px);
  }

  .callout-enter-from,
  .callout-leave-to {
    transform: translate(-50%, -6px) scale(0.96);
  }
}
</style>
