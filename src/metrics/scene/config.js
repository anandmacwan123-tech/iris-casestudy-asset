/**
 * Tunables for the case-study animation. Everything the timeline maps onto the
 * 3D flower lives here so it can be adjusted without touching the renderer.
 * Camera framings are in shots.js, colors in looks.js.
 */

export const MODEL = {
  scale: 8,
  y: -3.4,
  rotationY: Math.PI / 4,
  /** Subdivision levels that round the low-poly petals: as seen, and as seen through other petals. */
  smoothing: 2,
  captureSmoothing: 1
}

/**
 * Moments of the GLB's own bloom (seconds) the flower glides through, bud → open,
 * spaced so that it moves at one calm pace (bloomClip.js).
 */
export const BLOOM_POSES = [3.35, 3.53, 3.75, 3.88, 3.99, 4.1, 5]

/**
 * Depth of field, a thin-lens camera. How shallow it is (`aperture`) and what it
 * focuses on belong to each shot (shots.js); these are the shared limits, as
 * blur radii in px of a 1024px-tall frame.
 */
export const LENS = {
  /** Blur radius still read as sharp — the in-focus zone. */
  sharpPx: 0.6,
  /** Largest blur, for things almost touching the lens. */
  maxPx: 36
}

/** The lab's resting focus portal: sharp centre, soft edges (RECORD_LOOK). */
export const REST_PORTAL = { circle: 0.66, centerY: 0.5, feather: 0.4, blurLevel: 1.8 }

/**
 * Blur pyramid: level n ≈ a blur of radius 1.5·(2ⁿ − 1) px at a 1024px-tall
 * frame (3 ≈ 10px, 4 ≈ 22px, 5 ≈ 46px). Radii scale with the output height, so a
 * 4K export blurs exactly like the 1024px preview.
 */
// `levels` is fixed at 5 by the composite shader.
export const BLUR = { referenceHeight: 1024, levels: 5, offset: 1.45 }

/** Everything outside the circle. */
export const WINDOW_LOOK = {
  /** Crisp edge: anti-aliasing width in plate pixels. */
  edgePx: 1.25,
  /** Blur level outside the circle once fully open (see BLUR); grows in as it opens. */
  outsideBlurLevel: 4.4
}

/**
 * Liquid glass, measured from Figma's own render of the mockup (162:1493 and
 * 162:1488: refraction 1, depth 100, dispersion 1). The middle of the glass is
 * clear; within `band` px of the rim the image is pulled inwards by up to `bend`
 * px, which folds it back on itself. Sizes are Figma px at full size.
 */
export const GLASS = {
  lens: { band: 56, bend: 78 },
  /** Toggle container: smaller, and frosted (Figma frost 5 ≈ blur level 2). */
  pill: { band: 14, bend: 11, frostLevel: 2 },
  /** On a small, growing ring the band takes up to this much of the radius: a bead of glass. */
  maxBandOfRadius: 0.6,
  /**
   * Dispersion: red bends this much more than green, blue this much less. Wider
   * than Figma's own 1.14 / 0.87, so the color split still shows on a moving flower.
   */
  red: 1.26,
  blue: 0.76,
  /** Light on the rim: angle it comes from (deg, 0 = right, 90 = down) and brightness. */
  light: { angle: 232, spread: 58, strength: 0.52 }
}

/** The toggle's container opens a little as it fades in, together with its track. */
export const pillGrowth = (s) => 0.86 + (0.14 * (s.toggleTrackScale - 0.75)) / 0.25

/** Loop-periodic ambient motion (whole cycles per ~50s loop → seamless video loops). */
export const AMBIENT = {
  /** Times the light circles the flower per loop: it keeps the glass colors gliding. */
  lightTurns: 1,
  /** The whole flower leaning in a breeze (radians, from the foot of the stem). */
  breezeStrength: 0.018,
  /** Each petal flexing on its own beat (radians at the tip). */
  flutter: { angle: 0.05, cycles: 5 },
  /** The open flower breathing: how far it closes (of a full bloom), cycles per loop. */
  breath: { depth: 0.06, cycles: 4 },
  /** Camera float in degrees. */
  float: { azimuth: 1.6, elevation: 1 }
}

/**
 * `fboScale` sizes the refraction captures against the frame, `samples` is the
 * glass's refraction samples per pixel. The captures are only seen through rough
 * glass and the clean-up filter, so more of either costs time without showing.
 */
export const QUALITY = {
  live: { dpr: [1, 1.5], fboScale: 0.6, samples: 4, msaa: 4, maxPixels: 1.7e6, bokehTaps: 110, autoResolution: true },
  export: { dpr: 1, fboScale: 0.75, samples: 6, msaa: 4, maxPixels: Infinity, bokehTaps: 240 }
}
