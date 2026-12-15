import { Fragment, useEffect, useLayoutEffect, useMemo } from 'react'
import { createPortal, useFrame } from '@react-three/fiber'
import { MeshTransmissionMaterial, useAnimations, useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import { LOOP_SECONDS } from '../timeline/tracks.js'
import { clamp01, lerp } from '../timeline/easing.js'
import { AMBIENT, BLOOM, IRIS_ANIM_DURATION, MODEL } from './config.js'
import { LOOKS } from './looks.js'

const MODEL_URL = '/Iris_animated.glb'

/** Slider fraction → GLB open time (bud → fully open). */
export function bloomCurve(frac) {
  const u = clamp01((frac - BLOOM.sliderFrom) / (BLOOM.sliderTo - BLOOM.sliderFrom))
  // Slow through the middle of the clip, where the petals actually move
  const even = u + (BLOOM.evenness * Math.sin(2 * Math.PI * u)) / (2 * Math.PI)
  return lerp(BLOOM.bud, BLOOM.open, even)
}

export function bloomAnimTime(s) {
  return lerp(BLOOM.rest, bloomCurve(s.bloomAnimFrac ?? s.bloomFrac), s.bloomWeight)
}

/**
 * Skinned glass iris (lab's GlassMuse): every mesh is bare MTM fed by its own
 * hide-self FBO, plus an additive Fresnel rim. The Compositor owns all
 * rendering — this component only builds materials and registers them.
 */
export function IrisModel({ registry, controller, quality, onReady }) {
  const { scene, animations } = useGLTF(MODEL_URL)
  const { actions, mixer, names } = useAnimations(animations, scene)
  const clipName = actions?.Action ? 'Action' : names?.[0]
  const sway = useMemo(() => new THREE.Group(), [])

  const meshes = useMemo(() => {
    const out = []
    scene.traverse((child) => {
      if (!child.isMesh) return
      child.frustumCulled = false
      out.push(child)
    })
    return out
  }, [scene])

  useEffect(() => {
    const action = clipName && actions?.[clipName]
    if (!action) return
    action.reset()
    action.play()
    action.paused = true
    action.clampWhenFinished = true
  }, [actions, clipName])

  useEffect(() => {
    onReady?.()
  }, [onReady])

  useFrame(() => {
    const s = controller.state
    const action = clipName && actions?.[clipName]
    if (mixer && action) {
      const t = Math.min(Math.max(0, bloomAnimTime(s)), Math.min(IRIS_ANIM_DURATION, action.getClip().duration))
      action.enabled = true
      action.paused = false
      action.time = t
      action.weight = 1
      mixer.update(1e-6)
      action.paused = true
    }

    // Breeze sway — integer cycles per loop so exported videos loop seamlessly
    const w = (2 * Math.PI * controller.ambient) / LOOP_SECONDS
    const k = AMBIENT.breezeStrength
    sway.rotation.x = Math.sin(w * 3 + 0.4) * k * 0.9
    sway.rotation.z = Math.sin(w * 4) * k * 1.15
    sway.rotation.y = Math.sin(w) * k * 0.55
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

function GlassMesh({ host, registry, samples }) {
  const fbo = useMemo(
    () =>
      new THREE.WebGLRenderTarget(32, 32, {
        depthBuffer: true,
        type: THREE.HalfFloatType,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter
      }),
    []
  )

  useLayoutEffect(() => {
    const entry = registry.glass.get(host) ?? {}
    entry.host = host
    entry.fbo = fbo
    registry.glass.set(host, entry)
    return () => {
      registry.glass.delete(host)
      fbo.dispose()
    }
  }, [host, fbo, registry])

  const g = LOOKS.dark.glass
  return createPortal(
    <MeshTransmissionMaterial
      key={samples}
      ref={(m) => {
        const entry = registry.glass.get(host)
        if (entry) entry.material = m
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
      buffer={fbo.texture}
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

function createRimMaterial({ color, power, strength }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uPower: { value: power },
      uStrength: { value: strength }
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        #include <skinbase_vertex>
        #include <beginnormal_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        vNormal = normalize(transformedNormal);
        vViewDir = normalize(-mvPosition.xyz);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uStrength;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), uPower);
        float a = clamp(fres * uStrength, 0.0, 1.0);
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false
  })
}

useGLTF.preload(MODEL_URL, false)
