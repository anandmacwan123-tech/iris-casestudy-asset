/** Base landscape resolutions — portrait swaps width/height. */
export const RECORD_RESOLUTIONS = {
  '1080p': { id: '1080p', label: '1080p', width: 1920, height: 1080 },
  '1440p': { id: '1440p', label: '1440p', width: 2560, height: 1440 },
  '4k': { id: '4k', label: '4K', width: 3840, height: 2160 }
}

export const DEFAULT_RECORD_RESOLUTION = '1080p'
export const DEFAULT_RECORD_ORIENTATION = 'landscape'

/** @typedef {'landscape' | 'portrait'} RecordOrientation */

/**
 * Resolve active render buffer size.
 * @param {string} resolutionId
 * @param {RecordOrientation} orientation
 */
export function resolveRecordOutput(resolutionId = DEFAULT_RECORD_RESOLUTION, orientation = DEFAULT_RECORD_ORIENTATION) {
  const base = RECORD_RESOLUTIONS[resolutionId] ?? RECORD_RESOLUTIONS[DEFAULT_RECORD_RESOLUTION]
  const portrait = orientation === 'portrait'
  const width = portrait ? base.height : base.width
  const height = portrait ? base.width : base.height
  return {
    id: `${base.id}-${orientation}`,
    resolutionId: base.id,
    orientation,
    width,
    height,
    label: portrait ? `${base.label} portrait · ${width}×${height}` : `${base.label} · ${width}×${height}`
  }
}

/** Default output (1080p landscape) — prefer `resolveRecordOutput` / context `recordOutput`. */
export const RECORD_OUTPUT = resolveRecordOutput()

/** Max-quality buffers for capture — overrides leva performance + output sliders. */
export const RECORD_QUALITY = {
  renderSize: 'Native',
  fboScale: 1.5,
  samples: 20,
  /** Pixel ratio for the WebGL drawing buffer (= output px when 1). */
  dpr: 1
}

/** Fixed look overrides in record studio — leva performance/focus folders are hidden. */
export const RECORD_LOOK = {
  chromaticAberration: 0.47,
  focusCircle: 0.5,
  /** Focus circle centre — viewport Y from top (0.5 = middle of frame). */
  focusCenterY: 0.5,
  focusBlur: 1.7
}

export function getEffectivePerf(levaPerf, useRecordQuality) {
  if (!useRecordQuality) return levaPerf
  return {
    samples: RECORD_QUALITY.samples,
    fboScale: RECORD_QUALITY.fboScale,
    renderSize: RECORD_QUALITY.renderSize
  }
}

export function listRecordResolutionOptions() {
  return Object.fromEntries(Object.values(RECORD_RESOLUTIONS).map((r) => [r.label, r.id]))
}

export function listRecordOrientationOptions() {
  return {
    Landscape: 'landscape',
    Portrait: 'portrait'
  }
}

/**
 * Dolly along look axis — positive pulls back (further from target), negative pushes in.
 * Mutates position in place; does not change target.
 */
export function applyCameraZoom(position, target, zoom) {
  if (!zoom) return position
  const dx = position[0] - target[0]
  const dy = position[1] - target[1]
  const dz = position[2] - target[2]
  const len = Math.hypot(dx, dy, dz)
  if (len < 1e-6) return position
  const s = zoom / len
  position[0] += dx * s
  position[1] += dy * s
  position[2] += dz * s
  return position
}
