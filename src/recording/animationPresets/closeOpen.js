import { createTimeline } from 'animejs/timeline'

/** Close camera — open 3.5→4.5, then soft hold pulse 4.5→5→4.7 with breathe sway. */
export const closeOpenMeta = {
  id: 'close-open',
  label: 'Close open',
  duration: 15,
  defaultCameraPath: 'close',
  scenePreset: 'Light',
  loop: false,
  initial: {
    animTime: 3.5
  }
}

export function buildCloseOpenTimeline(state) {
  const tl = createTimeline({
    autoplay: false,
    loop: false,
    defaults: { ease: 'inOutSine' }
  })

  // Phase 1 — iris open 3.5 → 4.5 over 5s
  tl.add(
    state,
    {
      animTime: [3.5, 4.5],
      duration: 5000,
      ease: 'inOutCubic'
    },
    0
  )

  // Phase 2 — soft pulse up to 5, settle to 4.7 (10s total)
  tl.add(
    state,
    {
      animTime: [4.5, 5],
      duration: 5000,
      ease: 'inOutSine'
    },
    5000
  )

  tl.add(
    state,
    {
      animTime: [5, 4.7],
      duration: 5000,
      ease: 'inOutSine'
    },
    10000
  )

  // Breathe sway — parallel for full shot
  tl.add(
    state,
    {
      breezeStrength: [0.007, 0.016],
      duration: 3100,
      alternate: true,
      loop: true
    },
    0
  )

  tl.add(
    state,
    {
      breezeSpeed: [0.85, 1.15],
      duration: 4700,
      alternate: true,
      loop: true
    },
    0
  )

  return tl
}
