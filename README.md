# Iris · Flower metrics

The **Flower metrics** animation from Figma (`MT WEBSITE MISC – ANAND`, node `70:22623`), rebuilt on the real-time glass iris from the Glass Texture Lab.

A slow ~32 s loop (the Figma timing at 0.6× speed, `PLAYBACK_RATE` in `timeline/tracks.js`) that walks through three parameters of the flower:

| Step | What happens |
| --- | --- |
| **Focus** | The ring grows into a sharp-edged magnifying-glass window that expands with it, while the flower outside slowly blurs. Inside, the slider sweeps a depth-of-field focal plane from the near petals to the far leaves. Whatever is in focus comes through crisp and vivid; everything else dissolves into the pale Light filter. |
| **Bloom** | The camera brings the flower to centre stage, and the slider scrubs the GLB from closed bud to fully open. |
| **Colour** | A square-knob toggle flips the window between the Light and Dark looks. |

Outside the window, the same flower stays in its Dark look; the blur outside fades in as the circle opens and out as it closes.

## Behaviour

- **Autoplay.** The Figma timeline loops on its own.
- **Interactive.** Click **FOCUS / BLOOM / COLOUR** to jump to a step. Drag the slider, or click the toggle, to take over. After about 6 s idle it blends back into autoplay.
- **Keyboard and screen readers.** Hidden native controls mirror the canvas UI (Tab to reveal them).

## Routes

| Route | What |
| --- | --- |
| `/` | The animation |
| `/record` | The animation plus a panel that exports one seamless loop as **MP4 / WebM** (768×1024 up to 1536×2048, 24/30/60 fps). Rendering is frame-stepped and deterministic at high quality, so it runs slower than real time. Needs WebCodecs (Chrome / Edge / Safari 17+). |
| `/lab` | The original Glass Texture Lab (Leva controls). Docs: [`src/lab/README.md`](src/lab/README.md) |
| `/lab/record` | The lab's record studio |

URL helpers on `/`:

| Param | Effect |
| --- | --- |
| `?t=5.3` | Freeze at a time in seconds |
| `?debug` | Timeline HUD |
| `?cam=x,y,z,tx,ty,tz,fov` | Override the resting camera |
| `?bcam=…` | Override the bloom "centre stage" camera |

## Run

```bash
npm install
npm run dev
```

## Deploy to Cloudflare

The site is static: Vite builds to `dist/`, and Cloudflare Workers serves it as static assets. There is no Worker script; `not_found_handling: single-page-application` makes `/record` and `/lab` resolve to `index.html`. The config is in `wrangler.jsonc`, and `public/_headers` sets the caching rules.

**From your machine:**

```bash
npx wrangler login
```

```bash
npm run deploy
```

To preview the production build on the Workers runtime locally:

```bash
npm run cf:dev
```

**From Git (Workers Builds).** In the Cloudflare dashboard, go to Workers & Pages → Create → Import a repository and pick this repo and branch. Use these settings:

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`

**Cloudflare Pages instead.** Build command `npm run build`, output directory `dist`. Pages serves the SPA fallback automatically and reads `_headers` too.

## How it's built

```
src/
  main.jsx                  /lab* → lab, everything else → metrics
  metrics/
    MetricsApp.jsx          3:4 stage, overlay canvas, pointer + a11y controls
    timeline/
      tracks.js             Figma keyframes (19.15 s), geometry, segments
      easing.js             CSS cubic-bezier solver + Figma easings
      evaluate.js           t → flat state (rings, labels, slider, toggle, window…)
      controller.js         autoplay / seek / hold / frozen, user overrides, blends
    overlay/drawOverlay.js  Rings, labels, slider, toggle on a 2D canvas
    scene/
      config.js             Cameras, bloom, focus, window, quality (tuning lives here)
      looks.js              Dark + Light looks (glass, rim, wash)
      IrisModel.jsx         Skinned glass iris, bloom scrub, breeze sway
      SceneEnvironment.jsx  HDR + wash sphere
      Compositor.jsx        Dark pass → Light pass (window only) → Kawase blur →
                            DoF + window composite → ACES/sRGB → LUT
      IrisCanvas.jsx        R3F canvas, camera rig, frame ordering
    record/                 /record panel + deterministic mediabunny export
  lab/                      The original lab, untouched apart from routes
```

The Figma motion spec was transcribed keyframe-by-keyframe into `timeline/tracks.js`, including its cubic-bezier easings. Each frame is one pure function of time, so the live loop and the exported video match exactly, and every ambient motion (sway, environment drift) completes whole cycles per loop so exports loop seamlessly.

### Fonts

The labels use **GT Planar Light**, which is a licensed font. The page uses it when it is installed locally; otherwise it falls back to Inter Light (bundled via `@fontsource/inter`). To ship GT Planar, add the webfont files to `public/fonts/` and point the `@font-face` in `src/metrics/metrics.css` at them.

### Tuning

All the look-and-feel numbers are in `src/metrics/scene/config.js` and `looks.js`:

- camera poses
- bloom bud and open times
- focus sweep range
- window feather and outside blur
- live and export quality
