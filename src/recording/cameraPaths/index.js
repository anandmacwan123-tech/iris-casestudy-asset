import { CAMERA_PRESETS } from '../cameraPresets.js'
import { applyClosePan, closePanMeta } from './closePan.js'
import { applyMacro, macroMeta } from './macro.js'
import { applyReverseMacro, reverseMacroMeta } from './reverseMacro.js'
import { applySwingBehind, swingBehindMeta } from './swingBehind.js'
import { applyTopPullback, topPullbackMeta } from './topPullback.js'

/** @typedef {{ id: string, label: string, kind: 'static', position: [number,number,number], target: [number,number,number], fov: number }} StaticCameraPath */
/** @typedef {{ id: string, label: string, kind: 'animated', duration: number, apply: (state: object, seconds: number) => void }} AnimatedCameraPath */
/** @typedef {StaticCameraPath | AnimatedCameraPath} CameraPathDef */

/** @type {Record<string, CameraPathDef>} */
export const CAMERA_PATHS = {}

for (const preset of Object.values(CAMERA_PRESETS)) {
  CAMERA_PATHS[preset.id] = { kind: 'static', ...preset }
}

CAMERA_PATHS[closePanMeta.id] = {
  ...closePanMeta,
  apply: applyClosePan
}

CAMERA_PATHS[topPullbackMeta.id] = {
  ...topPullbackMeta,
  apply: applyTopPullback
}

CAMERA_PATHS[swingBehindMeta.id] = {
  ...swingBehindMeta,
  apply: applySwingBehind
}

CAMERA_PATHS[macroMeta.id] = {
  ...macroMeta,
  apply: applyMacro
}

CAMERA_PATHS[reverseMacroMeta.id] = {
  ...reverseMacroMeta,
  apply: applyReverseMacro
}

export function listCameraPathIds() {
  return Object.keys(CAMERA_PATHS)
}

export function listCameraPathOptions() {
  return Object.fromEntries(Object.values(CAMERA_PATHS).map((p) => [p.label, p.id]))
}

export function getCameraPath(id) {
  return CAMERA_PATHS[id] ?? null
}

export function applyCameraPath(state, path, seconds) {
  if (!path) return
  if (path.kind === 'static') {
    state.cameraPosition = [...path.position]
    state.cameraTarget = [...path.target]
    state.cameraFov = path.fov
    return
  }
  path.apply(state, seconds)
}
