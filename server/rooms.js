import { createHash, randomInt, randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import {
  ACCESSORIES,
  CIGARETTE_DURATION_MS,
  CUSTOM_AVATAR_ID,
  CUSTOM_IMAGE_MAX_CHARS,
  PRESET_AVATARS,
  cleanAnchors,
  emptyAccessories,
  isPresetId,
} from '../shared/avatars.js'
import { HIDDEN_CARD, SEAT_COUNT } from '../shared/cards.js'
import {
  DEFAULT_PLAQUE_VALUE,
  clampPlaques,
  looseChipValue,
  normalizePlaqueValue,
} from '../shared/chips.js'
import {
  DEFAULT_CONFIG,
  GameError,
  act,
  emptyHand,
  forceFold,
  isHandLive,
  legalActions,
  buildPots,
  potTotal,
  startHand,
  timeoutAction,
} from './holdem.js'
import { BOT_STYLES, chooseBotAction } from './bot.js'
import { createStore, recordHand, restoreRoom } from './persist.js'
import { emptyStats, noteHandResult, statsView } from '../shared/stats.js'

const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000
/** How long bots wait before acting — UI still shows the full shot clock. */
const BOT_THINK_MS = { min: 2500, max: 6500 }
const NEXT_HAND_MS = { showdown: 4500, idle: 1400 }
const AWAY_ACTION_MS = 8000
const HEARTBEAT_MS = 30 * 1000
const NAME_MAX_LENGTH = 12

class RoomError extends Error {}

const isUserError = (error) => error instanceof RoomError || error instanceof GameError

function cleanName(value) {
  const name = String(value ?? '').trim().slice(0, NAME_MAX_LENGTH)
  return name || '玩家'
}

function emptyAvatar() {
  return {
    characterId: null,
    custom: null,
    accessories: emptyAccessories(),
    cigarette: null,
    cigaretteTimer: null,
  }
}

function send(socket, message) {
  if (socket && socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
}

export function createRoomHub({ getShareUrls = () => [] } = {}) {
  const rooms = new Map()
  const store = createStore()
  store.attach(rooms)
  store.load().then((saved) => {
    for (const snapshot of saved) {
      if (!snapshot?.code || rooms.has(snapshot.code)) continue
      rooms.set(snapshot.code, restoreRoom(snapshot))
    }
    if (saved.length) console.log(`[dzpk] restored ${rooms.size} room(s)`)
  })
  const wss = new WebSocketServer({ noServer: true })

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.isAlive === false) {
        socket.terminate()
        continue
      }
      socket.isAlive = false
      socket.ping()
    }
  }, HEARTBEAT_MS)

  wss.on('connection', (socket) => {
    let session = null
    socket.isAlive = true
    socket.on('pong', () => {
      socket.isAlive = true
    })

    send(socket, { type: 'hello', shareUrls: getShareUrls() })

    socket.on('message', (raw) => {
      let message
      try {
        message = JSON.parse(raw.toString())
      } catch {
        return
      }
      try {
        session = handleMessage(socket, session, message)
      } catch (error) {
        if (!isUserError(error)) console.error('[dzpk]', error)
        send(socket, { type: 'error', message: isUserError(error) ? error.message : '服务器出错了' })
      }
    })

    socket.on('close', () => {
      if (session) disconnect(session.room, session.player, socket)
    })
  })

  function handleMessage(socket, session, message) {
    if (message.type === 'create' || message.type === 'join') {
      const room =
        message.type === 'create' ? createRoom() : rooms.get(String(message.code ?? ''))
      if (!room) throw new RoomError('没有这个牌桌编号')
      if (session && session.room !== room) leave(session.room, session.player)

      const player = attachPlayer(room, socket, message)
      send(socket, { type: 'joined', code: room.code, playerId: player.id })
      broadcast(room)
      return { room, player }
    }

    if (!session) throw new RoomError('请先进入牌桌')
    const { room, player } = session

    switch (message.type) {
      case 'sit':
        sit(room, player, message.seat, message.characterId)
        break
      case 'chooseCharacter':
        chooseCharacter(room, player, message.characterId)
        break
      case 'setCustomAvatar':
        setCustomAvatar(room, player, message)
        return session
      case 'setAccessory':
        setAccessory(player, message.key, message.on)
        break
      case 'lightCigarette':
        lightCigarette(room, player)
        break
      case 'stubCigarette':
        stubCigarette(player)
        break
      case 'stand':
        stand(room, player)
        break
      case 'startHand':
        requireControl(room, player)
        dealNow(room)
        break
      case 'addBot':
        requireControl(room, player, '添加电脑对手')
        addBot(room, message.seat, message.style)
        break
      case 'removeBot':
        requireControl(room, player, '移除电脑对手')
        removeBot(room, message.playerId)
        return session
      case 'setConfig':
        requireControl(room, player, '修改设置')
        setConfig(room, message.config)
        break
      case 'setAutoDeal':
        requireControl(room, player, '修改发牌')
        room.config.autoDeal = Boolean(message.on)
        if (room.config.autoDeal) scheduleNextHand(room)
        else {
          clearTimeout(room.nextHandTimer)
          room.nextHandTimer = null
          room.nextHandAt = null
        }
        break
      case 'act':
        act(room, player.id, message.action)
        // Only burn bank time after a legal action succeeds.
        consumeTimeBank(room, player.id)
        room.turnSeq++
        break
      case 'rebuy':
        rebuy(room, player)
        break
      case 'exchangePlaques':
        exchangePlaques(room, player, message.count)
        break
      case 'chipPlay':
        // Flourish-only: broadcast to peers, no table-state rewrite.
        chipPlay(room, player, message)
        return session
      case 'leave':
        leave(room, player)
        return null
      default:
        throw new RoomError('未知操作')
    }

    scheduleTurn(room)
    scheduleNextHand(room)
    broadcast(room)
    return session
  }

  /** Seat flourish (shuffle / tidy) — peers play the same local animation. */
  function chipPlay(room, player, message) {
    if (player.seat === null) throw new RoomError('入座后才能玩弄筹码')
    const action = message.action === 'tidy' ? 'tidy' : 'shuffle'
    const payload = {
      type: 'chipPlay',
      seat: player.seat,
      playerId: player.id,
      action,
      reverse: Boolean(message.reverse),
    }
    for (const other of room.players.values()) send(other.socket, payload)
  }

  function playersReady(room) {
    return room.seats.filter((id) => id && room.players.get(id)?.stack > 0).length
  }

  function dealNow(room) {
    clearTimeout(room.nextHandTimer)
    room.nextHandTimer = null
    room.nextHandAt = null
    topUpBots(room)
    startHand(room, (size) => randomInt(size))
  }

  /** Auto-deal once two stacks are seated; after showdown wait a beat so the result can be read. */
  function scheduleNextHand(room) {
    flushPendingLeaves(room)
    clearTimeout(room.nextHandTimer)
    room.nextHandTimer = null
    room.nextHandAt = null
    if (!room.config.autoDeal || isHandLive(room.hand) || playersReady(room) < 2) return

    const delay = room.hand.stage === 'showdown' ? NEXT_HAND_MS.showdown : NEXT_HAND_MS.idle
    room.nextHandAt = Date.now() + delay
    room.nextHandTimer = setTimeout(() => {
      room.nextHandTimer = null
      room.nextHandAt = null
      if (!room.config.autoDeal || isHandLive(room.hand) || playersReady(room) < 2) {
        broadcast(room)
        return
      }
      try {
        dealNow(room)
        scheduleTurn(room)
        broadcast(room)
      } catch (error) {
        if (!isUserError(error)) console.error('[dzpk] auto deal', error)
        broadcast(room)
      }
    }, delay)
  }

  function setConfig(room, patch = {}) {
    if (isHandLive(room.hand)) throw new RoomError('这手牌打完才能改设置')
    const next = { ...room.config }
    if (patch.smallBlind != null) next.smallBlind = clampInt(patch.smallBlind, 1000, 50000)
    if (patch.bigBlind != null) next.bigBlind = clampInt(patch.bigBlind, next.smallBlind * 2, 100000)
    if (patch.buyIn != null) next.buyIn = clampInt(patch.buyIn, next.bigBlind * 20, 5000000)
    if (patch.plaqueValue != null) next.plaqueValue = normalizePlaqueValue(patch.plaqueValue)
    if (patch.actionSeconds != null) next.actionSeconds = clampInt(patch.actionSeconds, 15, 120)
    if (patch.timeBankSeconds != null) next.timeBankSeconds = clampInt(patch.timeBankSeconds, 0, 300)
    if (patch.autoDeal != null) next.autoDeal = Boolean(patch.autoDeal)
    if (next.bigBlind < next.smallBlind * 2) next.bigBlind = next.smallBlind * 2
    // Plaque face must be buyable from a full buy-in tray.
    if (next.plaqueValue > next.buyIn) next.plaqueValue = normalizePlaqueValue(next.buyIn)
    room.config = next
    for (const player of room.players.values()) syncPlayerPlaques(player, room)
  }

  function clampInt(value, min, max) {
    const n = Math.floor(Number(value))
    if (!Number.isFinite(n)) throw new RoomError('数字不对')
    return Math.min(max, Math.max(min, n))
  }

  /** Deduct hourglass time if the player acted during the bank phase. */
  function consumeTimeBank(room, playerId) {
    const { hand } = room
    if (hand.actionPhase !== 'bank' || !hand.bankStartedAt) return
    const player = room.players.get(playerId)
    if (!player || player.bot) return
    const used = (Date.now() - hand.bankStartedAt) / 1000
    player.timeBank = Math.max(0, (Number(player.timeBank) || 0) - used)
    hand.bankStartedAt = null
  }

  function clearTurnTimers(room) {
    clearTimeout(room.turnTimer)
    clearTimeout(room.botThinkTimer)
    room.turnTimer = null
    room.botThinkTimer = null
  }

  function finishTurnCycle(room) {
    room.turnSeq++
    scheduleTurn(room)
    scheduleNextHand(room)
    broadcast(room)
  }

  /**
   * Shot clock → optional hourglass (time bank), then timeout.
   * Bots publish the same full shot-clock bar as humans, but act early on botThinkTimer.
   */
  function scheduleTurn(room) {
    const { hand } = room
    const key = isHandLive(hand) && hand.toAct !== null ? `${hand.id}:${hand.toAct}:${room.turnSeq}` : ''
    if (key === room.turnKey) return
    room.turnKey = key
    clearTurnTimers(room)
    hand.actionDeadline = null
    hand.actionDurationMs = null
    hand.actionPhase = null
    hand.bankStartedAt = null
    if (!key) return

    const playerId = room.seats[hand.toAct]
    const player = room.players.get(playerId)
    const bot = player?.bot
    const away = player && !player.bot && !player.connected
    // Everyone (including bots) shows the full shot clock on the client.
    const shotMs = away
      ? AWAY_ACTION_MS
      : Math.max(1, (room.config.actionSeconds ?? 30) * 1000)

    if (player && !bot && player.timeBank == null) {
      player.timeBank = room.config.timeBankSeconds ?? 60
    }

    hand.actionPhase = 'shot'
    hand.actionDurationMs = shotMs
    hand.actionDeadline = Date.now() + shotMs
    hand.bankStartedAt = null
    room.turnTimer = setTimeout(() => onTurnExpired(room, key, playerId), shotMs)

    if (bot) {
      const thinkMs = Math.min(shotMs - 200, randomInt(BOT_THINK_MS.min, BOT_THINK_MS.max))
      room.botThinkTimer = setTimeout(() => {
        if (room.turnKey !== key) return
        clearTurnTimers(room)
        try {
          const action = chooseBotAction(room, playerId)
          if (action) act(room, playerId, action)
          else timeoutAction(room, playerId)
        } catch (error) {
          console.error('[dzpk] bot turn', error)
          if (legalActions(room, playerId)) {
            try {
              timeoutAction(room, playerId)
            } catch {
              /* ignore */
            }
          }
        }
        finishTurnCycle(room)
      }, Math.max(400, thinkMs))
    }
  }

  function onTurnExpired(room, key, playerId) {
    if (room.turnKey !== key) return
    clearTimeout(room.botThinkTimer)
    room.botThinkTimer = null
    const { hand } = room
    const player = room.players.get(playerId)
    const bot = player?.bot

    try {
      if (bot) {
        // Fallback if the early think timer somehow missed.
        const action = chooseBotAction(room, playerId)
        if (action) act(room, playerId, action)
        else timeoutAction(room, playerId)
      } else if (hand.actionPhase === 'shot' && (Number(player?.timeBank) || 0) > 0) {
        // Shot clock done → burn the hourglass / time bank.
        const bankMs = Math.max(250, Math.round((Number(player.timeBank) || 0) * 1000))
        hand.actionPhase = 'bank'
        hand.actionDurationMs = bankMs
        hand.actionDeadline = Date.now() + bankMs
        hand.bankStartedAt = Date.now()
        room.turnTimer = setTimeout(() => onTurnExpired(room, key, playerId), bankMs)
        broadcast(room)
        return
      } else {
        if (player && hand.actionPhase === 'bank') player.timeBank = 0
        hand.bankStartedAt = null
        timeoutAction(room, playerId)
      }
    } catch (error) {
      console.error('[dzpk] turn', error)
      if (legalActions(room, playerId)) {
        try {
          timeoutAction(room, playerId)
        } catch {
          /* ignore */
        }
      }
    }
    finishTurnCycle(room)
  }

  function addBot(room, seat, styleId) {
    const index = seat === undefined || seat === null ? room.seats.findIndex((s) => !s) : Number(seat)
    if (index < 0) throw new RoomError('座位已经坐满了')
    if (!Number.isInteger(index) || index >= SEAT_COUNT) throw new RoomError('没有这个座位')
    if (room.seats[index]) throw new RoomError('这个位置已经有人了')
    const characterId = firstFreePreset(room)
    if (characterId === CUSTOM_AVATAR_ID) throw new RoomError('没有空闲的角色给电脑了')
    const preset = PRESET_AVATARS.find((p) => p.id === characterId)
    const style = BOT_STYLES.find((s) => s.id === styleId) ?? BOT_STYLES[room.players.size % BOT_STYLES.length]
    const bot = {
      id: `bot-${randomUUID()}`,
      name: `${preset.name}·${style.name}`,
      bot: true,
      botStyle: style.id,
      seat: index,
      socket: null,
      connected: true,
      stack: room.config.buyIn,
      plaques: 0,
      timeBank: 0,
      stats: emptyStats(),
      avatar: { ...emptyAvatar(), characterId },
    }
    room.players.set(bot.id, bot)
    room.seats[index] = bot.id
  }

  function removeBot(room, playerId) {
    const bot = room.players.get(String(playerId ?? ''))
    if (!bot?.bot) throw new RoomError('这不是电脑玩家')
    leave(room, bot)
  }

  function topUpBots(room) {
    for (const player of room.players.values()) {
      if (player.bot && player.stack < room.config.bigBlind) {
        player.stack = room.config.buyIn
        player.plaques = 0
      }
    }
  }

  function roomPlaqueValue(room) {
    let value = normalizePlaqueValue(room.config?.plaqueValue ?? DEFAULT_PLAQUE_VALUE)
    const buyIn = Math.max(0, Number(room.config?.buyIn) || 0)
    if (buyIn > 0 && value > buyIn) {
      value = normalizePlaqueValue(buyIn)
      room.config.plaqueValue = value
    }
    return value
  }

  function syncPlayerPlaques(player, room) {
    const unit = room ? roomPlaqueValue(room) : DEFAULT_PLAQUE_VALUE
    player.plaques = clampPlaques(player.plaques, player.stack, unit)
  }

  /**
   * Cashier exchange with the dealer: trade loose round chips ↔ one plaque denom.
   * `count` > 0 buys plaques; `count` < 0 breaks plaques back into rounds.
   * Total stack value is unchanged — only the composition changes.
   */
  function exchangePlaques(room, player, count) {
    if (player.seat === null) throw new RoomError('入座后才能和荷官兑换')
    if (isHandLive(room.hand) && room.hand.players.has(player.id)) {
      throw new RoomError('这手牌打完才能兑换筹码')
    }
    const unit = roomPlaqueValue(room)
    const n = Math.trunc(Number(count) || 0)
    if (!n) throw new RoomError('请选择兑换数量')
    syncPlayerPlaques(player, room)
    if (n > 0) {
      const loose = looseChipValue(player.stack, player.plaques, unit)
      const maxBuy = Math.floor(loose / unit)
      if (maxBuy <= 0) throw new RoomError(`零碎筹码不足一张 ${unit >= 1000000 ? `${unit / 1000000}M` : `${unit / 1000}k`} 牌片`)
      player.plaques += Math.min(n, maxBuy)
    } else {
      const breakCount = Math.min(-n, player.plaques)
      if (breakCount <= 0) throw new RoomError('没有可拆开的方形牌片')
      player.plaques -= breakCount
    }
    syncPlayerPlaques(player, room)
  }

  function rebuy(room, player) {
    if (isHandLive(room.hand) && room.hand.players.has(player.id)) {
      throw new RoomError('这手牌打完才能补码')
    }
    if (player.stack >= room.config.bigBlind) throw new RoomError('筹码还够，不用补')
    player.stack = room.config.buyIn
    player.plaques = 0
  }

  function createRoom() {
    let code
    do {
      code = String(randomInt(100000, 1000000))
    } while (rooms.has(code))

    const room = {
      code,
      hostId: null,
      players: new Map(),
      seats: Array(SEAT_COUNT).fill(null),
      button: -1,
      hand: emptyHand(),
      config: { ...DEFAULT_CONFIG },
      records: [],
      recordedHandId: null,
      cleanupTimer: null,
      turnTimer: null,
      botThinkTimer: null,
      nextHandTimer: null,
      nextHandAt: null,
      turnKey: '',
      turnSeq: 0,
    }
    rooms.set(code, room)
    return room
  }

  function attachPlayer(room, socket, message) {
    let player = message.playerId ? room.players.get(message.playerId) : null
    if (!player) {
      player = {
        id: randomUUID(),
        name: '',
        seat: null,
        socket: null,
        connected: false,
        stack: 0,
        plaques: 0,
        stats: emptyStats(),
        avatar: emptyAvatar(),
      }
      room.players.set(player.id, player)
    }
    if (!player.stats) player.stats = emptyStats()
    if (player.plaques == null) player.plaques = 0
    syncPlayerPlaques(player, room)
    for (const other of room.players.values()) {
      if (other.avatar.custom) send(socket, avatarImageMessage(other))
    }

    const previousSocket = player.socket
    player.name = cleanName(message.name)
    player.socket = socket
    player.connected = true
    if (previousSocket && previousSocket !== socket) previousSocket.close(4000, 'replaced')

    if (!room.players.has(room.hostId)) room.hostId = player.id
    clearTimeout(room.cleanupTimer)
    room.cleanupTimer = null
    return player
  }

  function disconnect(room, player, socket) {
    if (player.socket !== socket) return
    player.socket = null
    player.connected = false
    // If it's their turn, restart the clock with the shorter away timeout.
    if (isHandLive(room.hand) && room.hand.toAct === player.seat) {
      room.turnSeq++
      scheduleTurn(room)
    }
    broadcast(room)

    if (hasConnectedHuman(room)) return
    clearTimeout(room.cleanupTimer)
    room.cleanupTimer = setTimeout(() => {
      rooms.delete(room.code)
      store.schedule()
    }, EMPTY_ROOM_TTL_MS)
  }

  function leave(room, player) {
    const handState = isHandLive(room.hand) ? room.hand.players.get(player.id) : null
    // All-in leavers stay in room.players until showdown so pot payouts still land.
    const stayForShowdown = Boolean(handState && !handState.folded && handState.allIn)
    stand(room, player)
    if (stayForShowdown) {
      player.pendingLeave = true
      player.connected = false
      player.socket = null
      scheduleTurn(room)
      scheduleNextHand(room)
      broadcast(room)
      return
    }
    removePlayer(room, player)
  }

  /** Drop players who left while all-in once the hand is no longer live. */
  function flushPendingLeaves(room) {
    if (isHandLive(room.hand)) return
    for (const player of [...room.players.values()]) {
      if (player.pendingLeave) removePlayer(room, player)
    }
  }

  function removePlayer(room, player) {
    clearTimeout(player.avatar?.cigaretteTimer)
    room.players.delete(player.id)
    player.pendingLeave = false

    const humans = [...room.players.values()].filter((p) => !p.bot)
    if (humans.length === 0) {
      clearTimeout(room.cleanupTimer)
      clearTurnTimers(room)
      clearTimeout(room.nextHandTimer)
      rooms.delete(room.code)
      store.schedule()
      return
    }
    if (room.hostId === player.id) {
      room.hostId = (humans.find((p) => p.connected) ?? humans[0]).id
    }
    scheduleTurn(room)
    scheduleNextHand(room)
    broadcast(room)
  }

  function hasConnectedHuman(room) {
    return [...room.players.values()].some((p) => p.connected && !p.bot)
  }

  function requireControl(room, player, what = '发牌') {
    const host = room.players.get(room.hostId)
    if (room.hostId !== player.id && host?.connected) throw new RoomError(`只有房主可以${what}`)
  }

  function sit(room, player, seat, characterId) {
    const index = Number(seat)
    if (!Number.isInteger(index) || index < 0 || index >= SEAT_COUNT) {
      throw new RoomError('没有这个座位')
    }
    if (room.seats[index] === player.id) return
    if (room.seats[index]) throw new RoomError('这个位置已经有人了')
    if (inLiveHand(room, player)) throw new RoomError('这手牌打完才能换位置')

    if (characterId !== undefined) chooseCharacter(room, player, characterId)
    else if (!player.avatar.characterId) player.avatar.characterId = firstFreePreset(room)

    if (player.seat !== null) room.seats[player.seat] = null
    room.seats[index] = player.id
    player.seat = index
    if (player.stack <= 0) {
      player.stack = room.config.buyIn
      player.plaques = 0
    }
    if (player.plaques == null) player.plaques = 0
    syncPlayerPlaques(player, room)
    // Fresh seat → full hourglass bank (session bank, kept across hands).
    if (player.timeBank == null) player.timeBank = room.config.timeBankSeconds ?? 60
  }

  function inLiveHand(room, player) {
    const state = room.hand.players.get(player.id)
    return isHandLive(room.hand) && Boolean(state) && !state.folded
  }

  function characterOwner(room, characterId) {
    return [...room.players.values()].find((p) => p.avatar.characterId === characterId)
  }

  function firstFreePreset(room) {
    return PRESET_AVATARS.find((preset) => !characterOwner(room, preset.id))?.id ?? CUSTOM_AVATAR_ID
  }

  function chooseCharacter(room, player, characterId) {
    if (characterId === CUSTOM_AVATAR_ID) {
      if (!player.avatar.custom) throw new RoomError('请先上传自己的形象图片')
    } else {
      if (!isPresetId(characterId)) throw new RoomError('没有这个角色')
      const owner = characterOwner(room, characterId)
      if (owner && owner !== player) throw new RoomError(`这个角色已经被 ${owner.name} 选了`)
    }
    player.avatar.characterId = characterId
  }

  function avatarImageMessage(player) {
    const { hash, image } = player.avatar.custom
    return { type: 'avatarImage', hash, image }
  }

  function setCustomAvatar(room, player, message) {
    const image = String(message.image ?? '')
    if (!/^data:image\/(png|webp|jpeg);base64,/.test(image)) throw new RoomError('图片格式不支持')
    if (image.length > CUSTOM_IMAGE_MAX_CHARS) throw new RoomError('图片太大了，换一张小一点的')

    const hash = createHash('sha1').update(image).digest('hex').slice(0, 16)
    player.avatar.custom = { hash, image, anchors: cleanAnchors(message.anchors) }
    player.avatar.characterId = CUSTOM_AVATAR_ID
    for (const other of room.players.values()) send(other.socket, avatarImageMessage(player))
    broadcast(room)
  }

  function setAccessory(player, key, on) {
    if (!ACCESSORIES.some((item) => item.key === key)) throw new RoomError('没有这个装饰')
    player.avatar.accessories[key] = Boolean(on)
  }

  function lightCigarette(room, player) {
    const { avatar } = player
    clearTimeout(avatar.cigaretteTimer)
    avatar.cigarette = { litAt: Date.now(), duration: CIGARETTE_DURATION_MS }
    avatar.cigaretteTimer = setTimeout(() => {
      avatar.cigarette = null
      if (room.players.get(player.id) === player) broadcast(room)
    }, CIGARETTE_DURATION_MS)
  }

  function stubCigarette(player) {
    clearTimeout(player.avatar.cigaretteTimer)
    player.avatar.cigarette = null
  }

  function avatarView(player) {
    const { characterId, custom, accessories, cigarette } = player.avatar
    return {
      characterId,
      imageHash: characterId === CUSTOM_AVATAR_ID ? custom.hash : null,
      anchors: characterId === CUSTOM_AVATAR_ID ? custom.anchors : null,
      accessories: { ...accessories },
      cigarette,
    }
  }

  /** Leaving the seat mid-hand folds the hand; chips already in the pot stay there. */
  function stand(room, player) {
    if (player.seat === null) return
    if (isHandLive(room.hand) && room.hand.players.has(player.id)) {
      forceFold(room, player.id)
      room.turnSeq++
    }
    room.seats[player.seat] = null
    player.seat = null
  }

  function cardsFor(hand, playerId, viewerId) {
    const cards = hand.holes.get(playerId) ?? []
    const state = hand.players.get(playerId)
    if (!state || state.folded) return []
    if (playerId === viewerId) return cards
    const shown = hand.stage === 'showdown' && hand.result && !hand.result.byFold
    return shown ? cards : cards.map(() => HIDDEN_CARD)
  }

  function resultView(room) {
    const { result, players } = room.hand
    if (!result) return null
    const seatOf = (id) => players.get(id)?.seat ?? null
    const nameOf = (id) => room.players.get(id)?.name ?? '已离开'
    return {
      byFold: result.byFold,
      pots: result.pots.map((pot) => ({
        amount: pot.amount,
        handName: pot.handName,
        winners: pot.winners.map((id) => ({ seat: seatOf(id), name: nameOf(id) })),
      })),
      hands: Object.fromEntries(Object.entries(result.hands).map(([id, name]) => [seatOf(id), name])),
    }
  }

  function viewFor(room, viewerId) {
    const { hand } = room
    const host = room.players.get(room.hostId)

    return {
      code: room.code,
      hostId: room.hostId,
      canControl: viewerId === room.hostId || !host?.connected,
      stage: hand.stage,
      handId: hand.id,
      board: hand.board,
      button: room.button,
      dealOrder: hand.dealOrder,
      game: {
        ...room.config,
        pot: potTotal(hand),
        pots: livePots(hand),
        currentBet: hand.currentBet,
        toAct: hand.toAct,
        actionDeadline: hand.actionDeadline ?? null,
        actionDurationMs: hand.actionDurationMs ?? null,
        actionPhase: hand.actionPhase ?? null,
        nextHandAt: room.nextHandAt,
        sbSeat: hand.sbSeat,
        bbSeat: hand.bbSeat,
        result: resultView(room),
        legal: legalActions(room, viewerId),
        botStyles: BOT_STYLES,
      },
      seats: room.seats.map((playerId, index) => {
        if (!playerId) return { index, playerId: null }
        const player = room.players.get(playerId)
        const state = hand.players.get(playerId)
        return {
          index,
          playerId,
          name: player.name,
          connected: player.connected,
          bot: Boolean(player.bot),
          botStyle: player.botStyle ?? null,
          avatar: avatarView(player),
          stack: player.stack,
          plaques: (syncPlayerPlaques(player, room), player.plaques),
          timeBank: Math.max(0, Math.round(Number(player.timeBank) || 0)),
          bet: state?.bet ?? 0,
          inHand: Boolean(state) && !state.folded,
          folded: Boolean(state?.folded),
          allIn: Boolean(state?.allIn),
          lastAction: state?.lastAction ?? null,
          stats: statsView(player.stats),
          cards: cardsFor(hand, playerId, viewerId),
        }
      }),
      spectators: [...room.players.values()]
        .filter((player) => player.seat === null)
        .map((player) => ({
          playerId: player.id,
          name: player.name,
          connected: player.connected,
          avatar: avatarView(player),
        })),
      takenCharacters: Object.fromEntries(
        [...room.players.values()]
          .filter((p) => p.avatar.characterId && p.avatar.characterId !== CUSTOM_AVATAR_ID)
          .map((p) => [p.avatar.characterId, p.id]),
      ),
      records: room.records ?? [],
      serverNow: Date.now(),
    }
  }

  function livePots(hand) {
    if (hand.stage === 'idle') return []
    if (hand.result?.pots) {
      return hand.result.pots.map((pot, i) => ({
        label: hand.result.pots.length > 1 ? (i === 0 ? '主池' : `边池 ${i}`) : '底池',
        amount: pot.amount,
      }))
    }
    const pots = buildPots(hand)
    return pots.map((pot, i) => ({
      label: pots.length > 1 ? (i === 0 ? '主池' : `边池 ${i}`) : '底池',
      amount: pot.amount,
    }))
  }

  function applyHandStats(room) {
    const { hand } = room
    if (!hand.result) return
    for (const [playerId, state] of hand.players) {
      const player = room.players.get(playerId)
      if (!player) continue
      const won = hand.result.pots.reduce((sum, pot) => {
        if (!pot.winners.includes(playerId)) return sum
        return sum + Math.floor(pot.amount / pot.winners.length)
      }, 0)
      player.stats = noteHandResult(player.stats, {
        voluntary: Boolean(state.vpip),
        raised: Boolean(state.pfr),
        wonAmount: won - state.total,
      })
    }
  }

  function broadcast(room) {
    if (room.hand.stage === 'showdown' && room.hand.result && room.hand.id !== room.recordedHandId) {
      applyHandStats(room)
      recordHand(room)
      room.recordedHandId = room.hand.id
    }
    for (const player of room.players.values()) {
      send(player.socket, { type: 'state', state: viewFor(room, player.id) })
    }
    store.schedule()
  }

  function handleUpgrade(request, socket, head) {
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request))
  }

  function close() {
    clearInterval(heartbeat)
    for (const room of rooms.values()) {
      clearTimeout(room.cleanupTimer)
      clearTurnTimers(room)
      clearTimeout(room.nextHandTimer)
      for (const player of room.players.values()) clearTimeout(player.avatar.cigaretteTimer)
    }
    store.flush().catch((error) => console.error('[dzpk] final save', error))
    for (const socket of wss.clients) socket.terminate()
    wss.close()
  }

  return { handleUpgrade, close }
}

export function isRoomSocketRequest(request) {
  return new URL(request.url ?? '/', 'http://localhost').pathname === '/ws'
}
