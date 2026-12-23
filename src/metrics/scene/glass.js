import * as THREE from 'three'
import { LOOKS, PETAL_GLASS, SKY } from './looks.js'
import { NOWHERE } from './windows.js'

/**
 * The glass the flower is made of. In the original every petal took a picture of the
 * flower without itself and looked it up at random spots: true refraction, but grainy.
 * Here the optics of every sheet (petal, leaf or stem) go into one shared picture, the
 * atlas, and glassRenderer.js works out from it what each sheet sees. Nothing is random.
 */

/** The atlas has one tile per sheet. A tile shows the part of the frame its sheet needs (windows.js). */
export const ATLAS = { columns: 4, rows: 3 }
const SHEETS = 10
/** Sheets closer to each other than this (world units) blend where they cross. */
const EASE = 0.02

const glsl = (number) => number.toFixed(5)
const linear = (color) => new THREE.Vector3(...(Array.isArray(color) ? color : new THREE.Color(color).toArray()))
const uniform = (value) => ({ value })

/** How far red, green and blue reach on the way from the least to the most bent ray. */
function reach({ ior, dispersion, thickness: [thin, thick] }) {
  const shift = (split, depth) => (1 - 1 / (ior * (1 + split))) * depth
  const start = shift(0, thin)
  const end = shift(dispersion, thick)
  return [shift(0, thick), shift(dispersion / 2, thick), end].map((v) => (v - start) / (end - start))
}

/** Everything the glass shaders share, by name. */
export function createGlassUniforms() {
  const { light, dark } = LOOKS
  const { sun, haze } = SKY
  const g = PETAL_GLASS
  return {
    uIor: uniform(new THREE.Vector2(g.ior, g.ior * (1 + g.dispersion))),
    uThickness: uniform(new THREE.Vector2(...g.thickness)),
    uReach: uniform(new THREE.Vector3(...reach(g))),
    uRough: uniform(g.roughness),
    uFrost: uniform(g.frost),
    uKeep: uniform(g.keep),
    uMirror: uniform(new THREE.Vector2(...g.mirror)),
    uTintDark: uniform(linear(dark.tint)),
    uTintLight: uniform(linear(light.tint)),
    uRimDark: uniform(linear(dark.rim.color)),
    uRimLight: uniform(linear(light.rim.color)),
    uRimShape: uniform(new THREE.Vector4(dark.rim.power, light.rim.power, dark.rim.strength, light.rim.strength)),
    uBody: uniform(new THREE.Vector2(dark.rim.body, light.rim.body)),
    uDark: uniform(linear(dark.ground)),
    uDarkTop: uniform(linear(dark.groundTop)),
    uLight: uniform(linear(light.ground)),
    uLightTop: uniform(linear(light.groundTop)),
    uBelow: uniform(linear(SKY.below)),
    uAbove: uniform(linear(SKY.above)),
    uHaze: uniform(linear(haze.color)),
    uHazeShape: uniform(new THREE.Vector2(haze.height, haze.spread)),
    uSun: uniform(new THREE.Vector3(...sun.from).normalize()),
    uGlow: uniform(linear(sun.glow.color)),
    uCore: uniform(linear(sun.core.color)),
    uSunFocus: uniform(new THREE.Vector2(sun.glow.focus, sun.core.focus)),
    /** How far rays go: to the side as seen from a distance of 1 (share of the frame), and deep. */
    uRays: uniform(new THREE.Vector3()),
    /** Depth of field: blur in px per dioptre, focus in dioptres. */
    uLens: uniform(new THREE.Vector2(0, 0.3)),
    /** Through the lens (see createSheetMaterials): from which point of it, the shift within a pixel, and the share of this picture. */
    uLensPoint: uniform(new THREE.Vector4()),
    uShare: uniform(1),
    /** With a very shallow depth of field (glassRenderer.js): around this much blur (px), sharp goes over into soft; */
    uSoft: uniform(12),
    /** how many px of the frame one px of this picture stands for; */
    uStep: uniform(1),
    /** how far such pictures lie apart, as a share of the blur; and every sheet in its final colors. */
    uApart: uniform(0),
    tFinished: uniform(null),
    tPaintedDark: uniform(null),
    tPaintedLight: uniform(null),
    /** Distances are stored relative to this one, because half floats are finest around 0. */
    uMiddle: uniform(4),
    /** Size of the frame in px, and how many of them make one px of the 1024px-tall reference. */
    uFrame: uniform(new THREE.Vector3(1, 1, 1)),
    /** Size of a tile, and the part of the frame each one shows: corner and size. */
    uTileSize: uniform(new THREE.Vector2(512, 512)),
    uWindows: uniform(Array.from({ length: SHEETS }, () => new THREE.Vector4(...NOWHERE))),
    /** The atlas itself, and what every sheet sees. */
    tCover: uniform(null),
    tShine: uniform(null),
    tPlace: uniform(null),
    tPath: uniform(null),
    tLitDark: uniform(null),
    tLitLight: uniform(null)
  }
}

/** Finding the way around the atlas. */
export const ATLAS_MAP = /* glsl */ `
  const int SHEETS = ${SHEETS};
  const ivec2 TILES = ivec2(${ATLAS.columns}, ${ATLAS.rows});
  uniform vec2 uTileSize;
  uniform vec4 uWindows[SHEETS];

  // From the frame to a sheet's tile and back (all 0–1)
  vec2 toTile(int sheet, vec2 frame) {
    return (frame - uWindows[sheet].xy) / uWindows[sheet].zw;
  }
  vec2 toFrame(int sheet, vec2 tile) {
    return uWindows[sheet].xy + tile * uWindows[sheet].zw;
  }
  bool inTile(vec2 tile) {
    return all(lessThan(abs(tile - 0.5), vec2(0.5)));
  }
  // A texel weighs 1; where the sheet is seen edge-on, a touch more
  const float EDGE_ON = 1.0078125;
  bool edgeOn(float weight) {
    return weight > 1.003;
  }
  // A point of a sheet's tile, in the atlas. Keeps clear of the next tile; size = texels of a tile
  vec2 inAtlas(int sheet, vec2 tile, float lod, vec2 size) {
    vec2 edge = 0.5 * exp2(lod) / size;
    return (vec2(sheet % TILES.x, sheet / TILES.x) + clamp(tile, edge, 1.0 - edge)) / vec2(TILES);
  }
`

/** Blur in px of a 1024px-tall frame. Needs ATLAS_MAP. */
export const LENS_BLUR = /* glsl */ `
  uniform vec2 uLens;
  uniform vec3 uFrame;
  // Of something z away
  float blurAt(float z) {
    return uLens.x * abs(uLens.y - 1.0 / max(z, 0.05));
  }
  // The least a sheet's tile can blur: one texel
  float leastBlur(int sheet) {
    vec2 texel = uWindows[sheet].zw * uFrame.xy / uTileSize;
    return max(texel.x, texel.y) / uFrame.z;
  }
  // How much of a sheet comes from the full-size picture instead
  float sharpness(int sheet, float blur) {
    float least = leastBlur(sheet);
    return 1.0 - smoothstep(0.5 * least, 2.0 * least, blur);
  }
`

/** Bright and dark mix as they look to the eye; otherwise the outline of a bright petal turns jagged. */
export const SQUASH = /* glsl */ `
  vec3 squash(vec3 c) {
    return c / (1.0 + max(c.r, max(c.g, c.b)));
  }
  vec3 unsquash(vec3 c) {
    return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.02);
  }
`

/**
 * Looks through a sheet: from the least bent ray (red) to the most bent (blue), in even
 * steps, the same for every pixel. Each step also strays a little to the side, four at a
 * time in a cross: the frost of the glass. Needs ATLAS_MAP.
 */
export const LOOK_THROUGH = /* glsl */ `
  uniform vec3 uReach;
  uniform float uFrost;

  void lookThrough(float steps, sampler2D darkMap, sampler2D lightMap, vec2 size, int sheet, vec2 frame, vec4 path, out vec3 dark, out vec3 light) {
    vec2 at = toTile(sheet, frame + path.xy);
    vec2 way = (path.zw - path.xy) / uWindows[sheet].zw;
    float lod = log2(max(length(way * size) / steps, 1.0));
    vec2 stray = uFrost * vec2(0.9, 0.42);
    vec3 total = vec3(0.0);
    dark = light = vec3(0.0);
    for (float i = 0.0; i < steps; i++) {
      float t = (i + 0.5) / steps;
      vec3 w = clamp((uReach - t) * steps + 0.5, 0.0, 1.0);
      vec2 uv = inAtlas(sheet, at + way * t + stray / uWindows[sheet].zw, lod, size);
      dark += w * textureLod(darkMap, uv, lod).rgb;
      light += w * textureLod(lightMap, uv, lod).rgb;
      total += w;
      stray = vec2(-stray.y, stray.x);
      if (mod(i, 4.0) > 2.5) stray = mat2(0.74, 0.68, -0.68, 0.74) * stray * 1.3;
    }
    dark /= total;
    light /= total;
  }
`

const VERTEX = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  uniform float uTuck;
  #ifdef IN_ATLAS
    uniform int uSheet;
    ${ATLAS_MAP}
  #endif
  #ifdef THROUGH_LENS
    uniform vec4 uLensPoint;
    uniform vec2 uLens;
    uniform vec3 uFrame;
    out vec3 vSeen; // where the middle of the lens sees this point
  #endif
  centroid out vec3 vNormalV;
  centroid out vec3 vToEye;
  out vec4 vTurn; // normal, distance
  invariant gl_Position; // depth and view must match exactly
  void main() {
    #include <skinbase_vertex>
    #include <beginnormal_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    // The same place on screen, a touch further away
    mvPosition.xyz *= 1.0 + uTuck / length(mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
    vNormalV = transformedNormal;
    vToEye = -mvPosition.xyz;
    vTurn = vec4(transformedNormal, -mvPosition.z);
    #ifdef IN_ATLAS
      // From the frame to the sheet's window, and to its tile
      vec2 tile = (0.5 * (gl_Position.xy + gl_Position.w) - gl_Position.w * uWindows[uSheet].xy) / uWindows[uSheet].zw;
      vec2 corner = vec2(uSheet % TILES.x, uSheet / TILES.x);
      gl_Position.xy = 2.0 * (corner * gl_Position.w + tile) / vec2(TILES) - gl_Position.w;
    #endif
    #ifdef THROUGH_LENS
      // From elsewhere on the lens, whatever is out of focus is somewhere else in the picture
      vSeen = gl_Position.xyw;
      float shift = uLens.x * uFrame.z * (uLens.y - 1.0 / max(-mvPosition.z, 0.05));
      gl_Position.xy += 2.0 * (uLensPoint.xy * shift + uLensPoint.zw) / uFrame.xy * gl_Position.w;
    #endif
  }
`

/** One point of glass: what it reflects and lets through. */
const SURFACE = /* glsl */ `
  centroid in vec3 vNormalV;
  centroid in vec3 vToEye;
  in vec4 vTurn;
  uniform vec2 uIor;
  uniform float uRough;
  uniform vec4 uRimShape;
  uniform vec2 uBody;
  uniform vec3 uBelow, uAbove, uHaze, uSun, uGlow, uCore;
  uniform vec2 uHazeShape, uSunFocus;
  uniform float uStep;

  struct Surface {
    vec3 normal, toEye;
    vec3 shine;     // light it reflects
    vec2 rim;       // strength of its own glow: Dark, Light
    float through;  // share of light it lets through
  };

  vec3 skyAt(vec3 d) {
    float h = (d.y - uHazeShape.x) / uHazeShape.y;
    vec2 sun = exp(uSunFocus * (dot(d, uSun) - 1.0));
    return mix(uBelow, uAbove, 0.5 + 0.5 * d.y) + uHaze * exp(-h * h) + uGlow * sun.x + uCore * sun.y;
  }

  Surface surfaceAt() {
    Surface s;
    vec3 v = s.toEye = normalize(vToEye);
    vec3 n = normalize(vNormalV) * (gl_FrontFacing ? 1.0 : -1.0);
    n = s.normal = normalize(n - v * min(dot(n, v), 0.0)); // at the very edge it may face away: turn it back
    // How much of it faces us, averaged over a pixel: a tight fold turns away within one,
    // and what drops off steeply is edge-on and thinner than one
    float fold = 0.5 * min(length(fwidth(normalize(vTurn.xyz))) / uStep, 1.0);
    float drop = 4.0 * fwidth(vTurn.w) / uStep;
    float facing = min(length(vec3(dot(n, v), fold, drop)), 1.0);

    // Fresnel for rough glass (three's own approximation)
    float f0 = pow((uIor.x - 1.0) / (uIor.x + 1.0), 2.0);
    vec4 r = uRough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
    float k = min(r.x * r.x, exp2(-9.28 * facing)) * r.x + r.y;
    float mirror = f0 * (r.z - 1.04 * k) + r.w + 1.04 * k;

    vec3 look = normalize(mix(reflect(-v, n), n, uRough * uRough));
    s.shine = mirror * skyAt(normalize((vec4(look, 0.0) * viewMatrix).xyz));
    s.rim = clamp(pow(vec2(1.0 - facing), uRimShape.xy) * uRimShape.zw, 0.0, 1.0);
    s.rim = mix(uBody, vec2(1.0), s.rim * s.rim);
    s.through = 1.0 - mirror;
    return s;
  }
`

const OWN_TILE = /* glsl */ `
  uniform int uSheet;
  void keepToTile() {
    ivec2 tile = ivec2(gl_FragCoord.xy / uTileSize);
    if (tile.y * TILES.x + tile.x != uSheet) discard;
  }
`

const TILE = /* glsl */ `
  layout(location = 0) out highp vec4 oShine; // reflected light, Dark rim
  layout(location = 1) out highp vec4 oPlace; // distance, share let through, Light rim, weight
  layout(location = 2) out highp vec4 oPath;  // where its rays end up
  uniform mat4 projectionMatrix;
  uniform vec2 uThickness;
  uniform float uMiddle;
  ${ATLAS_MAP}
  ${OWN_TILE}
  ${SURFACE}

  vec2 onScreen(vec3 p) {
    return 0.5 * vec2(projectionMatrix[0][0] * p.x, projectionMatrix[1][1] * p.y) / max(-p.z, 0.02);
  }

  // The least and the most bent ray, as a shift on screen (share of the frame)
  vec4 raysThrough(Surface s) {
    vec3 p = -vToEye;
    vec4 rays = vec4(
      onScreen(p + refract(-s.toEye, s.normal, 1.0 / uIor.x) * uThickness.x),
      onScreen(p + refract(-s.toEye, s.normal, 1.0 / uIor.y) * uThickness.y)
    );
    // Edge-on, a sheet could bend light either way: ease it out there, or every fold sparkles
    return smoothstep(0.0, 0.3, dot(s.normal, s.toEye)) * (rays - onScreen(p).xyxy);
  }

  void main() {
    keepToTile();
    Surface s = surfaceAt();
    float weight = dot(s.normal, s.toEye) < 0.3 ? EDGE_ON : 1.0;
    oShine = weight * vec4(s.shine, s.rim.x);
    oPlace = weight * vec4(vToEye.z - uMiddle, s.through, s.rim.y, 1.0);
    oPath = weight * raysThrough(s);
  }
`

const MASK = /* glsl */ `
  out highp vec4 oCover;
  ${ATLAS_MAP}
  ${OWN_TILE}
  void main() {
    keepToTile();
    oCover = vec4(1.0);
  }
`

const DEPTH = /* glsl */ `
  void main() {}
`

const VIEW = /* glsl */ `
  layout(location = 0) out highp vec4 oDark;  // color, share in focus
  layout(location = 1) out highp vec4 oLight; // color, distance
  #ifdef SOFT
    layout(location = 2) out highp vec4 oMore;
  #endif
  uniform int uSheet;
  uniform float uMiddle;
  uniform vec3 uTintDark, uTintLight, uRimDark, uRimLight;
  uniform sampler2D tPlace, tShine, tLitDark, tLitLight;
  ${ATLAS_MAP}
  ${LENS_BLUR}
  ${SQUASH}
  ${SURFACE}

  // A sheet's color, from its own light and what the atlas says it sees
  void colorOf(int sheet, vec2 at, vec3 shine, vec2 rim, float through, out vec3 dark, out vec3 light) {
    float lod = 0.0;
    vec4 seen = textureLod(tLitDark, inAtlas(sheet, at, lod, uTileSize), lod);
    for (; lod < 4.0 && seen.a < 0.05; seen = textureLod(tLitDark, inAtlas(sheet, at, lod, uTileSize), lod)) lod++; // a sliver
    dark = shine + uRimDark * rim.x + uTintDark * through * seen.rgb / max(seen.a, 1e-4);
    seen.rgb = textureLod(tLitLight, inAtlas(sheet, at, lod, uTileSize), lod).rgb;
    light = shine + uRimLight * rim.y + uTintLight * through * seen.rgb / max(seen.a, 1e-4);
  }

  // The same for this sheet itself. Where it folds over itself, only texels from the same side of the
  // fold count: so the fold has a clean edge, no matter how much finer this picture is than the atlas
  void colorHere(vec2 at, Surface s, out vec3 dark, out vec3 light) {
    vec2 spot = at * uTileSize - 0.5;
    vec2 slope = vec2(dFdx(vTurn.w), dFdy(vTurn.w)) / uStep * uWindows[uSheet].zw * uFrame.xy / uTileSize;
    float same = 0.004 + 0.5 * (abs(slope.x) + abs(slope.y));
    ivec2 corner = ivec2(uSheet % TILES.x, uSheet / TILES.x) * ivec2(uTileSize);
    vec4 seenDark = vec4(0.0), seenLight = vec4(0.0);
    // Right at the edge, the nearest ones may all be from the other side: then a little further away
    for (int reach = 1; reach < 4 && seenDark.a < 0.02; reach++) {
      vec2 first = floor(spot) + 1.0 - float(reach);
      for (int i = 0; i < 4 * reach * reach; i++) {
        vec2 to = vec2(i % (2 * reach), i / (2 * reach));
        ivec2 texel = corner + ivec2(clamp(first + to, vec2(0.0), uTileSize - 1.0));
        vec4 place = texelFetch(tPlace, texel, 0);
        if (place.a < 0.5) continue;
        vec2 near = 1.0 - abs(first + to - spot) / float(reach);
        float off = place.r / place.a + uMiddle - vTurn.w - dot(slope, first + to - spot);
        float share = near.x * near.y * (1.0 - smoothstep(same, 3.0 * same, abs(off)));
        seenDark += share * texelFetch(tLitDark, texel, 0);
        seenLight += share * texelFetch(tLitLight, texel, 0);
      }
    }
    if (seenDark.a < 0.02) {
      colorOf(uSheet, at, s.shine, s.rim, s.through, dark, light);
      return;
    }
    dark = s.shine + uRimDark * s.rim.x + uTintDark * s.through * seenDark.rgb / seenDark.a;
    light = s.shine + uRimLight * s.rim.y + uTintLight * s.through * seenLight.rgb / seenDark.a;
  }

  // The same, worked out for this very pixel
  void colorOfPixel(vec2 frame, out vec3 dark, out vec3 light) {
    Surface s = surfaceAt();
    colorHere(toTile(uSheet, frame), s, dark, light);

    // Two sheets that pass through each other ease from one into the other
    const float EASE = ${glsl(EASE)};
    for (int j = 0; j < SHEETS; j++) {
      vec2 at = toTile(j, frame);
      if (j == uSheet || !inTile(at)) continue;
      vec2 there = inAtlas(j, at, 0.0, uTileSize);
      vec4 place = textureLod(tPlace, there, 0.0);
      if (place.a < 0.1) continue;
      float gap = abs(place.r / place.a + uMiddle - vToEye.z);
      if (gap > EASE) continue;
      vec4 shine = textureLod(tShine, there, 0.0) / place.a;
      vec3 otherDark, otherLight;
      colorOf(j, at, shine.rgb, vec2(shine.a, place.b / place.a), place.g / place.a, otherDark, otherLight);
      float share = place.a * (0.5 - 0.5 * smoothstep(0.0, EASE, gap));
      dark = mix(dark, otherDark, share);
      light = mix(light, otherLight, share);
    }
  }

  #ifdef THROUGH_LENS
    in vec3 vSeen;
    uniform float uShare, uSoft;

    // How much of something counts as sharp. The rest of it goes into the soft pictures
    float sharpAt(float blur) {
      return 1.0 - smoothstep(0.6, 1.4, blur / uSoft);
    }

    uniform sampler2D tPaintedDark, tPaintedLight; // the picture from the middle of the lens

    // This very point of the sheet in that picture; false if something was in front of it
    bool painted(vec2 frame) {
      vec2 spot = frame * uFrame.xy - 0.5;
      vec2 first = floor(spot);
      vec2 slope = vec2(dFdx(vTurn.w), dFdy(vTurn.w));
      float same = 0.004 + 0.5 * (abs(slope.x) + abs(slope.y));
      vec3 dark = vec3(0.0), light = vec3(0.0);
      float total = 0.0;
      for (int i = 0; i < 4; i++) {
        vec2 to = first + vec2(i % 2, i / 2);
        if (any(lessThan(to, vec2(0.0))) || any(greaterThanEqual(to, uFrame.xy))) continue;
        vec4 there = texelFetch(tPaintedDark, ivec2(to), 0);
        if (there.a < 0.5) continue;
        vec4 other = texelFetch(tPaintedLight, ivec2(to), 0);
        vec2 near = 1.0 - abs(to - spot);
        float off = other.a + uMiddle - vTurn.w - dot(slope, to - spot);
        float share = near.x * near.y * (1.0 - smoothstep(same, 3.0 * same, abs(off)));
        dark += share * there.rgb;
        light += share * other.rgb;
        total += share;
      }
      if (total < 0.02) return false;
      oDark = vec4(dark / total, 1.0);
      oLight = vec4(light / total, 0.0);
      return true;
    }
  #endif

  #ifdef SOFT
    uniform float uApart;
    uniform sampler2D tFinished;

    // This point of the finished sheet, as soft as the pictures lie apart: so they join into one instead of
    // repeating every bright rim. False where the sheet folds over itself, and this side of it is hidden
    bool finished(vec2 frame, float blur, out vec3 color) {
      vec2 texel = uWindows[uSheet].zw * uFrame.xy / uTileSize;
      float spread = max(uApart * blur, uStep);
      float lod = max(0.0, log2(spread / max(texel.x, texel.y)));
      vec2 at = inAtlas(uSheet, toTile(uSheet, frame), lod, uTileSize);
      vec4 place = textureLod(tPlace, at, lod);
      float steep = fwidth(vTurn.w) / uStep;
      if (place.a < 0.02 || abs(place.r / place.a + uMiddle - vTurn.w) > 0.02 + steep * (1.0 + spread)) return false;
      vec4 dark = textureLod(tFinished, at, lod);
      color = dark.rgb / max(dark.a, 1e-4);
      return true;
    }
  #endif

  void main() {
    vec3 dark = vec3(0.0), light = vec3(0.0);
    #ifdef THROUGH_LENS
      float blur = blurAt(vToEye.z) * uFrame.z;
      vec2 frame = 0.5 + 0.5 * vSeen.xy / vSeen.z;
      bool nearer = uLens.y * vToEye.z < 1.0; // than what is in focus
    #endif
    #if defined(SOFT)
      // What is nearer, what is further away: color and coverage. Coverage ÷ blur (px) of both, coverage of what is sharp
      float sharp = sharpAt(blur), share = uShare * (1.0 - sharp);
      oDark = oLight = vec4(0.0);
      oMore = vec4(0.0, 0.0, uShare * sharp, 0.0);
      if (sharp >= 1.0) return;
      // The softer it is, the more of its color comes from the finished sheet
      vec3 ready = vec3(0.0);
      float much = smoothstep(1.0, 3.0, blur / uSoft);
      if (much > 0.0 && !finished(frame, blur, ready)) much = 0.0;
      if (much < 1.0) {
        colorOfPixel(frame, dark, light);
        dark = squash(dark);
      }
      dark = mix(dark, ready, much);
      if (nearer) oDark = share * vec4(dark, 1.0);
      else oLight = share * vec4(dark, 1.0);
      oMore.rg = share / blur * vec2(nearer, !nearer);
    #elif defined(SHARP)
      // Color and coverage of what is sharp. Its blur (px), and how much of it is hidden by what is nearer
      float sharp = sharpAt(blur), share = uShare * sharp;
      if (sharp <= 0.0 && !nearer) discard;
      oDark = vec4(0.0);
      oLight = vec4(share * blur, nearer ? uShare - share : 0.0, 0.0, 0.0);
      if (sharp <= 0.0) return;
      colorOfPixel(frame, dark, light);
      oDark = share * vec4(squash(dark), 1.0);
    #elif defined(THROUGH_LENS)
      // Color and coverage, color and blur (px)
      if (painted(frame)) {
        oDark *= uShare;
        oLight = uShare * vec4(oLight.rgb, blur);
        return;
      }
      colorOfPixel(frame, dark, light);
      oDark = uShare * vec4(squash(dark), 1.0);
      oLight = uShare * vec4(squash(light), blur);
    #else
      // What is out of focus comes from the atlas instead. So does glass that drops off so steeply that
      // the blur next to it reaches across: from one px to the next, it grows by more than that px
      float growth = uLens.x * uFrame.z * length(vec2(dFdx(1.0 / vTurn.w), dFdy(1.0 / vTurn.w)));
      float sharp = sharpness(uSheet, blurAt(vToEye.z)) * (1.0 - smoothstep(0.5, 1.0, growth));
      oDark = oLight = vec4(0.0);
      if (sharp <= 0.0) return;
      colorOfPixel(gl_FragCoord.xy / uFrame.xy, dark, light);
      oDark = sharp * vec4(squash(dark), 1.0);
      oLight = sharp * vec4(squash(light), vToEye.z - uMiddle);
    #endif
  }
`

/**
 * The materials of one sheet:
 *   tile   writes its optics into its tile of the atlas
 *   mask   its outline there, anti-aliased
 *   depth  comes before the view, so that only what is visible gets worked out
 *   view   the sheet as the camera sees it, at full size
 *   lensDepth, lensView   the same from another point of the lens, added to the pictures before
 *   lensSharp, lensSoft   only what is nearly in focus of it, and only the rest
 * `tuck` moves it a touch further away, so that it doesn't poke through its neighbours.
 */
export function createSheetMaterials(sheet, shared, tuck = 0) {
  const uniforms = { ...shared, uSheet: uniform(sheet), uTuck: uniform(tuck) }
  const make = (fragmentShader, options) =>
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      side: THREE.DoubleSide,
      toneMapped: false,
      vertexShader: VERTEX,
      fragmentShader,
      uniforms,
      // Triangles seen edge-on have no exact depth: without this, specks of them jump forward
      polygonOffset: true,
      polygonOffsetFactor: 0.25,
      ...options
    })
  const added = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }
  return {
    tile: make(TILE, { defines: { IN_ATLAS: 1 } }),
    mask: make(MASK, { defines: { IN_ATLAS: 1 }, depthTest: false }),
    depth: make(DEPTH, { colorWrite: false }),
    view: make(VIEW),
    lensDepth: make(DEPTH, { defines: { THROUGH_LENS: 1 }, colorWrite: false }),
    lensView: make(VIEW, { defines: { THROUGH_LENS: 1 }, ...added }),
    lensSharp: make(VIEW, { defines: { THROUGH_LENS: 1, SHARP: 1 }, ...added }),
    lensSoft: make(VIEW, { defines: { THROUGH_LENS: 1, SOFT: 1 }, ...added })
  }
}
