# Iris · Flower metrics

The **Flower metrics** animation from Figma (`MT WEBSITE MISC – ANAND`, node `70:22623`), rebuilt on the real-time glass iris from the Glass Texture Lab.

A slow, ~43 s loop that walks through three parameters of the flower. It is the Figma timing at 0.6× speed (`PLAYBACK_RATE` in `timeline/tracks.js`), slowed further through the bloom (`TIME_WARPS` in `timeline/timewarp.js`).

| Step | What happens |
| --- | --- |
| **Focus** | The ring grows into a sharp-edged magnifying-glass window that expands with it, while the flower outside slowly blurs. Inside, the slider racks focus like a real lens, from the near petals to the far leaves. Blur is driven by depth (thin-lens circle of confusion, \|d − focus\| / d), so it grows smoothly with distance from the focal plane. The focus ring is interpolated in dioptres, which gives finer control up close. |
| **Bloom** | The camera brings the flower to centre stage, and the slider slowly opens it from bud to full bloom (about 9 s). When you drag the slider, the flower eases after your finger. |
| **Colour** | A square-knob toggle crossfades the window from the Light to the Dark look. The controls stay dark throughout, and turn cream only as the window goes dark. |

Outside the window, the same flower stays in its Dark look; the blur outside fades in as the circle opens and out as it closes.

## Behaviour

- **Autoplay.** The Figma timeline loops on its own.
- **Interactive.** Click **FOCUS / BLOOM / COLOUR** to jump to a step. Drag the slider, or click the toggle, to take over. After about 6 s idle it blends back into autoplay.
- **Keyboard and screen readers.** Hidden native controls mirror the canvas UI (Tab to reveal them).

## Routes

| Route | What |
| --- | --- |
| `/` | The animation |
| `/record` | The animation plus a panel that exports one seamless loop as **MP4 / WebM** (presets from 768×1024 to 2160×2880, or a **custom size**, 24/30/60 fps). Rendering is frame-stepped and deterministic at high quality, so it runs slower than real time. Needs WebCodecs (Chrome / Edge / Safari 17+). |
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

### Export sizes

The frame is always the Figma 3:4. A custom width or height is snapped to a multiple of 6 × 8, so the height is a whole number and the overlay scales by exactly the same factor on both axes. The range is 240 to 4320 px wide. Everything is laid out in Figma units and scaled to the output, including type, ring strokes, the slider, the window edge, and every blur radius (the blur pyramid adds an octave each time the height doubles). As a result, a 600 px and a 1500 px export match once they are scaled to the same size.

### Fonts

The labels use **GT Planar Light**, from `public/fonts/GT-Planar-Light-Trial.otf`, with Inter Light as the fallback. ⚠️ This is the **trial** cut. Grilli Type's trial licence covers testing only, so swap in a licensed webfont before the site goes public. The `@font-face` is in `src/metrics/metrics.css`.

### Tuning

All the look-and-feel numbers are in `src/metrics/scene/config.js` and `looks.js`:

- camera poses
- bloom bud and open times
- lens: focus range, aperture (`FOCUS.maxBlurPx`), blur pyramid
- bloom pacing (`timeline/timewarp.js`) and how evenly the petals open (`BLOOM.evenness`)
- window feather and outside blur
- live and export quality
