/** Mutable values driven by anime timelines — read every frame when orchestrated. */
export function createOrchestrationState(initial = {}) {
  return {
    animTime: 5,
    breezeStrength: 0.01,
    breezeSpeed: 1,
    focusEnabled: true,
    focusCircle: 0.61,
    focusCenterY: 0.5,
    focusFeather: 0.33,
    focusBlur: 1.72,
    cameraPosition: [0, 0, 9],
    cameraTarget: [0, 0, 0],
    cameraFov: 45,
    ...initial
  }
}
