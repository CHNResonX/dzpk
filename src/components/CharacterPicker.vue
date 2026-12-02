<script setup>
import { computed, markRaw, ref, shallowRef } from 'vue'
import {
  AVATAR_CANVAS,
  CUSTOM_IMAGE_MAX_CHARS,
  DEFAULT_ANCHORS,
  PRESET_AVATARS,
  cleanAnchors,
} from '../../shared/avatars.js'
import { presetCanvas } from '../avatars/library.js'
import { presetAnchors } from '../avatars/presets.js'
import AvatarPreview from './AvatarPreview.vue'

const props = defineProps({
  title: { type: String, required: true },
  takenCharacters: { type: Object, default: () => ({}) },
  playerId: { type: String, default: '' },
  currentId: { type: String, default: null },
})
const emit = defineEmits(['pick', 'pickCustom', 'close'])

const ANCHOR_HANDLES = [
  { key: 'eyes', label: '眼睛', color: '#5ad1ff' },
  { key: 'mouth', label: '嘴巴', color: '#ff7a59' },
  { key: 'neck', label: '脖子', color: '#f2c230' },
  { key: 'wrist', label: '手腕', color: '#7be38b' },
  { key: 'finger', label: '手指', color: '#d38bff' },
]
const ALL_ON = { sunglasses: true, chain: true, watch: true, ring: true }

const tab = ref('preset')
const selected = ref(props.currentId && props.currentId !== 'custom' ? props.currentId : null)
const customBase = shallowRef(null)
const customImage = ref('')
const anchors = ref(cleanAnchors(DEFAULT_ANCHORS))
const uploadError = ref('')
const editorEl = ref(null)
let dragging = null

const presets = computed(() =>
  PRESET_AVATARS.map((preset) => {
    const owner = props.takenCharacters[preset.id]
    return { ...preset, taken: Boolean(owner) && owner !== props.playerId }
  }),
)

function confirmPreset() {
  if (selected.value) emit('pick', selected.value)
}

function confirmCustom() {
  if (customImage.value) emit('pickCustom', { image: customImage.value, anchors: anchors.value })
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('读不出这张图片'))
    image.src = url
  })
}

/** Fits the upload into the avatar canvas, bottom-aligned so the body meets the table. */
function fitToAvatarCanvas(image) {
  const { width: W, height: H } = AVATAR_CANVAS
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const scale = Math.min(W / image.naturalWidth, H / image.naturalHeight)
  const w = image.naturalWidth * scale
  const h = image.naturalHeight * scale
  canvas.getContext('2d').drawImage(image, (W - w) / 2, H - h, w, h)
  return canvas
}

function encode(canvas) {
  for (const quality of [0.9, 0.8, 0.65, 0.5]) {
    const data = canvas.toDataURL('image/webp', quality)
    if (data.startsWith('data:image/webp') && data.length <= CUSTOM_IMAGE_MAX_CHARS) return data
  }
  const png = canvas.toDataURL('image/png')
  return png.length <= CUSTOM_IMAGE_MAX_CHARS ? png : null
}

async function onFile(event) {
  const [file] = event.target.files
  event.target.value = ''
  if (!file) return
  uploadError.value = ''
  try {
    const fitted = fitToAvatarCanvas(await loadImage(file))
    const data = encode(fitted)
    if (!data) throw new Error('图片太复杂了，换一张小一点的')
    customImage.value = data
    customBase.value = markRaw(fitted)
  } catch (error) {
    uploadError.value = error.message
  }
}

function pointFromEvent(event) {
  const rect = editorEl.value.getBoundingClientRect()
  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
  }
}

function startDrag(key, event) {
  dragging = key
  event.target.setPointerCapture(event.pointerId)
}

function onDrag(event) {
  if (!dragging) return
  Object.assign(anchors.value[dragging], pointFromEvent(event))
}

function endDrag() {
  dragging = null
}
</script>

<template>
  <div class="picker-backdrop" @click.self="emit('close')">
    <section class="picker" role="dialog" :aria-label="title">
      <header class="picker-head">
        <h2>{{ title }}</h2>
        <div class="tabs">
          <button type="button" :class="{ active: tab === 'preset' }" @click="tab = 'preset'">原创角色</button>
          <button type="button" :class="{ active: tab === 'custom' }" @click="tab = 'custom'">上传我的形象</button>
        </div>
        <button type="button" class="ghost close" @click="emit('close')">取消</button>
      </header>

      <div v-if="tab === 'preset'" class="preset-grid">
        <button
          v-for="preset in presets"
          :key="preset.id"
          type="button"
          class="preset"
          :class="{ selected: selected === preset.id, taken: preset.taken }"
          :disabled="preset.taken"
          @click="selected = preset.id"
        >
          <AvatarPreview :base="presetCanvas(preset.id)" :anchors="presetAnchors(preset.look)" />
          <span class="preset-name">{{ preset.name }}</span>
          <span v-if="preset.taken" class="preset-tag">已被选</span>
        </button>
      </div>

      <div v-else class="custom">
        <div class="custom-side">
          <p class="note">
            选一张你自己的图片（透明背景的 PNG 效果最好）。上传后把右边的彩色圆点拖到对应部位，墨镜、烟、金链子、手表和戒指都会跟着这些点走。
          </p>
          <label class="upload">
            <input type="file" accept="image/png,image/webp,image/jpeg" @change="onFile" />
            {{ customImage ? '换一张图片' : '选择图片' }}
          </label>
          <p v-if="uploadError" class="error">{{ uploadError }}</p>
          <template v-if="customBase">
            <label class="slider">
              装饰大小
              <input v-model.number="anchors.eyes.w" type="range" min="0.15" max="0.8" step="0.01" />
            </label>
            <label class="slider">
              金链子宽度
              <input v-model.number="anchors.neck.w" type="range" min="0.1" max="0.7" step="0.01" />
            </label>
            <button type="button" class="ghost" @click="anchors.mouth.dir *= -1">
              烟朝{{ anchors.mouth.dir > 0 ? '右' : '左' }}，点此翻转
            </button>
            <ul class="legend">
              <li v-for="handle in ANCHOR_HANDLES" :key="handle.key">
                <i :style="{ background: handle.color }" />{{ handle.label }}
              </li>
            </ul>
          </template>
        </div>
        <div
          ref="editorEl"
          class="editor"
          @pointermove="onDrag"
          @pointerup="endDrag"
          @pointercancel="endDrag"
        >
          <AvatarPreview
            v-if="customBase"
            :base="customBase"
            :anchors="anchors"
            :accessories="ALL_ON"
            :progress="0.3"
          />
          <p v-else class="editor-empty">预览区</p>
          <template v-if="customBase">
            <span
              v-for="handle in ANCHOR_HANDLES"
              :key="handle.key"
              class="handle"
              :title="handle.label"
              :style="{
                left: `${anchors[handle.key].x * 100}%`,
                top: `${anchors[handle.key].y * 100}%`,
                background: handle.color,
              }"
              @pointerdown.prevent="startDrag(handle.key, $event)"
            />
          </template>
        </div>
      </div>

      <footer class="picker-foot">
        <button v-if="tab === 'preset'" type="button" class="primary" :disabled="!selected" @click="confirmPreset">
          就选它
        </button>
        <button v-else type="button" class="primary" :disabled="!customImage" @click="confirmCustom">
          用这张图
        </button>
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

.tabs {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 999px;
  background: var(--surface);
}

.tabs button {
  border: none;
  background: transparent;
  border-radius: 999px;
  padding: 6px 14px;
}

.tabs button.active {
  background: var(--gold);
  color: #1a1408;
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
}

.preset.selected {
  border-color: var(--gold);
}

.preset.taken {
  opacity: 0.4;
  cursor: not-allowed;
}

.preset-name {
  font-size: 14px;
}

.preset-tag {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--danger);
  color: #fff;
  font-size: 11px;
}

.custom {
  display: grid;
  grid-template-columns: 1fr 300px;
  gap: 20px;
  padding: 16px 20px;
  overflow-y: auto;
}

.custom-side {
  display: grid;
  align-content: start;
  gap: 12px;
}

.note {
  margin: 0;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.6;
}

.upload {
  justify-self: start;
  padding: 8px 16px;
  border: 1px solid var(--line);
  border-radius: 999px;
  cursor: pointer;
}

.upload input {
  display: none;
}

.error {
  margin: 0;
  color: var(--danger);
  font-size: 13px;
}

.slider {
  display: grid;
  gap: 4px;
  font-size: 13px;
  color: var(--text-dim);
}

.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 13px;
}

.legend i {
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 4px;
  border-radius: 50%;
}

.editor {
  position: relative;
  aspect-ratio: 512 / 640;
  border-radius: 12px;
  background:
    repeating-conic-gradient(#20242b 0 25%, #191c22 0 50%) 0 0 / 24px 24px;
  touch-action: none;
}

.editor-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  color: var(--text-dim);
}

.handle {
  position: absolute;
  width: 18px;
  height: 18px;
  margin: -9px 0 0 -9px;
  border: 2px solid #fff;
  border-radius: 50%;
  box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.5);
  cursor: grab;
}

.picker-foot {
  display: flex;
  justify-content: flex-end;
  padding: 12px 20px;
  border-top: 1px solid var(--line);
}

@media (max-width: 640px) {
  .picker-backdrop {
    align-items: stretch;
    padding: 0;
  }

  .picker {
    width: 100%;
    max-width: none;
    max-height: none;
    height: 100%;
    border-radius: 0;
  }

  .custom {
    grid-template-columns: 1fr;
  }

  .picker-foot {
    padding-bottom: max(12px, env(safe-area-inset-bottom, 0px));
  }
}
</style>
