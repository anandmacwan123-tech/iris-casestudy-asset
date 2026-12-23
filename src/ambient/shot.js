/**
 * The ambient loops: nothing but the flower, in its Dark look, in moving air.
 *
 * In both, the camera follows a closed path, once per loop: `path` says where it is while
 * `phase` runs from 0 to 2π, as an orbit around `target` (degrees, degrees, world units).
 * It focuses on `focusOn`, or so much `nearer` than that.
 */

const RAD = Math.PI / 180

/**
 * /ambient: one petal reaches out of the glowing heart and arches over the empty dark like a
 * single brush stroke. The heart sits a third in from the left, the petal fills the upper right,
 * and below it stays quiet. So the eye follows the arc and comes to rest. The other petals only
 * come in from the edge, and the stem leads out at the bottom. A long lens, from just below the
 * heart, flattens the flower into clear lines.
 */
const petal = {
  /** Seconds; a multiple of AIR.loop. */
  loop: 20,
  target: [0.64, 1.18, 0.709],
  fov: 21,
  aspect: 16 / 9,
  /** The camera hardly moves: it swings and comes closer a quarter of a loop apart, so it never stops or turns back. */
  path: (phase) => ({
    azimuth: 76 + 1.8 * Math.sin(phase),
    elevation: -1 + 0.6 * Math.sin(phase + 1.9),
    distance: 5.05 * (1 + 0.024 * Math.cos(phase))
  }),
  /**
   * Depth of field: blur in px (of a 1024px-tall frame) per dioptre. The long petal is the one
   * crisp line of the picture; the heart glows softly behind it, and what is near melts away.
   */
  aperture: 600,
  focusOn: [1, 1.5, 0.6],
  /** Light comes from behind, on the left, and sways (degrees), so its shine glides over the petals. */
  sun: { from: [-0.6, 0.42, 0.675], sway: 13 },
  /** Pictures through the lens that make up one frame (glassRenderer.js). */
  lens: { live: 12, film: 24 }
}

/**
 * /ambient/circle: the whole flower in the middle of the frame, and the camera goes around it.
 *
 * It turns around the middle of the petals, not of the heart, because that keeps the flower in
 * the center from every side, with some air around it. The circle is tilted a little: at 150° a
 * petal points straight at us, and from below it the heart shows underneath. On the other side we
 * are just high enough to look into the open flower, but not down through the gaps in it.
 */
const LOWEST = 150
const circle = {
  /** Twice as long as the other one: the whole flower turns, so it has to go slowly (9° per second). */
  loop: 40,
  target: [0.44, 1.18, 1.33],
  fov: 27.8,
  aspect: 16 / 9,
  path: (phase) => {
    const azimuth = 205 + phase / RAD
    // Around 340° petals stand before the heart: there the focus comes forward to their edges
    const covered = (1 + Math.cos((azimuth - 340) * RAD)) / 2
    return { azimuth, elevation: -1 - 8 * Math.cos((azimuth - LOWEST) * RAD), distance: 6.6, nearer: 0.42 * covered ** 4.5 }
  },
  /** As shallow as a macro lens: the heart is crisp, and whatever passes through its distance; the rest melts. */
  aperture: 4200,
  shallow: true,
  focusOn: [0.46, 0.92, 1.3],
  /** The light goes around with the camera, so the petals glow from behind on every side. (`from`: for a camera at 0°) */
  sun: { from: [-0.528, 0.391, -0.754], sway: 13, withCamera: true },
  /** Those at full size. For whatever is soft, there are four times as many small ones. */
  lens: { live: 12, film: 64 }
}

export const SHOTS = { petal, circle }

/** Parts of the model that are left away. */
export const LEFT_AWAY = /^GreenLeaves/

/**
 * The air (airflow.js). It blows across the first picture from the left, slightly away from us.
 * Every puff: [when (s), how strong, rises over (s), fades over (s)].
 */
export const AIR = {
  /** Seconds. All of it repeats a whole number of times in them. */
  loop: 20,
  towards: [-0.13, 0, -0.99],
  /** World units per second: slow enough to see a puff pass from petal to petal. */
  speed: 0.62,
  push: [
    [1.5, 1, 0.9, 1.6],
    [6.7, 0.55, 0.8, 1.3],
    [10.8, 0.85, 1, 1.7],
    [16.7, 0.65, 0.9, 1.4]
  ],
  aside: [
    [3.4, 0.8, 1, 1.6],
    [8.9, -0.7, 1.1, 1.5],
    [13.2, 0.75, 1, 1.7],
    [18.4, -0.6, 1, 1.3]
  ],
  lift: [
    [0.4, 0.6, 0.9, 1.3],
    [5, 0.95, 1, 1.6],
    [9.6, -0.6, 1, 1.4],
    [12.9, 0.7, 0.9, 1.5],
    [17.3, -0.55, 1, 1.3]
  ],
  /** How far everything gives way (degrees per joint): petals at root, middle and tip. */
  give: { stem: 0.2, petal: [0.92, 1.45, 3.2], edge: 2.4 }
}
