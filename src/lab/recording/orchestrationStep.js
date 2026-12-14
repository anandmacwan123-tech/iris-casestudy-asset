import { advance as r3fAdvance } from '@react-three/fiber'
import { applyCameraPath } from './cameraPaths/index.js'
import { applyFocusPreset } from './focusPaths/index.js'

/** Absolute playhead — camera, focus, and motion all use this (no modulo wrap). */
export function resolveOrchestrationTime(frameIndex, { fps, duration }) {
  return Math.min(frameIndex / fps, duration)
}

/**
 * Seek motion + camera/focus to the same absolute playhead.
 * Looping anime children continue smoothly past meta duration — do not wrap
 * with % loopDuration (that caused a hitch at e.g. test-breathe 12s).
 */
export function applyOrchestrationSeek({
  motionTimelineRef,
  stateRef,
  orchestrationTimeRef,
  seconds,
  cameraSeconds,
  focusSeconds,
  cameraPath,
  focusPreset
}) {
  const t = seconds
  const cameraT = cameraSeconds ?? seconds
  const focusT = focusSeconds ?? cameraSeconds ?? seconds

  const motionTl = motionTimelineRef.current
  if (motionTl) {
    motionTl.seek(t * 1000)
    motionTl.pause()
  }

  if (cameraPath) {
    applyCameraPath(stateRef.current, cameraPath, cameraT)
  }

  if (focusPreset) {
    applyFocusPreset(stateRef.current, focusPreset, focusT)
  }

  if (orchestrationTimeRef) orchestrationTimeRef.current = cameraT
  return stateRef.current
}

/** @deprecated Use applyOrchestrationSeek — motion timeline only. */
export function applyTimelineSeek(timelineRef, stateRef, orchestrationTimeRef, seconds) {
  return applyOrchestrationSeek({
    motionTimelineRef: timelineRef,
    stateRef,
    orchestrationTimeRef,
    seconds,
    cameraPath: null
  })
}

export function waitForFrameRender({ invalidate, finish, advanceFrame }) {
  invalidate?.()
  if (advanceFrame) {
    try {
      advanceFrame()
    } catch (err) {
      console.error('advanceFrame failed', err)
    }
  } else {
    r3fAdvance(performance.now(), true)
  }
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        finish?.()
        resolve()
      })
    })
  })
}

function interruptibleWait(ms, shouldCancel) {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    const start = performance.now()
    const tick = () => {
      if (shouldCancel?.()) return resolve()
      if (performance.now() - start >= ms) return resolve()
      setTimeout(tick, Math.min(32, ms))
    }
    setTimeout(tick, Math.min(32, ms))
  })
}

/** Frame-step orchestration — one code path for preview and export. */
export async function runOrchestrationSequence({
  duration,
  fps,
  loopDuration,
  loop,
  timelineRef,
  stateRef,
  orchestrationTimeRef,
  invalidate,
  finish,
  advanceFrame,
  seekToTime,
  paceRealtime = false,
  shouldCancel,
  onProgress,
  onFrame
}) {
  const totalFrames = Math.ceil(duration * fps)
  const frameMs = 1000 / fps
  const t0 = performance.now()
  const seek =
    seekToTime ??
    ((motionT, absoluteT = motionT) => {
      applyOrchestrationSeek({
        motionTimelineRef: timelineRef,
        stateRef,
        orchestrationTimeRef,
        seconds: motionT,
        cameraSeconds: absoluteT,
        focusSeconds: absoluteT,
        cameraPath: null,
        focusPreset: null
      })
    })

  for (let i = 0; i < totalFrames; i++) {
    if (shouldCancel?.()) break

    const t = resolveOrchestrationTime(i, { fps, duration })
    seek(t, t)
    await waitForFrameRender({ invalidate, finish, advanceFrame })

    if (shouldCancel?.()) break

    if (paceRealtime) {
      const target = t0 + (i + 1) * frameMs
      const wait = target - performance.now()
      if (wait > 0) await interruptibleWait(wait, shouldCancel)
    }

    if (shouldCancel?.()) break

    onFrame?.(i, t)
    onProgress?.((i + 1) / totalFrames)
  }
}
