import { useEffect, useLayoutEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { useAnimations, useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import { LOOP_DURATION } from '../timeline/timewarp.js'
import { clamp01 } from '../timeline/easing.js'
import { makeBloomClip } from './bloomClip.js'
import { AMBIENT, BLOOM_POSES, MODEL } from './config.js'
import { cameraPose } from './shots.js'
import { createSheetMaterials } from './glass.js'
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

/** The stem is a tube that ends in mid-air. Its lowest ring moves down, so it grows out of the picture. */
function lengthenStem(source, by) {
  const geometry = source.clone()
  const { position } = geometry.attributes
  geometry.computeBoundingBox()
  const end = geometry.boundingBox.min.y + 0.002
  for (let i = 0; i < position.count; i++) if (position.getY(i) < end) position.setY(i, position.getY(i) - by)
  return geometry
}

// `phase` runs 0 → 2π once per loop; every term is a whole number of cycles

/** Openness with the open flower's slow breathing on top. */
function breathing(open, phase, life) {
  const { depth, cycles } = AMBIENT.breath
  return clamp01(open - depth * life * open * open * (0.5 - 0.5 * Math.cos(phase * cycles)))
}

function flutter(joints, phase, life) {
  const { cycles } = AMBIENT.flutter
  const angle = AMBIENT.flutter.angle * life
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
 * The iris: its bloom, and all the small movements on top of it. The petals are
 * glass (glass.js); the Compositor does the actual rendering.
 */
export function IrisModel({ glass, controller, onReady }) {
  const { scene, animations } = useGLTF(MODEL_URL)
  const clips = useMemo(() => [makeBloomClip(THREE.AnimationClip.findByName(animations, 'Action'), BLOOM_POSES)], [animations])
  const { actions, mixer } = useAnimations(clips, scene)
  const sway = useMemo(() => new THREE.Group(), [])

  useLayoutEffect(() => {
    const meshes = []
    scene.traverse((child) => {
      if (child.isSkinnedMesh) meshes.push(child)
    })
    meshes.forEach((mesh, index) => {
      mesh.frustumCulled = false
      // Once per page: the GLTF is cached and comes back as we left it
      if (!mesh.userData.cage) {
        if (mesh.name === 'Trunk') mesh.geometry = lengthenStem(mesh.geometry, MODEL.moreStem / MODEL.scale)
        mesh.userData.cage = mesh.geometry
        // Round the low-poly outlines for the close-ups
        mesh.geometry = smoothSkinnedGeometry(mesh.geometry, MODEL.smoothing[/Petal/.test(mesh.name) ? 'petals' : 'rest'])
      }
      mesh.userData.glass = createSheetMaterials(index, glass.uniforms, MODEL.tuck[mesh.name])
      mesh.material = mesh.userData.glass.view
    })
    glass.meshes = meshes
    return () => {
      glass.meshes = []
      for (const mesh of meshes) for (const m of Object.values(mesh.userData.glass)) m.dispose()
    }
  }, [scene, glass])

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
    // A close-up magnifies every movement, so there the flower moves less
    const { life } = cameraPose(s, controller.ambient)
    const action = actions.Bloom
    if (action) {
      // The mixer skips bones whose value didn't change, so take last frame's
      // flutter off first and add this frame's on top of the clean pose
      for (const j of joints) j.bone.quaternion.copy(j.base)
      action.enabled = true
      action.paused = false
      action.time = breathing(s.openness, phase, life)
      action.weight = 1
      mixer.update(1e-6)
      action.paused = true
      for (const j of joints) j.base.copy(j.bone.quaternion)
      flutter(joints, phase, life)
    }

    // The whole flower leans in a slow breeze, pivoting at the foot of the stem
    const k = AMBIENT.breezeStrength * life
    sway.rotation.x = (Math.sin(phase * 4 + 0.4) + 0.4 * Math.sin(phase * 7 + 1.9)) * k * 0.8
    sway.rotation.z = (Math.sin(phase * 5) + 0.35 * Math.sin(phase * 9 + 0.7)) * k
    sway.rotation.y = Math.sin(phase * 2) * k * 1.6
  }, -1)

  return (
    <group scale={MODEL.scale} position={[0, MODEL.y, 0]} rotation={[0, MODEL.rotationY, 0]}>
      <primitive object={sway}>
        <primitive object={scene} />
      </primitive>
    </group>
  )
}

useGLTF.preload(MODEL_URL, false)
