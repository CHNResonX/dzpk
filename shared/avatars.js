/** Avatar art is laid out on a fixed portrait canvas; anchors are fractions of it. */
export const AVATAR_CANVAS = { width: 512, height: 640 }

/**
 * 20 human presets: 10 male + 10 female.
 * Ethnicity mix per gender: white×2, black×2, asian×5, dubai×1.
 */
export const PRESET_AVATARS = [
  // —— male ——
  { id: 'm-jack', name: '杰克', gender: 'm', ethnicity: 'white', look: 'm-jack' },
  { id: 'm-luke', name: '卢克', gender: 'm', ethnicity: 'white', look: 'm-luke' },
  { id: 'm-marcus', name: '马库斯', gender: 'm', ethnicity: 'black', look: 'm-marcus' },
  { id: 'm-devon', name: '德文', gender: 'm', ethnicity: 'black', look: 'm-devon' },
  { id: 'm-chen', name: '陈墨', gender: 'm', ethnicity: 'asian', look: 'm-chen' },
  { id: 'm-sato', name: '佐藤', gender: 'm', ethnicity: 'asian', look: 'm-sato' },
  { id: 'm-han', name: '韩宇', gender: 'm', ethnicity: 'asian', look: 'm-han' },
  { id: 'm-lin', name: '林峰', gender: 'm', ethnicity: 'asian', look: 'm-lin' },
  { id: 'm-ming', name: '阿明', gender: 'm', ethnicity: 'asian', look: 'm-ming' },
  { id: 'm-hassan', name: '哈桑', gender: 'm', ethnicity: 'dubai', look: 'm-hassan' },
  // —— female ——
  { id: 'f-ava', name: '艾薇', gender: 'f', ethnicity: 'white', look: 'f-ava' },
  { id: 'f-sophie', name: '索菲', gender: 'f', ethnicity: 'white', look: 'f-sophie' },
  { id: 'f-naya', name: '娜雅', gender: 'f', ethnicity: 'black', look: 'f-naya' },
  { id: 'f-zoe', name: '佐伊', gender: 'f', ethnicity: 'black', look: 'f-zoe' },
  { id: 'f-misaki', name: '美咲', gender: 'f', ethnicity: 'asian', look: 'f-misaki' },
  { id: 'f-yuki', name: '小雨', gender: 'f', ethnicity: 'asian', look: 'f-yuki' },
  { id: 'f-qing', name: '柳青', gender: 'f', ethnicity: 'asian', look: 'f-qing' },
  { id: 'f-shizuka', name: '静香', gender: 'f', ethnicity: 'asian', look: 'f-shizuka' },
  { id: 'f-aya', name: '阿雅', gender: 'f', ethnicity: 'asian', look: 'f-aya' },
  { id: 'f-layla', name: '莱拉', gender: 'f', ethnicity: 'dubai', look: 'f-layla' },
]

export const CUSTOM_AVATAR_ID = 'custom'
export const CUSTOM_IMAGE_MAX_CHARS = 700_000

export const ACCESSORIES = [
  { key: 'sunglasses', label: '墨镜' },
  { key: 'chain', label: '金链子' },
  { key: 'watch', label: '手表' },
  { key: 'ring', label: '戒指' },
]

export const CIGARETTE_DURATION_MS = 5 * 60 * 1000

/**
 * eyes.w is the span of both eyes and sets the scale of every accessory.
 * mouth.dir is which way the cigarette points: 1 = toward the image's right.
 */
export const DEFAULT_ANCHORS = {
  eyes: { x: 0.5, y: 0.35, w: 0.42 },
  mouth: { x: 0.56, y: 0.47, dir: 1 },
  neck: { x: 0.5, y: 0.6, w: 0.3 },
  wrist: { x: 0.72, y: 0.84 },
  finger: { x: 0.28, y: 0.88 },
}

const clamp01 = (value, fallback) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback
}

export function cleanAnchors(input) {
  const source = input && typeof input === 'object' ? input : {}
  const anchors = {}
  for (const [name, defaults] of Object.entries(DEFAULT_ANCHORS)) {
    const point = source[name] && typeof source[name] === 'object' ? source[name] : {}
    anchors[name] = {}
    for (const [field, fallback] of Object.entries(defaults)) {
      anchors[name][field] =
        field === 'dir' ? (Number(point.dir) < 0 ? -1 : 1) : clamp01(point[field], fallback)
    }
  }
  return anchors
}

export function emptyAccessories() {
  return Object.fromEntries(ACCESSORIES.map(({ key }) => [key, false]))
}

export function isPresetId(id) {
  return PRESET_AVATARS.some((preset) => preset.id === id)
}
