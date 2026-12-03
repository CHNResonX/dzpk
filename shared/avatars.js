/**
 * Polyfork 三维玩家角色表（与荷官同骨架，资源在 public/models/players/）。
 * hideParts：加载后隐藏的可拆零件名（手持道具等）。
 */
export const PRESET_AVATARS = [
  {
    id: 'net-mending-fisherman-61e18f',
    name: '修网的渔夫',
    hideParts: ['attach-righthand'],
  },
  { id: 'makeup-artist-base', name: '女化妆师' },
  { id: 'apollo-base', name: '阿波罗' },
  { id: 'lancer-rider-12d854', name: '骑士' },
  { id: 'young-father-base', name: '年轻的父亲' },
  {
    id: 'visitor-with-a-camera-base',
    name: '带着相机的访客',
    hideParts: ['attach-righthand'],
  },
  { id: 'fairy-tale-princess-c225d8', name: '童话公主' },
  { id: 'fairy-tale-king-ca3943', name: '童话国王' },
  { id: 'erhu-musician-base', name: '二胡演奏家' },
  { id: 'riverside-jogger-base', name: '慢跑者' },
  { id: 'zeus-base', name: '宙斯' },
  { id: 'general-base', name: '将军' },
  { id: 'choral-star-girl-base', name: '明星女孩儿' },
  { id: 'strategist-base', name: '战略家' },
  { id: 'farmer-base', name: '农夫' },
  {
    id: 'standing-double-bass-player-base',
    name: '提琴手',
    hideParts: ['attach-held-double-bass', 'attach-held-bow'],
  },
  { id: 'opera-baritone-base', name: '男中音' },
  {
    id: 'harpist-base',
    name: '竖琴手',
    hideParts: ['attach-held-harp'],
  },
  {
    id: 'seated-brass-player-base',
    name: '铜管乐器演奏家',
    hideParts: [
      'attach-held-french-horn',
      'attach-held-trumpet',
      'attach-held-trombone',
      'attach-held-tuba',
    ],
  },
  {
    id: 'seated-woodwind-player-base',
    name: '演奏家',
    hideParts: [
      'attach-held-flute',
      'attach-held-oboe',
      'attach-held-clarinet',
      'attach-held-bassoon',
      'attach-held-saxophone',
    ],
  },
]

export function isPresetId(id) {
  return PRESET_AVATARS.some((preset) => preset.id === id)
}

export function presetById(id) {
  return PRESET_AVATARS.find((preset) => preset.id === id) ?? null
}

export function playerModelUrl(id) {
  return `/models/players/${id}.glb`
}

/** Polyfork 公开缩略图，选型器用。 */
export function playerThumbUrl(id) {
  return `https://polyfork.dev/files/${id}/renders/hero.png`
}

export function avatarDisplayName(avatar) {
  if (!avatar?.characterId) return ''
  return presetById(avatar.characterId)?.name ?? ''
}
