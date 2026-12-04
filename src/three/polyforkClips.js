import * as THREE from 'three'

/**
 * Polyfork / Quaternius Universal Animation Library clips (CC0),
 * retargeted to the shared Mixamo-named skeleton.
 * Source: https://polyfork.dev/cdn/anim-index.json
 */

export const REACTION_CLIPS = {
  agree: { file: 'anim-agree.json', name: 'Agree' },
  shake: { file: 'anim-head-shake.json', name: 'Head shake' },
  fold: { file: 'anim-arms-folded.json', name: 'Arms folded' },
}

/** Bones the seated sit-pose owns; reaction clips must not move these. */
const LOWER_BODY = new Set([
  'Hips',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'LeftToeBase',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
  'RightToeBase',
])

const BAKED_HIP = 0.95
const rawCache = new Map()

function animUrl(file) {
  return `/models/anims/${file}`
}

async function loadRaw(file) {
  let pending = rawCache.get(file)
  if (!pending) {
    pending = fetch(animUrl(file)).then(async (res) => {
      if (!res.ok) throw new Error(`polyfork clip missing: ${file}`)
      return res.json()
    })
    rawCache.set(file, pending)
  }
  return pending
}

/**
 * Build a THREE.AnimationClip bound to this clone's bone UUIDs.
 * Upper-body only so seated leg pose stays intact.
 *
 * @param {object} raw
 * @param {string} name
 * @param {Record<string, THREE.Bone>} bones
 * @param {{ upperBodyOnly?: boolean }} [opts]
 */
export function rawToClip(raw, name, bones, { upperBodyOnly = true } = {}) {
  const tracks = []
  for (const [boneName, values] of Object.entries(raw.tracks || {})) {
    if (upperBodyOnly && LOWER_BODY.has(boneName)) continue
    const bone = bones[boneName]
    if (!bone || !values?.length) continue
    tracks.push(
      new THREE.QuaternionKeyframeTrack(
        `${bone.uuid}.quaternion`,
        raw.times.slice(),
        Float32Array.from(values),
      ),
    )
  }
  // Skip hips position entirely while seated — standing travel would lift the figure.
  void BAKED_HIP
  return new THREE.AnimationClip(name, -1, tracks)
}

/** Fetch reaction JSON into rawCache (no skeleton bind yet). */
export function prefetchReactionClipFiles() {
  return Promise.all(Object.values(REACTION_CLIPS).map((meta) => loadRaw(meta.file).catch(() => null)))
}

/**
 * Prefetch + bind reaction clips for a seated character skeleton.
 * @param {Record<string, THREE.Bone>} bones
 * @returns {Promise<Map<string, THREE.AnimationClip>>}
 */
export async function loadReactionClips(bones) {
  /** @type {Map<string, THREE.AnimationClip>} */
  const out = new Map()
  await Promise.all(
    Object.entries(REACTION_CLIPS).map(async ([key, meta]) => {
      const raw = await loadRaw(meta.file)
      out.set(key, rawToClip(raw, meta.name, bones, { upperBodyOnly: true }))
    }),
  )
  return out
}
