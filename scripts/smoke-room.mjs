import WebSocket from 'ws'

const URL = process.env.WS_URL ?? 'ws://127.0.0.1:5173/ws'

function client(label) {
  const ws = new WebSocket(URL)
  const inbox = []
  const waiters = []
  ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString())
    const index = waiters.findIndex((w) => w.match(message))
    if (index >= 0) waiters.splice(index, 1)[0].resolve(message)
    else inbox.push(message)
  })
  return {
    ready: new Promise((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
    }),
    send: (message) => ws.send(JSON.stringify(message)),
    next(match, timeoutMs = 3000) {
      const index = inbox.findIndex(match)
      if (index >= 0) return Promise.resolve(inbox.splice(index, 1)[0])
      return new Promise((resolve, reject) => {
        waiters.push({ match, resolve })
        setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs)
      })
    },
    drain: () => inbox.splice(0),
    close: () => ws.close(),
  }
}

const state = (predicate) => (m) => m.type === 'state' && predicate(m.state)

const host = client('host')
const guest = client('guest')
await Promise.all([host.ready, guest.ready])

host.send({ type: 'create', name: '我' })
const { code } = await host.next((m) => m.type === 'joined')
console.log('room code', code)

guest.send({ type: 'join', code, name: '朋友' })
await guest.next((m) => m.type === 'joined')

host.send({ type: 'sit', seat: 4, characterId: 'wolf' })
await host.next(state((s) => s.seats[4].avatar?.characterId === 'wolf'))
guest.send({ type: 'sit', seat: 4 })
const taken = await guest.next((m) => m.type === 'error')
console.log('seat conflict ->', taken.message)
guest.send({ type: 'sit', seat: 7, characterId: 'wolf' })
console.log('character conflict ->', (await guest.next((m) => m.type === 'error')).message)
guest.send({ type: 'sit', seat: 7, characterId: 'cat' })
await guest.next(state((s) => s.seats[7].avatar?.characterId === 'cat'))

host.send({ type: 'setAccessory', key: 'sunglasses', on: true })
host.send({ type: 'lightCigarette' })
const smoking = (await guest.next(state((s) => s.seats[4].avatar?.cigarette))).state.seats[4].avatar
console.log('host avatar seen by guest ->', smoking.accessories, 'cigarette', smoking.cigarette.duration)

const tinyPng =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
guest.send({ type: 'setCustomAvatar', image: tinyPng, anchors: { eyes: { x: 2, y: 0.3, w: 0.4 } } })
const pushed = await host.next((m) => m.type === 'avatarImage')
const custom = (await host.next(state((s) => s.seats[7].avatar?.characterId === 'custom'))).state
console.log('custom image hash', pushed.hash, 'anchors clamped eyes.x =', custom.seats[7].avatar.anchors.eyes.x)
console.log('cat is free again ->', !custom.takenCharacters.cat)

guest.send({ type: 'startHand' })
console.log('guest deals ->', (await guest.next((m) => m.type === 'error')).message)

host.send({ type: 'startHand' })
const hostView = (await host.next(state((s) => s.stage === 'preflop'))).state
const guestView = (await guest.next(state((s) => s.stage === 'preflop'))).state
console.log('host sees', hostView.seats[4].cards, hostView.seats[7].cards)
console.log('guest sees', guestView.seats[4].cards, guestView.seats[7].cards)
console.log('button', hostView.button, 'blinds', hostView.game.sbSeat, hostView.game.bbSeat, 'pot', hostView.game.pot)

const clients = { 4: host, 7: guest }
let view = hostView
const wrongSeat = view.game.toAct === 4 ? guest : host
wrongSeat.send({ type: 'act', action: { type: 'check' } })
console.log('out of turn ->', (await wrongSeat.next((m) => m.type === 'error')).message)

const raiser = clients[view.game.toAct]
raiser.send({ type: 'act', action: { type: 'raise', amount: 25 } })
console.log('raise below minimum ->', (await raiser.next((m) => m.type === 'error')).message)

while (view.stage !== 'showdown') {
  const seat = view.game.toAct
  const action = view.seats[seat].bet === view.game.currentBet ? { type: 'check' } : { type: 'call' }
  host.drain()
  clients[seat].send({ type: 'act', action })
  view = (await host.next(state(() => true))).state
  console.log(`  seat ${seat} ${action.type} -> ${view.stage} board=${view.board.join(' ')} pot=${view.game.pot}`)
}
const result = view.game.result
console.log('showdown', view.seats[4].cards, view.seats[7].cards, result.hands)
console.log('pots', result.pots.map((p) => `${p.amount} -> ${p.winners.map((w) => w.name).join('/')} (${p.handName})`))
console.log('stacks', view.seats[4].stack, view.seats[7].stack, 'sum', view.seats[4].stack + view.seats[7].stack)

guest.send({ type: 'stand' })
await host.next(state((s) => !s.seats[7].playerId))
guest.send({ type: 'addBot' })
console.log('guest adds bot ->', (await guest.next((m) => m.type === 'error')).message)
host.send({ type: 'addBot', seat: 1 })
host.send({ type: 'addBot' })
const withBots = (await host.next(state((s) => s.seats.filter((x) => x.bot).length === 2))).state
console.log('bots', withBots.seats.filter((s) => s.bot).map((s) => `${s.index}:${s.name}:${s.avatar.characterId}`))
host.drain()
host.send({ type: 'startHand' })
let botHand = (await host.next(state((s) => s.handId > view.handId))).state
while (botHand.stage !== 'showdown') {
  if (botHand.game.legal) host.send({ type: 'act', action: { type: 'fold' } })
  botHand = (await host.next(state(() => true), 8000)).state
}
console.log('bot hand', botHand.board.join(' '), botHand.game.result.pots.map((p) => `${p.amount}->${p.winners.map((w) => w.name)}`))
console.log('actions', botHand.seats.filter((s) => s.playerId).map((s) => `${s.name}:${s.lastAction ?? '-'}`).join(' '))

host.close()
guest.close()
