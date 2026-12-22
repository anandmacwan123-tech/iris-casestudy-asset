import { Suspense, useMemo } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { containFov } from '../layout.js'
import { Compositor } from './Compositor.jsx'
import { IrisModel } from './IrisModel.jsx'
import { SceneEnvironment } from './SceneEnvironment.jsx'
import { VEINS } from './glass.js'
import { cameraPose } from './shots.js'

/**
 * R3F canvas for the metrics animation. Frame order per tick:
 *   -2 controller.update → -1 camera / model / env → 1 Compositor renders → 2 onAfterRender (overlay)
 */
export function IrisCanvas({ controller, quality, frameloop = 'always', onCreated, onAfterRender, onReady }) {
  const registry = useMemo(() => ({ glass: new Map(), wash: null, lens: { aperture: 0, focus: 3 }, spectrum: 0 }), [])
  const gl = useMemo(
    () => ({
      antialias: true,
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
      <CameraRig controller={controller} registry={registry} />
      <ambientLight intensity={0.2} />
      <directionalLight position={[6, 4, 2]} intensity={1.35} color="#ffb39a" />
      <directionalLight position={[-4, 2, -3]} intensity={0.55} color="#9aabb8" />
      <Suspense fallback={null}>
        <SceneEnvironment registry={registry} controller={controller} />
        <IrisModel registry={registry} controller={controller} quality={quality} onReady={onReady} />
      </Suspense>
      <Compositor registry={registry} controller={controller} quality={quality} />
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

const tmpBuffer = new THREE.Vector2()

/**
 * Moves the camera between the shots (scene/shots.js) and hands out the rest of
 * what each shot asks for: focal plane, veins and color. The view is contain-fitted
 * to the drawing buffer, so any aspect ratio (and an export at any size) keeps the
 * 3:4 framing whole.
 */
function CameraRig({ controller, registry }) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  useFrame(() => {
    const pose = cameraPose(controller.state, controller.ambient)
    camera.position.fromArray(pose.position)
    camera.lookAt(...pose.target)
    registry.lens.aperture = pose.aperture
    registry.lens.focus = pose.focus
    registry.spectrum = pose.spectrum
    VEINS.uVeins.value = pose.veins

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
