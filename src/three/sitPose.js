/**
 * Shared seated-pose parameters for player / lab characters (Mixamo bone names).
 * Rotations are radians. UI labs convert to/from degrees.
 * Production boot loads `poseLab/saved-sit-pose.json` (same source as character lab).
 */

import savedSitPose from './poseLab/saved-sit-pose.json'

function bone(rx = 0, ry = 0, rz = 0, extra = {}) {
  return { rx, ry, rz, ...extra }
}

/**
 * Default sit — tuned in character pose lab (showgirl), left arm mirrored to right.
 * figure/chair offsets are relative to the player armchair.
 */
export function defaultSitPose() {
  return {
    kind: 'dzpk-sit-pose',
    version: 1,
    modelId: 'showgirl',
    chair: { scale: 1 },
    figure: {
      x: 0,
      y: -0.0954,
      // Slightly off the apron so resting hands clear the rail.
      z: -0.02,
      yawDeg: 0,
      scale: 1,
    },
    /** Hip bone local Y (before figure scale). */
    sitHipY: 0.68,
    /**
     * 坐下幅度 0..1.5（1 = 默认坐姿）。
     * 主要影响大腿/小腿弯曲与髋前倾。
     */
    sitAmount: 0.7,
    animate: {
      breath: 0.012,
      shift: 0,
      lookY: 0,
      breathRate: 1.5,
    },
    bones: {
      Hips: bone(-0.20944, 0, 0, { px: 0, pz: -0.02 }),
      Spine: bone(0.73304, 0, 0),
      Spine1: bone(-0.05236, 0, 0),
      Spine2: bone(0.01745, 0, 0),
      Neck: bone(-0.15708, 0, 0),
      Head: bone(0, 0, 0),

      LeftUpLeg: bone(-1.12, 0.04, 0.03),
      LeftLeg: bone(1.58, 0, 0),
      LeftFoot: bone(-0.42, 0.04, 0),
      RightUpLeg: bone(-1.12, -0.04, -0.03),
      RightLeg: bone(1.58, 0, 0),
      RightFoot: bone(-0.42, -0.04, 0),

      LeftShoulder: bone(0.31416, 0, 0.1),
      // Hands on lap, clear of apron — tuck back (rz), no cross (moderate ry).
      LeftArm: bone(-0.08, -1.18, -0.78),
      LeftForeArm: bone(-0.42, -1.18, 0.1),
      LeftHand: bone(0.08, 0, 0.08),
      // Right arm = mirror of left (ry/rz flip sign).
      RightShoulder: bone(0.31416, 0, -0.1),
      RightArm: bone(-0.08, 1.18, 0.78),
      RightForeArm: bone(-0.42, 1.18, -0.1),
      RightHand: bone(0.08, 0, -0.08),
    },
  }
}

/** @type {ReturnType<typeof defaultSitPose>} */
let activeSitPose = defaultSitPose()

/** Mirror left-arm chain → right (Mixamo: flip ry/rz). */
export function mirrorArmPoseFromLeft(bones) {
  const map = [
    ['LeftShoulder', 'RightShoulder'],
    ['LeftArm', 'RightArm'],
    ['LeftForeArm', 'RightForeArm'],
    ['LeftHand', 'RightHand'],
  ]
  const out = { ...bones }
  for (const [left, right] of map) {
    const src = bones[left]
    if (!src) continue
    out[right] = {
      rx: src.rx ?? 0,
      ry: -(src.ry ?? 0),
      rz: -(src.rz ?? 0),
    }
  }
  return out
}

/** Listeners notified when active pose is replaced (seat lab / table sync). */
const listeners = new Set()

export function getActiveSitPose() {
  return activeSitPose
}

export function setActiveSitPose(pose, { notify = true, mirrorArms = true } = {}) {
  let next = mergeSitPose(defaultSitPose(), pose)
  if (mirrorArms && next.bones) {
    next = { ...next, bones: mirrorArmPoseFromLeft(next.bones) }
  }
  activeSitPose = next
  if (notify) {
    for (const fn of listeners) {
      try {
        fn(activeSitPose)
      } catch {
        /* ignore */
      }
    }
  }
  return activeSitPose
}

// Boot table / avatars from the committed lab file (mirrors hole-pose JSON wiring).
try {
  if (savedSitPose && typeof savedSitPose === 'object') {
    setActiveSitPose(savedSitPose, { notify: false, mirrorArms: true })
  }
} catch {
  /* keep defaultSitPose() */
}

export function onSitPoseChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function mergeSitPose(base, patch) {
  if (!patch) return structuredClone(base)
  const out = structuredClone(base)
  for (const key of Object.keys(patch)) {
    if (key === 'bones' && patch.bones) {
      out.bones = { ...out.bones }
      for (const [name, b] of Object.entries(patch.bones)) {
        out.bones[name] = { ...(out.bones[name] || bone()), ...b }
      }
    } else if (patch[key] && typeof patch[key] === 'object' && !Array.isArray(patch[key])) {
      out[key] = { ...(out[key] || {}), ...patch[key] }
    } else if (patch[key] !== undefined) {
      out[key] = patch[key]
    }
  }
  return out
}

export function cloneSitPose(pose = activeSitPose) {
  return structuredClone(pose)
}

/** Stable 0..1 hash from a string seed (character id / seat). */
export function poseSeedUnit(seed, salt = 0) {
  const text = `${seed ?? ''}:${salt}`
  let h = 2166136261 >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 4294967296
}

function seedSigned(seed, salt, span) {
  return (poseSeedUnit(seed, salt) * 2 - 1) * span
}

/**
 * Per-seat sit variation so a full table does not look like copy-paste.
 * Keeps the lab-authored base pose; nudges sit depth, lean, arms, head, and idle rates.
 */
export function varySitPoseForSeat(basePose, seed = 'seat') {
  const pose = cloneSitPose(basePose || activeSitPose)
  const u = (salt) => poseSeedUnit(seed, salt)
  const s = (salt, span) => seedSigned(seed, salt, span)

  const style = Math.floor(u(1) * 5)
  pose.sitAmount = Math.max(0.45, Math.min(1.15, (pose.sitAmount ?? 0.7) + s(2, 0.16)))

  // Idle motion is breath-only; nod/shake are one-shot showdown reactions.
  pose.animate = {
    breath: Math.max(0.006, (pose.animate?.breath ?? 0.012) * (0.7 + u(3) * 0.9)),
    shift: 0,
    lookY: 0,
    breathRate: 1.15 + u(6) * 0.7,
  }

  const bones = pose.bones || (pose.bones = {})
  const nudge = (name, rx = 0, ry = 0, rz = 0) => {
    const cur = bones[name] || bone()
    bones[name] = {
      ...cur,
      rx: (cur.rx ?? 0) + rx,
      ry: (cur.ry ?? 0) + ry,
      rz: (cur.rz ?? 0) + rz,
    }
  }

  // Lean / twist torso slightly.
  const leanZ = style === 0 ? -0.07 : style === 1 ? 0.07 : s(10, 0.04)
  const twistY = style === 2 ? s(11, 0.1) : s(11, 0.05)
  nudge('Hips', s(12, 0.03), twistY * 0.35, leanZ * 0.5)
  if (bones.Hips) {
    bones.Hips.px = (bones.Hips.px ?? 0) + leanZ * 0.02
    bones.Hips.pz = (bones.Hips.pz ?? 0) + s(13, 0.012)
  }
  nudge('Spine', s(14, 0.04), twistY, leanZ)
  nudge('Spine1', s(15, 0.03), twistY * 0.7, leanZ * 0.6)
  // Keep head mostly facing the table — no idle glance / twist.
  nudge('Neck', s(16, 0.03), s(17, 0.03), s(18, 0.02))
  nudge('Head', s(19, 0.03), s(20, 0.03), s(21, 0.02))

  // Arms: open / closed / asymmetric rest.
  if (style === 3) {
    nudge('LeftArm', 0.06, -0.12, -0.05)
    nudge('RightArm', 0.06, 0.12, 0.05)
    nudge('LeftForeArm', -0.08, -0.1, 0)
    nudge('RightForeArm', -0.08, 0.1, 0)
  } else if (style === 4) {
    nudge('LeftArm', -0.05, 0.18, 0.08)
    nudge('RightArm', 0.04, 0.05, -0.04)
    nudge('LeftForeArm', 0.1, 0.16, 0.04)
    nudge('RightHand', 0.05, -0.08, 0)
  } else {
    nudge('LeftArm', s(22, 0.07), s(23, 0.1), s(24, 0.05))
    nudge('RightArm', s(25, 0.07), s(26, 0.1), s(27, 0.05))
    nudge('LeftForeArm', s(28, 0.08), s(29, 0.1), s(30, 0.04))
    nudge('RightForeArm', s(31, 0.08), s(32, 0.1), s(33, 0.04))
    nudge('LeftHand', s(34, 0.06), s(35, 0.05), s(36, 0.05))
    nudge('RightHand', s(37, 0.06), s(38, 0.05), s(39, 0.05))
  }

  // Legs: slight knee / foot asymmetry.
  nudge('LeftUpLeg', s(40, 0.04), s(41, 0.03), s(42, 0.02))
  nudge('RightUpLeg', s(43, 0.04), s(44, 0.03), s(45, 0.02))
  nudge('LeftLeg', s(46, 0.05), 0, 0)
  nudge('RightLeg', s(47, 0.05), 0, 0)

  if (pose.figure) {
    pose.figure = {
      ...pose.figure,
      x: (pose.figure.x ?? 0) + s(48, 0.012),
      z: (pose.figure.z ?? 0) + s(49, 0.01),
      yawDeg: (pose.figure.yawDeg ?? 0) + s(50, 3.5),
    }
  }

  return pose
}

/** Mixamo bone name → Chinese title for lab UI. */
export const BONE_TITLES = {
  Hips: '髋部',
  Spine: '脊椎下段',
  Spine1: '脊椎中段',
  Spine2: '脊椎上段',
  Neck: '脖子',
  Head: '头',
  LeftUpLeg: '左大腿',
  LeftLeg: '左小腿',
  LeftFoot: '左脚',
  RightUpLeg: '右大腿',
  RightLeg: '右小腿',
  RightFoot: '右脚',
  LeftShoulder: '左肩',
  LeftArm: '左大臂',
  LeftForeArm: '左前臂',
  LeftHand: '左手',
  RightShoulder: '右肩',
  RightArm: '右大臂',
  RightForeArm: '右前臂',
  RightHand: '右手',
}

/** Rotation axis titles (degrees in the panel). */
export const BONE_AXIS_TITLES = {
  rx: '俯仰°',
  ry: '左右转°',
  rz: '侧倾°',
  px: '左右移',
  pz: '前后移',
}

export function boneTitle(name) {
  return BONE_TITLES[name] || name
}

/** Bone groups for the lab UI (label → bone names). */
export const SIT_POSE_BONE_GROUPS = [
  {
    id: 'torso',
    label: '髋 · 躯干 · 头',
    bones: ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'],
  },
  {
    id: 'legs',
    label: '腿 · 脚（坐下深浅主要看大腿/小腿）',
    bones: ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'],
  },
  {
    id: 'arms',
    label: '肩 · 手臂 · 手',
    bones: [
      'LeftShoulder',
      'LeftArm',
      'LeftForeArm',
      'LeftHand',
      'RightShoulder',
      'RightArm',
      'RightForeArm',
      'RightHand',
    ],
  },
]

export const SIT_POSE_PARAM_HELP = [
  { title: '相对椅子 · 左右', desc: '人物在椅子上左右挪' },
  { title: '相对椅子 · 坐高', desc: '整个人相对椅面抬高/压低' },
  { title: '相对椅子 · 前后', desc: '靠近或远离靠背' },
  { title: '相对椅子 · 转向', desc: '屁股在椅子上左右拧' },
  { title: '人物缩放', desc: '人物整体变大变小' },
  { title: '椅子缩放', desc: '扶手椅大小' },
  { title: '髋骨高度', desc: '骨骼坐垫基准高度' },
  { title: '坐下幅度', desc: '蹲坐深浅：大腿/小腿弯曲 + 髋前倾' },
  { title: '关节 · 俯仰 / 左右转 / 侧倾', desc: '每个骨头的三个旋转角（单位：度）' },
  { title: '髋部 · 左右移 / 前后移', desc: '髋骨在垫子上平移微调' },
]

function radLerp(a, b, t) {
  return a + (b - a) * t
}

/**
 * One-shot head reaction overlays (showdown).
 * `nod` = agree / win · `shake` = no / lose.
 * @param {{ kind: 'nod' | 'shake', elapsed: number, duration: number } | null} reaction
 */
export function reactionHeadOffset(reaction) {
  if (!reaction || reaction.duration <= 0) return { nod: 0, shake: 0 }
  const u = Math.min(1, Math.max(0, reaction.elapsed / reaction.duration))
  // Ease in, hold, ease out.
  const envelope = u < 0.12 ? u / 0.12 : u > 0.75 ? (1 - u) / 0.25 : 1
  if (reaction.kind === 'nod') {
    // Two clear nods (pitch).
    const nod = Math.sin(reaction.elapsed * Math.PI * 2.2) * 0.28 * envelope
    return { nod, shake: 0 }
  }
  if (reaction.kind === 'shake') {
    // Side-to-side “no” (yaw).
    const shake = Math.sin(reaction.elapsed * Math.PI * 3.4) * 0.32 * envelope
    return { nod: 0, shake }
  }
  return { nod: 0, shake: 0 }
}

/**
 * Apply pose to Mixamo bones. `sitAmount` deepens leg bend + hip pitch around the authored pose.
 * Idle animate is breath-only; pass `reaction` for showdown nod/shake.
 */
export function applySitPose(bones, pose, time = 0, { animate = false, reaction = null } = {}) {
  if (!bones || !pose) return
  const amount = pose.sitAmount ?? 1
  const hipY = pose.sitHipY ?? 0.68
  const b = pose.bones || {}
  const anim = pose.animate || {}

  const breathRate = anim.breathRate ?? 1.5
  const breath = animate ? Math.sin(time * breathRate) * (anim.breath ?? 0) : 0
  const { nod, shake } = reactionHeadOffset(reaction)

  // Deeper sit: more negative thigh X, more positive shin X, slightly more hip pitch.
  const sitT = Math.max(0, Math.min(1.5, amount))
  const thighBoost = (sitT - 1) * 0.35
  const shinBoost = (sitT - 1) * 0.4
  const hipPitchBoost = (sitT - 1) * 0.12

  const setRot = (name, rx, ry, rz) => {
    const boneObj = bones[name]
    if (!boneObj) return
    boneObj.rotation.set(rx, ry, rz)
  }

  const hips = b.Hips || bone(0.08)
  if (bones.Hips) {
    bones.Hips.position.y = hipY
    bones.Hips.position.x = hips.px ?? 0
    bones.Hips.position.z = hips.pz ?? 0
    bones.Hips.rotation.set(
      (hips.rx ?? 0) + hipPitchBoost + breath,
      hips.ry ?? 0,
      hips.rz ?? 0,
    )
  }

  const spine = b.Spine || bone()
  setRot('Spine', (spine.rx ?? 0) + breath + nod * 0.15, spine.ry ?? 0, spine.rz ?? 0)
  const spine1 = b.Spine1 || bone()
  setRot('Spine1', (spine1.rx ?? 0) + breath * 0.5 + nod * 0.2, (spine1.ry ?? 0) + shake * 0.15, spine1.rz ?? 0)
  const spine2 = b.Spine2 || bone()
  setRot('Spine2', (spine2.rx ?? 0) + nod * 0.12, (spine2.ry ?? 0) + shake * 0.25, spine2.rz ?? 0)
  const neck = b.Neck || bone()
  setRot('Neck', (neck.rx ?? 0) + nod * 0.55, (neck.ry ?? 0) + shake * 0.55, neck.rz ?? 0)
  const head = b.Head || bone()
  setRot('Head', (head.rx ?? 0) + nod, (head.ry ?? 0) + shake, head.rz ?? 0)

  const lUp = b.LeftUpLeg || bone(-1.12, 0.04, 0.03)
  const rUp = b.RightUpLeg || bone(-1.12, -0.04, -0.03)
  setRot('LeftUpLeg', (lUp.rx ?? 0) + thighBoost, lUp.ry ?? 0, lUp.rz ?? 0)
  setRot('RightUpLeg', (rUp.rx ?? 0) + thighBoost, rUp.ry ?? 0, rUp.rz ?? 0)

  const lLeg = b.LeftLeg || bone(1.58)
  const rLeg = b.RightLeg || bone(1.58)
  setRot('LeftLeg', (lLeg.rx ?? 0) + shinBoost, lLeg.ry ?? 0, lLeg.rz ?? 0)
  setRot('RightLeg', (rLeg.rx ?? 0) + shinBoost, rLeg.ry ?? 0, rLeg.rz ?? 0)

  for (const name of ['LeftFoot', 'RightFoot', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand']) {
    const cfg = b[name]
    if (!cfg) continue
    setRot(name, cfg.rx ?? 0, cfg.ry ?? 0, cfg.rz ?? 0)
  }

  void radLerp
}

export function boneRadToDeg(b) {
  if (!b) return { rx: 0, ry: 0, rz: 0 }
  const out = {
    rx: (b.rx ?? 0) * (180 / Math.PI),
    ry: (b.ry ?? 0) * (180 / Math.PI),
    rz: (b.rz ?? 0) * (180 / Math.PI),
  }
  if (b.px != null) out.px = b.px
  if (b.pz != null) out.pz = b.pz
  return out
}

export function boneDegToRad(b) {
  if (!b) return bone()
  const out = {
    rx: ((b.rx ?? 0) * Math.PI) / 180,
    ry: ((b.ry ?? 0) * Math.PI) / 180,
    rz: ((b.rz ?? 0) * Math.PI) / 180,
  }
  if (b.px != null) out.px = b.px
  if (b.pz != null) out.pz = b.pz
  return out
}
