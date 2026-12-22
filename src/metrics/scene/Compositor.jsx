import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LUTImageLoader } from 'three/addons/loaders/LUTImageLoader.js'
import { layoutFor } from '../layout.js'
import { SLIDER, TOGGLE } from '../timeline/tracks.js'
import { createAutoResolution } from './autoResolution.js'
import { BLUR, GLASS, LENS, REST_PORTAL, WINDOW_LOOK, pillGrowth } from './config.js'
import { COMPILED_LOOKS, applyLook } from './looks.js'
import {
  createComposite,
  createDenoise,
  createDofBokeh,
  createDofPrefilter,
  createDofResolve,
  createFullscreen,
  createGrade,
  createKawaseDown,
  createKawaseUp,
  makeLinearTarget
} from './passes.js'

const LUT_URL = '/luts/iris-cgi-lut-coral.png'
/** Deepest Kawase downsample (covers BLUR.levels plus ~3 octaves of output size). */
const MAX_DOWN = 8
/** Blur levels the frosted toggle can ask of the Light look. */
const FROST_LEVELS = 3

/**
 * Owns the frame (lab FocusPortal, extended):
 *  1. Dark pass  — hide-self refraction captures + scene → linear plate (+ depth),
 *     then a small clean-up of the glass noise
 *  2. Light pass — same flower in the Light look, only while the lens is open
 *  3. Depth of field on both plates — bokeh gather, edge-aware, half resolution
 *  4. Blur pyramid (dual Kawase, resolution-proportional) for everything outside
 *     the circle, and for the frosted toggle
 *  5. Composite — the glass lens (refraction + dispersion) that grows with the
 *     ring, over the blurred flower → ACES + sRGB
 *  6. Upscale to canvas + LUT grade
 */
export function Compositor({ registry, controller, quality }) {
  const { gl, scene, camera } = useThree()
  const qualityRef = useRef(quality)
  qualityRef.current = quality

  const res = useMemo(
    () => ({
      plate: makeLinearTarget({ depthTexture: true }),
      dark: makeLinearTarget(),
      light: makeLinearTarget(),
      darkDof: makeDof(),
      lightDof: makeDof(),
      darkPyr: makePyramid(BLUR.levels),
      lightPyr: makePyramid(FROST_LEVELS),
      composite: makeLinearTarget(),
      denoise: createDenoise(),
      prefilter: createDofPrefilter(),
      bokeh: createDofBokeh(),
      resolve: createDofResolve(),
      kawaseDown: createKawaseDown(),
      kawaseUp: createKawaseUp(),
      compositeMat: createComposite(),
      grade: createGrade(),
      fs: createFullscreen(),
      auto: createAutoResolution(),
      buffer: new THREE.Vector2(),
      viewport: new THREE.Vector4()
    }),
    []
  )

  useEffect(() => {
    let cancelled = false
    const { tLut, uLutSize } = res.grade.uniforms
    new LUTImageLoader().load(
      LUT_URL,
      (result) => {
        if (cancelled) return result.texture3D.dispose()
        tLut.value = result.texture3D
        uLutSize.value = result.size
      },
      undefined,
      (err) => console.error('LUT load failed', err)
    )
    return () => {
      cancelled = true
      uLutSize.value = 0
      tLut.value?.dispose()
    }
  }, [res])

  useEffect(
    () => () => {
      const targets = [res.plate, res.dark, res.light, res.composite, ...Object.values(res.darkDof), ...Object.values(res.lightDof)]
      for (const rt of [...targets, ...pyramidTargets(res.darkPyr), ...pyramidTargets(res.lightPyr)]) rt.dispose()
      for (const m of [res.denoise, res.prefilter, res.bokeh, res.resolve, res.kawaseDown, res.kawaseUp]) m.dispose()
      for (const m of [res.compositeMat, res.grade]) m.dispose()
      res.fs.dispose()
    },
    [res]
  )

  useFrame((_, delta) => {
    const s = controller.state
    const q = qualityRef.current
    const live = q.autoResolution && controller.mode !== 'frozen'
    if (live) res.auto.tick(delta)
    const { fs } = res

    const prev = {
      target: gl.getRenderTarget(),
      autoClear: gl.autoClear,
      tone: gl.toneMapping,
      output: gl.outputColorSpace,
      viewport: gl.getViewport(res.viewport).clone()
    }

    try {
      gl.getDrawingBufferSize(res.buffer)
      const canvasW = Math.max(2, res.buffer.x)
      const canvasH = Math.max(2, res.buffer.y)
      // Flower plate = drawing buffer, capped in pixel count for live playback
      const canvasPixels = canvasW * canvasH
      const pixels = Math.min(canvasPixels, q.maxPixels) * (live ? res.auto.share : 1)
      const fit = Math.sqrt(pixels / canvasPixels)
      const w = Math.max(2, Math.round(canvasW * fit))
      const h = Math.max(2, Math.round(canvasH * fit))

      if (res.plate.samples !== q.msaa) {
        res.plate.samples = q.msaa
        res.plate.dispose()
      }
      resize(res.plate, w, h)
      resize(res.dark, w, h)
      resize(res.composite, w, h)
      const needLight = s.windowAlpha > 0.002 && s.lightMix > 0.002
      const fw = Math.max(32, Math.floor(w * q.fboScale))
      const fh = Math.max(32, Math.floor(h * q.fboScale))
      for (const { captures } of registry.glass.values()) {
        if (!captures) continue
        resize(captures.dark, fw, fh)
        if (needLight) resize(captures.light, fw, fh)
      }

      gl.autoClear = true
      gl.toneMapping = THREE.NoToneMapping
      gl.outputColorSpace = THREE.LinearSRGBColorSpace

      const pillOn = s.windowAlpha > 0.002 ? s.toggleOpacity : 0
      // Where the Figma composition sits in this frame (any aspect ratio), and
      // plate px per px of the 1024-tall reference the blur radii are given in
      const L = layoutFor(w, h)
      const px = L.compHeight / BLUR.referenceHeight

      // ——— 1–2. The flower in both looks ———
      renderLook(gl, res, scene, camera, registry, 'dark', res.dark)
      if (needLight) {
        resize(res.light, w, h)
        renderLook(gl, res, scene, camera, registry, 'light', res.light)
        // Leave the scene in its base look (e.g. for anything rendering outside this loop)
        applyLook(COMPILED_LOOKS.dark, registry, scene)
      }

      // ——— 3. Depth of field ———
      const lens = registry.lens
      let dark = res.dark
      let light = needLight ? res.light : null
      if (lens.aperture > 0.05) {
        const setup = { lens, px, depth: res.plate.depthTexture, camera, taps: q.bokehTaps }
        dark = depthOfField(gl, res, res.dark, res.darkDof, setup)
        if (light) light = depthOfField(gl, res, res.light, res.lightDof, setup)
      }

      // ——— 4. Blur pyramids ———
      const plan = pyramidPlan(L.compHeight)
      const darkLevels = buildPyramid(gl, res, dark, res.darkPyr, plan)
      const lightLevels = light && pillOn > 0.002 ? buildPyramid(gl, res, light, res.lightPyr, plan) : null

      // ——— 5. Composite (everything in Figma px) ———
      const u = res.compositeMat.uniforms
      u.tDark.value = dark.texture
      for (let i = 0; i < BLUR.levels; i++) u[`tD${i + 1}`].value = darkLevels[i]
      u.tLight.value = (light ?? dark).texture
      for (let i = 0; i < FROST_LEVELS; i++) u[`tL${i + 1}`].value = lightLevels?.[i] ?? (light ?? dark).texture
      u.uSize.value.set(w, h)
      u.uOrigin.value.set(L.ox, L.oy)
      u.uScale.value = L.scale
      u.uExposure.value = gl.toneMappingExposure

      const portal = REST_PORTAL.circle * BLUR.referenceHeight
      u.uRestCenter.value.set(384, REST_PORTAL.centerY * BLUR.referenceHeight)
      u.uRestEdge.value.set(portal - REST_PORTAL.feather * BLUR.referenceHeight, portal)
      u.uRestLevel.value = REST_PORTAL.blurLevel
      u.uOutsideLevel.value = WINDOW_LOOK.outsideBlurLevel * s.outsideBlurMix
      u.uLightMix.value = needLight ? s.lightMix : 0

      // The ring travels up from the bottom edge; the lens follows it exactly
      const lensY = s.windowCY + L.bottom * (1 - (s.windowTravel ?? 1))
      u.uLens.value.set(s.windowCX, lensY, s.windowR, s.windowAlpha)
      const band = Math.min(GLASS.lens.band, GLASS.maxBandOfRadius * s.windowR)
      u.uLensGlass.value.set(band, (band * GLASS.lens.bend) / GLASS.lens.band)
      u.uDispersion.value.set(GLASS.red, GLASS.blue)

      const { width: pillW, height: pillH } = TOGGLE.pill
      const grow = pillGrowth(s)
      u.uPillOn.value = pillOn
      u.uPill.value.set(TOGGLE.trackLeft + TOGGLE.width / 2, SLIDER.centerY, (pillW / 2) * grow, (pillH / 2) * grow)
      u.uPillGlass.value.set(GLASS.pill.band, GLASS.pill.bend, GLASS.pill.frostLevel)
      u.uEdge.value = WINDOW_LOOK.edgePx / L.scale
      fs.draw(gl, res.compositeMat, res.composite)

      // ——— 6. Upscale + LUT grade at canvas resolution ———
      res.grade.uniforms.tMap.value = res.composite.texture
      fs.draw(gl, res.grade, null)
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
 * Hide-self captures for every glass mesh, then the full scene, in one look.
 *
 * Each look keeps its own captures, so the Dark flower looks the same whether or
 * not the Light one is being rendered too. Petals the Light pass hasn't reached
 * yet are still seen through their Dark capture; that is where the Light flower
 * gets its deep, iridescent blues. So Dark goes first, and the order matters.
 */
function renderLook(gl, res, scene, camera, registry, id, target) {
  applyLook(COMPILED_LOOKS[id], registry, scene)
  setDetail(registry, 'capture')
  const entries = [...registry.glass.values()].filter((entry) => entry.captures && entry.material)
  for (const { material, captures } of entries) material.buffer = captures.dark.texture
  for (const { host, rim, material, captures } of entries) {
    const prevVisible = host.visible
    const prevRim = rim?.visible
    host.visible = false
    if (rim) rim.visible = false
    gl.setRenderTarget(captures[id])
    gl.clear()
    gl.render(scene, camera)
    host.visible = prevVisible
    if (rim) rim.visible = prevRim
    material.buffer = captures[id].texture
  }
  setDetail(registry, 'full')
  gl.setRenderTarget(res.plate)
  gl.clear()
  gl.render(scene, camera)

  const u = res.denoise.uniforms
  u.tMap.value = res.plate.texture
  u.tDepth.value = res.plate.depthTexture
  u.uTexel.value.set(1 / target.width, 1 / target.height)
  u.uNear.value = camera.near
  u.uFar.value = camera.far
  res.fs.draw(gl, res.denoise, target)
}

/** The captures are only ever seen through rough glass, so lighter geometry does. */
function setDetail(registry, detail) {
  for (const { host, rim } of registry.glass.values()) {
    const geometry = host.userData.detail?.[detail]
    if (!geometry) continue
    host.geometry = geometry
    if (rim) rim.geometry = geometry
  }
}

function resize(rt, w, h) {
  if (rt.width !== w || rt.height !== h) rt.setSize(w, h)
}

const makeDof = () => ({ half: makeLinearTarget(), bokeh: makeLinearTarget(), out: makeLinearTarget() })

/**
 * Thin-lens blur of one plate. The gather runs at half resolution (less for very
 * large exports) with a spiral dense enough for the blur radius, within `taps`.
 */
function depthOfField(gl, res, src, targets, { lens, px, depth, camera, taps }) {
  const { width: w, height: h } = src
  const down = Math.min(0.5, 1 / px)
  const hw = Math.max(2, Math.round(w * down))
  const hh = Math.max(2, Math.round(h * down))
  resize(targets.half, hw, hh)
  resize(targets.bokeh, hw, hh)
  resize(targets.out, w, h)

  // Ease the limit in with the aperture, so the gather stays cheap as blur fades in
  const maxCoc = Math.min(LENS.maxPx, lens.aperture) * px
  for (const m of [res.prefilter, res.resolve]) {
    m.uniforms.tDepth.value = depth
    m.uniforms.uNear.value = camera.near
    m.uniforms.uFar.value = camera.far
    m.uniforms.uFocusDist.value = lens.focus
    m.uniforms.uAperture.value = lens.aperture * px
    m.uniforms.uMaxCoc.value = maxCoc
  }

  res.prefilter.uniforms.tMap.value = src.texture
  res.prefilter.uniforms.uTexel.value.set(1 / w, 1 / h)
  res.fs.draw(gl, res.prefilter, targets.half)

  const radius = maxCoc * down
  res.bokeh.uniforms.tMap.value = targets.half.texture
  res.bokeh.uniforms.uTexel.value.set(1 / hw, 1 / hh)
  res.bokeh.uniforms.uCocScale.value = down
  res.bokeh.uniforms.uMaxRadius.value = radius + 0.5
  // A spiral stepping by k / r places r² / 2k samples inside radius r
  res.bokeh.uniforms.uStep.value = Math.max(0.8, (radius * radius) / (2 * taps))
  res.fs.draw(gl, res.bokeh, targets.bokeh)

  res.resolve.uniforms.tMap.value = src.texture
  res.resolve.uniforms.tHalf.value = targets.half.texture
  res.resolve.uniforms.tBokeh.value = targets.bokeh.texture
  res.resolve.uniforms.uTexel.value.set(1 / w, 1 / h)
  res.resolve.uniforms.uHalfSize.value.set(hw, hh)
  res.resolve.uniforms.uSharpPx.value = LENS.sharpPx * px
  res.fs.draw(gl, res.resolve, targets.out)
  return targets.out
}

function makePyramid(levels) {
  return {
    levels,
    down: Array.from({ length: MAX_DOWN }, () => makeLinearTarget()),
    scratch: Array.from({ length: MAX_DOWN }, () => makeLinearTarget()),
    final: Array.from({ length: levels + 1 }, () => makeLinearTarget())
  }
}

const pyramidTargets = (p) => [...p.down, ...p.scratch, ...p.final]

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
 * from depth j (+ the resolution shift) back to half resolution. Returns one
 * texture per level, of increasing blur radius (see BLUR).
 */
function buildPyramid(gl, res, src, set, plan) {
  const { width: w, height: h } = src
  const deepest = Math.max(0, Math.min(MAX_DOWN, set.levels + plan.n))
  let from = src
  for (let i = 0; i < deepest; i++) {
    resize(set.down[i], Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)))
    blit(gl, res, res.kawaseDown, from, set.down[i], plan.offset)
    from = set.down[i]
  }
  const out = []
  for (let j = 1; j <= set.levels; j++) {
    const k = Math.max(0, Math.min(deepest, j + plan.n))
    if (k === 0) {
      out.push(src.texture)
      continue
    }
    let f = set.down[k - 1]
    for (let i = k - 2; i >= 0; i--) {
      const target = i === 0 ? set.final[j] : set.scratch[i]
      resize(target, set.down[i].width, set.down[i].height)
      blit(gl, res, res.kawaseUp, f, target, plan.offset)
      f = target
    }
    out.push(f.texture)
  }
  return out
}

function blit(gl, res, material, input, output, offset) {
  material.uniforms.tMap.value = input.texture
  material.uniforms.uHalfPixel.value.set(0.5 / input.width, 0.5 / input.height)
  material.uniforms.uOffset.value = offset
  res.fs.draw(gl, material, output)
}
