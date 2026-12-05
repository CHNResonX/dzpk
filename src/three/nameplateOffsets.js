/**
 * Per-seat CSS2D nameplate offsets (chair-local metres).
 * Source of truth: `poseLab/saved-nameplate-offsets.json` (lab export overwrites that file).
 */
import { SEAT_COUNT } from '../../shared/cards.js'
import saved from './poseLab/saved-nameplate-offsets.json'

function emptyOffset() {
  return { x: 0, y: 0, z: 0 }
}

function normalizeSeat(raw, index) {
  const base = emptyOffset()
  if (!raw || typeof raw !== 'object') return { index, ...base }
  return {
    index,
    x: Number.isFinite(Number(raw.x)) ? Number(raw.x) : 0,
    y: Number.isFinite(Number(raw.y)) ? Number(raw.y) : 0,
    z: Number.isFinite(Number(raw.z)) ? Number(raw.z) : 0,
  }
}

function seatsFromSaved(doc) {
  const list = Array.isArray(doc?.seats) ? doc.seats : []
  return Array.from({ length: SEAT_COUNT }, (_, index) => {
    const hit = list.find((s) => s?.index === index) ?? list[index]
    return normalizeSeat(hit, index)
  })
}

/** Working copy — lab mutates this; PokerScene reads it every frame / seat update. */
let seats = seatsFromSaved(saved)

const listeners = new Set()

function notify() {
  for (const fn of listeners) {
    try {
      fn(seats)
    } catch {
      // ignore listener errors
    }
  }
}

export function onNameplateOffsetsChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getNameplateOffset(index) {
  const seat = seats[index]
  return seat ? { x: seat.x, y: seat.y, z: seat.z } : emptyOffset()
}

export function getAllNameplateOffsets() {
  return seats.map((s) => ({ ...s }))
}

export function setNameplateOffset(index, partial = {}) {
  if (index < 0 || index >= SEAT_COUNT) return getNameplateOffset(index)
  const next = normalizeSeat({ ...seats[index], ...partial }, index)
  seats = seats.map((s, i) => (i === index ? next : s))
  notify()
  return { x: next.x, y: next.y, z: next.z }
}

export function replaceNameplateOffsets(docOrSeats) {
  if (Array.isArray(docOrSeats)) {
    seats = seatsFromSaved({ seats: docOrSeats })
  } else {
    seats = seatsFromSaved(docOrSeats)
  }
  notify()
  return getAllNameplateOffsets()
}

export function resetNameplateOffsets() {
  seats = seatsFromSaved(saved)
  notify()
  return getAllNameplateOffsets()
}

export function exportNameplateOffsetsJSON() {
  return JSON.stringify(
    {
      kind: 'dzpk-nameplate-offsets',
      version: 1,
      note: 'Chair-local offsets for CSS2D nameplates under locked overview. +X right, +Y up (added to head height), +Z toward table.',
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

/**
 * Place a CSS2D nameplate in chair-local space.
 * @param {import('three').Object3D} label
 * @param {number} baseY head / empty-seat height before offset
 * @param {number} seatIndex
 */
export function applyNameplatePosition(label, baseY, seatIndex) {
  if (!label) return
  const o = getNameplateOffset(seatIndex)
  const y = (Number.isFinite(baseY) ? baseY : 0) + o.y
  label.position.set(o.x, y, o.z)
}
