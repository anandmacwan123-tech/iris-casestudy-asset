import { easeInOutCubic, lerpCameraPose, pathProgress, writeCameraPose } from './easing.js'

const FROM = {
  position: [2.2831, 1.6964, 3.3427],
  target: [0, 0, 0],
  fov: 45
}

const TO = {
  position: [-0.2339, 2.7069, 3.447],
  target: [0, 0, 0],
  fov: 45
}

export const closePanMeta = {
  id: 'close-pan',
  label: 'Close pan',
  kind: 'animated',
  duration: 15
}

/** Gentle orbit-style drift — own 15s timeline, independent of export duration. */
export function applyClosePan(state, seconds) {
  const u = pathProgress(seconds, closePanMeta.duration, easeInOutCubic)
  writeCameraPose(state, lerpCameraPose(FROM, TO, u))
}
