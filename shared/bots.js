/**
 * Computer opponents: short nicknames (≤5 CJK) and play styles with 简称.
 */

/** Display names for bots — at most 5 Chinese characters each. */
export const BOT_NICKNAMES = [
  '阿凯',
  '小雨',
  '老周',
  '阿强',
  '北北',
  '豆豆',
  '阿晨',
  '小满',
  '阿杰',
  '阿琳',
  '清风',
  '夜猫',
  '船长',
  '阿泽',
  '小鱼',
  '阿宁',
  '大壮',
  '阿慧',
  '星星',
  '阿峰',
  '可乐',
  '阿飞',
  '云云',
  '阿东',
  '小白',
  '阿涛',
  '阿薇',
  '阿昆',
  '小鹿',
  '阿乐',
]

/**
 * @typedef {{ id: string, name: string, short: string, hint: string }} BotStyle
 * `short` is shown on nameplates / roster (keep ≤2 CJK when possible).
 */

/** @type {BotStyle[]} */
export const BOT_STYLES = [
  { id: 'tag', name: '紧凶', short: '紧凶', hint: '牌少但打得凶' },
  { id: 'lag', name: '松凶', short: '松凶', hint: '进池多、爱加注' },
  { id: 'calling', name: '跟注站', short: '跟注', hint: '很少盖牌，很少加注' },
  { id: 'rock', name: '石头', short: '石头', hint: '很紧，很少主动进攻' },
  { id: 'nit', name: '极紧', short: '极紧', hint: '几乎只玩坚果牌' },
  { id: 'maniac', name: '疯狗', short: '疯狗', hint: '爱加注、爱诈唬' },
  { id: 'trap', name: '陷阱', short: '陷阱', hint: '强牌慢打，诱人跟注' },
  { id: 'shark', name: '鲨鱼', short: '鲨鱼', hint: '均衡偏凶，少送筹码' },
  { id: 'passive', name: '软脚', short: '软脚', hint: '能过就过，很少开火' },
  { id: 'bluffy', name: '唬王', short: '唬王', hint: '空牌也常抬注' },
]

export function botStyleById(id) {
  return BOT_STYLES.find((s) => s.id === id) ?? null
}

export function botStyleShort(id) {
  return botStyleById(id)?.short ?? '电脑'
}

/**
 * Pick a nickname not already used at the table.
 * @param {Iterable<string>} usedNames
 * @param {() => number} [random]
 */
export function pickBotNickname(usedNames, random = Math.random) {
  const used = new Set(
    [...usedNames].map((n) => String(n || '').trim()).filter(Boolean),
  )
  const free = BOT_NICKNAMES.filter((n) => !used.has(n))
  const pool = free.length ? free : BOT_NICKNAMES
  return pool[Math.floor(random() * pool.length)]
}
