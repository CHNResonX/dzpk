import { estimateEquity, potOdds } from '../shared/coach.js'
import { BOT_STYLES } from '../shared/bots.js'
import { legalActions } from './holdem.js'

export { BOT_STYLES }
export { BOT_NICKNAMES, pickBotNickname, botStyleShort } from '../shared/bots.js'

const BOT_ITERATIONS = 500

/** Equity thresholds shaped by botStyle. Higher open/value ⇒ tighter aggression. */
const STYLE = {
  tag: { mood: 0.08, open: 0.18, value: 0.22, bluff: 0.04, callPad: 0.04, defend: 0.02 },
  lag: { mood: 0.14, open: 0.02, value: 0.12, bluff: 0.16, callPad: -0.02, defend: -0.04 },
  calling: { mood: 0.06, open: 0.35, value: 0.4, bluff: 0.01, callPad: -0.12, defend: -0.15 },
  rock: { mood: 0.05, open: 0.28, value: 0.3, bluff: 0.01, callPad: 0.08, defend: 0.06 },
  nit: { mood: 0.04, open: 0.38, value: 0.36, bluff: 0.005, callPad: 0.12, defend: 0.1 },
  maniac: { mood: 0.18, open: -0.04, value: 0.04, bluff: 0.28, callPad: -0.06, defend: -0.08 },
  trap: { mood: 0.07, open: 0.22, value: 0.32, bluff: 0.02, callPad: -0.04, defend: 0.0 },
  shark: { mood: 0.09, open: 0.12, value: 0.18, bluff: 0.08, callPad: 0.02, defend: 0.0 },
  passive: { mood: 0.05, open: 0.42, value: 0.45, bluff: 0.01, callPad: -0.04, defend: -0.02 },
  bluffy: { mood: 0.12, open: 0.06, value: 0.14, bluff: 0.22, callPad: 0.0, defend: -0.02 },
}

/** Equity-driven play shaped by botStyle. Prefers seeing a flop; folds more once facing bets postflop. */
export function chooseBotAction(room, playerId, random = Math.random) {
  const legal = legalActions(room, playerId)
  if (!legal) return null
  const hand = room.hand
  const hole = hand.holes.get(playerId)
  const styleId = room.players.get(playerId)?.botStyle ?? 'tag'
  const style = STYLE[styleId] ?? STYLE.tag
  const opponents = [...hand.players.entries()].filter(([id, s]) => id !== playerId && !s.folded).length
  const { equity } = estimateEquity(
    hole,
    hand.board,
    opponents,
    BOT_ITERATIONS,
    (size) => Math.floor(random() * size),
    room.config?.deckMode,
  )
  const pot = [...hand.players.values()].reduce((sum, s) => sum + s.total, 0)
  const mood = (random() - 0.5) * style.mood
  const strength = equity + mood
  const fairShare = 1 / (opponents + 1)
  const boardLen = hand.board?.length ?? 0
  const preflop = boardLen === 0
  const bb = Math.max(1, room.config?.bigBlind || 1)
  const callBb = legal.toCall / bb

  const raiseTo = (fraction) => {
    const target = legal.currentBet + Math.round(fraction * (pot + legal.toCall))
    return Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, target))
  }
  const raise = (fraction) => {
    const amount = raiseTo(fraction)
    return amount >= legal.maxRaiseTo ? { type: 'allin' } : { type: 'raise', amount }
  }

  // Trap: with a monster, check more often to induce.
  if (legal.canCheck) {
    const trapping =
      styleId === 'trap' && strength > fairShare + style.value + 0.08 && random() < 0.62
    if (!trapping && legal.canRaise && strength > fairShare + style.value) return raise(0.75)
    if (!trapping && legal.canRaise && strength > fairShare + style.open && random() < 0.55) {
      return raise(0.5)
    }
    if (legal.canRaise && random() < style.bluff) return raise(0.5)
    return { type: 'check' }
  }

  const needed = potOdds(legal.toCall, pot)

  // Value raise when clearly ahead — a bit less eager preflop so pots stay multiway.
  const raiseChance = preflop ? 0.42 : 0.55
  if (legal.canRaise && strength > Math.max(0.65, fairShare + style.value + 0.1) && random() < raiseChance) {
    return raise(0.8)
  }

  // —— Preflop: sticky. See the flop unless the price is huge and the hand is trash.
  if (preflop) {
    const stickyPad = style.callPad - 0.14
    // Keep every style in the hand for ordinary opens (up to 3.25 BB).
    // Tight profiles should not fold out of these affordable preflop calls.
    if (callBb <= 3.25) return { type: 'call' }
    // Continue frequently against a moderate raise; hand strength still gets the
    // final say against larger prices and the later streets.
    if (callBb <= 5 && (strength >= needed + stickyPad || random() < 0.72)) {
      return { type: 'call' }
    }
    if (strength >= needed + stickyPad) return { type: 'call' }
    // Big open / 3-bet: only then lean toward fold, still sometimes continue.
    if (callBb > 5 && strength < needed + style.callPad && strength < fairShare * 0.72) {
      if (random() > 0.22) return { type: 'fold' }
      return { type: 'call' }
    }
    if (strength + 0.06 >= needed + stickyPad || random() < 0.4) return { type: 'call' }
    return { type: 'fold' }
  }

  // —— Flop+: facing a bet raises fold pressure vs free checks / preflop limp.
  const postPad = style.callPad + 0.05
  if (strength >= needed + postPad) return { type: 'call' }
  if (legal.toCall <= bb && strength > needed + style.defend) return { type: 'call' }
  // Flop still a bit sticky with speculative equity; turn/river cleaner folds.
  if (boardLen === 3 && strength > needed - 0.04 && random() < 0.3) return { type: 'call' }
  return { type: 'fold' }
}
