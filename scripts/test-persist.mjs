import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { emptyHand } from '../server/holdem.js'
import { recordHand, restoreRoom, serializeRoom } from '../server/persist.js'

const room = {
  code: '123456',
  hostId: 'p1',
  button: 2,
  config: { smallBlind: 10, bigBlind: 20, buyIn: 2000, actionSeconds: 30 },
  hand: emptyHand(7),
  seats: [null, null, 'p1', 'bot1', null, null, null, null, null],
  players: new Map([
    [
      'p1',
      {
        id: 'p1',
        name: '我',
        seat: 2,
        stack: 1800,
        bot: false,
        avatar: { characterId: 'wolf', custom: null, accessories: { sunglasses: true } },
      },
    ],
    [
      'bot1',
      {
        id: 'bot1',
        name: '棉花羊',
        seat: 3,
        stack: 2100,
        bot: true,
        avatar: { characterId: 'lamb', custom: null, accessories: {} },
      },
    ],
  ]),
  records: [],
}

room.hand.stage = 'flop'
room.hand.players.set('p1', { seat: 2, total: 100, folded: false })
room.hand.players.set('bot1', { seat: 3, total: 100, folded: false })

const snap = serializeRoom(room)
assert.equal(snap.players.find((p) => p.id === 'p1').stack, 1900, 'live pot refunded into stack')
assert.equal(snap.handId, 7)

room.hand.stage = 'showdown'
room.hand.board = ['As', 'Kd', '2c', '7h', '9s']
room.hand.result = {
  byFold: false,
  pots: [{ amount: 200, winners: ['p1'], handName: '高牌' }],
  hands: {},
}
recordHand(room)
assert.equal(room.records.length, 1)
assert.equal(room.records[0].pots[0].winners[0].name, '我')

const restored = restoreRoom({ ...snap, records: room.records })
assert.equal(restored.hand.stage, 'idle')
assert.equal(restored.players.get('p1').stack, 1900)
assert.equal(restored.players.get('bot1').connected, true, 'bots come back online')
assert.equal(restored.players.get('p1').connected, false)
assert.equal(restored.records[0].handId, 7)

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data')
await mkdir(dataDir, { recursive: true })
await writeFile(path.join(dataDir, 'rooms.test.json'), JSON.stringify({ rooms: [snap] }))
await rm(path.join(dataDir, 'rooms.test.json'))
console.log('persist: all checks passed')
