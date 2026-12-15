import { useRef, useState } from 'react'
import { LOOP_DURATION } from '../timeline/timewarp.js'
import {
  EXPORT_FORMATS,
  EXPORT_SIZES,
  MAX_EXPORT_WIDTH,
  MIN_EXPORT_WIDTH,
  canExportVideo,
  exportDimensions,
  exportLoop
} from './exportLoop.js'

/** /record — export one seamless loop of the animation as a video file. */
export function RecordPanel({ controller, getThree, enterExportQuality, exitExportQuality, ready }) {
  const [format, setFormat] = useState('mp4')
  const [sizeId, setSizeId] = useState('1536')
  // Custom size: free text while typing, snapped to the 3:4 frame on blur / record
  const [customW, setCustomW] = useState('1200')
  const [customH, setCustomH] = useState('1600')
  const [fps, setFps] = useState(30)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const cancelRef = useRef(false)
  const supported = canExportVideo()
  const busy = progress != null

  const preset = EXPORT_SIZES.find((s) => s.id === sizeId)
  const outSize = preset ? exportDimensions(preset.width) : exportDimensions(customW)

  // Width and height stay locked to 3:4 — the UI is laid out on the Figma frame
  const onCustomW = (v) => {
    setCustomW(v)
    const w = Number(v)
    if (w > 0) setCustomH(String(Math.round((w * 4) / 3)))
  }
  const onCustomH = (v) => {
    setCustomH(v)
    const h = Number(v)
    if (h > 0) setCustomW(String(Math.round((h * 3) / 4)))
  }
  const snapCustom = () => {
    const d = exportDimensions(customW)
    setCustomW(String(d.width))
    setCustomH(String(d.height))
  }

  const start = async () => {
    const three = getThree()
    if (!three || busy) return
    setError(null)
    cancelRef.current = false
    setProgress(0)
    try {
      await exportLoop({
        three,
        controller,
        enterExportQuality,
        exitExportQuality,
        width: outSize.width,
        fps,
        format,
        onProgress: setProgress,
        // Dev helper: /record?frames=12 exports a short clip to smoke-test the encoder
        maxFrames: Number(new URLSearchParams(window.location.search).get('frames')) || 0,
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
        Size
        <select value={sizeId} onChange={(e) => setSizeId(e.target.value)} disabled={busy}>
          {EXPORT_SIZES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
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
              min={MIN_EXPORT_WIDTH}
              max={MAX_EXPORT_WIDTH}
              step={6}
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
              min={Math.round((MIN_EXPORT_WIDTH * 4) / 3)}
              max={Math.round((MAX_EXPORT_WIDTH * 4) / 3)}
              step={8}
              value={customH}
              onChange={(e) => onCustomH(e.target.value)}
              onBlur={snapCustom}
              disabled={busy}
            />
          </label>
          <p className="record-panel__hint">
            Locked to 3:4. Exports at {outSize.width} × {outSize.height}; type, blur and lines scale with it.
          </p>
        </div>
      )}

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
