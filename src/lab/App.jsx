import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, Fragment } from 'react'
import { Canvas, createPortal, useFrame, useThree } from '@react-three/fiber'
import {
  Environment,
  MeshTransmissionMaterial,
  useAnimations,
  useFBO,
  useGLTF
} from '@react-three/drei'
import { useControls, button } from 'leva'
import * as THREE from 'three'
import { Effects } from './Effects'
import { FocusPortal, RENDER_SIZE_PRESETS, resolveCompositeSize, pickDefaultRenderSize } from './FocusPortal'
import { INK_PALETTES } from './InkWash'
import { mergeSceneParams, useRecording } from './recording/RecordingContext.jsx'
import { CameraRig, RecordingCanvasBridge } from './recording/CameraRig.jsx'
import { getEffectivePerf, RECORD_LOOK, RECORD_QUALITY } from './recording/recordSettings.js'
import { RecordViewport } from './recording/RecordViewport.jsx'
import { RecordStudioBoot } from './recording/RecordStudioBoot.jsx'
import { ExportProgress } from './recording/ExportProgress.jsx'

const DEFAULT_RENDER_SIZE = pickDefaultRenderSize(
  typeof window !== 'undefined' ? Math.min(window.innerWidth, window.innerHeight) : 720
)

/** Bare MTM — thickness / roughness / colour only; extras forced off for this experiment. */
const NOOMO_DEFAULTS = {
  backside: false,
  thickness: 0.4,
  backsideThickness: 0,
  reflectivity: 0.08,
  roughness: 0.2,
  anisotropy: 0,
  chromaticAberration: 0,
  distortion: 0,
  temporalDistortion: 0,
  anisotropicBlur: 0,
  color: '#f7cfff'
}

const PETAL_GLASS_DEFAULTS = {
  ...NOOMO_DEFAULTS,
  thickness: 0.4,
  reflectivity: 0.2,
  chromaticAberration: 0.13,
  color: '#d7ccf5'
}

/**
 * Archived scene looks — kept for restore / revert.
 * Not wired to the presets dropdown; copy entries back into SCENE_PRESETS if needed.
 */
const SCENE_PRESETS_ARCHIVE = {
  Default: {
    petalGlass: {
      thickness: 0.4,
      reflectivity: 0.2,
      roughness: 0.2,
      color: '#c2d6ff',
      chromaticAberration: 0,
      distortion: 0,
      anisotropicBlur: 0
    },
    petalRim: {
      enabled: true,
      colorSource: 'highlight',
      power: 1.65,
      strength: 1.47
    },
    xray: {
      wash: '#e8dff5',
      ink: '#000000',
      accent: '#000000',
      highlight: '#ff9900'
    },
    scene: {
      background: '#cebfff',
      wash: 0.48,
      envBlur: 0.46,
      envIntensity: 1.01
    }
  },
  Indigo: {
    petalGlass: {
      thickness: 0.4,
      reflectivity: 0.08,
      roughness: 0.2,
      color: '#f7cfff',
      chromaticAberration: 0,
      distortion: 0,
      anisotropicBlur: 0
    },
    petalRim: {
      enabled: true,
      colorSource: 'accent',
      power: 0.75,
      strength: 2.75
    },
    xray: {
      wash: '#e8dff5',
      ink: '#2a1f6e',
      accent: '#7c5cbf',
      highlight: '#f4eeff'
    },
    scene: {
      background: '#181130',
      wash: 0.95,
      envBlur: 0.46,
      envIntensity: 1.01
    }
  },
  /** Previous Light look (before Mono-based rewrite). */
  Light: {
    petalGlass: {
      thickness: 0.4,
      reflectivity: 0.08,
      roughness: 0.2,
      color: '#e8f4ff',
      chromaticAberration: 0,
      distortion: 0,
      anisotropicBlur: 0
    },
    petalRim: {
      enabled: true,
      colorSource: 'accent',
      power: 2.6,
      strength: 2.75
    },
    xray: {
      wash: '#e8dff5',
      ink: '#2a1f6e',
      accent: '#7c5cbf',
      highlight: '#f4eeff'
    },
    scene: {
      background: '#FCFCF2',
      wash: 0.28,
      envBlur: 0.55,
      envIntensity: 1.55
    }
  },
  Coral: {
    petalGlass: {
      thickness: 0.4,
      reflectivity: 0.08,
      roughness: 0.2,
      color: '#d2b4f0',
      chromaticAberration: 0,
      distortion: 0,
      anisotropicBlur: 0
    },
    petalRim: {
      enabled: true,
      colorSource: 'accent',
      power: 1.65,
      strength: 1.47
    },
    xray: {
      wash: '#ffffff',
      ink: '#8000ff',
      accent: '#ff8d21',
      highlight: '#ffffff'
    },
    scene: {
      background: '#1d0e4e',
      wash: 0.81,
      envBlur: 0.46,
      envIntensity: 1.01
    }
  },
  Mono: {
    petalGlass: {
      thickness: 0.4,
      reflectivity: 0.2,
      roughness: 0.2,
      color: '#b7b7b7',
      chromaticAberration: 0,
      distortion: 0,
      anisotropicBlur: 0
    },
    petalRim: {
      enabled: true,
      colorSource: 'highlight',
      power: 1.65,
      strength: 1.47
    },
    xray: {
      wash: '#e8dff5',
      ink: '#000000',
      accent: '#000000',
      highlight: '#ffffff'
    },
    scene: {
      background: '#c1c1c1',
      wash: 0.48,
      envBlur: 0.46,
      envIntensity: 1.01
    }
  },
  /** Now exposed as Dark. */
  Radioactive: {
    petalGlass: {
      thickness: 0.4,
      reflectivity: 0.2,
      roughness: 0.2,
      color: '#ffe5a3',
      chromaticAberration: 0,
      distortion: 0,
      anisotropicBlur: 0
    },
    petalRim: {
      enabled: true,
      colorSource: 'highlight',
      power: 0.5,
      strength: 0.93
    },
    xray: {
      wash: '#cbd6ef',
      ink: '#db7d7d',
      accent: '#7bb8e3',
      highlight: '#0036ff'
    },
    scene: {
      background: '#221523',
      wash: 0.99,
      envBlur: 0.46,
      envIntensity: 1.01
    }
  }
}

/** Scene looks — glass / fresnel / wash / xray palette. Order = dropdown order.
 * Each preset sets every controlled field so switching clears prior overrides.
 * Light = Mono + lilac/CA/wash tweaks; Dark = Radioactive (relabelled). */
const SCENE_PRESETS = {
  Light: {
    petalGlass: {
      thickness: 0.4,
      reflectivity: 0.2,
      roughness: 0.2,
      color: '#d7ccf5',
      chromaticAberration: 0.13,
      distortion: 0,
      anisotropicBlur: 0
    },
    petalRim: {
      enabled: true,
      colorSource: 'highlight',
      power: 1.65,
      strength: 1.47
    },
    xray: {
      wash: '#ffffff',
      ink: '#d913ff',
      accent: '#e89cff',
      highlight: '#060541'
    },
    scene: {
      background: '#c4e7ff',
      wash: 0.81,
      envBlur: 0.46,
      envIntensity: 1.01
    }
  },
  Dark: {
    ...SCENE_PRESETS_ARCHIVE.Radioactive,
    petalGlass: {
      ...SCENE_PRESETS_ARCHIVE.Radioactive.petalGlass,
      chromaticAberration: 0.13,
      color: '#fffab7'
    }
  }
}

/** Minimal glass knobs — extras stay available but default off. */
function glassControls(defaults = NOOMO_DEFAULTS) {
  return {
    thickness: { value: defaults.thickness, min: 0, max: 5, step: 0.01 },
    reflectivity: { value: defaults.reflectivity, min: 0, max: 1, step: 0.01 },
    roughness: { value: defaults.roughness, min: 0, max: 1, step: 0.01 },
    color: defaults.color,
    // Kept for A/B — leave at 0 for the bare FBO→MTM look
    chromaticAberration: { value: defaults.chromaticAberration, min: 0, max: 1, step: 0.01 },
    distortion: { value: defaults.distortion, min: 0, max: 10, step: 0.01 },
    anisotropicBlur: { value: defaults.anisotropicBlur, min: 0, max: 10, step: 0.01 }
  }
}

/** Bare MTM props for a custom FBO buffer (no MTM internal resolution pass). */
function toBareMtmProps(glass) {
  return {
    side: THREE.DoubleSide,
    backside: false,
    thickness: glass.thickness,
    backsideThickness: 0,
    roughness: glass.roughness,
    anisotropy: 0,
    chromaticAberration: glass.chromaticAberration ?? 0,
    distortion: glass.distortion ?? 0,
    distortionScale: 0.55,
    temporalDistortion: 0,
    anisotropicBlur: glass.anisotropicBlur ?? 0,
    samples: Math.max(1, glass.samples ?? 1),
    // MTM always allocates an unused internal FBO; keep it tiny when we supply buffer
    resolution: 1,
    transmission: 1,
    ior: 1.5,
    color: glass.color,
    reflectivity: glass.reflectivity,
    transmissionSampler: false
  }
}

const DEFAULT_PALETTE = 'Lilac + Indigo'
const DEFAULT_INK = INK_PALETTES[DEFAULT_PALETTE]

/** Usable tip of Iris "Action" clip — ignore keyframes past this. */
const IRIS_ANIM_DURATION = 5

export function App() {
  const recording = useRecording()
  const isStudio = recording.isStudio
  const isRecordQuality = recording.isRecordQuality
  const isOrchestrated = recording.isOrchestrated
  const [petalMaterial, setPetalMaterial] = useControls(
    'glass',
    () => glassControls(PETAL_GLASS_DEFAULTS),
    { collapsed: true, order: 1 }
  )
  const [petalRim, setPetalRim] = useControls(
    'rim',
    () => ({
      enabled: { value: true, label: 'fresnel halo' },
      colorSource: {
        value: 'highlight',
        options: ['wash', 'ink', 'accent', 'highlight'],
        label: 'rim from palette'
      },
      power: { value: 1.65, min: 0.5, max: 8, step: 0.05, label: 'rim power' },
      strength: { value: 1.47, min: 0, max: 4, step: 0.01, label: 'rim strength' }
    }),
    { collapsed: true, order: 3 }
  )

  const [inkGui, setInk] = useControls(
    'xray colours',
    () => ({
      palette: {
        value: DEFAULT_PALETTE,
        options: Object.keys(INK_PALETTES)
      },
      wash: SCENE_PRESETS.Light.xray.wash,
      ink: { value: SCENE_PRESETS.Light.xray.ink, label: 'ink colour' },
      accent: SCENE_PRESETS.Light.xray.accent,
      highlight: SCENE_PRESETS.Light.xray.highlight
    }),
    { collapsed: true, order: 4 }
  )

  const [animGui] = useControls(
    'animation',
    () => ({
      scrub: { value: 5.0, min: 0, max: IRIS_ANIM_DURATION, step: 0.01, label: 'scrub (s)' },
      scale: { value: 8, min: 0.5, max: 40, step: 0.1, label: 'model scale' },
      y: { value: -3.4, min: -8, max: 2, step: 0.05, label: 'y offset' }
    }),
    { collapsed: true, order: 5, render: () => !isRecordQuality },
    [isRecordQuality]
  )

  const [sceneGui, setScene] = useControls(
    'scene',
    () => {
      const visual = {
        background: { value: SCENE_PRESETS.Light.scene.background, label: 'Wash Colour' },
        wash: { value: SCENE_PRESETS.Light.scene.wash, min: 0, max: 1, step: 0.01, label: 'wash amount' },
        envBlur: { value: SCENE_PRESETS.Light.scene.envBlur, min: 0, max: 1, step: 0.01, label: 'env blur' },
        envIntensity: {
          value: SCENE_PRESETS.Light.scene.envIntensity,
          min: 0,
          max: 3,
          step: 0.01,
          label: 'env light'
        },
        ssgi: { value: false, label: 'SSGI lighting' },
        'Reset All': button(() => window.location.reload())
      }
      if (isOrchestrated) return visual
      return {
        ...visual,
        envSpeed: { value: 0.08, min: 0, max: 0.5, step: 0.01, label: 'env rotate' },
        breeze: { value: true, label: 'breeze sway' },
        breezeStrength: { value: 0.01, min: 0, max: 0.2, step: 0.001, label: 'breeze amount' },
        breezeSpeed: { value: 1.0, min: 0.1, max: 2.5, step: 0.05, label: 'breeze speed' },
        autoRotate: false
      }
    },
    { collapsed: true, order: 6 },
    [isOrchestrated]
  )

  const [performance] = useControls(
    'performance',
    () => ({
      samples: { value: 1, min: 1, max: 32, step: 1 },
      fboScale: {
        value: 0.7,
        min: 0.25,
        max: 2,
        step: 0.05,
        label: 'FBO × flower'
      }
    }),
    { collapsed: true, order: 7, render: () => !isRecordQuality },
    [isRecordQuality]
  )

  const [focusGui] = useControls(
    'focus',
    () => ({
      enabled: { value: true, label: 'blur plate' },
      circle: { value: 0.61, min: 0.05, max: 1.5, step: 0.01, label: 'circle size' },
      feather: { value: 0.33, min: 0.01, max: 0.8, step: 0.01, label: 'feather' },
      blur: { value: 1.72, min: 0, max: 3, step: 0.01, label: 'blur amount' }
    }),
    { collapsed: true, order: 8, render: () => !isRecordQuality },
    [isRecordQuality]
  )

  const [outputGui] = useControls(
    'output',
    () => ({
      renderSize: {
        value: DEFAULT_RENDER_SIZE,
        options: ['Native', '120p', '256p', '480p', '720p', '1080p'],
        label: 'flower buffer'
      }
    }),
    { collapsed: true, order: 9, render: () => !isRecordQuality },
    [isRecordQuality]
  )

  const lutGui = useControls(
    'grade',
    {
      enabled: { value: true, label: 'LUT grade' },
      intensity: { value: 1, min: 0, max: 1, step: 0.01, label: 'LUT amount' }
    },
    { collapsed: true, order: 10 }
  )

  const [animPresetId, setAnimPresetId] = useState(isStudio ? 'close-open' : 'test-breathe')
  const [cameraPathId, setCameraPathId] = useState(isStudio ? 'close' : 'hero')
  const [focusPresetId, setFocusPresetId] = useState('static')
  const [exportDuration, setExportDuration] = useState(isStudio ? 15 : 12)
  const [captureBusy, setCaptureBusy] = useState(false)
  const recordDuration = useRef(isStudio ? 15 : 12)
  const recordFps = useRef(30)
  const recordingRef = useRef(recording)
  const setRecordingRef = useRef(() => {})
  const timelineScrubRef = useRef(0)
  recordingRef.current = recording

  useEffect(() => {
    if (!isStudio) return
    setPetalMaterial({ chromaticAberration: RECORD_LOOK.chromaticAberration })
  }, [isStudio, setPetalMaterial])

  const enterFreeExplore = () => {
    recording.stopOrchestration()
  }

  const loadCurrentCameraPath = (id = cameraPathId) => {
    setCameraPathId(id)
    recording.loadCameraPath(id)
  }

  const loadCurrentFocusPreset = (id = focusPresetId) => {
    setFocusPresetId(id)
    recording.loadFocusPreset(id)
  }

  const loadCurrentAnimPreset = (id = animPresetId) => {
    setAnimPresetId(id)
    const def = recording.loadAnimationPreset(id)
    if (def?.duration) {
      recordDuration.current = def.duration
      setExportDuration(def.duration)
    }
    setRecordingRef.current({ timeline: 0 })
    timelineScrubRef.current = 0
    return def
  }

  const ensureAnimPresetLoaded = () => {
    const rec = recordingRef.current
    const activeId = rec.activePresetRef.current?.id
    if (!rec.timelineReady || activeId !== animPresetId) {
      loadCurrentAnimPreset(animPresetId)
    }
  }

  const runPreview = async () => {
    if (captureBusy) return
    setCaptureBusy(true)
    try {
      ensureAnimPresetLoaded()
      await recordingRef.current.playPreview({
        duration: recordDuration.current,
        fps: recordFps.current,
        onFrame: (t) => {
          timelineScrubRef.current = t
          setRecordingRef.current({ timeline: t })
        }
      })
    } catch (err) {
      console.error('Preview failed:', err)
    } finally {
      setCaptureBusy(false)
    }
  }

  const runExport = async () => {
    if (captureBusy) return
    setCaptureBusy(true)
    try {
      ensureAnimPresetLoaded()
      const blob = await recordingRef.current.exportWebM({
        duration: recordDuration.current,
        fps: recordFps.current
      })
      if (!blob) console.warn('Export produced no file — is the canvas ready?')
    } catch (err) {
      console.error('Export failed:', err)
    } finally {
      setCaptureBusy(false)
    }
  }

  useControls(
    'camera',
    () => ({
      preset: {
        value: 'hero',
        options: recording.cameraPresetIds,
        label: 'jump to',
        onChange: (id) => recording.applyCameraPreset(id)
      },
      'Log position JSON': button(() => recording.logCameraPreset())
    }),
    { collapsed: true, order: 11, render: () => !isRecordQuality },
    [isRecordQuality]
  )

  const [, setRecording] = useControls(
    'recording',
    () => {
      if (!isStudio && !recording.isOrchestrated) {
        return {
          'Open record studio →': button(() => {
            window.location.href = '/lab/record'
          })
        }
      }

      const shared = {
        animPreset: {
          value: animPresetId,
          options: recording.animationPresetIds,
          label: 'anim preset',
          onChange: (v) => {
            setAnimPresetId(v)
            if (recording.timelineReady) loadCurrentAnimPreset(v)
          }
        },
        cameraPath: {
          value: cameraPathId,
          options: recording.cameraPathOptions,
          label: 'camera path',
          onChange: (v) => {
            loadCurrentCameraPath(v)
          }
        },
        zoom: {
          value: recording.cameraZoom,
          min: -4,
          max: 8,
          step: 0.05,
          label: 'zoom (dolly)',
          onChange: (v) => {
            recording.setFramingZoom(v)
          }
        },
        focusPreset: {
          value: focusPresetId,
          options: recording.focusPresetOptions,
          label: 'focus preset',
          onChange: (v) => {
            loadCurrentFocusPreset(v)
          }
        },
        orientation: {
          value: recording.recordOrientation,
          options: recording.recordOrientationOptions,
          label: 'orientation',
          onChange: (v) => {
            recording.setRecordOutput({ orientation: v })
          }
        },
        resolution: {
          value: recording.recordResolutionId,
          options: recording.recordResolutionOptions,
          label: 'output size',
          onChange: (v) => {
            recording.setRecordOutput({ resolutionId: v })
          }
        },
        duration: {
          value: exportDuration,
          min: 1,
          max: 120,
          step: 0.5,
          label: 'duration (s)',
          onChange: (v) => {
            recordDuration.current = v
            setExportDuration(v)
          }
        },
        fps: {
          value: 30,
          min: 12,
          max: 60,
          step: 1,
          label: 'video fps',
          onChange: (v) => {
            recordFps.current = v
          }
        },
        'Preview play': button(() => {
          void runPreview()
        }, { disabled: captureBusy || recording.isPlaying }),
        'Stop preview': button(() => {
          recordingRef.current.stopPreview()
        }, { disabled: !recording.isPlaying }),
        'Export WebM': button(() => {
          void runExport()
        }, { disabled: captureBusy })
      }

      if (recording.isOrchestrated) {
        shared.timeline = {
          value: timelineScrubRef.current,
          min: 0,
          max: exportDuration,
          step: 0.033,
          label: 'scrub (s)',
          disabled: captureBusy,
          onChange: (t) => {
            if (captureBusy) return
            timelineScrubRef.current = t
            recording.seekOrchestration(t)
          }
        }
      }

      if (isStudio) {
        return {
          ...shared,
          '← Back to lab': button(() => {
            window.location.href = '/lab'
          })
        }
      }

      return {
        ...shared,
        'Free explore': button(enterFreeExplore)
      }
    },
    { collapsed: true, order: 12 },
    [
      animPresetId,
      cameraPathId,
      focusPresetId,
      exportDuration,
      isStudio,
      isOrchestrated,
      captureBusy,
      recording.isPlaying,
      recording.cameraZoom,
      recording.recordOrientation,
      recording.recordResolutionId
    ]
  )
  setRecordingRef.current = setRecording

  const applyingPreset = useRef(false)

  const applyScenePreset = (name) => {
    const preset = SCENE_PRESETS[name]
    if (!preset) return
    applyingPreset.current = true
    setPetalMaterial(preset.petalGlass)
    setPetalRim(preset.petalRim)
    setScene(preset.scene)
    // Always replace xray colours so prior customs don't linger when switching looks
    if (preset.xray) setInk(preset.xray)
    queueMicrotask(() => {
      applyingPreset.current = false
    })
  }

  useControls(
    'presets',
    () => ({
      scenePreset: {
        value: 'Light',
        options: Object.keys(SCENE_PRESETS),
        label: 'scene look',
        onChange: applyScenePreset
      }
    }),
    { collapsed: true, order: -1 }
  )

  // Palette dropdown only — skip mount so Light preset xray colours aren't overwritten
  const paletteReady = useRef(false)
  useEffect(() => {
    if (!paletteReady.current) {
      paletteReady.current = true
      return
    }
    if (applyingPreset.current) return
    const preset = INK_PALETTES[inkGui.palette]
    if (!preset) return
    setInk({
      wash: preset.wash,
      ink: preset.ink,
      accent: preset.accent,
      highlight: preset.highlight
    })
  }, [inkGui.palette, setInk])

  const paletteColors = {
    wash: inkGui.wash,
    ink: inkGui.ink,
    accent: inkGui.accent,
    highlight: inkGui.highlight
  }

  const perf = getEffectivePerf(
    {
      samples: performance.samples,
      fboScale: performance.fboScale,
      renderSize: outputGui.renderSize
    },
    recording.isRecordQuality
  )

  const glassMaterial = recording.isRecordQuality
    ? { ...petalMaterial, ...perf, chromaticAberration: RECORD_LOOK.chromaticAberration }
    : { ...petalMaterial, ...perf }

  const scene = mergeSceneParams(
    {
      scrub: animGui.scrub,
      breeze: sceneGui.breeze,
      breezeStrength: sceneGui.breezeStrength,
      breezeSpeed: sceneGui.breezeSpeed,
      focusEnabled: focusGui.enabled,
      focusCircle: focusGui.circle,
      focusCenterY: 0.5,
      focusFeather: focusGui.feather,
      focusBlur: focusGui.blur,
      deterministicTime: recording.timelineReady ? recording.orchestrationTimeRef.current : null
    },
    recording
  )

  // Stable gl config — inline `gl={{}}` remounts WebGL when leva toggles
  const glConfig = useMemo(
    () => ({
      antialias: !sceneGui.ssgi,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true
    }),
    [sceneGui.ssgi]
  )

  const canvasProps = recording.isRecordQuality
    ? {
        dpr: RECORD_QUALITY.dpr,
        frameloop: 'always',
        style: { width: '100%', height: '100%', display: 'block' }
      }
    : {
        dpr: [1, 1.5],
        frameloop: 'always',
        style: { width: '100%', height: '100%' }
      }

  const canvas = (
    <Canvas {...canvasProps} gl={glConfig} camera={{ position: [0, 0, 9], fov: 45, near: 0.1, far: 1000 }}>
      {isStudio && <RecordStudioBoot />}
      <color attach="background" args={[sceneGui.background]} />
      <ambientLight intensity={0.2} />
      {/* Sunset-keyed lights so glass still “catches” warmth when the sky is washed */}
      <directionalLight position={[6, 4, 2]} intensity={1.35} color="#ffb39a" />
      <directionalLight position={[-4, 2, -3]} intensity={0.55} color="#9aabb8" />
      <Suspense fallback={<FallbackMarker />}>
        <RotatingSunsetEnvironment
          blur={sceneGui.envBlur}
          speed={sceneGui.envSpeed ?? 0.08}
          washColor={sceneGui.background}
          washAmount={sceneGui.wash}
          envIntensity={sceneGui.envIntensity}
          deterministicTime={scene.deterministicTime}
        />
        <GlassMuse
          glass={glassMaterial}
          breeze={sceneGui.breeze ?? true}
          breezeStrength={scene.breezeStrength}
          breezeSpeed={scene.breezeSpeed}
          animTime={scene.scrub}
          deterministicTime={scene.deterministicTime}
          modelScale={animGui?.scale ?? 8}
          y={animGui?.y ?? -3.4}
          petalRim={{
            ...petalRim,
            color: paletteColors[petalRim.colorSource] || paletteColors.highlight
          }}
        />
      </Suspense>
      <CameraRig autoRotate={sceneGui.autoRotate ?? false} enabled={!recording.isExporting} />
      <RecordingCanvasBridge />
      {sceneGui.ssgi && <Effects />}
      <FocusPortal
        enabled={scene.focusEnabled && !sceneGui.ssgi}
        circle={scene.focusCircle}
        circleCenterY={scene.focusCenterY}
        feather={scene.focusFeather}
        blur={scene.focusBlur}
        lutEnabled={lutGui.enabled}
        lutIntensity={lutGui.intensity}
        renderSize={perf.renderSize}
      />
    </Canvas>
  )

  return (
    <div className={recording.isRecordQuality ? 'stage stage--studio' : 'stage stage--live'}>
      {recording.isRecordQuality && (
        <div className="stage-badge" aria-hidden>
          {isStudio ? 'Record studio · ' : ''}
          {recording.recordOutput.label} · Native · FBO ×{perf.fboScale} · {perf.samples} samples
          {recording.cameraZoom !== 0 ? ` · zoom ${recording.cameraZoom > 0 ? '+' : ''}${recording.cameraZoom.toFixed(2)}` : ''}
        </div>
      )}
      {recording.isRecordQuality ? (
        <div className="stage-studio-canvas-area">
          <RecordViewport>{canvas}</RecordViewport>
        </div>
      ) : (
        canvas
      )}
      <ExportProgress />
    </div>
  )
}

/**
 * Venice for IBL + soft HDR backdrop (so glass refraction sits “in” the scene),
 * lifted with a Starling wash. Stronger env intensity + warm key lights restore
 * the “catching light” feel of a fully visible HDR sky.
 */
function RotatingSunsetEnvironment({
  blur = 0.55,
  speed = 0.08,
  washColor = '#FCFCF2',
  washAmount = 0.28,
  envIntensity = 1.55,
  deterministicTime = null
}) {
  const scene = useThree((s) => s.scene)
  const wash = useRef()

  useFrame((_, dt) => {
    const angle =
      deterministicTime != null ? deterministicTime * speed : null
    if (angle != null) {
      scene.backgroundRotation.y = angle
      scene.environmentRotation.y = angle
      if (wash.current) wash.current.rotation.y = angle
    } else {
      scene.backgroundRotation.y += dt * speed
      scene.environmentRotation.y += dt * speed
      if (wash.current) wash.current.rotation.y += dt * speed
    }
  })

  return (
    <>
      <Environment
        files="/syferfontein_0d_clear_puresky_1k.hdr"
        background
        blur={blur}
        environmentIntensity={envIntensity}
        backgroundIntensity={1}
      />
      <mesh ref={wash} scale={[-1, 1, 1]} renderOrder={-10}>
        <sphereGeometry args={[90, 64, 32]} />
        <meshBasicMaterial
          color={washColor}
          transparent
          opacity={washAmount}
          depthWrite={false}
          side={THREE.BackSide}
          toneMapped={false}
        />
      </mesh>
    </>
  )
}

function FallbackMarker() {
  return (
    <mesh>
      <boxGeometry args={[0.5, 0.5, 0.5]} />
      <meshBasicMaterial color="hotpink" />
    </mesh>
  )
}

/**
 * Skinned Iris muse — every mesh is bare MTM with its own hide-self FBO
 * (stem / leaves / petals all see each other through glass).
 * Animation is paused and scrubbed via leva.
 */
function GlassMuse({
  glass,
  breeze,
  breezeStrength,
  breezeSpeed,
  animTime,
  deterministicTime = null,
  modelScale,
  y,
  petalRim
}) {
  const recording = useRecording()
  const sway = useRef()
  const { scene, animations } = useGLTF('/Iris_animated.glb')
  // Bind mixer to the scene so bone tracks resolve correctly
  const { actions, mixer, names } = useAnimations(animations, scene)

  const clipName = useMemo(() => {
    if (actions?.Action) return 'Action'
    return names?.[0]
  }, [actions, names])

  const { stemMeshes, petalMeshes } = useMemo(() => {
    const stems = []
    const petals = []
    scene.traverse((child) => {
      if (!child.isMesh) return
      child.frustumCulled = false
      if (/^(PurplePetal|WhitePetal)/i.test(child.name)) petals.push(child)
      else stems.push(child)
    })
    return { stemMeshes: stems, petalMeshes: petals }
  }, [scene])

  useEffect(() => {
    const action = clipName && actions?.[clipName]
    if (!action) return
    action.reset()
    action.play()
    action.paused = true
    action.clampWhenFinished = true
    action.enabled = true
  }, [actions, clipName])

  useLayoutEffect(() => {
    for (const m of [...stemMeshes, ...petalMeshes]) {
      m.castShadow = true
      m.receiveShadow = true
      m.frustumCulled = false
      m.visible = true
    }
  })

  useFrame((state) => {
    const orch = recording.timelineReady ? recording.stateRef.current : null
    const openTime = orch ? orch.animTime : animTime
    const swayStrength = orch ? orch.breezeStrength : breezeStrength
    const swaySpeed = orch ? orch.breezeSpeed : breezeSpeed
    const detTime = recording.timelineReady
      ? recording.orchestrationTimeRef.current
      : deterministicTime

    const action = clipName && actions?.[clipName]
    if (mixer && action) {
      const duration = action.getClip().duration
      const t = Math.min(Math.max(0, openTime), Math.min(IRIS_ANIM_DURATION, duration))
      action.enabled = true
      action.paused = false
      action.time = t
      action.weight = 1
      mixer.update(1e-6)
      action.paused = true
    }

    if (!sway.current) return
    if (!breeze) {
      sway.current.rotation.set(0, 0, 0)
      return
    }
    const t = detTime != null ? detTime : state.clock.elapsedTime
    const s = swayStrength
    const spd = swaySpeed
    sway.current.rotation.x = Math.sin(t * spd * 0.85 + 0.4) * s * 0.9
    sway.current.rotation.z = Math.sin(t * spd * 1.1) * s * 1.15
    sway.current.rotation.y = Math.sin(t * spd * 0.45) * s * 0.55
  })

  const allMeshes = useMemo(
    () => [...stemMeshes, ...petalMeshes],
    [stemMeshes, petalMeshes]
  )

  return (
    <group scale={modelScale} position={[0, y, 0]} rotation={[0, Math.PI / 4, 0]}>
      <group ref={sway}>
        <primitive object={scene} />
        {allMeshes.map((mesh) => (
          <Fragment key={mesh.uuid}>
            <EnvGlassMesh host={mesh} glass={glass} />
          </Fragment>
        ))}
        <FresnelHalos meshes={allMeshes} rim={petalRim} />
      </group>
    </group>
  )
}

/**
 * Additive Fresnel shells on each glass mesh — bright edge halo without replacing glass.
 */
function FresnelHalos({ meshes, rim }) {
  const rimMeshes = useRef([])

  useLayoutEffect(() => {
    const created = []
    for (const mesh of meshes) {
      if (!mesh?.isSkinnedMesh && !mesh?.isMesh) continue
      const mat = createPetalRimMaterial(rim.color, rim.power, rim.strength)
      let shell
      if (mesh.isSkinnedMesh) {
        shell = new THREE.SkinnedMesh(mesh.geometry, mat)
        shell.bind(mesh.skeleton, mesh.bindMatrix)
        shell.bindMode = mesh.bindMode
      } else {
        shell = new THREE.Mesh(mesh.geometry, mat)
      }
      shell.frustumCulled = false
      shell.renderOrder = 3
      shell.userData.isGlassRim = true
      mesh.parent?.add(shell)
      mesh.userData.rimMesh = shell
      shell.position.copy(mesh.position)
      shell.quaternion.copy(mesh.quaternion)
      shell.scale.copy(mesh.scale)
      created.push(shell)
    }
    rimMeshes.current = created

    return () => {
      for (const shell of created) {
        shell.parent?.remove(shell)
        shell.material?.dispose()
      }
      for (const mesh of meshes) {
        delete mesh.userData.rimMesh
      }
      rimMeshes.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meshes])

  useFrame(() => {
    for (const shell of rimMeshes.current) {
      const u = shell.material?.uniforms
      if (!u) continue
      shell.visible = !!rim.enabled
      u.uColor.value.set(rim.color)
      u.uPower.value = rim.power
      u.uStrength.value = rim.strength
    }
  })

  return null
}

function createPetalRimMaterial(color, power, strength) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uPower: { value: power },
      uStrength: { value: strength }
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        #include <skinbase_vertex>
        #include <beginnormal_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        vNormal = normalize(transformedNormal);
        vViewDir = normalize(-mvPosition.xyz);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uStrength;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), uPower);
        float a = clamp(fres * uStrength, 0.0, 1.0);
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    skinning: true
  })
}

/**
 * Hide-self live capture → bare MTM buffer. One FBO per mesh so glass can
 * refract siblings (petal↔petal, stem↔petals).
 * FBO sized from the flower composition buffer × scale (not the full canvas).
 */
function EnvGlassMesh({ host, glass }) {
  const cssSize = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const scale = Math.min(2, Math.max(0.25, Number(glass.fboScale) || 0.75))

  const shortLogical = RENDER_SIZE_PRESETS[glass.renderSize] ?? RENDER_SIZE_PRESETS['720p']
  const bufferW = Math.max(2, Math.floor(cssSize.width * dpr))
  const bufferH = Math.max(2, Math.floor(cssSize.height * dpr))
  const { w: compW, h: compH } = resolveCompositeSize(
    cssSize.width,
    cssSize.height,
    bufferW,
    bufferH,
    shortLogical,
    dpr
  )
  const width = Math.max(32, Math.floor(compW * scale))
  const height = Math.max(32, Math.floor(compH * scale))
  const fbo = useFBO(width, height, {
    depth: true,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter
  })

  useFrame(({ gl, scene, camera }) => {
    const prevTarget = gl.getRenderTarget()
    const prevTone = gl.toneMapping
    const prevVisible = host.visible
    const rim = host.userData.rimMesh
    const prevRim = rim?.visible

    host.visible = false
    if (rim) rim.visible = false

    gl.toneMapping = THREE.NoToneMapping
    gl.setRenderTarget(fbo)
    gl.clear()
    gl.render(scene, camera)

    gl.setRenderTarget(prevTarget)
    gl.toneMapping = prevTone
    host.visible = prevVisible
    if (rim) rim.visible = prevRim
  })

  return createPortal(
    <MeshTransmissionMaterial
      attach="material"
      {...toBareMtmProps(glass)}
      buffer={fbo.texture}
    />,
    host
  )
}

useGLTF.preload('/Iris_animated.glb')
