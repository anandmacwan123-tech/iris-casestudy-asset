import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { LUTImageLoader } from 'three/addons/loaders/LUTImageLoader.js'
import { makeBloomClip } from '../metrics/scene/bloomClip.js'
import { BLOOM_POSES, BLUR, MODEL } from '../metrics/scene/config.js'
import { createGlassUniforms } from '../metrics/scene/glass.js'
import { MODEL_URL, makeGlassFlower } from '../metrics/scene/glassFlower.js'
import { createGlassRenderer } from '../metrics/scene/glassRenderer.js'
import { createDevelop, createFullscreen, createGrade, makeLinearTarget, resize } from '../metrics/scene/passes.js'
import { createAirflow } from './airflow.js'
import { AIR, LEFT_AWAY } from './shot.js'

const LUT_URL = '/luts/iris-cgi-lut-coral.png'
const RAD = Math.PI / 180
const UP = new THREE.Vector3(0, 1, 0)

/**
 * The glass flower of the metrics animation, by itself and in moving air (airflow.js).
 *
 * @param {object} shot one of SHOTS (shot.js)
 * @returns {Promise<{ draw: (t: number, quality: object, share?: number) => void }>} draws the
 *   moment at t seconds. Every frame is worked out from scratch, so they can come in any order.
 */
export async function createAmbient(canvas, shot) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
  gl.autoClear = false
  gl.toneMapping = THREE.NoToneMapping
  gl.outputColorSpace = THREE.LinearSRGBColorSpace

  const [{ scene: model, animations }, lut] = await Promise.all([
    new GLTFLoader().loadAsync(MODEL_URL),
    new Promise((resolve, reject) => new LUTImageLoader().load(LUT_URL, resolve, undefined, reject))
  ])

  // The open flower, without its leaves
  const mixer = new THREE.AnimationMixer(model)
  const bloom = mixer.clipAction(makeBloomClip(THREE.AnimationClip.findByName(animations, 'Action'), BLOOM_POSES))
  bloom.play()
  bloom.time = 1
  mixer.update(0)
  for (const part of [...model.getObjectsByProperty('isSkinnedMesh', true)]) if (LEFT_AWAY.test(part.name)) part.removeFromParent()

  const scene = new THREE.Scene()
  const flower = new THREE.Group()
  flower.scale.setScalar(MODEL.scale)
  flower.position.y = MODEL.y
  flower.rotation.y = MODEL.rotationY
  scene.add(flower.add(model))

  const uniforms = createGlassUniforms()
  const petals = makeGlassFlower(model, uniforms, { throughLens: true })
  const blow = createAirflow(flower, AIR, AIR.loop)

  const camera = new THREE.PerspectiveCamera(shot.fov, shot.aspect, 0.1, 200)
  const fullscreen = createFullscreen()
  const renderer = createGlassRenderer(fullscreen, uniforms)
  const develop = createDevelop()
  const developed = makeLinearTarget()
  const grade = createGrade()
  grade.uniforms.tLut.value = lut.texture3D
  grade.uniforms.uLutSize.value = lut.size

  function aim(t, aspect) {
    const { target, sun } = shot
    const phase = (2 * Math.PI * t) / shot.loop
    const { azimuth, elevation, distance, nearer = 0 } = shot.path(phase)
    camera.position.setFromSphericalCoords(distance, Math.PI / 2 - elevation * RAD, azimuth * RAD).add(new THREE.Vector3(...target))
    camera.lookAt(...target)
    // Narrower than 16:9, the same width stays in view
    camera.aspect = aspect
    camera.fov = (2 / RAD) * Math.atan(Math.tan((shot.fov * RAD) / 2) * Math.max(1, shot.aspect / aspect))
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    const ahead = camera.getWorldDirection(new THREE.Vector3())
    const focus = new THREE.Vector3(...shot.focusOn).sub(camera.position).dot(ahead) - nearer
    uniforms.uLens.value.set(shot.aperture, 1 / focus)
    uniforms.uMiddle.value = distance
    const turn = sun.sway * Math.sin(phase + 0.8) + (sun.withCamera ? azimuth : 0)
    uniforms.uSun.value.set(...sun.from).normalize().applyAxisAngle(UP, turn * RAD)
  }

  return {
    draw(t, quality, share = 1) {
      const { x, y } = gl.getDrawingBufferSize(new THREE.Vector2())
      const fit = Math.sqrt((Math.min(x * y, quality.maxPixels) * share) / (x * y))
      const width = Math.max(2, Math.round(x * fit))
      const height = Math.max(2, Math.round(y * fit))
      aim(t, x / y)
      blow(t)
      // Blur belongs to the 16:9 picture, whatever the shape of the frame
      const px = Math.min(height, width / shot.aspect) / BLUR.referenceHeight
      const detail = quality.detail * Math.sqrt(share)
      const { dark } = renderer.render(gl, scene, camera, petals, { width, height, px, detail, msaa: quality.msaa, lens: quality.lens, shallow: shot.shallow })

      resize(developed, width, height)
      develop.uniforms.tMap.value = dark
      fullscreen.draw(gl, develop, developed)
      grade.uniforms.tMap.value = developed.texture
      fullscreen.draw(gl, grade, null)
    },
    setSize(width, height, pixelRatio) {
      gl.setPixelRatio(pixelRatio)
      gl.setSize(width, height, false)
    }
  }
}
