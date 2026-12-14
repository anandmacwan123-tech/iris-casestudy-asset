import { easeInOutCubic, lerpCameraPose, pathProgress, writeCameraPose } from './easing.js'

const FROM = {
  position: [0.8696, 2.993, 2.7381],
  target: [0.1014, -0.3632, 0.3861],
  fov: 45
}

const TO = {
  position: [1.0446, 3.7573, 3.2737],
  target: [0.1014, -0.3632, 0.3861],
  fov: 45
}

export const topPullbackMeta = {
  id: 'top-pullback',
  label: 'Top pullback',
  kind: 'animated',
  duration: 15
}

export function applyTopPullback(state, seconds) {
  const u = pathProgress(seconds, topPullbackMeta.duration, easeInOutCubic)
  writeCameraPose(state, lerpCameraPose(FROM, TO, u))
}
