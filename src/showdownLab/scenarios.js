/**
 * Showdown presentation presets for the lab.
 * Win modes match real Hold'em: fold win, sole showdown win, kicker win, chop, play-the-board chop.
 */
import { SEAT_COUNT, HIDDEN_CARD } from '../../shared/cards.js'
import { bestHand } from '../../shared/handEval.js'

const CAST = [
  'strategist-base',
  'net-mending-fisherman-61e18f',
  'apollo-base',
  'lancer-rider-12d854',
]

const NAMES = {
  0: '阿凯',
  2: '小雨',
  4: '你',
  6: '老周',
}

/** @typedef {{ id: string, title: string, blurb: string, build: (handId: number) => object }} ShowdownScenario */

function seatBase(index, extra = {}) {
  const taken = Boolean(NAMES[index])
  return {
    index,
    playerId: taken ? `showdown-lab-${index}` : null,
    name: NAMES[index] || '',
    connected: taken,
    bot: taken && index !== 4,
    botStyle: 'tag',
    avatar: taken ? { characterId: CAST[index % CAST.length] } : null,
    stack: 80000,
    plaques: 0,
    timeBank: 60,
    bet: 0,
    inHand: false,
    folded: false,
    allIn: false,
    lastAction: '',
    railRows: 2,
    railSalt: index + 3,
    cards: [],
    ...extra,
  }
}

function emptySeats() {
  return Array.from({ length: SEAT_COUNT }, (_, index) => seatBase(index))
}

function sharePot(amount, winners) {
  const n = Math.max(1, winners.length)
  const share = Math.floor(amount / n)
  const rem = amount - share * n
  return winners.map((seat, i) => ({ seat, amount: share + (i < rem ? 1 : 0) }))
}

function buildResult({ byFold, potAmount, board, open }) {
  /** @type {{ seat: number, holes: string[], folded?: boolean, won?: boolean }[]} */
  const rows = open
  const madeBySeat = new Map()
  for (const row of rows) {
    if (row.folded || !row.holes?.length) continue
    if (!board.length) continue
    madeBySeat.set(row.seat, bestHand([...row.holes, ...board]))
  }

  const winnerSeats = rows.filter((r) => r.won).map((r) => r.seat)
  const shares = sharePot(potAmount, winnerSeats)
  const amountOf = new Map(shares.map((s) => [s.seat, s.amount]))

  // Pot highlight uses the (first) winner's made hand; fold pots have none.
  const highlightMade =
    !byFold && winnerSeats.length
      ? madeBySeat.get(winnerSeats[0])
      : null

  const lineup = rows
    .filter((r) => !r.folded || r.won)
    .map((r) => ({
      seat: r.seat,
      handName: madeBySeat.get(r.seat)?.name ?? null,
      won: Boolean(r.won),
      amount: amountOf.get(r.seat) || 0,
    }))
    .sort((a, b) => a.seat - b.seat)

  const hands = {}
  for (const [seat, made] of madeBySeat) hands[seat] = made.name

  return {
    byFold: Boolean(byFold),
    lineup,
    pots: [
      {
        amount: potAmount,
        handName: highlightMade?.name ?? null,
        cards: highlightMade?.cards?.slice() ?? [],
        keyCards: highlightMade?.keyCards?.slice() ?? [],
        winners: winnerSeats.map((seat) => ({
          seat,
          name: NAMES[seat] || `${seat + 1} 号`,
        })),
      },
    ],
    hands,
  }
}

/** Seat stacks must already include winnings so pending-hold → payout can grow the rail. */
function applyWinStacks(seats, result) {
  const won = new Map()
  for (const row of result?.lineup ?? []) {
    if (row?.seat != null && row.amount > 0) won.set(row.seat, row.amount)
  }
  return seats.map((s) => {
    const extra = won.get(s.index) || 0
    if (!extra) return s
    return { ...s, stack: (s.stack ?? 0) + extra }
  })
}

function buildState({ handId, board, potAmount, result, seats, stage = 'showdown' }) {
  const seated = stage === 'showdown' && result ? applyWinStacks(seats, result) : seats
  return {
    handId,
    instantCards: true,
    /** Keep felt backs until the seat tour tosses — do not face-up all open hands at once. */
    labFaceUpHoles: false,
    stage,
    button: 4,
    board: board.slice(),
    dealOrder: [0, 2, 4, 6],
    mySeat: 4,
    hostId: null,
    clockOffset: 0,
    game: {
      smallBlind: 1000,
      bigBlind: 2000,
      plaqueValue: 100000,
      actionSeconds: 30,
      pot: potAmount,
      pots: potAmount > 0 ? [{ label: '底池', amount: potAmount }] : [],
      toAct: null,
      lookSeat: null,
      actionDeadline: null,
      actionDurationMs: 30000,
      actionPhase: 'shot',
      lookUntil: null,
      sbSeat: 0,
      bbSeat: 2,
      result,
    },
    seats: seated,
  }
}

/** Idle snapshot so a replay always bumps a clean hand. */
export function idleShowdownLabState(handId) {
  const seats = emptySeats().map((s) =>
    NAMES[s.index]
      ? {
          ...s,
          inHand: false,
          folded: false,
          stack: 80000,
          cards: [],
          lastAction: '',
        }
      : s,
  )
  return buildState({
    handId,
    board: [],
    potAmount: 0,
    result: null,
    seats,
    stage: 'idle',
  })
}

/**
 * @type {ShowdownScenario[]}
 */
export const SHOWDOWN_SCENARIOS = [
  {
    id: 'fold-win',
    title: '弃牌独赢',
    blurb: '其余人全弃，无需亮牌，赢家直接收池。',
    build(handId) {
      const potAmount = 14000
      const board = []
      const seats = emptySeats().map((s) => {
        if (s.index === 4) {
          return {
            ...s,
            inHand: true,
            folded: false,
            stack: 80000 - 6000,
            cards: [HIDDEN_CARD, HIDDEN_CARD],
            lastAction: '',
          }
        }
        if (s.index === 0 || s.index === 2 || s.index === 6) {
          return {
            ...s,
            inHand: false,
            folded: true,
            stack: 80000 - (s.index === 0 ? 2000 : s.index === 2 ? 4000 : 2000),
            cards: [],
            lastAction: '盖牌',
          }
        }
        return s
      })
      const result = buildResult({
        byFold: true,
        potAmount,
        board,
        open: [{ seat: 4, holes: ['As', 'Qd'], won: true }],
      })
      // Fold win: no hand names on lineup.
      result.lineup = [{ seat: 4, handName: null, won: true, amount: potAmount }]
      result.hands = {}
      result.pots[0].handName = null
      result.pots[0].cards = []
      result.pots[0].keyCards = []
      return buildState({ handId, board, potAmount, result, seats })
    },
  },
  {
    id: 'solo-win',
    title: '摊牌独赢',
    blurb: '多人亮牌，一人牌力最大，独吃底池。',
    build(handId) {
      const potAmount = 24000
      const board = ['Kh', '7d', '2c', '9s', '3h']
      const open = [
        { seat: 0, holes: ['Jc', 'Td'], won: false },
        { seat: 2, holes: ['8c', '8d'], won: false },
        { seat: 4, holes: ['As', 'Ah'], won: true },
        { seat: 6, holes: ['Qc', 'Jd'], won: false },
      ]
      const bySeat = new Map(open.map((r) => [r.seat, r]))
      const seats = emptySeats().map((s) => {
        const row = bySeat.get(s.index)
        if (!row) return s
        return {
          ...s,
          inHand: true,
          folded: false,
          stack: 80000 - 6000,
          cards: row.holes.slice(),
          lastAction: '',
        }
      })
      const result = buildResult({ byFold: false, potAmount, board, open })
      return buildState({ handId, board, potAmount, result, seats })
    },
  },
  {
    id: 'kicker-win',
    title: '踢脚决胜',
    blurb: '公共牌一对，双方同级；踢脚牌用金色光影闪烁标出，无文字。',
    build(handId) {
      const potAmount = 20000
      const board = ['Kh', 'Kd', '2c', '3d', '7s']
      const open = [
        { seat: 0, holes: ['Qc', '9d'], won: false },
        { seat: 4, holes: ['As', '9c'], won: true },
        // Weak side hand — must stay below pair-of-kings + kicker race.
        { seat: 6, holes: ['5c', '4d'], won: false },
      ]
      const bySeat = new Map(open.map((r) => [r.seat, r]))
      const seats = emptySeats().map((s) => {
        const row = bySeat.get(s.index)
        if (!row) return s
        return {
          ...s,
          inHand: true,
          folded: false,
          stack: 80000 - 5000,
          cards: row.holes.slice(),
          lastAction: '',
        }
      })
      const result = buildResult({ byFold: false, potAmount, board, open })
      return buildState({ handId, board, potAmount, result, seats })
    },
  },
  {
    id: 'chop',
    title: '平分底池',
    blurb: '两人牌力完全相同，底池对半分。',
    build(handId) {
      const potAmount = 22000
      // Trips A on board; both hold K·7 — identical five → chop.
      const board = ['Ah', 'Ad', 'Ac', '2c', '3d']
      const open = [
        { seat: 0, holes: ['Kh', '7s'], won: true },
        { seat: 4, holes: ['Kc', '7d'], won: true },
        { seat: 6, holes: ['Qh', 'Jd'], won: false },
      ]
      const bySeat = new Map(open.map((r) => [r.seat, r]))
      const seats = emptySeats().map((s) => {
        const row = bySeat.get(s.index)
        if (!row) return s
        return {
          ...s,
          inHand: true,
          folded: false,
          stack: 80000 - 5500,
          cards: row.holes.slice(),
          lastAction: '',
        }
      })
      const result = buildResult({ byFold: false, potAmount, board, open })
      return buildState({ handId, board, potAmount, result, seats })
    },
  },
  {
    id: 'board-chop',
    title: '打公共牌平分',
    blurb: '成牌全在公共牌上，双方都「打公共牌」平分。',
    build(handId) {
      const potAmount = 18000
      const board = ['Ah', 'Kh', 'Qh', 'Jh', 'Th']
      const open = [
        { seat: 0, holes: ['2c', '3d'], won: true },
        { seat: 4, holes: ['7c', '8d'], won: true },
      ]
      const bySeat = new Map(open.map((r) => [r.seat, r]))
      const seats = emptySeats().map((s) => {
        const row = bySeat.get(s.index)
        if (!row) return s
        return {
          ...s,
          inHand: true,
          folded: false,
          stack: 80000 - 4500,
          cards: row.holes.slice(),
          lastAction: '',
        }
      })
      const result = buildResult({ byFold: false, potAmount, board, open })
      return buildState({ handId, board, potAmount, result, seats })
    },
  },
  {
    id: 'three-chop',
    title: '三人平分',
    blurb: '三人牌力相同轮流 Interact，剩余一人 Rest 群亮。',
    build(handId) {
      const potAmount = 30000
      // Trips on board; three identical kickers → three-way chop.
      const board = ['Ah', 'Ad', 'Ac', '2c', '3d']
      const open = [
        { seat: 0, holes: ['Kh', '7s'], won: true },
        { seat: 2, holes: ['Kc', '7d'], won: true },
        { seat: 4, holes: ['Kd', '7c'], won: true },
        { seat: 6, holes: ['Qh', 'Jd'], won: false },
      ]
      const bySeat = new Map(open.map((r) => [r.seat, r]))
      const seats = emptySeats().map((s) => {
        const row = bySeat.get(s.index)
        if (!row) return s
        return {
          ...s,
          inHand: true,
          folded: false,
          stack: 80000 - 5000,
          cards: row.holes.slice(),
          lastAction: '',
        }
      })
      const result = buildResult({ byFold: false, potAmount, board, open })
      return buildState({ handId, board, potAmount, result, seats })
    },
  },
  {
    id: 'side-pots',
    title: '主池边池',
    blurb: '不同底池不同赢家；每人只亮一次，金额为各 pot 份额之和。',
    build(handId) {
      const board = ['Kh', '7d', '2c', '9s', '3h']
      const open = [
        { seat: 0, holes: ['As', 'Ah'], won: true },
        { seat: 2, holes: ['Qc', 'Qd'], won: true },
        { seat: 4, holes: ['Jc', 'Jd'], won: true },
      ]
      const bySeat = new Map(open.map((r) => [r.seat, r]))
      const seats = emptySeats().map((s) => {
        const row = bySeat.get(s.index)
        if (!row) return s
        return {
          ...s,
          inHand: true,
          folded: false,
          stack: 80000 - (s.index === 0 ? 100 : s.index === 2 ? 200 : 300),
          cards: row.holes.slice(),
          lastAction: '',
        }
      })
      // Main 300 → seat 0; side 200 → seat 2; side 100 → seat 4.
      const pots = [
        {
          amount: 300,
          handName: '一对A',
          cards: ['As', 'Ah', 'Kh', '9s', '7d'],
          keyCards: ['As', 'Ah'],
          winners: [{ seat: 0, name: NAMES[0] }],
        },
        {
          amount: 200,
          handName: '一对Q',
          cards: ['Qc', 'Qd', 'Kh', '9s', '7d'],
          keyCards: ['Qc', 'Qd'],
          winners: [{ seat: 2, name: NAMES[2] }],
        },
        {
          amount: 100,
          handName: '一对J',
          cards: ['Jc', 'Jd', 'Kh', '9s', '7d'],
          keyCards: ['Jc', 'Jd'],
          winners: [{ seat: 4, name: NAMES[4] }],
        },
      ]
      const lineup = [
        { seat: 0, handName: '一对A', won: true, amount: 300 },
        { seat: 2, handName: '一对Q', won: true, amount: 200 },
        { seat: 4, handName: '一对J', won: true, amount: 100 },
      ]
      const result = {
        byFold: false,
        lineup,
        pots,
        hands: { 0: '一对A', 2: '一对Q', 4: '一对J' },
      }
      const potAmount = 600
      return buildState({ handId, board, potAmount, result, seats })
    },
  },
  {
    id: 'odd-chop',
    title: '平分余数',
    blurb: '底池 101 两人平分，检验 floor + 余数与动画金额一致。',
    build(handId) {
      const potAmount = 101
      const board = ['Ah', 'Ad', 'Ac', '2c', '3d']
      const open = [
        { seat: 0, holes: ['Kh', '7s'], won: true },
        { seat: 4, holes: ['Kc', '7d'], won: true },
      ]
      const bySeat = new Map(open.map((r) => [r.seat, r]))
      const seats = emptySeats().map((s) => {
        const row = bySeat.get(s.index)
        if (!row) return s
        return {
          ...s,
          inHand: true,
          folded: false,
          stack: 80000 - 50,
          cards: row.holes.slice(),
          lastAction: '',
        }
      })
      const result = buildResult({ byFold: false, potAmount, board, open })
      return buildState({ handId, board, potAmount, result, seats })
    },
  },
]

export function scenarioById(id) {
  return SHOWDOWN_SCENARIOS.find((s) => s.id === id) ?? SHOWDOWN_SCENARIOS[0]
}
