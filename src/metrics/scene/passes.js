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

/** A full-screen shader. `outputs` names its render targets, in order. */
export function pass(uniforms, fragment, outputs = ['outColor']) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
    vertexShader: VERTEX,
    fragmentShader: `precision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler3D;\nin vec2 vUv;\n${outputs
      .map((name, i) => `layout(location = ${i}) out highp vec4 ${name};`)
      .join('\n')}\n${fragment}`,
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

/** One channel, with 4 samples per pixel: how much of every pixel a shape covers. */
export function makeMaskTarget() {
  return new THREE.WebGLRenderTarget(2, 2, {
    samples: 4,
    depthBuffer: false,
    stencilBuffer: false,
    type: THREE.UnsignedByteType,
    format: THREE.RedFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true
  })
}

/** `count` textures written at once; `depth` for passes that draw the flower itself. */
export function makeLinearTarget({ count = 1, depth = false, mipmaps = false } = {}) {
  return new THREE.WebGLRenderTarget(2, 2, {
    count,
    samples: 0,
    depthBuffer: depth,
    stencilBuffer: false,
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: mipmaps,
    colorSpace: THREE.LinearSRGBColorSpace
  })
}

export function resize(target, w, h) {
  if (target.width !== w || target.height !== h) target.setSize(w, h)
}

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

// ——— From linear light to what a screen shows: a film curve (ACES), then sRGB ———

const DEVELOP = /* glsl */ `
    vec3 ACESFilmic(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    vec3 linearToSRGB(vec3 v) {
      return mix(pow(v, vec3(0.41666)) * 1.055 - vec3(0.055), v * 12.92, vec3(lessThanEqual(v, vec3(0.0031308))));
    }
`

/** The plain picture, without a lens in front of it. */
export const createDevelop = () =>
  pass(
    { tMap: null, uExposure: 1 },
    /* glsl */ `
    uniform sampler2D tMap;
    uniform float uExposure;
    ${DEVELOP}
    void main() {
      outColor = vec4(linearToSRGB(ACESFilmic(texture(tMap, vUv).rgb * uExposure)), 1.0);
    }
  `
  )

// ——— Composite: blurred flower outside, lens + frosted toggle inside ———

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
      uLensGlass: new THREE.Vector2(64, 42),
      uLensSplit: new THREE.Vector2(1, 1),
      uLensLight: new THREE.Vector4(0, -1, 0, 0),
      uPill: new THREE.Vector4(384, 512, 42, 20),
      uPillGlass: new THREE.Vector3(19, 5, 2),
      uPillSplit: new THREE.Vector2(1, 1),
      uPillOn: 0,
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
    uniform vec2 uLensSplit;   // dispersion: how much further red bends, and less blue does
    uniform vec4 uLensLight;   // where light comes from, shade on that side, glow on the other
    uniform vec4 uPill;        // centre, half size
    uniform vec3 uPillGlass;   // refracting band, bend, frost level
    uniform vec2 uPillSplit;
    uniform float uPillOn;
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

    float grain(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    // Looks bend px further inwards, so the image is stretched towards the rim. Red
    // reaches further than blue: edges near the rim fan out into color.
    vec3 refracted(vec2 q, vec2 outward, float bend, vec2 split, float level) {
      if (bend < 0.3) return insideAt(q, level);
      const int TAPS = 14;
      vec3 sum = vec3(0.0);
      vec3 total = vec3(0.0);
      float reach = (split.x - split.y) * 0.75;
      float middle = (split.x + split.y) * 0.5;
      float start = grain(gl_FragCoord.xy); // a fine grain instead of steps, at any size
      for (int i = 0; i < TAPS; i++) {
        float t = (float(i) + start) / float(TAPS); // 0 = red … 1 = blue
        vec3 w = max(vec3(0.0), 1.0 - abs(vec3(t, t - 0.5, t - 1.0)) * vec3(2.0, 2.6, 2.0));
        sum += w * insideAt(q - outward * bend * (middle + reach * (1.0 - 2.0 * t)), level);
        total += w;
      }
      return sum / total;
    }

    // 0 in the clear middle; rises from where the glass starts to curve to 1 at the rim
    float curving(float r, float radius, float band) {
      return clamp((r - radius + band) / max(band, 1e-3), 0.0, 1.0);
    }

    ${DEVELOP}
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
        vec2 outward = p / max(r, 1e-4);
        float u = curving(r, uLens.z, uLensGlass.x);
        // Sets in softly, then bends at an even rate: as far as possible without folding
        float bend = u < 0.4 ? 1.5625 * u * u : 1.25 * u - 0.25;
        vec3 inside = refracted(q, outward, uLensGlass.y * bend, uLensSplit, 0.0);

        // The rounded edge bends the light as well: a soft shade on the side it comes from,
        // and on the far side a crescent where it gathers, just inside the rim
        float facing = dot(outward, uLensLight.xy);
        float shade = u * u * (3.0 - 2.0 * u);
        float crescent = 0.4 * shade + 0.6 * sin(3.14159265 * pow(u, 1.6));
        inside *= 1.0 - uLensLight.z * max(facing, 0.0) * shade + uLensLight.w * max(-facing, 0.0) * crescent;

        // Toggle container: a small pill of glass, frosted
        if (uPillOn > 0.0) {
          vec2 c = q - uPill.xy;
          c.x -= clamp(c.x, uPill.w - uPill.z, uPill.z - uPill.w);
          float pr = length(c);
          float pill = 1.0 - smoothstep(uPill.w - uEdge, uPill.w, pr);
          if (pill > 0.0) {
            float v = curving(pr, uPill.w, uPillGlass.x);
            vec3 frosted = refracted(q, c / max(pr, 1e-4), uPillGlass.y * v * v * uPillOn, uPillSplit, uPillGlass.z * uPillOn);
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
