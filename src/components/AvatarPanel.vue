<script setup>
import { avatarDisplayName, playerThumbUrl } from '../../shared/avatars.js'
import { usePanelOpen } from '../ui/panelOpen.js'

const props = defineProps({
  avatar: { type: Object, required: true },
})
defineEmits(['change'])

const compactDefault = (() => {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(
    '(max-width: 720px), (orientation: landscape) and (max-height: 600px), (hover: none) and (max-width: 1100px)',
  ).matches
})()
const { open, toggle } = usePanelOpen('avatar', !compactDefault)

const thumb = () => (props.avatar?.characterId ? playerThumbUrl(props.avatar.characterId) : '')
</script>

<template>
  <aside class="avatar-panel" :class="{ collapsed: !open }">
    <button type="button" class="head" @click="toggle">
      角色 <span class="chev">{{ open ? '收起' : '展开' }}</span>
    </button>
    <template v-if="open">
      <div class="body">
        <div class="portrait">
          <img v-if="avatar.characterId" class="thumb" :src="thumb()" :alt="avatarDisplayName(avatar)" />
        </div>
        <div class="controls">
          <p class="who">
            {{ avatarDisplayName(avatar) }}
            <button type="button" class="link" @click="$emit('change')">换角色</button>
          </p>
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
  width: 72px;
  border-radius: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.04);
}

.thumb {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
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
  font-size: 14px;
  font-weight: 400;
  cursor: pointer;
}

@media (max-width: 760px) {
  .avatar-panel {
    display: none;
  }
}

@media (orientation: landscape) and (max-height: 520px) {
  .avatar-panel {
    left: max(8px, env(safe-area-inset-left, 0px));
    bottom: max(6px, env(safe-area-inset-bottom, 0px));
    padding: 8px 10px;
    border-radius: var(--radius-panel, 14px);
  }

  .avatar-panel:not(.collapsed) {
    max-width: min(280px, 44vw);
  }

  .head,
  .who,
  .link {
    font-size: var(--font-min, 14px);
  }

  .portrait {
    width: 56px;
  }
}
</style>
