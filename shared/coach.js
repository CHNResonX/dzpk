import { RANKS, createDeck, normalizeDeckMode } from './cards.js'
import { HAND_CATEGORIES, evaluateHand } from './handEval.js'

const RANK_NAME = { T: '10' }

function defaultRandom(size) {
  return Math.floor(Math.random() * size)
}

/** e.g. 'AKs' style description: 口袋对 / 同花 / 杂色. */
export function describeStartingHand([a, b]) {
  const order = (card) => RANKS.indexOf(card[0])
  const [high, low] = order(a) >= order(b) ? [a, b] : [b, a]
  const label = (card) => RANK_NAME[card[0]] ?? card[0]
  if (high[0] === low[0]) return `口袋对 ${label(high)}`
  return `${high[1] === low[1] ? '同花' : '杂色'} ${label(high)}${label(low)}`
}

/**
 * Monte Carlo share of the pot against `opponents` random hands.
 * Ties count as a split, so `equity` = win + tie share.
 */
export function estimateEquity(
  hole,
  board,
  opponents,
  iterations = 1500,
  random = defaultRandom,
  deckMode = 'long',
) {
  const mode = normalizeDeckMode(deckMode)
  if (opponents < 1) return { win: 1, tie: 0, equity: 1, iterations: 0 }
  const known = new Set([...hole, ...board])
  const stub = createDeck(mode).filter((card) => !known.has(card))
  const need = 5 - board.length + opponents * 2
  let wins = 0
  let ties = 0
  let equity = 0

  for (let n = 0; n < iterations; n++) {
    for (let i = 0; i < need; i++) {
      const j = i + random(stub.length - i)
      ;[stub[i], stub[j]] = [stub[j], stub[i]]
    }
    const runout = board.concat(stub.slice(0, 5 - board.length))
    const mine = evaluateHand(hole.concat(runout), mode).score
    let best = true
    let tied = 1
    for (let o = 0; o < opponents; o++) {
      const offset = 5 - board.length + o * 2
      const theirs = evaluateHand([stub[offset], stub[offset + 1], ...runout], mode).score
      if (theirs > mine) {
        best = false
        break
      }
      if (theirs === mine) tied++
    }
    if (!best) continue
    if (tied === 1) wins++
    else ties++
    equity += 1 / tied
  }
  return { win: wins / iterations, tie: ties / iterations, equity: equity / iterations, iterations }
}

/**
 * Unseen cards that lift my hand to a better category that the board alone doesn't give everyone.
 * Only meaningful on the flop and turn.
 */
export function findOuts(hole, board, deckMode = 'long') {
  const mode = normalizeDeckMode(deckMode)
  if (board.length < 3 || board.length > 4) return { count: 0, groups: [] }
  const categoryStrength = (category) =>
    mode === 'short' && category === 5 ? 6 : mode === 'short' && category === 6 ? 5 : category
  const current = categoryStrength(evaluateHand([...hole, ...board], mode).category)
  const known = new Set([...hole, ...board])
  const groups = new Map()
  for (const card of createDeck(mode)) {
    if (known.has(card)) continue
    const next = evaluateHand([...hole, ...board, card], mode)
    if (categoryStrength(next.category) <= current) continue
    if (categoryStrength(evaluateHand([...board, card], mode).category) >= categoryStrength(next.category)) continue
    const name = next.name
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(card)
  }
  const list = [...groups.entries()]
    .map(([name, cards]) => ({ name, cards }))
    .sort((a, b) => {
      const order =
        mode === 'short'
          ? ['高牌', '一对', '两对', '三条', '顺子', '葫芦', '同花', '四条', '同花顺']
          : HAND_CATEGORIES
      return order.indexOf(b.name) - order.indexOf(a.name)
    })
  return { count: list.reduce((sum, g) => sum + g.cards.length, 0), groups: list }
}

/** Chance to hit at least one out on the next card, and by the river from the flop. */
export function outsOdds(outs, boardLength, deckMode = 'long') {
  const unseen = (normalizeDeckMode(deckMode) === 'short' ? 36 : 52) - 2 - boardLength
  const nextCard = outs / unseen
  const byRiver = boardLength === 3 ? 1 - ((unseen - outs) / unseen) * ((unseen - 1 - outs) / (unseen - 1)) : nextCard
  return { nextCard, byRiver }
}

/** Share of the final pot I must win for a call to break even. */
export function potOdds(toCall, pot) {
  if (toCall <= 0) return 0
  return toCall / (pot + toCall)
}

export function currentHandName(hole, board, deckMode = 'long') {
  if (board.length === 0) return describeStartingHand(hole)
  return evaluateHand([...hole, ...board], normalizeDeckMode(deckMode)).name
}

/** Rough chen-like score for teaching preflop, not a solver. */
function startingStrength([a, b]) {
  const rank = (card) => ({ '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, T: 10, J: 11, Q: 12, K: 13, A: 14 })[card[0]]
  const hi = Math.max(rank(a), rank(b))
  const lo = Math.min(rank(a), rank(b))
  let score = hi
  if (hi === lo) score = Math.max(5, hi + 2)
  else {
    if (a[1] === b[1]) score += 2
    const gap = hi - lo - 1
    if (gap === 0) score += 1
    else if (gap === 1) score += 0
    else if (gap >= 3) score -= gap - 1
    if (hi < 12 && gap >= 2) score -= 1
  }
  return score
}

/**
 * Position labels relative to the button for `seatCount` players in the hand.
 * `offset` 0 = button, then clockwise SB, BB, UTG...
 */
export function positionName(offset, seatCount) {
  if (seatCount <= 2) return offset === 0 ? '按钮（小盲）' : '大盲'
  if (offset === 0) return '按钮'
  if (offset === 1) return '小盲'
  if (offset === 2) return '大盲'
  if (offset === 3) return '枪口'
  if (offset === seatCount - 1) return '关煞'
  if (offset >= seatCount - 2) return '后位'
  return '中位'
}

/** Short coaching line for preflop only. */
export function preflopAdvice(hole, offset, seatCount) {
  if (!hole || hole.length !== 2 || seatCount < 2) return null
  const score = startingStrength(hole)
  const position = positionName(offset, seatCount)
  const early = offset >= 3 && offset <= Math.max(3, seatCount - 4)
  const late = offset === 0 || offset >= seatCount - 2
  const blind = offset === 1 || offset === 2

  let tip
  if (score >= 14) tip = '很强的起手牌，多数位置可以加注争抢'
  else if (score >= 11) tip = early ? '偏早位置要谨慎，有人加注时考虑丢掉' : '可以主动加注，遇到再加注再评估'
  else if (score >= 9) tip = late || blind ? '后位/盲位可以偷鸡或防守' : '早中位置建议放弃，别勉强进池'
  else tip = '偏弱，没有便宜看牌机会就该弃掉'

  return { position, tip, score }
}
