import * as THREE from 'three'

/**
 * Full-screen passes and render targets for the Compositor. Every color target
 * is linear half-float; only the final grade writes display values.
 */

const VERTEX = /* glsl */ `
  in vec3 position;
  in vec2 uv;
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

function pass(uniforms, fragment) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
    vertexShader: VERTEX,
    fragmentShader: `precision highp float;\nprecision highp int;\nprecision highp sampler3D;\nin vec2 vUv;\nout vec4 outColor;\n${fragment}`,
    depthTest: false,
    depthWrite: false
  })
}

export function createFullscreen() {
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const geo = new THREE.PlaneGeometry(2, 2)
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial())
  mesh.frustumCulled = false
  scene.add(mesh)
  return {
    draw(gl, material, target) {
      mesh.material = material
      gl.setRenderTarget(target)
      gl.clear()
      gl.render(scene, camera)
    },
    dispose() {
      geo.dispose()
    }
  }
}

export function makeLinearTarget({ depth = false, depthTexture = false } = {}) {
  const rt = new THREE.WebGLRenderTarget(2, 2, {
    samples: 0,
    depthBuffer: depth || depthTexture,
    stencilBuffer: false,
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    colorSpace: THREE.LinearSRGBColorSpace
  })
  if (depthTexture) {
    rt.depthTexture = new THREE.DepthTexture(2, 2)
    rt.depthTexture.type = THREE.UnsignedIntType
  }
  return rt
}

/**
 * Clean-up for the glass: its few refraction samples are spread over neighbouring
 * pixels, so a 3 × 3 average resolves them. Stays on one surface (by depth) and
 * leaves anti-aliased outlines alone.
 */
export const createDenoise = () =>
  pass(
    { tMap: null, tDepth: null, uTexel: new THREE.Vector2(), uNear: 0.1, uFar: 200 },
    /* glsl */ `
    uniform sampler2D tMap;
    uniform sampler2D tDepth;
    uniform vec2 uTexel;
    uniform float uNear;
    uniform float uFar;
    float dioptre(vec2 uv) {
      float z = texture(tDepth, uv).r * 2.0 - 1.0;
      return (uFar + uNear - z * (uFar - uNear)) / (2.0 * uNear * uFar);
    }
    void main() {
      vec3 own = texture(tMap, vUv).rgb;
      float d = dioptre(vUv);
      vec3 sum = own;
      float total = 1.0;
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          if (x == 0 && y == 0) continue;
          vec2 uv = vUv + vec2(x, y) * uTexel;
          float w = 1.0 - smoothstep(0.015, 0.05, abs(dioptre(uv) - d) / d);
          sum += texture(tMap, uv).rgb * w;
          total += w;
        }
      }
      outColor = vec4(mix(own, sum / total, smoothstep(6.0, 9.0, total)), 1.0);
    }
  `
  )

// ——— Depth of field ———

/**
 * Thin lens: signed blur radius in plate pixels. Negative = in front of the focal
 * plane, positive = behind it. As in a real camera it follows the difference in
 * dioptres, 1 / focus − 1 / distance, so depth of field gets shallower up close.
 */
const COC = /* glsl */ `
  uniform sampler2D tDepth;
  uniform float uNear;
  uniform float uFar;
  uniform float uFocusDist;
  uniform float uAperture;
  uniform float uMaxCoc;
  float signedCoc(vec2 uv) {
    float z = texture(tDepth, uv).r * 2.0 - 1.0;
    float d = 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
    return clamp(uAperture * (1.0 / uFocusDist - 1.0 / d), -uMaxCoc, uMaxCoc);
  }
`
const COC_UNIFORMS = { tDepth: null, uNear: 0.1, uFar: 200, uFocusDist: 3, uAperture: 0, uMaxCoc: 40 }

/** Downsample color + CoC. Averages only samples at the front-most depth, so edges stay clean. */
export const createDofPrefilter = () =>
  pass(
    { tMap: null, uTexel: new THREE.Vector2(), ...COC_UNIFORMS },
    /* glsl */ `
    uniform sampler2D tMap;
    uniform vec2 uTexel;
    ${COC}
    void main() {
      vec2 offsets[4] = vec2[4](vec2(-0.5), vec2(0.5, -0.5), vec2(-0.5, 0.5), vec2(0.5));
      float coc[4];
      float front = 1e9;
      for (int i = 0; i < 4; i++) {
        coc[i] = signedCoc(vUv + offsets[i] * uTexel);
        front = min(front, coc[i]);
      }
      vec3 sum = vec3(0.0);
      float total = 0.0;
      for (int i = 0; i < 4; i++) {
        float w = 1.0 - smoothstep(1.0, 4.0, coc[i] - front) + 1e-4;
        sum += texture(tMap, vUv + offsets[i] * uTexel).rgb * w;
        total += w;
      }
      outColor = vec4(sum / total, front);
    }
  `
  )

/**
 * Bokeh gather on a golden-angle spiral. A sample only counts where its own blur
 * disc reaches this pixel, and something behind can't spill over what is in
 * front. So sharp petals keep clean edges against a soft background, and a
 * blurred petal in front melts over what's behind it, as it does in a real lens.
 * Alpha = how much blurred foreground covers this pixel.
 */
export const createDofBokeh = () =>
  pass(
    { tMap: null, uTexel: new THREE.Vector2(), uMaxRadius: 10, uStep: 1, uCocScale: 0.5 },
    /* glsl */ `
    uniform sampler2D tMap;
    uniform vec2 uTexel;
    uniform float uMaxRadius;
    uniform float uStep;
    uniform float uCocScale; // plate px → texels of this buffer
    void main() {
      const mat2 GOLDEN = mat2(-0.73736887, 0.67549029, -0.67549029, -0.73736887);
      vec4 c = texture(tMap, vUv);
      float own = abs(c.a) * uCocScale;
      vec3 color = c.rgb;
      float total = 1.0;
      float cover = 0.0;
      vec2 dir = vec2(1.0, 0.0);
      for (float radius = uStep; radius < uMaxRadius; radius += uStep / radius) {
        vec4 s = texture(tMap, vUv + dir * radius * uTexel);
        float size = abs(s.a) * uCocScale;
        if (s.a > c.a) size = min(size, own * 2.0);
        float m = smoothstep(radius - 0.5, radius + 0.5, size);
        color += mix(color / total, s.rgb, m);
        cover += m * smoothstep(0.5, 3.0, c.a - s.a);
        total += 1.0;
        dir = GOLDEN * dir;
      }
      outColor = vec4(color / total, cover / total);
    }
  `
  )

/** Back to plate resolution: keep the sharp plate in focus, bokeh elsewhere (edge-aware upsample). */
export const createDofResolve = () =>
  pass(
    {
      tMap: null,
      tHalf: null,
      tBokeh: null,
      uTexel: new THREE.Vector2(),
      uHalfSize: new THREE.Vector2(),
      uSharpPx: 0.6,
      ...COC_UNIFORMS
    },
    /* glsl */ `
    uniform sampler2D tMap;
    uniform sampler2D tHalf;
    uniform sampler2D tBokeh;
    uniform vec2 uTexel;
    uniform vec2 uHalfSize;
    uniform float uSharpPx;
    ${COC}
    void main() {
      float coc = signedCoc(vUv);
      vec2 p = vUv * uHalfSize - 0.5;
      vec2 base = floor(p);
      vec2 f = p - base;
      vec4 soft = vec4(0.0);
      float total = 0.0;
      for (int j = 0; j < 2; j++) {
        for (int i = 0; i < 2; i++) {
          vec2 uv = (base + vec2(i, j) + 0.5) / uHalfSize;
          float bilinear = (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y);
          float w = bilinear / (0.75 + abs(texture(tHalf, uv).a - coc)) + 1e-5;
          soft += texture(tBokeh, uv) * w;
          total += w;
        }
      }
      soft /= total;
      // The anti-aliased rim of a sharp petal is half background: when a nearer
      // neighbour is in focus it owns this pixel, or the outline would turn jagged.
      float own = abs(coc);
      vec2 offsets[4] = vec2[4](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0));
      for (int i = 0; i < 4; i++) {
        float c = signedCoc(vUv + offsets[i] * uTexel);
        if (c < coc) own = min(own, abs(c));
      }
      float blur = max(smoothstep(uSharpPx, uSharpPx + 2.4, own), smoothstep(0.02, 0.4, soft.a));
      outColor = vec4(mix(texture(tMap, vUv).rgb, soft.rgb, blur), 1.0);
    }
  `
  )

// ——— Dual-Kawase blur pyramid ———

export const createKawaseDown = () =>
  pass(
    { tMap: null, uHalfPixel: new THREE.Vector2(), uOffset: 1 },
    /* glsl */ `
    uniform sampler2D tMap;
    uniform vec2 uHalfPixel;
    uniform float uOffset;
    void main() {
      vec2 off = uHalfPixel * uOffset;
      vec4 sum = texture(tMap, vUv) * 4.0;
      sum += texture(tMap, vUv - off);
      sum += texture(tMap, vUv + off);
      sum += texture(tMap, vUv + vec2(off.x, -off.y));
      sum += texture(tMap, vUv + vec2(-off.x, off.y));
      outColor = sum / 8.0;
    }
  `
  )

export const createKawaseUp = () =>
  pass(
    { tMap: null, uHalfPixel: new THREE.Vector2(), uOffset: 1 },
    /* glsl */ `
    uniform sampler2D tMap;
    uniform vec2 uHalfPixel;
    uniform float uOffset;
    void main() {
      vec2 off = uHalfPixel * uOffset;
      vec4 sum = texture(tMap, vUv + vec2(-off.x * 2.0, 0.0));
      sum += texture(tMap, vUv + vec2(-off.x, off.y)) * 2.0;
      sum += texture(tMap, vUv + vec2(0.0, off.y * 2.0));
      sum += texture(tMap, vUv + vec2(off.x, off.y)) * 2.0;
      sum += texture(tMap, vUv + vec2(off.x * 2.0, 0.0));
      sum += texture(tMap, vUv + vec2(off.x, -off.y)) * 2.0;
      sum += texture(tMap, vUv + vec2(0.0, -off.y * 2.0));
      sum += texture(tMap, vUv + vec2(-off.x, -off.y)) * 2.0;
      outColor = sum / 12.0;
    }
  `
  )

// ——— Composite: blurred flower outside, glass lens + glass toggle inside ———

/**
 * Works in Figma px (origin top-left of the 768 × 1024 composition), so every
 * size below reads like the design file at any output resolution.
 */
export const createComposite = () =>
  pass(
    {
      tDark: null,
      tD1: null,
      tD2: null,
      tD3: null,
      tD4: null,
      tD5: null,
      tLight: null,
      tL1: null,
      tL2: null,
      tL3: null,
      uSize: new THREE.Vector2(1, 1),
      uOrigin: new THREE.Vector2(),
      uScale: 1,
      uExposure: 1,
      uRestCenter: new THREE.Vector2(384, 512),
      uRestEdge: new THREE.Vector2(0, 1),
      uRestLevel: 0,
      uOutsideLevel: 0,
      uLightMix: 0,
      uLens: new THREE.Vector4(384, 512, 383, 0),
      uLensGlass: new THREE.Vector2(56, 78),
      uPill: new THREE.Vector4(384, 512, 42, 20),
      uPillGlass: new THREE.Vector3(14, 11, 2),
      uPillOn: 0,
      uDispersion: new THREE.Vector2(1.14, 0.87),
      uEdge: 1
    },
    /* glsl */ `
    uniform sampler2D tDark;
    uniform sampler2D tD1;
    uniform sampler2D tD2;
    uniform sampler2D tD3;
    uniform sampler2D tD4;
    uniform sampler2D tD5;
    uniform sampler2D tLight;
    uniform sampler2D tL1;
    uniform sampler2D tL2;
    uniform sampler2D tL3;
    uniform vec2 uSize;        // frame px
    uniform vec2 uOrigin;      // composition origin in frame px
    uniform float uScale;      // frame px per Figma px
    uniform float uExposure;
    uniform vec2 uRestCenter;
    uniform vec2 uRestEdge;    // soft portal at rest: inner, outer radius
    uniform float uRestLevel;
    uniform float uOutsideLevel;
    uniform float uLightMix;
    uniform vec4 uLens;        // centre, radius, opacity
    uniform vec2 uLensGlass;   // refracting band, bend
    uniform vec4 uPill;        // centre, half size
    uniform vec3 uPillGlass;   // refracting band, bend, frost level
    uniform float uPillOn;
    uniform vec2 uDispersion;  // how much further red bends, and less blue does
    uniform float uEdge;       // anti-aliasing width

    vec2 toUv(vec2 q) {
      vec2 f = (q * uScale + uOrigin) / uSize;
      return vec2(f.x, 1.0 - f.y);
    }

    // Continuous blur: level 0 = sharp, level n ≈ radius 1.5·(2ⁿ − 1) px at 1024
    vec3 darkAt(vec2 uv, float level) {
      if (level < 0.004) return texture(tDark, uv).rgb;
      if (level < 1.0) return mix(texture(tDark, uv).rgb, texture(tD1, uv).rgb, level);
      if (level < 2.0) return mix(texture(tD1, uv).rgb, texture(tD2, uv).rgb, level - 1.0);
      if (level < 3.0) return mix(texture(tD2, uv).rgb, texture(tD3, uv).rgb, level - 2.0);
      if (level < 4.0) return mix(texture(tD3, uv).rgb, texture(tD4, uv).rgb, level - 3.0);
      return mix(texture(tD4, uv).rgb, texture(tD5, uv).rgb, min(level - 4.0, 1.0));
    }

    vec3 lightAt(vec2 uv, float level) {
      if (level < 0.004) return texture(tLight, uv).rgb;
      if (level < 1.0) return mix(texture(tLight, uv).rgb, texture(tL1, uv).rgb, level);
      if (level < 2.0) return mix(texture(tL1, uv).rgb, texture(tL2, uv).rgb, level - 1.0);
      return mix(texture(tL2, uv).rgb, texture(tL3, uv).rgb, min(level - 2.0, 1.0));
    }

    vec3 insideAt(vec2 q, float level) {
      vec2 uv = toUv(q);
      if (uLightMix <= 0.0) return darkAt(uv, level);
      if (uLightMix >= 1.0) return lightAt(uv, level);
      return mix(darkAt(uv, level), lightAt(uv, level), uLightMix);
    }

    // The image pulled inwards by bend px, split into a spectrum: red travels
    // further than blue, so edges near the rim fan out into color.
    vec3 refracted(vec2 q, vec2 outward, float bend, float level) {
      if (bend < 0.3) return insideAt(q, level);
      const int TAPS = 10;
      vec3 sum = vec3(0.0);
      vec3 total = vec3(0.0);
      float reach = (uDispersion.x - uDispersion.y) * 0.75;
      float middle = (uDispersion.x + uDispersion.y) * 0.5;
      for (int i = 0; i < TAPS; i++) {
        float t = (float(i) + 0.5) / float(TAPS); // 0 = red … 1 = blue
        vec3 w = max(vec3(0.0), 1.0 - abs(vec3(t, t - 0.5, t - 1.0)) * vec3(2.0, 2.6, 2.0));
        sum += w * insideAt(q - outward * bend * (middle + reach * (1.0 - 2.0 * t)), level);
        total += w;
      }
      return sum / total;
    }

    float bendAt(float r, float radius, float band) {
      float u = clamp((r - radius + band) / max(band, 1e-3), 0.0, 1.0);
      return pow(u * u * (3.0 - 2.0 * u), 1.5);
    }

    vec3 ACESFilmic(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    vec3 linearToSRGB(vec3 v) {
      return mix(pow(v, vec3(0.41666)) * 1.055 - vec3(0.055), v * 12.92, vec3(lessThanEqual(v, vec3(0.0031308))));
    }

    void main() {
      vec2 q = (vec2(vUv.x, 1.0 - vUv.y) * uSize - uOrigin) / uScale;

      // Outside: the base look. Soft edges at rest, a deep blur once the lens opens.
      float rest = smoothstep(uRestEdge.x, uRestEdge.y, distance(q, uRestCenter));
      vec3 color = darkAt(vUv, max(rest * uRestLevel, uOutsideLevel));

      // Lens = the active ring: crisp edge, grows and shrinks with it
      vec2 p = q - uLens.xy;
      float r = length(p);
      float win = (1.0 - smoothstep(uLens.z - uEdge, uLens.z, r)) * uLens.w;
      if (win > 0.0) {
        vec3 inside = refracted(q, p / max(r, 1e-4), uLensGlass.y * bendAt(r, uLens.z, uLensGlass.x), 0.0);

        // Toggle container: the same glass in a pill, frosted
        if (uPillOn > 0.0) {
          vec2 c = q - uPill.xy;
          c.x -= clamp(c.x, uPill.w - uPill.z, uPill.z - uPill.w);
          float pr = length(c);
          float pill = 1.0 - smoothstep(uPill.w - uEdge, uPill.w, pr);
          if (pill > 0.0) {
            float bend = uPillGlass.y * bendAt(pr, uPill.w, uPillGlass.x) * uPillOn;
            vec3 frosted = refracted(q, c / max(pr, 1e-4), bend, uPillGlass.z * uPillOn);
            inside = mix(inside, frosted, pill * smoothstep(0.0, 0.3, uPillOn));
          }
        }
        color = mix(color, inside, win);
      }

      outColor = vec4(linearToSRGB(ACESFilmic(color * uExposure)), 1.0);
    }
  `
  )

/** Upscale to the canvas, LUT grade (three's LUTPass maths), then dither so the soft blurs never band. */
export const createGrade = () =>
  pass(
    { tMap: null, tLut: null, uLutSize: 0 },
    /* glsl */ `
    uniform sampler2D tMap;
    uniform sampler3D tLut;
    uniform float uLutSize;
    float hash(vec2 p) {
      vec3 q = fract(vec3(p.xyx) * 0.1031);
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }
    void main() {
      vec3 color = texture(tMap, vUv).rgb;
      if (uLutSize > 0.0) {
        float px = 1.0 / uLutSize;
        color = texture(tLut, vec3(0.5 * px) + color * (1.0 - px)).rgb;
      }
      float noise = hash(gl_FragCoord.xy) - hash(gl_FragCoord.xy + 71.7);
      outColor = vec4(color + noise / 255.0, 1.0);
    }
  `
  )
