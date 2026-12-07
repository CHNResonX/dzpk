import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SEAT_COUNT, createDeck, normalizeDeckMode, shuffle } from '../shared/cards.js'
import { DEFAULT_PLAQUE_VALUE } from '../shared/chips.js'
import { bestHand } from '../shared/handEval.js'
import { splitIntegerPot } from '../shared/potSplit.js'
import {
  DEFAULT_HAND_PACE,
  DEFAULT_SHOWDOWN_PACE,
  SHOWDOWN_INTERACT_STOP_MS,
  SHOWDOWN_REST_STOP_MS,
  SHOWDOWN_TOUR_STOP_MS,
  SHOWDOWN_TOUR_TAIL_MS,
  estimateShowdownTourMs,
  normalizeHandPace,
  normalizeShowdownPace,
} from '../shared/handPace.js'
export {
  SHOWDOWN_INTERACT_STOP_MS,
  SHOWDOWN_REST_STOP_MS,
  SHOWDOWN_TOUR_STOP_MS,
  SHOWDOWN_TOUR_TAIL_MS,
  estimateShowdownTourMs,
  normalizeShowdownPace,
}

export class GameError extends Error {}

function loadHandPace() {
  try {
    const file = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../src/handLab/saved-hand-pace.json',
    )
    return normalizeHandPace(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return { ...DEFAULT_HAND_PACE }
  }
}

/** Live pace from hand lab JSON (fallback = DEFAULT_HAND_PACE). */
export const HAND_PACE = loadHandPace()

export const DEFAULT_CONFIG = {
  /** Long deck by default; short = 6+ deck and hand-ranking rules. */
  deckMode: 'long',
  smallBlind: 1000,
  bigBlind: 2000,
  /** 50 BB — mixed tray with several 1k / 5k plus larger rounds. */
  buyIn: 100000,
  /** Single square-plaque face value (exchanged with the dealer). */
  plaqueValue: DEFAULT_PLAQUE_VALUE,
  /** Shot clock per decision (seconds). */
  actionSeconds: HAND_PACE.shotSeconds,
  /** Personal time bank / hourglass (seconds); starts after the shot clock. */
  timeBankSeconds: HAND_PACE.timeBankSeconds,
  autoDeal: true,
  /** After showdown: true = deal when the wait ends; false = every human must ready. */
  autoReady: true,
  /** Room-wide reveal pace shared by the server timer and all clients. */
  showdownPace: DEFAULT_SHOWDOWN_PACE,
}

const NEXT_STREET = { preflop: 'flop', flop: 'turn', turn: 'river' }
const STREET_CARDS = { flop: 3, turn: 1, river: 1 }
/** Keep final street bets on the felt so a same-tick call is readable before board/gather. */
export const STREET_LINGER_MS = HAND_PACE.streetLingerMs
/** Shorter hold before revealing showdown result (avoids “卡住”). */
export const SHOWDOWN_BET_LINGER_MS = HAND_PACE.showdownLingerMs
/** Pause between all-in runout streets (flop → turn → river). */
export const RUNOUT_STREET_LINGER_MS = HAND_PACE.runoutLingerMs

export function emptyHand(id = 0) {
  return {
    id,
    stage: 'idle',
    deck: [],
    holes: new Map(),
    board: [],
    dealOrder: [],
    players: new Map(),
    currentBet: 0,
    minRaise: 0,
    toAct: null,
    sbSeat: null,
    bbSeat: null,
    result: null,
    actionDeadline: null,
    actionDurationMs: null,
    /** `shot` = normal clock, `bank` = hourglass time bank. */
    actionPhase: null,
    bankStartedAt: null,
    /** Epoch ms — no acts / shot clock until this (hole-card look window). */
    lookUntil: null,
    /** Epoch ms — final bets linger before clients see cleared bets + new board. */
    streetLingerUntil: null,
    streetLingerBets: null,
    streetLingerActions: null,
    streetLingerBoardLen: null,
    streetLingerStage: null,
    /** All-in: finishRound will deal the next street after linger. */
    runoutContinue: false,
    /** After final runout street linger, call showdown. */
    pendingShowdown: false,
  }
}

export function clearStreetLinger(hand) {
  if (!hand) return
  hand.streetLingerUntil = null
  hand.streetLingerBets = null
  hand.streetLingerActions = null
  hand.streetLingerBoardLen = null
  hand.streetLingerStage = null
}

export function isStreetLingering(hand) {
  return Boolean(hand?.streetLingerUntil && Date.now() < hand.streetLingerUntil)
}

export function isHandLive(hand) {
  return hand.stage !== 'idle' && hand.stage !== 'showdown'
}

/** Occupied seats clockwise after `start` (exclusive) whose player passes `accept`. */
function seatsAfter(room, start, accept) {
  const seats = []
  for (let step = 1; step <= SEAT_COUNT; step++) {
    const seat = (start + step + SEAT_COUNT) % SEAT_COUNT
    const playerId = room.seats[seat]
    if (playerId && accept(room.players.get(playerId))) seats.push(seat)
  }
  return seats
}

function entries(hand) {
  return [...hand.players.entries()].map(([playerId, state]) => ({ playerId, ...state, state }))
}

function contenders(hand) {
  return entries(hand).filter((p) => !p.folded)
}

function canAct(p) {
  return !p.folded && !p.allIn
}

/** Next player clockwise after `fromSeat` who still has decisions to make. */
function nextActor(hand, fromSeat) {
  const actors = entries(hand).filter(canAct)
  for (let step = 1; step <= SEAT_COUNT; step++) {
    const seat = (fromSeat + step) % SEAT_COUNT
    const actor = actors.find((p) => p.seat === seat)
    if (actor) return seat
  }
  return null
}

function commit(room, hand, playerId, amount) {
  const player = room.players.get(playerId)
  const state = hand.players.get(playerId)
  const paid = Math.max(0, Math.min(amount, player.stack))
  player.stack -= paid
  state.bet += paid
  state.total += paid
  if (player.stack === 0) state.allIn = true
  return paid
}

export function startHand(room, randomIndex) {
  if (isHandLive(room.hand)) throw new GameError('这手牌还没结束')
  const { smallBlind, bigBlind } = room.config
  const hasChips = (player) => player.stack > 0
  const order = seatsAfter(room, room.button, hasChips)
  if (order.length < 2) throw new GameError('至少需要两位有筹码的玩家入座')

  const button = order[0]
  const dealOrder = seatsAfter(room, button, hasChips)
  const hand = emptyHand(room.hand.id + 1)
  hand.stage = 'preflop'
  hand.deck = shuffle(createDeck(room.config?.deckMode), randomIndex)
  hand.dealOrder = dealOrder
  hand.button = button
  room.button = button

  for (const seat of dealOrder) {
    hand.players.set(room.seats[seat], {
      seat,
      bet: 0,
      total: 0,
      folded: false,
      allIn: false,
      acted: false,
      lastAction: null,
      vpip: false,
      pfr: false,
    })
  }
  for (let round = 0; round < 2; round++) {
    for (const seat of dealOrder) {
      const playerId = room.seats[seat]
      if (!hand.holes.has(playerId)) hand.holes.set(playerId, [])
      hand.holes.get(playerId).push(hand.deck.pop())
    }
  }

  const headsUp = dealOrder.length === 2
  hand.sbSeat = headsUp ? button : dealOrder[0]
  hand.bbSeat = headsUp ? dealOrder[0] : dealOrder[1]
  for (const [seat, amount, label] of [
    [hand.sbSeat, smallBlind, '小盲'],
    [hand.bbSeat, bigBlind, '大盲'],
  ]) {
    const playerId = room.seats[seat]
    const paid = commit(room, hand, playerId, amount)
    hand.players.get(playerId).lastAction = `${label} ${paid}`
  }
  // Face the larger amount actually posted (short blinds must not inflate toCall).
  const sbBet = hand.players.get(room.seats[hand.sbSeat]).bet
  const bbBet = hand.players.get(room.seats[hand.bbSeat]).bet
  hand.currentBet = Math.max(sbBet, bbBet)
  hand.minRaise = bigBlind
  room.hand = hand
  hand.toAct = nextActor(hand, hand.bbSeat)
  // Everyone may already be all-in from the blinds.
  if (hand.toAct === null || roundComplete(hand)) finishRound(room)
}

export function legalActions(room, playerId) {
  const hand = room.hand
  const state = hand.players.get(playerId)
  if (!isHandLive(hand) || !state || state.seat !== hand.toAct) return null
  // Hole-card look window: deal finished, but the shot clock hasn't started.
  if (hand.lookUntil && Date.now() < hand.lookUntil) return null
  // Street linger: final call/bet must stay visible before the next board/act.
  if (isStreetLingering(hand)) return null
  const stack = room.players.get(playerId).stack
  const toCall = Math.max(0, hand.currentBet - state.bet)
  const maxRaiseTo = state.bet + stack
  const minRaiseTo = Math.min(hand.currentBet + hand.minRaise, maxRaiseTo)
  return {
    toCall: Math.min(toCall, stack),
    canCheck: toCall === 0,
    canRaise: maxRaiseTo > hand.currentBet,
    isBet: hand.currentBet === 0,
    minRaiseTo,
    maxRaiseTo,
    currentBet: hand.currentBet,
  }
}

export function act(room, playerId, action) {
  const hand = room.hand
  const state = hand.players.get(playerId)
  const type = action?.type

  const legal = legalActions(room, playerId)
  if (!legal) throw new GameError('还没轮到你')
  if (type === 'fold') {
    state.folded = true
    state.lastAction = '盖牌'
    state.acted = true
    advance(room)
    return
  }
  if (type === 'check') {
    if (!legal.canCheck) throw new GameError(`需要跟注 ${legal.toCall}`)
    state.lastAction = '过牌'
  } else if (type === 'call') {
    if (legal.canCheck) throw new GameError('现在可以直接过牌')
    commit(room, hand, playerId, legal.toCall)
    state.lastAction = state.allIn ? '全下' : `跟注 ${legal.toCall}`
  } else if (type === 'allin' && !legal.canRaise) {
    // Short all-in: not enough chips to raise past the current bet — shove as a call.
    if (legal.canCheck || legal.toCall <= 0) throw new GameError('现在不能全下')
    commit(room, hand, playerId, legal.toCall)
    state.lastAction = '全下'
  } else if (type === 'raise' || type === 'allin') {
    if (!legal.canRaise) throw new GameError('现在不能加注')
    const raiseTo = type === 'allin' ? legal.maxRaiseTo : Math.floor(Number(action.amount))
    if (!Number.isFinite(raiseTo) || raiseTo > legal.maxRaiseTo) throw new GameError('筹码不够')
    if (raiseTo < legal.minRaiseTo) throw new GameError(`最少要到 ${legal.minRaiseTo}`)
    commit(room, hand, playerId, raiseTo - state.bet)
    const raiseSize = raiseTo - hand.currentBet
    // A short all-in (less than a full raise) does not reopen action for players who already acted.
    const fullRaise = raiseSize >= hand.minRaise
    if (fullRaise) {
      hand.minRaise = raiseSize
      for (const other of hand.players.values()) {
        if (other !== state && !other.folded && !other.allIn) other.acted = false
      }
    }
    hand.currentBet = Math.max(hand.currentBet, raiseTo)
    state.lastAction = state.allIn ? '全下' : `${legal.isBet ? '下注' : '加注'} ${raiseTo}`
  } else {
    throw new GameError('未知操作')
  }

  state.acted = true
  if (hand.stage === 'preflop') {
    if (type === 'call' || type === 'raise' || type === 'allin') state.vpip = true
    if (type === 'raise' || (type === 'allin' && state.bet > (legal.currentBet || 0))) state.pfr = true
  }
  advance(room)
}

/** Folds a player who left the table, whether or not it was their turn. */
export function forceFold(room, playerId) {
  const hand = room.hand
  const state = hand.players.get(playerId)
  if (!isHandLive(hand) || !state || state.folded) return
  // All-in players stay eligible for pots; standing up only frees the seat.
  if (state.allIn) return
  state.folded = true
  state.lastAction = '盖牌'
  if (state.seat === hand.toAct || contenders(hand).length <= 1) advance(room)
}

/** What a player does when their clock runs out. */
export function timeoutAction(room, playerId) {
  const legal = legalActions(room, playerId)
  if (!legal) return
  act(room, playerId, { type: legal.canCheck ? 'check' : 'fold' })
}

function roundComplete(hand) {
  const actors = entries(hand).filter(canAct)
  if (actors.length === 0) return true
  // acted is cleared only on a full raise, so players closed by a short all-in stay done
  // even when their bet is below currentBet.
  return actors.every((p) => p.acted)
}

function advance(room) {
  const hand = room.hand
  if (contenders(hand).length === 1) {
    winByFold(room)
    return
  }
  if (!roundComplete(hand)) {
    hand.toAct = nextActor(hand, hand.toAct ?? hand.button)
    return
  }
  finishRound(room)
}

function finishRound(room) {
  const hand = room.hand
  const continuing = Boolean(hand.runoutContinue)
  hand.runoutContinue = false

  const lingerBets = Array(SEAT_COUNT).fill(0)
  const lingerActions = Array(SEAT_COUNT).fill(null)
  let hadBets = false
  let boardBefore = hand.board.length
  let stageBefore = hand.stage

  if (!continuing) {
    // Snapshot before clearing — bot call + street end often share one act/broadcast.
    for (const state of hand.players.values()) {
      lingerBets[state.seat] = state.bet || 0
      lingerActions[state.seat] = state.lastAction
    }
    hadBets = lingerBets.some((amount) => amount > 0)
    boardBefore = hand.board.length
    stageBefore = hand.stage

    for (const state of hand.players.values()) {
      state.bet = 0
      state.acted = false
      if (!state.folded && !state.allIn) state.lastAction = null
    }
    hand.currentBet = 0
    hand.minRaise = room.config.bigBlind
  }

  const bettingOver = entries(hand).filter(canAct).length <= 1

  // One street per call so all-in runouts pause between flop / turn / river.
  if (NEXT_STREET[hand.stage]) {
    const next = NEXT_STREET[hand.stage]
    hand.deck.pop()
    for (let i = 0; i < STREET_CARDS[next]; i++) hand.board.push(hand.deck.pop())
    hand.stage = next

    if (!bettingOver) {
      hand.toAct = nextActor(hand, hand.button)
      if (hadBets) {
        armStreetLinger(hand, lingerBets, lingerActions, boardBefore, stageBefore, STREET_LINGER_MS)
      }
      return
    }

    hand.toAct = null
    const moreStreets = Boolean(NEXT_STREET[hand.stage])
    hand.runoutContinue = moreStreets
    hand.pendingShowdown = !moreStreets
    const ms = !continuing && hadBets ? STREET_LINGER_MS : RUNOUT_STREET_LINGER_MS
    armStreetLinger(
      hand,
      continuing ? Array(SEAT_COUNT).fill(0) : lingerBets,
      continuing ? Array(SEAT_COUNT).fill(null) : lingerActions,
      boardBefore,
      stageBefore,
      ms,
    )
    return
  }

  showdown(room)
  if (hadBets) {
    armStreetLinger(hand, lingerBets, lingerActions, boardBefore, stageBefore, SHOWDOWN_BET_LINGER_MS)
  }
}

function armStreetLinger(hand, bets, actions, boardLen, stage, ms = STREET_LINGER_MS) {
  hand.streetLingerUntil = Date.now() + ms
  hand.streetLingerBets = bets
  hand.streetLingerActions = actions
  hand.streetLingerBoardLen = boardLen
  hand.streetLingerStage = stage
}

/** After street linger timer: continue all-in runout or reveal showdown. */
export function continueAfterStreetLinger(room) {
  const hand = room.hand
  if (!hand) return
  if (hand.pendingShowdown) {
    hand.pendingShowdown = false
    hand.runoutContinue = false
    showdown(room)
    return
  }
  if (hand.runoutContinue) finishRound(room)
}

/** Splits committed chips into a main pot and side pots by all-in level. */
export function buildPots(hand) {
  const all = entries(hand)
  const live = all.filter((p) => !p.folded)
  const levels = [...new Set(live.map((p) => p.total))].filter((v) => v > 0).sort((a, b) => a - b)
  const pots = []
  let previous = 0
  for (const level of levels) {
    const amount = all.reduce((sum, p) => sum + Math.max(0, Math.min(p.total, level) - previous), 0)
    const eligible = live.filter((p) => p.total >= level).map((p) => p.playerId)
    if (amount > 0) pots.push({ amount, eligible })
    previous = level
  }
  const overflow = all.reduce((sum, p) => sum + Math.max(0, p.total - previous), 0)
  if (overflow && pots.length) pots[pots.length - 1].amount += overflow
  return pots
}

/** Clockwise from the button, so odd chips go to the first winner left of the dealer. */
function byPosition(hand, playerIds) {
  const distance = (id) => (hand.players.get(id).seat - hand.button + SEAT_COUNT - 1) % SEAT_COUNT
  return [...playerIds].sort((a, b) => distance(a) - distance(b))
}

function payout(room, pot, winners) {
  const ordered = byPosition(room.hand, winners)
  for (const [playerId, amount] of splitIntegerPot(pot.amount, ordered)) {
    const player = room.players.get(playerId)
    player.stack += amount
    if (player.bot) {
      player.railRows = Math.random() < 0.5 ? 1 : 2
      player.railSalt = 1 + Math.floor(Math.random() * 90000)
    }
  }
}

function showdown(room) {
  const hand = room.hand
  hand.stage = 'showdown'
  hand.toAct = null
  const hands = new Map()
  for (const p of contenders(hand)) {
    hands.set(
      p.playerId,
      bestHand(
        [...(hand.holes.get(p.playerId) ?? []), ...hand.board],
        normalizeDeckMode(room.config?.deckMode),
      ),
    )
  }

  const pots = buildPots(hand).map((pot) => {
    const best = Math.max(...pot.eligible.map((id) => hands.get(id).score))
    const winners = pot.eligible.filter((id) => hands.get(id).score === best)
    payout(room, pot, winners)
    // Full five for the banner; keyCards = category-defining subset for gold rims.
    const cards = [...new Set(winners.flatMap((id) => hands.get(id).cards ?? []))]
    const keyCards = [...new Set(winners.flatMap((id) => hands.get(id).keyCards ?? []))]
    return {
      amount: pot.amount,
      winners,
      handName: hands.get(winners[0]).name,
      cards,
      keyCards,
    }
  })
  hand.result = {
    byFold: false,
    pots,
    hands: Object.fromEntries([...hands].map(([id, h]) => [id, h.name])),
  }
}

function winByFold(room) {
  const hand = room.hand
  const [winner] = contenders(hand)
  const amount = entries(hand).reduce((sum, p) => sum + p.total, 0)
  const player = room.players.get(winner.playerId)
  player.stack += amount
  if (player.bot) {
    player.railRows = Math.random() < 0.5 ? 1 : 2
    player.railSalt = 1 + Math.floor(Math.random() * 90000)
  }
  hand.stage = 'showdown'
  hand.toAct = null
  hand.result = {
    byFold: true,
    pots: [{ amount, winners: [winner.playerId], handName: null, cards: [], keyCards: [] }],
    hands: {},
  }
}

export function potTotal(hand) {
  let total = 0
  for (const state of hand.players.values()) total += state.total
  return total
}
