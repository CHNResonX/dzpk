import assert from 'node:assert/strict'
import { describeStartingHand, estimateEquity, findOuts, outsOdds, potOdds } from '../shared/coach.js'

assert.equal(describeStartingHand(['Kh', 'Ah']), '同花 AK')
assert.equal(describeStartingHand(['Td', 'Tc']), '口袋对 10')
assert.equal(describeStartingHand(['7s', 'Qd']), '杂色 Q7')

const aces = estimateEquity(['As', 'Ah'], [], 1, 4000)
assert.ok(aces.equity > 0.82 && aces.equity < 0.88, `AA vs 1 ≈ 85%, got ${aces.equity}`)
const sevenTwo = estimateEquity(['7c', '2d'], [], 1, 4000)
assert.ok(sevenTwo.equity > 0.3 && sevenTwo.equity < 0.38, `72o vs 1 ≈ 35%, got ${sevenTwo.equity}`)
const nuts = estimateEquity(['As', 'Ks'], ['Qs', 'Js', 'Ts'], 3, 300)
assert.equal(nuts.equity, 1, 'royal flush never loses')
const chop = estimateEquity(['2c', '3d'], ['As', 'Ks', 'Qs', 'Js', 'Ts'], 1, 300)
assert.equal(chop.equity, 1 / 2 + 0, 'board plays: always a split')

const flushDraw = findOuts(['Ah', '9h'], ['Kh', '7h', '2c'])
const flushOuts = flushDraw.groups.find((g) => g.name === '同花')
assert.equal(flushOuts.cards.length, 9, 'nine flush outs')
const openEnder = findOuts(['9c', '8d'], ['7s', '6h', '2c'])
assert.equal(openEnder.groups.find((g) => g.name === '顺子').cards.length, 8, 'eight straight outs')
const boardPair = findOuts(['Ac', 'Kd'], ['7s', '7h', '2c', '9d'])
assert.ok(!boardPair.groups.some((g) => g.name === '两对' && g.cards.some((c) => c[0] === '9')), 'pairing the board is not an out')

const odds = outsOdds(9, 3)
assert.ok(Math.abs(odds.byRiver - 0.35) < 0.01, `9 outs on the flop ≈ 35%, got ${odds.byRiver}`)
assert.equal(potOdds(50, 100), 50 / 150)
assert.equal(potOdds(0, 100), 0)

console.log('AA', aces.equity.toFixed(3), '72o', sevenTwo.equity.toFixed(3), 'flush draw outs', flushDraw.count)
console.log('coach: all checks passed')
