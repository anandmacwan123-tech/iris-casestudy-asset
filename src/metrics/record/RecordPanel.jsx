import { useRef, useState } from 'react'
import { LOOP_DURATION } from '../timeline/tracks.js'
import { EXPORT_FORMATS, EXPORT_SIZES, canExportVideo, exportLoop } from './exportLoop.js'

/** /record — export one seamless loop of the animation as a video file. */
export function RecordPanel({ controller, getThree, enterExportQuality, exitExportQuality, ready }) {
  const [format, setFormat] = useState('mp4')
  const [sizeId, setSizeId] = useState('2x')
  const [fps, setFps] = useState(30)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const cancelRef = useRef(false)
  const supported = canExportVideo()
  const busy = progress != null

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
        scale: EXPORT_SIZES.find((s) => s.id === sizeId).scale,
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
        </select>
      </label>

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
