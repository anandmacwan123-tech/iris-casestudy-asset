import * as THREE from 'three'

/**
 * Re-times the GLB's bloom so that clip time means openness: 0 = bud, 1 = open.
 *
 * The original does nearly all its moving in one quick burst, then bounces.
 * Slowed down, that shows as flicks. Here the flower glides through a few key
 * poses of it (`poses`, in GLB seconds, bud → open) along one smooth curve.
 */
export function makeBloomClip(source, poses, steps = 120) {
  const last = poses.length - 1
  const tracks = source.tracks.map((track) => {
    const size = track.getValueSize()
    const pose = track.createInterpolant(new Float32Array(size))
    const isRotation = track instanceof THREE.QuaternionKeyframeTrack
    const keys = poses.map((t) => Float32Array.from(pose.evaluate(t)))
    // q and −q are the same rotation: keep neighbours on the same side
    if (isRotation) {
      for (let i = 1; i <= last; i++) if (dot(keys[i], keys[i - 1]) < 0) keys[i] = keys[i].map((v) => -v)
    }

    const times = new Float32Array(steps + 1)
    const values = new Float32Array((steps + 1) * size)
    for (let n = 0; n <= steps; n++) {
      const x = (n / steps) * last
      const i = Math.min(last - 1, Math.floor(x))
      const out = values.subarray(n * size, (n + 1) * size)
      const around = [keys[Math.max(0, i - 1)], keys[i], keys[i + 1], keys[Math.min(last, i + 2)]]
      for (let c = 0; c < size; c++) out[c] = catmullRom(around[0][c], around[1][c], around[2][c], around[3][c], x - i)
      if (isRotation) {
        const length = Math.hypot(...out)
        for (let c = 0; c < size; c++) out[c] /= length
      }
      times[n] = n / steps
    }
    return new track.constructor(track.name, times, values)
  })
  // Longer than its last key, so openness 1 holds the open pose instead of wrapping round
  return new THREE.AnimationClip('Bloom', 2, tracks)
}

const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0)

function catmullRom(a, b, c, d, u) {
  return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)))
}
