// Table SFX: Kenney Casino clips. Fold uses the short card-slide flicks. Synth if a file fails.
import { PrefKey, getFlag, setFlag } from '../prefs.js'

const SAMPLE_FILES = {
  deal: ['/sfx/deal-1.wav', '/sfx/deal-2.wav', '/sfx/deal-3.wav', '/sfx/deal-4.wav'],
  flip: ['/sfx/flip-1.wav', '/sfx/flip-2.wav'],
  fold: ['/sfx/fold-1.wav?v=slide', '/sfx/fold-2.wav?v=slide', '/sfx/fold-3.wav?v=slide', '/sfx/fold-4.wav?v=slide'],
  chips: [
    '/sfx/chips-1.wav',
    '/sfx/chips-2.wav',
    '/sfx/chips-3.wav',
    '/sfx/chips-4.wav',
    '/sfx/chips-5.wav',
    '/sfx/chips-6.wav',
  ],
  check: ['/sfx/check-1.wav', '/sfx/check-2.wav'],
}

const SAMPLE_VOLUME = {
  deal: 0.82,
  flip: 0.75,
  fold: 0.84,
  chips: 0.72,
  check: 0.7,
}

let context = null
let muted = getFlag(PrefKey.muted, false)
let noiseBuffer = null
let unlocked = false
/** @type {Map<string, AudioBuffer[]>} */
const sampleBuffers = new Map()
let samplesLoading = null

function audio() {
  if (!context) {
    const Context = window.AudioContext ?? window.webkitAudioContext
    if (!Context) return null
    context = new Context()
  }
  return context
}

/** Shared context for UI speech so Safari can reuse the same gesture-unlocked audio session. */
export function getAudioContext() {
  return audio()
}

export function resumeAudioContext() {
  const ctx = audio()
  if (ctx && ctx.state !== 'running') ensureRunning(ctx).catch(() => {})
  return ctx
}

function ensureRunning(ctx) {
  if (ctx.state === 'running') return Promise.resolve(ctx)
  return ctx.resume().then(() => ctx)
}

async function loadSamples(ctx) {
  if (samplesLoading) return samplesLoading
  samplesLoading = (async () => {
    await Promise.all(
      Object.entries(SAMPLE_FILES).map(async ([name, urls]) => {
        const buffers = []
        for (const url of urls) {
          try {
            const res = await fetch(url)
            if (!res.ok) continue
            const raw = await res.arrayBuffer()
            buffers.push(await ctx.decodeAudioData(raw.slice(0)))
          } catch {
            // Keep synth fallback for this variant.
          }
        }
        if (buffers.length) sampleBuffers.set(name, buffers)
      }),
    )
  })()
  return samplesLoading
}

function playBuffer(ctx, buffer, at, volume, rate = 1) {
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = rate
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(volume, at)
  source.connect(gain)
  gain.connect(ctx.destination)
  source.start(at)
}

function pickBuffer(name) {
  const list = sampleBuffers.get(name)
  if (!list?.length) return null
  return list[Math.floor(Math.random() * list.length)]
}

function playSample(ctx, name, at, { volumeScale = 1, soft = false } = {}) {
  const buffer = pickBuffer(name)
  if (!buffer) return false
  const volume = (SAMPLE_VOLUME[name] ?? 0.8) * volumeScale
  const rate = 0.96 + Math.random() * 0.08

  if (name === 'chips') {
    // Soft flick: one quiet tap. Full toss: a few stacked collides.
    const n = soft ? 1 : 2 + Math.floor(Math.random() * 2)
    for (let i = 0; i < n; i++) {
      const clip = pickBuffer('chips')
      if (!clip) break
      playBuffer(
        ctx,
        clip,
        at + i * 0.045 + Math.random() * 0.015,
        volume * (1 - i * 0.12),
        soft ? 1.05 + Math.random() * 0.1 : 0.94 + Math.random() * 0.12,
      )
    }
    return true
  }

  playBuffer(ctx, buffer, at, volume, rate)
  return true
}

/** Browsers only allow audio after a gesture; call this from any pointer/key handler. */
export function unlockAudio() {
  if (muted) return
  const ctx = audio()
  if (!ctx) return
  ensureRunning(ctx).then(() => {
    loadSamples(ctx)
    if (unlocked) return
    unlocked = true
    // A tiny silent blip finishes the gesture unlock on Safari.
    const gain = ctx.createGain()
    gain.gain.value = 0.0001
    gain.connect(ctx.destination)
    const osc = ctx.createOscillator()
    osc.connect(gain)
    osc.start()
    osc.stop(ctx.currentTime + 0.01)
  })
}

export function isMuted() {
  return muted
}

export function setMuted(value) {
  muted = value
  setFlag(PrefKey.muted, Boolean(value))
  if (!value) unlockAudio()
}

function noise(ctx) {
  if (!noiseBuffer) {
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate)
    const data = noiseBuffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  }
  const source = ctx.createBufferSource()
  source.buffer = noiseBuffer
  return source
}

function envelope(ctx, at, peak, attack, decay) {
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, at)
  gain.gain.exponentialRampToValueAtTime(peak, at + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay)
  gain.connect(ctx.destination)
  return gain
}

function tone(ctx, at, frequency, { type = 'sine', peak = 0.2, attack = 0.005, decay = 0.2, slide = 1 } = {}) {
  const osc = ctx.createOscillator()
  osc.type = type
  osc.frequency.setValueAtTime(frequency, at)
  if (slide !== 1) osc.frequency.exponentialRampToValueAtTime(frequency * slide, at + attack + decay)
  osc.connect(envelope(ctx, at, peak, attack, decay))
  osc.start(at)
  osc.stop(at + attack + decay + 0.02)
}

function burst(ctx, at, { frequency, q = 1, peak = 0.3, attack = 0.002, decay = 0.06, type = 'bandpass' }) {
  const source = noise(ctx)
  const filter = ctx.createBiquadFilter()
  filter.type = type
  filter.frequency.value = frequency
  filter.Q.value = q
  source.connect(filter)
  filter.connect(envelope(ctx, at, peak, attack, decay))
  source.start(at, Math.random() * 0.3)
  source.stop(at + attack + decay + 0.02)
}

const SYNTH = {
  deal: (ctx, at) => {
    burst(ctx, at, { frequency: 1800, q: 0.55, peak: 0.22, attack: 0.004, decay: 0.09 })
    burst(ctx, at + 0.02, { frequency: 900, q: 0.7, peak: 0.12, attack: 0.01, decay: 0.12, type: 'lowpass' })
    tone(ctx, at, 380, { type: 'triangle', peak: 0.04, decay: 0.07, slide: 0.65 })
  },
  flip: (ctx, at) => {
    burst(ctx, at, { frequency: 2800, q: 1.1, peak: 0.22, decay: 0.07 })
    tone(ctx, at, 680, { type: 'triangle', peak: 0.08, decay: 0.1, slide: 1.4 })
  },
  chips: (ctx, at) => {
    for (let i = 0; i < 5; i++) {
      const t = at + i * 0.04 + Math.random() * 0.012
      tone(ctx, t, 2200 + Math.random() * 1100, { type: 'triangle', peak: 0.1, decay: 0.06 })
      burst(ctx, t, { frequency: 4800, q: 2.4, peak: 0.14, decay: 0.04 })
    }
  },
  check: (ctx, at) => {
    burst(ctx, at, { frequency: 160, q: 0.7, peak: 0.7, type: 'lowpass', decay: 0.09 })
    burst(ctx, at + 0.11, { frequency: 160, q: 0.7, peak: 0.55, type: 'lowpass', decay: 0.09 })
  },
  fold: (ctx, at) => {
    burst(ctx, at, { frequency: 3800, q: 0.8, peak: 0.2, attack: 0.002, decay: 0.05 })
    burst(ctx, at + 0.05, { frequency: 2200, q: 0.7, peak: 0.14, attack: 0.002, decay: 0.06 })
  },
  turn: (ctx, at) => {
    tone(ctx, at, 740, { peak: 0.16, decay: 0.22 })
    tone(ctx, at + 0.1, 1110, { peak: 0.14, decay: 0.32 })
  },
  win: (ctx, at) => {
    ;[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(ctx, at + i * 0.09, f, { peak: 0.14, decay: 0.32 }))
  },
}

export function playSound(name, delaySeconds = 0, { volumeScale = 1, soft = false } = {}) {
  if (muted) return
  const ctx = audio()
  if (!ctx) return
  ensureRunning(ctx).then(async () => {
    await loadSamples(ctx)
    const at = ctx.currentTime + delaySeconds
    if (SAMPLE_FILES[name] && playSample(ctx, name, at, { volumeScale, soft })) return
    // Synth fallback: scale via a quick one-shot gain wrapper isn't wired;
    // soft merge flicks skip the loud stacked synth burst.
    if (soft && name === 'chips') {
      const peak = 0.045 * volumeScale
      tone(ctx, at, 2400 + Math.random() * 800, { type: 'triangle', peak, decay: 0.05 })
      burst(ctx, at, { frequency: 4200, q: 2.2, peak: peak * 1.1, decay: 0.03 })
      return
    }
    SYNTH[name]?.(ctx, at)
  })
}
