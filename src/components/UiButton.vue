<script setup>
/**
 * 站内按钮统一用 div 渲染（不用 <button>），避免浏览器默认按钮样式和
 * 表单语义带来的干扰；键盘可达性与 disabled 语义在这里补齐。
 */
import { computed } from 'vue'

const props = defineProps({
  disabled: { type: Boolean, default: false },
})

const emit = defineEmits(['click'])

const interactive = computed(() => !props.disabled)

function onClick(event) {
  if (!interactive.value) return
  emit('click', event)
}

function onKeydown(event) {
  if (!interactive.value) return
  if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
    event.preventDefault()
    emit('click', event)
  }
}
</script>

<template>
  <div
    class="ui-btn"
    role="button"
    :tabindex="interactive ? 0 : -1"
    :aria-disabled="disabled || undefined"
    :class="{ 'is-disabled': disabled }"
    @click="onClick"
    @keydown="onKeydown"
  >
    <slot />
  </div>
</template>
