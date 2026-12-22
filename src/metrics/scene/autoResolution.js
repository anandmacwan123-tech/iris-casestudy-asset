/** Share of the usual pixel count at each step down. */
const STEPS = [1, 0.66, 0.42]
/** Frames slower than this (about 42 per second) look less than smooth. */
const SLOW_FRAME_S = 1 / 42
const FRAMES_PER_VERDICT = 50

/**
 * Keeps live playback smooth on slower machines: when frames take too long, the
 * flower is rendered with fewer pixels (text and controls stay at full
 * resolution). Goes by the median frame, so a single hiccup doesn't count.
 *
 * If even the last step brings nothing, pixels weren't the problem (a phone in
 * low-power mode caps every page at 30 fps, say), so it goes back to full.
 */
export function createAutoResolution() {
  let step = 0
  let settled = false
  let wait = 2.5 // seconds to ignore: start-up, then after each change
  let before = 0
  const frames = []
  return {
    get share() {
      return STEPS[step]
    },
    tick(delta) {
      if (settled || delta > 0.5) return
      if (wait > 0) {
        wait -= delta
        return
      }
      frames.push(delta)
      if (frames.length < FRAMES_PER_VERDICT) return
      const median = frames.sort((a, b) => a - b)[FRAMES_PER_VERDICT >> 1]
      frames.length = 0
      if (step === 0) before = median
      if (median < SLOW_FRAME_S) return
      if (step < STEPS.length - 1) {
        step++
        wait = 1
      } else if (median > before * 0.9) {
        step = 0
        settled = true
      }
    }
  }
}
