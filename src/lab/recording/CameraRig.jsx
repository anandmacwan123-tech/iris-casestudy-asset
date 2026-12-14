import { useEffect, useRef } from 'react'
import { advance, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import { useRecording } from './RecordingContext.jsx'
import { RECORD_QUALITY, applyCameraZoom } from './recordSettings.js'

/**
 * OrbitControls + camera preset application.
 * In orchestrated mode, camera follows state arrays each frame.
 */
export function CameraRig({ autoRotate = false, autoRotateSpeed = 0.4, enabled = true }) {
  const { camera } = useThree()
  const controlsRef = useRef(null)
  const targetVec = useRef(new THREE.Vector3())
  const posScratch = useRef([0, 0, 0])
  const recording = useRecording()

  useEffect(() => {
    recording.registerCanvasApi({
      getCamera: () => camera,
      getControlsTarget: () => controlsRef.current?.target ?? targetVec.current
    })
  }, [camera, recording])

  useEffect(() => {
    if (!recording.timelineReady) return
    applyOrchestratedCamera(
      camera,
      controlsRef.current,
      targetVec.current,
      posScratch.current,
      recording.stateRef.current,
      recording.cameraZoom
    )
  }, [camera, recording.timelineReady, recording.deterministicTime, recording.cameraZoom])

  useFrame(() => {
    if (!recording.timelineReady) return
    applyOrchestratedCamera(
      camera,
      controlsRef.current,
      targetVec.current,
      posScratch.current,
      recording.stateRef.current,
      recording.cameraZoom
    )
  })

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={enabled && !recording.timelineReady && !recording.isPlaying && !recording.isExporting}
      enableDamping={!recording.timelineReady}
      autoRotate={autoRotate && !recording.timelineReady}
      autoRotateSpeed={autoRotateSpeed}
      minDistance={2}
      maxDistance={20}
      target={[0, 0, 0]}
    />
  )
}

/** Runs inside Canvas — wires invalidate, fixed HD resize, canvas for export. */
export function RecordingCanvasBridge() {
  const { gl, camera, invalidate, size } = useThree()
  const recording = useRecording()
  const { width, height } = recording.recordOutput

  useEffect(() => {
    recording.registerCanvasApi({
      invalidate,
      finish: () => {
        const ctx = gl.getContext()
        ctx?.finish?.()
      },
      getCanvas: () => gl.domElement,
      advanceFrame: () => {
        advance(performance.now(), true)
      }
    })
  }, [gl, invalidate, recording])

  useEffect(() => {
    const canvas = gl.domElement
    const parent = canvas.parentElement
    if (recording.isRecordQuality) {
      gl.setPixelRatio(RECORD_QUALITY.dpr)
      gl.setSize(width, height, false)
      if (camera?.isPerspectiveCamera) {
        camera.aspect = width / Math.max(1, height)
        camera.updateProjectionMatrix()
      }
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      if (parent) {
        parent.style.width = '100%'
        parent.style.height = '100%'
      }
    } else if (parent) {
      gl.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
      gl.setSize(parent.clientWidth, parent.clientHeight, false)
    }
    invalidate()
  }, [gl, camera, invalidate, recording.isRecordQuality, width, height, size.width, size.height])

  return null
}

function applyOrchestratedCamera(camera, controls, targetVec, posScratch, state, zoom = 0) {
  posScratch[0] = state.cameraPosition[0]
  posScratch[1] = state.cameraPosition[1]
  posScratch[2] = state.cameraPosition[2]
  applyCameraZoom(posScratch, state.cameraTarget, zoom)

  camera.position.set(posScratch[0], posScratch[1], posScratch[2])
  targetVec.set(state.cameraTarget[0], state.cameraTarget[1], state.cameraTarget[2])
  camera.fov = state.cameraFov
  camera.updateProjectionMatrix()
  camera.lookAt(targetVec)
  if (controls) {
    controls.target.copy(targetVec)
    // Do not call controls.update() — it repositions from stale internal spherical state.
  }
}
