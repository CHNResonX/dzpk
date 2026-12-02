// Manual-testing helper: opens a room, sits one passive player who checks/calls, and deals continuously.
import WebSocket from 'ws'

const URL = process.env.WS_URL ?? 'ws://127.0.0.1:5173/ws'
const ws = new WebSocket(URL)
const send = (message) => ws.send(JSON.stringify(message))
let me = null
let nextHandTimer = null
let lastActed = ''

ws.on('open', () => send({ type: 'create', name: '陪练' }))
ws.on('message', (raw) => {
  const message = JSON.parse(raw.toString())
  if (message.type === 'joined') {
    me = message.playerId
    console.log(`room ${message.code}  →  http://127.0.0.1:5173/table/${message.code}`)
    send({ type: 'sit', seat: 0, characterId: 'bear' })
  }
  if (message.type === 'error') console.log('error:', message.message)
  if (message.type !== 'state') return
  const { state } = message
  const legal = state.game?.legal
  const key = `${state.handId}:${state.stage}:${state.game?.currentBet}:${state.game?.pot}`
  if (legal && key !== lastActed) {
    lastActed = key
    setTimeout(() => send({ type: 'act', action: { type: legal.canCheck ? 'check' : 'call' } }), 900)
  }
  const ready = state.seats.filter((s) => s.playerId && s.stack > 0).length >= 2
  if ((state.stage === 'idle' || state.stage === 'showdown') && ready && !nextHandTimer) {
    nextHandTimer = setTimeout(() => {
      nextHandTimer = null
      send({ type: 'startHand' })
    }, state.stage === 'idle' ? 1500 : 5000)
  }
  if (me && state.seats[0].stack === 0) send({ type: 'rebuy' })
})
