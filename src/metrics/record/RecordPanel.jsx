import { useEffect, useMemo, useRef, useState } from 'react'
import { LOOP_DURATION } from '../timeline/timewarp.js'
import {
  ASPECTS,
  EXPORT_FORMATS,
  MAX_EXPORT_EDGE,
  MIN_EXPORT_EDGE,
  canExportVideo,
  exportDimensions,
  exportLoop,
  lockedSide,
  presetSizes
} from './exportLoop.js'

/** Starting size for each aspect: 1536 × 2048 for the Figma frame, else a 1080 short edge. */
const defaultPresetId = (aspect) => {
  const presets = presetSizes(aspect)
  return (aspect.id === '3:4' ? presets[2] : presets.find((p) => Math.min(p.width, p.height) === 1080))?.id ?? 'custom'
}

/** /record — export one seamless loop of the animation as a video file. */
export function RecordPanel({ controller, getThree, enterExportQuality, exitExportQuality, onFrameChange, ready }) {
  const [format, setFormat] = useState('mp4')
  const [aspectId, setAspectId] = useState('3:4')
  const aspect = ASPECTS.find((a) => a.id === aspectId) ?? ASPECTS[0]
  const locked = aspect.w ? aspect : null
  const presets = useMemo(() => presetSizes(aspect), [aspect])
  const [sizeId, setSizeId] = useState(() => defaultPresetId(ASPECTS[0]))
  // Custom size: free text while typing, snapped (even, 240–4320, aspect) on blur / record
  const [customW, setCustomW] = useState('1200')
  const [customH, setCustomH] = useState('1600')
  const [fps, setFps] = useState(30)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const cancelRef = useRef(false)
  const supported = canExportVideo()
  const busy = progress != null

  const preset = presets.find((p) => p.id === sizeId)
  const outSize = preset
    ? { width: preset.width, height: preset.height }
    : exportDimensions(customW, customH, locked)

  // The stage previews exactly this frame
  useEffect(() => {
    onFrameChange?.(outSize)
  }, [onFrameChange, outSize.width, outSize.height]) // eslint-disable-line react-hooks/exhaustive-deps

  const onAspect = (id) => {
    const next = ASPECTS.find((a) => a.id === id) ?? ASPECTS[0]
    setAspectId(next.id)
    if (!next.w) {
      // Free: start from the current frame and edit both sides
      setCustomW(String(outSize.width))
      setCustomH(String(outSize.height))
      setSizeId('custom')
    } else if (sizeId === 'custom') {
      const h = lockedSide(next, customW, 'width')
      if (h) setCustomH(String(h))
    } else {
      setSizeId(defaultPresetId(next))
    }
  }

  const onSize = (id) => {
    if (id === 'custom') {
      setCustomW(String(outSize.width))
      setCustomH(String(outSize.height))
    }
    setSizeId(id)
  }

  // With a locked aspect, typing one side fills in the other
  const onCustomW = (v) => {
    setCustomW(v)
    const h = lockedSide(locked, v, 'width')
    if (h) setCustomH(String(h))
  }
  const onCustomH = (v) => {
    setCustomH(v)
    const w = lockedSide(locked, v, 'height')
    if (w) setCustomW(String(w))
  }
  const snapCustom = () => {
    const d = exportDimensions(customW, customH, locked)
    setCustomW(String(d.width))
    setCustomH(String(d.height))
  }

  const start = async () => {
    const three = getThree()
    if (!three || busy) return
    setError(null)
    cancelRef.current = false
    setProgress(0)
    // Dev helper: /record?frames=12&from=30 exports a short clip (from second 30) to check the output
    const params = new URLSearchParams(window.location.search)
    try {
      await exportLoop({
        three,
        controller,
        enterExportQuality,
        exitExportQuality,
        width: outSize.width,
        height: outSize.height,
        fps,
        format,
        onProgress: setProgress,
        maxFrames: Number(params.get('frames')) || 0,
        startAt: Number(params.get('from')) || 0,
        shouldCancel: () => cancelRef.current
      })
    } catch (err) {
      console.error(err)
      setError(err?.message || String(err))
    } finally {
      setProgress(null)
    }
  }

  return (
    <aside className="record-panel" aria-label="Record video">
      <h2>Record loop</h2>
      <p className="record-panel__hint">
        Exports one seamless {LOOP_DURATION.toFixed(1)}s loop, rendered frame by frame at full quality.
      </p>

      <label>
        Format
        <select value={format} onChange={(e) => setFormat(e.target.value)} disabled={busy}>
          {EXPORT_FORMATS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </label>

      <label>
        Aspect ratio
        <select value={aspectId} onChange={(e) => onAspect(e.target.value)} disabled={busy}>
          {ASPECTS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>

      <label>
        Size
        <select value={sizeId} onChange={(e) => onSize(e.target.value)} disabled={busy || !locked}>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </select>
      </label>

      {sizeId === 'custom' && (
        <div className="record-panel__custom">
          <label>
            Width
            <input
              type="number"
              inputMode="numeric"
              min={MIN_EXPORT_EDGE}
              max={MAX_EXPORT_EDGE}
              step={2}
              value={customW}
              onChange={(e) => onCustomW(e.target.value)}
              onBlur={snapCustom}
              disabled={busy}
            />
          </label>
          <span aria-hidden="true">×</span>
          <label>
            Height
            <input
              type="number"
              inputMode="numeric"
              min={MIN_EXPORT_EDGE}
              max={MAX_EXPORT_EDGE}
              step={2}
              value={customH}
              onChange={(e) => onCustomH(e.target.value)}
              onBlur={snapCustom}
              disabled={busy}
            />
          </label>
        </div>
      )}

      <p className="record-panel__hint">
        Exports at {outSize.width} × {outSize.height}
        {locked ? ` (${aspect.id})` : ''}. The Figma frame is fitted whole inside it; extra room shows more of the
        flower, and the rings and labels stay on the bottom edge. Type, blur and lines scale with the frame.
      </p>

      <label>
        Frame rate
        <select value={fps} onChange={(e) => setFps(Number(e.target.value))} disabled={busy}>
          <option value={24}>24 fps</option>
          <option value={30}>30 fps</option>
          <option value={60}>60 fps</option>
        </select>
      </label>

      {busy ? (
        <>
          <div className="record-panel__progress" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
            <div style={{ width: `${progress * 100}%` }} />
          </div>
          <p className="record-panel__status">
            {progress >= 1 ? 'Finalising…' : `Rendering ${Math.round(progress * 100)}%`}
          </p>
          <button type="button" onClick={() => (cancelRef.current = true)}>
            Cancel
          </button>
        </>
      ) : (
        <button type="button" className="record-panel__go" onClick={start} disabled={!ready || !supported}>
          {ready ? 'Record video' : 'Loading…'}
        </button>
      )}

      {!supported && <p className="record-panel__error">Video export needs WebCodecs (Chrome, Edge or Safari 17+).</p>}
      {error && <p className="record-panel__error">{error}</p>}
    </aside>
  )
}
