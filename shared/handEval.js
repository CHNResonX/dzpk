export const HAND_CATEGORIES = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺']

const RANK_VALUE = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, T: 10, J: 11, Q: 12, K: 13, A: 14 }
const VALUE_LABEL = {
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
}
const SCORE_BASE = 15

export function rankLabel(value) {
  return VALUE_LABEL[value] ?? String(value ?? '')
}

/** True when the best five cards are entirely on the board (no hole card used). */
export function playsTheBoard(made, board) {
  const five = made?.cards ?? []
  if (!five.length || !board?.length) return false
  const boardSet = new Set(board)
  return five.every((code) => boardSet.has(code))
}

/**
 * Category + primary ranks that kickers break ties on.
 * null → hand type never uses kicker pulse (straight / flush / full house / …).
 */
export function kickerCompareKey(made) {
  const cat = made?.category
  const r = made?.ranks ?? []
  if (cat === 1 || cat === 3 || cat === 7) return r[0] != null ? `${cat}:${r[0]}` : null
  if (cat === 2) return r[0] != null && r[1] != null ? `${cat}:${r[0]}:${r[1]}` : null
  if (cat === 0) return r[0] != null ? `${cat}:${r[0]}` : null
  return null
}

/**
 * Highest-rank kicker card(s) in the made five (exclude category key cards).
 * Only these should gold-pulse; lesser kickers stay plain `is-hand`.
 */
export function topKickerCards(made) {
  const five = made?.cards ?? []
  if (!five.length) return []
  const keySet = new Set(made?.keyCards ?? [])
  const kickers = five.filter((code) => code && !keySet.has(code))
  if (!kickers.length) return []
  let best = 0
  for (const code of kickers) {
    const v = RANK_VALUE[code[0]] ?? 0
    if (v > best) best = v
  }
  return kickers.filter((code) => (RANK_VALUE[code[0]] ?? 0) === best)
}

/**
 * Showdown nameplate caption (no 「踢脚」 copy — kickers use gold pulse on the cards).
 */
export function formatShowdownHandLabel(made, { board = [], split = false } = {}) {
  if (!made?.name) return ''
  const cat = made.category ?? 0
  const ranks = made.ranks ?? []
  const onBoard = playsTheBoard(made, board)

  let head = made.name
  if (cat === 1 && ranks[0]) head = `一对${rankLabel(ranks[0])}`
  else if (cat === 3 && ranks[0]) head = `三条${rankLabel(ranks[0])}`
  else if (cat === 2) head = '两对'
  else if (cat === 7 && ranks[0]) head = `四条${rankLabel(ranks[0])}`
  else if (cat === 6 && ranks[0] && ranks[1]) {
    head = `葫芦${rankLabel(ranks[0])}${rankLabel(ranks[1])}`
  } else if (cat === 0 && ranks[0]) head = `高牌${rankLabel(ranks[0])}`

  if (onBoard) {
    return split ? `${head} · 打公共牌 · 平分` : `${head} · 打公共牌`
  }
  return head
}

/** Highest card of the best straight in a descending unique value list, or 0. A-2-3-4-5 counts as 5-high. */
function straightHigh(values, deckMode = 'long') {
  const set = new Set(values)
  if (set.has(14)) set.add(1)
  const lowestHigh = deckMode === 'short' ? 9 : 5
  for (let high = 14; high >= lowestHigh; high--) {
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

function result(category, ranks, deckMode = 'long') {
  const scoreCategory =
    deckMode === 'short' ? (category === 5 ? 6 : category === 6 ? 5 : category) : category
  let score = scoreCategory
  for (let i = 0; i < 5; i++) score = score * SCORE_BASE + (ranks[i] ?? 0)
  const name = category === 8 && ranks[0] === 14 ? '皇家同花顺' : HAND_CATEGORIES[category]
  return { category, ranks, score, name }
}

/** Best poker hand from 1–7 cards like 'As'. Higher `score` wins; equal scores split. */
export function evaluateHand(cards, deckMode = 'long') {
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
    const high = straightHigh(flushValues, deckMode)
    if (high) return result(8, [high], deckMode)
  }

  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])
  const unique = [...counts.keys()].sort((a, b) => b - a)
  const kickers = (exclude, n) => unique.filter((v) => !exclude.includes(v)).slice(0, n)

  const [top, second] = groups
  if (top[1] === 4) return result(7, [top[0], ...kickers([top[0]], 1)], deckMode)
  if (top[1] === 3 && second && second[1] >= 2) return result(6, [top[0], second[0]], deckMode)
  if (flushValues) return result(5, flushValues.slice(0, 5), deckMode)
  const straight = straightHigh(unique, deckMode)
  if (straight) return result(4, [straight], deckMode)
  if (top[1] === 3) return result(3, [top[0], ...kickers([top[0]], 2)], deckMode)
  if (top[1] === 2 && second && second[1] === 2) {
    return result(2, [top[0], second[0], ...kickers([top[0], second[0]], 1)], deckMode)
  }
  if (top[1] === 2) return result(1, [top[0], ...kickers([top[0]], 3)], deckMode)
  return result(0, unique.slice(0, 5), deckMode)
}

/**
 * Cards that *define* the category (exclude kickers).
 * 高牌→1 · 一对→2 · 两对→4 · 三条→3 · 四条→4 · 顺/同花/葫芦/同花顺→5
 */
export function keyCardsForHand(five, category, ranks) {
  const list = (five ?? []).filter(Boolean)
  if (!list.length) return []
  const cat = category ?? 0
  const primary = ranks?.[0]
  const secondary = ranks?.[1]

  if (cat === 0) {
    // High card — only the highest rank.
    const high = primary ?? Math.max(...list.map((c) => RANK_VALUE[c[0]]))
    return list.filter((c) => RANK_VALUE[c[0]] === high).slice(0, 1)
  }
  if (cat === 1) {
    return list.filter((c) => RANK_VALUE[c[0]] === primary)
  }
  if (cat === 2) {
    return list.filter((c) => {
      const v = RANK_VALUE[c[0]]
      return v === primary || v === secondary
    })
  }
  if (cat === 3) {
    return list.filter((c) => RANK_VALUE[c[0]] === primary)
  }
  if (cat === 7) {
    return list.filter((c) => RANK_VALUE[c[0]] === primary)
  }
  // Straight, flush, full house, straight flush — all five.
  return list.slice()
}

/**
 * Best 5-card hand from up to 7 cards, including the concrete card codes used
 * and the subset that defines the category (for gold rim highlights).
 */
export function bestHand(cards, deckMode = 'long') {
  const list = cards.filter(Boolean)
  const finish = (ev, five) => ({
    ...ev,
    cards: five.slice(),
    keyCards: keyCardsForHand(five, ev.category, ev.ranks),
  })
  if (list.length <= 5) {
    return finish(evaluateHand(list, deckMode), list)
  }
  let best = null
  const n = list.length
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const five = [list[a], list[b], list[c], list[d], list[e]]
            const ev = evaluateHand(five, deckMode)
            if (!best || ev.score > best.score) best = finish(ev, five)
          }
        }
      }
    }
  }
  return best
}
