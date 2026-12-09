<script setup>
/**
 * 自定义下拉：不用原生 <select>，面板里弹出的是自己的列表，
 * 这样样式、间距、暗色和移动端字号都能按站内规范来。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps({
  modelValue: { type: [String, Number], default: '' },
  /** [{ value, label }] */
  options: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
})

const emit = defineEmits(['update:modelValue'])

const rootEl = ref(null)
const triggerEl = ref(null)
const menuStyle = ref({})
const open = ref(false)

const current = computed(
  () => props.options.find((option) => option.value === props.modelValue) ?? null,
)

function close() {
  open.value = false
}

function place() {
  const trigger = triggerEl.value
  if (!trigger) return
  const rect = trigger.getBoundingClientRect()
  // 选项不多，按条目数估高，放不下就翻到触发器上方。
  const wantHeight = Math.min(280, 8 + props.options.length * 34)
  const below = window.innerHeight - rect.bottom - 8
  const dropUp = below < wantHeight && rect.top > below
  const maxHeight = Math.max(96, dropUp ? rect.top - 12 : below)
  menuStyle.value = {
    left: `${Math.round(rect.left)}px`,
    width: `${Math.round(rect.width)}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
    ...(dropUp
      ? { bottom: `${Math.round(window.innerHeight - rect.top + 6)}px`, top: 'auto' }
      : { top: `${Math.round(rect.bottom + 6)}px`, bottom: 'auto' }),
  }
}

function toggle() {
  if (props.disabled) return
  if (open.value) {
    close()
    return
  }
  place()
  open.value = true
}

function pick(value) {
  if (props.disabled) return
  if (value !== props.modelValue) emit('update:modelValue', value)
  close()
}

function onDocPointer(event) {
  if (!open.value) return
  if (rootEl.value?.contains(event.target)) return
  if (event.target?.closest?.('.ui-select-menu')) return
  close()
}

function onKeydown(event) {
  if (event.key === 'Escape' && open.value) {
    event.stopPropagation()
    close()
  }
}

function bind() {
  document.addEventListener('pointerdown', onDocPointer, true)
  document.addEventListener('keydown', onKeydown, true)
  window.addEventListener('resize', close)
  window.addEventListener('scroll', close, true)
}

function unbind() {
  document.removeEventListener('pointerdown', onDocPointer, true)
  document.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('resize', close)
  window.removeEventListener('scroll', close, true)
}

watch(open, (value) => {
  if (value) {
    bind()
    nextTick(place)
  } else {
    unbind()
  }
})

watch(() => props.disabled, (value) => {
  if (value) close()
})

onBeforeUnmount(unbind)
</script>

<template>
  <div
    ref="rootEl"
    class="ui-select"
    :class="{ open, 'is-disabled': disabled }"
  >
    <div
      ref="triggerEl"
      class="ui-select-trigger"
      role="combobox"
      :tabindex="disabled ? -1 : 0"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-disabled="disabled || undefined"
      aria-haspopup="listbox"
      @click="toggle"
      @keydown.enter.prevent="toggle"
      @keydown.space.prevent="toggle"
      @keydown.down.prevent="toggle"
    >
      <span class="ui-select-value">{{ current?.label ?? '请选择' }}</span>
      <span class="ui-select-chevron" aria-hidden="true"></span>
    </div>
    <Teleport to="body">
      <ul
        v-if="open"
        class="ui-select-menu"
        :style="menuStyle"
        role="listbox"
      >
        <li
          v-for="option in options"
          :key="String(option.value)"
          class="ui-select-option"
          :class="{ 'is-active': option.value === modelValue }"
          role="option"
          :aria-selected="option.value === modelValue ? 'true' : 'false'"
          @click="pick(option.value)"
        >
          {{ option.label }}
        </li>
      </ul>
    </Teleport>
  </div>
</template>

<style scoped>
.ui-select {
  position: relative;
  min-width: 0;
}

.ui-select-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 40px;
  padding: 9px 11px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  color: var(--text);
  font-size: 15px;
  line-height: 1.2;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.ui-select-trigger:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 2px;
}

.ui-select.open .ui-select-trigger {
  border-color: rgba(212, 175, 55, 0.55);
}

.ui-select.is-disabled {
  opacity: 0.55;
}

.ui-select.is-disabled .ui-select-trigger {
  cursor: default;
}

.ui-select-value {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 与输入框右侧的箭头同形状，但用 currentColor 跟着主题走。 */
.ui-select-chevron {
  flex: none;
  width: 8px;
  height: 8px;
  margin-right: 2px;
  border-right: 1.6px solid currentColor;
  border-bottom: 1.6px solid currentColor;
  /* 45° 时墨迹偏下约 2.8px，补回来才和文字对齐。 */
  transform: translateY(-2.8px) rotate(45deg);
  opacity: 0.7;
  transition: transform 140ms ease;
}

.ui-select.open .ui-select-chevron {
  transform: translateY(1.4px) rotate(-135deg);
}

.ui-select-menu {
  position: fixed;
  z-index: 2400;
  margin: 0;
  padding: 4px;
  list-style: none;
  overflow-x: hidden;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface, #131a16);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(10px);
}

.ui-select-option {
  padding: 8px 10px;
  border-radius: 7px;
  color: var(--text);
  font-size: 14px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.ui-select-option:hover {
  background: rgba(255, 255, 255, 0.08);
}

.ui-select-option.is-active {
  color: var(--gold);
  background: rgba(212, 175, 55, 0.14);
}

/* 触屏：16px 避免 iOS 聚焦缩放；只是新组件的默认尺寸，不改动既有断点样式。 */
@media (hover: none) and (pointer: coarse) {
  .ui-select-trigger {
    min-height: 44px;
    font-size: 16px;
  }

  .ui-select-option {
    padding: 11px 12px;
    font-size: 16px;
  }
}
</style>
