import { clamp01, easeInOutCubic, linear } from './easing.js'
import { LOOP_SECONDS, RING, SEGMENTS, SLIDER, TRACKS, WINDOW } from './tracks.js'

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
  // What the flower / lens actually show (the controller eases these behind a dragged thumb)
  s.bloomAnimFrac = s.bloomFrac
  s.focusLensFrac = s.focusFrac
  // Inside the window: Light look until the toggle moves to DARK.
  s.lightMix = 1 - clamp01(s.toggleFrac)
  // LIGHT / DARK labels crossfade with the knob instead of stepping
  s.toggleLightOpacity = 1 - 0.5 * clamp01(s.toggleFrac)
  s.toggleDarkOpacity = 0.5 + 0.5 * clamp01(s.toggleFrac)

  // The window IS the active ring: same centre, same radius (under its stroke),
  // so it grows and shrinks with the ring instead of fading in afterwards.
  let seg = SEGMENTS[0]
  for (const g of SEGMENTS) if (s[`${g.id}RingSize`] > s[`${seg.id}RingSize`]) seg = g
  const size = s[`${seg.id}RingSize`]
  const open = clamp01((size - RING.size) / (WINDOW.radius * 2 - RING.size))
  s.windowOpen = open
  // Content appears as soon as the ring starts to grow (no light dots in the resting rings)
  s.windowAlpha = clamp01(open / 0.08)
  s.windowCX = WINDOW.centerX + seg.offset + s.carouselX - RING.size / 2 + s[`${seg.id}RingTx`] + size / 2
  s.windowCY = RING.top + s[`${seg.id}RingTy`] + size / 2
  s.windowR = Math.max(0, size / 2 - s[`${seg.id}RingBorder`] / 2)
  // How far the ring has travelled from its resting row up to the window (0–1).
  // Frames taller than 3:4 add their extra bottom room × (1 − this) to windowCY.
  s.windowTravel = clamp01(s[`${seg.id}RingTy`] / RING.travelY)
  // Blur outside the circle fades in gently as it opens
  s.outsideBlurMix = easeInOutCubic(open)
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
