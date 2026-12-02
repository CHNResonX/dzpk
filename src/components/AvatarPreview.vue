<script setup>
import { onMounted, ref, watch } from 'vue'
import { emptyAccessories } from '../../shared/avatars.js'
import { composeAvatar } from '../avatars/compose.js'

const props = defineProps({
  base: { type: Object, default: null },
  anchors: { type: Object, required: true },
  accessories: { type: Object, default: () => emptyAccessories() },
  progress: { type: Number, default: null },
})

const canvasEl = ref(null)

function draw() {
  if (canvasEl.value) composeAvatar(canvasEl.value, props)
}

onMounted(draw)
watch(
  () => [props.base, JSON.stringify(props.anchors), JSON.stringify(props.accessories), props.progress],
  draw,
)
</script>

<template>
  <canvas ref="canvasEl" class="avatar-preview" />
</template>

<style scoped>
.avatar-preview {
  display: block;
  width: 100%;
  aspect-ratio: 512 / 640;
}
</style>
