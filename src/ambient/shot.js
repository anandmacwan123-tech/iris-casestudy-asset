/**
 * The ambient loop: nothing but the flower, in its Dark look, in moving air.
 *
 * Why this view: one petal reaches out of the glowing heart and arches over the empty dark
 * like a single brush stroke. The heart sits a third in from the left, the petal fills the
 * upper right, and below it stays quiet. So the eye follows the arc and comes to rest. The
 * other petals only come in from the edge, the stem leads out at the bottom, and the leaves
 * are left away. A long lens, from just below the heart, flattens the flower into clear lines.
 */

/** Seconds. Everything below repeats a whole number of times in it. */
export const LOOP = 20

export const SHOT = {
  /** An orbit, as in metrics/scene/shots.js, framed for 16:9. */
  target: [0.64, 1.18, 0.709],
  azimuth: 76,
  elevation: -1,
  distance: 5.05,
  fov: 21,
  aspect: 16 / 9,
  /**
   * The camera hardly moves: one slow, closed drift per loop. It swings by this many degrees
   * and comes closer by this share, a quarter of a loop apart, so it never stops or turns back.
   */
  drift: { azimuth: 1.8, elevation: 0.6, closer: 0.024 },
  /**
   * Depth of field: blur in px (of a 1024px-tall frame) per dioptre. The long petal is the one
   * crisp line of the picture; the heart glows softly behind it, and what is near melts away.
   */
  aperture: 600,
  focusOn: [1, 1.5, 0.6],
  /** Light comes from behind, on the left, and sways (degrees), so its shine glides over the petals. */
  sun: { from: [-0.6, 0.42, 0.675], sway: 13 }
}

/** Parts of the model this shot leaves away. */
export const LEFT_AWAY = /^GreenLeaves/

/**
 * The air (airflow.js). It blows across the picture from the left, slightly away from us.
 * Every puff: [when (s), how strong, rises over (s), fades over (s)].
 */
export const AIR = {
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
