/**
 * What the flower is made of and how it is lit. All colors are linear light, before
 * the grade (LUT); a hex color is converted. The values come from the original lab
 * ("Light" and "Dark" presets), so the flower looks the way it does there.
 */

/**
 * The glass: every petal, leaf and stem is one thick, slightly frosted sheet. It bends
 * what is behind it, and splits it into color, because blue bends more than red.
 */
export const PETAL_GLASS = {
  ior: 1.174,
  /** Blue bends this much more than red, as a share of the index. */
  dispersion: 0.26,
  /** World units the light travels inside, for red and for blue. */
  thickness: [0.32, 0.508],
  /** How much the surface softens what it reflects (0–1). */
  roughness: 0.2,
  /** How far what is seen through it scatters, as a share of the frame. */
  frost: 0.0017,
  /**
   * Petals that touch mirror each other again and again: that is where the deep blue
   * and the pastel pools come from. `keep` is the share of light left after each
   * bounce. Sheets further apart than `mirror` (world units, fading from the first to
   * the second) only see what is behind them, as real glass does.
   */
  keep: 0.965,
  mirror: [0.8, 2]
}

/** The two color modes of one and the same flower. */
export const LOOKS = {
  /** Pale panes that turn ultramarine where petals meet. */
  light: {
    /** The space behind the flower, bottom and top. */
    ground: [0.462, 0.592, 0.712],
    groundTop: [0.51, 0.63, 0.755],
    /** What one sheet lets through. */
    tint: [0.66, 0.67, 1],
    /** Its own glow: full at the edges, `body` where the glass faces us. */
    rim: { color: '#060541', power: 1.65, strength: 1.47, body: 0 }
  },
  /** Deep blue satin, with pools of lavender, rose and sky blue where petals meet. */
  dark: {
    ground: [0.0135, 0.0065, 0.0145],
    groundTop: [0.0135, 0.0065, 0.0145],
    tint: [1, 0.956, 0.474],
    rim: { color: '#0036ff', power: 0.5, strength: 0.93, body: 0.08 }
  }
}

/**
 * The sky the glass reflects: a blue dome and one low, soft sun. It is the original's
 * photo of a clear sky, without the thin orange horizon that left copper streaks.
 */
export const SKY = {
  below: [0.05, 0.08, 0.19],
  above: [0.09, 0.17, 0.46],
  /** The brightest blue, a little above the horizon. */
  haze: { color: [0.11, 0.18, 0.4], height: 0.3, spread: 0.42 },
  sun: {
    from: [0.62, 0.42, 0.66],
    /** A wide glow and a brighter middle. Higher `focus` = smaller. */
    glow: { color: [2.3, 1.7, 2.1], focus: 2.5 },
    core: { color: [2.8, 2.45, 2.1], focus: 25 }
  }
}
