import { easeInOutCubic, lerp } from '../cameraPaths/easing.js'
import { RECORD_LOOK } from '../recordSettings.js'

const LEG_S = 5
/** Viewport Y from top (0 = top edge, 1 = bottom edge) at full pull. */
const PULLED_VIEWPORT_Y = 0.75

export const pullFocusMeta = {
  id: 'pull-focus',
  label: 'Pull focus'
}

function pullFocusMix(seconds) {
  const cycle = seconds % (LEG_S * 2)
  const linear = cycle < LEG_S ? cycle / LEG_S : (LEG_S * 2 - cycle) / LEG_S
  return easeInOutCubic(linear)
}

/** Viewport Y measured from top → WebGL UV Y (origin bottom). */
function viewportYToUv(yFromTop) {
  return 1 - yFromTop
}

/** Oscillate focus — 5s each way, inOutCubic. Center drifts down; blur/circle held for now. */
export function applyPullFocus(state, seconds) {
  const u = pullFocusMix(seconds)
  const baseViewportY = RECORD_LOOK.focusCenterY
  const viewportY = lerp(baseViewportY, PULLED_VIEWPORT_Y, u)

  state.focusEnabled = true
  state.focusCircle = RECORD_LOOK.focusCircle
  state.focusBlur = RECORD_LOOK.focusBlur
  state.focusCenterY = viewportYToUv(viewportY)
}
