/**
 * CSS-style cubic-bezier easing (same maths browsers use for animation-timing-function).
 * Returns a function t∈[0,1] → eased progress.
 */
export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by

  const sampleX = (t) => ((ax * t + bx) * t + cx) * t
  const sampleY = (t) => ((ay * t + by) * t + cy) * t
  const sampleDX = (t) => (3 * ax * t + 2 * bx) * t + cx

  const solveX = (x) => {
    // Newton–Raphson, then bisection fallback
    let t = x
    for (let i = 0; i < 8; i++) {
      const err = sampleX(t) - x
      if (Math.abs(err) < 1e-6) return t
      const d = sampleDX(t)
      if (Math.abs(d) < 1e-6) break
      t -= err / d
    }
    let lo = 0
    let hi = 1
    t = x
    for (let i = 0; i < 32; i++) {
      const v = sampleX(t)
      if (Math.abs(v - x) < 1e-6) return t
      if (x > v) lo = t
      else hi = t
      t = (lo + hi) / 2
    }
    return t
  }

  return (x) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    return sampleY(solveX(x))
  }
}

export const linear = (t) => t
/** Hold the start value for the whole segment, jump at its end (CSS `step-end`). */
export const stepEnd = (t) => (t >= 1 ? 1 : 0)

/** Figma motion curves (from the "Flower metrics animation" frame). */
export const EASE_FADE = cubicBezier(0.42, 0, 0.43, 1)
export const EASE_MOVE = cubicBezier(0.45, 0, 0.46, 1)
export const EASE_IN_OUT = cubicBezier(0.42, 0, 0.58, 1)

export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** Clamped, with zero velocity and acceleration at both ends — for camera moves. */
export const smootherstep = (x) => {
  const t = clamp01(x)
  return t * t * t * (t * (t * 6 - 15) + 10)
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function lerp(a, b, t) {
  return a + (b - a) * t
}
