import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { createOrchestrationState } from './orchestrationState.js'
import {
  applyCameraPresetToState,
  getCameraPreset,
  listCameraPresetIds,
  serializeCameraFromThree
} from './cameraPresets.js'
import { getAnimationPreset, listAnimationPresetIds } from './animationPresets/index.js'
import { getCameraPath, listCameraPathIds, listCameraPathOptions } from './cameraPaths/index.js'
import { getFocusPreset, listFocusPresetIds, listFocusPresetOptions } from './focusPaths/index.js'
import {
  DEFAULT_RECORD_ORIENTATION,
  DEFAULT_RECORD_RESOLUTION,
  RECORD_LOOK,
  RECORD_QUALITY,
  listRecordOrientationOptions,
  listRecordResolutionOptions,
  resolveRecordOutput
} from './recordSettings.js'
import { captureWebM } from './exportCapture.js'
import { applyOrchestrationSeek, runOrchestrationSequence } from './orchestrationStep.js'

const RecordingContext = createContext(null)

export function RecordingProvider({ children, studio = false }) {
  const stateRef = useRef(createOrchestrationState())
  const timelineRef = useRef(null)
  const activePresetRef = useRef(null)
  const activeCameraPathRef = useRef(null)
  const activeFocusPresetRef = useRef(getFocusPreset('static'))
  const orchestrationTimeRef = useRef(0)
  const isStudio = studio

  /** live | orchestrated */
  const [mode, setMode] = useState(studio ? 'orchestrated' : 'live')
  const [timelineReady, setTimelineReady] = useState(false)
  const [deterministicTime, setDeterministicTime] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)
  const [recordResolutionId, setRecordResolutionId] = useState(DEFAULT_RECORD_RESOLUTION)
  const [recordOrientation, setRecordOrientation] = useState(DEFAULT_RECORD_ORIENTATION)
  const [cameraZoom, setCameraZoom] = useState(0)
  const cameraZoomRef = useRef(0)
  cameraZoomRef.current = cameraZoom

  const recordOutput = useMemo(
    () => resolveRecordOutput(recordResolutionId, recordOrientation),
    [recordResolutionId, recordOrientation]
  )

  const canvasApiRef = useRef({
    invalidate: () => {},
    finish: () => {},
    advanceFrame: null,
    getCanvas: () => null,
    getCamera: () => null,
    getControlsTarget: () => null
  })
  const previewCancelRef = useRef(false)

  const registerCanvasApi = useCallback((api) => {
    canvasApiRef.current = { ...canvasApiRef.current, ...api }
  }, [])

  const seekAt = useCallback((motionSeconds, absoluteSeconds = motionSeconds) => {
    applyOrchestrationSeek({
      motionTimelineRef: timelineRef,
      stateRef,
      orchestrationTimeRef,
      seconds: motionSeconds,
      cameraSeconds: absoluteSeconds,
      focusSeconds: absoluteSeconds,
      cameraPath: activeCameraPathRef.current,
      focusPreset: activeFocusPresetRef.current
    })
  }, [])

  const setRecordOutput = useCallback((next) => {
    if (next.resolutionId != null) setRecordResolutionId(next.resolutionId)
    if (next.orientation != null) setRecordOrientation(next.orientation)
  }, [])

  const setFramingZoom = useCallback((zoom) => {
    setCameraZoom(zoom)
    cameraZoomRef.current = zoom
    canvasApiRef.current.invalidate?.()
  }, [])

  const loadFocusPreset = useCallback(
    (id) => {
      const preset = getFocusPreset(id)
      if (!preset) return null

      activeFocusPresetRef.current = preset
      seekAt(orchestrationTimeRef.current)
      canvasApiRef.current.invalidate?.()
      return preset
    },
    [seekAt]
  )

  const loadCameraPath = useCallback(
    (id) => {
      const path = getCameraPath(id)
      if (!path) return null

      activeCameraPathRef.current = path
      seekAt(orchestrationTimeRef.current)
      canvasApiRef.current.invalidate?.()
      return path
    },
    [seekAt]
  )

  const loadAnimationPreset = useCallback(
    (id) => {
      const def = getAnimationPreset(id)
      if (!def) return null

      timelineRef.current?.cancel?.()
      activePresetRef.current = def

      const presetInitial = def.initial ?? {}
      const prev = stateRef.current
      const state = createOrchestrationState({
        animTime: presetInitial.animTime ?? 5,
        breezeStrength: presetInitial.breezeStrength ?? 0.01,
        breezeSpeed: presetInitial.breezeSpeed ?? 1,
        focusEnabled: presetInitial.focusEnabled ?? true,
        focusCircle: RECORD_LOOK.focusCircle,
        focusCenterY: 1 - RECORD_LOOK.focusCenterY,
        focusFeather: presetInitial.focusFeather ?? 0.33,
        focusBlur: RECORD_LOOK.focusBlur,
        cameraPosition: [...prev.cameraPosition],
        cameraTarget: [...prev.cameraTarget],
        cameraFov: prev.cameraFov
      })
      stateRef.current = state

      const tl = def.build(state)
      timelineRef.current = tl

      seekAt(0)
      setDeterministicTime(0)
      setTimelineReady(true)
      setMode('orchestrated')
      canvasApiRef.current.invalidate?.()
      return def
    },
    [seekAt]
  )

  const applyCameraPreset = useCallback((id) => {
    const preset = getCameraPreset(id)
    if (!preset) return
    applyCameraPresetToState(stateRef.current, preset)
    canvasApiRef.current.invalidate?.()
  }, [])

  const logCameraPreset = useCallback(async () => {
    const camera = canvasApiRef.current.getCamera?.()
    const target = canvasApiRef.current.getControlsTarget?.()
    if (!camera || !target) {
      console.warn('Camera not ready')
      return null
    }
    const json = serializeCameraFromThree(camera, target)
    const text = JSON.stringify(json, null, 2)
    console.log('Camera preset JSON:\n', text)
    try {
      await navigator.clipboard.writeText(text)
      console.log('Copied to clipboard — save as src/camera-presets/<name>.json')
    } catch {
      console.log('Clipboard unavailable — copy from console')
    }
    return json
  }, [])

  /** Timeline seek for UI scrub — updates React state for leva display. */
  const seekOrchestration = useCallback((seconds) => {
    seekAt(seconds)
    setDeterministicTime(seconds)
    if (canvasApiRef.current.advanceFrame) {
      canvasApiRef.current.advanceFrame()
    } else {
      canvasApiRef.current.invalidate?.()
    }
  }, [seekAt])

  /** Timeline seek during capture — no React state (avoids leva / render fights). */
  const seekOrchestrationSilent = useCallback((motionSeconds, absoluteSeconds = motionSeconds) => {
    seekAt(motionSeconds, absoluteSeconds)
    if (canvasApiRef.current.advanceFrame) {
      canvasApiRef.current.advanceFrame()
    } else {
      canvasApiRef.current.invalidate?.()
    }
  }, [seekAt])

  const getSequenceOpts = useCallback(
    (duration) => {
      const preset = activePresetRef.current
      return {
        duration,
        loopDuration: preset?.duration ?? duration,
        loop: preset?.loop !== false,
        timelineRef,
        stateRef,
        orchestrationTimeRef,
        invalidate: () => canvasApiRef.current.invalidate?.(),
        finish: () => canvasApiRef.current.finish?.(),
        advanceFrame: canvasApiRef.current.advanceFrame ?? undefined
      }
    },
    []
  )

  /** Preview — silent seeks (same as export) so leva scrub doesn't fight back. */
  const stopPreview = useCallback(() => {
    previewCancelRef.current = true
  }, [])

  const playPreview = useCallback(
    async ({ duration, fps = 30, onFrame }) => {
      if (!timelineRef.current) {
        console.warn('Load an animation preset before previewing.')
        return
      }

      previewCancelRef.current = false
      setIsPlaying(true)
      seekOrchestrationSilent(0, 0)
      onFrame?.(0)
      try {
        await runOrchestrationSequence({
          ...getSequenceOpts(duration),
          fps,
          seekToTime: (motionT, absoluteT) => {
            seekOrchestrationSilent(motionT, absoluteT)
            onFrame?.(absoluteT)
          },
          paceRealtime: true,
          shouldCancel: () => previewCancelRef.current
        })
      } finally {
        const end = orchestrationTimeRef.current
        setDeterministicTime(end)
        onFrame?.(end)
        previewCancelRef.current = false
        setIsPlaying(false)
        canvasApiRef.current.invalidate?.()
      }
    },
    [getSequenceOpts, seekOrchestrationSilent]
  )

  const exportWebM = useCallback(
    async ({ duration = 12, fps = 30 } = {}) => {
      const canvas = canvasApiRef.current.getCanvas?.()
      if (isExporting) return null
      if (!canvas) {
        console.warn('Canvas not ready — wait for the scene to load before exporting.')
        return null
      }
      if (!activePresetRef.current || !timelineRef.current) {
        console.warn('Load an animation preset before exporting.')
        return null
      }

      setIsExporting(true)
      setExportProgress(0)

      const { loopDuration, loop } = getSequenceOpts(duration)

      try {
        const blob = await captureWebM(canvas, {
          duration,
          fps,
          loopDuration,
          loop,
          seekToTime: seekOrchestrationSilent,
          invalidate: () => canvasApiRef.current.invalidate?.(),
          finish: () => canvasApiRef.current.finish?.(),
          advanceFrame: canvasApiRef.current.advanceFrame ?? undefined,
          onProgress: (p) => setExportProgress(p)
        })

        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        const animId = activePresetRef.current?.id ?? 'capture'
        const camId = activeCameraPathRef.current?.id ?? 'cam'
        const focusId = activeFocusPresetRef.current?.id ?? 'focus'
        a.download = `iris-${animId}-${camId}-${focusId}-${recordOutput.id}-${Date.now()}.webm`
        a.click()
        URL.revokeObjectURL(url)
        return blob
      } finally {
        setDeterministicTime(orchestrationTimeRef.current)
        setIsExporting(false)
        setExportProgress(0)
      }
    },
    [isExporting, getSequenceOpts, seekOrchestrationSilent, recordOutput.id]
  )

  const stopOrchestration = useCallback(() => {
    timelineRef.current?.pause?.()
    timelineRef.current?.cancel?.()
    timelineRef.current = null
    activePresetRef.current = null
    activeCameraPathRef.current = null
    activeFocusPresetRef.current = getFocusPreset('static')
    orchestrationTimeRef.current = 0
    setTimelineReady(false)
    setDeterministicTime(0)
    setIsPlaying(false)
    if (!isStudio) setMode('live')
    canvasApiRef.current.invalidate?.()
  }, [isStudio])

  const isRecordQuality = isStudio || (mode === 'orchestrated' && timelineReady)
  const isOrchestrated = mode === 'orchestrated' && timelineReady

  const value = useMemo(
    () => ({
      isStudio,
      isRecordQuality,
      mode,
      timelineReady,
      isOrchestrated,
      isPlaying,
      isExporting,
      exportProgress,
      deterministicTime,
      orchestrationTimeRef,
      stateRef,
      timelineRef,
      activePresetRef,
      activeCameraPathRef,
      activeFocusPresetRef,
      setMode,
      loadAnimationPreset,
      loadCameraPath,
      loadFocusPreset,
      applyCameraPreset,
      logCameraPreset,
      seekOrchestration,
      playPreview,
      stopPreview,
      exportWebM,
      stopOrchestration,
      registerCanvasApi,
      cameraPresetIds: listCameraPresetIds(),
      cameraPathIds: listCameraPathIds(),
      cameraPathOptions: listCameraPathOptions(),
      focusPresetIds: listFocusPresetIds(),
      focusPresetOptions: listFocusPresetOptions(),
      animationPresetIds: listAnimationPresetIds(),
      recordOutput,
      recordResolutionId,
      recordOrientation,
      cameraZoom,
      setRecordOutput,
      setFramingZoom,
      recordResolutionOptions: listRecordResolutionOptions(),
      recordOrientationOptions: listRecordOrientationOptions(),
      recordQuality: RECORD_QUALITY
    }),
    [
      isStudio,
      isRecordQuality,
      mode,
      timelineReady,
      isOrchestrated,
      isPlaying,
      isExporting,
      exportProgress,
      deterministicTime,
      recordOutput,
      recordResolutionId,
      recordOrientation,
      cameraZoom,
      loadAnimationPreset,
      loadCameraPath,
      loadFocusPreset,
      applyCameraPreset,
      logCameraPreset,
      seekOrchestration,
      playPreview,
      stopPreview,
      exportWebM,
      stopOrchestration,
      registerCanvasApi,
      setRecordOutput,
      setFramingZoom
    ]
  )

  return <RecordingContext.Provider value={value}>{children}</RecordingContext.Provider>
}

export function useRecording() {
  const ctx = useContext(RecordingContext)
  if (!ctx) throw new Error('useRecording requires RecordingProvider')
  return ctx
}

/** When orchestrated, motion/focus/camera come from timeline state — not leva. */
export function mergeSceneParams(leva, recording) {
  if (!recording.timelineReady) {
    if (recording.isRecordQuality) {
      return {
        ...leva,
        focusCircle: RECORD_LOOK.focusCircle,
        focusCenterY: 1 - RECORD_LOOK.focusCenterY,
        focusBlur: RECORD_LOOK.focusBlur
      }
    }
    return leva
  }

  const s = recording.stateRef.current
  return {
    ...leva,
    scrub: s.animTime,
    breezeStrength: s.breezeStrength,
    breezeSpeed: s.breezeSpeed,
    focusEnabled: s.focusEnabled,
    focusCircle: s.focusCircle,
    focusCenterY: s.focusCenterY,
    focusFeather: s.focusFeather,
    focusBlur: s.focusBlur,
    cameraPosition: s.cameraPosition,
    cameraTarget: s.cameraTarget,
    cameraFov: s.cameraFov,
    deterministicTime: recording.orchestrationTimeRef.current
  }
}
