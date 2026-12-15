import { LABEL, RING, SEGMENTS, SLIDER, TOGGLE, WINDOW } from '../timeline/tracks.js'

export const OVERLAY_FONT_FAMILY = '"GT Planar", "Inter", ui-sans-serif, system-ui, sans-serif'
const FONT_WEIGHT = 300
const PAPER = [252, 252, 242] // #FCFCF2
const INK = [41, 26, 43] // #291A2B
const THUMB_BORDER = 'rgba(10, 8, 15, 0.54)'

const mixRgb = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k))
const rgba = (c, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`

let capRatio = 0.7
/** Measure cap height once the font is ready (Figma trims text boxes to cap height). */
export function measureCapRatio(ctx) {
  ctx.save()
  ctx.font = `${FONT_WEIGHT} 100px ${OVERLAY_FONT_FAMILY}`
  const m = ctx.measureText('H')
  ctx.restore()
  if (m.actualBoundingBoxAscent > 0) capRatio = m.actualBoundingBoxAscent / 100
  return capRatio
}

/**
 * Draw the Figma UI layer (rings, labels, sliders, toggle) for one state.
 * `scale` maps the 768×1024 Figma frame to the target canvas pixels.
 * Returns hit regions (frame px) for pointer interaction.
 */
export function drawOverlay(ctx, s, scale) {
  const hits = { labels: [], slider: null, toggle: null }
  ctx.save()
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.textBaseline = 'alphabetic'

  // Controls stay dark on the Light window; they only turn pale — smoothly, with
  // the toggle's own easing — while the window crossfades to the Dark look.
  const ink = mixRgb(PAPER, INK, s.lightMix)

  // ——— Rings + labels (carousel) ———
  for (const seg of SEGMENTS) {
    const p = seg.id
    const opacity = s[`${p}Opacity`]
    const cx = WINDOW.centerX + seg.offset + s.carouselX

    const size = s[`${p}RingSize`]
    const border = s[`${p}RingBorder`]
    const left = cx - RING.size / 2 + s[`${p}RingTx`]
    const top = RING.top + s[`${p}RingTy`]
    const r = size / 2 - border / 2
    if (opacity > 0.001 && r > 0) {
      ctx.globalAlpha = opacity
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = border
      ctx.beginPath()
      ctx.arc(left + size / 2, top + size / 2, r, 0, Math.PI * 2)
      ctx.stroke()
    }

    const labelScale = s[`${p}LabelScale`]
    const capH = LABEL.size * capRatio
    const boxCenterY = LABEL.capTop + capH / 2 + s[`${p}LabelTy`]
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.fillStyle = rgba(PAPER)
    ctx.translate(cx, boxCenterY)
    ctx.scale(labelScale, labelScale)
    ctx.font = `${FONT_WEIGHT} ${LABEL.size}px ${OVERLAY_FONT_FAMILY}`
    ctx.textAlign = 'center'
    ctx.fillText(seg.label, 0, capH / 2)
    const w = ctx.measureText(seg.label).width * labelScale
    ctx.restore()

    // Generous hit box: label + ring above it
    hits.labels.push({
      id: seg.id,
      x: cx - Math.max(w, 60) / 2 - 12,
      y: RING.top - 14,
      w: Math.max(w, 60) + 24,
      h: LABEL.capTop + capH * labelScale + 18 - (RING.top - 14)
    })
  }

  // ——— Focus / Bloom slider ———
  if (s.sliderOpacity > 0.001) {
    ctx.globalAlpha = s.sliderOpacity
    const trackW = SLIDER.width * s.sliderTrackScale
    const trackX = SLIDER.left + (SLIDER.width - trackW) / 2
    roundRect(ctx, trackX, SLIDER.centerY - 1, trackW, 2, 1, rgba(ink, 0.36))
    roundRect(ctx, SLIDER.left, SLIDER.centerY - 1, s.sliderProgress, 2, 1, rgba(ink))
    const thumbX = SLIDER.left + s.sliderProgress
    drawThumb(ctx, thumbX, SLIDER.centerY, ink)
    hits.slider = {
      x: SLIDER.left - 16,
      y: SLIDER.centerY - 24,
      w: SLIDER.width + 32,
      h: 48,
      thumbX,
      visible: s.sliderOpacity
    }
  }

  // ——— Colour toggle ———
  if (s.toggleOpacity > 0.001) {
    const a = s.toggleOpacity
    const trackW = TOGGLE.width * s.toggleTrackScale
    const trackX = TOGGLE.trackLeft + (TOGGLE.width - trackW) / 2
    ctx.globalAlpha = a
    roundRect(ctx, trackX, SLIDER.centerY - 1, trackW, 2, 1, rgba(ink, 0.36))
    roundRect(ctx, TOGGLE.trackLeft, SLIDER.centerY - 1, Math.max(1.5, s.toggleThumb), 2, 1, rgba(ink))
    drawSquareThumb(ctx, TOGGLE.trackLeft + s.toggleThumb, SLIDER.centerY, ink)

    const capH = LABEL.size * capRatio
    ctx.font = `${FONT_WEIGHT} ${LABEL.size}px ${OVERLAY_FONT_FAMILY}`
    ctx.textAlign = 'left'
    ctx.fillStyle = rgba(ink)
    ctx.globalAlpha = a * s.toggleLightOpacity
    ctx.fillText('LIGHT', TOGGLE.lightLeft, TOGGLE.labelCapTop + capH)
    ctx.globalAlpha = a * s.toggleDarkOpacity
    ctx.fillText('DARK', TOGGLE.darkLeft, TOGGLE.labelCapTop + capH)
    hits.toggle = {
      x: TOGGLE.lightLeft - 12,
      y: SLIDER.centerY - 24,
      w: TOGGLE.darkLeft + 60 - TOGGLE.lightLeft + 24,
      h: 48,
      visible: a
    }
  }

  ctx.restore()
  return hits
}

function drawThumb(ctx, x, y, ink) {
  ctx.beginPath()
  ctx.arc(x, y, 10, 0, Math.PI * 2)
  ctx.fillStyle = rgba(ink)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(x, y, 9.5, 0, Math.PI * 2)
  ctx.lineWidth = 1
  ctx.strokeStyle = THUMB_BORDER
  ctx.stroke()
}

/** LIGHT / DARK toggle knob: a crisp square instead of the slider's round thumb. */
function drawSquareThumb(ctx, x, y, ink) {
  const size = 16
  ctx.fillStyle = rgba(ink)
  ctx.fillRect(x - size / 2, y - size / 2, size, size)
  ctx.lineWidth = 1
  ctx.strokeStyle = THUMB_BORDER
  ctx.strokeRect(x - size / 2 + 0.5, y - size / 2 + 0.5, size - 1, size - 1)
}

function roundRect(ctx, x, y, w, h, r, fill) {
  if (w <= 0) return
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2))
  ctx.fillStyle = fill
  ctx.fill()
}
