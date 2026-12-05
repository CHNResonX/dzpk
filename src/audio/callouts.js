import { isMuted, unlockAudio } from './sfx.js'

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
let current = null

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
  for (const say of Object.keys(FILE)) {
    const audio = clip(say)
    audio?.load()
  }
}

function playClip(say) {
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
    audio.volume = 1
    const play = audio.play()
    if (play?.catch) play.catch(() => {})
    return true
  } catch {
    return false
  }
}

/** Speak NOW inside a click/space handler using pre-recorded English clips. */
export function speakCalloutNow(say) {
  if (isMuted() || !say) return
  unlockAudio()
  playClip(say)
}

/** Opponent / blind callouts after audio has been unlocked. */
export function speakCallout(say) {
  if (isMuted() || !say) return
  playClip(say)
}

export function stopSpeech() {
  if (!current) return
  current.pause()
  current.currentTime = 0
  current = null
}
