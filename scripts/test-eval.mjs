import assert from 'node:assert/strict'
import { bestHand, evaluateHand } from '../shared/handEval.js'

const hand = (text) => evaluateHand(text.split(' '))
const name = (text) => hand(text).name
const beats = (a, b) => assert.ok(hand(a).score > hand(b).score, `${a} should beat ${b}`)
const ties = (a, b) => assert.equal(hand(a).score, hand(b).score, `${a} should tie ${b}`)

assert.equal(name('As Ks Qs Js Ts 2d 3c'), '皇家同花顺')
ties('As Ks Qs Js Ts 2d 3c', 'Ah Kh Qh Jh Th 2c 3d')
assert.equal(name('9h 8h 7h 6h 5h Ad Ac'), '同花顺')
assert.equal(name('Ah 2h 3h 4h 5h Kd Kc'), '同花顺')
assert.equal(name('7s 7h 7d 7c Ks 2d 3c'), '四条')
assert.equal(name('7s 7h 7d Kc Ks 2d 3c'), '葫芦')
assert.equal(name('7s 7h 7d Kc Ks Kd 3c'), '葫芦')
assert.equal(name('2s 9s Js Ks 4s 4d 4c'), '同花')
assert.equal(name('Ad 2c 3h 4s 5d 9c Kh'), '顺子')
assert.equal(name('Td Jc Qh Ks Ad 2c 3h'), '顺子')
assert.equal(name('7s 7h 7d Kc 2s 9d 3c'), '三条')
assert.equal(name('7s 7h Kd Kc 2s 9d 3c'), '两对')
assert.equal(name('7s 7h Kd Qc 2s 9d 3c'), '一对')
assert.equal(name('7s 4h Kd Qc 2s 9d 3c'), '高牌')

beats('Ah 2h 3h 4h 5h Kd Kc', 'Ad Kd Qd Jd 9d 2c 3c')
beats('6c 2d 3h 4s 5d 9c Kh', 'Ad 2c 3h 4s 5d 9c Kh')
beats('7s 7h 7d Kc Ks Kd 3c', '7s 7h 7d Qc Qs 2d 3c')
beats('Ks Kh 7d 7c As 2d 3c', 'Ks Kh 7d 7c Qs 2d 3c')
beats('As Ah 9d 8c 6s 3d 2c', 'As Ah 9d 8c 4s 3d 2c')
ties('As Kh Qd Jc 9s 3d 2c', 'Ac Kd Qh Js 9d 3s 2h')
ties('Ts Jh Qd Kc As 2d 2c', 'Td Jc Qh Ks Ad 3h 3s')
beats('Ts Jh Qd Kc As 2d 2c', 'Ts Jh Qd Kc 9s 2d 2c')

const twoPair = bestHand('6h 8h 2d 8s 6c Kd Qs'.split(' '))
assert.equal(twoPair.name, '两对')
assert.equal(twoPair.keyCards.length, 4, '两对只高亮组成两对的四张牌，不含踢脚')

console.log('hand evaluator: all checks passed')
