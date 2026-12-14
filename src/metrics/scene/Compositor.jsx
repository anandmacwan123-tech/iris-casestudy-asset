import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LUTImageLoader } from 'three/addons/loaders/LUTImageLoader.js'
import { FRAME } from '../timeline/tracks.js'
import { BLUR_AMOUNT, FLOWER_BOUNDS, FOCUS, REST_PORTAL, WINDOW_LOOK } from './config.js'
import { COMPILED_LOOKS, applyLook } from './looks.js'

const LUT_URL = '/luts/iris-cgi-lut-coral.png'
const KAWASE_LEVELS = 4

/**
 * Owns the frame (lab FocusPortal, extended):
 *  1. Dark pass  — hide-self refraction captures + scene → linear plate (+ depth)
 *  2. Light pass — same flower in the Light look, only while the window is open
 *  3. Dual-Kawase blur plate for each pass
 *  4. Composite — rest focus portal, depth-of-field, feathered Light window,
 *     soft outside blur → ACES + sRGB
 *  5. Upscale to canvas + LUT grade
 */
export function Compositor({ registry, controller, quality }) {
  const { gl, scene, camera } = useThree()
  const qualityRef = useRef(quality)
  qualityRef.current = quality

  const res = useMemo(() => {
    const dark = makeLinearTarget(true)
    const light = makeLinearTarget(false)
    return {
      dark,
      light,
      darkMips: Array.from({ length: KAWASE_LEVELS }, () => makeLinearTarget(false)),
      lightMips: Array.from({ length: KAWASE_LEVELS }, () => makeLinearTarget(false)),
      composite: makeDisplayTarget(),
      present: makeDisplayTarget(),
      kawaseDown: createKawaseDownMaterial(),
      kawaseUp: createKawaseUpMaterial(),
      compositeMat: createCompositeMaterial(),
      copyMat: createCopyMaterial(),
      lutMat: createLutMaterial(),
      fs: createFullscreen(),
      scratch: {
        css: new THREE.Vector2(),
        db: new THREE.Vector2(),
        viewport: new THREE.Vector4(),
        box: null,
        corners: Array.from({ length: 8 }, () => new THREE.Vector3())
      },
      lutReady: false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    new LUTImageLoader().load(
      LUT_URL,
      (result) => {
        if (cancelled) return result.texture3D.dispose()
        res.lutMat.uniforms.lut.value = result.texture3D
        res.lutMat.uniforms.lutSize.value = result.size
        res.lutReady = true
      },
      undefined,
      (err) => console.error('LUT load failed', err)
    )
    return () => {
      cancelled = true
      res.lutMat.uniforms.lut.value?.dispose()
    }
  }, [res])

  useEffect(
    () => () => {
      for (const rt of [res.dark, res.light, ...res.darkMips, ...res.lightMips, res.composite, res.present]) rt.dispose()
      for (const m of [res.kawaseDown, res.kawaseUp, res.compositeMat, res.copyMat, res.lutMat]) m.dispose()
      res.fs.geo.dispose()
    },
    [res]
  )

  useFrame(() => {
    const s = controller.state
    const q = qualityRef.current
    const { scratch } = res

    const prev = {
      target: gl.getRenderTarget(),
      autoClear: gl.autoClear,
      tone: gl.toneMapping,
      output: gl.outputColorSpace,
      viewport: gl.getViewport(scratch.viewport).clone()
    }

    try {
      gl.getSize(scratch.css)
      gl.getDrawingBufferSize(scratch.db)
      const canvasW = Math.max(2, scratch.db.x)
      const canvasH = Math.max(2, scratch.db.y)
      // Flower plate = drawing buffer, capped in pixel count for live playback
      const fit = Math.min(1, Math.sqrt(q.maxPixels / (canvasW * canvasH)))
      const w = Math.max(2, Math.round(canvasW * fit))
      const h = Math.max(2, Math.round(canvasH * fit))

      resize(res.dark, w, h)
      resize(res.composite, w, h)
      resize(res.present, canvasW, canvasH)
      res.darkMips.forEach((rt, i) => resize(rt, Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))))

      const fw = Math.max(32, Math.floor(w * q.fboScale))
      const fh = Math.max(32, Math.floor(h * q.fboScale))
      for (const entry of registry.glass.values()) if (entry.fbo) resize(entry.fbo, fw, fh)

      gl.autoClear = true
      gl.toneMapping = THREE.NoToneMapping
      gl.outputColorSpace = THREE.LinearSRGBColorSpace

      const needLight = s.windowAlpha > 0.002 && s.lightMix > 0.002

      // ——— 1. Dark (base) pass ———
      renderLook(gl, scene, camera, registry, COMPILED_LOOKS.dark, res.dark)
      const blurLevels = Math.max(1, Math.min(KAWASE_LEVELS, Math.round(BLUR_AMOUNT + 1)))
      const offset = 0.85 + BLUR_AMOUNT * 0.35
      const darkSoft = kawase(gl, res, res.dark, res.darkMips, blurLevels, offset)

      // ——— 2. Light pass (window only) ———
      let lightSharp = res.dark.texture
      let lightSoft = darkSoft
      if (needLight) {
        resize(res.light, w, h)
        res.lightMips.forEach((rt, i) => resize(rt, Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))))
        renderLook(gl, scene, camera, registry, COMPILED_LOOKS.light, res.light)
        lightSharp = res.light.texture
        lightSoft = kawase(gl, res, res.light, res.lightMips, blurLevels, offset)
      }
      // Leave the scene in its base look (e.g. for anything rendering outside this loop)
      if (needLight) applyLook(COMPILED_LOOKS.dark, registry, scene)

      // ——— 3. Depth of field band through the flower ———
      const span = flowerDepthSpan(registry, camera, scratch)
      const focusDist = span ? span.near + (span.far - span.near) * lerpFocus(s.focusFrac) : 9
      const focusRange = span ? Math.max(0.05, (span.far - span.near) * FOCUS.rangeFrac) : 1

      // ——— 4. Composite ———
      const u = res.compositeMat.uniforms
      u.tSharp.value = res.dark.texture
      u.tBlur.value = darkSoft
      u.tLightSharp.value = lightSharp
      u.tLightBlur.value = lightSoft
      u.tDepth.value = res.dark.depthTexture
      u.uAspect.value = w / Math.max(1, h)
      u.uExposure.value = gl.toneMappingExposure
      u.uNear.value = camera.near
      u.uFar.value = camera.far
      u.uRestCircle.value = REST_PORTAL.circle
      u.uRestCenterY.value = REST_PORTAL.centerY
      u.uRestFeather.value = REST_PORTAL.feather
      u.uRestAmount.value = REST_PORTAL.amount
      u.uDof.value = s.focusWeight
      u.uFocusDist.value = focusDist
      u.uFocusRange.value = focusRange
      u.uWindowOpacity.value = s.windowAlpha
      u.uWindowCenter.value.set(s.windowCX / FRAME.width, 1 - s.windowCY / FRAME.height)
      u.uWindowRadius.value = s.windowR / FRAME.height
      // Crisp edge: ~1 plate pixel of anti-aliasing, hidden under the ring stroke
      u.uWindowFeather.value = WINDOW_LOOK.edgePx / h
      u.uOutsideBlur.value = WINDOW_LOOK.outsideBlur * s.outsideBlurMix
      u.uLightMix.value = needLight ? s.lightMix : 0

      gl.setRenderTarget(res.composite)
      gl.clear()
      res.fs.mesh.material = res.compositeMat
      gl.render(res.fs.scene, res.fs.camera)

      // ——— 5. Upscale + LUT grade at canvas resolution ———
      const lut = res.lutReady && res.lutMat.uniforms.lutSize.value > 0
      res.copyMat.uniforms.tMap.value = res.composite.texture
      if (lut) {
        gl.setRenderTarget(res.present)
        gl.clear()
        res.fs.mesh.material = res.copyMat
        gl.render(res.fs.scene, res.fs.camera)
        res.lutMat.uniforms.tDiffuse.value = res.present.texture
        res.lutMat.uniforms.intensity.value = 1
        gl.setRenderTarget(null)
        gl.clear()
        res.fs.mesh.material = res.lutMat
      } else {
        gl.setRenderTarget(null)
        gl.clear()
        res.fs.mesh.material = res.copyMat
      }
      gl.render(res.fs.scene, res.fs.camera)
    } finally {
      gl.setRenderTarget(prev.target)
      gl.setViewport(prev.viewport)
      gl.autoClear = prev.autoClear
      gl.toneMapping = prev.tone
      gl.outputColorSpace = prev.output
    }
  }, 1)

  return null
}

function lerpFocus(frac) {
  // Slider 112/578 → 465/578 sweeps the focus plane from near petal to far stem
  const u = (frac - 112 / 578) / ((465 - 112) / 578)
  return FOCUS.nearFrac + (FOCUS.farFrac - FOCUS.nearFrac) * Math.min(1.2, Math.max(-0.2, u))
}

/** Hide-self captures for every glass mesh, then the full scene, in one look. */
function renderLook(gl, scene, camera, registry, look, target) {
  applyLook(look, registry, scene)
  for (const entry of registry.glass.values()) {
    if (!entry.fbo) continue
    const { host, rim } = entry
    const prevVisible = host.visible
    const prevRim = rim?.visible
    host.visible = false
    if (rim) rim.visible = false
    gl.setRenderTarget(entry.fbo)
    gl.clear()
    gl.render(scene, camera)
    host.visible = prevVisible
    if (rim) rim.visible = prevRim
  }
  gl.setRenderTarget(target)
  gl.clear()
  gl.render(scene, camera)
}

/** Near/far camera distance of the flower's bounding box (for the focus plane). */
function flowerDepthSpan(registry, camera, scratch) {
  if (registry.glass.size === 0) return null
  const { min, max } = FLOWER_BOUNDS
  let near = Infinity
  let far = -Infinity
  let i = 0
  for (const x of [min.x, max.x])
    for (const y of [min.y, max.y])
      for (const z of [min.z, max.z]) {
        const v = scratch.corners[i++].set(x, y, z).applyMatrix4(camera.matrixWorldInverse)
        const d = -v.z
        if (d < near) near = d
        if (d > far) far = d
      }
  return { near: Math.max(camera.near, near), far }
}

function resize(rt, w, h) {
  if (rt.width !== w || rt.height !== h) rt.setSize(w, h)
}

function kawase(gl, res, src, mips, levels, offset) {
  let from = src
  for (let i = 0; i < levels; i++) {
    blit(gl, res.fs, res.kawaseDown, from.texture, mips[i], from, offset)
    from = mips[i]
  }
  for (let i = levels - 1; i > 0; i--) {
    blit(gl, res.fs, res.kawaseUp, mips[i].texture, mips[i - 1], mips[i], offset)
  }
  return mips[0].texture
}

function blit(gl, fs, material, input, output, inputRt, offset) {
  material.uniforms.tMap.value = input
  material.uniforms.uHalfPixel.value.set(0.5 / inputRt.width, 0.5 / inputRt.height)
  material.uniforms.uOffset.value = offset
  fs.mesh.material = material
  gl.setRenderTarget(output)
  gl.clear()
  gl.render(fs.scene, fs.camera)
}

function makeLinearTarget(withDepthTexture) {
  const rt = new THREE.WebGLRenderTarget(2, 2, {
    samples: 0,
    depthBuffer: true,
    stencilBuffer: false,
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    colorSpace: THREE.LinearSRGBColorSpace
  })
  if (withDepthTexture) {
    rt.depthTexture = new THREE.DepthTexture(2, 2)
    rt.depthTexture.type = THREE.UnsignedIntType
  }
  return rt
}

function makeDisplayTarget() {
  return new THREE.WebGLRenderTarget(2, 2, {
    samples: 0,
    depthBuffer: false,
    stencilBuffer: false,
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    colorSpace: THREE.NoColorSpace
  })
}

function createFullscreen() {
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const geo = new THREE.PlaneGeometry(2, 2)
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial())
  mesh.frustumCulled = false
  scene.add(mesh)
  return { scene, camera, mesh, geo }
}

const FS_VERTEX = /* glsl */ `
  attribute vec3 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

function createCopyMaterial() {
  return new THREE.RawShaderMaterial({
    uniforms: { tMap: { value: null } },
    vertexShader: FS_VERTEX,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tMap;
      varying vec2 vUv;
      void main() { gl_FragColor = texture2D(tMap, vUv); }
    `,
    depthTest: false,
    depthWrite: false
  })
}

function createKawaseDownMaterial() {
  return new THREE.RawShaderMaterial({
    uniforms: {
      tMap: { value: null },
      uHalfPixel: { value: new THREE.Vector2() },
      uOffset: { value: 1 }
    },
    vertexShader: FS_VERTEX,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tMap;
      uniform vec2 uHalfPixel;
      uniform float uOffset;
      varying vec2 vUv;
      void main() {
        vec2 off = uHalfPixel * uOffset;
        vec4 sum = texture2D(tMap, vUv) * 4.0;
        sum += texture2D(tMap, vUv - off);
        sum += texture2D(tMap, vUv + off);
        sum += texture2D(tMap, vUv + vec2(off.x, -off.y));
        sum += texture2D(tMap, vUv + vec2(-off.x, off.y));
        gl_FragColor = sum / 8.0;
      }
    `,
    depthTest: false,
    depthWrite: false
  })
}

function createKawaseUpMaterial() {
  return new THREE.RawShaderMaterial({
    uniforms: {
      tMap: { value: null },
      uHalfPixel: { value: new THREE.Vector2() },
      uOffset: { value: 1 }
    },
    vertexShader: FS_VERTEX,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tMap;
      uniform vec2 uHalfPixel;
      uniform float uOffset;
      varying vec2 vUv;
      void main() {
        vec2 off = uHalfPixel * uOffset;
        vec4 sum = texture2D(tMap, vUv + vec2(-off.x * 2.0, 0.0));
        sum += texture2D(tMap, vUv + vec2(-off.x, off.y)) * 2.0;
        sum += texture2D(tMap, vUv + vec2(0.0, off.y * 2.0));
        sum += texture2D(tMap, vUv + vec2(off.x, off.y)) * 2.0;
        sum += texture2D(tMap, vUv + vec2(off.x * 2.0, 0.0));
        sum += texture2D(tMap, vUv + vec2(off.x, -off.y)) * 2.0;
        sum += texture2D(tMap, vUv + vec2(0.0, -off.y * 2.0));
        sum += texture2D(tMap, vUv + vec2(-off.x, -off.y)) * 2.0;
        gl_FragColor = sum / 12.0;
      }
    `,
    depthTest: false,
    depthWrite: false
  })
}

/** Same maths as three/addons LUTPass — applied after upscale. */
function createLutMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      lut: { value: null },
      lutSize: { value: 0 },
      intensity: { value: 1 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float lutSize;
      uniform sampler3D lut;
      uniform float intensity;
      uniform sampler2D tDiffuse;
      varying vec2 vUv;
      void main() {
        vec4 val = texture2D(tDiffuse, vUv);
        float pixelWidth = 1.0 / lutSize;
        float halfPixelWidth = 0.5 / lutSize;
        vec3 uvw = vec3(halfPixelWidth) + val.rgb * (1.0 - pixelWidth);
        vec4 lutVal = vec4(texture(lut, uvw).rgb, val.a);
        gl_FragColor = vec4(mix(val, lutVal, intensity));
      }
    `,
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  })
}

function createCompositeMaterial() {
  return new THREE.RawShaderMaterial({
    uniforms: {
      tSharp: { value: null },
      tBlur: { value: null },
      tLightSharp: { value: null },
      tLightBlur: { value: null },
      tDepth: { value: null },
      uAspect: { value: 1 },
      uExposure: { value: 1 },
      uNear: { value: 0.1 },
      uFar: { value: 200 },
      uRestCircle: { value: 0.5 },
      uRestCenterY: { value: 0.5 },
      uRestFeather: { value: 0.33 },
      uRestAmount: { value: 1 },
      uDof: { value: 0 },
      uFocusDist: { value: 9 },
      uFocusRange: { value: 1 },
      uWindowOpacity: { value: 0 },
      uWindowCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uWindowRadius: { value: 0.374 },
      uWindowFeather: { value: 0.04 },
      uOutsideBlur: { value: 0.5 },
      uLightMix: { value: 0 }
    },
    vertexShader: FS_VERTEX,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tSharp;
      uniform sampler2D tBlur;
      uniform sampler2D tLightSharp;
      uniform sampler2D tLightBlur;
      uniform sampler2D tDepth;
      uniform float uAspect;
      uniform float uExposure;
      uniform float uNear;
      uniform float uFar;
      uniform float uRestCircle;
      uniform float uRestCenterY;
      uniform float uRestFeather;
      uniform float uRestAmount;
      uniform float uDof;
      uniform float uFocusDist;
      uniform float uFocusRange;
      uniform float uWindowOpacity;
      uniform vec2 uWindowCenter;
      uniform float uWindowRadius;
      uniform float uWindowFeather;
      uniform float uOutsideBlur;
      uniform float uLightMix;
      varying vec2 vUv;

      vec3 ACESFilmic(vec3 x) {
        return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
      }

      vec3 linearToSRGB(vec3 value) {
        return mix(
          pow(value, vec3(0.41666)) * 1.055 - vec3(0.055),
          value * 12.92,
          vec3(lessThanEqual(value, vec3(0.0031308)))
        );
      }

      float viewDistance(float d) {
        float z = d * 2.0 - 1.0;
        return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
      }

      void main() {
        vec3 sharpCol = texture2D(tSharp, vUv).rgb;
        vec3 softCol = texture2D(tBlur, vUv).rgb;

        // Lab's resting focus portal — sharp centre, soft edges
        vec2 q = vUv - vec2(0.5, uRestCenterY);
        q.x *= uAspect;
        float rest = smoothstep(max(0.0, uRestCircle - uRestFeather), uRestCircle, length(q)) * uRestAmount;

        // Depth of field — circle of confusion around the focus plane
        float dist = viewDistance(texture2D(tDepth, vUv).r);
        float coc = smoothstep(0.0, 1.0, clamp(abs(dist - uFocusDist) / uFocusRange, 0.0, 1.0)) * uDof;

        // Magnifying-glass window — feathered edge, fades in with the ring
        vec2 p = vUv - uWindowCenter;
        p.x *= uAspect;
        float inside = 1.0 - smoothstep(uWindowRadius - uWindowFeather, uWindowRadius, length(p));
        float win = inside * uWindowOpacity;

        // Outside the window: base look, blur fading in as the circle opens
        float outsideSoft = max(rest * (1.0 - uDof), uOutsideBlur);
        vec3 outsideCol = mix(sharpCol, softCol, outsideSoft);

        // Inside: the same flower, in the Light look (or base look once toggled to DARK)
        vec3 baseInside = mix(sharpCol, softCol, coc);
        vec3 lightInside = mix(texture2D(tLightSharp, vUv).rgb, texture2D(tLightBlur, vUv).rgb, coc);
        // Focus: whatever sits on the focal plane comes through vivid and crisp;
        // everything off it dissolves into the pale Light filter
        lightInside = mix(lightInside, sharpCol, (1.0 - coc) * uDof * 0.9);
        vec3 insideCol = mix(baseInside, lightInside, uLightMix);

        vec3 color = mix(outsideCol, insideCol, win);
        color *= uExposure;
        color = ACESFilmic(color);
        color = linearToSRGB(color);
        gl_FragColor = vec4(color, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false
  })
}
