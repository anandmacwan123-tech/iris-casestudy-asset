import { clamp01, easeInOutCubic, linear, smootherstep } from './easing.js'
import { LOOP_SECONDS, RING, SEGMENTS, SHOT_TIMING, SLIDER, TOGGLE, TRACKS, WINDOW } from './tracks.js'

/** Value of one keyframe track at `pct` (0–100). */
function sampleTrack(keys, pct) {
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

/** How far the camera is into a shot (0–1), and how far through it (0–1, for the drift). */
function shotAt({ in: [a, b], out: [c, d] }, pct) {
  // Before the shot starts, look one loop ahead: Color ends just past the seam
  const p = pct < a ? pct + 100 : pct
  if (p >= d) return { weight: 0, through: pct < a ? 0 : 1 }
  return {
    weight: smootherstep((p - a) / (b - a)) * (1 - smootherstep((p - c) / (d - c))),
    through: (p - a) / (d - a)
  }
}

/** The slider's progress keys hold Focus first, then Bloom (they share one control). */
const SLIDER_HANDOFF_PCT = 33.634
const FOCUS_SETTLED = 352 / SLIDER.width
const SLIDER_START = 112 / SLIDER.width
const SLIDER_FURTHEST = 465 / SLIDER.width

/** Slider position → 0 at the start of its travel, 1 at its furthest point. */
export const sliderTravel = (frac) => (frac - SLIDER_START) / (SLIDER_FURTHEST - SLIDER_START)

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
  s.bloomFrac = pct < SLIDER_HANDOFF_PCT ? SLIDER_START : sliderFrac
  s.sliderIsFocus = pct < SLIDER_HANDOFF_PCT ? 1 : 0
  s.toggleFrac = s.toggleThumb / TOGGLE.width
  for (const [id, timing] of Object.entries(SHOT_TIMING)) {
    const shot = shotAt(timing, pct)
    s[`${id}Shot`] = shot.weight
    s[`${id}Through`] = shot.through
  }
  return deriveSceneParams(s)
}

/**
 * Turn UI values into the 3D parameters the flower renderer reads.
 * Called again after interaction overrides so the flower follows the sliders.
 */
export function deriveSceneParams(s) {
  s.sliderFrac = s.sliderIsFocus >= 0.5 ? s.focusFrac : s.bloomFrac
  // What the flower / lens actually show (the controller eases these behind a dragged thumb)
  s.bloomAnimFrac ??= s.bloomFrac
  s.focusLensFrac ??= s.focusFrac
  // How open the flower is, 0 (bud) – 1 (at rest). It folds into a bud while the
  // camera travels to the Bloom shot, then the slider opens it.
  s.openness = 1 - s.bloomShot * (1 - clamp01(sliderTravel(s.bloomAnimFrac)))
  // Inside the window: Light look until the toggle moves to DARK.
  s.lightMix = 1 - clamp01(s.toggleFrac)
  // LIGHT / DARK crossfade through opacity with the knob instead of stepping
  s.toggleLightOpacity = 1 - (1 - TOGGLE.dim) * clamp01(s.toggleFrac)
  s.toggleDarkOpacity = TOGGLE.dim + (1 - TOGGLE.dim) * clamp01(s.toggleFrac)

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
