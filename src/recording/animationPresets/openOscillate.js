import { createTimeline } from 'animejs/timeline'

const OPEN_MIN = 3.82
const OPEN_MAX = 4.2
const LEG_MS = 7500

/** Gentle iris breathe — 3.82 ↔ 4.2, 7.5s each way. */
export const openOscillateMeta = {
  id: 'open-oscillate',
  label: 'Open oscillate',
  duration: 15,
  defaultCameraPath: 'top-pullback',
  scenePreset: 'Light',
  loop: true,
  initial: {
    animTime: OPEN_MIN
  }
}

export function buildOpenOscillateTimeline(state) {
  const tl = createTimeline({
    autoplay: false,
    loop: true,
    defaults: { ease: 'inOutSine' }
  })

  tl.add(
    state,
    {
      animTime: [OPEN_MIN, OPEN_MAX],
      duration: LEG_MS,
      ease: 'inOutSine'
    },
    0
  )

  tl.add(
    state,
    {
      animTime: [OPEN_MAX, OPEN_MIN],
      duration: LEG_MS,
      ease: 'inOutSine'
    },
    LEG_MS
  )

  return tl
}
