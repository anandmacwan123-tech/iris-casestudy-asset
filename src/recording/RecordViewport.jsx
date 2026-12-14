import { useLayoutEffect, useRef, useState } from 'react'
import { useRecording } from './RecordingContext.jsx'

/** Letterboxed shell — canvas fills this at 100%; render buffer matches active output size. */
export function RecordViewport({ children }) {
  const areaRef = useRef(null)
  const [scale, setScale] = useState(null)
  const { recordOutput } = useRecording()
  const { width, height } = recordOutput

  useLayoutEffect(() => {
    const el = areaRef.current
    if (!el) return

    const update = () => {
      const { width: areaW, height: areaH } = el.getBoundingClientRect()
      if (!areaW || !areaH) return
      setScale(Math.min(areaW / width, areaH / height, 1))
    }

    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [width, height])

  const fitScale =
    scale ??
    (typeof window !== 'undefined'
      ? Math.min((window.innerWidth - 340) / width, (window.innerHeight - 48) / height, 1) * 0.9
      : 0.5)

  return (
    <div ref={areaRef} className="record-viewport-area">
      <div
        className="record-viewport-shell"
        style={{
          width: width * fitScale,
          height: height * fitScale
        }}>
        {children}
      </div>
    </div>
  )
}
