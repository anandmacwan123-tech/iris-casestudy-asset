/** Linear — no easing. */
export function easeLinear(t) {
  return t
}

/** Sine ease in-out — matches anime.js `inOutSine`. */
export function easeInOutSine(t) {
  return -(Math.cos(Math.PI * t) - 1) / 2
}

/** Cubic ease in-out — matches anime.js `inOutCubic`. */
export function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

/** Circular ease in-out — matches anime.js `inOutCirc`. */
export function easeInOutCirc(t) {
  return t < 0.5
    ? (1 - Math.sqrt(1 - (2 * t) ** 2)) / 2
    : (Math.sqrt(1 - (-2 * t + 2) ** 2) + 1) / 2
}

export function lerp(a, b, t) {
  return a + (b - a) * t
}

export function lerpVec3(from, to, t) {
  return [lerp(from[0], to[0], t), lerp(from[1], to[1], t), lerp(from[2], to[2], t)]
}

function lerpAngle(a, b, t) {
  let delta = b - a
  while (delta > Math.PI) delta -= 2 * Math.PI
  while (delta < -Math.PI) delta += 2 * Math.PI
  return a + delta * t
}

function cartesianToSpherical([x, y, z]) {
  const radius = Math.hypot(x, y, z)
  if (radius < 1e-8) return { radius: 0, theta: 0, phi: 0 }
  return {
    radius,
    theta: Math.atan2(x, z),
    phi: Math.acos(Math.max(-1, Math.min(1, y / radius)))
  }
}

function sphericalToCartesian({ radius, theta, phi }) {
  const sinPhi = Math.sin(phi)
  return [radius * sinPhi * Math.sin(theta), radius * Math.cos(phi), radius * sinPhi * Math.cos(theta)]
}

/** Orbit-style camera blend — arc around target instead of a linear xyz cut. */
export function lerpCameraPose(from, to, t) {
  const target = lerpVec3(from.target, to.target, t)

  const fromRel = [
    from.position[0] - from.target[0],
    from.position[1] - from.target[1],
    from.position[2] - from.target[2]
  ]
  const toRel = [
    to.position[0] - to.target[0],
    to.position[1] - to.target[1],
    to.position[2] - to.target[2]
  ]

  const a = cartesianToSpherical(fromRel)
  const b = cartesianToSpherical(toRel)
  const rel = sphericalToCartesian({
    radius: lerp(a.radius, b.radius, t),
    theta: lerpAngle(a.theta, b.theta, t),
    phi: lerp(a.phi, b.phi, t)
  })

  return {
    position: [target[0] + rel[0], target[1] + rel[1], target[2] + rel[2]],
    target,
    fov: lerp(from.fov, to.fov, t)
  }
}

/** Write pose arrays onto orchestration state in place. */
export function writeCameraPose(state, pose) {
  state.cameraPosition[0] = pose.position[0]
  state.cameraPosition[1] = pose.position[1]
  state.cameraPosition[2] = pose.position[2]
  state.cameraTarget[0] = pose.target[0]
  state.cameraTarget[1] = pose.target[1]
  state.cameraTarget[2] = pose.target[2]
  state.cameraFov = pose.fov
}

/** Normalise path time — clamp to duration, apply ease, return 0–1. */
export function pathProgress(seconds, duration, ease = easeInOutCirc) {
  if (duration <= 0) return 1
  return ease(Math.min(Math.max(seconds, 0), duration) / duration)
}
