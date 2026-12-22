import { LOOP_DURATION } from '../timeline/timewarp.js'
import { clamp01, lerp } from '../timeline/easing.js'
import { sliderTravel } from '../timeline/evaluate.js'
import { AMBIENT } from './config.js'

/**
 * The four framings of the flower. Each is an orbit around a point:
 *
 *   target     what the camera looks at (world units; the open flower's heart is
 *              around [0.48, 0.92, 1.33], petals span roughly ±1.5 around it)
 *   azimuth    degrees around the flower (0 = +z, 90 = +x)
 *   elevation  degrees above the horizon
 *   distance   camera to target
 *   fov        vertical field of view on a 3:4 frame
 *
 * A mode has two poses and moves slowly from one to the other for as long as it
 * is on screen, so nothing ever stands still.
 *
 * `aperture` is the depth of field: blur radius per dioptre of defocus (1 / distance),
 * in px of a 1024px-tall frame; 0 = everything sharp. The lens focuses on world
 * points, so focus holds while the camera moves.
 *
 * `veins` is how pronounced the petals' veins are (0 = smooth glass); `spectrum`
 * is how much further than usual the glass splits light into colors.
 */
export const SHOTS = {
  /** The whole flower, as in the Figma frame. */
  rest: {
    from: { target: [-0.7, 0.35, -0.6], azimuth: 46.9, elevation: 19.2, distance: 4.5, fov: 58 },
    aperture: 0
  },
  /** Close-up between the petals: one right at the lens, the heart, then stem and leaves far behind. */
  focus: {
    from: { target: [0.35, 0.7, 1.3], azimuth: 8, elevation: 13, distance: 1.95, fov: 58 },
    to: { target: [0.35, 0.7, 1.3], azimuth: 20, elevation: 2, distance: 1.85, fov: 58 },
    aperture: 34,
    /** The slider racks focus from `near` to `far`. */
    near: [0.9, 0.5, 2.25],
    far: [0.1, -1.1, 0]
  },
  /** Petals centre stage: the closed bud on its stem, then the open flower around one upright petal. */
  bloom: {
    from: { target: [0.7, 1.4, 1.4], azimuth: 30, elevation: 26, distance: 2.9, fov: 45 },
    to: { target: [0.42, 1.05, 1.48], azimuth: 53, elevation: 31, distance: 3.3, fov: 45 },
    aperture: 36,
    focusOn: [1, 1.74, 1.9],
    veins: 0.05
  },
  /** Macro across the petals: folds, veins and light, hardly any background. */
  color: {
    from: { target: [0.76, 1.5, 1.56], azimuth: 81, elevation: 9, distance: 1.52, fov: 40 },
    to: { target: [0.62, 1.52, 1.48], azimuth: 98, elevation: 2, distance: 1.58, fov: 40 },
    aperture: 16,
    focusOn: [0.95, 1.5, 1.7],
    veins: 0.16,
    spectrum: 0.22
  }
}

const MODES = ['focus', 'bloom', 'color']
const RAD = Math.PI / 180
const smooth = (u) => u * u * (3 - 2 * u)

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
 * @returns {{ position: number[], target: number[], fov: number, aperture: number, focus: number, veins: number, spectrum: number }}
 */
export function cameraPose(s, ambient) {
  const weights = { focus: s.focusShot, bloom: s.bloomShot, color: s.colorShot }
  const busy = weights.focus + weights.bloom + weights.color
  weights.rest = Math.max(0, 1 - busy)
  const total = busy + weights.rest

  const target = [0, 0, 0]
  let azimuth = 0
  let elevation = 0
  let logDistance = 0
  let fov = 0
  let aperture = 0
  let veins = 0
  let spectrum = 0
  for (const id in weights) {
    const w = weights[id] / total
    if (w <= 0) continue
    const { from, to = from, ...shot } = SHOTS[id]
    // Bloom follows the petals as they open; the others drift with time
    const k = id === 'bloom' ? smooth(clamp01(sliderTravel(s.bloomAnimFrac))) : (s[`${id}Through`] ?? 0)
    for (let i = 0; i < 3; i++) target[i] += w * lerp(from.target[i], to.target[i], k)
    azimuth += w * lerp(from.azimuth, to.azimuth, k)
    elevation += w * lerp(from.elevation, to.elevation, k)
    logDistance += w * Math.log(lerp(from.distance, to.distance, k))
    fov += w * lerp(from.fov, to.fov, k)
    aperture += w * shot.aperture
    veins += w * (shot.veins ?? 0)
    spectrum += w * (shot.spectrum ?? 0)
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
  for (const id of MODES) {
    const w = weights[id] * SHOTS[id].aperture
    if (w <= 0) continue
    let d
    if (id === 'focus') {
      const { near, far } = SHOTS.focus
      const u = Math.min(1.15, Math.max(-0.15, sliderTravel(s.focusLensFrac)))
      d = 1 / lerp(1 / focalDistance(near, position, forward), 1 / focalDistance(far, position, forward), u)
    } else {
      d = focalDistance(SHOTS[id].focusOn, position, forward)
    }
    dioptres += w / Math.max(0.2, d)
    lensWeight += w
  }

  const focus = lensWeight > 0 ? lensWeight / dioptres : distance
  return { position, target, fov, aperture, focus, veins, spectrum }
}
