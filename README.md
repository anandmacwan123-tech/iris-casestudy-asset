# Iris · Flower metrics

The **Flower metrics** animation from Figma (`MT WEBSITE MISC – ANAND`, node `70:22623`), rebuilt on the real-time glass iris from the Glass Texture Lab.

A slow, ~50 s loop that walks through three parameters of the flower. It is the Figma timing at 0.6× speed (`PLAYBACK_RATE` in `timeline/tracks.js`), slowed further while the camera travels and through the bloom (`TIME_WARPS` in `timeline/timewarp.js`).

| Step | What happens |
| --- | --- |
| **Focus** | A close-up between the petals, with the stem and leaves still visible far behind. The slider racks focus from the nearest petal to the far leaves, like a real camera: blur follows the difference in dioptres (1 / distance), so control is finest up close. |
| **Bloom** | Petals center stage. The flower folds into a bud while the camera moves in, then the slider slowly opens it around one upright petal. When you drag the slider, the flower eases after your finger. |
| **Color** | A macro across the petals: folds, fine veins and a wider spectrum. The toggle, a round knob in a glass container, crossfades the lens from the Light to the Dark look. The controls stay dark throughout, and turn cream only as the lens goes dark. |

In every step the small ring grows into a **lens of liquid glass**. The image is clear in the middle, folds back on itself near the rim and splits into colors there (modeled on Figma's own Glass effect, with a stronger color split). Outside the lens the flower stays in its Dark look, under a deep blur that fades in as the lens opens.

The words keep one size. While a step is open only its own word stays; the other two blur out with their rings and blur back in when it is their turn.

## Behavior

- **Autoplay.** The Figma timeline loops on its own, and nothing ever stands fully still: petals flutter, the flower leans in a breeze, light circles it once per loop.
- **Interactive.** Click **FOCUS / BLOOM / COLOR** to go to a step. While a step is open, point at the bottom row (or tap it) to bring the other words back. Drag the slider, or click the toggle, to take over. After about 8 s idle it blends back into autoplay.
- **Keyboard and screen readers.** Hidden native controls mirror the canvas UI (Tab to reveal them).
- **Slower computers.** If frames take too long, the flower is rendered at a lower resolution; words and controls stay sharp. Exports always use full quality.

## Routes

| Route | What |
| --- | --- |
| `/` | The animation |
| `/record` | The animation plus a panel that exports one seamless loop as **MP4 / WebM** in any **aspect ratio** (3:4 Figma, 4:5, 9:16, 1:1, 4:3, 16:9 or free), at preset sizes or a **custom width × height**, 24/30/60 fps. The stage previews the chosen frame. Rendering is frame-stepped and deterministic at high quality, so it runs slower than real time. Needs WebCodecs (Chrome / Edge / Safari 17+). |
| `/lab` | The original Glass Texture Lab (Leva controls). Docs: [`src/lab/README.md`](src/lab/README.md) |
| `/lab/record` | The lab's record studio |

URL helpers on `/`:

| Param | Effect |
| --- | --- |
| `?t=5.3` | Freeze at a Figma timeline time in seconds (0–19.15) |
| `?debug` | Timeline HUD |
| `?aspect=16:9` | Another shape: any `W:H`, or `fill` for the whole window |
| `?pose=bloom:53,31,3.3,0.42,1.05,1.48,45` | Try a framing for `rest`, `focus`, `bloom` or `color`: azimuth, elevation, distance, target x, y, z, fov |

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
    MetricsApp.jsx          stage (3:4, ?aspect=…, or the /record frame), overlay canvas, pointer + a11y controls
    layout.js               fits the Figma composition into any frame (overlay, lens, blur, camera)
    timeline/
      tracks.js             Figma keyframes (19.15 s), geometry, segments
      easing.js             CSS cubic-bezier solver + Figma easings
      timewarp.js           real time ↔ Figma time (where playback slows down)
      evaluate.js           t → flat state (rings, words, slider, toggle, lens…)
      controller.js         autoplay / seek / hold / frozen, user overrides, blends
    overlay/drawOverlay.js  rings, words, slider, toggle and the light on the glass rims (2D canvas)
    scene/
      shots.js              the camera: a framing, focus and veins for each step
      config.js             lens, blur, ambient motion, quality (tuning lives here)
      looks.js              Dark + Light looks (glass, rim, wash)
      IrisModel.jsx         skinned glass iris: bloom, flutter, breeze
      bloomClip.js          the GLB's bloom, re-timed to open at one calm pace
      smoothGeometry.js     rounds the low-poly petals for the close-ups
      glass.js              petal veins, cleaner glass sampling, blue rim light
      SceneEnvironment.jsx  HDR + wash sphere, turning once per loop
      Compositor.jsx        Dark flower → Light flower (lens only) → depth of field →
                            blur pyramid → glass lens and toggle → ACES/sRGB → LUT
      passes.js             the shaders behind those steps
      autoResolution.js     fewer pixels on slow computers, live page only
      IrisCanvas.jsx        R3F canvas, camera rig, frame ordering
    record/                 /record panel + deterministic mediabunny export
  lab/                      The original lab, untouched apart from routes
```

The Figma motion spec was transcribed keyframe-by-keyframe into `timeline/tracks.js`, including its cubic-bezier easings. Each frame is one pure function of time, so the live loop and the exported video match, and every ambient motion (flutter, breeze, light, camera float) completes whole cycles per loop so exports loop seamlessly.

### Aspect ratios and export sizes

The 768 × 1024 Figma composition is contain-fitted and centered in any frame (`src/metrics/layout.js`), so nothing from the design is cropped:

- The lens, slider and toggle stay centered.
- The rings and words stay on the bottom edge. In frames taller than 3:4, a growing ring travels the extra distance up so it still lands in the center.
- The camera lens is contain-fitted too. Wider frames show more flower at the sides. Taller frames widen the lens just enough to keep the Figma framing, so more stem shows above and below.
- Carousel neighbours that slide past the Figma frame's edge fade out instead of being clipped, so wide frames don't reveal them.

Each side can be 240 to 4320 px, rounded to an even number for the video encoders. With a locked aspect, typing one side fills in the other. **Free** lets you set both. Everything is laid out in Figma units and scaled to the composition, including type, ring strokes, the slider, the glass and every blur radius (the blur pyramid adds an octave each time the composition height doubles). As a result, a 600 px and a 1500 px export match once they are scaled to the same size.

The live page stays 3:4 by default. Add `?aspect=16:9` (any `W:H`) or `?aspect=fill` (the whole window) to embed it in another shape.

### Fonts

The labels use **GT Planar Light**, from `public/fonts/GT-Planar-Light-Trial.otf`, with Inter Light as the fallback. ⚠️ This is the **trial** cut. Grilli Type's trial licence covers testing only, so swap in a licensed webfont before the site goes public. The `@font-face` is in `src/metrics/metrics.css`.

### Tuning

| What | Where |
| --- | --- |
| Zoom, crop, focus point, depth of field, veins and spectrum of each step | `SHOTS` in `scene/shots.js` |
| When the camera moves between steps | `SHOT_TIMING` in `timeline/tracks.js` |
| Pace: overall, camera moves, bloom | `PLAYBACK_RATE` in `timeline/tracks.js`, `TIME_WARPS` in `timeline/timewarp.js` |
| Glass: how far it bends, color split, light on the rim | `GLASS` in `scene/config.js` |
| Blur outside the lens | `WINDOW_LOOK.outsideBlurLevel` in `scene/config.js` |
| Flutter, breeze, breathing, turning light | `AMBIENT` in `scene/config.js` |
| Bud and open poses | `BLOOM_POSES` in `scene/config.js` |
| How the words blur out | `labelBlur`, `labelOpacity` in `overlay/drawOverlay.js` |
| Dark and Light colors | `scene/looks.js` |
| Live and export quality | `QUALITY` in `scene/config.js` |
