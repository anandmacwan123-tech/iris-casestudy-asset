import { Suspense, useMemo } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { containFov } from '../layout.js'
import { LOOP_DURATION } from '../timeline/timewarp.js'
import { Compositor } from './Compositor.jsx'
import { IrisModel } from './IrisModel.jsx'
import { AMBIENT } from './config.js'
import { LOOKS } from './looks.js'
import { cameraPose } from './shots.js'
import { createSilkUniforms } from './silk.js'

/**
 * R3F canvas for the metrics animation. Frame order per tick:
 *   -2 controller.update → -1 camera, light, flower → 1 Compositor renders → 2 onAfterRender (overlay)
 */
export function IrisCanvas({ controller, quality, frameloop = 'always', onCreated, onAfterRender, onReady }) {
  // Everything the petals' shader reads, shared by the parts below
  const silk = useMemo(createSilkUniforms, [])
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
      <CameraRig controller={controller} silk={silk} />
      <Suspense fallback={null}>
        <IrisModel silk={silk} controller={controller} onReady={onReady} />
      </Suspense>
      <Compositor silk={silk} controller={controller} quality={quality} />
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
const tmpAngles = new THREE.Euler()

/**
 * Moves the camera between the shots (shots.js) and hands out the rest of what each
 * shot asks for: focus, veins and light. The view is contain-fitted to the drawing
 * buffer, so any aspect ratio (and an export at any size) keeps the 3:4 framing whole.
 */
function CameraRig({ controller, silk }) {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  useFrame(() => {
    const pose = cameraPose(controller.state, controller.ambient)
    camera.position.fromArray(pose.position)
    camera.lookAt(...pose.target)

    silk.uLens.value.x = pose.aperture
    silk.uLens.value.y = 1 / pose.focus
    silk.uNearness.value.y = pose.distance
    silk.uVeins.value = pose.veins
    silk.uRelief.value = pose.relief

    // The studio lights sway a little, so the sheen keeps gliding over the petals
    const phase = (2 * Math.PI * controller.ambient) / LOOP_DURATION
    const { angle, cycles } = AMBIENT.light
    tmpAngles.set(angle * 0.6 * Math.sin(phase * (cycles + 1) + 0.8), angle * Math.sin(phase * cycles), 0)
    for (const [direction, light, { from, color, focus }] of [
      [silk.uKeyDir, silk.uKey, LOOKS.dark.key],
      [silk.uFillDir, silk.uFill, LOOKS.dark.fill]
    ]) {
      direction.value.fromArray(from).normalize().applyEuler(tmpAngles)
      light.value.set(...color.map((c) => c * pose.sheen), focus)
    }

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
