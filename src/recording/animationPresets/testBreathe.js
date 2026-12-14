import { createTimeline } from 'animejs/timeline'

/** First orchestration preset — parallel oscillations for export testing. */
export const testBreatheMeta = {
  id: 'test-breathe',
  label: 'Test breathe',
  duration: 15,
  defaultCameraPath: 'hero',
  scenePreset: 'Light',
  loop: true
}

export function buildTestBreatheTimeline(state) {
  const open = state.animTime

  const tl = createTimeline({
    autoplay: false,
    loop: true,
    defaults: { ease: 'inOutSine' }
  })

  // Parallel layers — different periods feel organic
  tl.add(
    state,
    {
      animTime: [open - 0.4, open + 0.12],
      duration: 5200,
      alternate: true,
      loop: true
    },
    0
  )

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

  tl.add(
    state,
    {
      focusBlur: [1.35, 2.05],
      duration: 7300,
      alternate: true,
      loop: true
    },
    0
  )

  tl.add(
    state,
    {
      focusCircle: [0.54, 0.67],
      duration: 6100,
      alternate: true,
      loop: true
    },
    400
  )

  tl.add(
    state,
    {
      focusFeather: [0.28, 0.38],
      duration: 5400,
      alternate: true,
      loop: true
    },
    200
  )

  return tl
}
