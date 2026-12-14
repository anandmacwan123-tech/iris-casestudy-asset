import { easeInOutCubic, lerpCameraPose, pathProgress, writeCameraPose } from './easing.js'

const FROM = {
  position: [2.4558, 1.3201, 4.3341],
  target: [0.6762, 1.123, 2.0379],
  fov: 45
}

const TO = {
  position: [0.5245, 0.7473, -0.8456],
  target: [0.6762, 1.123, 2.0379],
  fov: 45
}

export const swingBehindMeta = {
  id: 'swing-behind',
  label: 'Swing behind',
  kind: 'animated',
  duration: 15
}

export function applySwingBehind(state, seconds) {
  const u = pathProgress(seconds, swingBehindMeta.duration, easeInOutCubic)
  writeCameraPose(state, lerpCameraPose(FROM, TO, u))
}
