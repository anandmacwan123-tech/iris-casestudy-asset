import { createAutoResolution } from '../metrics/scene/autoResolution.js'
import { QUALITY } from '../metrics/scene/config.js'
import { createAmbient } from './createAmbient.js'
import { LOOP } from './shot.js'

/** Pictures through the lens that make up one frame (glassRenderer.js). */
const LENS = { live: 12, film: 24 }

/** The ambient loop, filling the window. `?t=5` stops it at 5 seconds. */
export async function mountAmbient(root) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display: block; width: 100%; height: 100%; opacity: 0; transition: opacity 1.6s ease'
  root.style.height = '100%'
  root.append(canvas)

  const ambient = await createAmbient(canvas)
  const fill = () => {
    const [least, most] = QUALITY.live.dpr
    ambient.setSize(window.innerWidth, window.innerHeight, Math.min(most, Math.max(least, window.devicePixelRatio)))
  }
  fill()

  /** For filming, frame by frame and in full quality. */
  canvas.drawAt = (t, lens = LENS.film) => ambient.draw(t, { ...QUALITY.export, lens })
  const stopped = new URLSearchParams(window.location.search).get('t')
  if (stopped !== null) {
    canvas.drawAt(Number(stopped) || 0)
    window.addEventListener('resize', () => {
      fill()
      canvas.drawAt(Number(stopped) || 0)
    })
  } else {
    window.addEventListener('resize', fill)
    const auto = createAutoResolution()
    let last = performance.now()
    const tick = (now) => {
      auto.tick((now - last) / 1000)
      last = now
      ambient.draw((now / 1000) % LOOP, { ...QUALITY.live, lens: LENS.live }, auto.share)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  canvas.style.opacity = 1
  canvas.dataset.ready = ''
}
