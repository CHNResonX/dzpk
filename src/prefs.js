/**
 * Local preferences (localStorage) — survives refresh & browser restart.
 * Use for client UX only. Keep true ephemeral UI state in memory.
 * Player identity also lives in localStorage (see stores/room.js).
 */

export function getJson(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null || raw === '') return fallback
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

export function setJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Quota / private mode.
  }
}

export function getFlag(key, fallback = false) {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    return raw === '1' || raw === 'true'
  } catch {
    return fallback
  }
}

export function setFlag(key, value) {
  try {
    localStorage.setItem(key, value ? '1' : '0')
  } catch {
    // ignore
  }
}

export function getString(key, fallback = '') {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : raw
  } catch {
    return fallback
  }
}

export function setString(key, value) {
  try {
    localStorage.setItem(key, String(value ?? ''))
  } catch {
    // ignore
  }
}

/** Pref keys used across the app. */
export const PrefKey = {
  muted: 'dzpk.muted',
  name: 'dzpk.name',
  lastRoomCode: 'dzpk.lastRoomCode',
  /** Map of room code → playerId for reliable rejoin. */
  roomPlayerIds: 'dzpk.roomPlayerIds',
  railLayout: 'dzpk.railLayout',
  cameraTunes: 'dzpk.cameraTunes',
  /** Shared public bird's-eye eye/target from the in-table tuner. */
  overviewCamera: 'dzpk.overviewCamera',
  holePoseLab: 'dzpk.holePoseLab',
  seatLayoutLab: 'dzpk.seatLayoutLab',
  sitPoseLab: 'dzpk.sitPoseLab',
  tableLab: 'dzpk.tableLab',
  skyMode: 'dzpk.skyMode',
  seatSlotLab: 'dzpk.seatSlotLab',
  nameplateLab: 'dzpk.nameplateLab',
  hudHoleLab: 'dzpk.hudHoleLab',
  handLab: 'dzpk.handLab',
  shuffleCharges: 'dzpk.shuffleCharges',
  /** Show CoachPanel (equity / outs / pot odds). */
  learnMode: 'dzpk.learnMode',
  /** Show ActionCallout English/中文 gloss flashes. */
  termHints: 'dzpk.termHints',
  /** Highlight the local HUD hole cards when they make a hand above one pair. */
  liveHandHint: 'dzpk.liveHandHint',
  /** Auto-join the table voice channel when entering a room. */
  voiceAutoJoin: 'dzpk.voiceAutoJoin',
  /** 语音麦克风开关：记住上次选择（默认开麦）。 */
  voiceMicOn: 'dzpk.voiceMicOn',
  panel: (id) => `dzpk.panel.${id}`,
  /** 术语提示语音（荷官喊话）音量，0–1，默认 0.5。 */
  calloutVolume: 'dzpk.calloutVolume',
}
