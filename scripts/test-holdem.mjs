import assert from 'node:assert/strict'
import { SEAT_COUNT } from '../shared/cards.js'
import {
  DEFAULT_CONFIG,
  GameError,
  act,
  buildPots,
  clearStreetLinger,
  continueAfterStreetLinger,
  emptyHand,
  forceFold,
  startHand,
} from '../server/holdem.js'

function seededIndex(seed) {
  let state = seed
  return (size) => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state % size
  }
}

/** Classic micro-stakes for readable raise sizes; override with `blinds`. */
function table(stacks, blinds = { smallBlind: 10, bigBlind: 20 }) {
  const room = {
    seats: Array(SEAT_COUNT).fill(null),
    players: new Map(),
    button: -1,
    hand: emptyHand(),
    config: { ...DEFAULT_CONFIG, ...blinds },
  }
  Object.entries(stacks).forEach(([seat, stack]) => {
    const id = `p${seat}`
    room.seats[Number(seat)] = id
    room.players.set(id, { id, stack })
  })
  return room
}

/** Unit tests skip wall-clock linger / peek windows. */
function flushTable(room) {
  const hand = room.hand
  if (!hand) return
  hand.lookUntil = null
  let guard = 0
  while (guard++ < 40) {
    if (!hand.streetLingerUntil && !hand.runoutContinue && !hand.pendingShowdown) break
    if (hand.streetLingerUntil) clearStreetLinger(hand)
    continueAfterStreetLinger(room)
  }
}

const chips = (room) =>
  [...room.players.values()].reduce((sum, p) => sum + p.stack, 0) +
  [...room.hand.players.values()].reduce((sum, s) => sum + (room.hand.stage === 'showdown' ? 0 : s.total), 0)
const toActId = (room) => room.seats[room.hand.toAct]
const play = (room, type, amount) => {
  flushTable(room)
  return act(room, toActId(room), { type, amount })
}

// Three-handed: blinds, action order, betting rounds, conservation.
{
  const room = table({ 0: 2000, 3: 2000, 6: 2000 })
  const total = chips(room)
  startHand(room, seededIndex(1))
  assert.equal(room.hand.button, 0)
  assert.equal(room.hand.sbSeat, 3)
  assert.equal(room.hand.bbSeat, 6)
  assert.equal(room.hand.toAct, 0, 'UTG (the button, three-handed) acts first preflop')
  assert.throws(() => play(room, 'raise', 30), GameError, 'min raise is to 40')
  play(room, 'raise', 60)
  play(room, 'call')
  assert.equal(room.hand.stage, 'preflop', 'big blind still has the option')
  play(room, 'call')
  assert.equal(room.hand.stage, 'flop')
  assert.equal(room.hand.board.length, 3)
  assert.equal(room.hand.toAct, 3, 'small blind acts first after the flop')
  play(room, 'check')
  play(room, 'raise', 100)
  play(room, 'fold')
  play(room, 'call')
  assert.equal(room.hand.stage, 'turn')
  for (let i = 0; i < 4; i++) play(room, 'check')
  assert.equal(room.hand.stage, 'showdown')
  assert.equal(room.hand.board.length, 5)
  assert.equal(chips(room), total, 'chips are conserved')
  assert.equal(room.hand.result.pots.reduce((s, p) => s + p.amount, 0), 380)
  console.log('three-handed ok, winner hand:', room.hand.result.pots[0].handName)
}

// Heads-up: the button posts the small blind and acts first preflop, last afterwards.
{
  const room = table({ 2: 1000, 5: 1000 })
  startHand(room, seededIndex(7))
  assert.equal(room.hand.button, 2)
  assert.equal(room.hand.sbSeat, 2)
  assert.equal(room.hand.toAct, 2)
  play(room, 'call')
  play(room, 'check')
  assert.equal(room.hand.stage, 'flop')
  assert.equal(room.hand.toAct, 5)
  play(room, 'raise', 40)
  play(room, 'fold')
  assert.equal(room.hand.result.byFold, true)
  assert.equal(room.players.get('p5').stack, 1020, 'paid 20 + 40, won the 80 pot')
  startHand(room, seededIndex(8))
  assert.equal(room.hand.button, 5, 'button moves')
  console.log('heads-up ok')
}

// All-in for different amounts builds side pots and runs the board out.
{
  const room = table({ 1: 100, 4: 300, 7: 1000 })
  const total = chips(room)
  startHand(room, seededIndex(3))
  let guard = 0
  while (room.hand.stage !== 'showdown') {
    assert.ok(++guard < 40, 'all-in runout terminates')
    flushTable(room)
    if (room.hand.stage === 'showdown') break
    play(room, 'allin')
  }
  flushTable(room)
  assert.equal(room.hand.board.length, 5)
  const amounts = room.hand.result.pots.map((p) => p.amount)
  assert.deepEqual(amounts, [300, 400, 700])
  assert.equal(chips(room), total)
  console.log('side pots ok', room.hand.result.pots.map((p) => `${p.amount}->${p.winners.join('/')}`).join(' '))
}

// Folded money stays in the pot it was committed to.
{
  const hand = emptyHand()
  hand.players.set('a', { seat: 0, total: 500, folded: false })
  hand.players.set('b', { seat: 1, total: 200, folded: false })
  hand.players.set('c', { seat: 2, total: 350, folded: true })
  assert.deepEqual(
    buildPots(hand).map((p) => [p.amount, p.eligible.join('')]),
    [
      [600, 'ab'],
      [450, 'a'],
    ],
  )
  console.log('pot building ok')
}

// A short all-in does not reopen action for players who already acted.
{
  const room = table({ 0: 2000, 3: 70, 6: 2000 })
  startHand(room, seededIndex(1))
  assert.equal(room.hand.toAct, 0)
  play(room, 'raise', 60)
  assert.equal(room.hand.toAct, 3)
  play(room, 'allin')
  assert.equal(room.hand.players.get('p3').bet, 70)
  assert.equal(room.hand.players.get('p0').acted, true, 'raiser stays closed after short all-in')
  assert.equal(room.hand.toAct, 6, 'only the big blind still owes action')
  play(room, 'call')
  assert.equal(room.hand.stage, 'flop', 'hand advances without reopening the raiser')
  console.log('short all-in reopen rule ok')
}

// Short big blind: currentBet equals the amount actually posted, not the blind level.
{
  const room = table({ 0: 500, 3: 80, 6: 15 }, { smallBlind: 10, bigBlind: 20 })
  startHand(room, seededIndex(1))
  assert.equal(room.hand.players.get('p6').bet, 15, 'BB posts all remaining chips')
  assert.equal(room.hand.currentBet, 15, 'toCall must not inflate past the short BB')
  assert.equal(room.hand.minRaise, 20)
  assert.equal(room.hand.toAct, 0)
  play(room, 'call')
  assert.equal(room.hand.players.get('p0').bet, 15, 'UTG matches the short BB, not 20')
  console.log('short blind currentBet ok')
}

// Standing / leaving while all-in must not fold away pot equity.
{
  const room = table({ 0: 40, 3: 200, 6: 200 })
  startHand(room, seededIndex(1))
  assert.equal(room.hand.toAct, 0)
  play(room, 'allin')
  assert.equal(room.hand.players.get('p0').allIn, true)
  forceFold(room, 'p0')
  assert.equal(room.hand.players.get('p0').folded, false, 'all-in cannot be force-folded')
  assert.equal(room.hand.stage, 'preflop')
  console.log('all-in forceFold protected ok')
}

console.log('holdem engine: all checks passed')
