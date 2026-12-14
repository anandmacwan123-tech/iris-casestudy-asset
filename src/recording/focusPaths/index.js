import { applyPullFocus, pullFocusMeta } from './pullFocus.js'
import { applyStaticFocus, staticFocusMeta } from './static.js'

/** @typedef {{ id: string, label: string, apply: (state: object, seconds: number) => void }} FocusPresetDef */

/** @type {Record<string, FocusPresetDef>} */
export const FOCUS_PRESETS = {
  [staticFocusMeta.id]: {
    ...staticFocusMeta,
    apply: (state) => applyStaticFocus(state)
  },
  [pullFocusMeta.id]: {
    ...pullFocusMeta,
    apply: (state, seconds) => applyPullFocus(state, seconds)
  }
}

export function listFocusPresetIds() {
  return Object.keys(FOCUS_PRESETS)
}

export function listFocusPresetOptions() {
  return Object.fromEntries(Object.values(FOCUS_PRESETS).map((p) => [p.label, p.id]))
}

export function getFocusPreset(id) {
  return FOCUS_PRESETS[id] ?? null
}

export function applyFocusPreset(state, preset, seconds) {
  if (!preset) return
  preset.apply(state, seconds)
}
