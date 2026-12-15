import { Suspense, useMemo } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { easeInOutCubic, lerp } from '../timeline/easing.js'
import { containFov } from '../layout.js'
import { CAMERA } from './config.js'
import { Compositor } from './Compositor.jsx'
import { IrisModel } from './IrisModel.jsx'
import { SceneEnvironment } from './SceneEnvironment.jsx'

/**
 * R3F canvas for the metrics animation. Frame order per tick:
 *   -2 controller.update → -1 camera / model / env → 1 Compositor renders → 2 onAfterRender (overlay)
 */
export function IrisCanvas({ controller, quality, frameloop = 'always', onCreated, onAfterRender, onReady }) {
  const registry = useMemo(() => ({ glass: new Map(), wash: null }), [])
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
      camera={{ position: CAMERA.rest.position, fov: CAMERA.rest.fov, near: 0.1, far: 200 }}
      onCreated={onCreated}
      style={{ width: '100%', height: '100%', display: 'block' }}>
      <ControllerTick controller={controller} />
      <CameraRig controller={controller} />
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

const tmpTarget = new THREE.Vector3()
const tmpBuffer = new THREE.Vector2()

/**
 * Rest framing (Figma) ↔ Bloom "centre stage" pose, driven by the Bloom ring.
 * The lens is contain-fitted to the drawing buffer, so any aspect ratio (and an
 * export at any size) keeps the Figma framing whole.
 */
function CameraRig({ controller }) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  useFrame(() => {
    const k = easeInOutCubic(controller.state.bloomWeight)
    const a = CAMERA.rest
    const b = CAMERA.bloom
    camera.position.set(
      lerp(a.position[0], b.position[0], k),
      lerp(a.position[1], b.position[1], k),
      lerp(a.position[2], b.position[2], k)
    )
    tmpTarget.set(lerp(a.target[0], b.target[0], k), lerp(a.target[1], b.target[1], k), lerp(a.target[2], b.target[2], k))
    camera.lookAt(tmpTarget)
    gl.getDrawingBufferSize(tmpBuffer)
    const aspect = tmpBuffer.x / Math.max(1, tmpBuffer.y)
    const fov = containFov(lerp(a.fov, b.fov, k), aspect)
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
