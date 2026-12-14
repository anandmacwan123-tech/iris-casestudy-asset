import { easeLinear, lerpCameraPose, pathProgress, writeCameraPose } from './easing.js'

const FROM = {
  position: [-0.8331, 1.5018, 2.1685],
  target: [0, 0, 0],
  fov: 45
}

const TO = {
  position: [1.0134, 0.8082, 2.4437],
  target: [0, 0, 0],
  fov: 45
}

export const macroMeta = {
  id: 'macro',
  label: 'Macro',
  kind: 'animated',
  duration: 15
}

export function applyMacro(state, seconds) {
  const u = pathProgress(seconds, macroMeta.duration, easeLinear)
  writeCameraPose(state, lerpCameraPose(FROM, TO, u))
}
