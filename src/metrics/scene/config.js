/**
 * Tunables for the case-study animation. Everything the timeline maps onto the
 * 3D flower lives here so it can be adjusted without touching the renderer.
 * Camera framings are in shots.js, colors in looks.js.
 */

export const MODEL = {
  scale: 8,
  y: -3.4,
  rotationY: Math.PI / 4,
  /** Subdivision levels that round the low-poly model. The petals are seen from very close. */
  smoothing: { petals: 3, rest: 2 },
  /** World units the parts at the heart sit further back, so they don't poke through the petals. */
  tuck: { FlowerYellow: 0.03, Trunk: 0.02 }
}

/**
 * Moments of the GLB's own bloom (seconds) the flower glides through, bud → open,
 * spaced so that it moves at one calm pace (bloomClip.js).
 */
export const BLOOM_POSES = [3.35, 3.53, 3.75, 3.88, 3.99, 4.1, 5]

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
 * Liquid glass, for the lens and for the toggle's container. Clear in the middle;
 * within `band` px of the rim the image is stretched towards it, by up to `bend` px.
 * `bend` stays well under a third of `band`: any more and the glass would smear the
 * petals, then fold them back on themselves. Sizes are Figma px at full size.
 */
export const GLASS = {
  lens: { band: 84, bend: 20 },
  /** Smaller, and frosted (Figma frost 5 ≈ blur level 2). */
  pill: { band: 19, bend: 5, frostLevel: 2.4 },
  /** On a small, growing ring the band takes up to this much of the radius: a bead of glass. */
  maxBandOfRadius: 0.8,
  /** Dispersion: red bends this much more than green, blue this much less. */
  red: 1.45,
  blue: 0.55
}

/** The toggle's container opens a little as it fades in, together with its track. */
export const pillGrowth = (s) => 0.86 + (0.14 * (s.toggleTrackScale - 0.75)) / 0.25

/** Loop-periodic ambient motion (whole cycles per ~50s loop → seamless video loops). */
export const AMBIENT = {
  /** The sun sways by this angle (radians), so its shine keeps gliding over the petals. */
  light: { angle: 0.2, cycles: 2 },
  /** The whole flower leaning in a breeze (radians, from the foot of the stem). */
  breezeStrength: 0.018,
  /** Each petal flexing on its own beat (radians at the tip). */
  flutter: { angle: 0.045, cycles: 5 },
  /** The open flower breathing: how far it closes (of a full bloom), cycles per loop. */
  breath: { depth: 0.06, cycles: 4 },
  /** Camera float in degrees. */
  float: { azimuth: 1.6, elevation: 1 }
}

/**
 * `msaa` = samples per pixel along petal edges; `detail` = texels per side of the picture
 * each petal has of what is behind it; `maxPixels` caps what live playback renders.
 */
export const QUALITY = {
  live: { dpr: [1, 2], msaa: 4, detail: 512, maxPixels: 2.2e6, autoResolution: true },
  export: { dpr: 1, msaa: 4, detail: 512, maxPixels: Infinity }
}
