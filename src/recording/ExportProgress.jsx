import { useRecording } from './RecordingContext.jsx'

export function ExportProgress() {
  const { isPlaying, isExporting, exportProgress, stopPreview } = useRecording()

  if (isPlaying) {
    return (
      <div className="export-progress export-progress--interactive" role="status" aria-live="polite">
        <div className="export-progress__label">Preview playing…</div>
        <div className="export-progress__track">
          <div className="export-progress__fill export-progress__fill--indeterminate" />
        </div>
        <button type="button" className="export-progress__stop" onClick={stopPreview}>
          Stop
        </button>
      </div>
    )
  }

  if (!isExporting) return null

  const pct = Math.round(exportProgress * 100)
  const label = pct >= 100 ? 'Finalizing WebM…' : `Exporting WebM… ${pct}%`

  return (
    <div className="export-progress" role="status" aria-live="polite" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="export-progress__label">{label}</div>
      <div className="export-progress__track">
        <div className="export-progress__fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}
