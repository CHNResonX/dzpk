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

function confirmPreset() {
  if (selected.value) emit('pick', selected.value)
}
</script>

<template>
  <div class="picker-backdrop" @click.self="emit('close')">
    <section class="picker" role="dialog" :aria-label="title">
      <header class="picker-head">
        <h2>{{ title }}</h2>
        <button type="button" class="ghost close" @click="emit('close')">取消</button>
      </header>

      <div class="preset-grid">
        <button
          v-for="preset in presets"
          :key="preset.id"
          type="button"
          class="preset"
          :class="{ selected: selected === preset.id, taken: preset.taken }"
          :disabled="preset.taken"
          @click="selected = preset.id"
        >
          <img class="thumb" :src="preset.thumb" :alt="preset.name" loading="lazy" />
          <span class="preset-name">{{ preset.name }}</span>
          <span v-if="preset.taken" class="preset-tag">已被选</span>
        </button>
      </div>

      <footer class="picker-foot">
        <button type="button" class="primary" :disabled="!selected" @click="confirmPreset">就选它</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.picker-backdrop {
  position: absolute;
  z-index: 5;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(4, 6, 8, 0.66);
}

.picker {
  width: min(880px, 100%);
  max-height: calc(100vh - 32px);
  display: grid;
  grid-template-rows: auto 1fr auto;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--bg);
  overflow: hidden;
}

.picker-head {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--line);
}

.picker-head h2 {
  margin: 0;
  font-size: 18px;
}

.close {
  margin-left: auto;
}

.preset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 12px;
  padding: 16px 20px;
  overflow-y: auto;
}

.preset {
  position: relative;
  display: grid;
  gap: 6px;
  padding: 8px 8px 10px;
  border: 2px solid transparent;
  border-radius: 12px;
  background: var(--surface);
  cursor: pointer;
}

.preset.selected {
  border-color: var(--gold);
}

.preset.taken {
  opacity: 0.4;
  cursor: not-allowed;
}

.thumb {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
}

.preset-name {
  font-size: 13px;
  text-align: center;
}

.preset-tag {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  font-size: 11px;
}

.picker-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 20px;
  border-top: 1px solid var(--line);
}
</style>
