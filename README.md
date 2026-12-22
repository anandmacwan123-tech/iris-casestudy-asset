# Iris · Flower metrics

The **Flower metrics** animation from Figma (`MT WEBSITE MISC – ANAND`, node `70:22623`), rebuilt in real-time 3D from the iris of the Glass Texture Lab.

A slow, ~50 s loop that walks through three parameters of the flower. It is the Figma timing at 0.6× speed (`PLAYBACK_RATE` in `timeline/tracks.js`), slowed further while the camera travels and through the bloom (`TIME_WARPS` in `timeline/timewarp.js`).

| Step | What happens |
| --- | --- |
| **Focus** | A close-up with something near, something far and room in between: petals fill the left, one tall leaf stands far behind on the right, and the slider crosses the gap. It racks focus from the upright petal over the heart to the leaf, like a real camera: blur follows the difference in dioptres (1 / distance), so control is finest up close. |
| **Bloom** | The one moment to see the flower whole: straight on and centered, like a botanical plate. The flower folds into a bud with air around it, then the slider slowly opens it. The camera only moves closer as the petals settle, so they stay inside the lens all the way. When you drag the slider, the flower eases after your finger. |
| **Color** | A macro of a single petal, sweeping from the heart across the whole lens, close enough for its folds and veins to carry the light and the dark. The toggle, a round knob in a frosted container, crossfades the lens from the Light to the Dark look. The controls stay dark throughout, and turn cream only as the lens goes dark. |

In every step the small ring grows into a **lens of liquid glass**. The image is clear in the middle; close to the rim it is stretched outwards and splits into colors, and the ring's own line melts away. Outside the lens the flower stays in its Dark look, under a deep blur that fades in as the lens opens.

The controls have no outlines, shadows or highlights: the slider is a line and a knob, the toggle a soft pill and a knob.

The words keep one size. While a step is open only its own word stays; the other two blur out with their rings and blur back in when it is their turn.

## Behavior

- **Autoplay.** The Figma timeline loops on its own, and nothing ever stands fully still: petals flutter, the flower leans in a breeze, the light glides over it. In a close-up, where every movement is magnified, the flower moves less.
- **Interactive.** Click **FOCUS / BLOOM / COLOR** to go to a step. While a step is open, point at the bottom row (or tap it) to bring the other words back. Drag the slider, or click the toggle, to take over. After about 8 s idle it blends back into autoplay.
- **Keyboard and screen readers.** Hidden native controls mirror the canvas UI (Tab to reveal them).
- **Slower computers.** If frames take too long, the flower is rendered at a lower resolution; words and controls stay sharp. Exports always use full quality.

## Routes

| Route | What |
| --- | --- |
| `/` | The animation |
| `/record` | The animation plus a panel that exports one seamless loop as **MP4 / WebM** in any **aspect ratio** (3:4 Figma, 4:5, 9:16, 1:1, 4:3, 16:9 or free), at preset sizes or a **custom width × height**, 24/30/60 fps. The stage previews the chosen frame. Rendering is frame-stepped and deterministic at high quality, so it runs slower than real time. MP4 opens everywhere, WebM keeps the finest veins. Needs WebCodecs (Chrome / Edge / Safari 17+). |
| `/lab` | The original Glass Texture Lab (Leva controls). Docs: [`src/lab/README.md`](src/lab/README.md) |
| `/lab/record` | The lab's record studio |

URL helpers on `/`:

| Param | Effect |
| --- | --- |
| `?t=5.3` | Freeze at a Figma timeline time in seconds (0–19.15) |
| `?debug` | Timeline HUD |
| `?aspect=16:9` | Another shape: any `W:H`, or `fill` for the whole window |
| `?pose=bloom:30,9,10.3,0.44,0.94,1.34,30` | Try a framing for `rest`, `focus`, `bloom` or `color`: azimuth, elevation, distance, target x, y, z, fov |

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
    overlay/drawOverlay.js  rings, words, slider and toggle (2D canvas)
    scene/
      shots.js              the camera: a framing, focus and texture for each step, and why
      config.js             lens, blur, ambient motion, quality (tuning lives here)
      looks.js              Light + Dark colors (dye, ground, studio lights)
      silk.js               the petals: thin sheets that add up, veins, depth of field
      silkRenderer.js       sheets → five focus layers → blur → both looks
      IrisModel.jsx         the skinned iris: bloom, flutter, breeze
      bloomClip.js          the GLB's bloom, re-timed to open at one calm pace
      smoothGeometry.js     rounds the low-poly petals for the close-ups
      Compositor.jsx        flower → blur pyramid → glass lens and toggle → ACES/sRGB → LUT
      passes.js             the shaders behind those steps
      autoResolution.js     fewer pixels on slow computers, live page only
      IrisCanvas.jsx        R3F canvas, camera rig, frame ordering
    record/                 /record panel + deterministic mediabunny export
  lab/                      The original lab, untouched apart from routes
```

### The flower

Every petal and leaf is one thin sheet of translucent silk (`scene/silk.js`). A sheet doesn't draw a color. It adds up two things per pixel: how much light it takes away from what is behind it (Light look), and the light it gives off itself (Dark look). Only then are the sums turned into color, once for each look. This is what keeps the picture clean:

- **Order doesn't matter in a sum.** Petals can fold, cross and overlap freely. There is no sorting, no refraction of one petal in another, and no noise to filter out.
- **Depth of field is exact.** Each bit of petal goes to one or two of five layers by how far out of focus it is. Every layer gets its own lens-shaped blur, and the layers are added back together, so nothing bleeds or cuts off at a petal's edge.
- **Veins are drawn, not textured.** They fan out from the root of a petal and fork as it widens, so they stay hairlines at any zoom and fade out before they would flicker.

### Time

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
| Zoom, crop, focus point, depth of field, veins and light of each step | `SHOTS` in `scene/shots.js` |
| When the camera moves between steps | `SHOT_TIMING` in `timeline/tracks.js` |
| Pace: overall, camera moves, bloom | `PLAYBACK_RATE` in `timeline/tracks.js`, `TIME_WARPS` in `timeline/timewarp.js` |
| Glass: how far it bends, color split | `GLASS` in `scene/config.js` |
| Blur outside the lens | `WINDOW_LOOK.outsideBlurLevel` in `scene/config.js` |
| Flutter, breeze, breathing, gliding light | `AMBIENT` in `scene/config.js` |
| Bud and open poses | `BLOOM_POSES` in `scene/config.js` |
| How the words blur out | `labelBlur`, `labelOpacity` in `overlay/drawOverlay.js` |
| Dark and Light colors, studio lights | `LOOKS` in `scene/looks.js` |
| Vein pattern; how deeply each part of the flower is dyed | `veins()` and `PARTS` in `scene/silk.js` |
| Slider and toggle: size, how milky the container is | `SLIDER`, `TOGGLE` in `timeline/tracks.js` |
| Live and export quality | `QUALITY` in `scene/config.js` |
