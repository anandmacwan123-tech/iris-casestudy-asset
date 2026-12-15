import { blendStates, deriveSceneParams, evaluateTimeline } from './evaluate.js'
import { EASE_IN_OUT, clamp01, easeInOutCubic } from './easing.js'
import { LOOP_SECONDS, SEGMENTS, SLIDER, pctToSeconds } from './tracks.js'
import { playbackRateAt } from './timewarp.js'

const IDLE_RESUME_MS = 8000
const BLEND_MS = 1200
const FORWARD_PLAY_LIMIT_S = 7.5
const TOGGLE_MS = 1100
// While dragging, the thumb tracks the finger but the flower and focus ease after it
const BLOOM_FOLLOW_S = 0.9
const FOCUS_FOLLOW_S = 0.35

const wrap = (t) => ((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS
const forwardDistance = (from, to) => wrap(to - from)

/**
 * Owns the playhead. Modes:
 *  - auto   : plays the Figma loop
 *  - seek   : plays (maybe faster) until it parks on a metric's hold point
 *  - hold   : parked; the visitor is driving the slider/toggle
 *  - frozen : fixed time (export / ?t= debug)
 *
 * Every discontinuity (jumping the playhead, dropping a slider override) is
 * covered by blending from the last displayed state, so nothing pops.
 */
export function createController({ startTime = 0, frozen = false } = {}) {
  let playhead = wrap(startTime)
  let mode = frozen ? 'frozen' : 'auto'
  let holdAt = 0
  let speed = 1
  let lastNow = null
  let lastInteract = -Infinity
  let ambient = startTime
  let blend = null
  let toggleTween = null
  const overrides = { focusFrac: null, bloomFrac: null }
  const lens = { bloom: null, focus: null }
  let output = evaluateTimeline(playhead)

  const listeners = new Set()
  const emit = () => listeners.forEach((fn) => fn(api))

  function startBlend(now) {
    blend = { from: { ...output }, start: now, dur: BLEND_MS }
  }

  function clearOverrides(now) {
    if (overrides.focusFrac != null || overrides.bloomFrac != null || toggleTween) startBlend(now)
    overrides.focusFrac = null
    overrides.bloomFrac = null
    toggleTween = null
  }

  function segmentAt(pct) {
    // The segment whose [entry, next entry) range contains pct (wrapping).
    let found = SEGMENTS[SEGMENTS.length - 1]
    for (const seg of SEGMENTS) if (pct >= seg.entry) found = seg
    return found
  }

  function parkOn(seg, now) {
    const holdT = pctToSeconds(seg.hold)
    const entryT = pctToSeconds(seg.entry)
    if (mode === 'hold' && Math.abs(holdAt - holdT) < 1e-6) return
    const fwd = forwardDistance(playhead, holdT)
    const insideSeg = forwardDistance(entryT, playhead) <= holdT - entryT
    if (insideSeg || fwd <= FORWARD_PLAY_LIMIT_S) {
      speed = insideSeg ? 1 : 1.6
    } else {
      startBlend(now)
      playhead = entryT
      speed = 1.25
    }
    mode = 'seek'
    holdAt = holdT
  }

  const api = {
    get mode() {
      return mode
    },
    get playhead() {
      return playhead
    },
    get state() {
      return output
    },
    /** Seconds for loop-periodic ambient motion (sway / env rotation). */
    get ambient() {
      return ambient
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },

    /** Advance one frame. `now` is a ms timestamp (performance.now / rAF). */
    update(now) {
      const dtReal = lastNow == null ? 0 : Math.min(0.1, Math.max(0, (now - lastNow) / 1000))
      // Timeline seconds elapsed: slower overall, much slower through the bloom
      const dt = dtReal * playbackRateAt(playhead)
      lastNow = now
      const prevMode = mode

      if (mode !== 'frozen') ambient += dt

      if (mode === 'auto') {
        playhead = wrap(playhead + dt)
      } else if (mode === 'seek') {
        const step = dt * speed
        if (forwardDistance(playhead, holdAt) <= step) {
          playhead = holdAt
          mode = 'hold'
        } else {
          playhead = wrap(playhead + step)
        }
      } else if (mode === 'hold' && now - lastInteract > IDLE_RESUME_MS) {
        clearOverrides(now)
        mode = 'auto'
      }

      const s = evaluateTimeline(playhead)
      if (overrides.focusFrac != null) s.focusFrac = overrides.focusFrac
      if (overrides.bloomFrac != null) s.bloomFrac = overrides.bloomFrac
      if (toggleTween) {
        const k = EASE_IN_OUT(clamp01((now - toggleTween.start) / TOGGLE_MS))
        s.toggleFrac = toggleTween.from + (toggleTween.to - toggleTween.from) * k
        s.toggleThumb = s.toggleFrac * 50
      }
      deriveSceneParams(s)
      s.sliderProgress = s.sliderFrac * SLIDER.width
      const follow = (key, from, target, seconds) => {
        if (lens[key] == null) lens[key] = from
        lens[key] += (target - lens[key]) * (1 - Math.exp(-dtReal / seconds))
        return lens[key]
      }
      if (overrides.bloomFrac != null) s.bloomAnimFrac = follow('bloom', output.bloomAnimFrac ?? output.bloomFrac, s.bloomFrac, BLOOM_FOLLOW_S)
      else lens.bloom = null
      if (overrides.focusFrac != null) s.focusLensFrac = follow('focus', output.focusLensFrac ?? output.focusFrac, s.focusFrac, FOCUS_FOLLOW_S)
      else lens.focus = null

      if (blend) {
        const k = easeInOutCubic(clamp01((now - blend.start) / blend.dur))
        output = blendStates(blend.from, s, k)
        if (k >= 1) blend = null
      } else {
        output = s
      }

      if (prevMode !== mode) emit()
      return output
    },

    /** Visitor picked FOCUS / BLOOM / COLOUR. */
    selectSegment(id, now = performance.now()) {
      const seg = SEGMENTS.find((x) => x.id === id)
      if (!seg || mode === 'frozen') return
      lastInteract = now
      const current = segmentAt(output.pct)
      if (current.id !== seg.id) clearOverrides(now)
      parkOn(seg, now)
      emit()
    },

    /** Which slider is on screen right now ('focus' | 'bloom' | 'colour' | null). */
    activeControl() {
      if (output.toggleOpacity > 0.35) return 'colour'
      if (output.sliderOpacity > 0.35) return output.sliderIsFocus >= 0.5 ? 'focus' : 'bloom'
      return null
    },

    /** Dragging the Focus/Bloom slider. `frac` is 0–1 along the 578px track. */
    setSliderFrac(frac, now = performance.now()) {
      if (mode === 'frozen') return
      const control = api.activeControl()
      if (control !== 'focus' && control !== 'bloom') return
      lastInteract = now
      const seg = SEGMENTS.find((x) => x.id === control)
      const holdT = pctToSeconds(seg.hold)
      const entryT = pctToSeconds(seg.entry)
      if (mode !== 'hold' || holdAt !== holdT) {
        if (forwardDistance(entryT, playhead) <= holdT - entryT) {
          mode = 'seek'
          speed = 1
        } else {
          // Already fading out — rewind to the open window.
          startBlend(now)
          playhead = holdT
          mode = 'hold'
        }
        holdAt = holdT
        emit()
      }
      overrides[control === 'focus' ? 'focusFrac' : 'bloomFrac'] = clamp01(frac)
    },

    /** Flip the LIGHT/DARK toggle. */
    toggleColour(now = performance.now()) {
      if (mode === 'frozen') return
      lastInteract = now
      const seg = SEGMENTS.find((x) => x.id === 'colour')
      parkOn(seg, now)
      const current = output.toggleFrac
      toggleTween = { from: current, to: current >= 0.5 ? 0 : 1, start: now }
      emit()
    },

    /** Mark the visitor as still interacting (e.g. hovering a held control). */
    touch(now = performance.now()) {
      lastInteract = now
    },

    /** Deterministic time for export / screenshots. */
    freezeAt(t) {
      mode = 'frozen'
      playhead = wrap(t)
      ambient = t
      blend = null
      toggleTween = null
      overrides.focusFrac = null
      overrides.bloomFrac = null
      lastNow = null
      output = deriveSceneParams(evaluateTimeline(playhead))
      output.sliderProgress = output.sliderFrac * SLIDER.width
      return output
    },

    /** Back to autoplay from wherever the playhead is. */
    play(now = performance.now()) {
      mode = 'auto'
      lastNow = now
      emit()
    }
  }

  return api
}
