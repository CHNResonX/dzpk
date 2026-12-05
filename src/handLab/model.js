/**
 * 对局实验室的节奏参数。
 * 正式牌桌读 `saved-hand-pace.json`（经 shared/handPace）；实验室调参后把 JSON 写回该文件再部署。
 * lookMs / showdownReadMs / actionGapMs 仍只影响预览（咪牌预算、5s 就绪、镜头跟随另走）。
 * 加参数：在 HAND_LAB_PARAMS 与 shared/handPace 同步追加，再在 buildHandBeats 里用到它。
 */

import { DEFAULT_HAND_PACE } from '../../shared/handPace.js'

/** Table indexes. Hero sits at center seat 5 so the camera can follow both banks. */
export const LAB_HERO = 4
export const LAB_SB = 2
export const LAB_BB = 6
export const LAB_UTG = 7

export const LAB_SEATS = [
  { id: LAB_HERO, name: '你', role: '按钮' },
  { id: LAB_SB, name: '电脑', role: '小盲' },
  { id: LAB_BB, name: '电脑', role: '大盲' },
  { id: LAB_UTG, name: '电脑', role: '枪口' },
]

export const LAB_BOARD = ['K♥', '7♦', '2♣', '9♠', '3♥']

export const HAND_LAB_GROUPS = [
  { id: 'hand', title: '整局', lead: '这一手走到哪一条街' },
  { id: 'turn', title: '玩家', lead: '这一轮轮到谁' },
]

export const HAND_LAB_PARAMS = [
  {
    key: 'lookMs',
    group: 'hand',
    label: '看牌',
    hint: '手牌发完后，先让人看牌，行动钟先别响',
    min: 0,
    max: 8000,
    step: 100,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.lookMs,
  },
  {
    key: 'streetLingerMs',
    group: 'hand',
    label: '街末停顿',
    hint: '这一轮下注结束，收池发牌之前先停一下',
    min: 0,
    max: 5000,
    step: 50,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.streetLingerMs,
  },
  {
    key: 'runoutLingerMs',
    group: 'hand',
    label: '全下连发',
    hint: '大家都全下之后，两条街之间的空隙',
    min: 0,
    max: 5000,
    step: 50,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.runoutLingerMs,
  },
  {
    key: 'showdownLingerMs',
    group: 'hand',
    label: '摊牌前',
    hint: '最后一注看完，再亮结果',
    min: 0,
    max: 5000,
    step: 50,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.showdownLingerMs,
  },
  {
    key: 'showdownReadMs',
    group: 'hand',
    label: '看摊牌',
    hint: '结果留在桌上多久（预览用；线上摊牌后就绪仍是 5 秒）',
    min: 0,
    max: 20000,
    step: 100,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.showdownReadMs,
  },
  {
    key: 'betweenHandsMs',
    group: 'hand',
    label: '两手之间',
    hint: '这一手收完，下一手开始前',
    min: 0,
    max: 8000,
    step: 50,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.betweenHandsMs,
  },
  {
    key: 'actionGapMs',
    group: 'turn',
    label: '换人空隙',
    hint: '上一家做完，下一家亮起之前空一拍。前一半镜头还留在上一家，过半再跟到下一家（预览用）',
    min: 0,
    max: 2500,
    step: 20,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.actionGapMs,
  },
  {
    key: 'botThinkMinMs',
    group: 'turn',
    label: '电脑最短',
    hint: '电脑行动前至少停这么久',
    min: 0,
    max: 6000,
    step: 50,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.botThinkMinMs,
  },
  {
    key: 'botThinkMaxMs',
    group: 'turn',
    label: '电脑最长',
    hint: '预览取最短和最长的中间值',
    min: 0,
    max: 8000,
    step: 50,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.botThinkMaxMs,
  },
  {
    key: 'heroThinkMs',
    group: 'turn',
    label: '你的思考',
    hint: '实验室里代替你点击的时间',
    min: 0,
    max: 8000,
    step: 50,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.heroThinkMs,
  },
  {
    key: 'awayActMs',
    group: 'turn',
    label: '离线托管',
    hint: '人掉线时，替他行动前的等待',
    min: 0,
    max: 20000,
    step: 100,
    unit: 'ms',
    default: DEFAULT_HAND_PACE.awayActMs,
  },
  {
    key: 'shotSeconds',
    group: 'turn',
    label: '行动钟',
    hint: '轮到一个人时，倒计时的长度',
    min: 5,
    max: 120,
    step: 1,
    unit: 's',
    default: DEFAULT_HAND_PACE.shotSeconds,
  },
  {
    key: 'timeBankSeconds',
    group: 'turn',
    label: '沙漏',
    hint: '行动钟走完之后，还能用的个人时间',
    min: 0,
    max: 180,
    step: 1,
    unit: 's',
    default: DEFAULT_HAND_PACE.timeBankSeconds,
  },
]

const ACTION_LABEL = {
  fold: '盖牌',
  call: '跟注',
  check: '过牌',
  bet: '下注',
  raise: '加注',
  allin: '全下',
}

export function actionLabel(action) {
  return ACTION_LABEL[action] || ''
}

export function defaultHandLab() {
  return Object.fromEntries(HAND_LAB_PARAMS.map((spec) => [spec.key, spec.default]))
}

export { DEFAULT_HAND_PACE }

function clamp(spec, value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return spec.default
  const stepped = spec.step > 0 ? Math.round(n / spec.step) * spec.step : n
  return Math.min(spec.max, Math.max(spec.min, stepped))
}

export function normalizeHandLab(raw) {
  const out = defaultHandLab()
  if (!raw || typeof raw !== 'object') return out
  for (const spec of HAND_LAB_PARAMS) {
    if (raw[spec.key] == null) continue
    out[spec.key] = clamp(spec, raw[spec.key])
  }
  return out
}

export function formatParam(spec, value) {
  if (spec.unit === 's') return `${value} 秒`
  if (value >= 1000) {
    const sec = value / 1000
    return `${Number.isInteger(sec) ? sec : sec.toFixed(1)} 秒`
  }
  return `${value} 毫秒`
}

function botThink(p) {
  const a = Math.min(p.botThinkMinMs, p.botThinkMaxMs)
  const b = Math.max(p.botThinkMinMs, p.botThinkMaxMs)
  return Math.round((a + b) / 2)
}

function handBeat(p, spec) {
  return {
    layer: 'hand',
    kind: spec.kind || 'street',
    street: spec.street,
    title: spec.title,
    detail: spec.detail,
    seat: null,
    action: null,
    board: spec.board,
    pot: spec.pot,
    ms: Math.max(0, spec.ms),
    clock: 0,
    bank: p.timeBankSeconds,
  }
}

/** Long enough for the fold to read, without running that player's shot clock. */
const FOLD_SNAP_MS = 160

function turnBeat(p, spec) {
  const folding = spec.action === 'fold'
  const ms = folding
    ? FOLD_SNAP_MS
    : spec.who === 'hero'
      ? p.heroThinkMs
      : spec.who === 'away'
        ? p.awayActMs
        : botThink(p)
  return {
    layer: 'turn',
    kind: 'act',
    street: spec.street,
    title: spec.title,
    detail: spec.detail,
    seat: spec.seat,
    action: spec.action,
    board: spec.board,
    pot: spec.pot,
    ms: Math.max(0, ms),
    clock: folding ? false : p.shotSeconds,
    bank: p.timeBankSeconds,
  }
}

function gapBeat(p, street, board, pot) {
  if (p.actionGapMs <= 0) return null
  return {
    layer: 'turn',
    kind: 'gap',
    street,
    title: '换人',
    detail: '上一家已经行动',
    seat: null,
    action: null,
    board,
    pot,
    ms: p.actionGapMs,
    clock: 0,
    bank: p.timeBankSeconds,
  }
}

function push(beats, beat) {
  if (beat && beat.ms > 0) beats.push(beat)
}

/** @param {ReturnType<typeof defaultHandLab>} p @param {'street' | 'runout'} script */
export function buildHandBeats(p, script = 'street') {
  const beats = []
  const look = () =>
    handBeat(p, {
      kind: 'look',
      street: 'preflop',
      title: '看牌',
      detail: '手牌刚落地，还没轮到人',
      board: 0,
      pot: 3000,
      ms: p.lookMs,
    })

  push(beats, look())

  if (script === 'runout') {
    push(
      beats,
      turnBeat(p, {
        who: 'hero',
        seat: 4,
        action: 'allin',
        street: 'preflop',
        title: '你',
        detail: '全下',
        board: 0,
        pot: 103000,
      }),
    )
    push(beats, gapBeat(p, 'preflop', 0, 103000))
    push(
      beats,
      turnBeat(p, {
        who: 'bot',
        seat: 6,
        action: 'call',
        street: 'preflop',
        title: '大盲',
        detail: '跟注',
        board: 0,
        pot: 203000,
      }),
    )
    const streets = [
      { board: 3, title: '翻牌', detail: '全下之后发出三张' },
      { board: 4, title: '转牌', detail: '接着发一张' },
      { board: 5, title: '河牌', detail: '最后一张' },
    ]
    for (const street of streets) {
      push(
        beats,
        handBeat(p, {
          kind: 'runout',
          street: street.board === 3 ? 'flop' : street.board === 4 ? 'turn' : 'river',
          title: street.title,
          detail: street.detail,
          board: street.board,
          pot: 203000,
          ms: p.runoutLingerMs,
        }),
      )
    }
  } else {
    const pre = { street: 'preflop', board: 0 }
    push(
      beats,
      turnBeat(p, {
        ...pre,
        who: 'away',
        seat: 7,
        action: 'fold',
        title: '枪口',
        detail: '离线，托管盖牌',
        pot: 3000,
      }),
    )
    push(beats, gapBeat(p, 'preflop', 0, 3000))
    push(
      beats,
      turnBeat(p, {
        ...pre,
        who: 'hero',
        seat: 4,
        action: 'call',
        title: '你',
        detail: '跟注',
        pot: 5000,
      }),
    )
    push(beats, gapBeat(p, 'preflop', 0, 5000))
    push(
      beats,
      turnBeat(p, {
        ...pre,
        who: 'bot',
        seat: 2,
        action: 'fold',
        title: '小盲',
        detail: '盖牌',
        pot: 5000,
      }),
    )
    push(beats, gapBeat(p, 'preflop', 0, 5000))
    push(
      beats,
      turnBeat(p, {
        ...pre,
        who: 'bot',
        seat: 6,
        action: 'check',
        title: '大盲',
        detail: '过牌',
        pot: 5000,
      }),
    )
    push(
      beats,
      handBeat(p, {
        street: 'preflop',
        title: '翻牌前结束',
        detail: '看清这一轮，再发翻牌',
        board: 0,
        pot: 5000,
        ms: p.streetLingerMs,
      }),
    )

    const flop = { street: 'flop', board: 3 }
    push(
      beats,
      turnBeat(p, {
        ...flop,
        who: 'bot',
        seat: 6,
        action: 'check',
        title: '大盲',
        detail: '过牌',
        pot: 5000,
      }),
    )
    push(beats, gapBeat(p, 'flop', 3, 5000))
    push(
      beats,
      turnBeat(p, {
        ...flop,
        who: 'hero',
        seat: 4,
        action: 'bet',
        title: '你',
        detail: '下注',
        pot: 7000,
      }),
    )
    push(beats, gapBeat(p, 'flop', 3, 7000))
    push(
      beats,
      turnBeat(p, {
        ...flop,
        who: 'bot',
        seat: 6,
        action: 'call',
        title: '大盲',
        detail: '跟注',
        pot: 9000,
      }),
    )
    push(
      beats,
      handBeat(p, {
        street: 'flop',
        title: '翻牌结束',
        detail: '看清下注，再发转牌',
        board: 3,
        pot: 9000,
        ms: p.streetLingerMs,
      }),
    )

    const turn = { street: 'turn', board: 4 }
    push(
      beats,
      turnBeat(p, {
        ...turn,
        who: 'bot',
        seat: 6,
        action: 'check',
        title: '大盲',
        detail: '过牌',
        pot: 9000,
      }),
    )
    push(beats, gapBeat(p, 'turn', 4, 9000))
    push(
      beats,
      turnBeat(p, {
        ...turn,
        who: 'hero',
        seat: 4,
        action: 'check',
        title: '你',
        detail: '过牌',
        pot: 9000,
      }),
    )
    push(
      beats,
      handBeat(p, {
        street: 'turn',
        title: '转牌结束',
        detail: '看清这一轮，再发河牌',
        board: 4,
        pot: 9000,
        ms: p.streetLingerMs,
      }),
    )

    const river = { street: 'river', board: 5 }
    push(
      beats,
      turnBeat(p, {
        ...river,
        who: 'bot',
        seat: 6,
        action: 'bet',
        title: '大盲',
        detail: '下注',
        pot: 13000,
      }),
    )
    push(beats, gapBeat(p, 'river', 5, 13000))
    push(
      beats,
      turnBeat(p, {
        ...river,
        who: 'hero',
        seat: 4,
        action: 'call',
        title: '你',
        detail: '跟注',
        pot: 17000,
      }),
    )
  }

  const endPot = script === 'runout' ? 203000 : 17000
  push(
    beats,
    handBeat(p, {
      kind: 'showdown',
      street: 'showdown',
      title: '即将摊牌',
      detail: '最后一注还留在桌上',
      board: 5,
      pot: endPot,
      ms: p.showdownLingerMs,
    }),
  )
  push(
    beats,
    handBeat(p, {
      kind: 'read',
      street: 'showdown',
      title: '摊牌',
      detail: '看结果',
      board: 5,
      pot: endPot,
      ms: p.showdownReadMs,
    }),
  )
  push(
    beats,
    handBeat(p, {
      kind: 'between',
      street: 'idle',
      title: '下一手',
      detail: '这一手收完了',
      board: 0,
      pot: 0,
      ms: p.betweenHandsMs,
    }),
  )

  return beats
}

export function totalBeatMs(beats) {
  return beats.reduce((sum, beat) => sum + beat.ms, 0)
}

export function beatAt(beats, ms) {
  if (!beats.length) return { index: 0, beat: null, start: 0, local: 0, total: 0 }
  const total = totalBeatMs(beats)
  const at = Math.min(Math.max(0, ms), total)
  let start = 0
  for (let index = 0; index < beats.length; index++) {
    const beat = beats[index]
    const end = start + beat.ms
    if (at < end || index === beats.length - 1) {
      return { index, beat, start, local: Math.min(beat.ms, Math.max(0, at - start)), total }
    }
    start = end
  }
  return { index: 0, beat: beats[0], start: 0, local: 0, total }
}

export const STREET_LABEL = {
  idle: '等待',
  preflop: '翻牌前',
  flop: '翻牌',
  turn: '转牌',
  river: '河牌',
  showdown: '摊牌',
}
