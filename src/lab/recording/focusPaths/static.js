import { RECORD_LOOK } from '../recordSettings.js'

export const staticFocusMeta = {
  id: 'static',
  label: 'Static'
}

/** Fixed record look — circle 0.5, blur 1.7, centre at mid-frame (viewport Y). */
export function applyStaticFocus(state) {
  state.focusEnabled = true
  state.focusCircle = RECORD_LOOK.focusCircle
  state.focusBlur = RECORD_LOOK.focusBlur
  state.focusCenterY = 1 - RECORD_LOOK.focusCenterY
}
