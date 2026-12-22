import { LOOP_SECONDS, PLAYBACK_RATE } from './tracks.js'

/**
 * Real time ↔ Figma timeline time.
 *
 * The Figma keyframes stay untouched; playback just runs slower, overall
 * (PLAYBACK_RATE), slower again while the camera travels between close-ups or
 * the focus racks, and much slower through the bloom, so the flower unfolds
 * gently. Each warp eases in and out over `soft` percent so the speed change
 * itself is never visible.
 */
export const TIME_WARPS = [
  // Camera glides into the focus close-up
  { from: 7, to: 15, rate: 0.72, soft: 2 },
  // Focus racks from the nearest petal to the far leaves
  { from: 20.5, to: 30, rate: 0.62, soft: 1.5 },
  // Bloom ring opens and the flower folds back into a bud
  { from: 38, to: 46.5, rate: 0.5, soft: 1.5 },
  // Bloom slider opens the flower
  { from: 49, to: 58, rate: 0.22, soft: 1.5 },
  // Camera glides from the open flower into the petals
  { from: 61, to: 72, rate: 0.66, soft: 2 },
  // Light turns to dark
  { from: 79.5, to: 86.5, rate: 0.72, soft: 1.5 },
  // Camera pulls back out to the whole flower
  { from: 89, to: 99, rate: 0.7, soft: 2 }
]

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Timeline seconds advanced per real second, at timeline time `t`. */
export function playbackRateAt(t) {
  const pct = ((((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS) / LOOP_SECONDS) * 100
  let k = 1
  for (const w of TIME_WARPS) {
    const inside = smoothstep(w.from - w.soft, w.from + w.soft, pct) * (1 - smoothstep(w.to - w.soft, w.to + w.soft, pct))
    k *= 1 - (1 - w.rate) * inside
  }
  return PLAYBACK_RATE * k
}

// Cumulative real time at evenly spaced timeline samples (trapezoid on 1/rate)
const STEPS = 8192
const REAL = new Float64Array(STEPS + 1)
for (let i = 1; i <= STEPS; i++) {
  const t0 = ((i - 1) / STEPS) * LOOP_SECONDS
  const t1 = (i / STEPS) * LOOP_SECONDS
  REAL[i] = REAL[i - 1] + ((t1 - t0) * (1 / playbackRateAt(t0) + 1 / playbackRateAt(t1))) / 2
}

/** Real-time length of one loop in seconds. */
export const LOOP_DURATION = REAL[STEPS]

/** Timeline seconds → real seconds into the loop (the inverse of timelineAtReal). */
export function realAtTimeline(t) {
  const x = (((((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS) / LOOP_SECONDS) * STEPS)
  const i = Math.min(STEPS - 1, Math.floor(x))
  return REAL[i] + (REAL[i + 1] - REAL[i]) * (x - i)
}

/** Real seconds into the loop → timeline seconds (deterministic; used by export). */
export function timelineAtReal(seconds) {
  const r = ((seconds % LOOP_DURATION) + LOOP_DURATION) % LOOP_DURATION
  let lo = 0
  let hi = STEPS
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (REAL[mid] <= r) lo = mid
    else hi = mid
  }
  const span = REAL[hi] - REAL[lo]
  const f = span > 0 ? (r - REAL[lo]) / span : 0
  return ((lo + f) / STEPS) * LOOP_SECONDS
}
