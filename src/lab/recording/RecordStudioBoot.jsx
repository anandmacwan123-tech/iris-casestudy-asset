import { useEffect, useRef } from 'react'
import { useRecording } from './RecordingContext.jsx'

/** Default studio anim + camera — runs once on /record mount. */
export function RecordStudioBoot({ presetId = 'close-open', cameraPathId = 'close' }) {
  const recording = useRecording()
  const ready = useRef(false)

  useEffect(() => {
    if (!recording.isStudio || ready.current) return
    ready.current = true
    const def = recording.loadAnimationPreset(presetId)
    recording.loadCameraPath(def?.defaultCameraPath ?? cameraPathId)
  }, [recording, presetId, cameraPathId])

  return null
}
