import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LUTImageLoader } from 'three/addons/loaders/LUTImageLoader.js'
import { layoutFor } from '../layout.js'
import { BLUR, FOCUS, REST_PORTAL, WINDOW_LOOK } from './config.js'
import { COMPILED_LOOKS, applyLook } from './looks.js'

const LUT_URL = '/luts/iris-cgi-lut-coral.png'
/** Deepest Kawase downsample (covers BLUR.levels plus ~3 octaves of output size). */
const MAX_DOWN = 8

/**
 * Owns the frame (lab FocusPortal, extended):
 *  1. Dark pass  — hide-self refraction captures + scene → linear plate (+ depth)
 *  2. Light pass — same flower in the Light look, only while the window is open
 *  3. Blur pyramid per pass (dual Kawase, BLUR.levels radii, resolution-proportional)
 *  4. Composite — thin-lens depth of field, crisp Light window that grows with
 *     the ring, blur outside it growing in → ACES + sRGB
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
      darkPyr: makePyramid(),
      lightPyr: makePyramid(),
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
        viewport: new THREE.Vector4()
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
      for (const rt of [res.dark, res.light, ...pyramidTargets(res.darkPyr), ...pyramidTargets(res.lightPyr), res.composite, res.present])
        rt.dispose()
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

      const fw = Math.max(32, Math.floor(w * q.fboScale))
      const fh = Math.max(32, Math.floor(h * q.fboScale))
      for (const entry of registry.glass.values()) if (entry.fbo) resize(entry.fbo, fw, fh)

      gl.autoClear = true
      gl.toneMapping = THREE.NoToneMapping
      gl.outputColorSpace = THREE.LinearSRGBColorSpace

      const needLight = s.windowAlpha > 0.002 && s.lightMix > 0.002
      // Where the Figma composition sits in this frame (any aspect ratio)
      const L = layoutFor(w, h)

      // ——— 1. Dark (base) pass + its blur pyramid ———
      renderLook(gl, scene, camera, registry, COMPILED_LOOKS.dark, res.dark)
      const plan = pyramidPlan(L.compHeight)
      const darkLevels = buildPyramid(gl, res, res.dark, res.darkPyr, plan, w, h)

      // ——— 2. Light pass (window only) ———
      let lightSharp = res.dark.texture
      let lightLevels = darkLevels
      if (needLight) {
        resize(res.light, w, h)
        renderLook(gl, scene, camera, registry, COMPILED_LOOKS.light, res.light)
        lightSharp = res.light.texture
        lightLevels = buildPyramid(gl, res, res.light, res.lightPyr, plan, w, h)
        // Leave the scene in its base look (e.g. for anything rendering outside this loop)
        applyLook(COMPILED_LOOKS.dark, registry, scene)
      }

      // ——— 3. Composite ———
      const u = res.compositeMat.uniforms
      u.tSharp.value = res.dark.texture
      u.tLightSharp.value = lightSharp
      for (let i = 0; i < BLUR.levels; i++) {
        u[`tD${i + 1}`].value = darkLevels[i]
        u[`tL${i + 1}`].value = lightLevels[i]
      }
      u.tDepth.value = res.dark.depthTexture
      u.uAspect.value = w / Math.max(1, h)
      u.uExposure.value = gl.toneMappingExposure
      u.uNear.value = camera.near
      u.uFar.value = camera.far
      // Rest portal is sized on the composition, not the (possibly taller) frame
      const compK = L.compHeight / h
      u.uRestCircle.value = REST_PORTAL.circle * compK
      u.uRestCenterY.value = (L.oy + REST_PORTAL.centerY * L.compHeight) / h
      u.uRestFeather.value = REST_PORTAL.feather * compK
      u.uRestLevel.value = REST_PORTAL.blurLevel
      u.uDof.value = s.focusWeight
      u.uFocusDist.value = focusDistance(s.focusLensFrac ?? s.focusFrac)
      u.uMaxBlurPx.value = FOCUS.maxBlurPx
      u.uSharpPx.value = FOCUS.sharpPx
      u.uLevelRadiusPx.value = BLUR.levelRadiusPx
      u.uWindowOpacity.value = s.windowAlpha
      // Ring travels up from the bottom edge; the window follows it exactly
      const winCY = s.windowCY + L.bottom * (1 - (s.windowTravel ?? 1))
      u.uWindowCenter.value.set((L.ox + s.windowCX * L.scale) / w, 1 - (L.oy + winCY * L.scale) / h)
      u.uWindowRadius.value = (s.windowR * L.scale) / h
      // Crisp edge: ~1 plate pixel of anti-aliasing, hidden under the ring stroke
      u.uWindowFeather.value = WINDOW_LOOK.edgePx / h
      u.uOutsideLevel.value = WINDOW_LOOK.outsideBlurLevel * s.outsideBlurMix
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

/**
 * Slider → focal distance. Interpolated in dioptres (1/d), like a lens focus
 * ring: the near end gets finer control, where depth changes fastest.
 */
function focusDistance(frac) {
  const u = Math.min(1.15, Math.max(-0.15, (frac - 112 / 578) / ((465 - 112) / 578)))
  const inv = 1 / FOCUS.nearDist + (1 / FOCUS.farDist - 1 / FOCUS.nearDist) * u
  return 1 / Math.max(1e-3, inv)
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

function resize(rt, w, h) {
  if (rt.width !== w || rt.height !== h) rt.setSize(w, h)
}

function makePyramid() {
  return {
    down: Array.from({ length: MAX_DOWN }, () => makeLinearTarget(false)),
    scratch: Array.from({ length: MAX_DOWN }, () => makeLinearTarget(false)),
    final: Array.from({ length: BLUR.levels + 1 }, () => makeLinearTarget(false))
  }
}

function pyramidTargets(p) {
  return [...p.down, ...p.scratch, ...p.final]
}

/**
 * Keep blur radii proportional to the composition: at 2× the reference height
 * every level goes one octave deeper; the fractional rest goes into the tap offset.
 */
function pyramidPlan(compHeight) {
  const shift = Math.log2(compHeight / BLUR.referenceHeight)
  const n = Math.round(shift)
  return { n, offset: BLUR.offset * 2 ** (shift - n) }
}

/**
 * Dual-Kawase pyramid: one shared downsample chain, then level j is upsampled
 * from depth j (+ the resolution shift) back to half resolution. Returns
 * BLUR.levels textures of increasing blur radius (radius ≈ levelRadiusPx·2^j − …).
 */
function buildPyramid(gl, res, src, set, plan, w, h) {
  const deepest = Math.max(0, Math.min(MAX_DOWN, BLUR.levels + plan.n))
  let from = src
  for (let i = 0; i < deepest; i++) {
    resize(set.down[i], Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)))
    blit(gl, res.fs, res.kawaseDown, from.texture, set.down[i], from, plan.offset)
    from = set.down[i]
  }
  const out = []
  for (let j = 1; j <= BLUR.levels; j++) {
    const k = Math.max(0, Math.min(deepest, j + plan.n))
    if (k === 0) {
      out.push(src.texture)
      continue
    }
    let f = set.down[k - 1]
    for (let i = k - 2; i >= 0; i--) {
      const target = i === 0 ? set.final[j] : set.scratch[i]
      resize(target, set.down[i].width, set.down[i].height)
      blit(gl, res.fs, res.kawaseUp, f.texture, target, f, plan.offset)
      f = target
    }
    out.push(f.texture)
  }
  return out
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
  const levelUniforms = {}
  for (let i = 1; i <= BLUR.levels; i++) {
    levelUniforms[`tD${i}`] = { value: null }
    levelUniforms[`tL${i}`] = { value: null }
  }
  return new THREE.RawShaderMaterial({
    uniforms: {
      tSharp: { value: null },
      tLightSharp: { value: null },
      ...levelUniforms,
      tDepth: { value: null },
      uAspect: { value: 1 },
      uExposure: { value: 1 },
      uNear: { value: 0.1 },
      uFar: { value: 200 },
      uRestCircle: { value: 0.5 },
      uRestCenterY: { value: 0.5 },
      uRestFeather: { value: 0.33 },
      uRestLevel: { value: 1.8 },
      uDof: { value: 0 },
      uFocusDist: { value: 3 },
      uMaxBlurPx: { value: 16 },
      uSharpPx: { value: 0.6 },
      uLevelRadiusPx: { value: 1.5 },
      uWindowOpacity: { value: 0 },
      uWindowCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uWindowRadius: { value: 0.374 },
      uWindowFeather: { value: 0.001 },
      uOutsideLevel: { value: 0 },
      uLightMix: { value: 0 }
    },
    vertexShader: FS_VERTEX,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tSharp;
      uniform sampler2D tD1;
      uniform sampler2D tD2;
      uniform sampler2D tD3;
      uniform sampler2D tD4;
      uniform sampler2D tLightSharp;
      uniform sampler2D tL1;
      uniform sampler2D tL2;
      uniform sampler2D tL3;
      uniform sampler2D tL4;
      uniform sampler2D tDepth;
      uniform float uAspect;
      uniform float uExposure;
      uniform float uNear;
      uniform float uFar;
      uniform float uRestCircle;
      uniform float uRestCenterY;
      uniform float uRestFeather;
      uniform float uRestLevel;
      uniform float uDof;
      uniform float uFocusDist;
      uniform float uMaxBlurPx;
      uniform float uSharpPx;
      uniform float uLevelRadiusPx;
      uniform float uWindowOpacity;
      uniform vec2 uWindowCenter;
      uniform float uWindowRadius;
      uniform float uWindowFeather;
      uniform float uOutsideLevel;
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

      // Continuous blur: level 0 = sharp, level n ≈ radius levelRadiusPx·(2ⁿ − 1)
      vec3 pyramid(vec3 c0, vec3 c1, vec3 c2, vec3 c3, vec3 c4, float level) {
        vec3 c = mix(c0, c1, clamp(level, 0.0, 1.0));
        c = mix(c, c2, clamp(level - 1.0, 0.0, 1.0));
        c = mix(c, c3, clamp(level - 2.0, 0.0, 1.0));
        return mix(c, c4, clamp(level - 3.0, 0.0, 1.0));
      }

      void main() {
        vec3 d0 = texture2D(tSharp, vUv).rgb;
        vec3 d1 = texture2D(tD1, vUv).rgb;
        vec3 d2 = texture2D(tD2, vUv).rgb;
        vec3 d3 = texture2D(tD3, vUv).rgb;
        vec3 d4 = texture2D(tD4, vUv).rgb;

        // Thin-lens circle of confusion: radius ∝ |d − focus| / d
        float dist = viewDistance(texture2D(tDepth, vUv).r);
        float cocPx = max(0.0, uMaxBlurPx * abs(dist - uFocusDist) / max(dist, 1e-3) - uSharpPx);
        float dofLevel = uDof * log2(1.0 + cocPx / uLevelRadiusPx);

        // Lab's resting focus portal — sharp centre, soft edges (hands over to the lens)
        vec2 q = vUv - vec2(0.5, uRestCenterY);
        q.x *= uAspect;
        float rest = smoothstep(max(0.0, uRestCircle - uRestFeather), uRestCircle, length(q));

        // Window = the active ring: crisp edge, grows and shrinks with it
        vec2 p = vUv - uWindowCenter;
        p.x *= uAspect;
        float inside = 1.0 - smoothstep(uWindowRadius - uWindowFeather, uWindowRadius, length(p));
        float win = inside * uWindowOpacity;

        // Outside: the base look, blur growing in as the circle opens
        float outsideLevel = max(max(rest * uRestLevel * (1.0 - uDof), uOutsideLevel), dofLevel);
        vec3 outsideCol = pyramid(d0, d1, d2, d3, d4, outsideLevel);

        // Inside: the Light look (or base look once toggled to DARK), seen through the lens
        vec3 baseInside = pyramid(d0, d1, d2, d3, d4, dofLevel);
        vec3 lightInside = pyramid(
          texture2D(tLightSharp, vUv).rgb, texture2D(tL1, vUv).rgb, texture2D(tL2, vUv).rgb,
          texture2D(tL3, vUv).rgb, texture2D(tL4, vUv).rgb, dofLevel
        );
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
