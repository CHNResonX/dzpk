export const SEAT_COUNT = 9
export const HIDDEN_CARD = '??'

export const SUITS = ['s', 'h', 'd', 'c']
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
export const DECK_MODES = ['long', 'short']
export function normalizeDeckMode(mode) {
  return mode === 'short' ? 'short' : 'long'
}
export const RED_SUITS = new Set(['h', 'd'])
export const SUIT_SYMBOLS = { s: '♠', h: '♥', d: '♦', c: '♣' }

export function createDeck(mode = 'long') {
  const deck = []
  const ranks = normalizeDeckMode(mode) === 'short' ? RANKS.slice(4) : RANKS
  for (const suit of SUITS) {
    for (const rank of ranks) deck.push(rank + suit)
  }
  return deck
}

export function shuffle(deck, randomIndex = (size) => Math.floor(Math.random() * size)) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1)
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

export function formatCard(code) {
  if (!code || code === HIDDEN_CARD) return '?'
  const rank = code[0] === 'T' ? '10' : code[0]
  return rank + SUIT_SYMBOLS[code[1]]
}
