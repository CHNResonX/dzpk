<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoomStore } from '../stores/room.js'

const store = useRoomStore()
const joined = ref(false)
const muted = ref(false)
const error = ref('')
const playbackBlocked = ref(false)
const peerRows = ref([])
const canConnect = computed(() => Boolean(store.roomCode) && store.connection === 'open')

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

let localStream = null
let lastEventSeq = 0
let speakingTimer = null
const peers = new Map()

function syncPeerCount() {
  peerRows.value = [...peers.values()].map((peer) => ({
    id: peer.id,
    name: peer.name || '玩家',
    muted: peer.muted,
    speaking: peer.speaking,
  }))
}

async function syncSpeaking() {
  for (const peer of peers.values()) {
    try {
      const stats = await peer.connection.getStats()
      const report = [...stats.values()].find((item) =>
        item.type === 'inbound-rtp' && (item.kind === 'audio' || item.mediaType === 'audio'),
      )
      const now = performance.now()
      const energy = report?.totalAudioEnergy
      const duration = report?.totalSamplesDuration
      const delta = energy != null && peer.lastEnergy != null ? energy - peer.lastEnergy : 0
      const elapsed = duration != null && peer.lastDuration != null ? duration - peer.lastDuration : 0
      const level = report?.audioLevel ?? (elapsed > 0 ? Math.sqrt(Math.max(0, delta / elapsed)) : 0)
      peer.speaking = !peer.muted && level > 0.035 && now - (peer.lastSpeechAt || 0) < 900
      if (level > 0.035) peer.lastSpeechAt = now
      if (energy != null) peer.lastEnergy = energy
      if (duration != null) peer.lastDuration = duration
    } catch {
      peer.speaking = false
    }
  }
  syncPeerCount()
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
  peer.connection.onconnectionstatechange = null
  peer.connection.close()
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

function clearVoice(notifyServer = true) {
  if (joined.value && notifyServer && store.roomCode) store.leaveVoice()
  joined.value = false
  muted.value = false
  playbackBlocked.value = false
  closePeers()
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

  const connection = new RTCPeerConnection({ iceServers: ICE_SERVERS })
  const audio = document.createElement('audio')
  audio.autoplay = true
  audio.playsInline = true
  audio.setAttribute('aria-hidden', 'true')
  audio.style.display = 'none'
  document.body.append(audio)
  const peer = { id: peerId, name, connection, audio, pendingCandidates: [], muted: false, speaking: false }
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
  connection.ontrack = ({ streams }) => {
    if (!streams?.[0]) return
    audio.srcObject = streams[0]
    audio.play().then(() => {
      playbackBlocked.value = false
    }).catch(() => {
      playbackBlocked.value = true
    })
  }
  connection.onconnectionstatechange = () => {
    if (connection.connectionState === 'failed') {
      error.value = '语音连接失败，请检查网络后重试'
      closePeer(peerId)
    }
  }
  return peer
}

async function offerPeer(peerId, name) {
  const peer = createPeer(peerId, name)
  if (!peer || store.playerId.localeCompare(peerId) >= 0) return
  if (peer.connection.signalingState !== 'stable') return
  try {
    const offer = await peer.connection.createOffer()
    await peer.connection.setLocalDescription(offer)
    store.sendVoiceSignal(peerId, {
      type: 'description',
      description: peer.connection.localDescription,
    })
  } catch {
    error.value = '无法建立语音连接，请重试'
  }
}

async function acceptSignal(peerId, signal) {
  const peer = createPeer(peerId)
  if (!peer || !signal) return
  const connection = peer.connection
  try {
    if (signal.type === 'candidate') {
      if (connection.remoteDescription) await connection.addIceCandidate(signal.candidate)
      else peer.pendingCandidates.push(signal.candidate)
      return
    }
    const description = signal.description
    if (signal.type !== 'description' || !description) return
    await connection.setRemoteDescription(description)
    for (const candidate of peer.pendingCandidates.splice(0)) {
      await connection.addIceCandidate(candidate)
    }
    if (description.type === 'offer') {
      const answer = await connection.createAnswer()
      await connection.setLocalDescription(answer)
      store.sendVoiceSignal(peerId, {
        type: 'description',
        description: connection.localDescription,
      })
    }
  } catch {
    error.value = '语音连接协商失败，请退出后重新开麦'
  }
}

function handleVoiceEvent(event) {
  if (!joined.value || !event || event._seq === lastEventSeq) return
  lastEventSeq = event._seq
  if (event.type === 'voiceRoster') {
    const list = Array.isArray(event.peers) ? event.peers : []
    const currentIds = new Set(list.map((peer) => peer.id))
    for (const peerId of peers.keys()) if (!currentIds.has(peerId)) closePeer(peerId)
    for (const peer of list) offerPeer(peer.id, peer.name)
  } else if (event.type === 'voicePeer' && event.peer?.id) {
    if (event.joined) offerPeer(event.peer.id, event.peer.name)
    else closePeer(event.peer.id)
  } else if (event.type === 'voiceSignal' && event.peerId) {
    acceptSignal(event.peerId, event.signal)
  }
}

async function connectVoice() {
  error.value = ''
  if (!joined.value) {
    if (!canConnect.value) return
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      error.value = '当前浏览器不支持语音通话'
      return
    }
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      })
      joined.value = true
      muted.value = false
      store.joinVoice()
    } catch (cause) {
      error.value = cause?.name === 'NotAllowedError' ? '请允许浏览器使用麦克风' : '无法开启麦克风'
    }
    return
  }

  clearVoice()
}

function toggleMicrophone() {
  if (!joined.value) return
  muted.value = !muted.value
  for (const track of localStream?.getAudioTracks?.() ?? []) track.enabled = !muted.value
}

watch(() => store.voiceEvent, handleVoiceEvent)
watch(
  () => store.connection,
  (connection, previous) => {
    if (connection === 'open' && previous && previous !== 'open' && joined.value) {
      closePeers()
      store.joinVoice()
    } else if (connection !== 'open' && joined.value) {
      closePeers()
    }
  },
)
watch(
  () => store.roomCode,
  (code) => {
    if (!code && joined.value) clearVoice(false)
  },
)

watch(joined, (active) => {
  clearInterval(speakingTimer)
  speakingTimer = active ? setInterval(syncSpeaking, 500) : null
})

onBeforeUnmount(() => {
  clearInterval(speakingTimer)
  clearVoice()
})
</script>

<template>
  <div class="room-voice" :class="{ 'is-live': joined, 'is-muted': muted }">
    <button type="button" class="voice-button speaker-button" :class="{ active: joined }" :disabled="!joined && !canConnect" :aria-pressed="joined" :title="error || (joined ? '断开语音' : '连接语音')" @click="connectVoice">
      <img src="/svgs/laba.svg" alt="" />
    </button>
    <button type="button" class="voice-button mic-button" :class="{ active: joined && !muted }" :disabled="!joined" :aria-pressed="joined && !muted" :title="joined ? (muted ? '开启麦克风' : '关闭麦克风') : '先连接语音'" @click="toggleMicrophone">
      <img src="/svgs/mai.svg" alt="" />
    </button>
    <div v-if="joined && peerRows.length" class="voice-list" aria-label="房间语音成员">
      <div v-for="peer in peerRows" :key="peer.id" class="voice-peer" :class="{ speaking: peer.speaking }">
        <button type="button" class="peer-speaker" :class="{ muted: peer.muted, speaking: peer.speaking }" :aria-label="peer.muted ? `取消静音${peer.name}` : `静音${peer.name}`" @click="togglePeerMute(peer.id)">
          <img src="/svgs/laba.svg" alt="" />
        </button>
        <span>{{ peer.name }}</span>
      </div>
    </div>
    <span v-if="error || playbackBlocked" class="voice-error" role="status">{{ error || '声音被拦截，请重新连接语音' }}</span>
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
.voice-button:disabled { filter: brightness(.72); }
.voice-button:active { transform: none; }

.voice-list {
  display: grid;
  justify-items: end;
  gap: 3px;
  min-width: max-content;
  align-self: flex-end;
}
.voice-peer { display: flex; align-items: center; gap: 3px; color: #fff; font-size: 12px; line-height: 1.3; }
.voice-peer.speaking { color: #61ce89; }
.peer-speaker { display: grid; place-items: center; width: 20px; height: 20px; padding: 2px; border: 0; background: transparent; }
.peer-speaker img { width: 15px; height: 15px; object-fit: contain; filter: brightness(0) invert(1); }
.peer-speaker.muted img { filter: brightness(0) saturate(100%) invert(22%) sepia(85%) saturate(4400%) hue-rotate(340deg) brightness(95%); }
.peer-speaker.speaking img { filter: brightness(0) saturate(100%) invert(76%) sepia(29%) saturate(726%) hue-rotate(85deg) brightness(96%); }

.room-voice .voice-error {
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  z-index: 5;
  width: max-content;
  max-width: min(270px, 80vw);
  padding: 5px 8px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.82);
  color: #ffe4ad;
  font-size: 11px;
  line-height: 1.4;
  white-space: normal;
}

@media (max-width: 760px), ((orientation: landscape) and (max-height: 520px)) {
  .voice-button { width: 36px; height: 36px; flex-basis: 36px; }
}
</style>
