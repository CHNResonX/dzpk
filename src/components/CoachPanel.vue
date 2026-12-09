<script setup>
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { formatCard } from '../../shared/cards.js'
import { formatChipValue } from '../../shared/chips.js'
import UiButton from './UiButton.vue'
import {
  currentHandName,
  estimateEquity,
  findOuts,
  outsOdds,
  potOdds,
  preflopAdvice,
} from '../../shared/coach.js'
import { usePanelOpen } from '../ui/panelOpen.js'

const props = defineProps({
  hole: { type: Array, required: true },
  board: { type: Array, required: true },
  opponents: { type: Number, required: true },
  toCall: { type: Number, default: 0 },
  pot: { type: Number, default: 0 },
  positionOffset: { type: Number, default: -1 },
  seatCount: { type: Number, default: 0 },
  deckMode: { type: String, default: 'long' },
})

// Default open when learning mode is on; localStorage still remembers collapse.
const { open, toggle } = usePanelOpen('coach', true)
const equity = shallowRef(null)
let job = null
let reqId = 0
let worker = null

try {
  worker = new Worker(new URL('../workers/equity.worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = (event) => {
    const { id, ok, result } = event.data ?? {}
    if (id !== reqId || !ok) return
    equity.value = result
  }
} catch {
  worker = null
}

onBeforeUnmount(() => {
  clearTimeout(job)
  worker?.terminate()
  worker = null
})

watch(
  () => [props.hole.join(), props.board.join(), props.opponents, props.deckMode],
  () => {
    clearTimeout(job)
    equity.value = null
    if (props.hole.length !== 2) return
    const id = ++reqId
    job = setTimeout(() => {
      if (worker) {
        worker.postMessage({
          id,
          hole: props.hole,
          board: props.board,
          opponents: props.opponents,
          iterations: 2500,
          deckMode: props.deckMode,
        })
        return
      }
      equity.value = estimateEquity(props.hole, props.board, props.opponents, 2000, undefined, props.deckMode)
    }, 30)
  },
  { immediate: true },
)

const handName = computed(() => currentHandName(props.hole, props.board, props.deckMode))
const outs = computed(() => findOuts(props.hole, props.board, props.deckMode))
const outsChance = computed(() => outsOdds(outs.value.count, props.board.length, props.deckMode))
const needed = computed(() => potOdds(props.toCall, props.pot))
const preflop = computed(() =>
  props.board.length === 0 ? preflopAdvice(props.hole, props.positionOffset, props.seatCount) : null,
)
const verdict = computed(() => {
  if (!equity.value || props.toCall <= 0) return null
  const margin = equity.value.equity - needed.value
  if (margin > 0.05) return { text: '跟注划算：胜率高于底池赔率', tone: 'good' }
  if (margin > -0.03) return { text: '差不多，看对手风格和位置', tone: 'even' }
  return { text: '跟注不划算：胜率偏低', tone: 'bad' }
})
const pct = (x) => `${Math.round(x * 100)}%`
</script>

<template>
  <aside class="coach" :class="{ collapsed: !open }">
    <UiButton class="head" @click="toggle">
      练习提示 <span class="chev">{{ open ? '收起' : '展开' }}</span>
    </UiButton>
    <template v-if="open">
      <dl>
        <dt>{{ board.length ? '当前牌型' : '起手牌' }}</dt>
        <dd class="strong">{{ handName }}</dd>

        <template v-if="preflop">
          <dt>位置</dt>
          <dd>
            <strong>{{ preflop.position }}</strong>
            <span class="dim"> · {{ preflop.tip }}</span>
          </dd>
        </template>

        <dt>胜率</dt>
        <dd>
          <template v-if="equity">
            <strong>{{ pct(equity.equity) }}</strong>
            <span class="dim"> 对 {{ opponents }} 位对手随机手牌（后台估算）</span>
          </template>
          <span v-else class="dim">计算中…</span>
        </dd>

        <template v-if="board.length >= 3 && board.length <= 4">
          <dt>Outs</dt>
          <dd>
            <template v-if="outs.count">
              <strong>{{ outs.count }}</strong> 张能让你明显变强的牌
              <span class="dim">
                · 下一张约 {{ pct(outsChance.nextCard) }}
                <template v-if="board.length === 3"> · 到河牌约 {{ pct(outsChance.byRiver) }}</template>
              </span>
              <ul class="outs">
                <li v-for="group in outs.groups" :key="group.name">
                  {{ group.name }}：{{ group.cards.map(formatCard).join(' ') }}
                </li>
              </ul>
            </template>
            <span v-else class="dim">没有能明显变强的牌</span>
          </dd>
        </template>

        <template v-if="toCall > 0">
          <dt>底池赔率</dt>
          <dd>
            跟注 {{ formatChipValue(toCall) }}，赢下整池约
            {{ formatChipValue(pot + toCall) }}，保本需要胜率 ≥
            <strong>{{ pct(needed) }}</strong>
            <span v-if="verdict" class="verdict" :class="verdict.tone">{{ verdict.text }}</span>
          </dd>
        </template>
      </dl>
    </template>
  </aside>
</template>

<style scoped>
.coach {
  position: absolute;
  z-index: 2;
  top: 84px;
  left: 16px;
  width: 280px;
  padding: 10px 14px 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  backdrop-filter: blur(8px);
  font-size: 14px;
}

.coach.collapsed {
  width: auto;
  padding-bottom: 10px;
}

.head {
  display: flex;
  justify-content: space-between;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  color: var(--gold);
  font-size: 14px;
  font-weight: 600;
}

.chev {
  margin-left: 10px;
  color: var(--text-dim);
  font-weight: 400;
}

dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 10px;
  margin: 10px 0 0;
}

dt {
  color: var(--text-dim);
}

dd {
  margin: 0;
}

.strong,
strong {
  color: var(--gold);
  font-weight: 600;
}

.dim {
  color: var(--text-dim);
  font-size: 14px;
}

.outs {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
  font-size: 14px;
  line-height: 1.5;
}

.verdict {
  display: inline-block;
  margin-top: 4px;
  padding: 1px 8px;
  border-radius: 6px;
  font-size: 14px;
}

.verdict.good {
  background: rgba(60, 170, 100, 0.25);
  color: #8fe0a8;
}

.verdict.even {
  background: rgba(214, 178, 94, 0.2);
  color: var(--gold);
}

.verdict.bad {
  background: rgba(194, 58, 58, 0.25);
  color: #ff9a8a;
}

@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .coach {
    top: max(64px, calc(env(safe-area-inset-top, 0px) + 52px));
    left: 8px;
    bottom: auto;
    width: auto;
    max-width: calc(100vw - 16px);
    padding: var(--panel-pad, 14px);
    border-radius: var(--radius-panel, 14px);
  }

  .coach:not(.collapsed) {
    width: min(320px, calc(100vw - 16px));
    max-height: min(42vh, 320px);
    overflow: auto;
  }

  .head {
    font-size: var(--font-min, 14px);
  }

  dl {
    font-size: var(--font-min, 14px);
  }

  .dim,
  .outs {
    font-size: var(--font-min, 14px);
  }
}

@media (orientation: landscape) and (max-height: 520px) {
  .coach {
    top: max(48px, calc(env(safe-area-inset-top, 0px) + 44px));
    left: max(8px, env(safe-area-inset-left, 0px));
    width: auto;
    max-width: min(280px, 42vw);
    padding: 10px 12px;
  }

  .coach:not(.collapsed) {
    width: min(280px, 42vw);
    max-height: min(58vh, 260px);
    overflow: auto;
  }

  .head,
  dl,
  .dim,
  .outs {
    font-size: var(--font-min, 14px);
  }

  dl {
    margin-top: 6px;
    gap: 4px 8px;
  }
}
</style>
