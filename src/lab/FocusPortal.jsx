import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LUTImageLoader } from 'three/addons/loaders/LUTImageLoader.js'
import { useRecording } from './recording/RecordingContext.jsx'

const LUT_URL = '/luts/iris-cgi-lut-coral.png'

/** Logical short-side presets (CSS px) — multiplied by renderer DPR for buffer pixels. */
export const RENDER_SIZE_PRESETS = {
  Native: 0,
  '120p': 120,
  '256p': 256,
  '480p': 480,
  '720p': 720,
  '1080p': 1080
}

/** Largest preset ≤ shortest CSS edge (e.g. 800 → 720p). Falls back to 120p. */
export function pickDefaultRenderSize(shortCss) {
  const ranked = [1080, 720, 480, 256, 120]
  for (const p of ranked) {
    if (p <= shortCss) return `${p}p`
  }
  return '120p'
}

/**
 * Flower composites at a video-like buffer, then scales into the canvas.
 * LUT grade runs last at canvas resolution so future crisp overlays can sit on top.
 */
export function FocusPortal({
  enabled = true,
  circle = 0.61,
  circleCenterY = 0.5,
  feather = 0.33,
  blur = 1.72,
  lutEnabled = false,
  lutIntensity = 1,
  renderSize = '720p'
}) {
  const { gl, scene, camera } = useThree()
  const recording = useRecording()
  const propsRef = useRef({
    enabled,
    circle,
    circleCenterY,
    feather,
    blur,
    lutEnabled,
    lutIntensity,
    renderSize
  })
  propsRef.current = {
    enabled,
    circle,
    circleCenterY,
    feather,
    blur,
    lutEnabled,
    lutIntensity,
    renderSize
  }

  const scratch = useRef({
    db: new THREE.Vector2(),
    css: new THREE.Vector2(),
    viewport: new THREE.Vector4(),
    size: { w: 2, h: 2 },
    canvas: { w: 2, h: 2 }
  }).current
  const [lutReady, setLutReady] = useState(false)

  const targets = useMemo(() => {
    const sharp = makeLinearTarget(2, 2)
    // Dual Kawase pyramid: 1/2 → 1/4 → 1/8 → 1/16
    const kawaseMips = [0, 1, 2, 3].map(() => makeLinearTarget(2, 2))
    // Tonemapped flower plate (video-sized)
    const composite = makeDisplayTarget(2, 2)
    // Full-canvas plate after upscale (grade reads this)
    const present = makeDisplayTarget(2, 2)
    return { sharp, kawaseMips, composite, present }
  }, [])

  const kawaseDownMat = useMemo(() => createKawaseDownMaterial(), [])
  const kawaseUpMat = useMemo(() => createKawaseUpMaterial(), [])
  const compositeMat = useMemo(() => createCompositeMaterial(), [])
  const copyMat = useMemo(() => createCopyMaterial(), [])
  const lutMat = useMemo(() => createLutMaterial(), [])
  const fs = useMemo(() => createFullscreen(), [])
  const lutTextureRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    const loader = new LUTImageLoader()
    loader.load(
      LUT_URL,
      (result) => {
        if (cancelled) {
          result.texture3D.dispose()
          return
        }
        lutTextureRef.current = result.texture3D
        lutMat.uniforms.lut.value = result.texture3D
        lutMat.uniforms.lutSize.value = result.size
        setLutReady(true)
      },
      undefined,
      (err) => console.error('LUT load failed', err)
    )
    return () => {
      cancelled = true
      lutTextureRef.current?.dispose()
      lutTextureRef.current = null
    }
  }, [lutMat])

  useEffect(() => {
    return () => {
      targets.sharp.dispose()
      for (const mip of targets.kawaseMips) mip.dispose()
      targets.composite.dispose()
      targets.present.dispose()
      kawaseDownMat.dispose()
      kawaseUpMat.dispose()
      compositeMat.dispose()
      copyMat.dispose()
      lutMat.dispose()
      fs.geo.dispose()
    }
  }, [targets, kawaseDownMat, kawaseUpMat, compositeMat, copyMat, lutMat, fs])

  useFrame(() => {
    const props = propsRef.current
    let on = props.enabled
    let cir = props.circle
    let centerY = props.circleCenterY
    let featherAmt = props.feather
    let blurAmt = props.blur
    let useLut = props.lutEnabled
    let intensity = props.lutIntensity
    let sizeKey = props.renderSize

    if (recording.timelineReady) {
      const s = recording.stateRef.current
      on = s.focusEnabled
      cir = s.focusCircle
      centerY = s.focusCenterY ?? 0.5
      featherAmt = s.focusFeather
      blurAmt = s.focusBlur
    }

    const { sharp, kawaseMips, composite, present } = targets

    const prevTarget = gl.getRenderTarget()
    const prevAutoClear = gl.autoClear
    const prevTone = gl.toneMapping
    const prevOutput = gl.outputColorSpace
    const prevViewport = gl.getViewport(scratch.viewport)
    const exposure = gl.toneMappingExposure
    const dpr = gl.getPixelRatio()

    try {
      // CSS size for aspect / setViewport; drawing-buffer size for RT pixels
      gl.getSize(scratch.css)
      gl.getDrawingBufferSize(scratch.db)
      const cssW = Math.max(1, scratch.css.x)
      const cssH = Math.max(1, scratch.css.y)
      const canvasW = Math.max(2, scratch.db.x)
      const canvasH = Math.max(2, scratch.db.y)
      scratch.canvas.w = canvasW
      scratch.canvas.h = canvasH

      const shortLogical = RENDER_SIZE_PRESETS[sizeKey] ?? RENDER_SIZE_PRESETS['720p']
      const { w, h } = resolveCompositeSize(cssW, cssH, canvasW, canvasH, shortLogical, dpr)
      scratch.size.w = w
      scratch.size.h = h

      if (sharp.width !== w || sharp.height !== h) sharp.setSize(w, h)
      if (composite.width !== w || composite.height !== h) composite.setSize(w, h)
      if (present.width !== canvasW || present.height !== canvasH) present.setSize(canvasW, canvasH)

      for (let i = 0; i < kawaseMips.length; i++) {
        const mw = Math.max(2, Math.floor(w / 2 ** (i + 1)))
        const mh = Math.max(2, Math.floor(h / 2 ** (i + 1)))
        if (kawaseMips[i].width !== mw || kawaseMips[i].height !== mh) {
          kawaseMips[i].setSize(mw, mh)
        }
      }

      // ——— 1. Linear capture at composite resolution ———
      gl.autoClear = true
      gl.toneMapping = THREE.NoToneMapping
      gl.outputColorSpace = THREE.LinearSRGBColorSpace
      gl.setRenderTarget(sharp)
      gl.clear()
      gl.render(scene, camera)

      // ——— 2. Optional Dual Kawase blur plate ———
      let softTexture = sharp.texture
      const doBlur = on && blurAmt > 0.001
      if (doBlur) {
        // blur 0–3 → 1–4 downsample levels; residual scales filter offset
        const levels = Math.max(1, Math.min(kawaseMips.length, Math.round(blurAmt + 1)))
        const offset = 0.85 + blurAmt * 0.35

        let src = sharp
        for (let i = 0; i < levels; i++) {
          const dst = kawaseMips[i]
          blitKawase(gl, fs, kawaseDownMat, src.texture, dst, {
            halfPixel: [0.5 / src.width, 0.5 / src.height],
            offset
          })
          src = dst
        }

        for (let i = levels - 1; i > 0; i--) {
          const srcMip = kawaseMips[i]
          const dst = kawaseMips[i - 1]
          blitKawase(gl, fs, kawaseUpMat, srcMip.texture, dst, {
            halfPixel: [0.5 / srcMip.width, 0.5 / srcMip.height],
            offset
          })
        }

        softTexture = kawaseMips[0].texture
      }

      // ——— 3. Focus composite → display-referred plate (video size) ———
      compositeMat.uniforms.tSharp.value = sharp.texture
      compositeMat.uniforms.tBlur.value = softTexture
      compositeMat.uniforms.uCircle.value = cir
      compositeMat.uniforms.uCenterY.value = centerY
      compositeMat.uniforms.uFeather.value = Math.max(0.001, featherAmt)
      compositeMat.uniforms.uAspect.value = w / Math.max(1, h)
      compositeMat.uniforms.uExposure.value = exposure
      compositeMat.uniforms.uPortal.value = on ? 1 : 0

      gl.toneMapping = THREE.NoToneMapping
      gl.outputColorSpace = THREE.LinearSRGBColorSpace
      gl.autoClear = true
      gl.setRenderTarget(composite)
      gl.clear()
      fs.mesh.material = compositeMat
      gl.render(fs.scene, fs.camera)

      // ——— 4. Scale into canvas, then grade at full res ———
      // setRenderTarget(null) restores the CSS viewport × dpr — do not pass
      // drawing-buffer sizes into setViewport (three multiplies by dpr again).
      const grade = useLut && lutReady && intensity > 0.001 && lutMat.uniforms.lutSize.value > 0

      if (grade) {
        copyMat.uniforms.tMap.value = composite.texture
        gl.setRenderTarget(present)
        gl.clear()
        fs.mesh.material = copyMat
        gl.render(fs.scene, fs.camera)

        lutMat.uniforms.tDiffuse.value = present.texture
        lutMat.uniforms.intensity.value = intensity
        gl.setRenderTarget(null)
        gl.clear()
        fs.mesh.material = lutMat
        gl.render(fs.scene, fs.camera)
      } else {
        copyMat.uniforms.tMap.value = composite.texture
        gl.setRenderTarget(null)
        gl.clear()
        fs.mesh.material = copyMat
        gl.render(fs.scene, fs.camera)
      }
    } finally {
      gl.setRenderTarget(prevTarget)
      gl.setViewport(prevViewport)
      gl.autoClear = prevAutoClear
      gl.toneMapping = prevTone
      gl.outputColorSpace = prevOutput
    }
  }, 1)

  return null
}

/**
 * Shortest buffer edge = shortLogical × dpr (clamped to the drawing buffer).
 * Aspect comes from CSS canvas size (portrait / landscape).
 */
export function resolveCompositeSize(cssW, cssH, bufferW, bufferH, shortLogical, dpr) {
  if (!shortLogical || shortLogical <= 0) {
    return { w: bufferW, h: bufferH }
  }

  const short = Math.max(2, Math.round(shortLogical * dpr))
  let w
  let h
  if (cssW <= cssH) {
    // Portrait / square — width is the short edge
    w = short
    h = Math.max(2, Math.round(short * (cssH / cssW)))
  } else {
    // Landscape — height is the short edge
    h = short
    w = Math.max(2, Math.round(short * (cssW / cssH)))
  }

  // Never render larger than the canvas drawing buffer
  const fit = Math.min(1, bufferW / w, bufferH / h)
  if (fit < 1) {
    w = Math.max(2, Math.round(w * fit))
    h = Math.max(2, Math.round(h * fit))
  }
  return { w, h }
}

function makeLinearTarget(width, height) {
  return new THREE.WebGLRenderTarget(width, height, {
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
}

function makeDisplayTarget(width, height) {
  const rt = new THREE.WebGLRenderTarget(width, height, {
    samples: 0,
    depthBuffer: false,
    stencilBuffer: false,
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    // Composite already writes display-referred sRGB numbers — don't re-decode
    colorSpace: THREE.NoColorSpace
  })
  rt.texture.minFilter = THREE.LinearFilter
  rt.texture.magFilter = THREE.LinearFilter
  return rt
}

function blitKawase(gl, fs, material, input, output, { halfPixel, offset }) {
  material.uniforms.tMap.value = input
  material.uniforms.uHalfPixel.value.set(halfPixel[0], halfPixel[1])
  material.uniforms.uOffset.value = offset
  fs.mesh.material = material
  gl.setRenderTarget(output)
  gl.clear()
  gl.render(fs.scene, fs.camera)
}

function createFullscreen() {
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const geo = new THREE.PlaneGeometry(2, 2)
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial())
  scene.add(mesh)
  return { scene, camera, mesh, geo }
}

function createCopyMaterial() {
  return new THREE.RawShaderMaterial({
    uniforms: {
      tMap: { value: null }
    },
    vertexShader: /* glsl */ `
      attribute vec3 position;
      attribute vec2 uv;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tMap;
      varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D(tMap, vUv);
      }
    `,
    depthTest: false,
    depthWrite: false
  })
}

const KAWASE_VERTEX = /* glsl */ `
  attribute vec3 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

/** Dual-filter downsample (5-tap). */
function createKawaseDownMaterial() {
  return new THREE.RawShaderMaterial({
    uniforms: {
      tMap: { value: null },
      uHalfPixel: { value: new THREE.Vector2(0.001, 0.001) },
      uOffset: { value: 1 }
    },
    vertexShader: KAWASE_VERTEX,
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

/** Dual-filter upsample (8-tap diamond). */
function createKawaseUpMaterial() {
  return new THREE.RawShaderMaterial({
    uniforms: {
      tMap: { value: null },
      uHalfPixel: { value: new THREE.Vector2(0.001, 0.001) },
      uOffset: { value: 1 }
    },
    vertexShader: KAWASE_VERTEX,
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

/** Same maths as three/addons LUTPass — applied after upscale at canvas res. */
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
      uCircle: { value: 0.55 },
      uCenterY: { value: 0.5 },
      uFeather: { value: 0.25 },
      uAspect: { value: 1 },
      uExposure: { value: 1 },
      uPortal: { value: 1 }
    },
    vertexShader: /* glsl */ `
      attribute vec3 position;
      attribute vec2 uv;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tSharp;
      uniform sampler2D tBlur;
      uniform float uCircle;
      uniform float uCenterY;
      uniform float uFeather;
      uniform float uAspect;
      uniform float uExposure;
      uniform float uPortal;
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

      void main() {
        vec3 sharpCol = texture2D(tSharp, vUv).rgb;
        vec3 softCol = texture2D(tBlur, vUv).rgb;

        float mask = 1.0;
        if (uPortal > 0.5) {
          vec2 p = vUv - vec2(0.5, uCenterY);
          p.x *= uAspect;
          float d = length(p);
          float outer = uCircle;
          float inner = max(0.0, uCircle - uFeather);
          mask = 1.0 - smoothstep(inner, outer, d);
        }

        vec3 color = mix(softCol, sharpCol, mask);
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
