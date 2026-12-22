import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_VERY_HIGH,
  WebMOutputFormat,
  canEncodeVideo,
  getFirstEncodableVideoCodec
} from 'mediabunny'
import { drawOverlay } from '../overlay/drawOverlay.js'
import { layoutFor } from '../layout.js'
import { LOOP_DURATION, timelineAtReal } from '../timeline/timewarp.js'

/**
 * Output aspect ratios. The Figma composition is contain-fitted into each one
 * (see layout.js): nothing is cropped, the extra room shows more flower, the
 * rings and labels stay on the bottom edge.
 */
export const ASPECTS = [
  { id: '3:4', label: '3:4 · Figma frame', w: 3, h: 4, shortEdges: [768, 1080, 1536, 2160] },
  { id: '4:5', label: '4:5 · Portrait post', w: 4, h: 5 },
  { id: '9:16', label: '9:16 · Story / Reel', w: 9, h: 16 },
  { id: '1:1', label: '1:1 · Square', w: 1, h: 1 },
  { id: '4:3', label: '4:3 · Landscape', w: 4, h: 3 },
  { id: '16:9', label: '16:9 · Widescreen', w: 16, h: 9 },
  { id: 'free', label: 'Free · any width × height' }
]

const DEFAULT_SHORT_EDGES = [720, 1080, 1440, 2160]

export const MIN_EXPORT_EDGE = 240
export const MAX_EXPORT_EDGE = 4320

const even = (v) => Math.max(2, Math.round(v / 2) * 2)
const clampEdge = (v, fallback) => Math.min(MAX_EXPORT_EDGE, Math.max(MIN_EXPORT_EDGE, Number(v) || fallback))

/** Frame size for an aspect given its short edge (both sides even). */
export function sizeForShortEdge(aspect, shortEdge) {
  return aspect.w <= aspect.h
    ? { width: even(shortEdge), height: even((shortEdge * aspect.h) / aspect.w) }
    : { width: even((shortEdge * aspect.w) / aspect.h), height: even(shortEdge) }
}

/** Preset sizes for an aspect ratio. */
export function presetSizes(aspect) {
  if (!aspect?.w) return []
  return (aspect.shortEdges ?? DEFAULT_SHORT_EDGES).map((edge) => {
    const size = sizeForShortEdge(aspect, edge)
    return { id: `${size.width}x${size.height}`, label: `${size.width} × ${size.height}`, ...size }
  })
}

/** The other side for a locked aspect when one side is typed in. */
export function lockedSide(aspect, value, typed) {
  const v = Number(value)
  if (!(v > 0) || !aspect?.w) return null
  return typed === 'width' ? Math.round((v * aspect.h) / aspect.w) : Math.round((v * aspect.w) / aspect.h)
}

/**
 * Clamp and snap a requested size: each side within 240–4320 px and even
 * (video encoders need even sizes). With a locked aspect the height follows the
 * width so the ratio holds.
 */
export function exportDimensions(requestedWidth, requestedHeight, aspect) {
  let width = even(clampEdge(requestedWidth, 1080))
  let height = even(clampEdge(requestedHeight, 1440))
  if (aspect?.w) {
    height = even((width * aspect.h) / aspect.w)
    if (height > MAX_EXPORT_EDGE || height < MIN_EXPORT_EDGE) {
      height = even(clampEdge(height, 1440))
      width = even((height * aspect.w) / aspect.h)
    }
  }
  return { width, height }
}

export const EXPORT_FORMATS = [
  { id: 'mp4', label: 'MP4', ext: 'mp4' },
  { id: 'webm', label: 'WebM', ext: 'webm' }
]

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()))

export function canExportVideo() {
  return typeof VideoEncoder !== 'undefined'
}

/**
 * Frame-stepped, deterministic export of one full loop (same idea as the lab's
 * captureWebM): for every frame the timeline is frozen, the R3F scene is advanced
 * once, then WebGL canvas + 2D overlay are composited and encoded with
 * an exact timestamp — so a slow machine still produces a perfect loop.
 *
 * @param {object} opts
 * @param {import('@react-three/fiber').RootState} opts.three  R3F root state (gl, advance, setFrameloop…)
 * @param {ReturnType<import('../timeline/controller.js').createController>} opts.controller
 * @param {() => Promise<void>} opts.enterExportQuality  switch scene to export quality, resolve once applied
 * @param {() => void} opts.exitExportQuality
 */
export async function exportLoop({
  three,
  controller,
  enterExportQuality,
  exitExportQuality,
  width: requestedWidth = 1536,
  height: requestedHeight = 2048,
  fps = 30,
  format = 'mp4',
  maxFrames = 0,
  startAt = 0,
  onProgress,
  shouldCancel
}) {
  const { gl } = three
  const { width, height } = exportDimensions(requestedWidth, requestedHeight)
  const maxGpu = Math.min(gl.capabilities.maxTextureSize, gl.getContext().getParameter(gl.getContext().MAX_RENDERBUFFER_SIZE))
  if (Math.max(width, height) > maxGpu) throw new Error(`${width} × ${height} is larger than this GPU can render (max ${maxGpu}px).`)

  const prevDpr = gl.getPixelRatio()
  const prevSize = { width: three.size.width, height: three.size.height }

  three.setFrameloop('never')
  await enterExportQuality()

  // Render buffer = output size exactly (DPR 1); CSS size untouched
  gl.setPixelRatio(1)
  gl.setSize(width, height, false)

  const frameCanvas = document.createElement('canvas')
  frameCanvas.width = width
  frameCanvas.height = height
  const ctx = frameCanvas.getContext('2d')
  const layout = layoutFor(width, height)

  const outFormat = format === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' })
  const output = new Output({ format: outFormat, target: new BufferTarget() })

  let cancelled = false
  try {
    const codec = await getFirstEncodableVideoCodec(outFormat.getSupportedVideoCodecs(), { width, height })
    if (!codec)
      throw new Error(
        `This browser can't encode ${format.toUpperCase()} at ${width} × ${height}. Try a smaller size or the other format.`
      )

    // MP4 is normally encoded by the computer's video chip. Without one, browsers use a
    // simple encoder that skips whatever barely changes: moving petals leave specks behind,
    // and their soft shading jumps at every key frame. So there each frame is stored whole, which
    // makes a bigger file, but a clean and steady one.
    const wholeFrames =
      codec === 'avc' &&
      !(await canEncodeVideo(codec, { width, height, bitrate: QUALITY_VERY_HIGH, hardwareAcceleration: 'prefer-hardware' }))

    const source = new CanvasSource(frameCanvas, {
      codec,
      bitrate: wholeFrames ? (width * height * fps) / 2 : QUALITY_VERY_HIGH, // the first is a ceiling, rarely reached
      keyFrameInterval: wholeFrames ? 0 : 2 // seconds
    })
    output.addVideoTrack(source, { frameRate: fps })
    await output.start()

    // Spread the frames evenly over the loop, so the step from the last frame back
    // to the first is as long as every other one
    const loopFrames = Math.round(LOOP_DURATION * fps)
    const total = maxFrames > 0 ? Math.min(maxFrames, loopFrames) : loopFrames
    const firstFrame = Math.round(startAt * fps)
    const showFrame = (i) => controller.freezeAt(timelineAtReal(((firstFrame + i) / loopFrames) * LOOP_DURATION))

    // Warm up: compile the shaders at this size. No frame depends on the one before it
    showFrame(0)
    for (let i = 0; i < 2; i++) {
      three.advance(performance.now())
      await nextFrame()
    }

    for (let i = 0; i < total; i++) {
      if (shouldCancel?.()) {
        cancelled = true
        break
      }
      showFrame(i)
      three.advance(performance.now())

      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(gl.domElement, 0, 0, width, height)
      drawOverlay(ctx, controller.state, layout)

      await source.add(i / fps, 1 / fps)
      onProgress?.((i + 1) / total)
      if (i % 4 === 0) await nextFrame() // keep the progress UI alive
    }

    if (cancelled) {
      await output.cancel()
      return null
    }
    await output.finalize()
    const blob = new Blob([output.target.buffer], { type: outFormat.mimeType })
    const ext = format === 'webm' ? 'webm' : 'mp4'
    download(blob, `iris-flower-metrics-${width}x${height}-${fps}fps.${ext}`)
    return blob
  } catch (err) {
    if (output.state === 'started') await output.cancel().catch(() => {})
    throw err
  } finally {
    gl.setPixelRatio(prevDpr)
    gl.setSize(prevSize.width, prevSize.height, false)
    exitExportQuality()
    controller.play()
    three.setFrameloop('always')
  }
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
