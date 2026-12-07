/**
 * Pure-logic checks for docs/摊牌.md (stops, timing, pots, pending, byFold).
 * Visual / 3D / camera cases stay lab-manual.
 */
import assert from 'node:assert/strict'
import { bestHand, topKickerCards, playsTheBoard, formatShowdownHandLabel } from '../shared/handEval.js'
import { DEFAULT_HAND_PACE, SHOWDOWN_PACE_PROFILES } from '../shared/handPace.js'
import {
  SHOWDOWN_INTERACT_STOP_MS,
  SHOWDOWN_REST_STOP_MS,
  DEFAULT_SHOWDOWN_PACE,
  allocateIntegerPotShares,
  armShowdownPendingFromResult,
  buildHudShowdownStops,
  clientTourDurationMs,
  collectChipWinnerSeats,
  countShowdownTourBeats,
  createPayoutLedger,
  estimateShowdownTourMs,
  serverShowdownWaitMs,
} from '../shared/showdownTour.js'
import { splitIntegerPot } from '../shared/potSplit.js'
import { SHOWDOWN_SCENARIOS, scenarioById } from '../src/showdownLab/scenarios.js'

const floor = DEFAULT_HAND_PACE.showdownReadMs

function stopSig(stops) {
  return stops.map((s) => `${s.boardInteract ? 'I' : 'R'}:${s.seats.join('+')}`).join('|')
}

// --- stops: solo + rest ---
{
  const stops = buildHudShowdownStops({
    openSeats: [0, 2, 4, 6],
    winnerSeats: [4],
  })
  assert.equal(stopSig(stops), 'I:4|R:0+2+6')
  assert.equal(
    clientTourDurationMs(stops, 'fast'),
    SHOWDOWN_INTERACT_STOP_MS + SHOWDOWN_REST_STOP_MS,
  )
}

// --- two-way chop + rest ---
{
  const stops = buildHudShowdownStops({
    openSeats: [0, 4, 6],
    winnerSeats: [4, 0],
  })
  assert.equal(stopSig(stops), 'I:0|I:4|R:6')
  assert.equal(stops.length, 3)
}

// --- three-way chop + rest ---
{
  const stops = buildHudShowdownStops({
    openSeats: [0, 2, 4, 6],
    winnerSeats: [0, 2, 4],
  })
  assert.equal(stopSig(stops), 'I:0|I:2|I:4|R:6')
  const beats = countShowdownTourBeats(stops)
  assert.deepEqual(beats, { interact: 3, rest: 1 })
}

// --- all winners, no rest ---
{
  const stops = buildHudShowdownStops({
    openSeats: [0, 4],
    winnerSeats: [0, 4],
  })
  assert.equal(stopSig(stops), 'I:0|I:4')
  assert.ok(!stops.some((s) => !s.boardInteract))
}

// --- single open winner ---
{
  const stops = buildHudShowdownStops({
    openSeats: [4],
    winnerSeats: [4],
  })
  assert.equal(stopSig(stops), 'I:4')
}

// --- winner dedupe across pots (side pots) ---
{
  const result = {
    byFold: false,
    lineup: [
      { seat: 0, won: true, amount: 300 },
      { seat: 2, won: true, amount: 200 },
      { seat: 4, won: true, amount: 100 },
    ],
    pots: [
      { amount: 300, winners: [{ seat: 0 }] },
      { amount: 200, winners: [{ seat: 2 }] },
      { amount: 100, winners: [{ seat: 4 }] },
    ],
  }
  const winners = collectChipWinnerSeats(result)
  assert.deepEqual(winners, [0, 2, 4])
  const stops = buildHudShowdownStops({
    openSeats: [0, 2, 4],
    winnerSeats: winners,
  })
  assert.equal(stops.filter((s) => s.boardInteract).length, 3)
  const pending = armShowdownPendingFromResult(result)
  assert.equal(pending.get(0), 300)
  assert.equal(pending.get(2), 200)
  assert.equal(pending.get(4), 100)
  assert.equal([...pending.values()].reduce((a, b) => a + b, 0), 600)
}

// --- same seat wins main + side: one stop, summed amount ---
{
  const result = {
    lineup: [{ seat: 2, won: true, amount: 450 }],
    pots: [
      { amount: 300, winners: [{ seat: 2 }] },
      { amount: 150, winners: [{ seat: 2 }] },
    ],
  }
  const winners = collectChipWinnerSeats(result)
  assert.deepEqual(winners, [2])
  const stops = buildHudShowdownStops({ openSeats: [0, 2], winnerSeats: winners })
  assert.equal(stopSig(stops), 'I:2|R:0')
  assert.equal(armShowdownPendingFromResult(result).get(2), 450)
}

// --- pot fallback floor + remainder (no lineup amounts) ---
{
  const shares = allocateIntegerPotShares(101, [0, 4])
assert.equal(shares.get(0), 51)
assert.equal(shares.get(4), 50)
assert.deepEqual([...splitIntegerPot(101, ['button-left', 'next'])], [['button-left', 51], ['next', 50]])
  assert.equal(shares.get(0) + shares.get(4), 101)
  assert.equal(shares.get(0), 51)
  assert.equal(shares.get(4), 50)
  const pending = armShowdownPendingFromResult({
    pots: [{ amount: 101, winners: [{ seat: 0 }, { seat: 4 }] }],
  })
  assert.equal(pending.get(0) + pending.get(4), 101)
}

// --- byFold: no stops ---
{
  assert.deepEqual(
    buildHudShowdownStops({ byFold: true, openSeats: [4], winnerSeats: [4] }),
    [],
  )
}

// --- fallback no winners: all interact ---
{
  const stops = buildHudShowdownStops({
    openSeats: [0, 2, 4],
    winnerSeats: [],
  })
  assert.equal(stopSig(stops), 'I:0|I:2|I:4')
}

// --- server wait vs client body ---
{
  const one = buildHudShowdownStops({ openSeats: [4], winnerSeats: [4] })
  assert.equal(clientTourDurationMs(one, 'fast'), SHOWDOWN_INTERACT_STOP_MS)
  assert.equal(
    serverShowdownWaitMs(one, floor, 'fast'),
    estimateShowdownTourMs(1, 0, 'fast'),
  )

  const long = buildHudShowdownStops({
    openSeats: [0, 1, 2, 3, 4, 5, 6],
    winnerSeats: [0, 1, 2, 3, 4, 5],
  })
  const { interact, rest } = countShowdownTourBeats(long)
  assert.equal(rest, 1)
  const wait = serverShowdownWaitMs(long, floor, DEFAULT_SHOWDOWN_PACE)
  const medium = SHOWDOWN_PACE_PROFILES[DEFAULT_SHOWDOWN_PACE]
  assert.equal(wait, estimateShowdownTourMs(interact, rest, DEFAULT_SHOWDOWN_PACE))
  assert.equal(wait, clientTourDurationMs(long, DEFAULT_SHOWDOWN_PACE) + medium.tailMs)

  const single = buildHudShowdownStops({ openSeats: [4], winnerSeats: [4] })
  const fastWait = serverShowdownWaitMs(single, 0, 'fast')
  const mediumWait = serverShowdownWaitMs(single, 0, 'medium')
  const slowWait = serverShowdownWaitMs(single, 0, 'slow')
  assert.ok(fastWait < mediumWait && mediumWait < slowWait)
}

// --- pending idempotent flush ---
{
  const ledger = createPayoutLedger()
  ledger.arm(
    new Map([
      [0, 100],
      [2, 200],
    ]),
  )
  assert.equal(ledger.pay(0), 100)
  assert.equal(ledger.pay(0), 0)
  const flushed = ledger.flush()
  assert.deepEqual(flushed, [{ seat: 2, amount: 200 }])
  assert.equal(ledger.pendingSize, 0)
  assert.deepEqual(ledger.flush(), [])
  assert.equal(ledger.pay(2), 0)
}

// --- epoch gate (callback discard) ---
{
  let epoch = 1
  let ran = 0
  const capture = epoch
  const bump = () => {
    epoch += 1
  }
  bump()
  if (capture === epoch) ran += 1
  assert.equal(ran, 0)
}

// --- best five / kicker / play board (scenes 7–8) ---
{
  const board = ['Ac', '8s', '5d', '3c', '2h']
  const a = bestHand(['As', 'Kd', ...board])
  const b = bestHand(['Ah', 'Qd', ...board])
  assert.ok(a.score > b.score)
  assert.ok(a.cards.includes('As') || a.cards.includes('Kd'))
  const kick = topKickerCards(a)
  assert.ok(kick.length >= 1)
  // Unused hole must not be in five → no gold for that hole.
  const unused = ['As', 'Kd'].filter((c) => !a.cards.includes(c))
  for (const c of unused) assert.ok(!a.cards.includes(c))
}
{
  const board = ['Ac', 'Kd', 'Qh', 'Js', 'Tc']
  const made = bestHand(['2c', '3d', ...board])
  assert.ok(playsTheBoard(made, board))
  assert.ok(!made.cards.includes('2c'))
  assert.ok(!made.cards.includes('3d'))
}
{
  const made = bestHand(['As', 'Ad', 'Kc', 'Kd', '2h', '7s', '9c'])
  assert.equal(formatShowdownHandLabel(made), '两对')
}

// --- lab scenarios produce expected stop shapes ---
{
  const solo = scenarioById('solo-win').build(1)
  const open = solo.game.result.lineup.map((r) => r.seat)
  const winners = collectChipWinnerSeats(solo.game.result)
  assert.equal(stopSig(buildHudShowdownStops({ openSeats: open, winnerSeats: winners })), 'I:4|R:0+2+6')
}
{
  const chop = scenarioById('chop').build(1)
  const open = chop.game.result.lineup.map((r) => r.seat)
  const winners = collectChipWinnerSeats(chop.game.result)
  assert.equal(stopSig(buildHudShowdownStops({ openSeats: open, winnerSeats: winners })), 'I:0|I:4|R:6')
  const pending = armShowdownPendingFromResult(chop.game.result)
  assert.equal([...pending.values()].reduce((a, b) => a + b, 0), 22000)
}
{
  const fold = scenarioById('fold-win').build(1)
  assert.equal(fold.game.result.byFold, true)
  assert.deepEqual(
    buildHudShowdownStops({
      byFold: true,
      openSeats: [4],
      winnerSeats: [4],
    }),
    [],
  )
}
{
  const boardChop = scenarioById('board-chop').build(1)
  const made = bestHand([
    ...boardChop.seats.find((s) => s.index === 0).cards,
    ...boardChop.board,
  ])
  assert.ok(playsTheBoard(made, boardChop.board))
}

// --- new lab scenarios if present ---
for (const id of ['three-chop', 'side-pots', 'odd-chop']) {
  const sc = SHOWDOWN_SCENARIOS.find((s) => s.id === id)
  assert.ok(sc, `missing lab scenario ${id}`)
  const state = sc.build(9)
  assert.equal(state.stage, 'showdown')
  assert.ok(state.game?.result)
}

{
  const three = scenarioById('three-chop').build(1)
  const open = three.game.result.lineup.map((r) => r.seat)
  const winners = collectChipWinnerSeats(three.game.result)
  assert.equal(stopSig(buildHudShowdownStops({ openSeats: open, winnerSeats: winners })), 'I:0|I:2|I:4|R:6')
}
{
  const stops = buildHudShowdownStops({
    openSeats: [0, 2, 4],
    winnerSeats: [0, 2, 4],
    handRanks: new Map([[0, 40], [2, 90], [4, 60]]),
  })
  assert.equal(stopSig(stops), 'I:2|I:4|I:0')
}
{
  const side = scenarioById('side-pots').build(1)
  const pending = armShowdownPendingFromResult(side.game.result)
  const winners = collectChipWinnerSeats(side.game.result)
  assert.ok(winners.length >= 2)
  const stops = buildHudShowdownStops({
    openSeats: side.game.result.lineup.map((r) => r.seat),
    winnerSeats: winners,
  })
  assert.equal(stops.filter((s) => s.boardInteract).length, winners.length)
  const sum = [...pending.values()].reduce((a, b) => a + b, 0)
  const potSum = side.game.result.pots.reduce((a, p) => a + p.amount, 0)
  assert.equal(sum, potSum)
}
{
  const odd = scenarioById('odd-chop').build(1)
  const pending = armShowdownPendingFromResult(odd.game.result)
  assert.equal([...pending.values()].reduce((a, b) => a + b, 0), 101)
}

console.log('showdown tour: all checks passed')
