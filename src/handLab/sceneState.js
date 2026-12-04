import { HIDDEN_CARD, SEAT_COUNT } from '../../shared/cards.js'
import { LAB_BB, LAB_HERO, LAB_SB, LAB_UTG, actionLabel } from './model.js'

const BUY_IN = 100000
const BIG_BLIND = 2000

const PLAYERS = [
  {
    seat: LAB_HERO,
    id: 'lab-hero',
    name: '你',
    bot: false,
    characterId: 'strategist-base',
    holes: ['As', 'Qd'],
  },
  {
    seat: LAB_SB,
    id: 'lab-sb',
    name: '小盲',
    bot: true,
    characterId: 'net-mending-fisherman-61e18f',
    holes: ['8c', '4d'],
  },
  {
    seat: LAB_BB,
    id: 'lab-bb',
    name: '大盲',
    bot: true,
    characterId: 'apollo-base',
    holes: ['Jc', 'Jd'],
  },
  {
    seat: LAB_UTG,
    id: 'lab-utg',
    name: '枪口',
    bot: true,
    characterId: 'lancer-rider-12d854',
    holes: ['6h', '5s'],
  },
]

const BOARD_CODES = ['Kh', '7d', '2c', '9s', '3h']

function isClear(beat) {
  return beat?.layer === 'hand' && beat.kind !== 'look'
}

function applyAct(bets, beat) {
  if (beat?.kind !== 'act' || beat.seat == null) return
  const max = Math.max(0, ...Object.values(bets), 0)
  if (beat.action === 'call') bets[beat.seat] = max
  else if (beat.action === 'bet' || beat.action === 'raise') bets[beat.seat] = max + BIG_BLIND
  else if (beat.action === 'allin') bets[beat.seat] = BUY_IN
}

/** Bets still sitting in front of players at this beat (street linger keeps them visible). */
function betsAt(beats, index) {
  const beat = beats[index]
  if (!beat || beat.street === 'idle') return {}
  let start = 0
  for (let i = 0; i < index; i++) {
    if (isClear(beats[i])) start = i + 1
  }
  const bets = start === 0 ? { [LAB_SB]: 1000, [LAB_BB]: BIG_BLIND } : {}
  const end = isClear(beat) ? index - 1 : index
  for (let i = start; i <= end; i++) applyAct(bets, beats[i])
  return bets
}

function previousActSeat(beats, index) {
  for (let i = index - 1; i >= 0; i--) {
    const beat = beats[i]
    if (beat?.kind === 'act' && beat.seat != null) return beat.seat
  }
  return null
}

function walked(beats, index) {
  const folded = new Set()
  const allIn = new Set()
  const lastAction = {}
  let streetStart = 0
  for (let i = 0; i <= index; i++) {
    const beat = beats[i]
    if (i < index && isClear(beat)) {
      streetStart = i + 1
      for (const seat of Object.keys(lastAction)) delete lastAction[seat]
    }
    if (beat?.kind !== 'act' || beat.seat == null) continue
    if (i < streetStart) continue
    if (beat.action === 'fold') folded.add(beat.seat)
    if (beat.action === 'allin') allIn.add(beat.seat)
    lastAction[beat.seat] = actionLabel(beat.action)
  }
  return { folded, allIn, lastAction }
}

/**
 * Room snapshot the real table scene already understands.
 * @param {{ beats: any[], index: number, localMs: number, handId: number, instantCards?: boolean, now?: number, shotSeconds?: number, timeBankSeconds?: number }} frame
 */
export function buildLabScene(frame) {
  const beats = frame.beats || []
  const index = Math.max(0, Math.min(frame.index || 0, Math.max(0, beats.length - 1)))
  const beat = beats[index]
  const now = frame.now || Date.now()
  const live = Boolean(beat) && beat.street !== 'idle'
  // "即将摊牌" holds the river — cards stay down until the read beat.
  const announcing = beat?.kind === 'showdown'
  const reveal = beat?.kind === 'read'
  const showdown = reveal
  const { folded, allIn, lastAction } = walked(beats, index)
  const bets = betsAt(beats, index)
  const bySeat = new Map(PLAYERS.map((player) => [player.seat, player]))
  const shotMs = Math.max(1, (frame.shotSeconds || 30) * 1000)
  const counting = beat?.kind === 'act' && beat.clock !== false
  const remain = counting && beat.ms > 0 ? 1 - frame.localMs / beat.ms : 1
  const next = beats[index + 1]
  const nextSeat = next?.kind === 'act' ? next.seat : null
  // Stay on the player who just acted for the first half of the gap, then look ahead.
  // Their clock stays off until the next act beat.
  let gapLook = null
  if (beat?.kind === 'gap') {
    gapLook = frame.localMs >= beat.ms / 2 ? nextSeat : previousActSeat(beats, index)
  } else if (beat?.kind === 'act') {
    gapLook = beat.seat
  }

  const seats = Array.from({ length: SEAT_COUNT }, (_, seat) => {
    const player = bySeat.get(seat)
    if (!player) return { index: seat, playerId: null }
    const inHand = live && !folded.has(seat)
    const showFaces = inHand && (seat === LAB_HERO || (reveal && showdown))
    return {
      index: seat,
      playerId: player.id,
      name: player.name,
      connected: true,
      bot: player.bot,
      avatar: { characterId: player.characterId },
      stack: Math.max(0, BUY_IN - (bets[seat] || 0)),
      plaques: 0,
      timeBank: frame.timeBankSeconds ?? 60,
      bet: bets[seat] || 0,
      inHand,
      folded: live && folded.has(seat),
      allIn: allIn.has(seat),
      lastAction: lastAction[seat] || '',
      railRows: 2,
      railSalt: seat + 3,
      cards: !live || folded.has(seat) ? [] : showFaces ? player.holes : [HIDDEN_CARD, HIDDEN_CARD],
    }
  })

  const boardCount = live ? beat.board || 0 : 0
  const pot = live ? beat.pot || 0 : 0
  const toAct = counting ? beat.seat : null

  return {
    handId: frame.handId,
    instantCards: Boolean(frame.instantCards),
    stage: announcing ? 'river' : beat?.street || 'idle',
    button: LAB_HERO,
    board: BOARD_CODES.slice(0, boardCount),
    dealOrder: [LAB_SB, LAB_BB, LAB_UTG, LAB_HERO],
    mySeat: LAB_HERO,
    hostId: null,
    clockOffset: 0,
    game: {
      smallBlind: 1000,
      bigBlind: BIG_BLIND,
      plaqueValue: 100000,
      actionSeconds: frame.shotSeconds || 30,
      pot,
      pots: pot > 0 ? [{ label: '底池', amount: pot }] : [],
      toAct,
      lookSeat: gapLook,
      actionDeadline: toAct == null ? null : now + Math.max(0, remain) * shotMs,
      actionDurationMs: shotMs,
      actionPhase: 'shot',
      lookUntil: beat?.kind === 'look' ? now + Math.max(0, beat.ms - (frame.localMs || 0)) : null,
      sbSeat: LAB_SB,
      bbSeat: LAB_BB,
      result:
        beat?.kind === 'read'
          ? {
              byFold: false,
              pots: [
                {
                  amount: pot,
                  winners: [{ seat: LAB_HERO }],
                  cards: ['As', 'Kh', 'Qd', '9s', '7d'],
                  keyCards: ['As'],
                },
              ],
            }
          : null,
    },
    seats,
  }
}
