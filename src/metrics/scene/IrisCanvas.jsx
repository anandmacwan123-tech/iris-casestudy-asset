import { Suspense, useMemo } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { containFov } from '../layout.js'
import { LOOP_DURATION } from '../timeline/timewarp.js'
import { Compositor } from './Compositor.jsx'
import { IrisModel } from './IrisModel.jsx'
import { AMBIENT } from './config.js'
import { createGlassUniforms } from './glass.js'
import { SKY } from './looks.js'
import { cameraPose } from './shots.js'

/**
 * R3F canvas for the metrics animation. Frame order per tick:
 *   -2 controller.update → -1 camera, light, flower → 1 Compositor renders → 2 onAfterRender (overlay)
 */
export function IrisCanvas({ controller, quality, frameloop = 'always', onCreated, onAfterRender, onReady }) {
  // Everything the petals' shader reads, shared by the parts below
  const glass = useMemo(() => ({ meshes: [], uniforms: createGlassUniforms() }), [])
  const gl = useMemo(
    () => ({
      // The flower is anti-aliased in its own buffers
      antialias: false,
      powerPreference: 'high-performance',
      // Needed so the export can read the canvas right after a stepped frame
      preserveDrawingBuffer: true
    }),
    []
  )

  return (
    <Canvas
      dpr={quality.dpr}
      frameloop={frameloop}
      gl={gl}
      camera={{ near: 0.1, far: 200 }}
      onCreated={onCreated}
      style={{ width: '100%', height: '100%', display: 'block' }}>
      <ControllerTick controller={controller} />
      <CameraRig controller={controller} glass={glass} />
      <Suspense fallback={null}>
        <IrisModel glass={glass} controller={controller} onReady={onReady} />
      </Suspense>
      <Compositor glass={glass} controller={controller} quality={quality} />
      {onAfterRender && <AfterRender fn={onAfterRender} />}
    </Canvas>
  )
}

function ControllerTick({ controller }) {
  useFrame(() => {
    controller.update(performance.now())
  }, -2)
  return null
}

const UP = new THREE.Vector3(0, 1, 0)
const SUN = new THREE.Vector3(...SKY.sun.from).normalize()
const tmpBuffer = new THREE.Vector2()

/**
 * Moves the camera between the shots (shots.js), focuses the lens, and lets the sun
 * sway. The view is contain-fitted to the drawing buffer, so any aspect ratio (and an
 * export at any size) keeps the 3:4 framing whole.
 */
function CameraRig({ controller, glass }) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  useFrame(() => {
    const pose = cameraPose(controller.state, controller.ambient)
    camera.position.fromArray(pose.position)
    camera.lookAt(...pose.target)

    const { uLens, uMiddle, uSun } = glass.uniforms
    uLens.value.set(pose.aperture, 1 / pose.focus)
    uMiddle.value = pose.distance
    const phase = (2 * Math.PI * controller.ambient) / LOOP_DURATION
    uSun.value.copy(SUN).applyAxisAngle(UP, AMBIENT.light.angle * Math.sin(phase * AMBIENT.light.cycles))

    gl.getDrawingBufferSize(tmpBuffer)
    const aspect = tmpBuffer.x / Math.max(1, tmpBuffer.y)
    const fov = containFov(pose.fov, aspect)
    if (camera.fov !== fov || camera.aspect !== aspect) {
      camera.fov = fov
      camera.aspect = aspect
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
  }, -1)
  return null
}

function AfterRender({ fn }) {
  useFrame((state) => fn(state), 2)
  return null
}
