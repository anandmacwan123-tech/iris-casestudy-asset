import { deriveSceneParams, evaluateTimeline } from './evaluate.js'
import { EASE_IN_OUT, clamp01, smootherstep } from './easing.js'
import { LOOP_SECONDS, RING, SEGMENTS, SLIDER, TOGGLE, pctToSeconds } from './tracks.js'
import { playbackRateAt, realAtTimeline } from './timewarp.js'

const IDLE_RESUME_MS = 8000
const ARRIVAL_HOLD_MS = 5000
/** Letting go of a control, or reopening a lens that was about to close. */
const BLEND_MS = 1200
/** Going to another mode: the lens closes while the camera travels, so take it slowly. */
const JUMP_MS = 2800
/** The playhead waits at the new mode's start for this much of the jump, so two lenses never overlap. */
const JUMP_WAIT = 0.55
/** Whatever was moving when a blend starts glides to a halt within this time. */
const GLIDE_MS = 700
/** Changes of playback speed ease in over about this long. */
const RATE_EASE_S = 0.3
/** A mode this close ahead (timeline seconds) is simply played towards. */
const FORWARD_PLAY_LIMIT_S = 6
const TOGGLE_MS = 1100
// While dragging, the thumb tracks the finger but the flower and focus ease after it
const BLOOM_FOLLOW_S = 0.9
const FOCUS_FOLLOW_S = 0.35

/** State values that must not overshoot while a blend settles. */
const WITHIN_0_1 = [
  ...['sliderOpacity', 'toggleOpacity', 'toggleFrac', 'openness'],
  ...SEGMENTS.flatMap(({ id }) => [`${id}On`, `${id}Shot`, `${id}Through`])
]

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
 * covered by a blend from what is on screen, motion included, so nothing pops
 * or stops dead, even when a visitor changes their mind halfway.
 */
export function createController({ startTime = 0, frozen = false } = {}) {
  let playhead = wrap(startTime)
  let mode = frozen ? 'frozen' : 'auto'
  let holdAt = 0
  let speed = 1
  let rate = 1 // current playback speed, easing towards `speed`
  let lastNow = null
  let lastInteract = -Infinity
  let ambient = realAtTimeline(startTime)
  let blend = null
  let toggleTween = null
  const overrides = { focusFrac: null, bloomFrac: null }
  const lens = { bloom: null, focus: null }
  let output = evaluateTimeline(playhead)
  let velocity = {} // change per ms of everything in `output`

  const listeners = new Set()
  const emit = () => listeners.forEach((fn) => fn(api))

  function startBlend(now, ms = BLEND_MS, wait = 0) {
    // From the last frame shown, not from the click, or everything would stand still for a frame
    const start = lastNow ?? now
    blend = { from: output, velocity: { ...velocity }, offset: null, start, ms, waitUntil: start + ms * wait }
  }

  /** Lay the running blend over the timeline's state `s`. */
  function applyBlend(s, now) {
    const t = now - blend.start
    // A slider on its way out fades where it stands
    if (s.sliderOpacity < 0.01) s.sliderProgress = blend.from.sliderProgress
    if (!blend.offset) {
      blend.offset = {}
      for (const key in s) blend.offset[key] = blend.from[key] - s[key]
    }
    const rest = 1 - smootherstep(t / blend.ms)
    // Starts at the old speed, ends still: s − 6s³ + 8s⁴ − 3s⁵
    const g = clamp01(t / GLIDE_MS)
    const glide = GLIDE_MS * g * (1 + g * g * (-6 + g * (8 - 3 * g)))
    for (const key in s) s[key] += blend.offset[key] * rest + (blend.velocity[key] ?? 0) * glide
    for (const key of WITHIN_0_1) s[key] = clamp01(s[key])
    for (const { id } of SEGMENTS) s[`${id}RingSize`] = Math.max(RING.size, s[`${id}RingSize`])
    const { openness } = s
    // Place the lens last, so it stays on its ring
    deriveSceneParams(s)
    s.openness = openness
    if (t >= blend.ms) blend = null
    return s
  }

  function clearOverrides(now) {
    if (overrides.focusFrac != null || overrides.bloomFrac != null || toggleTween) startBlend(now)
    overrides.focusFrac = null
    overrides.bloomFrac = null
    toggleTween = null
  }

  /** The segment the playhead is in: from its entry up to the next one's. */
  function currentSegment() {
    let found = SEGMENTS[SEGMENTS.length - 1]
    for (const seg of SEGMENTS) if (playhead >= pctToSeconds(seg.entry)) found = seg
    return found
  }

  /** Go to a mode and stay there. */
  function parkOn(seg, now) {
    const holdT = pctToSeconds(seg.hold)
    const entryT = pctToSeconds(seg.entry)
    if (mode === 'hold' && Math.abs(holdAt - holdT) < 1e-6) return
    holdAt = holdT
    mode = 'seek'
    if (forwardDistance(entryT, playhead) <= holdT - entryT) {
      // Already on its way
      speed = 1
    } else if (currentSegment().id === seg.id && output.windowOpen > 0.05) {
      // Its lens is just closing: open it again
      startBlend(now)
      playhead = holdT
      mode = 'hold'
      rate = 0
    } else if (forwardDistance(playhead, holdT) <= FORWARD_PLAY_LIMIT_S) {
      speed = 1.6
    } else {
      startBlend(now, JUMP_MS, JUMP_WAIT)
      playhead = entryT
      speed = 1.25
      rate = 0
    }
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
    /** Real seconds, for the loop-periodic ambient motion (breeze, light, camera float). */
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
      const waiting = blend && now < blend.waitUntil
      const goal = mode === 'auto' ? 1 : mode === 'seek' && !waiting ? speed : 0
      rate += (goal - rate) * (1 - Math.exp(-dtReal / RATE_EASE_S))
      const dt = dtReal * rate * playbackRateAt(playhead)
      lastNow = now
      const prevMode = mode

      // The breeze, light and camera float run on real time, so they keep an even
      // pace through the slow bloom and carry on while the playhead is parked
      if (mode !== 'frozen') ambient += dtReal

      if (mode === 'auto') {
        playhead = wrap(playhead + dt)
      } else if (mode === 'seek') {
        if (forwardDistance(playhead, holdAt) <= dt) {
          playhead = holdAt
          mode = 'hold'
          // However long the way here took, leave time to try the control
          lastInteract = Math.max(lastInteract, now - IDLE_RESUME_MS + ARRIVAL_HOLD_MS)
        } else {
          playhead = wrap(playhead + dt)
        }
      } else if (mode === 'hold' && now - lastInteract > IDLE_RESUME_MS) {
        clearOverrides(now)
        mode = 'auto'
      }

      const s = evaluateTimeline(playhead)
      const follow = (key, from, target, seconds) => {
        if (lens[key] == null) lens[key] = from
        lens[key] += (target - lens[key]) * (1 - Math.exp(-dtReal / seconds))
        return lens[key]
      }
      if (overrides.focusFrac != null) {
        s.focusFrac = overrides.focusFrac
        s.focusLensFrac = follow('focus', output.focusLensFrac, s.focusFrac, FOCUS_FOLLOW_S)
      } else lens.focus = null
      if (overrides.bloomFrac != null) {
        s.bloomFrac = overrides.bloomFrac
        s.bloomAnimFrac = follow('bloom', output.bloomAnimFrac, s.bloomFrac, BLOOM_FOLLOW_S)
      } else lens.bloom = null
      if (toggleTween) {
        const k = EASE_IN_OUT(clamp01((now - toggleTween.start) / TOGGLE_MS))
        s.toggleFrac = toggleTween.from + (toggleTween.to - toggleTween.from) * k
        s.toggleThumb = s.toggleFrac * TOGGLE.width
      }
      deriveSceneParams(s)
      s.sliderProgress = s.sliderFrac * SLIDER.width

      const before = output
      output = blend ? applyBlend(s, now) : s
      if (dtReal > 0) for (const key in output) velocity[key] = (output[key] - before[key]) / (dtReal * 1000)

      if (prevMode !== mode) emit()
      return output
    },

    /** Visitor picked FOCUS / BLOOM / COLOR. */
    selectSegment(id, now = performance.now()) {
      const seg = SEGMENTS.find((x) => x.id === id)
      if (!seg || mode === 'frozen') return
      lastInteract = now
      if (currentSegment().id !== seg.id) clearOverrides(now)
      parkOn(seg, now)
      emit()
    },

    /** Which slider is on screen right now ('focus' | 'bloom' | 'color' | null). */
    activeControl() {
      if (output.toggleOpacity > 0.35) return 'color'
      if (output.sliderOpacity > 0.35) return output.sliderIsFocus >= 0.5 ? 'focus' : 'bloom'
      return null
    },

    /** Dragging the Focus/Bloom slider. `frac` is 0–1 along the 578px track. */
    setSliderFrac(frac, now = performance.now()) {
      if (mode === 'frozen') return
      const control = api.activeControl()
      if (control !== 'focus' && control !== 'bloom') return
      lastInteract = now
      const before = mode
      parkOn(SEGMENTS.find((x) => x.id === control), now)
      if (mode !== before) emit()
      overrides[control === 'focus' ? 'focusFrac' : 'bloomFrac'] = clamp01(frac)
    },

    /** Flip the LIGHT/DARK toggle. */
    toggleColor(now = performance.now()) {
      if (mode === 'frozen') return
      lastInteract = now
      parkOn(SEGMENTS.find((x) => x.id === 'color'), now)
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
      rate = 1
      playhead = wrap(t)
      ambient = realAtTimeline(t)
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
