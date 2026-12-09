<script setup>
import { computed, reactive, watch } from 'vue'
import { DEFAULT_PLAQUE_VALUE, PLAQUE_VALUE_OPTIONS, formatChipValue } from '../../shared/chips.js'
import UiButton from './UiButton.vue'
import UiSelect from './UiSelect.vue'

/** 下拉选项：自定义 UiSelect 用，不再依赖原生 <select>。 */
const DECK_OPTIONS = [
  { value: 'long', label: '长牌 · 52 张' },
  { value: 'short', label: '短牌 · 36 张（6+）' },
]
const PLAQUE_OPTIONS = PLAQUE_VALUE_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))
const SHOWDOWN_PACE_OPTIONS = [
  { value: 'fast', label: '快 · 约 5.5 秒' },
  { value: 'medium', label: '中 · 约 7.2 秒' },
  { value: 'slow', label: '慢 · 约 9.5 秒' },
]

const props = defineProps({
  open: { type: Boolean, default: false },
  canEdit: { type: Boolean, default: false },
  configPending: { type: Boolean, default: false },
  muted: { type: Boolean, default: false },
  /** Client-local: show left practice coach panel. */
  learnMode: { type: Boolean, default: false },
  /** Client-local: show FOLD/CHECK terminology callout flashes. */
  termHints: { type: Boolean, default: false },
  /** Client-local: highlight the local hole cards for made hands above one pair. */
  liveHandHint: { type: Boolean, default: true },
  /** Client-local: join the voice channel automatically when seated at a table. */
  voiceAutoJoin: { type: Boolean, default: true },
  /** Server: 房主是否把这张桌从大厅列表里隐藏。 */
  hiddenToLobby: { type: Boolean, default: false },
  /** Client-local: 术语提示语音（荷官喊话）音量，0–1。 */
  calloutVolume: { type: Number, default: 0.5 },
  config: { type: Object, required: true },
})

const emit = defineEmits([
  'close',
  'save',
  'toggle-auto-deal',
  'toggle-auto-ready',
  'toggle-mute',
  'toggle-learn-mode',
  'toggle-term-hints',
  'toggle-live-hand-hint',
  'toggle-voice-auto-join',
  'toggle-room-hidden',
  'update-callout-volume',
])

const draft = reactive({
  deckMode: 'long',
  smallBlind: 1000,
  bigBlind: 2000,
  buyIn: 100000,
  plaqueValue: DEFAULT_PLAQUE_VALUE,
  actionSeconds: 30,
  timeBankSeconds: 60,
  showdownPace: 'medium',
})

watch(
  () => [
    props.config.deckMode,
    props.config.smallBlind,
    props.config.bigBlind,
    props.config.buyIn,
    props.config.plaqueValue,
    props.config.actionSeconds,
    props.config.timeBankSeconds,
    props.config.showdownPace,
    props.config.configPending,
  ],
  () => {
    const cfg = props.config
    if (!cfg) return
    draft.deckMode = cfg.deckMode === 'short' ? 'short' : 'long'
    draft.smallBlind = cfg.smallBlind
    draft.bigBlind = cfg.bigBlind
    draft.buyIn = cfg.buyIn
    draft.plaqueValue = cfg.plaqueValue ?? DEFAULT_PLAQUE_VALUE
    draft.actionSeconds = cfg.actionSeconds
    draft.timeBankSeconds = cfg.timeBankSeconds ?? 60
    draft.showdownPace = cfg.showdownPace ?? 'medium'
  },
  { immediate: true },
)

const autoDeal = computed(() => Boolean(props.config?.autoDeal))
const autoReady = computed(() => props.config?.autoReady !== false)
const dirty = computed(
  () =>
    draft.deckMode !== (props.config.deckMode === 'short' ? 'short' : 'long') ||
    draft.smallBlind !== props.config.smallBlind ||
    draft.bigBlind !== props.config.bigBlind ||
    draft.buyIn !== props.config.buyIn ||
    draft.plaqueValue !== (props.config.plaqueValue ?? DEFAULT_PLAQUE_VALUE) ||
    draft.actionSeconds !== props.config.actionSeconds ||
    draft.timeBankSeconds !== (props.config.timeBankSeconds ?? 60) ||
    draft.showdownPace !== (props.config.showdownPace ?? 'medium'),
)
const tableLocked = computed(() => !props.canEdit)
const showdownPaceHint = computed(() => {
  if (draft.showdownPace === 'fast') return '接近参考录像，通常约 5.5 秒后发下一手'
  if (draft.showdownPace === 'slow') return '留足时间读牌，通常约 9.5 秒后发下一手'
  return '推荐节奏，通常约 7.2 秒后发下一手'
})

const volumePercent = computed(() =>
  Math.round(Math.min(1, Math.max(0, Number(props.calloutVolume) || 0)) * 100),
)

function setVolume(event) {
  const next = Math.min(1, Math.max(0, Number(event?.target?.value ?? 0) / 100))
  emit('update-callout-volume', next)
}

function save() {
  if (tableLocked.value || !dirty.value) return
  emit('save', {
    deckMode: draft.deckMode,
    smallBlind: Number(draft.smallBlind),
    bigBlind: Number(draft.bigBlind),
    buyIn: Number(draft.buyIn),
    plaqueValue: Number(draft.plaqueValue),
    actionSeconds: Number(draft.actionSeconds),
    timeBankSeconds: Number(draft.timeBankSeconds),
    showdownPace: draft.showdownPace,
  })
}
</script>

<template>
  <div v-if="open" class="settings-root">
    <UiButton class="scrim" aria-label="关闭设置" @click="emit('close')" />
    <aside class="panel" role="dialog" aria-modal="true" aria-label="房间设置">
      <header class="head">
        <div class="head-text">
          <h2>房间设置</h2>
          <p v-if="configPending" class="head-note">参数已保存，本手继续使用原设置，下一手生效</p>
          <p v-else-if="!canEdit" class="head-note">只有房主可以改牌桌参数</p>
        </div>
        <UiButton class="ghost close icon-close" aria-label="关闭设置" title="关闭" @click="emit('close')">
          <img class="settings-close-icon" src="/svgs/clos.svg" alt="" aria-hidden="true">
        </UiButton>
      </header>

      <div class="body">
        <section class="block">
          <h3 class="block-title">牌桌参数</h3>
          <div class="fields">
            <div class="field field-wide">
              <span>牌组</span>
              <UiSelect
                v-model="draft.deckMode"
                :options="DECK_OPTIONS"
                :disabled="tableLocked"
                aria-label="牌组"
              />
              <small class="pace-hint">
                {{ draft.deckMode === 'short'
                  ? '移除 2–5；A 可组成 A-6-7-8-9；同花大于葫芦。盲注结构沿用当前设置。'
                  : '使用完整 52 张牌组和标准德州牌型顺序。' }}
              </small>
            </div>
            <label class="field">
              <span>小盲 {{ formatChipValue(draft.smallBlind) }}</span>
              <input
                v-model.number="draft.smallBlind"
                type="number"
                min="1000"
                max="50000"
                step="1000"
                :disabled="tableLocked"
              />
            </label>
            <label class="field">
              <span>大盲 {{ formatChipValue(draft.bigBlind) }}</span>
              <input
                v-model.number="draft.bigBlind"
                type="number"
                min="2000"
                max="100000"
                step="1000"
                :disabled="tableLocked"
              />
            </label>
            <label class="field field-wide">
              <span>买入 {{ formatChipValue(draft.buyIn) }}</span>
              <input
                v-model.number="draft.buyIn"
                type="number"
                min="40000"
                max="5000000"
                step="1000"
                :disabled="tableLocked"
              />
            </label>
            <div class="field field-wide">
              <span>方形牌片面额</span>
              <UiSelect
                v-model="draft.plaqueValue"
                :options="PLAQUE_OPTIONS"
                :disabled="tableLocked"
                aria-label="方形牌片面额"
              />
            </div>
            <label class="field">
              <span>行动时钟（秒）</span>
              <input
                v-model.number="draft.actionSeconds"
                type="number"
                min="15"
                max="120"
                :disabled="tableLocked"
              />
            </label>
            <label class="field">
              <span>时间银行（秒）</span>
              <input
                v-model.number="draft.timeBankSeconds"
                type="number"
                min="0"
                max="300"
                :disabled="tableLocked"
              />
            </label>
            <div class="field field-wide">
              <span>摊牌节奏</span>
              <UiSelect
                v-model="draft.showdownPace"
                :options="SHOWDOWN_PACE_OPTIONS"
                :disabled="tableLocked"
                aria-label="摊牌节奏"
              />
              <small class="pace-hint">{{ showdownPaceHint }}</small>
            </div>
          </div>
          <p class="note">
            圆形筹码：1千白 / 5千粉 / 1万蓝 / 5万绿 / 10万黑。时钟用完自动进时间银行，银行跨手保留。
          </p>
          <UiButton
            class="primary save"
            :disabled="tableLocked || !dirty"
            @click="save"
          >
            保存参数
          </UiButton>
        </section>

        <section class="block">
          <h3 class="block-title">房间节奏</h3>
          <div class="rows">
            <div class="row">
              <div class="row-text">
                <p class="row-title">自动发牌</p>
                <p class="row-hint">{{ autoDeal ? '结算后自动发下一手' : '已暂停，需手动开始' }}</p>
              </div>
              <UiButton
                class="toggle"
                :class="{ on: autoDeal }"
                :disabled="!canEdit"
                :aria-pressed="autoDeal"
                @click="emit('toggle-auto-deal', !autoDeal)"
              >
                {{ autoDeal ? '开' : '关' }}
              </UiButton>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">准备方式</p>
                <p class="row-hint">
                  {{ autoReady ? '自动准备：展示结束后自动开下一手' : '手动准备：在座真人点齐才开' }}
                </p>
              </div>
              <UiButton
                class="ghost mode"
                :disabled="!canEdit"
                @click="emit('toggle-auto-ready', !autoReady)"
              >
                {{ autoReady ? '自动' : '手动' }}
              </UiButton>
            </div>
          </div>
        </section>

        <section class="block">
          <h3 class="block-title">大厅可见性</h3>
          <div class="rows">
            <div class="row">
              <div class="row-text">
                <p class="row-title">在「查看牌桌」里显示这张桌</p>
                <p class="row-hint">
                  {{ canEdit
                    ? (hiddenToLobby ? '已隐藏，只有知道桌号的人能加入' : '大厅列表里能看到桌号，点一下即可加入')
                    : '只有房主可以切换' }}
                </p>
              </div>
              <UiButton
                class="toggle"
                :class="{ on: !hiddenToLobby }"
                :disabled="!canEdit"
                :aria-pressed="!hiddenToLobby"
                @click="emit('toggle-room-hidden', !hiddenToLobby)"
              >
                {{ hiddenToLobby ? '关' : '开' }}
              </UiButton>
            </div>
          </div>
        </section>

        <section class="block">
          <h3 class="block-title">本机偏好</h3>
          <div class="rows">
            <div class="row">
              <div class="row-text">
                <p class="row-title">声音</p>
                <p class="row-hint">{{ muted ? '已静音' : '音效与荷官喊话开启' }}</p>
              </div>
              <UiButton
                class="toggle"
                :class="{ on: !muted }"
                :aria-pressed="!muted"
                @click="emit('toggle-mute')"
              >
                {{ muted ? '关' : '开' }}
              </UiButton>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">学习模式</p>
                <p class="row-hint">{{ learnMode ? '显示练习提示' : '练习提示已隐藏' }}</p>
              </div>
              <UiButton
                class="toggle"
                :class="{ on: learnMode }"
                :aria-pressed="learnMode"
                @click="emit('toggle-learn-mode', !learnMode)"
              >
                {{ learnMode ? '开' : '关' }}
              </UiButton>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">术语提示</p>
                <p class="row-hint">{{
                  termHints ? '行动时弹出英文对照弹框' : '弹框已关（荷官喊话仍会播）'
                }}</p>
              </div>
              <UiButton
                class="toggle"
                :class="{ on: termHints }"
                :aria-pressed="termHints"
                @click="emit('toggle-term-hints', !termHints)"
              >
                {{ termHints ? '开' : '关' }}
              </UiButton>
            </div>
            <div class="row row-slider">
              <div class="row-slider-head">
                <p class="row-title">术语提示语音</p>
                <span class="row-slider-value">{{ volumePercent }}%</span>
              </div>
              <input
                class="range"
                type="range"
                min="0"
                max="100"
                step="5"
                :value="volumePercent"
                aria-label="术语提示语音音量"
                @input="setVolume"
              />
              <p class="row-hint">荷官喊话（FOLD / CHECK / RAISE…）的播放音量，默认一半</p>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">局内牌型高亮</p>
                <p class="row-hint">{{ liveHandHint ? '两对及以上时高亮自己的 HUD 手牌' : '局内牌型高亮已关闭' }}</p>
              </div>
              <UiButton
                class="toggle"
                :class="{ on: liveHandHint }"
                :aria-pressed="liveHandHint"
                @click="emit('toggle-live-hand-hint', !liveHandHint)"
              >
                {{ liveHandHint ? '开' : '关' }}
              </UiButton>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">进桌自动开麦</p>
                <p class="row-hint">{{ voiceAutoJoin ? '进入牌桌自动连语音' : '需要手动点语音按钮' }}</p>
              </div>
              <UiButton
                class="toggle"
                :class="{ on: voiceAutoJoin }"
                :aria-pressed="voiceAutoJoin"
                @click="emit('toggle-voice-auto-join', !voiceAutoJoin)"
              >
                {{ voiceAutoJoin ? '开' : '关' }}
              </UiButton>
            </div>
          </div>
        </section>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.settings-root {
  position: absolute;
  inset: 0;
  z-index: 2026;
}

.scrim {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.45);
}

.panel {
  position: absolute;
  /* 与右上角图标列顶对齐，并排在图标列左侧，不遮住设置/退出按钮。 */
  top: 16px;
  right: 58px;
  display: flex;
  flex-direction: column;
  width: min(360px, calc(100vw - 90px));
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  backdrop-filter: blur(10px);
}

.head {
  display: flex;
  flex: none;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px 12px;
  border-bottom: 1px solid var(--line);
}

.head-text {
  min-width: 0;
  flex: 1;
}

h2 {
  margin: 0;
  font-size: 16px;
  color: var(--gold);
}

.head-note {
  margin: 4px 0 0;
  color: var(--text-dim);
  font-size: 13px;
  line-height: 1.35;
}

.close {
  flex: none;
  margin-top: -2px;
  color: #f2f4ef;
}

.settings-close-icon {
  display: block;
  width: 17px;
  height: 17px;
  filter: brightness(0) invert(1);
}

.body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  display: grid;
  gap: 14px;
  padding: 14px 16px 16px;
}

.block {
  display: grid;
  gap: 10px;
}

.block-title {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.field {
  display: grid;
  gap: 6px;
  color: var(--text-dim);
  font-size: 13px;
}

.field-wide {
  grid-column: 1 / -1;
}

.field input {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 11px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  color: var(--text);
  font-size: 15px;
}

.field input:disabled {
  opacity: 0.55;
}

.pace-hint {
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.35;
}

.note {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.4;
}

.save {
  width: 100%;
}

.rows {
  display: grid;
  gap: 8px;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.18);
}

/* 音量滑动条：标题一行、滑杆独占一行。 */
.row-slider {
  display: block;
}

.row-slider-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.row-slider-value {
  flex: none;
  color: var(--gold);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.range {
  display: block;
  width: 100%;
  margin: 10px 0 2px;
  accent-color: var(--gold);
  cursor: pointer;
}

.row-text {
  min-width: 0;
  flex: 1;
}

.row-title {
  margin: 0;
  font-size: 14px;
  line-height: 1.25;
}

.row-hint {
  margin: 3px 0 0;
  color: var(--text-dim);
  font-size: 12px;
  line-height: 1.35;
}

.toggle,
.mode {
  flex: none;
  min-width: 52px;
  min-height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 13px;
}

.toggle {
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-dim);
}

.toggle.on {
  border-color: rgba(212, 175, 55, 0.55);
  background: rgba(212, 175, 55, 0.18);
  color: var(--gold);
}

.toggle:disabled,
.mode:disabled,
.toggle.is-disabled,
.mode.is-disabled {
  opacity: 0.45;
}

@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .panel {
    top: max(8px, env(safe-area-inset-top, 0px));
    right: max(8px, env(safe-area-inset-right, 0px));
    bottom: max(8px, env(safe-area-inset-bottom, 0px));
    left: auto;
    width: min(360px, calc(100vw - 16px));
    max-height: none;
    height: auto;
    border-radius: var(--radius-panel, 14px);
  }

  .head {
    padding: 10px 12px;
  }

  h2 {
    font-size: 15px;
  }

  .head-note,
  .note,
  .row-hint,
  .block-title {
    font-size: 12px;
  }

  .close {
    min-height: 36px;
    padding: 6px 12px;
    border-radius: var(--radius-btn, 12px);
    font-size: 14px;
  }

  .body {
    gap: 12px;
    padding: 12px;
  }

  .fields {
    gap: 8px;
  }

  .field {
    font-size: 12px;
  }

  .field input {
    padding: 8px 10px;
    border-radius: 10px;
    font-size: 16px;
  }

  .row {
    gap: 10px;
    padding: 8px 10px;
    border-radius: 10px;
  }

  .row-title {
    font-size: 14px;
  }

  .save {
    min-height: var(--touch-cta, 48px);
    border-radius: var(--radius-btn, 12px);
    font-size: var(--font-button, 16px);
  }

  .toggle,
  .mode {
    min-width: 48px;
    min-height: 36px;
    font-size: 13px;
  }
}

@media (orientation: landscape) and (max-height: 520px) {
  .panel {
    top: max(6px, env(safe-area-inset-top, 0px));
    right: max(6px, env(safe-area-inset-right, 0px));
    bottom: max(6px, env(safe-area-inset-bottom, 0px));
    width: min(420px, calc(100vw - 12px));
  }

  .body {
    gap: 10px;
    padding: 10px 12px 12px;
  }

  .block {
    gap: 8px;
  }

  .fields {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .rows {
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .save {
    min-height: 40px;
    font-size: 14px;
  }

  .toggle,
  .mode {
    min-height: 32px;
  }
}
</style>
