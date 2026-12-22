import { LOOP_DURATION } from '../timeline/timewarp.js'
import { clamp01, lerp } from '../timeline/easing.js'
import { sliderTravel } from '../timeline/evaluate.js'
import { AMBIENT } from './config.js'

/**
 * The four framings of the flower, and why they are the way they are.
 *
 * Shared rules: one subject and one line of movement per shot. The control always
 * sits on something calm. The camera never circles the flower; it leans in, steps
 * back and leans in again, always within about 50° of the same side.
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
 * `veins` and `relief` are the texture of the petals: drawn veins, and the soft
 * unevenness of the surface. `sheen` is the strength of the lights in the Dark look.
 *
 * `life` is how much the flower sways, flutters and breathes: less in a close-up,
 * where every movement is magnified.
 */
export const SHOTS = {
  /**
   * The start: the flower comes in from the left and one petal sweeps across the frame,
   * with quiet space above it. The leaves lead down to the words.
   */
  rest: {
    from: { target: [-0.7, 0.35, -0.6], azimuth: 46.9, elevation: 19.2, distance: 4.5, fov: 58 },
    aperture: 0,
    veins: 0.3,
    relief: 0.2,
    sheen: 1,
    life: 1
  },
  /**
   * FOCUS needs something near, something far and room in between. Petals fill the
   * left, one tall leaf stands far behind on the right, the slider crosses the gap.
   * The focus finds the upright petal first, then the heart, then the leaf, while the
   * camera eases round so that the leaf steps in from the edge.
   */
  focus: {
    from: { target: [0.745, 0.99, 1.036], azimuth: 46, elevation: 11, distance: 2.5, fov: 48 },
    to: { target: [0.796, 0.978, 1.099], azimuth: 35, elevation: 8, distance: 2.42, fov: 48 },
    drift: [0.36, 0.72],
    aperture: 92,
    /** The slider racks focus from `near` to `far`. */
    near: [0.94, 1.4, 1.66],
    far: [-1.4, 0.5, -2.2],
    veins: 0.45,
    relief: 0.2,
    sheen: 1,
    life: 0.6
  },
  /**
   * BLOOM is the one moment to see the flower whole: straight on, centred on its
   * stem like a botanical plate. Petals swing out further than they come to rest, so the
   * camera leaves them that room and only moves in as they settle: always inside the lens.
   */
  bloom: {
    from: { target: [0.64, 0.79, 1.23], azimuth: 30, elevation: 9, distance: 12.6, fov: 30 },
    to: { target: [0.435, 0.94, 1.343], azimuth: 30, elevation: 9, distance: 10.3, fov: 30 },
    push: [0.65, 1],
    aperture: 0,
    veins: 0.4,
    relief: 0.2,
    sheen: 1,
    life: 0.8
  },
  /**
   * COLOR is about surface: a single petal sweeping from the heart across the whole
   * lens, close enough for its folds and veins to carry the light and the dark.
   */
  color: {
    from: { target: [0.505, 1.074, 0.929], azimuth: 72, elevation: 33, distance: 1.3, fov: 42 },
    to: { target: [0.568, 1.081, 0.953], azimuth: 63, elevation: 30, distance: 1.24, fov: 42 },
    drift: [0.28, 0.78],
    aperture: 50,
    focusOn: [0.8, 1.24, 1.03],
    veins: 0.35,
    relief: 0.35,
    sheen: 0.74,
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
 *   focus: number, veins: number, relief: number, sheen: number, life: number }}
 */
export function cameraPose(s, ambient) {
  const weights = { focus: s.focusShot, bloom: s.bloomShot, color: s.colorShot }
  const busy = weights.focus + weights.bloom + weights.color
  weights.rest = Math.max(0, 1 - busy)
  const total = busy + weights.rest

  const target = [0, 0, 0]
  const look = { aperture: 0, veins: 0, relief: 0, sheen: 0, life: 0 }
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
