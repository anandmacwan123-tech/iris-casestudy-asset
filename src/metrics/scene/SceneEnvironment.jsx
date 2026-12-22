import { useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Environment } from '@react-three/drei'
import * as THREE from 'three'
import { LOOP_DURATION } from '../timeline/timewarp.js'
import { AMBIENT } from './config.js'
import { LOOKS } from './looks.js'

/**
 * Lab's RotatingSunsetEnvironment: HDR sky for IBL + backdrop, lifted by a
 * colored wash sphere. The light circles the flower a whole number of times per
 * loop: always moving, never turning back, and a recorded loop has no seam.
 */
export function SceneEnvironment({ registry, controller }) {
  const scene = useThree((s) => s.scene)
  const wash = useRef()
  const washMat = useRef()

  useLayoutEffect(() => {
    registry.wash = washMat.current
    return () => {
      registry.wash = null
    }
  }, [registry])

  useFrame(() => {
    const angle = (2 * Math.PI * AMBIENT.lightTurns * controller.ambient) / LOOP_DURATION
    scene.backgroundRotation.y = angle
    scene.environmentRotation.y = angle
    if (wash.current) wash.current.rotation.y = angle
  }, -1)

  const look = LOOKS.dark.scene
  return (
    <>
      <Environment
        files="/syferfontein_0d_clear_puresky_1k.hdr"
        background
        blur={look.envBlur}
        environmentIntensity={look.envIntensity}
        backgroundIntensity={1}
      />
      <mesh ref={wash} scale={[-1, 1, 1]} renderOrder={-10}>
        <sphereGeometry args={[90, 64, 32]} />
        <meshBasicMaterial
          ref={washMat}
          color={look.wash}
          transparent
          opacity={look.washAmount}
          depthWrite={false}
          side={THREE.BackSide}
          toneMapped={false}
        />
      </mesh>
    </>
  )
}
