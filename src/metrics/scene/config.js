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
  open: 4.7,
  sliderFrom: 112 / 578,
  sliderTo: 465 / 578,
  /**
   * The GLB does most of its unfolding between ~3.8s and ~4.2s. Spend more of the
   * slider there (0 = linear) so the petals open at an even, unhurried pace.
   */
  evenness: 0.6
}

/**
 * Focus: a thin-lens camera. The slider racks the focal plane from the nearest
 * petals (left) to the far leaves (right); everything else blurs in proportion
 * to its circle of confusion, |d − focus| / d, like a real lens.
 * Distances are camera-space units for the resting camera (the flower's visible
 * geometry spans ≈ 1.3–4.7, most of it 1.8–3.9).
 */
export const FOCUS = {
  /** Focal distance at slider start (112/578) and at slider peak (465/578). */
  nearDist: 1.8,
  farDist: 3.9,
  /**
   * Aperture, as the blur radius (px of a 1024px-tall frame) of something at
   * infinity. Bigger = shallower depth of field.
   */
  maxBlurPx: 20,
  /** Blur radius (px) still read as sharp — the in-focus zone. */
  sharpPx: 0.6
}

/** The lab's resting focus portal: sharp centre, soft edges (RECORD_LOOK). */
export const REST_PORTAL = { circle: 0.66, centerY: 0.5, feather: 0.4, blurLevel: 1.8 }

/**
 * Blur pyramid: level n ≈ a Kawase blur of radius ~1.5·2ⁿ px at a 1024px-tall
 * frame. Radii scale with the output height, so a 4K export blurs exactly like
 * the 1024px preview.
 */
// `levels` is fixed at 4 by the composite shader.
export const BLUR = { referenceHeight: 1024, levels: 4, offset: 1.45, levelRadiusPx: 1.5 }

/** Magnifying-glass window. */
export const WINDOW_LOOK = {
  /** Crisp edge: anti-aliasing width in plate pixels (sits under the ring stroke). */
  edgePx: 1.25,
  /** Blur level outside the window once fully open (see BLUR); grows in as it opens. */
  outsideBlurLevel: 3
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
