import { buildTestBreatheTimeline, testBreatheMeta } from './testBreathe.js'
import { buildCloseOpenTimeline, closeOpenMeta } from './closeOpen.js'
import { buildOpenOscillateTimeline, openOscillateMeta } from './openOscillate.js'
import { buildBreezeTimeline, breezeMeta } from './breeze.js'

/** @typedef {{ id: string, label: string, duration: number, defaultCameraPath?: string, scenePreset?: string, loop?: boolean, build: (state: object) => import('animejs').Timeline }} AnimationPresetDef */

/** @type {Record<string, AnimationPresetDef>} */
export const ANIMATION_PRESETS = {
  'test-breathe': {
    ...testBreatheMeta,
    build: buildTestBreatheTimeline
  },
  'close-open': {
    ...closeOpenMeta,
    build: buildCloseOpenTimeline
  },
  'open-oscillate': {
    ...openOscillateMeta,
    build: buildOpenOscillateTimeline
  },
  breeze: {
    ...breezeMeta,
    build: buildBreezeTimeline
  }
}

export function listAnimationPresetIds() {
  return Object.keys(ANIMATION_PRESETS)
}

export function getAnimationPreset(id) {
  return ANIMATION_PRESETS[id] ?? null
}
