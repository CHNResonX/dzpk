import assert from 'node:assert/strict'
import { SEAT_COUNT } from '../shared/cards.js'
import { chooseBotAction } from '../server/bot.js'
import { DEFAULT_CONFIG, act, emptyHand, isHandLive, startHand } from '../server/holdem.js'

const room = {
  seats: Array(SEAT_COUNT).fill(null),
  players: new Map(),
  button: -1,
  hand: emptyHand(),
  config: { ...DEFAULT_CONFIG },
}
const styles = ['tag', 'lag', 'calling', 'rock', 'tag']
;[0, 2, 3, 5, 8].forEach((seat, i) => {
  const id = `bot${seat}`
  room.seats[seat] = id
  room.players.set(id, { id, stack: DEFAULT_CONFIG.buyIn, botStyle: styles[i] })
})
const total = () => [...room.players.values()].reduce((sum, p) => sum + p.stack, 0)
const startChips = total()
const tally = { fold: 0, check: 0, call: 0, raise: 0, allin: 0 }
let showdowns = 0

for (let n = 0; n < 300; n++) {
  for (const p of room.players.values()) if (p.stack < DEFAULT_CONFIG.bigBlind) p.stack = DEFAULT_CONFIG.buyIn
  const before = total()
  startHand(room, (size) => Math.floor(Math.random() * size))
  let steps = 0
  while (isHandLive(room.hand)) {
    const id = room.seats[room.hand.toAct]
    const action = chooseBotAction(room, id)
    tally[action.type]++
    act(room, id, action)
    assert.ok(++steps < 200, 'hand terminates')
  }
  assert.equal(total(), before, `hand ${n} conserves chips`)
  if (!room.hand.result.byFold) showdowns++
}

console.log('actions', tally, 'showdowns', showdowns, '/ 300', 'chips in play', total(), 'vs start', startChips)
console.log('bots: all checks passed')
