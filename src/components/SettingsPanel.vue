<script setup>
import { computed, reactive, watch } from 'vue'
import { DEFAULT_PLAQUE_VALUE, PLAQUE_VALUE_OPTIONS, formatChipValue } from '../../shared/chips.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  canEdit: { type: Boolean, default: false },
  locked: { type: Boolean, default: false },
  muted: { type: Boolean, default: false },
  /** 'day' | 'night' — client-local sky. */
  skyMode: { type: String, default: 'night' },
  /** Client-local: show left practice coach panel. */
  learnMode: { type: Boolean, default: false },
  /** Client-local: show FOLD/CHECK terminology callout flashes. */
  termHints: { type: Boolean, default: false },
  config: { type: Object, required: true },
})

const emit = defineEmits([
  'close',
  'save',
  'toggle-auto-deal',
  'toggle-auto-ready',
  'toggle-mute',
  'set-sky-mode',
  'toggle-learn-mode',
  'toggle-term-hints',
])

const draft = reactive({
  smallBlind: 1000,
  bigBlind: 2000,
  buyIn: 100000,
  plaqueValue: DEFAULT_PLAQUE_VALUE,
  actionSeconds: 30,
  timeBankSeconds: 60,
})

watch(
  () => props.config,
  (cfg) => {
    if (!cfg) return
    draft.smallBlind = cfg.smallBlind
    draft.bigBlind = cfg.bigBlind
    draft.buyIn = cfg.buyIn
    draft.plaqueValue = cfg.plaqueValue ?? DEFAULT_PLAQUE_VALUE
    draft.actionSeconds = cfg.actionSeconds
    draft.timeBankSeconds = cfg.timeBankSeconds ?? 60
  },
  { immediate: true, deep: true },
)

const autoDeal = computed(() => Boolean(props.config?.autoDeal))
const autoReady = computed(() => props.config?.autoReady !== false)
const dirty = computed(
  () =>
    draft.smallBlind !== props.config.smallBlind ||
    draft.bigBlind !== props.config.bigBlind ||
    draft.buyIn !== props.config.buyIn ||
    draft.plaqueValue !== (props.config.plaqueValue ?? DEFAULT_PLAQUE_VALUE) ||
    draft.actionSeconds !== props.config.actionSeconds ||
    draft.timeBankSeconds !== (props.config.timeBankSeconds ?? 60),
)

function save() {
  if (!props.canEdit || props.locked || !dirty.value) return
  emit('save', {
    smallBlind: Number(draft.smallBlind),
    bigBlind: Number(draft.bigBlind),
    buyIn: Number(draft.buyIn),
    plaqueValue: Number(draft.plaqueValue),
    actionSeconds: Number(draft.actionSeconds),
    timeBankSeconds: Number(draft.timeBankSeconds),
  })
}
</script>

<template>
  <div v-if="open" class="settings-root">
    <button type="button" class="scrim" aria-label="关闭设置" @click="emit('close')" />
    <aside class="panel" role="dialog" aria-label="房间设置">
      <header class="head">
        <h2>房间设置</h2>
        <button type="button" class="ghost" @click="emit('close')">关闭</button>
      </header>

      <p v-if="locked" class="note">这手牌打完才能改盲注和买入</p>
      <p v-else-if="!canEdit" class="note">只有房主可以改设置</p>

      <label class="field">
        <span>小盲 {{ formatChipValue(draft.smallBlind) }}</span>
        <input v-model.number="draft.smallBlind" type="number" min="1000" max="50000" step="1000" :disabled="!canEdit || locked" />
      </label>
      <label class="field">
        <span>大盲 {{ formatChipValue(draft.bigBlind) }}</span>
        <input v-model.number="draft.bigBlind" type="number" min="2000" max="100000" step="1000" :disabled="!canEdit || locked" />
      </label>
      <label class="field">
        <span>买入 {{ formatChipValue(draft.buyIn) }}</span>
        <input v-model.number="draft.buyIn" type="number" min="40000" max="5000000" step="1000" :disabled="!canEdit || locked" />
      </label>
      <label class="field">
        <span>方形牌片面额</span>
        <select v-model.number="draft.plaqueValue" :disabled="!canEdit || locked">
          <option v-for="opt in PLAQUE_VALUE_OPTIONS" :key="opt.value" :value="opt.value">
            {{ opt.label }}（与荷官兑换）
          </option>
        </select>
      </label>
      <p class="note">
        圆形：1K 白 / 5K 粉 / 10K 蓝 / 50K 绿 / 100K 黑；默认买入 100K。方形默认 100K（短按 B 可兑 1 张），可在上方改面额。
      </p>
      <label class="field">
        <span>行动时钟（秒）</span>
        <input
          v-model.number="draft.actionSeconds"
          type="number"
          min="15"
          max="120"
          :disabled="!canEdit || locked"
        />
      </label>
      <label class="field">
        <span>沙漏 / 时间银行（秒）</span>
        <input
          v-model.number="draft.timeBankSeconds"
          type="number"
          min="0"
          max="300"
          :disabled="!canEdit || locked"
        />
      </label>
      <p class="note">
        每次行动先走行动时钟；用完后自动进入沙漏时间银行。银行跨手牌保留，入座时补满。
      </p>

      <button type="button" class="primary save" :disabled="!canEdit || locked || !dirty" @click="save">
        保存盲注 / 买入
      </button>

      <div class="auto">
        <div>
          <p class="auto-title">声音</p>
          <p class="auto-hint">{{ muted ? '已静音，牌桌音效和语音都关掉' : '音效和语音开着' }}</p>
        </div>
        <button type="button" class="ghost" @click="emit('toggle-mute')">
          {{ muted ? '开声' : '静音' }}
        </button>
      </div>

      <div class="auto">
        <div>
          <p class="auto-title">天空</p>
          <p class="auto-hint">
            {{ skyMode === 'day' ? '白天：晴空、云和太阳' : '夜晚：月亮和星星' }}（仅本机）
          </p>
        </div>
        <button
          type="button"
          class="ghost"
          @click="emit('set-sky-mode', skyMode === 'day' ? 'night' : 'day')"
        >
          {{ skyMode === 'day' ? '切夜晚' : '切白天' }}
        </button>
      </div>

      <div class="auto">
        <div>
          <p class="auto-title">自动发牌</p>
          <p class="auto-hint">{{ autoDeal ? '结算后会自动发下一手' : '已暂停，点开始或重新打开自动发牌' }}</p>
        </div>
        <button
          type="button"
          class="ghost"
          :disabled="!canEdit"
          @click="emit('toggle-auto-deal', !autoDeal)"
        >
          {{ autoDeal ? '暂停' : '开启' }}
        </button>
      </div>

      <div class="auto">
        <div>
          <p class="auto-title">准备方式</p>
          <p class="auto-hint">
            {{
              autoReady
                ? '自动准备：结算后约 5 秒开下一手（可提前全员就绪跳过）'
                : '手动准备：全员点准备后才开下一手，未准备的人会卡住开局'
            }}
          </p>
        </div>
        <button
          type="button"
          class="ghost"
          :disabled="!canEdit"
          @click="emit('toggle-auto-ready', !autoReady)"
        >
          {{ autoReady ? '改手动' : '改自动' }}
        </button>
      </div>

      <div class="auto">
        <div>
          <p class="auto-title">学习模式</p>
          <p class="auto-hint">
            {{ learnMode ? '左侧显示练习提示（胜率、听牌、底池赔率）' : '练习提示已隐藏（仅本机）' }}
          </p>
        </div>
        <button type="button" class="ghost" @click="emit('toggle-learn-mode', !learnMode)">
          {{ learnMode ? '关闭' : '开启' }}
        </button>
      </div>

      <div class="auto">
        <div>
          <p class="auto-title">专业术语提示</p>
          <p class="auto-hint">
            {{
              termHints
                ? '行动时弹出 FOLD / CHECK 等英文对照说明'
                : '术语对照面板已关闭（仅本机）'
            }}
          </p>
        </div>
        <button type="button" class="ghost" @click="emit('toggle-term-hints', !termHints)">
          {{ termHints ? '关闭' : '开启' }}
        </button>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.settings-root {
  position: absolute;
  inset: 0;
  z-index: 8;
}

.scrim {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.45);
}

.panel {
  position: absolute;
  top: 72px;
  right: 16px;
  width: min(320px, calc(100vw - 24px));
  max-height: calc(100vh - 88px);
  max-height: calc(100dvh - 88px);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  display: grid;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  backdrop-filter: blur(10px);
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

h2 {
  margin: 0;
  font-size: 16px;
  color: var(--gold);
}

.note {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
}

.field {
  display: grid;
  gap: 6px;
  color: var(--text-dim);
  font-size: 12px;
}

.field input,
.field select {
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  color: var(--text);
  font-size: 16px;
}

.field input:disabled,
.field select:disabled {
  opacity: 0.55;
}

.save {
  width: 100%;
}

.auto {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 4px;
  border-top: 1px solid var(--line);
}

.auto-title {
  margin: 0;
  font-size: 14px;
}

.auto-hint {
  margin: 4px 0 0;
  color: var(--text-dim);
  font-size: 12px;
}

@media (max-width: 720px) {
  .panel {
    top: max(56px, calc(env(safe-area-inset-top, 0px) + 48px));
    right: 8px;
    left: 8px;
    bottom: max(12px, env(safe-area-inset-bottom, 0px));
    width: auto;
    max-height: none;
  }
}
</style>
