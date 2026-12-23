import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LUTImageLoader } from 'three/addons/loaders/LUTImageLoader.js'
import { layoutFor } from '../layout.js'
import { SLIDER, TOGGLE } from '../timeline/tracks.js'
import { createAutoResolution } from './autoResolution.js'
import { BLUR, GLASS, REST_PORTAL, WINDOW_LOOK, pillGrowth } from './config.js'
import { createComposite, createFullscreen, createGrade, createKawaseDown, createKawaseUp, makeLinearTarget, resize } from './passes.js'
import { createGlassRenderer } from './glassRenderer.js'

const LUT_URL = '/luts/iris-cgi-lut-coral.png'
/** Deepest Kawase downsample (covers BLUR.levels plus ~3 octaves of output size). */
const MAX_DOWN = 8
/** Blur levels the frosted toggle can ask of the Light look. */
const FROST_LEVELS = 3

/**
 * Owns the frame:
 *  1. The flower in both looks, with depth of field (glassRenderer.js)
 *  2. Blur pyramid (dual Kawase, resolution-proportional) for everything outside
 *     the circle, and for the frosted toggle
 *  3. Composite — the lens (refraction + dispersion) that grows with the ring,
 *     over the blurred flower → ACES + sRGB
 *  4. Upscale to canvas + LUT grade
 */
export function Compositor({ glass, controller, quality }) {
  const { gl, scene, camera } = useThree()
  const qualityRef = useRef(quality)
  qualityRef.current = quality

  const res = useMemo(() => {
    const fs = createFullscreen()
    return {
      fs,
      flower: createGlassRenderer(fs, glass.uniforms),
      darkPyr: makePyramid(BLUR.levels),
      lightPyr: makePyramid(FROST_LEVELS),
      composite: makeLinearTarget(),
      kawaseDown: createKawaseDown(),
      kawaseUp: createKawaseUp(),
      compositeMat: createComposite(),
      grade: createGrade(),
      auto: createAutoResolution(),
      buffer: new THREE.Vector2(),
      viewport: new THREE.Vector4()
    }
  }, [glass])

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
      for (const target of [res.composite, ...pyramidTargets(res.darkPyr), ...pyramidTargets(res.lightPyr)]) target.dispose()
      for (const material of [res.kawaseDown, res.kawaseUp, res.compositeMat, res.grade]) material.dispose()
      res.flower.dispose()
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

      resize(res.composite, w, h)

      if (!glass.meshes.length) return
      gl.autoClear = false // every step clears for itself
      gl.toneMapping = THREE.NoToneMapping
      gl.outputColorSpace = THREE.LinearSRGBColorSpace

      // Where the Figma composition sits in this frame (any aspect ratio), and
      // plate px per px of the 1024-tall reference the blur radii are given in
      const L = layoutFor(w, h)
      const px = L.compHeight / BLUR.referenceHeight
      const pillOn = s.windowAlpha > 0.002 ? s.toggleOpacity : 0

      // ——— 1. The flower, in both looks ———
      const { dark, light } = res.flower.render(gl, scene, camera, glass.meshes, {
        width: w,
        height: h,
        px,
        msaa: q.msaa,
        detail: q.detail * (live ? Math.sqrt(res.auto.share) : 1)
      })

      // ——— 2. Blur pyramids ———
      const plan = pyramidPlan(L.compHeight)
      const darkLevels = buildPyramid(gl, res, dark, w, h, res.darkPyr, plan)
      const frosted = pillOn > 0.002 && s.lightMix > 0.002
      const lightLevels = frosted ? buildPyramid(gl, res, light, w, h, res.lightPyr, plan) : null

      // ——— 3. Composite (everything in Figma px) ———
      const u = res.compositeMat.uniforms
      u.tDark.value = dark
      for (let i = 0; i < BLUR.levels; i++) u[`tD${i + 1}`].value = darkLevels[i]
      u.tLight.value = light
      for (let i = 0; i < FROST_LEVELS; i++) u[`tL${i + 1}`].value = lightLevels?.[i] ?? light
      u.uSize.value.set(w, h)
      u.uOrigin.value.set(L.ox, L.oy)
      u.uScale.value = L.scale
      u.uExposure.value = gl.toneMappingExposure

      const portal = REST_PORTAL.circle * BLUR.referenceHeight
      u.uRestCenter.value.set(384, REST_PORTAL.centerY * BLUR.referenceHeight)
      u.uRestEdge.value.set(portal - REST_PORTAL.feather * BLUR.referenceHeight, portal)
      u.uRestLevel.value = REST_PORTAL.blurLevel
      u.uOutsideLevel.value = WINDOW_LOOK.outsideBlurLevel * s.outsideBlurMix
      u.uLightMix.value = s.lightMix

      // The ring travels up from the bottom edge; the lens follows it exactly
      const lensY = s.windowCY + L.bottom * (1 - (s.windowTravel ?? 1))
      u.uLens.value.set(s.windowCX, lensY, s.windowR, s.windowAlpha)
      const { lens, pill } = GLASS
      const band = Math.min(lens.band, lens.maxBandOfRadius * s.windowR)
      u.uLensGlass.value.set(band, (band * lens.bend) / lens.band)
      u.uLensSplit.value.set(lens.red, lens.blue)
      const towardsLight = lens.light.from * THREE.MathUtils.DEG2RAD
      u.uLensLight.value.set(Math.cos(towardsLight), Math.sin(towardsLight), lens.light.shade, lens.light.glow)

      const { width: pillW, height: pillH } = TOGGLE.pill
      const grow = pillGrowth(s)
      u.uPillOn.value = pillOn
      u.uPill.value.set(TOGGLE.trackLeft + TOGGLE.width / 2, SLIDER.centerY, (pillW / 2) * grow, (pillH / 2) * grow)
      u.uPillGlass.value.set(pill.band, pill.bend, pill.frostLevel)
      u.uPillSplit.value.set(pill.red, pill.blue)
      u.uEdge.value = WINDOW_LOOK.edgePx / L.scale
      fs.draw(gl, res.compositeMat, res.composite)

      // ——— 4. Upscale + LUT grade at canvas resolution ———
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
function buildPyramid(gl, res, texture, w, h, set, plan) {
  const deepest = Math.max(0, Math.min(MAX_DOWN, set.levels + plan.n))
  let from = { texture, width: w, height: h }
  for (let i = 0; i < deepest; i++) {
    resize(set.down[i], Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)))
    blit(gl, res, res.kawaseDown, from, set.down[i], plan.offset)
    from = set.down[i]
  }
  const out = []
  for (let j = 1; j <= set.levels; j++) {
    const k = Math.max(0, Math.min(deepest, j + plan.n))
    if (k === 0) {
      out.push(texture)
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
