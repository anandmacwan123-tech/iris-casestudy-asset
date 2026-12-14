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
import { FRAME, LOOP_DURATION, PLAYBACK_RATE } from '../timeline/tracks.js'

export const EXPORT_SIZES = [
  { id: '1x', label: '768 × 1024', scale: 1 },
  { id: '1.5x', label: '1152 × 1536', scale: 1.5 },
  { id: '2x', label: '1536 × 2048', scale: 2 }
]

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
  scale = 2,
  fps = 30,
  format = 'mp4',
  maxFrames = 0,
  onProgress,
  shouldCancel
}) {
  const { gl } = three
  const width = Math.round((FRAME.width * scale) / 2) * 2
  const height = Math.round((FRAME.height * scale) / 2) * 2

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
    if (!codec) throw new Error(`This browser can't encode ${format.toUpperCase()} video — try Chrome, or the other format.`)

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
      controller.freezeAt(t * PLAYBACK_RATE) // video time → Figma timeline time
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
