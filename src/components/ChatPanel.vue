<script setup>
/**
 * 放大后的聊天面板：大列表 + 输入框。
 * 列表保持单行省略，不换行；自己的消息用金色区分。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import UiButton from './UiButton.vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  messages: { type: Array, default: () => [] },
  myId: { type: String, default: '' },
})

const emit = defineEmits(['close', 'send'])

const draft = ref('')
const listEl = ref(null)
const inputEl = ref(null)

const canSend = computed(() => draft.value.trim().length > 0)

function scrollToBottom() {
  const el = listEl.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

watch(
  () => props.messages.length,
  async () => {
    if (!props.open) return
    await nextTick()
    scrollToBottom()
  },
)

watch(
  () => props.open,
  async (open) => {
    if (!open) {
      draft.value = ''
      return
    }
    await nextTick()
    scrollToBottom()
    // 放大后直接可以打字。
    inputEl.value?.focus()
  },
  { immediate: true },
)

function onEscape(event) {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) window.addEventListener('keydown', onEscape)
    else window.removeEventListener('keydown', onEscape)
  },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onEscape))

function submit() {
  const text = draft.value.trim()
  if (!text) return
  emit('send', text)
  draft.value = ''
}
</script>

<template>
  <div v-if="open" class="chat-root">
    <UiButton class="chat-scrim" aria-label="关闭聊天" @click="emit('close')" />
    <section class="chat-panel" role="dialog" aria-modal="true" aria-label="聊天">
      <header class="chat-head">
        <div class="chat-head-text">
          <h2>聊天</h2>
          <span class="chat-head-count">{{ messages.length }} 条</span>
        </div>
        <UiButton class="ghost chat-close" aria-label="关闭聊天" title="关闭" @click="emit('close')">
          <img class="chat-close-icon" src="/svgs/clos.svg" alt="" aria-hidden="true">
        </UiButton>
      </header>

      <ul ref="listEl" class="chat-messages">
        <li
          v-for="m in messages"
          :key="m.id"
          class="chat-message"
          :class="{ mine: m.playerId === myId }"
        >
          <span class="chat-name">{{ m.name }}</span>
          <span class="chat-text" :title="m.text">{{ m.text }}</span>
        </li>
        <li v-if="!messages.length" class="chat-empty">还没有人说话</li>
      </ul>

      <footer class="chat-input-row">
        <input
          ref="inputEl"
          v-model="draft"
          class="chat-input"
          type="text"
          maxlength="160"
          placeholder="说点什么…"
          aria-label="聊天输入"
          @keydown.enter.prevent="submit"
        >
        <UiButton class="primary chat-send" :disabled="!canSend" @click="submit">发送</UiButton>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.chat-root {
  position: absolute;
  inset: 0;
  z-index: 2027;
}

.chat-scrim {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.45);
}

.chat-panel {
  position: absolute;
  top: 50%;
  left: 50%;
  display: flex;
  flex-direction: column;
  width: min(440px, calc(100vw - 32px));
  height: min(520px, calc(100vh - 48px));
  height: min(520px, calc(100dvh - 48px));
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(10px);
  transform: translate(-50%, -50%);
}

.chat-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--line);
}

.chat-head-text {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.chat-head-text h2 {
  margin: 0;
  color: var(--gold);
  font-size: 16px;
}

.chat-head-count {
  color: var(--text-dim);
  font-size: 12px;
}

.chat-close {
  flex: none;
  min-height: 0;
  padding: 4px;
  border: 0;
  background: transparent;
}

.chat-close-icon {
  display: block;
  width: 16px;
  height: 16px;
  filter: brightness(0) invert(1);
}

.chat-messages {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0;
  padding: 8px 6px 8px 14px;
  list-style: none;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

.chat-message {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 3px 0;
  font-size: 14px;
  line-height: 1.5;
  min-width: 0;
}

.chat-name {
  flex: none;
  max-width: 92px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-dim);
  font-size: 12px;
}

.chat-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
}

/* 自己的消息：金色，和别人的灰白区分开。 */
.chat-message.mine .chat-text {
  color: var(--gold);
}

.chat-empty {
  padding: 18px 0;
  color: var(--text-dim);
  font-size: 13px;
  text-align: center;
}

.chat-input-row {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--line);
}

.chat-input {
  flex: 1 1 auto;
  min-width: 0;
  box-sizing: border-box;
  padding: 9px 11px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  color: var(--text);
  font-size: 15px;
  line-height: 1.2;
}

.chat-input:focus {
  outline: none;
  border-color: rgba(212, 175, 55, 0.55);
}

.chat-send {
  flex: none;
  min-width: 64px;
  min-height: 38px;
  padding: 0 14px;
  border-radius: 10px;
  font-size: 14px;
}
</style>
