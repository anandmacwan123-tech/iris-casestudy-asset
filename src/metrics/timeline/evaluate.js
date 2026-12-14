import { clamp01, linear } from './easing.js'
import { LOOP_SECONDS, SLIDER, TRACKS } from './tracks.js'

/** Value of one keyframe track at `pct` (0–100). */
export function sampleTrack(keys, pct) {
  if (pct <= keys[0][0]) return keys[0][1]
  for (let i = 0; i < keys.length - 1; i++) {
    const [p0, v0, ease] = keys[i]
    const [p1, v1] = keys[i + 1]
    if (pct < p1) {
      const u = p1 > p0 ? (pct - p0) / (p1 - p0) : 1
      return v0 + (v1 - v0) * (ease ?? linear)(u)
    }
  }
  return keys[keys.length - 1][1]
}

/** The slider's progress keys hold Focus first, then Bloom (they share one control). */
const SLIDER_HANDOFF_PCT = 33.634
const FOCUS_SETTLED = 352 / SLIDER.width
const BLOOM_START = 112 / SLIDER.width

/**
 * Every animated value at timeline second `t`, as a flat object of numbers
 * (flat so two states can be blended key-by-key).
 */
export function evaluateTimeline(t) {
  const pct = (((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS) / LOOP_SECONDS * 100
  const s = { pct }
  for (const [name, keys] of Object.entries(TRACKS)) s[name] = sampleTrack(keys, pct)

  const sliderFrac = s.sliderProgress / SLIDER.width
  s.focusFrac = pct < SLIDER_HANDOFF_PCT ? sliderFrac : FOCUS_SETTLED
  s.bloomFrac = pct < SLIDER_HANDOFF_PCT ? BLOOM_START : sliderFrac
  s.sliderIsFocus = pct < SLIDER_HANDOFF_PCT ? 1 : 0
  s.toggleFrac = s.toggleThumb / 50
  return deriveSceneParams(s)
}

/**
 * Turn UI values into the 3D parameters the flower renderer reads.
 * Called again after interaction overrides so the flower follows the sliders.
 */
export function deriveSceneParams(s) {
  // How "engaged" each metric is — its ring growing from 20px to the 766px window.
  s.focusWeight = clamp01((s.focusRingSize - 20) / 746)
  s.bloomWeight = clamp01((s.bloomRingSize - 20) / 746)
  s.colourWeight = clamp01((s.colourRingSize - 20) / 746)
  s.sliderFrac = s.sliderIsFocus >= 0.5 ? s.focusFrac : s.bloomFrac
  // Inside the window: Light look until the toggle moves to DARK.
  s.lightMix = 1 - clamp01(s.toggleFrac)
  return s
}

/** Blend two flat states (`a` → `b` by `k`). */
export function blendStates(a, b, k, out = {}) {
  for (const key in b) {
    const va = a[key]
    const vb = b[key]
    out[key] = typeof va === 'number' && typeof vb === 'number' ? va + (vb - va) * k : vb
  }
  return out
}
