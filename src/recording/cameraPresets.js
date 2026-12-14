const modules = import.meta.glob('../camera-presets/*.json', { eager: true })

/** @type {Record<string, CameraPreset>} */
export const CAMERA_PRESETS = {}

for (const [path, mod] of Object.entries(modules)) {
  const preset = mod.default ?? mod
  if (preset?.id) CAMERA_PRESETS[preset.id] = preset
}

/** @typedef {{ id: string, label: string, position: [number,number,number], target: [number,number,number], fov: number }} CameraPreset */

export function listCameraPresetIds() {
  return Object.keys(CAMERA_PRESETS)
}

export function getCameraPreset(id) {
  return CAMERA_PRESETS[id] ?? null
}

/** Apply preset arrays onto orchestration state (does not mutate preset). */
export function applyCameraPresetToState(state, preset) {
  if (!preset) return
  state.cameraPosition = [...preset.position]
  state.cameraTarget = [...preset.target]
  state.cameraFov = preset.fov
}

export function serializeCameraFromThree(camera, controlsTarget) {
  return {
    id: 'custom',
    label: 'Custom',
    position: camera.position.toArray().map((v) => +v.toFixed(4)),
    target: controlsTarget.toArray().map((v) => +v.toFixed(4)),
    fov: +camera.fov.toFixed(2)
  }
}
