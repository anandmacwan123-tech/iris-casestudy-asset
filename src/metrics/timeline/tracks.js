import { EASE_FADE as F, EASE_IN_OUT as IO, EASE_MOVE as M, stepEnd as STEP } from './easing.js'

/**
 * Keyframes transcribed from Figma — "Flower metrics animation" (node 70:22623),
 * frame "Iris · Metric motion" (40:1797). One loop is 19.15s.
 *
 * Each key is [percent, value, ease?]. The ease applies to the segment that
 * starts at that key (CSS animation-timing-function semantics); no ease = linear.
 */
export const LOOP_SECONDS = 19.15

/**
 * Playback is slower than the Figma prototype for a calmer, more elegant pace.
 * All keyframes stay in Figma time; the controller and exporter scale real time.
 */
export const PLAYBACK_RATE = 0.6
// Local slow-downs (the bloom) and the real loop length live in timewarp.js

/** Figma frame the overlay is authored in (CSS px). */
export const FRAME = { width: 768, height: 1024 }

const RING_TRAVEL_Y = -748.791

/** Grow/shrink keys shared by a ring's size, border and translate. */
const ringGrowKeys = (a, b, c, d, lo, hi) => [
  [0, lo],
  [a, lo, M],
  [b, hi],
  [c, hi, M],
  [d, lo],
  [100, lo]
]

/**
 * A word and its small ring: 1 = sharp, 0 = blurred away. All three show while
 * the flower rests; from then on only the active one stays. The others blur out
 * as the carousel moves off them and blur back in when it is their turn.
 */
const FOCUS_ON = [
  [0, 1],
  [34.4, 1, F],
  [39.4, 0],
  [93.4, 0, F],
  [98.9, 1],
  [100, 1]
]

const BLOOM_ON = [
  [0, 1],
  [5.8, 1, F],
  [10.9, 0],
  [32.4, 0, F],
  [37.1, 1],
  [63.4, 1, F],
  [68.4, 0],
  [93.8, 0, F],
  [99.3, 1],
  [100, 1]
]

const COLOR_ON = [
  [0, 1],
  [6.1, 1, F],
  [11.2, 0],
  [61.6, 0, F],
  [66.3, 1],
  [100, 1]
]

export const TRACKS = {
  /** Metric rings · carousel (44:168) — also drives the labels' translateX. */
  carouselX: [
    [0, 0],
    [5.483, 0, M],
    [10.141, 210],
    [34.099, 210, M],
    [38.966, 0],
    [63.123, 0, M],
    [68, -210],
    [93.144, -210, M],
    [98.418, 0],
    [100, 0]
  ],

  // Rings (40:1800 / 40:1799 / 40:1798): 20px → 766px window outline.
  focusRingSize: ringGrowKeys(8.407, 14.58, 30.757, 35.248, 20, 766),
  focusRingBorder: ringGrowKeys(8.407, 14.58, 30.757, 35.248, 0.5, 1.65),
  focusRingTx: ringGrowKeys(8.407, 14.58, 30.757, 35.248, 0, -373),
  focusRingTy: ringGrowKeys(8.407, 14.58, 30.757, 35.248, 0, RING_TRAVEL_Y),
  focusOn: FOCUS_ON,

  bloomRingSize: ringGrowKeys(37.107, 43.556, 59.535, 64.282, 20, 766),
  bloomRingBorder: ringGrowKeys(37.107, 43.556, 59.535, 64.282, 0.5, 1.65),
  bloomRingTx: ringGrowKeys(37.107, 43.556, 59.535, 64.282, 0, -373),
  bloomRingTy: ringGrowKeys(37.107, 43.556, 59.535, 64.282, 0, RING_TRAVEL_Y),
  bloomOn: BLOOM_ON,

  colorRingSize: ringGrowKeys(66.36, 73.034, 90.397, 94.517, 20, 766),
  colorRingBorder: ringGrowKeys(66.36, 73.034, 90.397, 94.517, 0.5, 1.65),
  colorRingTx: ringGrowKeys(66.36, 73.034, 90.397, 94.517, 0, -373),
  colorRingTy: ringGrowKeys(66.36, 73.034, 90.397, 94.517, 0, RING_TRAVEL_Y),
  colorOn: COLOR_ON,

  /** Slider · Focus and Blossm (43:239). */
  sliderOpacity: [
    [0, 0],
    [11.546, 0, F],
    [15.77, 1],
    [30.183, 1, F],
    [32.601, 0],
    [40.606, 0, F],
    [44.648, 1],
    [58.956, 1, F],
    [61.619, 0],
    [100, 0]
  ],
  sliderTrackScale: [
    [0, 0.72],
    [11.546, 0.72, M],
    [15.77, 1],
    [30.183, 1, M],
    [32.601, 0.92, STEP],
    [40.606, 0.72, M],
    [44.648, 1],
    [100, 1]
  ],
  /** Progress width in px of a 578px track (thumb x = width - 112). */
  sliderProgress: [
    [0, 112],
    [21.149, 112, IO],
    [27.326, 407, IO],
    [29.838, 352],
    [33.06, 352, STEP],
    [33.634, 112],
    [50.026, 112, IO],
    [56.533, 465, IO],
    [58.517, 437],
    [100, 437]
  ],

  /** Slider · Color (43:285) — light/dark toggle. */
  toggleOpacity: [
    [0, 0],
    [70.407, 0, F],
    [74.674, 1],
    [89.713, 1, F],
    [92.162, 0],
    [100, 0]
  ],
  toggleTrackScale: [
    [0, 0.75],
    [70.407, 0.75, M],
    [74.674, 1],
    [100, 1]
  ],
  /** Thumb travel 0 (LIGHT) → 50px (DARK). */
  toggleThumb: [
    [0, 0],
    [80.052, 0, IO],
    [85.99, 50],
    [100, 50]
  ]
}

/**
 * When the camera glides into (`in`) and out of (`out`) each mode's own framing,
 * in percent. The shots themselves are in scene/shots.js. Neighbours overlap, so
 * the camera moves from one to the next in a single glide instead of returning to
 * the wide shot. Focus is the closest one, so the ways in and out of it take the
 * longest. Color eases out across the loop seam.
 */
export const SHOT_TIMING = {
  focus: { in: [2.6, 19], out: [29.6, 45.5] },
  bloom: { in: [29.6, 45.5], out: [58.6, 71.5] },
  color: { in: [59.4, 74.6], out: [89.2, 102.6] }
}

/** Slider geometry in frame px, and the opacity of the track ahead of the knob. */
export const SLIDER = { left: 95, centerY: 512, width: 578, track: 0.24 }

/**
 * Light / dark toggle (after 162:1488): a 20px knob in a frosted pill, nothing
 * else. `width` is how far the knob travels; the pill is centred on that.
 */
export const TOGGLE = {
  trackLeft: 359,
  width: 50,
  knob: 20,
  pill: { width: 83.77, height: 39.26 },
  lightLeft: 209,
  darkLeft: 513,
  labelCapTop: 507,
  /** Opacity of the word that isn't selected. */
  dim: 0.4,
  /** How milky the container is on the Light and on the Dark flower. */
  veil: { light: 0.42, dark: 0.13 }
}
/** Rings rest at `top`; a growing ring travels `travelY` up to the window. */
export const RING = { top: 877.79, size: 20, travelY: RING_TRAVEL_Y }
export const LABEL = { capTop: 945.17, size: 17 }
export const WINDOW = { centerX: 384, centerY: 512, radius: 383 }

/**
 * Metric segments. `entry` = carousel starts moving to it, `hold` = where the
 * playhead parks when the visitor picks it (window open, just before fade-out).
 */
export const SEGMENTS = [
  { id: 'focus', label: 'FOCUS', offset: -210, entry: 5.483, hold: 28.7 },
  { id: 'bloom', label: 'BLOOM', offset: 0, entry: 34.099, hold: 57.45 },
  { id: 'color', label: 'COLOR', offset: 210, entry: 63.123, hold: 88.2 }
]

export const pctToSeconds = (pct) => (pct / 100) * LOOP_SECONDS
