/**
 * The two color modes of one and the same flower. Everything here is linear light,
 * before the grade (LUT) that both share; directions are as seen by the camera.
 *
 * Light = dyed silk on a light table. One sheet is pale; where petals overlap, their
 *         dye adds up to ultramarine. The control never sits on anything darker.
 * Dark  = the same silk at night: its own blue, and two broad, soft studio lights.
 */
export const LOOKS = {
  light: {
    /** The paper behind the flower, bottom and top. */
    ground: [0.462, 0.592, 0.712],
    groundTop: [0.51, 0.63, 0.755],
    /** What one sheet takes out of red, green and blue; and the rose heart. */
    dye: [1.5, 1.55, 0.12],
    heart: [0.25, 1.5, 0.35],
    /** Depth of the dye facing us, how much deeper edge-on, and how late that sets in. */
    depth: [0.4, 1.4, 2.2],
    /** However many petals overlap, they never get deeper than this. */
    limit: 3.2,
    /** Splits the light at folds into rose and cyan: how far, and in which direction. */
    dispersion: 0.3,
    dispersionAxis: [-0.55, 0.835, 0]
  },
  dark: {
    ground: [0.0135, 0.0065, 0.0145],
    /** The silk's own color, then its strength facing us, edge-on, and how late that sets in. */
    blue: [0.06, 0.09, 1],
    body: [0.16, 0.42, 1.2],
    /** Rose light from the upper left, cooler light from the right. Higher `focus` = smaller sheen. */
    key: { color: [0.42, 0.22, 0.3], focus: 4, from: [-0.5, 0.75, 0.45] },
    fill: { color: [0, 0.12, 0.45], focus: 3, from: [0.7, 0.1, 0.7] },
    /** The light comes from above: what is left of it down at the first height, full from the second. */
    dusk: [0.4, -2.6, 1],
    /** How solid one sheet is. */
    cover: 1.6
  }
}
