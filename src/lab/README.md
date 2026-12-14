# Glass Texture Lab (`/lab`)

> Original lab docs, kept as-is. Paths like `src/App.jsx` now live under `src/lab/`, and the routes `/` and `/record` here are now `/lab` and `/lab/record`.

Vite + React Three Fiber experiment for a **multi-mesh glass iris**: each petal and stem piece is transmission glass that can refract the others, then the whole flower is composited like a video plate (preset resolution × DPR), upscaled to the canvas, and optionally LUT-graded.

This README is for integrating the look into a product, splitting it into components, driving the open animation from a motion library, swapping colour modes, and adding camera presets.

## Run

```bash
npm install
npm run dev
```

Stack: React 18, `@react-three/fiber` 8, `@react-three/drei` 9, `three` 0.170, `leva`, `postprocessing`.

## Architecture (what actually runs)

```
Canvas (dpr 1–1.5)
  Environment HDR + wash sphere
  GlassMuse (Iris_animated.glb)
    per mesh: hide-self FBO → MeshTransmissionMaterial.buffer
    Fresnel halo shells (additive)
  OrbitControls
  optional SSGI (Effects)
  FocusPortal  (owns the final blit)
    1. capture scene at flower-buffer size (linear, no tone map)
    2. dual Kawase blur plate
    3. radial sharp/soft composite + ACES + sRGB
    4. upscale to canvas
    5. 3D LUT grade (full canvas)
```

Key files:

| File | Role |
| --- | --- |
| `src/App.jsx` | Leva, presets, glass muse, refraction FBOs, rim |
| `src/FocusPortal.jsx` | Flower buffer, blur, tonemap, LUT, size helpers |
| `src/InkWash.jsx` | Palette table + unused ink-wash shader (colours still used) |
| `src/Effects.jsx` | Optional SSGI / bloom path (disables FocusPortal) |
| `public/Iris_animated.glb` | Skinned iris (`Action` clip, usable 0–5s) |
| `public/syferfontein_0d_clear_puresky_1k.hdr` | IBL + backdrop |
| `public/luts/iris-cgi-lut-coral.png` | 32³ strip LUT |

Today everything lives in `App`. Treat `GlassMuse`, `EnvGlassMesh`, `FocusPortal`, `SCENE_PRESETS`, and animation time as the seams to extract.

---

## Multi-geometry glass (texturing & refraction)

### Why one material is not enough

`MeshTransmissionMaterial` (MTM) samples a **scene buffer** as the world behind the surface. If every petal shares one capture, a petal cannot refract another petal — the capture either includes itself (smearing) or hides the whole flower.

This project gives **each mesh its own hide-self FBO**:

1. Hide that mesh (and its Fresnel rim).
2. Render the rest of the scene (siblings, stem, HDR, wash) into a small RT.
3. Assign that texture to MTM `buffer` with `transmissionSampler={false}` so MTM does not run its own full-res capture.

`EnvGlassMesh` does this every frame. Cost is **N extra scene renders** (one per glass mesh), at **flower-buffer × `fboScale`**, not full canvas.

Meshes named `PurplePetal*` / `WhitePetal*` are grouped as petals; everything else is stem/leaf. All of them get the same glass + FBO treatment so stem↔petal refraction works.

### Bare MTM (what “glass” actually is)

`toBareMtmProps` in `App.jsx` is the integration contract:

- `transmission: 1`, `ior: 1.5`, `side: DoubleSide`
- `backside: false`, `backsideThickness: 0` (no extra backside pass)
- `resolution: 1` — MTM still allocates an unused internal FBO; keep it tiny because we supply `buffer`
- `samples` — MTM refraction samples (default **1**; this is a large cost knob)
- Colour, thickness, roughness, reflectivity from the colour preset
- Chromatic aberration / distortion / anisotropic blur are available but usually 0 (Light/Dark currently use CA `0.13`)

There is **no albedo texture** on the glass. Colour is a tint on the transmission material. “X-ray” colour is the **palette** (wash / ink / accent / highlight) used by the rim and (historically) the ink-wash shader — it is not a UV map on the GLB.

### Environment as the “texture” of glass

Refraction reads:

- HDR sky (`Environment`, blurred via `envBlur`)
- A large backface **wash sphere** tinted with scene wash colour/amount
- Other glass meshes (from sibling FBOs)
- Additive Fresnel shells (`FresnelHalos`) — view-dependent rim, skinned to the same skeleton

IBL rotation (`envSpeed`) and a tiny **breeze** rotation on the muse group keep the refraction alive without playing the GLB clip.

### Performance implications

| Knob | Where | Effect |
| --- | --- | --- |
| **flower buffer** (`120p`…`1080p` / Native) | `FocusPortal` + FBO size | Shortest **CSS** edge × DPR; long edge follows canvas aspect. Capture + composite + refraction FBOs all follow this plate. |
| **FBO × flower** (default `0.7`) | `EnvGlassMesh` | Each hide-self RT = composition size × this scale (min 32px). |
| **samples** | MTM | Extra taps per glass pixel. Keep at 1 unless you are on Native and can afford it. |
| **Canvas DPR** | `<Canvas dpr={[1, 1.5]}>` | Caps device pixel ratio. Flower buffer already multiplies by `gl.getPixelRatio()`. |
| **SSGI** | `Effects.jsx` | Separate composer; FocusPortal is skipped. Heavy. |

Default flower buffer is the **largest preset ≤ window shortest side** (`pickDefaultRenderSize`): e.g. 800px → `720p`.

`setViewport` must use **CSS pixels**; Three multiplies by DPR internally. Passing drawing-buffer size double-scales and off-centres the image.

Treat the flower as a **video texture**: render small, upscale, then grade. Overlay HUD/type at canvas resolution so they stay sharp.

---

## Colour modes

Looks are data, not materials. `SCENE_PRESETS` in `App.jsx` (currently **Light** and **Dark**) each set:

```js
{
  petalGlass: { thickness, reflectivity, roughness, color, chromaticAberration, distortion, anisotropicBlur },
  petalRim:   { enabled, colorSource, power, strength },  // colorSource: wash | ink | accent | highlight
  xray:       { wash, ink, accent, highlight },
  scene:      { background, wash, envBlur, envIntensity }
}
```

`applyScenePreset(name)` writes every field so previous leva overrides do not leak.

Older looks live in `SCENE_PRESETS_ARCHIVE` (Default, Indigo, Light, Coral, Mono, Radioactive) — copy back into `SCENE_PRESETS` to restore.

`INK_PALETTES` in `InkWash.jsx` is a second colour table (leva “xray colours → palette”). Scene presets overwrite xray hexes; the palette dropdown is for exploring ink sets independently.

**To change colour mode from product code** (no leva):

```js
const preset = SCENE_PRESETS.Dark
setGlass(preset.petalGlass)
setRim(preset.petalRim)
setSceneWash(preset.scene)
setPalette(preset.xray)
```

Animate hexes with a motion library by interpolating `THREE.Color` (or CSS colour strings) into those same four buckets. Do not swap GLB materials — only uniforms / MTM props / wash sphere.

LUT (`grade`) is a **global grade**, not part of the colour preset. Toggle `lutEnabled` / `lutIntensity` independently.

---

## Opening animation (GLB + motion libraries)

The clip is **not** played in real time. `GlassMuse`:

1. Plays `Action` (or first clip), then **pauses** it.
2. Each frame sets `action.time = animTime` and `mixer.update(1e-6)`.
3. Clamps to `IRIS_ANIM_DURATION` (**5s**) even if the file is longer.

Leva `animation → scrub` is that time. **Closed ≈ 0, open ≈ 5.**

### Drive it from Motion / GSAP / Spring

Lift `animTime` out of leva and tween 0 → 5 (or the reverse):

```jsx
// e.g. motion / Framer Motion
const open = useMotionValue(0)
useEffect(() => {
  animate(open, 5, { duration: 2.4, ease: [0.22, 1, 0.36, 1] })
}, [])

// in the R3F tree
<GlassMuse animTime={open.get()} /* or subscribe via useFrame */ />
```

Safer pattern: store seconds in a ref updated by the motion library, read it in `useFrame` so R3F and the tweener do not fight React renders.

```js
const tRef = useRef(0)
animate(0, 5, {
  duration: 2.2,
  onUpdate: (v) => { tRef.current = v }
})

useFrame(() => {
  action.time = Math.min(tRef.current, 5)
  mixer.update(1e-6)
})
```

Keep `action.paused = true` after the mixer tick so Three does not advance the clip on its own clock.

**Do not** also call `action.play()` without pausing unless you want the GLB to run independently of the motion timeline.

Breeze sway is separate (`breezeStrength` / `breezeSpeed`) and can stay on during the open.

---

## Camera modes (not in the lab yet)

The lab uses a single camera `{ position: [0, 0, 9], fov: 45 }` and `OrbitControls` (`target [0,0,0]`, `minDistance` 2, `maxDistance` 20).

For product presets, **disable orbit while a mode is active** (or `controls.enabled = false`) and tween camera + target:

```js
const CAMERA_MODES = {
  hero:  { position: [0, 0, 9],  target: [0, 0, 0], fov: 45 },
  macro: { position: [1.2, 0.4, 3.2], target: [0, 0.2, 0], fov: 32 },
  threeQuarter: { position: [4, 1.5, 7], target: [0, -0.4, 0], fov: 40 }
}
```

Use `camera.position.lerp` / `lookAt` in `useFrame`, or a motion library on `[x,y,z,fov]`. After the tween, copy into OrbitControls `target` and `controls.update()` so the user can take over.

Focus portal circle is in **UV space** (centre of the flower buffer). If you move the camera, you may want to retune `circle` / `feather` per mode so the sharp disc still sits on the bloom.

---

## Making it a component

Suggested split (props in, no leva):

```
<IrisExperience
  look="Light" | "Dark" | custom preset object
  open={0..5}                 // or 0..1 mapped to 5s
  cameraMode="hero"
  output="720p" | "Native" | …
  fboScale={0.7}
  samples={1}
  grade
  gradeAmount={1}
  focus={{ enabled, circle, feather, blur }}
  onReady={() => …}
/>
```

Internal pieces:

1. **`IrisCanvas`** — `Canvas`, lights, `gl` config (`preserveDrawingBuffer` only if you screenshot).
2. **`IrisModel`** — current `GlassMuse` + `EnvGlassMesh` + rims; `animTime` / `look` as props.
3. **`IrisEnvironment`** — HDR + wash from `preset.scene`.
4. **`IrisOutput`** — `FocusPortal` (and skip if you use a different post stack).
5. **`looks.js`** — `SCENE_PRESETS` + `applyLook(setters)`.

Keep refraction FBOs **inside** the model component; they must run in `useFrame` before the portal capture. Do not wrap the muse in an extra `RenderTexture` unless you drop the hide-self FBOs.

Leva can stay as a thin debug overlay that writes the same props.

### Integration gotchas

- **Suspense** around the GLB + HDR.
- Preload: `useGLTF.preload('/Iris_animated.glb')`.
- Draco decoder is under `public/draco/` if the GLB needs it.
- FocusPortal `useFrame` priority `1` so it runs after refraction captures (default 0).
- If SSGI is on, the portal path is off — pick one compositor.
- `transmissionSampler: false` is required or MTM will recapture at `resolution`.
- Skinned rims must `bind` the same skeleton as the glass mesh.

---

## Output / grade recap

Flower plate shortest edge = preset CSS px × renderer DPR (clamped to the drawing buffer). LUT runs **after** upscale so grading is display-referred (ACES + sRGB already applied). Overlay crisp UI on top of the canvas, not inside the flower buffer.

---

## Video recording & orchestration (`feat/video-recording`)

Deterministic capture for in-browser export. Sway, env rotation, iris open amount, focus portal, and camera all read from a **fixed timeline** when orchestration is active (not wall-clock).

### Record studio route (`/record`)

Open **`/record`** for a dedicated capture layout (or use **presets → Open record studio →** from the lab).

| Route | Behaviour |
| --- | --- |
| `/` | **Free explore** — full leva except **recording** (one button → studio). No overlap with capture controls. |
| `/record` | Record studio — full **recording** folder (preset, timeline, preview, export) |

The studio frame is **letterboxed with uniform scale** (`RecordViewport`) so the 16:9 canvas is never squashed to fit the window. Export and preview use the same locked quality as in-lab orchestration.

### Leva folders

| Folder | Purpose |
| --- | --- |
| **presets** | Scene look; **Open record studio →** (lab only) |
| **camera** | Jump to JSON presets; **Log position JSON** copies `{ position, target, fov }` to clipboard |
| **recording** | Anim preset, timeline scrub, preview play, **Export WebM**; studio adds **← Back to lab** |

### Camera presets

Add files under `src/camera-presets/*.json`:

```json
{
  "id": "hero",
  "label": "Hero",
  "position": [0, 0, 9],
  "target": [0, 0, 0],
  "fov": 45
}
```

Loaded via `import.meta.glob` in `src/recording/cameraPresets.js`. Orbit the scene, click **Log position JSON**, paste into a new file, reload.

### Animation presets (anime.js v4)

Each preset lives in `src/recording/animationPresets/` and registers in `index.js`. It exports:

- `id`, `label`, `duration`, optional `cameraPreset` / `scenePreset`
- `build(state)` → `createTimeline()` with parallel `.add(state, { … })` layers

Initial preset: **`test-breathe`** — oscillates open amount, sway strength/speed, and focus blur/circle/feather on different periods.

**`close-open`** — close camera; iris opens 3.5→4.5 over 5s (`inOutCubic`), then soft pulse 4.5→5→4.7 over 10s with breathe sway. Set export **duration** to **15s**.

Workflow:

1. **Free explore** at `/` — tune the look, orbit freely
2. **recording → Open record studio →** — full capture UI at `/record`
3. **← Back to lab** — return to explore

MP4: convert offline, e.g. `ffmpeg -i capture.webm -r 30 -c:v libx264 -pix_fmt yuv420p out.mp4` (match `-r` to export fps if needed).

### Determinism

When `recording.isRecordQuality` (studio route or lab orchestration):

- Canvas locks to **1920×1080** CSS px at **DPR 1** (exact HD drawing buffer)
- Preview uses **uniform scale** to fit the viewport (no stretch)
- **flower buffer** → Native (full 1080p plate — leva output slider ignored)
- **FBO × flower** → `1` (leva performance slider ignored)
- **MTM samples** → `8` (leva performance slider ignored)

While a preset is active, leva hides controls the timeline owns (**animation**, **focus**, **camera**, **presets**, breeze/sway/env-rotate). Only **recording** + look folders (**glass**, **rim**, **grade**, **scene** lighting) remain.

Configure in `src/recording/recordSettings.js` (`RECORD_OUTPUT`, `RECORD_QUALITY`). Exit orchestration to restore window-sized preview + leva quality settings.

- Breeze uses `deterministicTime` instead of `clock.elapsedTime`
- HDR/wash rotation uses `deterministicTime * envSpeed` (no integrated `dt`)
- GLB open is scrubbed from orchestration `animTime` (same as before, but timeline-driven)
- Focus portal reads orchestration focus values

Live leva controls are bypassed until **Exit orchestration**.

### Adding a new animation preset

1. Create `src/recording/animationPresets/myShot.js` with `buildMyShotTimeline(state)`
2. Register in `animationPresets/index.js`
3. Optionally add camera preset JSON and set `cameraPreset: 'my-cam'` in meta
4. Tune parallel `tl.add(state, { prop: [min, max], duration, alternate, loop }, offset)` layers

To animate camera, add `cameraPosition` / `cameraTarget` arrays to timeline targets (state holds `[x,y,z]` — use separate scalar props or `tl.call()` if you need smooth paths).

### Key modules

| Path | Role |
| --- | --- |
| `src/recording/RecordingContext.jsx` | Mode, timeline ref, seek, preview, WebM export |
| `src/recording/RecordViewport.jsx` | Uniform-scale 1080p frame in viewport |
| `src/recording/RecordStudioBoot.jsx` | Auto-load default anim on `/record` |
| `src/recording/CameraRig.jsx` | OrbitControls + preset apply + canvas API for export |
| `src/recording/orchestrationState.js` | Mutable state object anime animates |
| `src/recording/animationPresets/` | Timeline definitions |

---

## Licence / assets

Lab code is local experiment. HDR, LUT, and `Iris_animated.glb` are project assets — confirm usage rights before shipping.
