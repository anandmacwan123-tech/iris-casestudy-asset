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
import { AIR, LEFT_AWAY, LOOP, SHOT } from './shot.js'

const LUT_URL = '/luts/iris-cgi-lut-coral.png'
const RAD = Math.PI / 180
const UP = new THREE.Vector3(0, 1, 0)

/**
 * The glass flower of the metrics animation, by itself (shot.js) and in moving air (airflow.js).
 *
 * @returns {Promise<{ draw: (t: number, quality: object, share?: number) => void }>} draws the
 *   moment at t seconds. Every frame is worked out from scratch, so they can come in any order.
 */
export async function createAmbient(canvas) {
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
  const blow = createAirflow(flower, AIR, LOOP)

  const camera = new THREE.PerspectiveCamera(SHOT.fov, SHOT.aspect, 0.1, 200)
  const fullscreen = createFullscreen()
  const renderer = createGlassRenderer(fullscreen, uniforms)
  const develop = createDevelop()
  const developed = makeLinearTarget()
  const grade = createGrade()
  grade.uniforms.tLut.value = lut.texture3D
  grade.uniforms.uLutSize.value = lut.size

  function aim(t, aspect) {
    const { target, drift, sun } = SHOT
    const phase = (2 * Math.PI * t) / LOOP
    const azimuth = (SHOT.azimuth + drift.azimuth * Math.sin(phase)) * RAD
    const elevation = (SHOT.elevation + drift.elevation * Math.sin(phase + 1.9)) * RAD
    const distance = SHOT.distance * (1 + drift.closer * Math.cos(phase))
    camera.position.setFromSphericalCoords(distance, Math.PI / 2 - elevation, azimuth).add(new THREE.Vector3(...target))
    camera.lookAt(...target)
    // Narrower than 16:9, the same width stays in view
    camera.aspect = aspect
    camera.fov = (2 / RAD) * Math.atan(Math.tan((SHOT.fov * RAD) / 2) * Math.max(1, SHOT.aspect / aspect))
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    const ahead = camera.getWorldDirection(new THREE.Vector3())
    const focus = new THREE.Vector3(...SHOT.focusOn).sub(camera.position).dot(ahead)
    uniforms.uLens.value.set(SHOT.aperture, 1 / focus)
    uniforms.uMiddle.value = distance
    uniforms.uSun.value.set(...sun.from).normalize().applyAxisAngle(UP, sun.sway * RAD * Math.sin(phase + 0.8))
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
      const px = Math.min(height, width / SHOT.aspect) / BLUR.referenceHeight
      const detail = quality.detail * Math.sqrt(share)
      const { dark } = renderer.render(gl, scene, camera, petals, { width, height, px, detail, msaa: quality.msaa, lens: quality.lens })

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
