export const HAND_CATEGORIES = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺']

const RANK_VALUE = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, T: 10, J: 11, Q: 12, K: 13, A: 14 }
const SCORE_BASE = 15

/** Highest card of the best straight in a descending unique value list, or 0. A-2-3-4-5 counts as 5-high. */
function straightHigh(values) {
  const set = new Set(values)
  if (set.has(14)) set.add(1)
  for (let high = 14; high >= 5; high--) {
    let run = true
    for (let v = high; v > high - 5; v--) {
      if (!set.has(v)) {
        run = false
        break
      }
    }
    if (run) return high
  }
  return 0
}

function result(category, ranks) {
  let score = category
  for (let i = 0; i < 5; i++) score = score * SCORE_BASE + (ranks[i] ?? 0)
  const name = category === 8 && ranks[0] === 14 ? '皇家同花顺' : HAND_CATEGORIES[category]
  return { category, ranks, score, name }
}

/** Best poker hand from 1–7 cards like 'As'. Higher `score` wins; equal scores split. */
export function evaluateHand(cards) {
  const values = cards.map((card) => RANK_VALUE[card[0]])
  const bySuit = new Map()
  const counts = new Map()
  cards.forEach((card, i) => {
    const suit = card[1]
    if (!bySuit.has(suit)) bySuit.set(suit, [])
    bySuit.get(suit).push(values[i])
    counts.set(values[i], (counts.get(values[i]) ?? 0) + 1)
  })

  const flushValues = [...bySuit.values()].find((list) => list.length >= 5)?.sort((a, b) => b - a)
  if (flushValues) {
    const high = straightHigh(flushValues)
    if (high) return result(8, [high])
  }

  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])
  const unique = [...counts.keys()].sort((a, b) => b - a)
  const kickers = (exclude, n) => unique.filter((v) => !exclude.includes(v)).slice(0, n)

  const [top, second] = groups
  if (top[1] === 4) return result(7, [top[0], ...kickers([top[0]], 1)])
  if (top[1] === 3 && second && second[1] >= 2) return result(6, [top[0], second[0]])
  if (flushValues) return result(5, flushValues.slice(0, 5))
  const straight = straightHigh(unique)
  if (straight) return result(4, [straight])
  if (top[1] === 3) return result(3, [top[0], ...kickers([top[0]], 2)])
  if (top[1] === 2 && second && second[1] === 2) {
    return result(2, [top[0], second[0], ...kickers([top[0], second[0]], 1)])
  }
  if (top[1] === 2) return result(1, [top[0], ...kickers([top[0]], 3)])
  return result(0, unique.slice(0, 5))
}
