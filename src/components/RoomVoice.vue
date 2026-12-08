<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoomStore } from '../stores/room.js'

const store = useRoomStore()
const joined = ref(false)
const muted = ref(false)
const error = ref('')
const playbackBlocked = ref(false)
const peerCount = ref(0)
const canConnect = computed(() => Boolean(store.roomCode) && store.connection === 'open')
const countLabel = computed(() => `语音 ${peerCount.value + (joined.value ? 1 : 0)} 人`)

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

let localStream = null
let lastEventSeq = 0
const peers = new Map()

function syncPeerCount() {
  peerCount.value = peers.size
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
  const peer = { id: peerId, name, connection, audio, pendingCandidates: [] }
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

async function toggleMicrophone() {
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

  muted.value = !muted.value
  for (const track of localStream?.getAudioTracks?.() ?? []) track.enabled = !muted.value
  if (playbackBlocked.value) {
    const results = await Promise.allSettled(
      [...peers.values()].map((peer) => peer.audio?.play()),
    )
    playbackBlocked.value = results.some((result) => result.status === 'rejected')
  }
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

onBeforeUnmount(clearVoice)
</script>

<template>
  <div class="room-voice" :class="{ 'is-live': joined, 'is-muted': muted }">
    <button
      type="button"
      class="voice-toggle"
      :disabled="!joined && !canConnect"
      :aria-pressed="joined && !muted"
      :title="error || (joined ? (muted ? '开启麦克风' : '静音麦克风') : '加入房间语音')"
      @click="toggleMicrophone"
    >
      {{ joined ? (muted ? '开麦' : '静音') : '开麦' }}
    </button>
    <span v-if="joined" class="voice-count">{{ countLabel }}</span>
    <button v-if="joined" type="button" class="voice-leave" @click="clearVoice">退出</button>
    <span v-if="error || playbackBlocked" class="voice-error" role="status">
      {{ error || '声音被拦截，再点一次麦克风按钮恢复' }}
    </span>
  </div>
</template>

<style scoped>
.room-voice {
  position: relative;
  display: flex;
  align-items: center;
  gap: 5px;
}

.room-voice button {
  min-height: 34px;
  padding: 0 9px;
  border: 1px solid var(--brand-outline, #7896a5);
  border-radius: 9px;
  background: var(--brand-info-surface, rgba(15, 27, 37, 0.88));
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.room-voice.is-live .voice-toggle {
  border-color: #7acb98;
}

.room-voice.is-muted .voice-toggle {
  border-color: #d7bc72;
}

.voice-count {
  color: #fff;
  font-size: 11px;
  white-space: nowrap;
}

.voice-error {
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
  .room-voice button {
    min-height: 38px;
    padding: 0 7px;
    border-radius: 8px;
    font-size: 11px;
  }
}
</style>
