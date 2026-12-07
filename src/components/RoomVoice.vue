<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoomStore } from '../stores/room.js'

const store = useRoomStore()
const joined = ref(false)
const error = ref('')
const playbackBlocked = ref(false)
const speakingPeers = ref([])
const canConnect = computed(() => Boolean(store.roomCode) && store.connection === 'open')

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

let localStream = null
let lastEventSeq = 0
let audioContext = null
let speakingTimer = null
const peers = new Map()

function closePeer(peerId) {
  const peer = peers.get(peerId)
  if (!peer) return
  peer.connection.ontrack = null
  peer.connection.onicecandidate = null
  peer.connection.onconnectionstatechange = null
  peer.connection.close()
  peer.audio?.pause()
  peer.source?.disconnect()
  peer.analyser?.disconnect()
  if (peer.audio) {
    peer.audio.srcObject = null
    peer.audio.remove()
  }
  peers.delete(peerId)
  updateSpeakingPeers()
}

function closePeers() {
  for (const peerId of [...peers.keys()]) closePeer(peerId)
  speakingPeers.value = []
}

function clearVoice(notifyServer = true) {
  if (joined.value && notifyServer && store.roomCode) store.leaveVoice()
  joined.value = false
  closePeers()
  for (const track of localStream?.getTracks?.() ?? []) track.stop()
  localStream = null
  if (speakingTimer) clearInterval(speakingTimer)
  speakingTimer = null
  audioContext?.close?.().catch(() => {})
  audioContext = null
}

function updateSpeakingPeers() {
  const active = []
  for (const peer of peers.values()) {
    let energy = 0
    if (peer.analyser && audioContext?.state !== 'closed') {
      const levels = new Uint8Array(peer.analyser.frequencyBinCount)
      peer.analyser.getByteFrequencyData(levels)
      energy = levels.length ? levels.reduce((sum, value) => sum + value, 0) / levels.length : 0
    }
    peer.energy = energy
    active.push(peer)
  }
  speakingPeers.value = active
    .sort((a, b) => b.energy - a.energy)
    .map((peer) => ({ id: peer.id, name: peer.name || '房间玩家', muted: peer.muted }))
}

function togglePeerMute(peerId) {
  const peer = peers.get(peerId)
  if (!peer) return
  peer.muted = !peer.muted
  if (peer.audio) peer.audio.muted = peer.muted
  if (peer.gain) peer.gain.gain.value = peer.muted ? 0 : 1
  updateSpeakingPeers()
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
  const peer = { id: peerId, name, connection, audio, pendingCandidates: [], muted: false, energy: 0 }
  peers.set(peerId, peer)
  updateSpeakingPeers()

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
    if (audioContext && audioContext.state !== 'closed') {
      try {
        peer.source = audioContext.createMediaStreamSource(streams[0])
        peer.analyser = audioContext.createAnalyser()
        peer.analyser.fftSize = 256
        peer.gain = audioContext.createGain()
        peer.gain.gain.value = peer.muted ? 0 : 1
        peer.source.connect(peer.analyser)
        peer.source.connect(peer.gain)
        peer.gain.connect(audioContext.destination)
        playbackBlocked.value = false
        return
      } catch {
        // Fall back to HTML audio if Web Audio output is unavailable.
      }
    }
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
      const AudioContextClass = window.AudioContext || window.webkitAudioContext
      if (AudioContextClass) {
        audioContext = new AudioContextClass()
        await audioContext.resume()
      }
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      })
      joined.value = true
      speakingTimer = setInterval(updateSpeakingPeers, 180)
      store.joinVoice()
    } catch (cause) {
      audioContext?.close?.().catch(() => {})
      audioContext = null
      error.value = cause?.name === 'NotAllowedError' ? '请允许浏览器使用麦克风' : '无法开启麦克风'
    }
    return
  }

  clearVoice()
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
  <div class="room-voice" :class="{ 'is-live': joined }">
    <div v-if="joined" class="voice-status">
      <div v-if="speakingPeers.length" class="voice-speakers" aria-label="房间语音成员">
        <div v-for="peer in speakingPeers" :key="peer.id" class="voice-speaker">
          <span class="voice-speaker-name">{{ peer.name }}</span>
          <button
            type="button"
            class="voice-peer-mute"
            :aria-label="peer.muted ? `恢复${peer.name}的声音` : `关闭${peer.name}的声音`"
            :title="peer.muted ? '恢复声音' : '关闭声音'"
            @click="togglePeerMute(peer.id)"
          >
            {{ peer.muted ? '已静音' : '静音' }}
          </button>
        </div>
      </div>
    </div>
    <button
      type="button"
      class="voice-toggle"
      :disabled="!joined && !canConnect"
      :aria-pressed="joined"
      :title="error || (joined ? '退出房间语音' : '加入房间语音')"
      @click="toggleMicrophone"
    >
      <span class="voice-toggle-icon" aria-hidden="true"></span>
    </button>
    <span v-if="error || playbackBlocked" class="voice-error" role="status">
      {{ error || '声音被拦截，再点一次麦克风按钮恢复' }}
    </span>
  </div>
</template>

<style scoped>
.room-voice {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.room-voice button {
  box-sizing: border-box;
  width: 56px;
  min-width: 56px;
  height: 42px;
  min-height: 36px;
  padding: 4px;
  border: 1px solid var(--brand-outline, #7896a5);
  border-radius: 10px;
  background: var(--brand-info-surface, #173d59);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.26), inset 0 -2px 3px rgba(0, 0, 0, 0.35), 0 2px 5px rgba(0, 0, 0, 0.3);
}

.room-voice button.voice-toggle {
  width: 34px;
  min-width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  border-radius: 10px;
}

.room-voice button:hover:not(:disabled) {
  background: var(--brand-info-hover, #245473);
}

.room-voice.is-live .voice-toggle {
  border-color: var(--gold, #e8c979);
  color: #54d27b;
}

.voice-toggle-icon {
  display: block;
  width: 18px;
  height: 18px;
  margin: 0 auto;
  background: currentColor;
  -webkit-mask: url('/svgs/mai.svg') center / contain no-repeat;
  mask: url('/svgs/mai.svg') center / contain no-repeat;
}

.voice-status {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 6;
  display: grid;
  justify-items: end;
  gap: 4px;
}

.voice-speakers {
  display: grid;
  gap: 3px;
  width: min(180px, 46vw);
  max-height: 22vh;
  overflow-y: auto;
  padding: 5px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 8px;
  background: rgba(4, 12, 18, 0.78);
  backdrop-filter: blur(8px);
}

.voice-speaker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  color: #fff;
  font-size: 11px;
}

.voice-speaker-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.room-voice button.voice-peer-mute {
  min-height: 26px;
  padding: 0 6px;
  border-radius: 6px;
  font-size: 10px;
}

.voice-error {
  position: fixed;
  right: 10px;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 110px);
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
  .room-voice button.voice-peer-mute {
    min-height: 36px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 12px;
  }
}
</style>
