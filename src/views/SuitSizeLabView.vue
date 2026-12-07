<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { DEFAULT_SUIT_SHAPE_TUNING, drawSuit, setSuitShapeTuning } from '../three/suitShapes.js'

const router = useRouter()
const suitCanvases = {
  s: ref(null),
  h: ref(null),
  c: ref(null),
  d: ref(null),
}
const hudSpade = ref(null)
const hudHeart = ref(null)
const copied = ref(false)
const size = reactive({ s: 100, h: 105, c: 108, d: 99, hudRank: 195, hudSuit: 79, ...DEFAULT_SUIT_SHAPE_TUNING })
const suits = [
  { id: 's', name: '黑桃', red: false },
  { id: 'h', name: '红桃', red: true },
  { id: 'c', name: '梅花', red: false },
  { id: 'd', name: '方块', red: true },
]
const config = computed(() => ({
  suitScale: {
    s: Number((size.s / 100).toFixed(2)),
    h: Number((size.h / 100).toFixed(2)),
    c: Number((size.c / 100).toFixed(2)),
    d: Number((size.d / 100).toFixed(2)),
  },
  hud: { rankSize: size.hudRank, suitSize: size.hudSuit },
  suitShape: {
    spadeStemCurve: Number(size.spadeStemCurve.toFixed(2)),
    spadeStemHeight: Number(size.spadeStemHeight.toFixed(2)),
    clubStemCurve: Number(size.clubStemCurve.toFixed(2)),
    clubStemHeight: Number(size.clubStemHeight.toFixed(2)),
  },
}))

function cardBase(ctx) {
  ctx.clearRect(0, 0, 310, 440)
  ctx.fillStyle = '#fffef9'
  ctx.beginPath()
  ctx.roundRect(2, 2, 306, 436, 20)
  ctx.fill()
  ctx.strokeStyle = '#c8c0b0'
  ctx.lineWidth = 3
  ctx.stroke()
}

function paintSuitCard(canvas, suit) {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  cardBase(ctx)
  const ink = suit === 'h' || suit === 'd' ? '#c41e3a' : '#1a1a1e'
  ctx.fillStyle = ink
  ctx.font = '700 62px Georgia, serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('A', 46, 72)
  drawSuit(ctx, suit, 46, 108, 17, size[suit] / 100)
  drawSuit(ctx, suit, 155, 238, 63, size[suit] / 100)
}

function paintHudCard(canvas, suit) {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  cardBase(ctx)
  const ink = suit === 'h' ? '#c41e3a' : '#1a1a1e'
  ctx.fillStyle = ink
  ctx.font = `600 ${size.hudRank}px 'Barlow Condensed', 'Arial Narrow', sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('K', 155, 132)
  drawSuit(ctx, suit, 155, 320, size.hudSuit, size[suit] / 100)
}

function drawPreviews() {
  for (const suit of suits) paintSuitCard(suitCanvases[suit.id].value, suit.id)
  paintHudCard(hudSpade.value, 's')
  paintHudCard(hudHeart.value, 'h')
}

async function copyConfig() {
  await navigator.clipboard.writeText(JSON.stringify(config.value, null, 2))
  copied.value = true
  window.setTimeout(() => { copied.value = false }, 1400)
}

function reset() {
  Object.assign(size, { s: 100, h: 105, c: 108, d: 99, hudRank: 195, hudSuit: 79, ...DEFAULT_SUIT_SHAPE_TUNING })
}

watch(size, async () => {
  setSuitShapeTuning(size)
  await nextTick()
  drawPreviews()
}, { deep: true })

onMounted(drawPreviews)
</script>

<template>
  <main class="suit-lab">
    <header class="lab-header">
      <button type="button" class="back" @click="router.back()">← 返回</button>
      <div><p>DECK DESIGN</p><h1>花色与 HUD 尺寸实验室</h1></div>
      <span class="hint">分别调整四种花色比例，再调整 HUD</span>
    </header>

    <section class="section">
      <h2>四种花色相对大小</h2>
      <div class="preview-grid">
        <article v-for="suit in suits" :key="suit.id">
          <canvas :ref="(el) => { suitCanvases[suit.id].value = el }" width="310" height="440" />
          <h3>{{ suit.name }} <span>{{ size[suit.id] }}%</span></h3>
        </article>
      </div>
      <div class="controls suit-controls">
        <label v-for="suit in suits" :key="suit.id">
          <span>{{ suit.name }}大小 <b>{{ size[suit.id] }}%</b></span>
          <input v-model.number="size[suit.id]" type="range" min="65" max="145" step="1" />
        </label>
      </div>
    </section>

    <section class="section hud-section">
      <h2>HUD 手牌数字与花色</h2>
      <div class="hud-previews">
        <article><canvas ref="hudSpade" width="310" height="440" /><h3>黑桃 HUD 预览</h3></article>
        <article><canvas ref="hudHeart" width="310" height="440" /><h3>红桃 HUD 预览</h3></article>
      </div>
      <div class="controls hud-controls">
        <label><span>HUD 数字大小 <b>{{ size.hudRank }}</b></span><input v-model.number="size.hudRank" type="range" min="100" max="240" step="1" /></label>
        <label><span>HUD 花色基础大小 <b>{{ size.hudSuit }}</b></span><input v-model.number="size.hudSuit" type="range" min="32" max="120" step="1" /></label>
      </div>
    </section>

    <section class="section">
      <h2>黑桃与梅花底部三角形</h2>
      <p class="shape-hint">调整底部两侧向内弯曲的幅度和三角形高度，预览会同步更新。</p>
      <div class="controls shape-controls">
        <label><span>黑桃内弯幅度 <b>{{ size.spadeStemCurve.toFixed(2) }}</b></span><input v-model.number="size.spadeStemCurve" type="range" min="0" max="0.2" step="0.01" /></label>
        <label><span>黑桃三角高度 <b>{{ size.spadeStemHeight.toFixed(2) }}</b></span><input v-model.number="size.spadeStemHeight" type="range" min="0.3" max="0.85" step="0.01" /></label>
        <label><span>梅花内弯幅度 <b>{{ size.clubStemCurve.toFixed(2) }}</b></span><input v-model.number="size.clubStemCurve" type="range" min="0" max="0.2" step="0.01" /></label>
        <label><span>梅花三角高度 <b>{{ size.clubStemHeight.toFixed(2) }}</b></span><input v-model.number="size.clubStemHeight" type="range" min="0.7" max="1.4" step="0.01" /></label>
      </div>
    </section>

    <section class="output">
      <div><h2>参数</h2><p>调整完成后复制这段参数发给我。</p></div>
      <pre>{{ JSON.stringify(config, null, 2) }}</pre>
      <div class="actions"><button type="button" @click="reset">恢复默认</button><button type="button" class="copy" @click="copyConfig">{{ copied ? '已复制参数' : '复制参数' }}</button></div>
    </section>
  </main>
</template>

<style scoped>
.suit-lab{position:fixed;inset:0;overflow:auto;padding:22px clamp(14px,3vw,42px) 36px;background:radial-gradient(ellipse at 50% -10%,#254b5d,#121b22 58%,#0a1014);color:#f2f4f4;font-family:system-ui,-apple-system,'PingFang SC',sans-serif}.lab-header{display:flex;align-items:center;gap:18px;max-width:1180px;margin:0 auto 22px}.back,.actions button{border:1px solid #ffffff25;border-radius:9px;background:#ffffff0b;color:#eef1ef;padding:9px 14px;font-size:13px}.lab-header p{margin:0 0 3px;color:#8fb8c8;font-size:10px;font-weight:800;letter-spacing:.18em}.lab-header h1{margin:0;font-size:clamp(19px,3vw,28px)}.hint{margin-left:auto;color:#aab7bd;font-size:13px}.section,.output{max-width:1180px;margin:0 auto 20px;padding:16px;border:1px solid #ffffff18;border-radius:14px;background:#0d151bbf}.section>h2,.output h2{margin:0 0 14px;font-size:16px}.preview-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}.preview-grid article,.hud-previews article{display:grid;justify-items:center;gap:8px}.preview-grid canvas,.hud-previews canvas{display:block;width:min(100%,160px);height:auto;border-radius:9px;box-shadow:0 10px 28px #0008}.preview-grid h3,.hud-previews h3{margin:0;color:#c5d2d7;font-size:12px;font-weight:600}.preview-grid h3 span{margin-left:6px;color:#f0cc82;font-variant-numeric:tabular-nums}.controls{display:grid;gap:12px 20px;margin-top:16px}.suit-controls{grid-template-columns:repeat(4,minmax(0,1fr))}.controls label{display:grid;gap:8px}.controls label span{display:flex;justify-content:space-between;color:#d9e1e4;font-size:13px}.controls b{color:#f0cc82;font-variant-numeric:tabular-nums}.controls input{width:100%;accent-color:#85b8ca}.hud-previews{display:flex;justify-content:center;gap:22px}.hud-previews canvas{width:min(32vw,180px)}.hud-controls{grid-template-columns:repeat(2,minmax(0,1fr));max-width:760px;margin:16px auto 0}.shape-hint{margin:-4px 0 0;color:#aab7bd;font-size:12px}.shape-controls{grid-template-columns:repeat(2,minmax(0,1fr))}.output{display:grid;grid-template-columns:1fr 1.3fr;gap:14px;align-items:start}.output h2{margin-bottom:4px}.output p{margin:0;color:#aab7bd;font-size:12px}.output pre{grid-row:span 2;margin:0;padding:12px;border-radius:9px;background:#05090dbb;color:#c7d8dd;font-size:12px;line-height:1.5;overflow:auto}.actions{display:flex;justify-content:flex-start;gap:9px}.actions .copy{border-color:#8db9c9;background:#31586a;color:#fff}@media(max-width:720px){.suit-lab{padding-top:max(12px,env(safe-area-inset-top))}.lab-header{gap:10px;align-items:flex-start}.back{flex:none;padding:8px}.hint{display:none}.section,.output{padding:12px}.preview-grid{gap:9px}.preview-grid canvas{width:min(100%,130px)}.suit-controls{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.hud-controls,.shape-controls{grid-template-columns:1fr}.hud-previews{gap:12px}.hud-previews canvas{width:min(43vw,155px)}.output{grid-template-columns:1fr}.output pre{grid-row:auto}.actions{justify-content:flex-end}}
</style>
