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

const windowKeys = (lo, hi) => [
  [0, lo],
  [16.188, lo, F],
  [20.366, hi],
  [28.721, hi, F],
  [30.757, lo],
  [45.065, lo, F],
  [49.295, hi],
  [57.493, hi, F],
  [59.53, lo],
  [75.091, lo, F],
  [79.321, hi],
  [88.251, hi, F],
  [90.287, lo],
  [100, lo]
]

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

const labelScaleKeys = (a, b, c, d, lo, hi) => ringGrowKeys(a, b, c, d, lo, hi)

const OPACITY_FOCUS = [
  [0, 1],
  [34.099, 1, F],
  [38.966, 0.22],
  [63.123, 0.22, F],
  [68, 0.66],
  [93.144, 0.66, F],
  [98.418, 1],
  [100, 1]
]

const OPACITY_BLOOM = [
  [0, 1],
  [5.483, 1, F],
  [10.141, 0.66],
  [34.099, 0.66, F],
  [38.966, 1],
  [63.123, 1, F],
  [68, 0.66],
  [93.144, 0.66, F],
  [98.418, 1],
  [100, 1]
]

const OPACITY_COLOUR = [
  [0, 1],
  [5.483, 1, F],
  [10.141, 0.66],
  [34.099, 0.66, F],
  [38.966, 0.22],
  [63.123, 0.22, F],
  [68, 1],
  [100, 1]
]

export const TRACKS = {
  /** Window · background blur (44:91) + Window · inverted flower (44:92). */
  windowOpacity: windowKeys(0, 1),
  windowScale: windowKeys(0.985, 1),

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
  focusOpacity: OPACITY_FOCUS,

  bloomRingSize: ringGrowKeys(37.107, 43.556, 59.535, 64.282, 20, 766),
  bloomRingBorder: ringGrowKeys(37.107, 43.556, 59.535, 64.282, 0.5, 1.65),
  bloomRingTx: ringGrowKeys(37.107, 43.556, 59.535, 64.282, 0, -373),
  bloomRingTy: ringGrowKeys(37.107, 43.556, 59.535, 64.282, 0, RING_TRAVEL_Y),
  bloomOpacity: OPACITY_BLOOM,

  colourRingSize: ringGrowKeys(66.36, 73.034, 90.397, 94.517, 20, 766),
  colourRingBorder: ringGrowKeys(66.36, 73.034, 90.397, 94.517, 0.5, 1.65),
  colourRingTx: ringGrowKeys(66.36, 73.034, 90.397, 94.517, 0, -373),
  colourRingTy: ringGrowKeys(66.36, 73.034, 90.397, 94.517, 0, RING_TRAVEL_Y),
  colourOpacity: OPACITY_COLOUR,

  // Labels (40:1803 FOCUS / 40:1801 BLOOM / 40:1802 COLOUR): 17px → 34px.
  focusLabelScale: labelScaleKeys(8.95, 15.123, 30.757, 35.248, 1, 2),
  focusLabelTy: labelScaleKeys(8.95, 15.123, 30.757, 35.248, 0, 2.333),
  bloomLabelScale: labelScaleKeys(37.65, 44.099, 59.535, 64.282, 1, 2),
  bloomLabelTy: labelScaleKeys(37.65, 44.099, 59.535, 64.282, 0, 2.333),
  colourLabelScale: labelScaleKeys(66.909, 73.582, 90.397, 94.517, 1, 2),
  colourLabelTy: labelScaleKeys(66.909, 73.582, 90.397, 94.517, 0, 2.333),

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

  /** Slider · Colour (43:285) — light/dark toggle. */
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
  ],
  toggleLightOpacity: [
    [0, 1, STEP],
    [83.018, 0.5],
    [100, 0.5]
  ],
  toggleDarkOpacity: [
    [0, 0.5, STEP],
    [83.018, 1],
    [100, 1]
  ]
}

/** Slider geometry in frame px. */
export const SLIDER = { left: 95, centerY: 512, width: 578, thumbOffset: 112 }
export const TOGGLE = { trackLeft: 359, width: 50, lightLeft: 209, darkLeft: 513, labelCapTop: 507 }
/** Rings rest at `top`; a growing ring travels `travelY` up to the window. */
export const RING = { top: 877.79, size: 20, travelY: RING_TRAVEL_Y }
export const LABEL = { capTop: 945.17, size: 17 }
export const WINDOW = { centerX: 384, centerY: 512, radius: 383 }

/** Slider fractions (progress / track width) at the Figma rest + end keys. */
export const SLIDER_FRAC_START = 112 / 578

/**
 * Metric segments. `entry` = carousel starts moving to it, `hold` = where the
 * playhead parks when the visitor picks it (window open, just before fade-out).
 */
export const SEGMENTS = [
  { id: 'focus', label: 'FOCUS', offset: -210, entry: 5.483, hold: 28.7 },
  { id: 'bloom', label: 'BLOOM', offset: 0, entry: 34.099, hold: 57.45 },
  { id: 'colour', label: 'COLOUR', offset: 210, entry: 63.123, hold: 88.2 }
]

export const pctToSeconds = (pct) => (pct / 100) * LOOP_SECONDS
