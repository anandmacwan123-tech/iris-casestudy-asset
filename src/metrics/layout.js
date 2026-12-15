import { FRAME } from './timeline/tracks.js'

/**
 * How the 768 × 1024 Figma composition sits inside a frame of any aspect ratio.
 *
 * The composition is contain-fitted and centred, so nothing from the design is
 * ever cropped; the extra space shows more of the flower. Inside it:
 *  - the window circle, slider and toggle stay centred,
 *  - the rings and labels stay anchored to the bottom edge (`bottom` Figma px
 *    below their Figma position), and a growing ring travels that much further
 *    up to reach the window.
 *
 * All values are in the frame's own pixels except `bottom`, which is in Figma
 * px (the overlay draws in Figma px after `scale` / `ox` / `oy`).
 */
export function layoutFor(width, height) {
  const scale = Math.min(width / FRAME.width, height / FRAME.height)
  const ox = (width - FRAME.width * scale) / 2
  const oy = (height - FRAME.height * scale) / 2
  return {
    width,
    height,
    scale,
    ox,
    oy,
    /** Extra room below the composition, in Figma px. */
    bottom: oy / scale,
    /** Composition height in frame px (blur radii are relative to this). */
    compHeight: FRAME.height * scale
  }
}

/** Frame px → Figma px (pointer hits). */
export function toComposition(layout, x, y) {
  return { x: (x - layout.ox) / layout.scale, y: (y - layout.oy) / layout.scale }
}

/**
 * Vertical field of view that keeps the Figma framing fully visible: wider than
 * 3:4 just shows more at the sides; taller widens the lens so the same width fits.
 */
export function containFov(fovDeg, aspect) {
  const figmaAspect = FRAME.width / FRAME.height
  if (!(aspect > 0) || aspect >= figmaAspect) return fovDeg
  const half = (fovDeg * Math.PI) / 360
  return (Math.atan((Math.tan(half) * figmaAspect) / aspect) * 360) / Math.PI
}
