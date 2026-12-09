<script setup>
import { computed, reactive, watch } from 'vue'
import { DEFAULT_PLAQUE_VALUE, PLAQUE_VALUE_OPTIONS, formatChipValue } from '../../shared/chips.js'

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
])

/** 牌型从大到小，短牌规则会改写在对应条目上。 */
const HAND_RANKINGS = [
  ['皇家同花顺', '同花色的 A-K-Q-J-10'],
  ['同花顺', '五张同花色连牌'],
  ['四条', '四张同点数'],
  ['葫芦', '三条 + 一对'],
  ['同花', '五张同花色'],
  ['顺子', '五张连牌，A 可作大也可作小'],
  ['三条', '三张同点数'],
  ['两对', '两组对子'],
  ['一对', '两张同点数'],
  ['高牌', '以上都没有，比最大的单张'],
]

const TERMS = [
  ['盲注 Blinds', '强制下注。小盲为大盲的一半，每手顺时针轮换。'],
  ['按钮 Button', '庄家位，每手轮换；按钮左侧第一个玩家先行动（翻牌前）。'],
  ['翻牌前 Preflop', '只发两张底牌，从大盲左侧开始下注。'],
  ['翻牌 Flop', '发出三张公共牌，之后每街由按钮左侧第一个未弃牌玩家先行动。'],
  ['转牌 Turn', '第四张公共牌。'],
  ['河牌 River', '第五张也是最后一张公共牌。'],
  ['摊牌 Showdown', '最后一街下注结束后比牌，最大五张牌赢底池。'],
  ['过牌 Check', '不下注把行动权交给下一位（前面无人下注时可用）。'],
  ['跟注 Call', '补到与当前下注相同的金额。'],
  ['下注 / 加注 Bet / Raise', '主动投入筹码，加注必须达到最小加注额。'],
  ['全下 All-in', '把桌上所有筹码投入，不足跟注时形成边池。'],
  ['弃牌 Fold', '放弃这手牌，已投入的筹码留在底池。'],
  ['底池 Pot', '所有玩家投入的筹码总和。'],
  ['边池 Side pot', '有人全下后，超出部分单独结算的底池。'],
  ['有效筹码 Effective stack', '两人之间较小的那个筹码量，决定这手牌能赢多少。'],
  ['位置 IP / OOP', 'IP 指在对手之后行动，OOP 指在对手之前行动。'],
  ['听牌 Draw', '还差一张牌成牌，例如同花听牌、顺子听牌。'],
  ['补牌 Outs', '让你成牌的剩余张数。'],
  ['底池赔率 Pot odds', '跟注额 ÷（底池 + 跟注额），用来判断听牌是否值得跟。'],
  ['阻断牌 Blocker', '你手里拿着的牌减少了对手拿到强牌的可能。'],
  ['价值下注 Value bet', '预计对手会用更差的牌跟注时主动下注。'],
  ['诈唬 Bluff', '用弱牌下注，指望对手弃牌。'],
  ['持续下注 C-bet', '翻牌前加注者在翻牌继续下注。'],
  ['3-bet / 4-bet', '对开池加注的再加注叫 3-bet，其后依次 4-bet。'],
  ['范围 Range', '一名玩家在该位置可能持有的所有牌的组合。'],
  ['胜率 Equity', '当前底池中你获胜的概率份额。'],
]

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
    <button type="button" class="scrim" aria-label="关闭设置" @click="emit('close')" />
    <aside class="panel" role="dialog" aria-modal="true" aria-label="房间设置">
      <header class="head">
        <div class="head-text">
          <h2>房间设置</h2>
          <p v-if="configPending" class="head-note">参数已保存，本手继续使用原设置，下一手生效</p>
          <p v-else-if="!canEdit" class="head-note">只有房主可以改牌桌参数</p>
        </div>
        <button type="button" class="ghost close icon-close" aria-label="关闭设置" title="关闭" @click="emit('close')">
          <img class="settings-close-icon" src="/svgs/clos.svg" alt="" aria-hidden="true">
        </button>
      </header>

      <div class="body">
        <section class="block">
          <h3 class="block-title">牌桌参数</h3>
          <div class="fields">
            <label class="field field-wide">
              <span>牌组</span>
              <select v-model="draft.deckMode" :disabled="tableLocked">
                <option value="long">长牌 · 52 张</option>
                <option value="short">短牌 · 36 张（6+）</option>
              </select>
              <small class="pace-hint">
                {{ draft.deckMode === 'short'
                  ? '移除 2–5；A 可组成 A-6-7-8-9；同花大于葫芦。盲注结构沿用当前设置。'
                  : '使用完整 52 张牌组和标准德州牌型顺序。' }}
              </small>
            </label>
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
            <label class="field field-wide">
              <span>方形牌片面额</span>
              <select v-model.number="draft.plaqueValue" :disabled="tableLocked">
                <option v-for="opt in PLAQUE_VALUE_OPTIONS" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
            </label>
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
            <label class="field field-wide">
              <span>摊牌节奏</span>
              <select v-model="draft.showdownPace" :disabled="tableLocked">
                <option value="fast">快 · 约 5.5 秒</option>
                <option value="medium">中 · 约 7.2 秒</option>
                <option value="slow">慢 · 约 9.5 秒</option>
              </select>
              <small class="pace-hint">{{ showdownPaceHint }}</small>
            </label>
          </div>
          <p class="note">
            圆形筹码：1千白 / 5千粉 / 1万蓝 / 5万绿 / 10万黑。时钟用完自动进时间银行，银行跨手保留。
          </p>
          <button
            type="button"
            class="primary save"
            :disabled="tableLocked || !dirty"
            @click="save"
          >
            保存参数
          </button>
        </section>

        <section class="block">
          <h3 class="block-title">房间节奏</h3>
          <div class="rows">
            <div class="row">
              <div class="row-text">
                <p class="row-title">自动发牌</p>
                <p class="row-hint">{{ autoDeal ? '结算后自动发下一手' : '已暂停，需手动开始' }}</p>
              </div>
              <button
                type="button"
                class="toggle"
                :class="{ on: autoDeal }"
                :disabled="!canEdit"
                :aria-pressed="autoDeal"
                @click="emit('toggle-auto-deal', !autoDeal)"
              >
                {{ autoDeal ? '开' : '关' }}
              </button>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">准备方式</p>
                <p class="row-hint">
                  {{ autoReady ? '自动准备：展示结束后自动开下一手' : '手动准备：在座真人点齐才开' }}
                </p>
              </div>
              <button
                type="button"
                class="ghost mode"
                :disabled="!canEdit"
                @click="emit('toggle-auto-ready', !autoReady)"
              >
                {{ autoReady ? '自动' : '手动' }}
              </button>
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
              <button
                type="button"
                class="toggle"
                :class="{ on: !muted }"
                :aria-pressed="!muted"
                @click="emit('toggle-mute')"
              >
                {{ muted ? '关' : '开' }}
              </button>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">学习模式</p>
                <p class="row-hint">{{ learnMode ? '显示练习提示' : '练习提示已隐藏' }}</p>
              </div>
              <button
                type="button"
                class="toggle"
                :class="{ on: learnMode }"
                :aria-pressed="learnMode"
                @click="emit('toggle-learn-mode', !learnMode)"
              >
                {{ learnMode ? '开' : '关' }}
              </button>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">术语提示</p>
                <p class="row-hint">{{
                  termHints ? '行动时弹出英文对照弹框' : '弹框已关（荷官喊话仍会播）'
                }}</p>
              </div>
              <button
                type="button"
                class="toggle"
                :class="{ on: termHints }"
                :aria-pressed="termHints"
                @click="emit('toggle-term-hints', !termHints)"
              >
                {{ termHints ? '开' : '关' }}
              </button>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">局内牌型高亮</p>
                <p class="row-hint">{{ liveHandHint ? '两对及以上时高亮自己的 HUD 手牌' : '局内牌型高亮已关闭' }}</p>
              </div>
              <button
                type="button"
                class="toggle"
                :class="{ on: liveHandHint }"
                :aria-pressed="liveHandHint"
                @click="emit('toggle-live-hand-hint', !liveHandHint)"
              >
                {{ liveHandHint ? '开' : '关' }}
              </button>
            </div>
            <div class="row">
              <div class="row-text">
                <p class="row-title">进桌自动开麦</p>
                <p class="row-hint">{{ voiceAutoJoin ? '进入牌桌自动连语音' : '需要手动点语音按钮' }}</p>
              </div>
              <button
                type="button"
                class="toggle"
                :class="{ on: voiceAutoJoin }"
                :aria-pressed="voiceAutoJoin"
                @click="emit('toggle-voice-auto-join', !voiceAutoJoin)"
              >
                {{ voiceAutoJoin ? '开' : '关' }}
              </button>
            </div>
          </div>
        </section>

        <section class="block">
          <h3 class="block-title">游戏规则</h3>
          <details class="doc" open>
            <summary>德州扑克怎么玩</summary>
            <ol class="doc-list">
              <li>每人两张底牌，桌面上最多五张公共牌，用「两张底牌 + 五张公共牌」里最大的五张牌决胜。</li>
              <li>下注分四轮：翻牌前 → 翻牌（3 张）→ 转牌（1 张）→ 河牌（1 张），最后一轮结束摊牌。</li>
              <li>每轮可以过牌、下注、跟注、加注、弃牌或全下；只剩一名玩家没弃牌时，他直接赢下底池。</li>
              <li>小盲与大盲是强制下注，按钮位每手顺时针轮换。</li>
              <li>本站入座只按房间买入上限把账户筹码带上桌，桌上赢的筹码会写回账户；桌外余额可随时补码。</li>
            </ol>
          </details>
          <details class="doc">
            <summary>牌型大小（从大到小）</summary>
            <ul class="doc-list doc-ranks">
              <li v-for="(item, index) in HAND_RANKINGS" :key="item[0]">
                <span class="doc-num">{{ index + 1 }}</span>
                <strong>{{ item[0] }}</strong>
                <span class="doc-dim">{{ item[1] }}</span>
              </li>
            </ul>
          </details>
          <details class="doc">
            <summary>短牌（6+）有什么不同</summary>
            <ul class="doc-list">
              <li>移除 2–5，只用 36 张牌，成牌概率明显变高。</li>
              <li><strong>同花大于葫芦</strong>（长牌是葫芦大于同花）。</li>
              <li>A 可以当 5 用，组成 A-6-7-8-9 的顺子。</li>
              <li>盲注结构沿用房间设置，其余下注流程不变。</li>
            </ul>
          </details>
        </section>

        <section class="block">
          <h3 class="block-title">专业术语</h3>
          <details class="doc">
            <summary>常用术语对照表</summary>
            <dl class="doc-terms">
              <div v-for="term in TERMS" :key="term[0]">
                <dt>{{ term[0] }}</dt>
                <dd>{{ term[1] }}</dd>
              </div>
            </dl>
          </details>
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
  top: 72px;
  right: 16px;
  display: flex;
  flex-direction: column;
  width: min(360px, calc(100vw - 24px));
  max-height: calc(100vh - 88px);
  max-height: calc(100dvh - 88px);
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

.field input,
.field select {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 11px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  color: var(--text);
  font-size: 15px;
}

.field select {
  appearance: none;
  -webkit-appearance: none;
  padding-right: 38px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%23a9c8d7' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m7 10 5 5 5-5'/%3E%3C/svg%3E");
  background-position: right 12px center;
  background-repeat: no-repeat;
  background-size: 16px;
}

.field input:disabled,
.field select:disabled {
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

/* 规则 / 术语：可折叠文档块，不动牌桌参数区。 */
.doc {
  border: 1px solid var(--line);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.18);
  overflow: hidden;
}

.doc > summary {
  padding: 10px 12px;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

.doc > summary::-webkit-details-marker {
  display: none;
}

.doc > summary::before {
  content: '▸';
  display: inline-block;
  margin-right: 7px;
  color: var(--gold);
  transition: transform 0.16s ease;
}

.doc[open] > summary::before {
  transform: rotate(90deg);
}

.doc-list {
  margin: 0;
  padding: 0 12px 12px 14px;
  display: grid;
  gap: 6px;
  color: var(--text-dim);
  font-size: 12.5px;
  line-height: 1.5;
}

.doc-list li {
  margin-left: 14px;
}

.doc-list strong {
  color: var(--text);
  font-weight: 600;
}

.doc-ranks li {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.doc-num {
  flex: none;
  width: 16px;
  color: var(--gold);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.doc-dim {
  color: var(--text-dim);
  font-size: 12px;
}

.doc-terms {
  margin: 0;
  padding: 0 12px 12px;
  display: grid;
  gap: 7px;
  font-size: 12.5px;
  line-height: 1.45;
}

.doc-terms dt {
  color: var(--text);
  font-weight: 600;
}

.doc-terms dd {
  margin: 1px 0 0;
  color: var(--text-dim);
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
.mode:disabled {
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

  .field input,
  .field select {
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
