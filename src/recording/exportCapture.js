import {
  BufferTarget,
  CanvasSource,
  Output,
  Quality,
  WebMOutputFormat,
  getFirstEncodableVideoCodec
} from 'mediabunny'
import { waitForFrameRender } from './orchestrationStep.js'

function pickMimeType() {
  return MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm'
}

/**
 * Frame-stepped WebM export — timestamps are set per frame, not tied to render speed.
 * MediaRecorder ignores VideoFrame.timestamp and paces to wall clock, which stretches
 * heavy scenes (e.g. 15s @ 30fps becoming ~21s).
 */
export async function captureWebM(canvas, {
  duration,
  fps,
  loopDuration,
  loop = true,
  seekToTime,
  invalidate,
  finish,
  advanceFrame,
  onProgress
}) {
  const totalFrames = Math.ceil(duration * fps)
  const dt = 1 / fps

  const resolveAbsoluteTime = (frameIndex) => Math.min(frameIndex * dt, duration)

  const frameOpts = {
    totalFrames,
    fps,
    dt,
    resolveAbsoluteTime,
    seekToTime,
    invalidate,
    finish,
    advanceFrame,
    onProgress
  }

  if (typeof VideoEncoder !== 'undefined') {
    try {
      return await captureWithMediabunny(canvas, frameOpts)
    } catch (err) {
      console.warn('Mediabunny export failed — falling back to MediaRecorder (duration may drift):', err)
    }
  }

  console.warn(
    'WebCodecs unavailable — export uses MediaRecorder and wall-clock pacing; output duration may exceed the timeline.'
  )
  return captureWithPacedStream(canvas, { ...frameOpts, mimeType: pickMimeType() })
}

async function captureWithMediabunny(canvas, opts) {
  const {
    totalFrames,
    dt,
    resolveAbsoluteTime,
    seekToTime,
    invalidate,
    finish,
    advanceFrame,
    onProgress
  } = opts

  const format = new WebMOutputFormat()
  const output = new Output({
    format,
    target: new BufferTarget()
  })

  const codec = await getFirstEncodableVideoCodec(format.getSupportedVideoCodecs(), {
    width: canvas.width,
    height: canvas.height
  })
  if (!codec) {
    throw new Error('No WebM video codec available in this browser.')
  }

  const videoSource = new CanvasSource(canvas, {
    codec,
    quality: new Quality('high'),
    keyFrameInterval: 2
  })
  output.addVideoTrack(videoSource)

  await output.start()

  try {
    for (let i = 0; i < totalFrames; i++) {
      const t = resolveAbsoluteTime(i)
      seekToTime(t, t)
      await waitForFrameRender({ invalidate, finish, advanceFrame })
      await videoSource.add(i * dt, dt)
      onProgress?.((i + 1) / totalFrames)
    }
  } finally {
    await output.finalize()
  }

  return new Blob([output.target.buffer], { type: format.mimeType })
}

/** Legacy fallback — duration follows render speed, not timeline fps. */
async function captureWithPacedStream(canvas, opts) {
  const {
    totalFrames,
    fps,
    mimeType,
    resolveAbsoluteTime,
    seekToTime,
    invalidate,
    finish,
    advanceFrame,
    onProgress
  } = opts

  const stream = canvas.captureStream(0)
  const track = stream.getVideoTracks()[0]
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000 })
  const chunks = []

  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data)
  }

  const done = new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }))
  })

  recorder.start()
  const frameMs = 1000 / fps
  const t0 = performance.now()

  for (let i = 0; i < totalFrames; i++) {
    const t = resolveAbsoluteTime(i)
    seekToTime(t, t)
    await waitForFrameRender({ invalidate, finish, advanceFrame })
    track.requestFrame?.()

    const target = t0 + (i + 1) * frameMs
    const wait = target - performance.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))

    onProgress?.((i + 1) / totalFrames)
  }

  recorder.stop()
  return done
}
