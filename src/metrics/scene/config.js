/**
 * Tunables for the case-study animation. Everything the timeline maps onto the
 * 3D flower lives here so it can be adjusted without touching the renderer.
 */

/** GLB clip — usable 0–5s (closed ≈ 0, open ≈ 5), same as the lab. */
export const IRIS_ANIM_DURATION = 5

export const MODEL = { scale: 8, y: -3.4, rotationY: Math.PI / 4 }

/** Camera poses: rest matches the Figma frame; Bloom pulls the flower to centre stage. */
export const CAMERA = {
  rest: { position: [2.4, 1.83, 2.3], target: [-0.7, 0.35, -0.6], fov: 58 },
  bloom: { position: [3.3, 2.6, 4.1], target: [0.4, 1.25, 1.4], fov: 45 }
}

/**
 * Bloom: animTime = mix(rest, bloomCurve(sliderFrac), bloomWeight).
 * Slider fractions run 112/578 (start) → 465/578 (peak) → 437/578 (settle).
 */
export const BLOOM = {
  rest: 5,
  bud: 3.35,
  open: 5,
  sliderFrom: 112 / 578,
  sliderTo: 465 / 578
}

/**
 * Focus: the slider pulls a real depth-of-field focus plane through the flower,
 * from the nearest petal (slider left) to the far stem (slider right).
 * Values are fractions of the flower's depth span seen from the camera.
 */
/** World-space bounds of the open flower (GLB at t=5, after MODEL transform). */
export const FLOWER_BOUNDS = {
  min: { x: -1.55, y: -3.4, z: -0.7 },
  max: { x: 1.62, y: 2.55, z: 2.9 }
}

export const FOCUS = {
  nearFrac: 0.2,
  farFrac: 0.62,
  /** Half-width of the in-focus band, as a fraction of the flower's depth span. */
  rangeFrac: 0.13
}

/** The lab's resting focus portal: sharp centre, soft edges (RECORD_LOOK). */
export const REST_PORTAL = { circle: 0.66, centerY: 0.5, feather: 0.4, amount: 0.6 }

/** Blur plate strength (lab's 0–3 "blur amount"). */
export const BLUR_AMOUNT = 1.7

/** Magnifying-glass window. */
export const WINDOW_LOOK = {
  /** Crisp edge: anti-aliasing width in plate pixels (sits under the ring stroke). */
  edgePx: 1.25,
  /** Blur outside the window once fully open (0–1 of the blur plate); fades in as it opens. */
  outsideBlur: 0.95
}

/** Loop-periodic ambient motion (integer cycles per loop → seamless video loops). */
export const AMBIENT = {
  envSwing: 0.3,
  breezeStrength: 0.01
}

export const QUALITY = {
  live: { dpr: [1, 1.5], fboScale: 0.6, samples: 2, maxPixels: 1.7e6 },
  export: { dpr: 1, fboScale: 1, samples: 6, maxPixels: Infinity }
}
