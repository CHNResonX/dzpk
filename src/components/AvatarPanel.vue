<script setup>
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { ACCESSORIES } from '../../shared/avatars.js'
import { cigaretteProgress } from '../avatars/compose.js'
import { avatarDisplayName, resolveAvatar } from '../avatars/library.js'
import { usePanelOpen } from '../ui/panelOpen.js'
import AvatarPreview from './AvatarPreview.vue'

const props = defineProps({
  avatar: { type: Object, required: true },
  images: { type: Object, required: true },
  clockOffset: { type: Number, default: 0 },
})
const emit = defineEmits(['toggle', 'light', 'stub', 'change'])

const { open, toggle } = usePanelOpen('avatar', true)
const now = shallowRef(Date.now() + props.clockOffset)
const timer = setInterval(() => (now.value = Date.now() + props.clockOffset), 1000)
onBeforeUnmount(() => clearInterval(timer))

const resolved = shallowRef(null)
function resolve() {
  resolved.value = resolveAvatar(props.avatar, props.images, resolve)
}
watch(() => [props.avatar.characterId, props.avatar.imageHash, props.images], resolve, { immediate: true })

const progress = computed(() => cigaretteProgress(props.avatar.cigarette, now.value))
const remaining = computed(() => {
  const { cigarette } = props.avatar
  if (progress.value === null) return ''
  const left = Math.min(cigarette.duration, cigarette.litAt + cigarette.duration - now.value)
  const seconds = Math.max(0, Math.ceil(left / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})
</script>

<template>
  <aside class="avatar-panel" :class="{ collapsed: !open }">
    <button type="button" class="head" @click="toggle">
      角色 <span class="chev">{{ open ? '收起' : '展开' }}</span>
    </button>
    <template v-if="open">
      <div class="body">
        <div class="portrait">
          <AvatarPreview
            v-if="resolved?.base"
            :base="resolved.base"
            :anchors="resolved.anchors"
            :accessories="avatar.accessories"
            :progress="progress"
          />
        </div>
        <div class="controls">
          <p class="who">
            {{ avatarDisplayName(avatar) }}
            <button type="button" class="link" @click="emit('change')">换角色</button>
          </p>
          <div class="toggles">
            <button
              v-for="item in ACCESSORIES"
              :key="item.key"
              type="button"
              :class="{ on: avatar.accessories[item.key] }"
              @click="emit('toggle', item.key, !avatar.accessories[item.key])"
            >
              {{ item.label }}
            </button>
          </div>
          <button v-if="progress === null" type="button" class="smoke" @click="emit('light')">点一根烟</button>
          <button v-else type="button" class="smoke lit" @click="emit('stub')">
            掐灭 · 还能抽 {{ remaining }}
          </button>
        </div>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.avatar-panel {
  position: absolute;
  z-index: 2;
  left: 16px;
  bottom: 20px;
  display: grid;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  backdrop-filter: blur(8px);
}

.avatar-panel.collapsed {
  width: auto;
  padding: 8px 12px;
}

.head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  color: var(--gold);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.chev {
  margin-left: 10px;
  color: var(--text-dim);
  font-weight: 400;
}

.body {
  display: flex;
  gap: 12px;
}

.portrait {
  width: 88px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.04);
}

.controls {
  display: grid;
  align-content: start;
  gap: 8px;
}

.who {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.link {
  padding: 0;
  border: none;
  background: none;
  color: var(--gold);
  font-size: 12px;
  font-weight: 400;
}

.toggles {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
}

.toggles button,
.smoke {
  padding: 5px 10px;
  font-size: 13px;
}

.toggles button.on {
  border-color: var(--gold);
  color: var(--gold);
}

.smoke.lit {
  border-color: #ff7a3d;
  color: #ffb08a;
}

@media (max-width: 720px) {
  .avatar-panel {
    display: none;
  }
}
</style>
