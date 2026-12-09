<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoomStore } from '../stores/room.js'
import { PrefKey, getFlag, setFlag } from '../prefs.js'
import UiButton from './UiButton.vue'

const store = useRoomStore()
const props = defineProps({
  /** 进入牌桌自动开麦；浏览器拒绝（多因缺少用户手势）时静默降级为手动。 */
  autoJoin: { type: Boolean, default: true },
})
const joined = ref(false)
/**
 * 麦克风开关：开=正常说话，关=仍然待在语音里但本端静音。
 * 记住上次选择（localStorage），默认开麦，所以 muted 由它推导。
 */
const micOn = ref(getFlag(PrefKey.voiceMicOn, true))
const muted = computed(() => !micOn.value)

/** 把持久化的麦克风状态套到本地音轨上。 */
function applyMicToTracks() {
  for (const track of localStream?.getAudioTracks?.() ?? []) track.enabled = micOn.value
}
/** 语音链路正在自愈（重连 / 重新协商），UI 只显示旋转动画，不弹文字。 */
const reconnecting = ref(false)
const peerRows = ref([])
const canConnect = computed(() => Boolean(store.roomCode) && store.connection === 'open')

/** 所有语音异常只写控制台，界面上不提示文字（用户要求）。 */
function voiceLog(level, message, detail) {
  const log = console[level] ?? console.log
  if (detail === undefined) log('[voice]', message)
  else log('[voice]', message, detail)
}

function voiceSnapshot(peer) {
  const connection = peer?.connection
  if (!connection) return null
  return {
    id: peer.id,
    name: peer.name,
    connectionState: connection.connectionState,
    iceConnectionState: connection.iceConnectionState,
    iceGatheringState: connection.iceGatheringState,
    signalingState: connection.signalingState,
    /** 实际打通的通路：host=局域网直连，srflx=STUN 打洞，relay=走 TURN。 */
    path: peer.path || null,
    restarts: peer.restarts,
    rebuilds: peer.rebuilds,
    mediaStalls: peer.mediaStalls,
    inboundSilentMs: Date.now() - peer.lastInboundAt,
  }
}

/** 语音心跳：定时上报「我还在麦上」，并顺带拉最新成员表。 */
const VOICE_PING_MS = 8000
/** 本端巡检：连接状态 + 媒体流健康度。 */
const POLL_MS = 800
const CONNECT_TIMEOUT_MS = 12000
/** 对方在说话时理论上一直有 RTP；超过这个时间完全收不到包才认为链路僵死。 */
const MEDIA_STALL_MS = 45000
/** disconnected 属于可自愈状态，先给一段时间观察。 */
const DISCONNECT_GRACE_MS = 4000
const RESTART_COOLDOWN_MS = 5000
const MAX_RESTARTS = 4
const MAX_REBUILDS = 3
const SPEAKING_LEVEL = 0.035

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

function readIceServers() {
  try {
    const raw = import.meta.env?.VITE_ICE_SERVERS
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length) return parsed
    }
  } catch {
    // 配置写错就退回默认 STUN，不影响通话
  }
  return DEFAULT_ICE_SERVERS
}

const LOCAL_ICE_SERVERS = readIceServers()

/** 优先用房间服下发的 TURN/STUN（支持运维补 TURN），再叠加本地默认 STUN。 */
function iceConfig() {
  const fromServer = Array.isArray(store.iceServers) ? store.iceServers : []
  const seen = new Set()
  const iceServers = []
  for (const server of [...LOCAL_ICE_SERVERS, ...fromServer]) {
    if (!server?.urls) continue
    const key = JSON.stringify(server)
    if (seen.has(key)) continue
    seen.add(key)
    iceServers.push(server)
  }
  return { iceServers }
}

let localStream = null
let lastEventSeq = 0
let pollTimer = null
let pingTimer = null
let unlistenPlayback = null
const peers = new Map()

function isOfferer(peerId) {
  // 固定一方发 offer，避免双边同时协商产生 glare。
  return store.playerId.localeCompare(peerId) < 0
}

/** 显示旋转动画并保持一小段时间，避免状态抖动导致动画一闪一闪。 */
let reconnectingUntil = 0
let reconnectingSince = 0
let reconnectingReason = ''
let lastStuckLogAt = 0

function markReconnecting(ms = 3000, reason = '') {
  reconnectingUntil = Math.max(reconnectingUntil, Date.now() + ms)
  if (reason) reconnectingReason = reason
  if (reconnecting.value) return
  reconnecting.value = true
  reconnectingSince = Date.now()
  voiceLog('info', '语音进入重连/等待连接', reason || undefined)
}

function settleReconnecting(now) {
  if (!reconnecting.value) return
  if (now < reconnectingUntil) return
  const healthy =
    joined.value &&
    store.connection === 'open' &&
    [...peers.values()].every((peer) => peer.connection.connectionState === 'connected')
  if (!healthy) return
  const lasted = reconnectingSince ? now - reconnectingSince : 0
  reconnecting.value = false
  reconnectingUntil = 0
  reconnectingSince = 0
  reconnectingReason = ''
  if (lasted > 2500) {
    voiceLog('info', `语音已恢复正常（重连持续 ${Math.round(lasted / 1000)} 秒）`)
  }
}

function showError(message, detail) {
  // 需要玩家手动处理的问题（麦克风被拒等）不显示转圈，只落控制台。
  voiceLog('error', message, detail)
}

function showNotice(message, detail) {
  voiceLog('warn', message, detail)
  markReconnecting(3000, message)
}

function clearAlerts() {
  // 错误现在只落控制台，这里仅重置动画状态。
  reconnecting.value = false
  reconnectingUntil = 0
  reconnectingSince = 0
  reconnectingReason = ''
}

function syncPeerCount() {
  peerRows.value = [...peers.values()].map((peer) => ({
    id: peer.id,
    name: peer.name || '玩家',
    muted: peer.muted,
    speaking: peer.speaking,
  }))
}

function tryPlayAudio(peer) {
  const audio = peer?.audio
  if (!audio?.srcObject) return
  const playing = audio.play?.()
  if (!playing?.then) return
  playing
    .then(() => {
      peer.playbackBlocked = false
    })
    .catch(() => {
      peer.playbackBlocked = true
      voiceLog('warn', '远端音频被浏览器拦截，点一下页面后会自动补播放', voiceSnapshot(peer))
      armPlaybackUnlock()
    })
}

/** 浏览器自动播放策略会拦截远端音频，等玩家第一次操作时补一次播放。 */
function armPlaybackUnlock() {
  if (unlistenPlayback || typeof document === 'undefined') return
  const retry = () => {
    let blocked = false
    for (const peer of peers.values()) {
      if (!peer.audio?.srcObject) continue
      try {
        const playing = peer.audio.play?.()
        if (playing?.catch) playing.catch(() => (blocked = true))
        else peer.playbackBlocked = false
      } catch {
        blocked = true
      }
    }
    if (!blocked) {
      unlistenPlayback?.()
      unlistenPlayback = null
    }
  }
  const events = ['pointerdown', 'keydown', 'touchstart']
  for (const name of events) document.addEventListener(name, retry, true)
  unlistenPlayback = () => {
    for (const name of events) document.removeEventListener(name, retry, true)
  }
}

function togglePeerMute(peerId) {
  const peer = peers.get(peerId)
  if (!peer) return
  peer.muted = !peer.muted
  peer.audio.muted = peer.muted
  if (peer.muted) peer.speaking = false
  syncPeerCount()
}

function closePeer(peerId) {
  const peer = peers.get(peerId)
  if (!peer) return
  peer.connection.ontrack = null
  peer.connection.onicecandidate = null
  peer.connection.onicegatheringstatechange = null
  peer.connection.onconnectionstatechange = null
  try {
    peer.connection.close()
  } catch {
    // ignore
  }
  peer.audio?.pause()
  if (peer.audio) {
    peer.audio.srcObject = null
    peer.audio.remove()
  }
  peers.delete(peerId)
  syncPeerCount()
}

function closePeers() {
  for (const peerId of [...peers.keys()]) closePeer(peerId)
}

function stopLoops() {
  clearInterval(pollTimer)
  clearInterval(pingTimer)
  pollTimer = null
  pingTimer = null
}

function clearVoice(notifyServer = true) {
  if (joined.value && notifyServer && store.roomCode) store.leaveVoice()
  stopLoops()
  joined.value = false
  reconnecting.value = false
  reconnectingUntil = 0
  reconnectingSince = 0
  reconnectingReason = ''
  lastStuckLogAt = 0
  closePeers()
  try {
    unlistenPlayback?.()
  } catch {
    // ignore
  }
  unlistenPlayback = null
  for (const track of localStream?.getTracks?.() ?? []) track.stop()
  localStream = null
}

function createPeer(peerId, name = '') {
  if (!peerId || peerId === store.playerId) return null
  const existing = peers.get(peerId)
  if (existing) {
    if (name) existing.name = name
    return existing
  }

  const connection = new RTCPeerConnection(iceConfig())
  const audio = document.createElement('audio')
  audio.autoplay = true
  audio.playsInline = true
  audio.setAttribute('aria-hidden', 'true')
  audio.style.display = 'none'
  document.body.append(audio)

  const now = Date.now()
  const peer = {
    id: peerId,
    name,
    connection,
    audio,
    pendingCandidates: [],
    muted: false,
    speaking: false,
    createdAt: now,
    lastOfferAt: 0,
    lastInboundBytes: 0,
    lastInboundAt: now,
    healthySince: 0,
    disconnectedAt: 0,
    restartAt: 0,
    restarts: 0,
    rebuilds: 0,
    mediaStalls: 0,
    offering: null,
  }
  peers.set(peerId, peer)
  syncPeerCount()

  for (const track of localStream?.getTracks?.() ?? []) {
    connection.addTrack(track, localStream)
  }
  connection.onicecandidate = ({ candidate }) => {
    if (candidate) {
      store.sendVoiceSignal(peerId, {
        type: 'candidate',
        candidate: candidate.toJSON?.() ?? candidate,
      })
    }
  }
  // 收集完成后提示本端有哪些候选类型；没有 relay 说明没配 TURN，跨网络会连不上。
  connection.onicegatheringstatechange = () => {
    if (connection.iceGatheringState !== 'complete') return
    connection
      .getStats()
      .then((stats) => {
        const types = new Set()
        stats.forEach((report) => {
          if (report.type === 'local-candidate') types.add(report.candidateType)
        })
        const list = [...types]
        const hint = types.has('relay')
          ? ''
          : '（没有 relay 候选：跨网络/手机流量下可能连不上，需要在服务器配 TURN）'
        voiceLog('info', `本端 ICE 候选类型：${list.join('/') || '无'}${hint}`)
      })
      .catch(() => {})
  }
  connection.ontrack = ({ streams, track }) => {
    if (streams?.[0]) audio.srcObject = streams[0]
    else if (track) {
      const stream = audio.srcObject instanceof MediaStream ? audio.srcObject : new MediaStream()
      stream.addTrack(track)
      audio.srcObject = stream
    }
    tryPlayAudio(peer)
  }
  connection.onconnectionstatechange = () => {
    const state = connection.connectionState
    if (state === 'connected') {
      peer.disconnectedAt = 0
      peer.lastInboundAt = Date.now()
    }
  }
  return peer
}

function sendOffer(peer, { iceRestart = false } = {}) {
  if (!peer) return Promise.resolve()
  if (peer.offering) return peer.offering
  const connection = peer.connection
  peer.offering = (async () => {
    try {
      if (connection.signalingState === 'closed') return
      if (connection.signalingState !== 'stable') {
        try {
          await connection.setLocalDescription({ type: 'rollback' })
        } catch {
          // 已经在 stable 就无需回滚
        }
        if (connection.signalingState !== 'stable') return
      }
      const offer = await connection.createOffer({ iceRestart, offerToReceiveAudio: true })
      await connection.setLocalDescription(offer)
      peer.lastOfferAt = Date.now()
      // 每轮协商重新计时，建连超时按最近一次 offer 算。
      peer.createdAt = peer.lastOfferAt
      store.sendVoiceSignal(peer.id, {
        type: 'description',
        description: connection.localDescription,
      })
    } catch (error) {
      showNotice('创建 offer 失败', { ...voiceSnapshot(peer), error: String(error) })
    } finally {
      peer.offering = null
    }
  })()
  return peer.offering
}

/** 重建整条 PeerConnection，用于反复失败后的最后一档修复。 */
function rebuildPeer(peer) {
  const { id, name } = peer
  const rebuilds = (peer.rebuilds || 0) + 1
  if (rebuilds > MAX_REBUILDS) {
    showError('语音连接多次重建仍失败，请断开后重新连接', voiceSnapshot(peer))
    closePeer(id)
    return
  }
  showNotice(`重建语音连接（第 ${rebuilds} 次）`, voiceSnapshot(peer))
  markReconnecting(6000, '重建语音连接')
  closePeer(id)
  const next = createPeer(id, name)
  if (!next) return
  next.rebuilds = rebuilds
  if (isOfferer(id)) void sendOffer(next, { iceRestart: true })
  else store.sendVoiceSignal(id, { type: 'restart' })
}

function restartPeer(peer, reason = '', { silent = false } = {}) {
  const now = Date.now()
  if (now - peer.restartAt < RESTART_COOLDOWN_MS) return
  peer.restartAt = now
  peer.restarts += 1
  // 媒体静默可能只是对方临时没发包，前几次静默修复，不打扰界面。
  if (!silent) markReconnecting(6000, reason || '重新协商')
  voiceLog('warn', `语音重新协商（${reason || 'unknown'}）`, voiceSnapshot(peer))
  if (peer.restarts > MAX_RESTARTS) {
    rebuildPeer(peer)
    return
  }
  if (isOfferer(peer.id)) void sendOffer(peer, { iceRestart: true })
  else {
    peer.createdAt = now
    store.sendVoiceSignal(peer.id, { type: 'restart' })
  }
}

async function acceptSignal(peerId, signal) {
  if (!signal) return
  let peer = peers.get(peerId)
  if (!peer) {
    if (signal.type === 'candidate') return
    peer = createPeer(peerId)
  }
  if (!peer) return
  const connection = peer.connection

  try {
    if (signal.type === 'candidate') {
      if (connection.remoteDescription) await connection.addIceCandidate(signal.candidate)
      else if (peer.pendingCandidates.length < 200) peer.pendingCandidates.push(signal.candidate)
      return
    }

    if (signal.type === 'restart') {
      // 只有固定 offer 方负责重发 offer，避免双方同时协商。
      if (!isOfferer(peerId)) return
      if (Date.now() - peer.lastOfferAt < 8000) return
      peer.restartAt = 0
      await sendOffer(peer, { iceRestart: true })
      return
    }

    if (signal.type !== 'description' || !signal.description) return
    const description = signal.description

    if (description.type === 'offer') {
      if (connection.signalingState !== 'stable') {
        try {
          await connection.setLocalDescription({ type: 'rollback' })
        } catch {
          // 无法回滚就让下面的 setRemoteDescription 自己报错
        }
      }
      await connection.setRemoteDescription(description)
      peer.createdAt = Date.now()
      for (const candidate of peer.pendingCandidates.splice(0)) {
        try {
          await connection.addIceCandidate(candidate)
        } catch {
          // 过期候选直接丢弃
        }
      }
      const answer = await connection.createAnswer()
      await connection.setLocalDescription(answer)
      store.sendVoiceSignal(peerId, {
        type: 'description',
        description: connection.localDescription,
      })
      return
    }

    if (description.type === 'answer') {
      if (connection.signalingState !== 'have-local-offer') return
      await connection.setRemoteDescription(description)
      for (const candidate of peer.pendingCandidates.splice(0)) {
        try {
          await connection.addIceCandidate(candidate)
        } catch {
          // ignore
        }
      }
    }
  } catch (error) {
    showNotice('语音信令处理失败', {
      peerId,
      type: signal?.type,
      descriptionType: signal?.description?.type,
      signalingState: connection.signalingState,
      error: String(error),
    })
  }
}

function ensurePeer(peerId, name) {
  const existing = peers.get(peerId)
  if (existing) {
    if (name) existing.name = name
    return existing
  }
  const peer = createPeer(peerId, name)
  if (peer && isOfferer(peerId)) void sendOffer(peer)
  return peer
}

function applyRoster(list) {
  const ids = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    if (!item?.id || item.id === store.playerId) continue
    ids.add(item.id)
    ensurePeer(item.id, item.name)
  }
  for (const peerId of [...peers.keys()]) if (!ids.has(peerId)) closePeer(peerId)
}

function handleVoiceEvent(event) {
  if (!joined.value || !event || event._seq === lastEventSeq) return
  lastEventSeq = event._seq
  if (event.type === 'voiceRoster') {
    applyRoster(event.peers)
  } else if (event.type === 'voicePong') {
    if (!event.self) {
      // 房间服已经把我们判为掉麦，重新上报一次。
      showNotice('房间服判定本端已掉麦，重新上报语音')
      store.joinVoice()
      return
    }
    applyRoster(event.peers)
  } else if (event.type === 'voicePeer' && event.peer?.id) {
    if (event.joined) ensurePeer(event.peer.id, event.peer.name)
    else closePeer(event.peer.id)
  } else if (event.type === 'voiceSignal' && event.peerId) {
    void acceptSignal(event.peerId, event.signal)
  }
}

function sendPing() {
  if (!joined.value) return
  if (store.connection !== 'open') return
  store.keepVoiceAlive()
}

/** 诊断用：控制台执行 window.__dzpkVoice() 可看当前语音链路快照。 */
function logVoiceStatus() {
  const list = [...peers.values()].map(voiceSnapshot)
  voiceLog('info', `语音状态（${joined.value ? '在麦上' : '未开麦'}）`, {
    signaling: store.connection,
    reconnecting: reconnecting.value,
    reconnectingReason: reconnectingReason || null,
    reconnectingSeconds: reconnectingSince ? Math.round((Date.now() - reconnectingSince) / 1000) : 0,
    muted: muted.value,
    iceServers: iceConfig().iceServers,
    peers: list,
  })
  return list
}

if (typeof window !== 'undefined') window.__dzpkVoice = logVoiceStatus

/** 切回前台立刻补一次心跳 + 巡检，后台节流造成的漏检尽快恢复。 */
function handleVisible() {
  if (!joined.value) return
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
  sendPing()
  void pollPeers()
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', handleVisible)
  window.addEventListener('online', handleVisible)
}

function checkConnection(peer, now) {
  const state = peer.connection.connectionState
  if (state === 'connected') {
    peer.disconnectedAt = 0
    return true
  }
  if (state === 'failed') {
    restartPeer(peer, 'failed')
    return false
  }
  if (state === 'disconnected') {
    if (!peer.disconnectedAt) peer.disconnectedAt = now
    if (now - peer.disconnectedAt > DISCONNECT_GRACE_MS) restartPeer(peer, 'disconnected')
    return false
  }
  // 非 offer 方如果还没收到过 offer，说明对方没发起协商，早点催一次；已经收到 offer 就按正常建连时间等。
  const waitingForOffer = !peer.connection.remoteDescription
  const timeout = waitingForOffer ? 6000 : CONNECT_TIMEOUT_MS
  if (now - peer.createdAt > timeout) restartPeer(peer, 'timeout')
  return false
}

let polling = false

async function pollPeers() {
  if (polling || !joined.value) return
  polling = true
  try {
    await runPeerPoll()
  } finally {
    polling = false
  }
}

async function runPeerPoll() {
  const now = Date.now()
  let changed = false
  // 只有「信令断开」或「某条语音连接不是 connected」才显示转圈；原因写进控制台。
  const reasons = []
  if (store.connection !== 'open') reasons.push(`信令连接 ${store.connection}`)
  for (const peer of peers.values()) {
    const state = peer.connection.connectionState
    if (state !== 'connected') reasons.push(`${peer.name || '对方'} ${state}`)
  }
  if (reasons.length) markReconnecting(1500, reasons.join('，'))
  for (const peer of [...peers.values()]) {
    if (peer.connection.connectionState === 'closed') {
      closePeer(peer.id)
      continue
    }
    if (!checkConnection(peer, now)) continue
    if (typeof document !== 'undefined' && document.hidden) continue

    let stats
    try {
      stats = await peer.connection.getStats()
    } catch {
      continue
    }

    let bytes = peer.lastInboundBytes
    let energy = null
    let duration = null
    let level = null
    let selectedPairId = null
    const candidates = new Map()
    stats.forEach((report) => {
      if (report.type === 'candidate') candidates.set(report.id, report)
      if (report.type === 'transport' && report.selectedCandidatePairId) {
        selectedPairId = report.selectedCandidatePairId
      }
      if (report.type !== 'inbound-rtp') return
      if (report.kind !== 'audio' && report.mediaType !== 'audio') return
      if (report.bytesReceived != null) bytes = Number(report.bytesReceived)
      if (report.totalAudioEnergy != null) energy = report.totalAudioEnergy
      if (report.totalSamplesDuration != null) duration = report.totalSamplesDuration
      if (report.audioLevel != null) level = report.audioLevel
    })

    // 记录实际打通的通路类型：host 直连 / srflx 打洞 / relay 中继。
    let pair = selectedPairId ? stats.get(selectedPairId) : null
    if (!pair) {
      stats.forEach((report) => {
        if (!pair && report.type === 'candidate-pair' && report.state === 'succeeded') pair = report
      })
    }
    if (pair) {
      const local = candidates.get(pair.localCandidateId)
      const remote = candidates.get(pair.remoteCandidateId)
      const path = [local?.candidateType, remote?.candidateType].filter(Boolean).join('<->')
      if (path && peer.path !== path) {
        peer.path = path
        voiceLog('info', `语音通路已建立：${path}`, voiceSnapshot(peer))
      }
    }

    // 媒体流心跳：只要能持续收到 RTP，就认为链路活着（静音时也有静音包）。
    const mediaChanged = bytes !== peer.lastInboundBytes
    if (mediaChanged) {
      peer.lastInboundBytes = bytes
      peer.lastInboundAt = now
      peer.mediaStalls = 0
      if (!peer.healthySince) peer.healthySince = now
      if (peer.restarts && now - peer.healthySince > 15000) {
        peer.restarts = 0
        peer.rebuilds = 0
      }
    } else {
      peer.healthySince = 0
      if (now - peer.lastInboundAt > MEDIA_STALL_MS) {
        peer.mediaStalls = (peer.mediaStalls || 0) + 1
        // 第一次静默自愈不显示转圈，连续两次以上才提示正在重连。
        restartPeer(peer, `media-stall×${peer.mediaStalls}`, {
          silent: peer.mediaStalls < 2,
        })
        continue
      }
    }

    const delta = energy != null && peer.lastEnergy != null ? energy - peer.lastEnergy : 0
    const elapsed = duration != null && peer.lastDuration != null ? duration - peer.lastDuration : 0
    const audioLevel = level ?? (elapsed > 0 ? Math.sqrt(Math.max(0, delta / elapsed)) : 0)
    if (energy != null) peer.lastEnergy = energy
    if (duration != null) peer.lastDuration = duration

    const speaking =
      !peer.muted && audioLevel > SPEAKING_LEVEL && now - (peer.lastSpeechAt || 0) < 900
    if (audioLevel > SPEAKING_LEVEL) peer.lastSpeechAt = now
    if (peer.speaking !== speaking) {
      peer.speaking = speaking
      changed = true
    }
  }
  if (changed) syncPeerCount()
  settleReconnecting(now)
  // 转圈超过 20 秒说明一直没连上，隔 20 秒打一次快照，方便在控制台定位卡在哪一步。
  if (reconnecting.value && reconnectingSince && now - reconnectingSince > 20000) {
    if (now - lastStuckLogAt > 20000) {
      lastStuckLogAt = now
      voiceLog('warn', `语音仍在重连（已 ${Math.round((now - reconnectingSince) / 1000)} 秒）`, {
        reason: reconnectingReason,
        signaling: store.connection,
        peers: [...peers.values()].map(voiceSnapshot),
      })
    }
  }
}

async function connectVoice() {
  clearAlerts()
  if (!joined.value) {
    await startVoice({ silent: false })
    return
  }

  clearVoice()
}

/** 打开麦克风并加入语音；silent=true 时不弹错误，用于进桌自动开麦。 */
async function startVoice({ silent = false } = {}) {
  if (joined.value || !canConnect.value) return false
  if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
    if (!silent) showError('当前浏览器不支持语音通话')
    return false
  }
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
    joined.value = true
    // 沿用上次的麦克风开关：上次关麦就静音进语音。
    applyMicToTracks()
    store.joinVoice()
    sendPing()
    markReconnecting(4000)
    return true
  } catch (cause) {
    if (silent) {
      // Safari 等浏览器要求用户手势才能开麦：不打扰玩家，等他自己点一下。
      voiceLog('info', '自动开麦被浏览器拦截，等待手动点击', cause?.name)
      return false
    }
    showError('麦克风开启失败', {
      name: cause?.name,
      message: cause?.message,
    })
    return false
  }
}

/**
 * 进桌自动开麦：牌桌信令连着、且玩家没关掉这个偏好时尝试一次。
 * 只尝试一次，失败后交给玩家手动点击，避免反复弹权限框。
 */
let autoJoinTried = false
let autoJoinCode = ''
watch(
  [canConnect, () => props.autoJoin, () => store.roomCode],
  ([connected, auto, code]) => {
    if (!code) return
    // 换桌则重新给一次自动开麦机会。
    if (code !== autoJoinCode) {
      autoJoinCode = code
      autoJoinTried = false
    }
    if (!auto || !connected || joined.value || autoJoinTried) return
    autoJoinTried = true
    void startVoice({ silent: true })
  },
  { immediate: true },
)

function toggleMicrophone() {
  if (!joined.value) return
  micOn.value = !micOn.value
  // 记住这次选择，下次进桌 / 刷新后沿用。
  setFlag(PrefKey.voiceMicOn, micOn.value)
  applyMicToTracks()
}

watch(() => store.voiceEvent, handleVoiceEvent)

watch(
  () => store.connection,
  (connection, previous) => {
    if (!joined.value) return
    if (connection === 'open') {
      if (previous && previous !== 'open') {
        // 信令重连后旧连接全部作废，重新拉一次成员表。
        voiceLog('info', '牌桌信令已恢复，重建语音连接')
        closePeers()
        store.joinVoice()
        sendPing()
      }
      return
    }
    markReconnecting(4000)
    voiceLog('warn', '牌桌信令断开，语音等待重连', { connection })
    closePeers()
  },
)

watch(
  () => store.roomCode,
  (code) => {
    if (!code && joined.value) clearVoice(false)
  },
)

watch(joined, (active) => {
  stopLoops()
  if (!active) return
  pollTimer = setInterval(() => {
    void pollPeers()
  }, POLL_MS)
  pingTimer = setInterval(sendPing, VOICE_PING_MS)
  void pollPeers()
})

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisible)
    window.removeEventListener('online', handleVisible)
  }
  clearVoice()
})
</script>

<template>
  <div class="room-voice" :class="{ 'is-live': joined, 'is-muted': muted }">
    <UiButton
      class="voice-button speaker-button"
      :class="{ active: joined }"
      :disabled="!joined && !canConnect"
      :aria-pressed="joined"
      :aria-busy="reconnecting"
      :title="reconnecting ? '语音重连中…' : joined ? '断开语音' : '连接语音'"
      @click="connectVoice"
    >
      <img src="/svgs/laba.svg" alt="" />
    </UiButton>
    <UiButton class="voice-button mic-button" :class="{ active: joined && !muted }" :disabled="!joined" :aria-pressed="joined && !muted" :title="joined ? (muted ? '开启麦克风' : '关闭麦克风') : '先连接语音'" @click="toggleMicrophone">
      <img src="/svgs/mai.svg" alt="" />
    </UiButton>
    <div v-if="joined && reconnecting" class="voice-loading" role="status" aria-label="语音重连中">
      <span class="voice-spinner" aria-hidden="true"></span>
    </div>
    <div v-else-if="joined && peerRows.length" class="voice-list" aria-label="房间语音成员">
      <div v-for="peer in peerRows" :key="peer.id" class="voice-peer" :class="{ speaking: peer.speaking }">
        <UiButton class="peer-speaker" :class="{ muted: peer.muted, speaking: peer.speaking }" :aria-label="peer.muted ? `取消静音${peer.name}` : `静音${peer.name}`" @click="togglePeerMute(peer.id)">
          <img src="/svgs/laba.svg" alt="" />
        </UiButton>
        <span>{{ peer.name }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.room-voice {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  width: 36px;
  flex: 0 0 36px;
}

.voice-button {
  position: relative;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: 36px;
  height: 36px;
  min-height: 36px;
  min-width: 36px;
  flex: 0 0 36px;
  padding: 0;
  margin: 0;
  line-height: 0;
  appearance: none;
  transform: none;
  transition: none;
  border: 1px solid var(--brand-outline, #7896a5);
  border-radius: 9px;
  background: var(--brand-info-surface, rgba(15, 27, 37, 0.88));
  color: #fff;
}

.voice-button img { width: 19px; height: 19px; object-fit: contain; filter: brightness(0) invert(1); }
.voice-button.active { border-color: #7acb98; }
.mic-button:not(.active) img { opacity: .72; }
.voice-button.is-disabled { filter: brightness(.72); }
.voice-button:active { transform: none; }

/* 语音重连中：列表隐藏，只在按钮宽度内居中显示圆形加载动画。 */
.voice-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  min-height: 18px;
}
.voice-spinner {
  display: block;
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.22);
  border-top-color: #ffd479;
  animation: voice-spin 0.9s linear infinite;
  pointer-events: none;
}
@keyframes voice-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .voice-spinner { animation-duration: 2.4s; }
}

.voice-list {
  display: grid;
  justify-items: end;
  gap: 3px;
  min-width: max-content;
  align-self: flex-end;
  /* 满员（最多 9 人）时封顶，避免长列表压到牌桌；超出部分内部滚动。 */
  max-height: min(46vh, 210px);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.voice-peer { display: flex; align-items: center; gap: 3px; color: #fff; font-size: 12px; line-height: 1.3; }
.voice-peer.speaking { color: #61ce89; }
.peer-speaker { display: grid; place-items: center; width: 20px; height: 20px; min-height: 20px; padding: 2px; border: 0; background: transparent; }
.peer-speaker img { width: 15px; height: 15px; object-fit: contain; filter: brightness(0) invert(1); }
.peer-speaker.muted img { filter: brightness(0) saturate(100%) invert(22%) sepia(85%) saturate(4400%) hue-rotate(340deg) brightness(95%); }
.peer-speaker.speaking img { filter: brightness(0) saturate(100%) invert(76%) sepia(29%) saturate(726%) hue-rotate(85deg) brightness(96%); }

@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .voice-button { width: 36px; height: 36px; flex-basis: 36px; }
  /* 小屏：列表只占顶部一小块，满员时内部滚动，不压到牌桌。 */
  .voice-list { max-height: 104px; scrollbar-width: none; }
  .voice-list::-webkit-scrollbar { display: none; }
}

/* 横屏高度更紧张：再收一档，保证不压到右下角「修复」按钮。 */
@media ((orientation: landscape) and (max-height: 520px)) {
  .voice-list { max-height: 72px; }
}
</style>
