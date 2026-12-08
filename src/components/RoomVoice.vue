<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoomStore } from '../stores/room.js'

const store = useRoomStore()
const joined = ref(false)
const microphoneOn = ref(false)
const microphoneBusy = ref(false)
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
let microphoneRequestSeq = 0
let autoVoiceRoomCode = ''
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
  microphoneOn.value = false
  microphoneBusy.value = false
  microphoneRequestSeq++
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
    if (energy > 8) peer.speakingUntil = Date.now() + 450
    active.push(peer)
  }
  speakingPeers.value = active
    .sort((a, b) => b.energy - a.energy)
    .map((peer) => ({
      id: peer.id,
      name: peer.name || '房间玩家',
      muted: peer.muted,
      speaking: (peer.speakingUntil || 0) > Date.now(),
    }))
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
  const localTrack = localStream?.getAudioTracks?.().find((track) => track.readyState === 'live')
  const localSender = localTrack ? connection.addTrack(localTrack, localStream) : null
  const audioTransceiver = localSender
    ? connection.getTransceivers().find((transceiver) => transceiver.sender === localSender)
    : connection.addTransceiver('audio', { direction: 'sendrecv' })
  const peer = {
    id: peerId,
    name,
    connection,
    audio,
    audioTransceiver,
    pendingCandidates: [],
    muted: false,
    energy: 0,
  }
  peers.set(peerId, peer)
  updateSpeakingPeers()

  connection.onicecandidate = ({ candidate }) => {
    if (candidate) {
      store.sendVoiceSignal(peerId, {
        type: 'candidate',
        candidate: candidate.toJSON?.() ?? candidate,
      })
    }
  }
  connection.ontrack = ({ streams, track }) => {
    const remoteStream = streams?.[0] || (track ? new MediaStream([track]) : null)
    if (!remoteStream) return
    if (audioContext?.state === 'running') {
      try {
        peer.source = audioContext.createMediaStreamSource(remoteStream)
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
    audio.srcObject = remoteStream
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
    error.value = '语音连接协商失败，请断开后重新连接'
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

function toggleConnection({ preserveError = false } = {}) {
  if (!preserveError) error.value = ''
  if (!joined.value) {
    if (!canConnect.value) return
    if (typeof RTCPeerConnection === 'undefined') {
      error.value = '当前浏览器不支持语音通话'
      return
    }
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext
      if (AudioContextClass) {
        audioContext = new AudioContextClass()
        audioContext.resume().then(() => {
          playbackBlocked.value = false
        }).catch(() => {
          playbackBlocked.value = true
        })
      }
      joined.value = true
      speakingTimer = setInterval(updateSpeakingPeers, 180)
      store.joinVoice()
    } catch (cause) {
      audioContext?.close?.().catch(() => {})
      audioContext = null
      error.value = cause?.message || '无法连接房间语音'
    }
    return
  }

  clearVoice()
}

async function unlockPlayback() {
  if (!joined.value || !playbackBlocked.value) return
  try {
    await audioContext?.resume?.()
    await Promise.all(
      [...peers.values()]
        .filter((peer) => peer.audio?.srcObject)
        .map((peer) => peer.audio.play()),
    )
    playbackBlocked.value = false
  } catch {
    playbackBlocked.value = true
  }
}

function handlePlaybackGesture() {
  void unlockPlayback()
}

async function startMicrophone() {
  if (microphoneBusy.value || localStream) return
  error.value = ''
  if (!navigator.mediaDevices?.getUserMedia) {
    error.value = '当前浏览器不支持麦克风'
    return
  }
  const requestSeq = ++microphoneRequestSeq
  microphoneBusy.value = true
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
    if (requestSeq !== microphoneRequestSeq) {
      for (const track of stream.getTracks()) track.stop()
      return
    }
    localStream = stream
    const track = stream.getAudioTracks()[0]
    if (!track) throw new Error('没有检测到麦克风设备')
    await Promise.all(
      [...peers.values()].map((peer) => peer.audioTransceiver?.sender.replaceTrack(track)),
    )
    microphoneOn.value = true
  } catch (cause) {
    if (requestSeq !== microphoneRequestSeq) return
    for (const track of localStream?.getTracks?.() ?? []) track.stop()
    localStream = null
    microphoneOn.value = false
    error.value = cause?.name === 'NotAllowedError' ? '请允许浏览器使用麦克风' : cause?.message || '无法开启麦克风'
  } finally {
    if (requestSeq === microphoneRequestSeq) microphoneBusy.value = false
  }
}

async function toggleMicrophone() {
  if (!joined.value || microphoneBusy.value) return
  if (localStream) {
    await Promise.allSettled(
      [...peers.values()].map((peer) => peer.audioTransceiver?.sender.replaceTrack(null)),
    )
    for (const track of localStream.getTracks()) track.stop()
    localStream = null
    microphoneOn.value = false
    return
  }
  await startMicrophone()
}

watch(() => store.voiceEvent, handleVoiceEvent, { flush: 'sync' })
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
    if (!code) {
      autoVoiceRoomCode = ''
      microphoneRequestSeq++
      microphoneBusy.value = false
      for (const track of localStream?.getTracks?.() ?? []) track.stop()
      localStream = null
      microphoneOn.value = false
      if (joined.value) clearVoice(false)
    }
  },
)

watch(
  () => [store.roomCode, store.connection],
  ([code, connection]) => {
    if (!code || connection !== 'open' || autoVoiceRoomCode === code) return
    autoVoiceRoomCode = code
    void (async () => {
      if (!microphoneOn.value) await startMicrophone()
      if (!joined.value) await toggleConnection({ preserveError: true })
    })()
  },
  { immediate: true },
)

onMounted(() => {
  document.addEventListener('pointerdown', handlePlaybackGesture, true)
  document.addEventListener('keydown', handlePlaybackGesture, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handlePlaybackGesture, true)
  document.removeEventListener('keydown', handlePlaybackGesture, true)
  clearVoice()
})
</script>

<template>
  <div class="room-voice" :class="{ 'is-live': joined }">
    <div v-if="joined" class="voice-status">
      <div v-if="speakingPeers.length" class="voice-speakers" aria-label="房间语音成员">
        <div
          v-for="peer in speakingPeers"
          :key="peer.id"
          class="voice-speaker"
          :class="{ speaking: peer.speaking }"
        >
          <button
            type="button"
            class="voice-peer-mute"
            :aria-label="peer.muted ? `恢复${peer.name}的声音` : `关闭${peer.name}的声音`"
            :title="peer.muted ? '恢复声音' : '关闭声音'"
            :class="{ muted: peer.muted }"
            @click="togglePeerMute(peer.id)"
          >
            <span class="speaker-icon" aria-hidden="true"></span>
          </button>
          <span class="voice-speaker-name" :class="{ speaking: peer.speaking }">{{ peer.name }}</span>
        </div>
      </div>
    </div>
    <button
      type="button"
      class="voice-toggle speaker-toggle"
      :class="{ connected: joined }"
      :disabled="!joined && !canConnect"
      :aria-pressed="joined"
      :title="error || (joined ? '断开房间语音' : '连接房间语音')"
      @click="toggleConnection"
    >
      <span class="speaker-icon" aria-hidden="true"></span>
    </button>
    <button
      type="button"
      class="voice-toggle microphone-toggle"
      :class="{ 'microphone-on': microphoneOn }"
      :disabled="!joined || microphoneBusy"
      :aria-pressed="microphoneOn"
      :title="error || (microphoneOn ? '关闭麦克风' : '开启麦克风')"
      @click="toggleMicrophone"
    >
      <span class="microphone-icon" aria-hidden="true"></span>
    </button>
    <span v-if="error || playbackBlocked" class="voice-error" role="status">
      {{ error || '声音被拦截，请点击喇叭按钮重新连接' }}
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

.room-voice.is-live .speaker-toggle.connected {
  border-color: var(--gold, #e8c979);
  color: #54d27b;
}

.microphone-toggle.microphone-on {
  border-color: var(--gold, #e8c979);
  color: #54d27b;
}

.speaker-icon,
.microphone-icon {
  display: block;
  width: 18px;
  height: 18px;
  margin: 0 auto;
  background: currentColor;
}

.speaker-icon {
  -webkit-mask: url('/svgs/laba.svg') center / contain no-repeat;
  mask: url('/svgs/laba.svg') center / contain no-repeat;
}

.microphone-icon {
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
  width: max-content;
  max-width: min(180px, 46vw);
  max-height: 22vh;
  overflow-y: auto;
}

.voice-speaker {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  width: max-content;
  max-width: 100%;
  min-width: 0;
  color: #fff;
  font-size: 11px;
}

.voice-speaker-name {
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: right;
  white-space: nowrap;
}

.voice-speaker-name.speaking {
  color: #54d27b;
}

.room-voice button.voice-peer-mute {
  display: grid;
  place-items: center;
  width: 24px;
  min-width: 24px;
  height: 24px;
  min-height: 24px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent !important;
  color: var(--text, #fff);
  box-shadow: none !important;
}

.room-voice button.voice-peer-mute.muted {
  color: #f04444;
}

.voice-speaker.speaking .voice-peer-mute:not(.muted) {
  color: #54d27b;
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
    width: 28px;
    min-width: 28px;
    height: 28px;
    min-height: 28px;
  }
}
</style>
