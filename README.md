# Iris · Flower metrics

The **Flower metrics** animation from Figma (`MT WEBSITE MISC – ANAND`, node `70:22623`), rebuilt in real-time 3D from the iris of the Glass Texture Lab.

A slow, ~50 s loop that walks through three parameters of the flower. It is the Figma timing at 0.6× speed (`PLAYBACK_RATE` in `timeline/tracks.js`), slowed further while the camera travels and through the bloom (`TIME_WARPS` in `timeline/timewarp.js`).

| Step | What happens |
| --- | --- |
| **Focus** | A view from just below, along the one petal that reaches for the camera. It crosses the lens like a wave: close by on the left, the heart further back on the right. The focus glides along it together with the knob, from the petal's colorful edge to the heart, and settles there, right above the knob. The slider lies on quiet ground. It works like a real camera: blur follows the difference in dioptres (1 / distance), so control is finest up close. |
| **Bloom** | The one moment to see the flower whole: straight on and centered, like a botanical plate. The flower folds into a bud with air around it, then the slider slowly opens it. The camera only moves closer as the petals settle, so they stay in the clear middle of the lens all the way. When you drag the slider, the flower eases after your finger. |
| **Color** | A macro of a single petal, sweeping from the heart across the whole lens, close enough for its folds to carry the light and the dark, with the colorful heart below the toggle. The toggle, a round knob in a frosted container, crossfades the lens from the Light to the Dark look. The controls stay dark throughout, and turn cream only as the lens goes dark. |

In every step the small ring grows into a **lens of liquid glass**. It is flat and clear in the middle and has a rounded edge, where the light bends: petals and leaves that cross it visibly flow out to the rim, with a hint of color. The edge also leaves a soft shade on the side the light comes from and gathers a soft glow on the other, so it reads as glass even over plain ground. The ring's own line melts away. Outside the lens the flower stays in its Dark look, under a deep blur that fades in as the lens opens.

The controls have no outlines, shadows or highlights: the slider is a line and a knob, the toggle a soft pill and a knob.

The words keep one size. While a step is open only its own word stays; the other two blur out with their rings and blur back in when it is their turn.

## Behavior

- **Autoplay.** The Figma timeline loops on its own, and nothing ever stands fully still: petals flutter, the flower leans in a breeze, the sunlight glides over it. In a close-up, where every movement is magnified, the flower moves less.
- **Interactive.** Click **FOCUS / BLOOM / COLOR** to go to a step. While a step is open, point at the bottom row (or tap it) to bring the other words back. Drag the slider, or click the toggle, to take over. After about 8 s idle it blends back into autoplay.
- **Keyboard and screen readers.** Hidden native controls mirror the canvas UI (Tab to reveal them).
- **Slower computers.** If frames take too long, the flower is rendered at a lower resolution; words and controls stay sharp. Exports always use full quality.

## Routes

| Route | What |
| --- | --- |
| `/` | The animation |
| `/record` | The animation plus a panel that exports one seamless loop as **MP4 / WebM** in any **aspect ratio** (3:4 Figma, 4:5, 9:16, 1:1, 4:3, 16:9 or free), at preset sizes or a **custom width × height**, 24/30/60 fps. The stage previews the chosen frame. Rendering is frame-stepped and deterministic at high quality, so it runs slower than real time. MP4 opens everywhere, WebM keeps the finest gradients. Needs WebCodecs (Chrome / Edge / Safari 17+). |
| `/ambient` | Nothing but the flower, in its Dark look, moving in very gentle air: a seamless 20 s loop, framed for 16:9. `?t=5` stops it at 5 seconds. |
| `/ambient/circle` | The same flower in the middle of the frame, and the camera slowly goes around it, once per loop of 40 s, with a very shallow depth of field: the heart is crisp, the rest melts away. |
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
  main.jsx                  /lab* → lab, /ambient → ambient, everything else → metrics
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
      shots.js              the camera: a framing and focus for each step, and why
      config.js             lens, blur, ambient motion, quality (tuning lives here)
      looks.js              the glass, the Light + Dark colors, the sky it reflects
      glass.js              one petal: how it bends, splits, mirrors and glows
      glassRenderer.js      all of them together: light between petals, both looks, depth of field
      windows.js            which part of the frame each petal's picture shows
      glassFlower.js        turns the model into smooth sheets of glass
      IrisModel.jsx         the skinned iris: bloom, flutter, breeze
      bloomClip.js          the GLB's bloom, re-timed to open at one calm pace
      smoothGeometry.js     rounds the low-poly petals for the close-ups
      Compositor.jsx        flower → blur pyramid → glass lens and toggle → ACES/sRGB → LUT
      passes.js             the shaders behind those steps
      autoResolution.js     fewer pixels on slow computers, live page only
      IrisCanvas.jsx        R3F canvas, camera rig, frame ordering
    record/                 /record panel + deterministic mediabunny export
  ambient/                  the flower by itself, made of the same glass
    shot.js                 both views, their light and the puffs of air, and why
    airflow.js              how the air moves through stem and petals
    createAmbient.js        the scene, one frame at a time
    mount.js                the /ambient pages
  lab/                      The original lab, untouched apart from routes
```

### The flower

Every petal, leaf and stem is a thick, slightly frosted sheet of glass, with the values of the original lab: it bends what is behind it, splits it into color, reflects the sky and glows at its edges. Petals that touch mirror each other again and again. That is where the ultramarine of the Light look and the pastel pools of the Dark look come from.

The lab looks that up at random spots of the previous frame, which shows as grain, dark blocks and stray streaks. Here `scene/glassRenderer.js` works it out for every frame from scratch, with nothing random in it:

- **Each petal has its own picture.** All sheets are drawn side by side into one atlas, so a petal always knows what is behind it, even where another one covers it. The picture is cut to the petal's size on screen, so small petals get as much detail as large ones.
- **The light between petals is solved, not guessed.** First exactly, for two flat sheets mirroring each other, then with a few real bounces that bend and split it.
- **Refraction follows the ray.** Every point looks through the glass in 16 even steps from the least bent color (red) to the most bent (blue), so edges fan out smoothly.
- **Depth of field is per petal.** Each one blurs by itself, hidden parts included, and they are put back together nearest first, like in a real camera. What is in focus comes from a full-size, anti-aliased picture. Where a petal bends away steeply, the blur next to it reaches across, so no hard line stays behind.

The ambient loops show nothing but the flower, so they can afford a real lens instead: every frame is a sum of pictures from points spread over the lens (12 live, 24 for filming). That is right everywhere, also where a petal folds over itself. `/ambient/circle` is as shallow as a macro shot. There, what shines through a petal or is mirrored in it blurs too, by how much nearer or further away it is than the petal. Such a strong blur would take hundreds of pictures, or every outline shows once per picture. So there are two kinds of them: small ones, of which there are many, for whatever is soft (48 live, 256 for filming), and a few at full size for what is crisp (12 live, 64 for filming). They go over into each other where the blur is around 12 px.

The sky is a soft blue dome with one low sun instead of the lab's photo, whose thin orange horizon left copper streaks on the petals.

### Time

The Figma motion spec was transcribed keyframe-by-keyframe into `timeline/tracks.js`, including its cubic-bezier easings. Each frame is one pure function of time, so the live loop and the exported video match, and every ambient motion (flutter, breeze, light, camera float) completes whole cycles per loop so exports loop seamlessly.

### The ambient loop

`/ambient` has no keyframes. A few soft puffs of air (`AIR` in `ambient/shot.js`) cross the flower, and every joint of the model answers them like a damped spring: it gives way, drifts back and settles. The puffs take seconds to pass, each petal has its own rhythm, and its tip follows its root, so movement runs through the flower instead of rocking it in step. Everything is a sum of waves that fit into 20 seconds a whole number of times, the camera's slow drift included. So the loop has no seam, and any moment can be drawn by itself.

`/ambient/circle` has the same air, but its camera goes all the way around, in 40 seconds, so the air repeats twice. The circle is tilted, so that no petal hides the heart where it points at us. The light goes around with the camera and always comes from behind, so the petals glow on every side.

### Aspect ratios and export sizes

The 768 × 1024 Figma composition is contain-fitted and centered in any frame (`src/metrics/layout.js`), so nothing from the design is cropped:

- The lens, slider and toggle stay centered.
- The rings and words stay on the bottom edge. In frames taller than 3:4, a growing ring travels the extra distance up so it still lands in the center.
- The camera lens is contain-fitted too. Wider frames show more flower at the sides. Taller frames widen the lens just enough to keep the Figma framing, so more shows above and below; the stem is long enough to always grow out of the picture.
- Carousel neighbours that slide past the Figma frame's edge fade out instead of being clipped, so wide frames don't reveal them.

Each side can be 240 to 4320 px, rounded to an even number for the video encoders. With a locked aspect, typing one side fills in the other. **Free** lets you set both. Everything is laid out in Figma units and scaled to the composition, including type, ring strokes, the slider, the glass and every blur radius (the blur pyramid adds an octave each time the composition height doubles). As a result, a 600 px and a 1500 px export match once they are scaled to the same size.

The live page stays 3:4 by default. Add `?aspect=16:9` (any `W:H`) or `?aspect=fill` (the whole window) to embed it in another shape.

### Fonts

The labels use **GT Planar Light**, from `public/fonts/GT-Planar-Light-Trial.otf`, with Inter Light as the fallback. ⚠️ This is the **trial** cut. Grilli Type's trial licence covers testing only, so swap in a licensed webfont before the site goes public. The `@font-face` is in `src/metrics/metrics.css`.

### Tuning

| What | Where |
| --- | --- |
| Zoom, crop, focus point and depth of field of each step | `SHOTS` in `scene/shots.js` |
| When the camera moves between steps | `SHOT_TIMING` in `timeline/tracks.js` |
| Pace: overall, camera moves, bloom | `PLAYBACK_RATE` in `timeline/tracks.js`, `TIME_WARPS` in `timeline/timewarp.js` |
| Petal glass: how far it bends, color split, frost, how much petals mirror each other | `PETAL_GLASS` in `scene/looks.js` |
| Lens and toggle glass: how far the edge bends, color split, the light along the edge | `GLASS` in `scene/config.js` |
| Blur outside the lens | `WINDOW_LOOK.outsideBlurLevel` in `scene/config.js` |
| Flutter, breeze, breathing, gliding light | `AMBIENT` in `scene/config.js` |
| Bud and open poses | `BLOOM_POSES` in `scene/config.js` |
| How the words blur out | `labelBlur`, `labelOpacity` in `overlay/drawOverlay.js` |
| Dark and Light colors; sky and sun | `LOOKS`, `SKY` in `scene/looks.js` |
| Slider and toggle: size, how milky the container is | `SLIDER`, `TOGGLE` in `timeline/tracks.js` |
| Live and export quality | `QUALITY` in `scene/config.js` |
| The ambient loops: view, camera path, focus, blur, light; how strong and how fast the air is | `SHOTS`, `AIR` in `ambient/shot.js` |
