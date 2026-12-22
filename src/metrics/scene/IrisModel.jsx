import { Fragment, useEffect, useLayoutEffect, useMemo } from 'react'
import { createPortal, useFrame } from '@react-three/fiber'
import { MeshTransmissionMaterial, useAnimations, useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import { LOOP_DURATION } from '../timeline/timewarp.js'
import { clamp01 } from '../timeline/easing.js'
import { makeBloomClip } from './bloomClip.js'
import { AMBIENT, BLOOM_POSES, MODEL } from './config.js'
import { createRimMaterial, refineGlass } from './glass.js'
import { LOOKS } from './looks.js'
import { smoothSkinnedGeometry } from './smoothGeometry.js'

const MODEL_URL = '/Iris_animated.glb'

/**
 * Petal and leaf bone chains, root → tip (the GLB's own rig). Each gets a small
 * travelling flutter on top of the bloom animation.
 */
const FLUTTER_CHAINS = [
  ['Bone025', 'Bone026', 'Bone029'],
  ['Bone', 'Bone001', 'Bone004'],
  ['Bone010', 'Bone011', 'Bone014'],
  ['Bone020', 'Bone021', 'Bone024'],
  ['Bone015', 'Bone016', 'Bone019'],
  ['Bone005', 'Bone006', 'Bone009'],
  ['Bone031', 'Bone032', 'Bone033'],
  ['Bone037', 'Bone038', 'Bone039']
]
const flutterEuler = new THREE.Euler()
const flutterQuat = new THREE.Quaternion()

function findFlutterBones(scene) {
  return FLUTTER_CHAINS.flatMap((names, chain) =>
    names.map((name, link) => {
      const bone = scene.getObjectByName(name)
      return bone && { bone, base: bone.quaternion.clone(), chain, link }
    })
  ).filter(Boolean)
}

// `phase` runs 0 → 2π once per loop; every term is a whole number of cycles

/** Openness with the open flower's slow breathing on top. */
function breathing(open, phase) {
  const { depth, cycles } = AMBIENT.breath
  return clamp01(open - depth * open * open * (0.5 - 0.5 * Math.cos(phase * cycles)))
}

function flutter(joints, phase) {
  const { angle, cycles } = AMBIENT.flutter
  for (const { bone, chain, link } of joints) {
    const offset = chain * 2.4 - link * 0.8 // each petal on its own beat, the tip trailing the root
    const reach = angle * [0.35, 0.8, 1][link]
    flutterEuler.set(
      reach * (Math.sin(phase * cycles + offset) + 0.45 * Math.sin(phase * (cycles + 3) + offset * 1.7)),
      0,
      reach * 0.6 * Math.sin(phase * (cycles - 1) + offset * 1.3)
    )
    bone.quaternion.multiply(flutterQuat.setFromEuler(flutterEuler))
  }
}

/**
 * Skinned glass iris (lab's GlassMuse): every mesh is bare MTM fed by its own
 * hide-self captures, plus an additive Fresnel rim. The Compositor owns all
 * rendering — this component only builds materials and registers them.
 */
export function IrisModel({ registry, controller, quality, onReady }) {
  const { scene, animations } = useGLTF(MODEL_URL)
  const clips = useMemo(() => [makeBloomClip(THREE.AnimationClip.findByName(animations, 'Action'), BLOOM_POSES)], [animations])
  const { actions, mixer } = useAnimations(clips, scene)
  const sway = useMemo(() => new THREE.Group(), [])

  const meshes = useMemo(() => {
    const out = []
    scene.traverse((child) => {
      if (!child.isMesh) return
      child.frustumCulled = false
      // Round the low-poly outlines for the close-ups (once: the GLTF is cached).
      // The refraction captures get a lighter version; the Compositor swaps them.
      if (child.isSkinnedMesh && !child.userData.detail) {
        const source = child.geometry
        child.userData.detail = {
          full: smoothSkinnedGeometry(source, MODEL.smoothing),
          capture: smoothSkinnedGeometry(source, MODEL.captureSmoothing)
        }
        child.geometry = child.userData.detail.full
      }
      out.push(child)
    })
    return out
  }, [scene])

  const joints = useMemo(() => findFlutterBones(scene), [scene])

  useEffect(() => {
    const action = actions.Bloom
    if (!action) return
    action.reset()
    action.play()
    action.paused = true
  }, [actions])

  useEffect(() => {
    onReady?.()
  }, [onReady])

  useFrame(() => {
    const s = controller.state
    // One turn per loop: whole cycles of it keep exported videos seamless
    const phase = (2 * Math.PI * controller.ambient) / LOOP_DURATION
    const action = actions.Bloom
    if (action) {
      // The mixer skips bones whose value didn't change, so take last frame's
      // flutter off first and add this frame's on top of the clean pose
      for (const j of joints) j.bone.quaternion.copy(j.base)
      action.enabled = true
      action.paused = false
      action.time = breathing(s.openness, phase)
      action.weight = 1
      mixer.update(1e-6)
      action.paused = true
      for (const j of joints) j.base.copy(j.bone.quaternion)
      flutter(joints, phase)
    }

    // The whole flower leans in a slow breeze, pivoting at the foot of the stem
    const k = AMBIENT.breezeStrength
    sway.rotation.x = (Math.sin(phase * 4 + 0.4) + 0.4 * Math.sin(phase * 7 + 1.9)) * k * 0.8
    sway.rotation.z = (Math.sin(phase * 5) + 0.35 * Math.sin(phase * 9 + 0.7)) * k
    sway.rotation.y = Math.sin(phase * 2) * k * 1.6
  }, -1)

  return (
    <group scale={MODEL.scale} position={[0, MODEL.y, 0]} rotation={[0, MODEL.rotationY, 0]}>
      <primitive object={sway}>
        <primitive object={scene} />
        {meshes.map((mesh) => (
          <Fragment key={mesh.uuid}>
            <GlassMesh host={mesh} registry={registry} samples={quality.samples} />
          </Fragment>
        ))}
        <FresnelRims meshes={meshes} registry={registry} />
      </primitive>
    </group>
  )
}

const makeCapture = () =>
  new THREE.WebGLRenderTarget(32, 32, {
    depthBuffer: true,
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter
  })

function GlassMesh({ host, registry, samples }) {
  // What this mesh sees behind itself, one capture per look
  const captures = useMemo(() => ({ dark: makeCapture(), light: makeCapture() }), [])

  useLayoutEffect(() => {
    const entry = registry.glass.get(host) ?? {}
    entry.host = host
    entry.captures = captures
    registry.glass.set(host, entry)
    return () => {
      registry.glass.delete(host)
      captures.dark.dispose()
      captures.light.dispose()
    }
  }, [host, captures, registry])

  const g = LOOKS.dark.glass
  return createPortal(
    <MeshTransmissionMaterial
      key={samples}
      ref={(m) => {
        const entry = registry.glass.get(host)
        if (entry) entry.material = m
        if (m) refineGlass(m, samples)
      }}
      attach="material"
      side={THREE.DoubleSide}
      backside={false}
      thickness={g.thickness}
      backsideThickness={0}
      roughness={g.roughness}
      anisotropy={0}
      chromaticAberration={g.chromaticAberration}
      distortion={0}
      distortionScale={0.55}
      temporalDistortion={0}
      anisotropicBlur={0}
      samples={samples}
      resolution={1}
      transmission={1}
      ior={1.5}
      color={g.color}
      reflectivity={g.reflectivity}
      transmissionSampler={false}
      buffer={captures.dark.texture}
    />,
    host
  )
}

/** Additive Fresnel shells skinned to the same skeleton (lab's FresnelHalos). */
function FresnelRims({ meshes, registry }) {
  useLayoutEffect(() => {
    const created = []
    for (const mesh of meshes) {
      const mat = createRimMaterial(LOOKS.dark.rim)
      let shell
      if (mesh.isSkinnedMesh) {
        shell = new THREE.SkinnedMesh(mesh.geometry, mat)
        shell.bind(mesh.skeleton, mesh.bindMatrix)
        shell.bindMode = mesh.bindMode
      } else {
        shell = new THREE.Mesh(mesh.geometry, mat)
      }
      shell.frustumCulled = false
      shell.renderOrder = 3
      mesh.parent?.add(shell)
      shell.position.copy(mesh.position)
      shell.quaternion.copy(mesh.quaternion)
      shell.scale.copy(mesh.scale)
      const entry = registry.glass.get(mesh) ?? {}
      entry.rim = shell
      registry.glass.set(mesh, entry)
      created.push(shell)
    }
    return () => {
      for (const shell of created) {
        shell.parent?.remove(shell)
        shell.material.dispose()
      }
      for (const mesh of meshes) {
        const entry = registry.glass.get(mesh)
        if (entry) delete entry.rim
      }
    }
  }, [meshes, registry])
  return null
}

useGLTF.preload(MODEL_URL, false)
