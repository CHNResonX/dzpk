/**
 * Per-seat CSS2D hole-card HUD offsets (chair-local metres), above nameplates.
 * Felt 3D hole cards are unchanged — this is an extra overlay for bird's-eye reading.
 * Position is relative to the *tuned* nameplate (nameplate offset + this offset).
 * Source: `poseLab/saved-hud-holes.json`
 */
import { SEAT_COUNT } from '../../shared/cards.js'
import { getNameplateOffset } from './nameplateOffsets.js'
import saved from './poseLab/saved-hud-holes.json'

/** Fallback when a seat has no saved offset (lab / import). */
function emptyOffset() {
  return { x: 0, y: 0.14, z: 0.1 }
}

function normalizeSeat(raw, index) {
  const base = emptyOffset()
  if (!raw || typeof raw !== 'object') return { index, ...base }
  return {
    index,
    x: Number.isFinite(Number(raw.x)) ? Number(raw.x) : base.x,
    y: Number.isFinite(Number(raw.y)) ? Number(raw.y) : base.y,
    z: Number.isFinite(Number(raw.z)) ? Number(raw.z) : base.z,
  }
}

function seatsFromSaved(doc) {
  const list = Array.isArray(doc?.seats) ? doc.seats : []
  return Array.from({ length: SEAT_COUNT }, (_, index) => {
    const hit = list.find((s) => s?.index === index) ?? list[index]
    return normalizeSeat(hit, index)
  })
}

let seats = seatsFromSaved(saved)
const listeners = new Set()

function notify() {
  for (const fn of listeners) {
    try {
      fn(seats)
    } catch {
      // ignore
    }
  }
}

export function onHudHoleOffsetsChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getHudHoleOffset(index) {
  const seat = seats[index]
  return seat ? { x: seat.x, y: seat.y, z: seat.z } : emptyOffset()
}

export function getAllHudHoleOffsets() {
  return seats.map((s) => ({ ...s }))
}

export function setHudHoleOffset(index, partial = {}) {
  if (index < 0 || index >= SEAT_COUNT) return getHudHoleOffset(index)
  const next = normalizeSeat({ ...seats[index], ...partial }, index)
  seats = seats.map((s, i) => (i === index ? next : s))
  notify()
  return { x: next.x, y: next.y, z: next.z }
}

export function replaceHudHoleOffsets(docOrSeats) {
  if (Array.isArray(docOrSeats)) seats = seatsFromSaved({ seats: docOrSeats })
  else seats = seatsFromSaved(docOrSeats)
  notify()
  return getAllHudHoleOffsets()
}

export function resetHudHoleOffsets() {
  seats = seatsFromSaved(saved)
  notify()
  return getAllHudHoleOffsets()
}

export function exportHudHoleOffsetsJSON() {
  return JSON.stringify(
    {
      kind: 'dzpk-hud-holes',
      version: 1,
      note: 'Offsets relative to the tuned nameplate (nameplate offset already applied). +X right, +Y up, +Z toward table.',
      seats: seats.map((s) => ({
        index: s.index,
        x: Math.round(s.x * 1000) / 1000,
        y: Math.round(s.y * 1000) / 1000,
        z: Math.round(s.z * 1000) / 1000,
      })),
    },
    null,
    2,
  )
}

/** Same breakpoint as table mobile chrome — lift holes away from compact nameplates. */
const MOBILE_TABLE_MQ =
  '(max-width: 760px), ((orientation: landscape) and (max-height: 520px))'
/** Small vertical gap above the nameplate on phone; saved lab offsets remain for desktop. */
// Preserve a clear vertical gap above the nameplate in the steep phone view.
const MOBILE_HUD_HOLE_GAP_Y = 0.32

function isMobileHudHoleLayout() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(MOBILE_TABLE_MQ).matches
}

/**
 * Place HUD holes above the tuned nameplate (same head base + nameplate offset + hud nudge).
 * @param {import('three').Object3D} obj
 * @param {number} baseY head / empty-seat height before nameplate offset
 * @param {number} seatIndex
 */
export function applyHudHolePosition(obj, baseY, seatIndex) {
  if (!obj) return
  const plate = getNameplateOffset(seatIndex)
  const o = getHudHoleOffset(seatIndex)
  const base = Number.isFinite(baseY) ? baseY : 0
  if (isMobileHudHoleLayout()) {
    // Phone HUD cards sit directly above their own nameplate regardless of per-seat lab nudges.
    obj.position.set(plate.x, base + plate.y + MOBILE_HUD_HOLE_GAP_Y, plate.z)
    return
  }
  obj.position.set(plate.x + o.x, base + plate.y + o.y, plate.z + o.z)
}
