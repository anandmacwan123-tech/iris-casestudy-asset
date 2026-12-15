import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_VERY_HIGH,
  WebMOutputFormat,
  getFirstEncodableVideoCodec
} from 'mediabunny'
import { drawOverlay } from '../overlay/drawOverlay.js'
import { FRAME } from '../timeline/tracks.js'
import { LOOP_DURATION, timelineAtReal } from '../timeline/timewarp.js'

/** Preset output widths (the frame is always the Figma 3:4). */
export const EXPORT_SIZES = [
  { id: '768', label: '768 × 1024', width: 768 },
  { id: '1080', label: '1080 × 1440', width: 1080 },
  { id: '1536', label: '1536 × 2048', width: 1536 },
  { id: '2160', label: '2160 × 2880', width: 2160 }
]

export const MIN_EXPORT_WIDTH = 240
export const MAX_EXPORT_WIDTH = 4320

/**
 * Snap a requested width to the 3:4 frame. Widths are multiples of 6 so the
 * height (4/3 of it) is a whole, even number — encoders need even sizes, and
 * the overlay then scales by exactly the same factor on both axes.
 */
export function exportDimensions(requestedWidth) {
  const clamped = Math.min(MAX_EXPORT_WIDTH, Math.max(MIN_EXPORT_WIDTH, Number(requestedWidth) || FRAME.width))
  const width = Math.round(clamped / 6) * 6
  return { width, height: (width / 3) * 4 }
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
 * captureWebM): every frame the timeline is frozen at i / fps, the R3F scene is
 * advanced once, then WebGL canvas + 2D overlay are composited and encoded with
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
  fps = 30,
  format = 'mp4',
  maxFrames = 0,
  onProgress,
  shouldCancel
}) {
  const { gl } = three
  const { width, height } = exportDimensions(requestedWidth)
  const maxGpu = Math.min(gl.capabilities.maxTextureSize, gl.getContext().getParameter(gl.getContext().MAX_RENDERBUFFER_SIZE))
  if (height > maxGpu) throw new Error(`${width} × ${height} is larger than this GPU can render (max ${maxGpu}px).`)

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

  const outFormat = format === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' })
  const output = new Output({ format: outFormat, target: new BufferTarget() })

  let cancelled = false
  try {
    const codec = await getFirstEncodableVideoCodec(outFormat.getSupportedVideoCodecs(), { width, height })
    if (!codec)
      throw new Error(
        `This browser can't encode ${format.toUpperCase()} at ${width} × ${height}. Try a smaller size or the other format.`
      )

    const source = new CanvasSource(frameCanvas, {
      codec,
      bitrate: QUALITY_VERY_HIGH,
      keyFrameInterval: 1
    })
    output.addVideoTrack(source, { frameRate: fps })
    await output.start()

    // Warm-up frames: compile shaders, settle refraction buffers at the new size
    controller.freezeAt(0)
    for (let i = 0; i < 3; i++) {
      three.advance(performance.now())
      await nextFrame()
    }

    const loopFrames = Math.round(LOOP_DURATION * fps)
    const total = maxFrames > 0 ? Math.min(maxFrames, loopFrames) : loopFrames
    for (let i = 0; i < total; i++) {
      if (shouldCancel?.()) {
        cancelled = true
        break
      }
      const t = i / fps
      controller.freezeAt(timelineAtReal(t)) // video time → Figma timeline time
      // Two passes so per-mesh refraction captures see this frame's siblings
      three.advance(performance.now())
      three.advance(performance.now())

      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(gl.domElement, 0, 0, width, height)
      drawOverlay(ctx, controller.state, width / FRAME.width)

      await source.add(t, 1 / fps)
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
