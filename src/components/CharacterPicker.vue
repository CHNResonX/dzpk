<script setup>
import { computed, ref } from 'vue'
import { PRESET_AVATARS, playerThumbUrl } from '../../shared/avatars.js'

const props = defineProps({
  title: { type: String, required: true },
  takenCharacters: { type: Object, default: () => ({}) },
  playerId: { type: String, default: '' },
  currentId: { type: String, default: null },
})
const emit = defineEmits(['pick', 'close'])

const selected = ref(props.currentId && PRESET_AVATARS.some((p) => p.id === props.currentId) ? props.currentId : null)

const presets = computed(() =>
  PRESET_AVATARS.map((preset) => {
    const owner = props.takenCharacters[preset.id]
    return {
      ...preset,
      taken: Boolean(owner) && owner !== props.playerId,
      thumb: playerThumbUrl(preset.id),
    }
  }),
)

function selectPreset(preset) {
  if (preset.taken) return
  selected.value = preset.id
}

function onPresetKey(e, preset) {
  if (preset.taken) return
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    selected.value = preset.id
  }
}

function confirmPreset() {
  if (selected.value) emit('pick', selected.value)
}
</script>

<template>
  <div class="picker-backdrop" @click.self="emit('close')">
    <section class="picker" role="dialog" aria-modal="true" :aria-label="title">
      <header class="picker-head">
        <h2>{{ title }}</h2>
        <button type="button" class="ghost close icon-close" aria-label="关闭角色选择" title="关闭" @click="emit('close')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>

      <div class="preset-grid">
        <div
          v-for="preset in presets"
          :key="preset.id"
          class="preset"
          :class="{ selected: selected === preset.id, taken: preset.taken }"
          role="button"
          :tabindex="preset.taken ? -1 : 0"
          :aria-disabled="preset.taken ? 'true' : 'false'"
          :aria-pressed="selected === preset.id ? 'true' : 'false'"
          @click="selectPreset(preset)"
          @keydown="onPresetKey($event, preset)"
        >
          <div class="thumb-wrap">
            <img class="thumb" :src="preset.thumb" :alt="preset.name" loading="lazy" />
            <span v-if="preset.taken" class="preset-tag">已被选</span>
          </div>
          <span class="preset-name">{{ preset.name }}</span>
        </div>
      </div>

      <footer class="picker-foot">
        <button type="button" class="primary confirm" :disabled="!selected" @click="confirmPreset">
          就选它
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.picker-backdrop {
  position: absolute;
  z-index: 20;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  padding: 16px;
  background: rgba(4, 6, 8, 0.66);
  pointer-events: auto;
  touch-action: none;
}

.picker {
  width: min(720px, 100%);
  max-height: min(88dvh, calc(100% - 8px));
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--bg);
  overflow: hidden;
  pointer-events: auto;
  touch-action: auto;
}

.picker-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--line);
}

.picker-head h2 {
  margin: 0;
  min-width: 0;
  flex: 1;
  font-size: 18px;
  line-height: 1.25;
}

.close {
  flex: none;
  margin-left: auto;
}

.preset-grid {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
  gap: 12px;
  align-content: start;
  padding: 16px;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  touch-action: pan-y;
}

/* Not a <button> — avoids global mobile button min-height / flex centering. */
.preset {
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 10px;
  border: 2px solid transparent;
  border-radius: 12px;
  background: var(--surface);
  color: var(--text);
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.preset:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 2px;
}

.preset.selected {
  border-color: var(--gold);
  background: rgba(212, 175, 55, 0.08);
}

.preset.taken {
  opacity: 0.45;
  cursor: not-allowed;
}

.thumb-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.04);
  flex: none;
}

.thumb {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}

.preset-name {
  display: block;
  flex: none;
  min-height: 1.3em;
  overflow: hidden;
  font-size: 13px;
  line-height: 1.3;
  text-align: center;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.preset-tag {
  position: absolute;
  top: 6px;
  right: 6px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 11px;
  line-height: 1.2;
}

.picker-foot {
  display: flex;
  flex: none;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid var(--line);
}

.confirm {
  min-width: 120px;
}

@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .picker-backdrop {
    padding: 8px;
  }

  .picker {
    width: min(640px, calc(100vw - 16px));
    max-height: calc(100dvh - 16px);
    border-radius: var(--radius-panel, 14px);
  }

  .picker-head {
    gap: 8px;
    padding: 10px 12px;
  }

  .picker-head h2 {
    font-size: 15px;
  }

  .close {
    min-height: 36px;
    padding: 6px 12px;
    border-radius: var(--radius-btn, 12px);
    font-size: 14px;
  }

  .preset-grid {
    grid-template-columns: repeat(auto-fill, minmax(108px, 1fr));
    gap: 10px;
    padding: 12px;
  }

  .preset {
    gap: 6px;
    padding: 8px;
    border-radius: 10px;
  }

  .preset-name {
    font-size: 13px;
  }

  .preset-tag {
    font-size: 10px;
  }

  .picker-foot {
    padding: 10px 12px;
  }

  .confirm {
    min-height: 40px;
    min-width: 96px;
    padding: 8px 14px;
    border-radius: var(--radius-btn, 12px);
    font-size: 14px;
  }
}

@media (orientation: landscape) and (max-height: 520px) {
  .picker-backdrop {
    padding: 6px 10px;
  }

  .picker {
    width: min(760px, calc(100vw - 20px));
    max-height: calc(100dvh - 12px);
  }

  .picker-head {
    padding: 8px 12px;
  }

  .preset-grid {
    grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
    gap: 10px;
    padding: 10px 12px;
  }

  .preset {
    gap: 5px;
    padding: 7px;
  }

  .preset-name {
    font-size: 12px;
  }

  .picker-foot {
    padding: 8px 12px;
  }

  .confirm {
    min-height: 36px;
  }
}
</style>
