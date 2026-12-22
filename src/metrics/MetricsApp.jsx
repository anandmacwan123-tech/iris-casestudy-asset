import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createController } from './timeline/controller.js'
import { FRAME, SEGMENTS, SLIDER } from './timeline/tracks.js'
import { layoutFor, toComposition } from './layout.js'
import { drawOverlay, measureCapRatio, OVERLAY_FONT_FAMILY } from './overlay/drawOverlay.js'
import { IrisCanvas } from './scene/IrisCanvas.jsx'
import { QUALITY } from './scene/config.js'
import { SHOTS } from './scene/shots.js'

// The encoder (mediabunny) only ships to /record
const RecordPanel = lazy(() => import('./record/RecordPanel.jsx').then((m) => ({ default: m.RecordPanel })))

const FIGMA_ASPECT = FRAME.width / FRAME.height

/** `?aspect=16:9` (any W:H) or `?aspect=fill` (the whole window). Default: the Figma 3:4. */
function parseAspect(value) {
  if (!value) return null
  if (value === 'fill') return 'fill'
  const [w, h] = value.split(/[:x×/]/).map(Number)
  return w > 0 && h > 0 ? w / h : null
}

/** `?pose=focus:azimuth,elevation,distance,x,y,z,fov` tries out a framing for one shot. */
function applyPose(value) {
  const [id, numbers] = (value ?? '').split(':')
  const v = numbers?.split(',').map(Number)
  if (!SHOTS[id] || v?.length !== 7 || !v.every(Number.isFinite)) return
  const pose = { azimuth: v[0], elevation: v[1], distance: v[2], target: v.slice(3, 6), fov: v[6] }
  Object.assign(SHOTS[id], { from: pose, to: pose })
}

function readParams() {
  const p = new URLSearchParams(window.location.search)
  const t = p.get('t')
  applyPose(p.get('pose'))
  return {
    freezeAt: t != null && Number.isFinite(Number(t)) ? Number(t) : null,
    debug: p.has('debug'),
    aspect: parseAspect(p.get('aspect'))
  }
}

const RECORD_PANEL_SPACE = 260 + 24

function fitStage(padding, reserved, aspect) {
  const vw = Math.max(120, window.innerWidth - padding * 2 - reserved)
  const vh = Math.max(120, window.innerHeight - padding * 2)
  if (aspect === 'fill') return { width: Math.round(vw), height: Math.round(vh) }
  const w = Math.max(120, Math.min(vw, vh * aspect))
  return { width: Math.round(w), height: Math.round(w / aspect) }
}

/**
 * Blurred-away words come back while the pointer is on their row. Touch has no
 * hover, so there the first tap brings them back for a few seconds.
 */
const PEEK_TAP_MS = 3500
const PEEK_EASE_S = 0.28

const panelSpace = (recordMode) => (recordMode && window.innerWidth > 720 ? RECORD_PANEL_SPACE : 0)

const inside = (r, x, y) => r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h

export function MetricsApp({ recordMode = false }) {
  const params = useMemo(readParams, [])
  const controller = useMemo(
    () => createController({ startTime: params.freezeAt ?? 0, frozen: params.freezeAt != null }),
    [params]
  )
  const padding = recordMode ? 24 : 0
  // Stage aspect: the Figma 3:4, ?aspect=…, or in /record the export's own frame
  const [aspect, setAspect] = useState(() => (recordMode ? null : params.aspect) ?? FIGMA_ASPECT)
  const [stage, setStage] = useState(() => fitStage(padding, panelSpace(recordMode), aspect))
  const [ready, setReady] = useState(false)
  const [quality, setQuality] = useState(QUALITY.live)
  const [fontReady, setFontReady] = useState(false)
  const overlayRef = useRef(null)
  const hitsRef = useRef(null)
  const threeRef = useRef(null)
  const dragRef = useRef(false)
  const peekRef = useRef({ hover: false, until: 0, value: 0, last: 0 })
  const qualityAppliedRef = useRef(null)

  useLayoutEffect(() => {
    const onResize = () => setStage(fitStage(padding, panelSpace(recordMode), aspect))
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [padding, recordMode, aspect])

  // /record previews exactly the frame that will be exported
  const onFrameChange = useCallback(({ width, height }) => {
    if (width > 0 && height > 0) setAspect(width / height)
  }, [])

  // Overlay text is drawn on canvas — wait for the web font before measuring
  useEffect(() => {
    let alive = true
    document.fonts
      .load(`300 17px ${OVERLAY_FONT_FAMILY}`)
      .catch(() => {})
      .finally(() => {
        if (!alive) return
        const c = overlayRef.current
        if (c) measureCapRatio(c.getContext('2d'))
        setFontReady(true)
      })
    return () => {
      alive = false
    }
  }, [])

  // Size the overlay backing store to CSS size × DPR
  useLayoutEffect(() => {
    const c = overlayRef.current
    if (!c) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    c.width = Math.round(stage.width * dpr)
    c.height = Math.round(stage.height * dpr)
  }, [stage])

  const drawLive = useCallback(() => {
    const c = overlayRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    ctx.clearRect(0, 0, c.width, c.height)
    if (!fontReady) return
    const now = performance.now()
    const peek = peekRef.current
    const dt = Math.min(0.1, (now - peek.last) / 1000)
    peek.last = now
    peek.value += ((peek.hover || now < peek.until ? 1 : 0) - peek.value) * (1 - Math.exp(-dt / PEEK_EASE_S))
    if (peek.value < 0.002) peek.value = 0
    hitsRef.current = drawOverlay(ctx, controller.state, layoutFor(c.width, c.height), peek.value)
  }, [controller, fontReady])

  useEffect(() => {
    if (quality === qualityAppliedRef.current?.quality) qualityAppliedRef.current.resolve()
  }, [quality])

  const enterExportQuality = useCallback(
    () =>
      new Promise((resolve) => {
        qualityAppliedRef.current = { quality: QUALITY.export, resolve }
        setQuality(QUALITY.export)
      }).then(() => new Promise((r) => setTimeout(r, 50))),
    []
  )
  const exitExportQuality = useCallback(() => setQuality(QUALITY.live), [])

  // ——— Pointer interaction on the overlay ———
  // Pointer → Figma composition px (the same space the overlay's hits are in)
  const toFrame = (e) => {
    const r = overlayRef.current.getBoundingClientRect()
    return toComposition(layoutFor(r.width, r.height), e.clientX - r.left, e.clientY - r.top)
  }
  const sliderFracAt = (x) => (x - SLIDER.left) / SLIDER.width

  const onPointerDown = (e) => {
    const hits = hitsRef.current
    if (!hits) return
    const { x, y } = toFrame(e)
    if (hits.slider && hits.slider.visible > 0.35 && inside(hits.slider, x, y)) {
      dragRef.current = true
      e.currentTarget.setPointerCapture(e.pointerId)
      controller.setSliderFrac(sliderFracAt(x))
      return
    }
    if (hits.toggle && hits.toggle.visible > 0.35 && inside(hits.toggle, x, y)) {
      controller.toggleColor()
      return
    }
    const label = hits.labels.find((l) => inside(l, x, y))
    if (label) controller.selectSegment(label.id)
    else if (inside(hits.row, x, y)) peekRef.current.until = performance.now() + PEEK_TAP_MS
  }

  const onPointerMove = (e) => {
    const { x, y } = toFrame(e)
    if (dragRef.current) {
      controller.setSliderFrac(sliderFracAt(x))
      return
    }
    const hits = hitsRef.current
    if (!hits) return
    const overSlider = hits.slider && hits.slider.visible > 0.35 && inside(hits.slider, x, y)
    const overToggle = hits.toggle && hits.toggle.visible > 0.35 && inside(hits.toggle, x, y)
    const overLabel = hits.labels.some((l) => inside(l, x, y))
    peekRef.current.hover = e.pointerType !== 'touch' && inside(hits.row, x, y)
    if ((overSlider || overToggle) && controller.mode === 'hold') controller.touch()
    e.currentTarget.style.cursor = overSlider ? 'ew-resize' : overToggle || overLabel ? 'pointer' : 'default'
  }

  const endDrag = () => {
    dragRef.current = false
  }

  const onPointerLeave = () => {
    peekRef.current.hover = false
  }

  return (
    <div className={recordMode ? 'metrics-page metrics-page--record' : 'metrics-page'}>
      <div
        className={ready ? 'metrics-stage is-ready' : 'metrics-stage'}
        style={{ width: stage.width, height: stage.height }}>
        <div className="metrics-canvas">
          <IrisCanvas
            controller={controller}
            quality={quality}
            onCreated={(state) => {
              threeRef.current = state
            }}
            onAfterRender={drawLive}
            onReady={() => setReady(true)}
          />
        </div>
        <canvas
          ref={overlayRef}
          className="metrics-overlay"
          style={{ width: stage.width, height: stage.height }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onPointerLeave={onPointerLeave}
          aria-hidden="true"
        />
        <A11yControls controller={controller} />
        {!ready && <div className="metrics-loading" aria-live="polite">Loading flower…</div>}
      </div>
      {recordMode && (
        <Suspense fallback={null}>
          <RecordPanel
            controller={controller}
            getThree={() => threeRef.current?.get()}
            enterExportQuality={enterExportQuality}
            exitExportQuality={exitExportQuality}
            onFrameChange={onFrameChange}
            ready={ready}
          />
        </Suspense>
      )}
      {params.debug && <DebugHud controller={controller} />}
    </div>
  )
}

/** Keyboard / screen-reader equivalents of the canvas-drawn controls. */
function A11yControls({ controller }) {
  return (
    <div className="sr-only">
      <p>Iris flower metrics: focus, bloom and color.</p>
      {SEGMENTS.map((seg) => (
        <button key={seg.id} type="button" onClick={() => controller.selectSegment(seg.id)}>
          Show {seg.label.toLowerCase()}
        </button>
      ))}
      <label>
        Focus / bloom amount
        <input
          type="range"
          min={0}
          max={100}
          defaultValue={19}
          onChange={(e) => {
            if (!controller.activeControl()) controller.selectSegment('focus')
            controller.setSliderFrac(Number(e.target.value) / 100)
          }}
        />
      </label>
      <button type="button" onClick={() => controller.toggleColor()}>
        Toggle light / dark
      </button>
    </div>
  )
}

function DebugHud({ controller }) {
  const [text, setText] = useState('')
  useEffect(() => {
    let raf
    const tick = () => {
      const s = controller.state
      setText(
        `${controller.mode}  t=${controller.playhead.toFixed(2)}s  ${s.pct.toFixed(1)}%  ` +
          `lens=${s.windowOpen.toFixed(2)} focus=${s.focusShot.toFixed(2)}/${s.focusFrac.toFixed(2)} ` +
          `bloom=${s.bloomShot.toFixed(2)}/${s.openness.toFixed(2)} color=${s.colorShot.toFixed(2)} light=${s.lightMix.toFixed(2)}`
      )
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [controller])
  return <div className="metrics-debug">{text}</div>
}
