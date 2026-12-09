<script setup>
import { computed, ref } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  /** 当前牌组，用来把短牌/长牌的差异放在最前面。 */
  deckMode: { type: String, default: 'long' },
})

const emit = defineEmits(['close'])

const tab = ref('play')

const shortDeck = computed(() => props.deckMode === 'short')

/** 牌型从大到小；短牌里同花压葫芦，A 可作 5。 */
const handRankings = computed(() => {
  if (!shortDeck.value) {
    return [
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
  }
  return [
    ['皇家同花顺', '同花色的 A-K-Q-J-10'],
    ['同花顺', '五张同花色连牌，A-6-7-8-9 也算'],
    ['四条', '四张同点数'],
    ['同花', '五张同花色 · 短牌里压过葫芦'],
    ['葫芦', '三条 + 一对'],
    ['顺子', '五张连牌，A 可当 5 用'],
    ['三条', '三张同点数'],
    ['两对', '两组对子'],
    ['一对', '两张同点数'],
    ['高牌', '以上都没有，比最大的单张'],
  ]
})

const playSteps = [
  '每人两张底牌，桌面上最多五张公共牌；用「两张底牌 + 五张公共牌」里最大的五张牌决胜。',
  '下注分四轮：翻牌前 → 翻牌（3 张）→ 转牌（1 张）→ 河牌（1 张），最后一轮结束摊牌。',
  '每轮可以过牌、下注、跟注、加注、弃牌或全下；只剩一名玩家没弃牌时，他直接赢下底池。',
  '小盲与大盲是强制下注，按钮位每手顺时针轮换；翻牌后由按钮左侧第一个未弃牌玩家先行动。',
  '全下金额超过对手时形成边池，超出部分单独结算，只和其他全下的人比牌。',
  '本站入座只按房间买入上限把账户筹码带上桌；桌上赢的筹码在离桌时写回账户，桌外余额可随时补码。',
]

const shortDeckNotes = [
  '只用 36 张牌：移除 2、3、4、5，成牌概率明显变高。',
  '同花大于葫芦（长牌是葫芦大于同花）。',
  'A 可以当 5 用，能组成 A-6-7-8-9 的顺子。',
  '盲注结构与下注流程不变，只是牌型和胜率分布不同。',
]

const terms = [
  ['盲注 Blinds', '强制下注。小盲为大盲的一半，每手顺时针轮换。'],
  ['按钮 Button', '庄家位，每手轮换；翻牌后由按钮左侧第一个未弃牌玩家先行动。'],
  ['翻牌前 Preflop', '只发两张底牌，从大盲左侧开始下注。'],
  ['翻牌 Flop', '发出三张公共牌。'],
  ['转牌 Turn', '第四张公共牌。'],
  ['河牌 River', '第五张也是最后一张公共牌。'],
  ['摊牌 Showdown', '最后一街下注结束后比牌，最大五张牌赢底池。'],
  ['过牌 Check', '前面无人下注时不下注，把行动权交给下一位。'],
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
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="rules-root">
    <button type="button" class="rules-scrim" aria-label="关闭玩法介绍" @click="emit('close')" />
    <section class="rules-card" role="dialog" aria-modal="true" aria-label="玩法介绍">
      <header class="rules-head">
        <div>
          <p class="rules-eyebrow">玩法介绍</p>
          <h2>德州扑克 · {{ shortDeck ? '短牌 6+' : '长牌 52' }}</h2>
        </div>
        <button type="button" class="rules-close" aria-label="关闭" title="关闭" @click="emit('close')">
          ×
        </button>
      </header>

      <nav class="rules-tabs" aria-label="玩法介绍分页">
        <button type="button" :class="{ on: tab === 'play' }" @click="tab = 'play'">怎么玩</button>
        <button type="button" :class="{ on: tab === 'ranks' }" @click="tab = 'ranks'">牌型大小</button>
        <button type="button" :class="{ on: tab === 'terms' }" @click="tab = 'terms'">专业术语</button>
      </nav>

      <div class="rules-body">
        <template v-if="tab === 'play'">
          <ol class="rules-steps">
            <li v-for="(step, i) in playSteps" :key="i">{{ step }}</li>
          </ol>
          <div class="rules-block">
            <h3>{{ shortDeck ? '短牌（6+）规则' : '短牌（6+）也支持' }}</h3>
            <ul class="rules-bullets">
              <li v-for="(note, i) in shortDeckNotes" :key="i">{{ note }}</li>
            </ul>
          </div>
        </template>

        <ul v-else-if="tab === 'ranks'" class="rules-ranks">
          <li v-for="(item, index) in handRankings" :key="item[0]">
            <span class="rank-num">{{ index + 1 }}</span>
            <strong>{{ item[0] }}</strong>
            <span class="rank-note">{{ item[1] }}</span>
          </li>
        </ul>

        <dl v-else class="rules-terms">
          <div v-for="term in terms" :key="term[0]">
            <dt>{{ term[0] }}</dt>
            <dd>{{ term[1] }}</dd>
          </div>
        </dl>
      </div>
    </section>
    </div>
  </Teleport>
</template>

<style scoped>
.rules-root {
  position: fixed;
  inset: 0;
  z-index: 2027;
  display: grid;
  place-items: center;
  padding: 16px;
}

.rules-scrim {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.55);
}

.rules-card {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(560px, calc(100vw - 24px));
  max-height: min(84vh, 720px);
  max-height: min(84dvh, 720px);
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  backdrop-filter: blur(10px);
}

.rules-head {
  display: flex;
  flex: none;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px 10px;
  border-bottom: 1px solid var(--line);
}

.rules-eyebrow {
  margin: 0;
  color: var(--text-dim);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.rules-head h2 {
  margin: 3px 0 0;
  color: var(--gold);
  font-size: 17px;
}

.rules-close {
  flex: none;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.08);
  color: #f2f4ef;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.rules-tabs {
  display: flex;
  flex: none;
  gap: 6px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--line);
}

.rules-tabs button {
  padding: 5px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--text-dim);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.rules-tabs button.on {
  border-color: var(--gold);
  background: rgba(232, 196, 106, 0.14);
  color: var(--gold);
}

.rules-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 16px 16px;
  font-size: 13px;
  line-height: 1.55;
}

.rules-steps {
  margin: 0 0 12px;
  padding-left: 18px;
  display: grid;
  gap: 6px;
  color: var(--text);
}

.rules-block {
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.18);
}

.rules-block h3 {
  margin: 0 0 6px;
  color: var(--gold);
  font-size: 13px;
}

.rules-bullets {
  margin: 0;
  padding-left: 16px;
  display: grid;
  gap: 4px;
  color: var(--text-dim);
}

.rules-ranks {
  display: grid;
  gap: 5px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.rules-ranks li {
  display: flex;
  align-items: baseline;
  gap: 9px;
}

.rank-num {
  flex: none;
  width: 18px;
  color: var(--gold);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.rules-ranks strong {
  flex: none;
  min-width: 82px;
  color: var(--text);
  font-weight: 600;
}

.rank-note {
  color: var(--text-dim);
  font-size: 12.5px;
}

.rules-terms {
  display: grid;
  gap: 8px;
  margin: 0;
}

.rules-terms dt {
  color: var(--text);
  font-weight: 600;
}

.rules-terms dd {
  margin: 1px 0 0;
  color: var(--text-dim);
  font-size: 12.5px;
}
</style>
