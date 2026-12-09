import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isPresetId } from '../shared/avatars.js'
import { SEAT_COUNT } from '../shared/cards.js'
import { bestHand } from '../shared/handEval.js'
import { splitIntegerPot } from '../shared/potSplit.js'
import { emptyStats } from '../shared/stats.js'
import { DEFAULT_CONFIG, emptyHand, isHandLive } from './holdem.js'

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data')
const STORE_PATH = path.join(DATA_DIR, 'rooms.json')
const RECORD_LIMIT = 50
const SAVE_DEBOUNCE_MS = 400

export function createStore() {
  let timer = null
  let rooms = null
  /** False until `load()` finishes — prevents empty Map from wiping rooms.json. */
  let ready = false
  /** Serialize writers so debounce + flush never clobber the same temp file. */
  let chain = Promise.resolve()
  let seq = 0

  function schedule() {
    if (!ready) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      enqueueWrite().catch((error) => console.error('[dzpk] save failed', error))
    }, SAVE_DEBOUNCE_MS)
  }

  function enqueueWrite() {
    chain = chain.then(write, write)
    return chain
  }

  async function write() {
    if (!ready || !rooms) return
    await mkdir(DATA_DIR, { recursive: true })
    const payload = JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      rooms: [...rooms.values()].map(serializeRoom),
    })
    const temp = `${STORE_PATH}.${process.pid}.${Date.now()}.${++seq}.tmp`
    await writeFile(temp, payload)
    try {
      await rename(temp, STORE_PATH)
    } catch (error) {
      // HMR / overlapping saves: fall back to direct write, then drop temp.
      try {
        await writeFile(STORE_PATH, payload)
      } finally {
        await unlink(temp).catch(() => {})
      }
      if (error?.code !== 'ENOENT') throw error
    }
  }

  return {
    attach(map) {
      rooms = map
    },
    schedule,
    async flush() {
      if (!ready) return
      clearTimeout(timer)
      await enqueueWrite()
    },
    async load() {
      try {
        const raw = await readFile(STORE_PATH, 'utf8')
        const parsed = JSON.parse(raw)
        ready = true
        return parsed.rooms ?? []
      } catch (error) {
        if (error.code === 'ENOENT') {
          ready = true
          return []
        }
        // Preserve corrupt file instead of silently saving an empty map over it.
        console.error('[dzpk] load failed — keeping rooms.json untouched', error)
        try {
          const backup = `${STORE_PATH}.corrupt.${Date.now()}`
          await rename(STORE_PATH, backup)
          console.error(`[dzpk] moved bad save to ${backup}`)
        } catch (moveError) {
          console.error('[dzpk] could not quarantine rooms.json', moveError)
          // Refuse to write until process restart with a readable file.
          ready = false
          return []
        }
        ready = true
        return []
      }
    },
  }
}

/** Snapshot a room: live pots are refunded into stacks so a restart always starts between hands. */
export function serializeRoom(room) {
  const live = isHandLive(room.hand)
  return {
    code: room.code,
    dbId: room.dbId ?? null,
    mode: room.mode === 'bots' ? 'bots' : 'human',
    title: room.title || '',
    hostId: room.hostId,
    hostUserId: room.hostUserId ?? null,
    button: room.button,
    config: { ...room.config },
    pendingConfig: room.pendingConfig ? { ...room.pendingConfig } : null,
    /** 房主选择「不在大厅显示」时为 true。 */
    publicHidden: Boolean(room.publicHidden),
    handId: room.hand.id,
    seats: [...room.seats],
    records: room.records ?? [],
    players: [...room.players.values()].map((player) => {
      const committed = live ? (room.hand.players.get(player.id)?.total ?? 0) : 0
      return {
        id: player.id,
        userId: player.userId ?? null,
        name: player.name,
        seat: player.seat,
        stack: player.stack + committed,
        walletReserve: Math.max(0, Math.floor(Number(player.walletReserve) || 0)),
        rebuySeq: Math.max(0, Math.floor(Number(player.rebuySeq) || 0)),
        pendingRebuy: player.pendingRebuy && typeof player.pendingRebuy === 'object'
          ? {
              key: String(player.pendingRebuy.key || '').slice(0, 160),
              requested: Math.max(0, Math.floor(Number(player.pendingRebuy.requested) || 0)),
              cap: Math.max(0, Math.floor(Number(player.pendingRebuy.cap) || 0)),
              seq: Math.max(0, Math.floor(Number(player.pendingRebuy.seq) || 0)),
            }
          : null,
        plaques: Math.max(0, Math.floor(Number(player.plaques) || 0)),
        bot: Boolean(player.bot),
        botStyle: player.botStyle ?? null,
        railRows: player.railRows === 1 ? 1 : 2,
        railSalt: Math.max(1, Math.floor(Number(player.railSalt) || 1)),
        stats: player.stats ? { ...player.stats } : undefined,
        avatar: {
          characterId: isPresetId(player.avatar?.characterId) ? player.avatar.characterId : null,
        },
      }
    }),
  }
}

export function restoreRoom(snapshot) {
  const room = {
    code: snapshot.code,
    dbId: snapshot.dbId ?? null,
    mode: snapshot.mode === 'bots' ? 'bots' : 'human',
    title: snapshot.title || '',
    hostId: snapshot.hostId,
    hostUserId: snapshot.hostUserId ?? null,
    button: snapshot.button ?? -1,
    config: { ...DEFAULT_CONFIG, ...(snapshot.config ?? {}) },
    pendingConfig: snapshot.pendingConfig ? { ...snapshot.pendingConfig } : null,
    publicHidden: Boolean(snapshot.publicHidden),
    hand: emptyHand(snapshot.handId ?? 0),
    seats: Array.isArray(snapshot.seats) ? snapshot.seats.map((id) => id ?? null) : Array(9).fill(null),
    players: new Map(),
    records: Array.isArray(snapshot.records) ? snapshot.records.slice(-RECORD_LIMIT) : [],
    recordedHandId: null,
    cleanupTimer: null,
    turnTimer: null,
    botThinkTimer: null,
    nextHandTimer: null,
    nextHandAt: null,
    turnKey: '',
    turnSeq: 0,
    reconnectRestoreUsed: false,
  }

  for (const saved of snapshot.players ?? []) {
    room.players.set(saved.id, {
      id: saved.id,
      userId: saved.userId ?? null,
      name: saved.name || '玩家',
      seat: saved.seat ?? null,
      socket: null,
      connected: Boolean(saved.bot),
      bot: Boolean(saved.bot),
      botStyle: saved.botStyle ?? null,
      railRows: saved.railRows === 1 ? 1 : 2,
      railSalt: Math.max(1, Math.floor(Number(saved.railSalt) || 1)),
      stack: Math.max(0, Number(saved.stack) || 0),
      walletReserve: Math.max(0, Number(saved.walletReserve) || 0),
      rebuySeq: Math.max(0, Math.floor(Number(saved.rebuySeq) || 0)),
      pendingRebuy: saved.pendingRebuy && typeof saved.pendingRebuy === 'object'
        ? {
            key: String(saved.pendingRebuy.key || '').slice(0, 160),
            requested: Math.max(0, Math.floor(Number(saved.pendingRebuy.requested) || 0)),
            cap: Math.max(0, Math.floor(Number(saved.pendingRebuy.cap) || 0)),
            seq: Math.max(0, Math.floor(Number(saved.pendingRebuy.seq) || 0)),
          }
        : null,
      plaques: Math.max(0, Math.floor(Number(saved.plaques) || 0)),
      stats: saved.stats ? { ...emptyStats(), ...saved.stats } : emptyStats(),
      avatar: {
        characterId: isPresetId(saved.avatar?.characterId) ? saved.avatar.characterId : null,
      },
    })
  }

  // Drop seat references to players that didn't come back in the snapshot.
  room.seats = room.seats.map((id) => (id && room.players.has(id) ? id : null))
  if (!room.players.has(room.hostId)) {
    const humans = [...room.players.values()].filter((p) => !p.bot)
    room.hostId = (humans[0] ?? [...room.players.values()][0])?.id ?? null
  }
  return room
}

export function recordHand(room) {
  const { hand } = room
  if (!hand.result) return
  if (!room.records) room.records = []
  const wonById = new Map()
  for (const pot of hand.result.pots ?? []) {
    const ordered = [...pot.winners].sort((a, b) => {
      const seatA = hand.players.get(a)?.seat
      const seatB = hand.players.get(b)?.seat
      const distanceA = seatA == null ? Number.MAX_SAFE_INTEGER : (seatA - hand.button + SEAT_COUNT - 1) % SEAT_COUNT
      const distanceB = seatB == null ? Number.MAX_SAFE_INTEGER : (seatB - hand.button + SEAT_COUNT - 1) % SEAT_COUNT
      return distanceA - distanceB
    })
    for (const [id, amount] of splitIntegerPot(pot.amount, ordered)) {
      wonById.set(id, (wonById.get(id) ?? 0) + amount)
    }
  }
  const players = [...hand.players.entries()]
    .map(([id, state]) => {
      const user = room.players.get(id)
      const folded = Boolean(state.folded)
      const mayReveal = !hand.result.byFold && !folded
      const holeCards = mayReveal ? [...(hand.holes.get(id) ?? [])] : []
      const made = holeCards.length === 2 ? bestHand([...holeCards, ...hand.board], room.config?.deckMode) : null
      const won = wonById.get(id) ?? 0
      return {
        id,
        name: user?.name ?? '已离开',
        seat: state.seat ?? null,
        folded,
        handName: made?.name ?? (hand.result.byFold && !folded ? '弃牌赢池 · 未摊牌' : null),
        holeCards,
        bestCards: made?.cards ?? [],
        keyCards: made?.keyCards ?? [],
        invested: state.total ?? 0,
        won,
        net: won - (state.total ?? 0),
      }
    })
    .sort((a, b) => (a.seat ?? Number.MAX_SAFE_INTEGER) - (b.seat ?? Number.MAX_SAFE_INTEGER))
  room.records.push({
    handId: hand.id,
    at: Date.now(),
    board: [...hand.board],
    byFold: hand.result.byFold,
    players,
    pots: hand.result.pots.map((pot) => ({
      amount: pot.amount,
      handName: pot.handName,
      winners: pot.winners.map((id) => ({
        id,
        name: room.players.get(id)?.name ?? '已离开',
        seat: hand.players.get(id)?.seat ?? null,
      })),
    })),
  })
  if (room.records.length > RECORD_LIMIT) room.records.splice(0, room.records.length - RECORD_LIMIT)
}
