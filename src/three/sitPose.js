/**
 * Shared seated-pose parameters for player / lab characters (Mixamo bone names).
 * Rotations are radians. UI labs convert to/from degrees.
 */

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
      z: 0.0413,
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
      shift: 0.03,
      lookY: 0.18,
    },
    bones: {
      Hips: bone(-0.20944, 0, 0, { px: 0, pz: 0 }),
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
      LeftArm: bone(-0.31416, -1.20428, -0.27925),
      LeftForeArm: bone(-0.5236, -0.94248, 0.05),
      LeftHand: bone(0.2, 0, 0.1),
      // Right arm = mirror of left (ry/rz flip sign).
      RightShoulder: bone(0.31416, 0, -0.1),
      RightArm: bone(-0.31416, 1.20428, 0.27925),
      RightForeArm: bone(-0.5236, 0.94248, -0.05),
      RightHand: bone(0.2, 0, -0.1),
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
 * Apply pose to Mixamo bones. `sitAmount` deepens leg bend + hip pitch around the authored pose.
 */
export function applySitPose(bones, pose, time = 0, { animate = false } = {}) {
  if (!bones || !pose) return
  const amount = pose.sitAmount ?? 1
  const hipY = pose.sitHipY ?? 0.68
  const b = pose.bones || {}
  const anim = pose.animate || {}

  const breath = animate ? Math.sin(time * 1.5) * (anim.breath ?? 0) : 0
  const shift = animate ? Math.sin(time * 0.55) * (anim.shift ?? 0) : 0
  const lookY = animate ? Math.sin(time * 0.65) * (anim.lookY ?? 0) : 0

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
    bones.Hips.position.x = (hips.px ?? 0) + shift * 0.015
    bones.Hips.position.z = hips.pz ?? 0
    bones.Hips.rotation.set(
      (hips.rx ?? 0) + hipPitchBoost + breath,
      (hips.ry ?? 0) + shift * 0.2,
      (hips.rz ?? 0) + shift * 0.1,
    )
  }

  const spine = b.Spine || bone()
  setRot('Spine', (spine.rx ?? 0) + breath, (spine.ry ?? 0) + lookY * 0.12, spine.rz ?? 0)
  const spine1 = b.Spine1 || bone()
  setRot('Spine1', (spine1.rx ?? 0) + breath * 0.5, (spine1.ry ?? 0) + lookY * 0.18, spine1.rz ?? 0)
  const spine2 = b.Spine2 || bone()
  setRot('Spine2', spine2.rx ?? 0, (spine2.ry ?? 0) + lookY * 0.22, spine2.rz ?? 0)
  const neck = b.Neck || bone()
  setRot('Neck', neck.rx ?? 0, (neck.ry ?? 0) + lookY * 0.4, neck.rz ?? 0)
  const head = b.Head || bone()
  setRot('Head', head.rx ?? 0, (head.ry ?? 0) + lookY, head.rz ?? 0)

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
