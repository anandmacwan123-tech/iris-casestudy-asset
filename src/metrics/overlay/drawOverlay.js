import { LABEL, RING, SEGMENTS, SLIDER, TOGGLE, WINDOW } from '../timeline/tracks.js'
import { clamp01 } from '../timeline/easing.js'
import { GLASS, pillGrowth } from '../scene/config.js'

export const OVERLAY_FONT_FAMILY = '"GT Planar", "Inter", ui-sans-serif, system-ui, sans-serif'
const FONT = `300 ${LABEL.size}px ${OVERLAY_FONT_FAMILY}`
const PAPER = [252, 252, 242] // #FCFCF2
const INK = [41, 26, 43] // #291A2B

const smooth = (u) => u * u * (3 - 2 * u)

/**
 * How a word leaves: it melts first (Gaussian sigma in Figma px) and fades late,
 * so the blur reads as a gentle transition. `on` is 1 = sharp … 0 = gone.
 */
const labelBlur = (on) => 7 * (1 - on) ** 1.3
const labelOpacity = (on) => smooth(clamp01(on * 1.6))
/** A word brought back by the visitor's pointer stays a little quieter than the active one. */
const PEEK_OPACITY = 0.7

/** Hairline of light around the dark controls, so they stay clear over dark petals. */
const HALO_OPACITY = 0.3

const mixRgb = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k))
const rgba = (c, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`

let capRatio = 0.7
/** Measure cap height once the font is ready (Figma trims text boxes to cap height). */
export function measureCapRatio(ctx) {
  ctx.save()
  ctx.font = `300 100px ${OVERLAY_FONT_FAMILY}`
  const m = ctx.measureText('H')
  ctx.restore()
  if (m.actualBoundingBoxAscent > 0) capRatio = m.actualBoundingBoxAscent / 100
  return capRatio
}

/**
 * Draw the Figma UI layer (rings, labels, slider, toggle) for one state into a
 * frame of any aspect ratio. `layout` comes from layoutFor(canvasW, canvasH):
 * the 768 × 1024 composition is contain-fitted and centred, the rings and
 * labels stay on the bottom edge. The glass itself is drawn by the Compositor;
 * this adds the light on its rims.
 *
 * `peek` (0–1, live page only) brings blurred-away words back while the visitor
 * points at the row, so every step stays reachable.
 *
 * Returns hit regions in composition px.
 */
export function drawOverlay(ctx, s, layout, peek = 0) {
  const hits = { labels: [], row: null, slider: null, toggle: null }
  const bottom = layout.bottom
  const capH = LABEL.size * capRatio
  ctx.save()
  ctx.setTransform(layout.scale, 0, 0, layout.scale, layout.ox, layout.oy)
  ctx.textBaseline = 'alphabetic'
  ctx.font = FONT

  // Controls stay dark on the Light flower; they only turn pale — smoothly, with
  // the toggle's own easing — while the lens crossfades to the Dark look.
  const ink = mixRgb(PAPER, INK, s.lightMix)

  // ——— Rings + labels (carousel) ———
  const rowTop = RING.top + bottom
  const labelTop = LABEL.capTop + bottom
  hits.row = { x: 0, y: rowTop - 30, w: WINDOW.centerX * 2, h: labelTop + capH + 34 - (rowTop - 30) }
  for (const seg of SEGMENTS) {
    const p = seg.id
    const cx = WINDOW.centerX + seg.offset + s.carouselX
    // Figma clips the neighbours that slide past its frame edge; fade them out
    // instead so wide frames don't reveal them.
    const edge = carouselFade(cx - WINDOW.centerX)
    const own = s[`${p}On`]
    const opacity = edge * Math.max(labelOpacity(own), PEEK_OPACITY * labelOpacity(peek))
    if (opacity < 0.002) continue
    const blur = labelBlur(Math.max(own, peek))

    const size = s[`${p}RingSize`]
    const border = s[`${p}RingBorder`]
    const ty = s[`${p}RingTy`]
    // Resting rings sit on the bottom edge; a growing ring covers the extra room
    // on its way up so it still lands exactly on the window.
    const travel = clamp01(ty / RING.travelY)
    const x = cx - RING.size / 2 + s[`${p}RingTx`] + size / 2
    const y = RING.top + ty + bottom * (1 - travel) + size / 2
    // The thin white ring turns into the lit rim of the lens as it grows
    const glass = smooth(clamp01((size - RING.size) / 260))
    if (glass < 1) {
      ctx.globalAlpha = opacity * (1 - glass)
      blurred(ctx, layout, blur, '#ffffff', (dx) => {
        ctx.lineWidth = border
        ctx.beginPath()
        ctx.arc(x + dx, y, Math.max(0, size / 2 - border / 2), 0, Math.PI * 2)
        ctx.stroke()
      })
    }
    if (glass > 0) {
      ctx.globalAlpha = opacity * glass
      litArc(ctx, x, y, size / 2 - 0.5, 0, 360)
    }

    // Labels keep one size throughout; only the circle scales
    ctx.globalAlpha = opacity
    ctx.textAlign = 'center'
    blurred(ctx, layout, blur, rgba(PAPER), (dx) => ctx.fillText(seg.label, cx + dx, labelTop + capH))

    // Generous hit box: label + ring above it
    if (opacity > 0.3) {
      const w = Math.max(ctx.measureText(seg.label).width, 60)
      hits.labels.push({ id: seg.id, x: cx - w / 2 - 12, y: rowTop - 14, w: w + 24, h: labelTop + capH + 18 - (rowTop - 14) })
    }
  }

  // ——— Focus / Bloom slider ———
  if (s.sliderOpacity > 0.001) {
    ctx.globalAlpha = s.sliderOpacity
    const trackW = SLIDER.width * s.sliderTrackScale
    const trackX = SLIDER.left + (SLIDER.width - trackW) / 2
    const thumbX = SLIDER.left + s.sliderProgress
    const halo = rgba(PAPER, HALO_OPACITY * s.lightMix)
    bar(ctx, trackX - 1, SLIDER.centerY, trackW + 2, halo, 4)
    knob(ctx, thumbX, SLIDER.centerY, halo, 11)
    bar(ctx, trackX, SLIDER.centerY, trackW, rgba(ink, 0.36))
    bar(ctx, SLIDER.left, SLIDER.centerY, s.sliderProgress, rgba(ink))
    knob(ctx, thumbX, SLIDER.centerY, rgba(ink), 10)
    hits.slider = {
      x: SLIDER.left - 16,
      y: SLIDER.centerY - 24,
      w: SLIDER.width + 32,
      h: 48,
      thumbX,
      visible: s.sliderOpacity
    }
  }

  // ——— Light / dark toggle ———
  if (s.toggleOpacity > 0.001) {
    const a = s.toggleOpacity
    const cy = SLIDER.centerY
    ctx.globalAlpha = a
    glassPill(ctx, TOGGLE.trackLeft + TOGGLE.width / 2, cy, TOGGLE.pill, pillGrowth(s), s.lightMix)
    bar(ctx, TOGGLE.trackLeft, cy, TOGGLE.width, rgba(ink, TOGGLE.track))
    knob(ctx, TOGGLE.trackLeft + s.toggleThumb, cy, rgba(ink), TOGGLE.knob / 2)

    ctx.textAlign = 'left'
    ctx.fillStyle = rgba(ink)
    ctx.globalAlpha = a * s.toggleLightOpacity
    ctx.fillText('LIGHT', TOGGLE.lightLeft, TOGGLE.labelCapTop + capH)
    ctx.globalAlpha = a * s.toggleDarkOpacity
    ctx.fillText('DARK', TOGGLE.darkLeft, TOGGLE.labelCapTop + capH)
    hits.toggle = {
      x: TOGGLE.lightLeft - 12,
      y: cy - 24,
      w: TOGGLE.darkLeft + 60 - TOGGLE.lightLeft + 24,
      h: 48,
      visible: a
    }
  }

  ctx.restore()
  return hits
}

/** Neighbours 210px off centre stay; ones sliding out to 420px fade away. */
function carouselFade(dx) {
  return 1 - smooth(clamp01((Math.abs(dx) - 300) / 110))
}

/**
 * Paint something with a soft Gaussian blur. Uses a canvas shadow cast from
 * outside the frame, which every browser supports (ctx.filter is missing in
 * Safari). Shadow sizes ignore the transform, so they are scaled here: the blur
 * looks the same at every export size. `paint(dx)` draws dx px to the side.
 */
function blurred(ctx, layout, sigma, color, paint) {
  ctx.fillStyle = color
  ctx.strokeStyle = color
  const px = sigma * layout.scale
  if (px < 0.3) return paint(0)
  const away = layout.width * 2
  ctx.save()
  ctx.shadowColor = color
  ctx.shadowBlur = px * 2
  ctx.shadowOffsetX = away
  paint(-away / layout.scale)
  // Thin strokes all but vanish once blurred; a second coat keeps the word present
  ctx.globalAlpha *= clamp01((sigma - 0.5) / 2.5)
  paint(-away / layout.scale)
  ctx.restore()
}

/** Rim brightness of the glass by the direction its edge faces (deg, 90 = down). */
function rimLight(deg) {
  const { angle, spread, strength } = GLASS.light
  // Lit from one side, and again where that light leaves on the far side
  const off = Math.abs((((deg - angle) % 180) + 270) % 180 - 90)
  return strength * smooth(clamp01((spread - off) / (spread * 0.45)))
}

const RIM_STOPS = 72

/** Stroke an arc of glass rim, lit by angle. */
function litArc(ctx, x, y, r, fromDeg, toDeg) {
  if (r <= 0) return
  if (ctx.createConicGradient) {
    const gradient = ctx.createConicGradient(0, x, y)
    for (let i = 0; i <= RIM_STOPS; i++) {
      gradient.addColorStop(i / RIM_STOPS, `rgba(255, 255, 255, ${rimLight((i / RIM_STOPS) * 360).toFixed(3)})`)
    }
    ctx.strokeStyle = gradient
  } else {
    ctx.strokeStyle = `rgba(255, 255, 255, ${GLASS.light.strength * 0.6})`
  }
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(x, y, r, (fromDeg * Math.PI) / 180, (toDeg * Math.PI) / 180)
  ctx.stroke()
}

/**
 * Light on the toggle's glass container: a faint sheen inside, then its rim. On
 * the Light flower the glass is milkier, so the dark knob reads on any petal.
 */
function glassPill(ctx, cx, cy, { width, height }, scale, lightMix) {
  const w = width * scale
  const h = height * scale
  const r = h / 2
  const left = cx - w / 2 + r
  const right = cx + w / 2 - r

  const sheen = ctx.createLinearGradient(left, cy - r, right, cy + r)
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.05)')
  sheen.addColorStop(0.45, 'rgba(255, 255, 255, 0)')
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0.06)')
  ctx.beginPath()
  ctx.roundRect(cx - w / 2, cy - r, w, h, r)
  ctx.fillStyle = rgba(PAPER, TOGGLE.milk * lightMix)
  ctx.fill()
  ctx.fillStyle = sheen
  ctx.fill()

  const edge = r - 0.5
  litArc(ctx, left, cy, edge, 90, 270)
  litArc(ctx, right, cy, edge, -90, 90)
  for (const [y, deg] of [
    [cy - edge, 270],
    [cy + edge, 90]
  ]) {
    ctx.strokeStyle = `rgba(255, 255, 255, ${rimLight(deg).toFixed(3)})`
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(right, y)
    ctx.stroke()
  }
}

function knob(ctx, x, y, fill, r) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
}

/** Horizontal line with rounded ends. */
function bar(ctx, x, cy, w, fill, h = 2) {
  if (w <= 0) return
  ctx.beginPath()
  ctx.roundRect(x, cy - h / 2, w, h, Math.min(h, w) / 2)
  ctx.fillStyle = fill
  ctx.fill()
}
