import { getAudioContext, isMuted, resumeAudioContext, unlockAudio } from './sfx.js'
import { PrefKey, getString, setString } from '../prefs.js'

const FILE = {
  check: '/callouts/check.wav',
  call: '/callouts/call.wav',
  fold: '/callouts/fold.wav',
  raise: '/callouts/raise.wav',
  bet: '/callouts/bet.wav',
  'all in': '/callouts/all-in.wav',
  'small blind': '/callouts/small-blind.wav',
  'big blind': '/callouts/big-blind.wav',
}

const cache = new Map()
const buffers = new Map()
const bufferLoads = new Map()
let current = null
let currentSource = null
let currentGain = null
let pendingSay = null
let resumeListener = null

/** 术语提示语音（荷官喊话）的播放音量，默认一半。 */
const DEFAULT_CALLOUT_VOLUME = 0.5

function clampVolume(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_CALLOUT_VOLUME
  return Math.min(1, Math.max(0, number))
}

function readStoredVolume() {
  const raw = getString(PrefKey.calloutVolume, '')
  if (raw === '') return DEFAULT_CALLOUT_VOLUME
  return clampVolume(raw)
}

let calloutVolume = readStoredVolume()

export function getCalloutVolume() {
  return calloutVolume
}

export function setCalloutVolume(value) {
  calloutVolume = clampVolume(value)
  setString(PrefKey.calloutVolume, String(calloutVolume))
  // 正在播的那一条也跟着变，不必等下一句。
  if (currentGain) currentGain.gain.value = calloutVolume
  if (current) current.volume = calloutVolume
  return calloutVolume
}

/** Map Chinese seat action labels to the English table call, spoken phrase, and gloss. */
export function calloutFor(lastAction) {
  if (!lastAction) return null
  if (lastAction === '盖牌' || lastAction === '弃牌') {
    return { word: 'FOLD', zh: '盖牌', explain: '放弃这手牌', say: 'fold', tone: 'fold' }
  }
  if (lastAction === '过牌') {
    return { word: 'CHECK', zh: '过牌', explain: '不下注，把行动权交给下家', say: 'check', tone: 'check' }
  }
  if (lastAction === '全下') {
    return { word: 'ALL-IN', zh: '全下', explain: '把剩余筹码全部投入', say: 'all in', tone: 'allin' }
  }
  if (lastAction.startsWith('跟注')) {
    return { word: 'CALL', zh: '跟注', explain: '跟上别人已经下的注额', say: 'call', tone: 'call' }
  }
  if (lastAction.startsWith('下注')) {
    return { word: 'BET', zh: '下注', explain: '这一轮还没人下注，你先开火', say: 'bet', tone: 'raise' }
  }
  if (lastAction.startsWith('加注')) {
    return { word: 'RAISE', zh: '加注', explain: '在别人的注上再抬高', say: 'raise', tone: 'raise' }
  }
  if (lastAction.startsWith('小盲')) {
    return { word: 'SMALL BLIND', zh: '小盲注', explain: '按钮左手边强制下的小额盲注', say: 'small blind', tone: 'blind' }
  }
  if (lastAction.startsWith('大盲')) {
    return { word: 'BIG BLIND', zh: '大盲注', explain: '通常是小盲的两倍，强制盲注', say: 'big blind', tone: 'blind' }
  }
  return null
}

export function calloutForAction(action, legal = null) {
  if (!action?.type) return null
  if (action.type === 'fold') return calloutFor('盖牌')
  if (action.type === 'check') return calloutFor('过牌')
  if (action.type === 'call') return calloutFor('跟注')
  if (action.type === 'allin') return calloutFor('全下')
  if (action.type === 'raise') return calloutFor(legal?.isBet ? '下注' : '加注')
  return null
}

function clip(say) {
  const src = FILE[say]
  if (!src) return null
  let audio = cache.get(say)
  if (!audio) {
    audio = new Audio(src)
    audio.preload = 'auto'
    cache.set(say, audio)
  }
  return audio
}

/** Prefetch clips after the first gesture so the next action plays instantly. */
export function unlockSpeech() {
  unlockAudio()
  const ctx = getAudioContext()
  if (!ctx) {
    for (const say of Object.keys(FILE)) clip(say)?.load()
    return
  }
  for (const say of Object.keys(FILE)) loadBuffer(say, ctx)
  resumeAndFlush(ctx)
}

function resumeAndFlush(ctx) {
  if (ctx.state === 'running') {
    playPending(ctx)
    return
  }
  if (!resumeListener) {
    resumeListener = () => {
      if (ctx.state !== 'running') return
      ctx.removeEventListener('statechange', resumeListener)
      resumeListener = null
      playPending(ctx)
    }
    ctx.addEventListener('statechange', resumeListener)
  }
  resumeAudioContext()
}

function loadBuffer(say, ctx) {
  if (buffers.has(say)) return Promise.resolve(buffers.get(say))
  if (bufferLoads.has(say)) return bufferLoads.get(say)
  const src = FILE[say]
  if (!src) return Promise.resolve(null)
  const loading = fetch(src)
    .then((response) => {
      if (!response.ok) throw new Error(`callout audio ${response.status}`)
      return response.arrayBuffer()
    })
    .then((data) => ctx.decodeAudioData(data.slice(0)))
    .then((buffer) => {
      buffers.set(say, buffer)
      return buffer
    })
    .catch(() => null)
    .finally(() => bufferLoads.delete(say))
  bufferLoads.set(say, loading)
  return loading
}

function playBuffer(ctx, say, buffer) {
  if (currentSource) {
    try { currentSource.stop() } catch { /* already ended */ }
  }
  const source = ctx.createBufferSource()
  const gain = ctx.createGain()
  source.buffer = buffer
  gain.gain.value = calloutVolume
  source.connect(gain)
  gain.connect(ctx.destination)
  source.onended = () => {
    if (currentSource === source) {
      currentSource = null
      currentGain = null
    }
  }
  currentSource = source
  currentGain = gain
  current = null
  source.start()
}

function playPending(ctx) {
  if (!pendingSay || ctx.state !== 'running') return
  const say = pendingSay
  const buffer = buffers.get(say)
  if (!buffer) {
    loadBuffer(say, ctx).then((loaded) => {
      if (loaded && pendingSay === say) playPending(ctx)
    })
    return
  }
  pendingSay = null
  playBuffer(ctx, say, buffer)
}

function playClip(say) {
  const ctx = getAudioContext()
  if (ctx) {
    const buffer = buffers.get(say)
    if (ctx.state === 'running' && buffer) {
      playBuffer(ctx, say, buffer)
      return true
    }
    pendingSay = say
    if (ctx.state === 'running') loadBuffer(say, ctx).then(() => playPending(ctx))
    else resumeAndFlush(ctx)
    return true
  }
  const audio = clip(say)
  if (!audio) return false
  try {
    if (current && current !== audio) {
      current.pause()
      current.currentTime = 0
    }
    current = audio
    audio.pause()
    audio.currentTime = 0
    audio.volume = calloutVolume
    const play = audio.play()
    if (play?.catch) play.catch(() => { pendingSay = say })
    return true
  } catch {
    return false
  }
}

/** Speak NOW inside a click/space handler using pre-recorded English clips. */
export function speakCalloutNow(say) {
  if (isMuted() || !say) return
  unlockSpeech()
  playClip(say)
}

/** Opponent / blind callouts after audio has been unlocked. */
export function speakCallout(say) {
  if (isMuted() || !say) return
  playClip(say)
}

export function stopSpeech() {
  pendingSay = null
  if (currentSource) {
    try { currentSource.stop() } catch { /* already ended */ }
    currentSource = null
  }
  currentGain = null
  if (!current) return
  current.pause()
  current.currentTime = 0
  current = null
}
