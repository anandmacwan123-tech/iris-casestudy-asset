import { LOOP_DURATION } from '../timeline/timewarp.js'
import { clamp01, lerp } from '../timeline/easing.js'
import { sliderTravel } from '../timeline/evaluate.js'
import { AMBIENT } from './config.js'

/**
 * The four framings of the flower, and why they are the way they are.
 *
 * Shared rules: one subject and one line of movement per shot. The control always
 * sits on something calm. The camera never circles the flower; it leans in, steps
 * back and leans in again, always within about 50° of the same side. Only FOCUS dips
 * just below the flower, which makes it a view of its own.
 *
 * Each framing is an orbit around a point:
 *
 *   target     what the camera looks at (world units; the open flower's heart is
 *              around [0.48, 0.92, 1.33], petals span roughly ±1.5 around it)
 *   azimuth    degrees around the flower (0 = +z, 90 = +x)
 *   elevation  degrees above the horizon
 *   distance   camera to target
 *   fov        vertical field of view on a 3:4 frame
 *
 * A mode has two poses and moves slowly from one to the other during `drift` (parts
 * of its time on screen, 0–1), together with its control. Bloom's follows the slider,
 * and comes closer only during `push`.
 *
 * `aperture` is the depth of field: blur radius per dioptre of defocus (1 / distance),
 * in px of a 1024px-tall frame; 0 = everything sharp. The lens focuses on world
 * points, so focus holds while the camera moves.
 *
 * `life` is how much the flower sways, flutters and breathes: less in a close-up,
 * where every movement is magnified.
 */
export const SHOTS = {
  /**
   * The start, close to the design: the flower comes in from the left, so its overlapping
   * petals, where the glass glows in lavender and sky blue, fill the upper left. One petal
   * sweeps out to the right with quiet space above it; the leaves lead down to the words.
   */
  rest: {
    from: { target: [-1.01, 0.35, -0.27], azimuth: 46.9, elevation: 19.2, distance: 4.5, fov: 58 },
    aperture: 0,
    life: 1
  },
  /**
   * FOCUS looks up from just below, along the one petal that reaches for the camera. It
   * crosses the lens like a wave: close by on the left, the heart further back on the right.
   * So the focus glides along it together with the knob, from the petal's colorful edge to
   * the heart, briefly past it to the far petals, and back. The camera slides along until
   * the heart stands above the knob. Below the slider there is only quiet ground, with the
   * stem and the tips of the leaves.
   *
   * The last angle is a fine one: 2° higher, a petal behind peeks out as a hard edge in the
   * blur; lower, the petals next to the heart line up into slivers.
   */
  focus: {
    from: { target: [0.341, 0.737, 1.498], azimuth: 61, elevation: -9.5, distance: 1.66, fov: 57 },
    to: { target: [0.397, 0.714, 1.427], azimuth: 64.5, elevation: -8, distance: 1.55, fov: 58 },
    drift: [0.355, 0.672],
    aperture: 58,
    /** The slider racks focus from `near` to `far`; where it settles, the heart is sharp. */
    near: [1.13, 0.59, 1.94],
    far: [-2.1, 1.15, 0.2],
    life: 0.5
  },
  /**
   * BLOOM is the one moment to see the flower whole: straight on, centred on its
   * stem like a botanical plate. Petals swing out further than they come to rest, so the
   * camera leaves them that room and only moves in as they settle: always in the clear
   * middle of the lens, never in its curved edge.
   */
  bloom: {
    from: { target: [0.64, 0.79, 1.23], azimuth: 30, elevation: 9, distance: 13.2, fov: 30 },
    to: { target: [0.435, 0.94, 1.343], azimuth: 30, elevation: 9, distance: 10.6, fov: 30 },
    push: [0.66, 1],
    aperture: 0,
    life: 0.8
  },
  /**
   * COLOR is about surface: a single petal sweeping from the heart across the whole
   * lens, close enough for its folds to carry the light and the dark. The heart, where
   * the glass turns colorful, stays below the toggle.
   */
  color: {
    from: { target: [0.505, 1.074, 0.929], azimuth: 72, elevation: 33, distance: 1.3, fov: 42 },
    to: { target: [0.568, 1.081, 0.953], azimuth: 63, elevation: 30, distance: 1.24, fov: 42 },
    drift: [0.28, 0.78],
    aperture: 50,
    focusOn: [0.8, 1.24, 1.03],
    life: 0.35
  }
}

const RAD = Math.PI / 180
const smooth = (u) => u * u * (3 - 2 * u)
/** Eased 0 → 1 while u goes from `start` to `end`. */
const during = (u, [start, end] = [0, 1]) => smooth(clamp01((u - start) / (end - start)))

/** Distance to a world point along the view axis (what a lens focuses on). */
function focalDistance(point, position, forward) {
  return Math.max(
    0.2,
    (point[0] - position[0]) * forward[0] + (point[1] - position[1]) * forward[1] + (point[2] - position[2]) * forward[2]
  )
}

/**
 * Camera for one state: a weighted blend of the shots, their drift, and a slow
 * float on top. Orbits blend in angle and distance, so the camera swings around
 * the flower in an arc rather than cutting through it.
 *
 * @returns {{ position: number[], target: number[], distance: number, fov: number, aperture: number,
 *   focus: number, life: number }}
 */
export function cameraPose(s, ambient) {
  const weights = { focus: s.focusShot, bloom: s.bloomShot, color: s.colorShot }
  const busy = weights.focus + weights.bloom + weights.color
  weights.rest = Math.max(0, 1 - busy)
  const total = busy + weights.rest

  const target = [0, 0, 0]
  const look = { aperture: 0, life: 0 }
  let azimuth = 0
  let elevation = 0
  let logDistance = 0
  let fov = 0
  for (const id in weights) {
    const w = weights[id] / total
    if (w <= 0) continue
    const { from, to = from, ...shot } = SHOTS[id]
    const through = id === 'bloom' ? sliderTravel(s.bloomAnimFrac) : (s[`${id}Through`] ?? 0)
    const k = during(through, shot.drift)
    for (let i = 0; i < 3; i++) target[i] += w * lerp(from.target[i], to.target[i], k)
    azimuth += w * lerp(from.azimuth, to.azimuth, k)
    elevation += w * lerp(from.elevation, to.elevation, k)
    logDistance += w * Math.log(lerp(from.distance, to.distance, shot.push ? during(through, shot.push) : k))
    fov += w * lerp(from.fov, to.fov, k)
    for (const key in look) look[key] += w * shot[key]
  }

  // A slow float, whole cycles per loop, so even a parked camera breathes
  const phase = (2 * Math.PI * ambient) / LOOP_DURATION
  const f = AMBIENT.float
  azimuth += f.azimuth * (Math.sin(phase * 3) + 0.35 * Math.sin(phase * 5 + 1.1))
  elevation += f.elevation * Math.sin(phase * 4 + 0.6)

  const distance = Math.exp(logDistance)
  const ce = Math.cos(elevation * RAD)
  const back = [ce * Math.sin(azimuth * RAD), Math.sin(elevation * RAD), ce * Math.cos(azimuth * RAD)]
  const position = [0, 1, 2].map((i) => target[i] + back[i] * distance)
  const forward = back.map((v) => -v)

  // Focal plane, in dioptres (1 / distance) like a focus ring: finer up close
  let dioptres = 0
  let lensWeight = 0
  for (const id in weights) {
    const { aperture, near, far, focusOn } = SHOTS[id]
    const w = weights[id] * aperture
    if (w <= 0) continue
    let d
    if (id === 'focus') {
      const u = Math.min(1, Math.max(-0.2, sliderTravel(s.focusLensFrac)))
      d = 1 / lerp(1 / focalDistance(near, position, forward), 1 / focalDistance(far, position, forward), u)
    } else {
      d = focalDistance(focusOn, position, forward)
    }
    dioptres += w / Math.max(0.2, d)
    lensWeight += w
  }
  const focus = lensWeight > 0 ? lensWeight / dioptres : distance

  return { position, target, distance, fov, focus, ...look }
}
