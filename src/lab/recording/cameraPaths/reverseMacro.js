import { easeLinear, lerpCameraPose, pathProgress, writeCameraPose } from './easing.js'

const FROM = {
  position: [1.0037, -0.9584, -0.5385],
  target: [0.4973, 0.3531, 0.884],
  fov: 45
}

const TO = {
  position: [-0.2523, -1.4228, 0.3505],
  target: [0.4973, 0.3531, 0.884],
  fov: 45
}

export const reverseMacroMeta = {
  id: 'reverse-macro',
  label: 'Reverse macro',
  kind: 'animated',
  duration: 15
}

export function applyReverseMacro(state, seconds) {
  const u = pathProgress(seconds, reverseMacroMeta.duration, easeLinear)
  writeCameraPose(state, lerpCameraPose(FROM, TO, u))
}
