import { createTimeline } from 'animejs/timeline'

const OPEN_A = 4.2
const OPEN_B = 5
const LEG_MS = 7500

/** Stronger, slower sway — iris 4.2 → 5 → 4.2. */
export const breezeMeta = {
  id: 'breeze',
  label: 'Breeze',
  duration: 15,
  defaultCameraPath: 'macro',
  scenePreset: 'Light',
  loop: true,
  initial: {
    animTime: OPEN_A,
    breezeStrength: 0.13,
    breezeSpeed: 0.35
  }
}

export function buildBreezeTimeline(state) {
  const tl = createTimeline({
    autoplay: false,
    loop: true,
    defaults: { ease: 'inOutSine' }
  })

  tl.add(
    state,
    {
      animTime: [OPEN_A, OPEN_B],
      duration: LEG_MS,
      ease: 'inOutSine'
    },
    0
  )

  tl.add(
    state,
    {
      animTime: [OPEN_B, OPEN_A],
      duration: LEG_MS,
      ease: 'inOutSine'
    },
    LEG_MS
  )

  return tl
}
