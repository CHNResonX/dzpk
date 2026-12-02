import { estimateEquity, potOdds } from '../shared/coach.js'
import { legalActions } from './holdem.js'

export const BOT_STYLES = [
  { id: 'tag', name: '紧凶', hint: '牌少但打得凶' },
  { id: 'lag', name: '松凶', hint: '进池多、爱加注' },
  { id: 'calling', name: '跟注站', hint: '很少弃牌，很少加注' },
  { id: 'rock', name: '石头', hint: '很紧，很少主动进攻' },
]

const BOT_ITERATIONS = 500

const STYLE = {
  tag: { mood: 0.08, open: 0.18, value: 0.22, bluff: 0.04, callPad: 0.04, defend: 0.02 },
  lag: { mood: 0.14, open: 0.02, value: 0.12, bluff: 0.16, callPad: -0.02, defend: -0.04 },
  calling: { mood: 0.06, open: 0.35, value: 0.4, bluff: 0.01, callPad: -0.12, defend: -0.15 },
  rock: { mood: 0.05, open: 0.28, value: 0.3, bluff: 0.01, callPad: 0.08, defend: 0.06 },
}

/** Equity-driven play shaped by botStyle. */
export function chooseBotAction(room, playerId, random = Math.random) {
  const legal = legalActions(room, playerId)
  if (!legal) return null
  const hand = room.hand
  const hole = hand.holes.get(playerId)
  const styleId = room.players.get(playerId)?.botStyle ?? 'tag'
  const style = STYLE[styleId] ?? STYLE.tag
  const opponents = [...hand.players.entries()].filter(([id, s]) => id !== playerId && !s.folded).length
  const { equity } = estimateEquity(hole, hand.board, opponents, BOT_ITERATIONS)
  const pot = [...hand.players.values()].reduce((sum, s) => sum + s.total, 0)
  const mood = (random() - 0.5) * style.mood
  const strength = equity + mood
  const fairShare = 1 / (opponents + 1)

  const raiseTo = (fraction) => {
    const target = legal.currentBet + Math.round(fraction * (pot + legal.toCall))
    return Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, target))
  }
  const raise = (fraction) => {
    const amount = raiseTo(fraction)
    return amount >= legal.maxRaiseTo ? { type: 'allin' } : { type: 'raise', amount }
  }

  if (legal.canCheck) {
    if (legal.canRaise && strength > fairShare + style.value) return raise(0.75)
    if (legal.canRaise && strength > fairShare + style.open && random() < 0.55) return raise(0.5)
    if (legal.canRaise && random() < style.bluff) return raise(0.5)
    return { type: 'check' }
  }

  const needed = potOdds(legal.toCall, pot)
  if (legal.canRaise && strength > Math.max(0.65, fairShare + style.value + 0.1) && random() < 0.55) {
    return raise(0.8)
  }
  if (strength >= needed + style.callPad) return { type: 'call' }
  if (legal.toCall <= room.config.bigBlind && strength > needed + style.defend) return { type: 'call' }
  return { type: 'fold' }
}
