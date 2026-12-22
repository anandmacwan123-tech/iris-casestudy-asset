import * as THREE from 'three'
import { LOOKS } from './looks.js'

/**
 * The flower as sheets of silk.
 *
 * Every petal and leaf is one thin translucent sheet. A sheet doesn't draw a
 * color; it adds up two things per pixel:
 *
 *   tint   how much of the light coming from behind it takes away (Light look)
 *   glow   the light it gives off itself, nearer sheets counting more (Dark look)
 *
 * Sums don't care about order. So petals can fold, cross and overlap in any way
 * without sorting, edges stay anti-aliased, and both looks come from the very same
 * flower: colors are only decided afterwards, in one go (silkRenderer.js).
 *
 * Sums also make depth of field exact. Each bit of petal is dealt to a few layers by
 * how far out of focus it is, every layer is blurred by its own fixed amount, and the
 * layers are added back together. Nothing can bleed or cut off at a petal's edge.
 */

/**
 * The parts of the model. `tone` = how deeply the sheet is dyed: the falls (the
 * hanging petals) are the darkest and the leaves the lightest, so the blossom leads.
 * `heart` = the rose accent in the middle. `root` and `tip` are where a petal starts
 * and ends on the model's texture; its veins fan out from the root. `blade` = plain
 * parallel veins instead, this many per unit of texture.
 */
const PARTS = {
  FlowerYellow: { tone: 0.5, heart: 1 },
  GreenLeaves: { tone: 0.42, blade: 130 },
  Trunk: { tone: 0.62, solid: true },
  PurplePetal: { tone: 1.25, root: [0.763, 0.575], tip: [0.9, 0.02] },
  WhitePetal: { tone: 0.8, root: [0.865, 0.965], tip: [0.862, 0.5] }
}
export const partOf = (name) => PARTS[name.replace(/_\d+$/, '')] ?? { tone: 0.6 }

/** Blur radii of the out-of-focus layers, in px of a 1024px-tall frame. Layer 0 is sharp. */
export const LAYER_RADII = [2.2, 5.5, 14, 36]

/** One set of uniforms for all sheets, written once per frame. */
export function createSilkUniforms() {
  const { light, dark } = LOOKS
  const v3 = (a) => ({ value: new THREE.Vector3(...a) })
  const lamp = ({ color, focus }) => ({ value: new THREE.Vector4(...color, focus) })
  return {
    // Light look
    uDye: v3(light.dye),
    uHeartDye: v3(light.heart),
    uDepth: v3(light.depth),
    uDispersion: v3(light.dispersionAxis.map((v) => v * light.dispersion)),
    // Dark look
    uBlue: v3(dark.blue),
    uBody: v3(dark.body),
    uKey: lamp(dark.key),
    uKeyDir: { value: new THREE.Vector3(...dark.key.from).normalize() },
    uFill: lamp(dark.fill),
    uFillDir: { value: new THREE.Vector3(...dark.fill.from).normalize() },
    uDusk: v3(dark.dusk),
    /** How much more a nearer sheet counts, per world unit; and the distance where that is 1. */
    uNearness: { value: new THREE.Vector2(1.8, 3) },
    // Surface: strength of the drawn veins, and of the relief that comes with the model
    uVeins: { value: 0 },
    uRelief: { value: 0 },
    tRelief: { value: null },
    /** Camera lens: blur radius per dioptre, 1 / focus distance, radius that still reads as sharp. */
    uLens: { value: new THREE.Vector3(0, 0.3, 0.6) },
    uRadii: { value: new THREE.Vector4(...LAYER_RADII) },
    /** Which layers a pass collects: 0 = the sharp one, 1 = the next two, 2 = the last two. */
    uPass: { value: 0 }
  }
}

const VERTEX = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  uniform vec4 uGrain;
  invariant gl_Position; // the stem is drawn twice and has to land on itself exactly
  out vec3 vNormalV;
  out vec3 vToEye;
  out vec2 vMap;
  out vec2 vGrain;
  out float vHeight;
  void main() {
    #include <skinbase_vertex>
    #include <beginnormal_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    vNormalV = normalize(transformedNormal);
    vToEye = -mvPosition.xyz;
    vHeight = (modelMatrix * vec4(transformed, 1.0)).y;
    vMap = uv;
    // Along the sheet from its root, and across it
    vec2 q = uv - uGrain.xy;
    vGrain = vec2(dot(q, uGrain.zw), dot(q, vec2(-uGrain.w, uGrain.z)));
  }
`

const OUTPUTS = /* glsl */ `
  layout(location = 0) out highp vec4 oTintA;
  layout(location = 1) out highp vec4 oGlowA;
  layout(location = 2) out highp vec4 oTintB;
  layout(location = 3) out highp vec4 oGlowB;
`

const FRAGMENT = /* glsl */ `
  ${OUTPUTS}
  in vec3 vNormalV;
  in vec3 vToEye;
  in vec2 vMap;
  in vec2 vGrain;
  in float vHeight;
  uniform vec3 uDusk;
  uniform float uTone;
  uniform float uHeart;
  uniform float uBlade;
  uniform vec3 uDye;
  uniform vec3 uHeartDye;
  uniform vec3 uDepth;
  uniform vec3 uDispersion;
  uniform vec3 uBlue;
  uniform vec3 uBody;
  uniform vec3 uKeyDir;
  uniform vec4 uKey;
  uniform vec3 uFillDir;
  uniform vec4 uFill;
  uniform vec2 uNearness;
  uniform float uVeins;
  uniform float uRelief;
  uniform sampler2D tRelief;
  uniform vec3 uLens;
  uniform vec4 uRadii;
  uniform float uPass;

  float hash(float n) {
    return fract(sin(n * 91.3458) * 47453.5453);
  }

  // A soft line, d away from here. Never thinner than a pixel: it fades instead of breaking up.
  float hairline(float d, float width, float pixel) {
    float s = max(width, pixel);
    return exp(-d * d / (s * s)) * width / s;
  }

  // Some veins are faint, some clear. Numbered per octave, so forks stay continuous.
  float strength(float vein, float octave) {
    return mix(0.2, 1.0, hash(vein + octave * 31.0));
  }

  float veins(vec2 g) {
    if (uBlade > 0.0) {
      float x = (g.y + 0.004 * sin(g.x * 13.0)) * uBlade;
      float i = floor(x + 0.5);
      return hairline(abs(x - i), 0.1, length(vec2(dFdx(x), dFdy(x))) * 0.8) * strength(i, 0.0);
    }
    // Veins leave the root like a fan and fork as the petal widens, so they stay evenly fine
    const float ROOT = 0.07;
    vec2 q = vec2(g.x + ROOT, g.y);
    float r = max(length(q), ROOT);
    float a = atan(q.y, q.x);
    a += 0.04 * sin(r * 11.0 + a * 4.0) + 0.018 * sin(r * 27.0 - a * 9.0) + 0.012 * sin(a * 31.0 + r * 6.0);
    float octaves = log2(r / ROOT);
    float k = floor(octaves);
    float f = octaves - k;
    float n = 28.0 * exp2(k); // veins per radian
    float x = a * n;
    float pixel = length(vec2(dFdx(a), dFdy(a))) * n * 0.8;
    float width = 0.0007 * n / r;
    float parent = floor(x + 0.5);
    float v = hairline(abs(x - parent), width, pixel) * mix(strength(parent, k), strength(2.0 * parent, k + 1.0), f);
    // A new vein parts from its neighbour at its own moment and settles halfway to the next
    float gap = floor(x);
    float h = hash(gap + k * 57.0 + 7.0);
    float apart = smoothstep(h * 0.35, h * 0.35 + 0.65, f);
    float child = h > 0.5 ? gap + 0.5 * apart : gap + 1.0 - 0.5 * apart;
    return max(v, hairline(abs(x - child), width, pixel) * smoothstep(0.0, 0.3, apart) * strength(2.0 * gap + 1.0, k + 1.0));
  }

  // Bend the normal by the model's own normal map
  vec3 relief(vec3 n) {
    vec2 m = (texture(tRelief, vMap).xy * 2.0 - 1.0) * uRelief;
    vec3 a = cross(dFdy(-vToEye), n);
    vec3 b = cross(n, dFdx(-vToEye));
    vec2 sx = dFdx(vMap);
    vec2 sy = dFdy(vMap);
    vec3 t = a * sx.x + b * sy.x;
    vec3 u = a * sx.y + b * sy.y;
    float size = max(dot(t, t), dot(u, u));
    return size > 0.0 ? normalize(n + (t * m.x + u * m.y) * inversesqrt(size)) : n;
  }

  void main() {
    // ——— Which layers is this bit of petal in? ———
    float coc = max(0.0, uLens.x * abs(uLens.y - 1.0 / max(vToEye.z, 0.05)) - uLens.z);
    vec4 outer = uRadii * uRadii;
    vec4 inner = vec4(0.0, outer.xyz);
    vec4 past = clamp((coc * coc - inner) / (outer - inner), 0.0, 1.0); // how far past each layer
    vec2 share = uPass < 0.5 ? vec2(1.0 - past.x, 0.0) : uPass < 1.5 ? past.xy - past.yz : vec2(past.z - past.w, past.w);
    if (share.x + share.y < 1e-3) discard;

    vec3 v = normalize(vToEye);
    vec3 n = normalize(vNormalV);
    if (uRelief > 0.0) n = relief(n);
    // Seen from behind, a sheet shows its other side. Close to a fold the smoothed normal can
    // turn away before the petal itself does: that is still the edge, not the other side.
    n *= gl_FrontFacing ? 1.0 : -1.0;
    n = normalize(n - v * min(dot(n, v), 0.0));
    // Slivers inside a fold, thinner than a pixel, would break up into dashes: fade those out
    share *= smoothstep(0.0, 0.08, abs(dot(normalize(cross(dFdx(vToEye), dFdy(vToEye))), v)));
    float vein = uVeins > 0.0 ? uVeins * veins(vGrain) * (1.0 - uHeart) : 0.0;

    // ——— Light look: a dyed sheet on a light table ———
    vec3 facing = vec3(dot(n, normalize(v + uDispersion)), dot(n, v), dot(n, normalize(v - uDispersion)));
    vec3 depth = uDepth.x + uDepth.y * pow(1.0 - clamp(facing, 0.0, 1.0), vec3(uDepth.z)) + 0.55 * vein;
    vec4 tint = vec4(uTone * mix(uDye, uHeartDye, uHeart) * depth, 1.0);

    // ——— Dark look: satin under two soft lights ———
    vec3 glow = uBlue * (uBody.x + uBody.y * pow(1.0 - clamp(facing.g, 0.0, 1.0), uBody.z)) * mix(1.0, uTone, 0.55);
    vec3 r = reflect(-v, n);
    glow += uKey.rgb * exp(uKey.w * (dot(r, uKeyDir) - 1.0)) + uFill.rgb * exp(uFill.w * (dot(r, uFillDir) - 1.0));
    glow *= mix(uDusk.x, 1.0, smoothstep(uDusk.y, uDusk.z, vHeight)) * (1.0 - 0.45 * vein);
    float near = clamp(exp(-uNearness.x * (length(vToEye) - uNearness.y)), 1e-3, 60.0);
    vec4 light = vec4(glow, 1.0) * near;

    oTintA = tint * share.x;
    oGlowA = light * share.x;
    oTintB = tint * share.y;
    oGlowB = light * share.y;
  }
`

/** The sheet material for one part of the model. */
export function createSilkMaterial(name, shared) {
  const { tone, heart = 0, blade = 0, solid = false, root = [0, 0], tip = [0, 1] } = partOf(name)
  const length = Math.hypot(tip[0] - root[0], tip[1] - root[1])
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      ...shared,
      uTone: { value: tone },
      uHeart: { value: heart },
      uBlade: { value: blade },
      uGrain: { value: new THREE.Vector4(root[0], root[1], (tip[0] - root[0]) / length, (tip[1] - root[1]) / length) }
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: solid,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneFactor,
    toneMapped: false
  })
}

/**
 * The stem is several tubes pushed into each other. Drawn first, this marks its
 * nearest surface, so that only that one shows and the joints inside stay hidden.
 */
export function createSolidMask() {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uGrain: { value: new THREE.Vector4() } },
    vertexShader: VERTEX,
    fragmentShader: `${OUTPUTS}\nvoid main() { oTintA = oGlowA = oTintB = oGlowB = vec4(0.0); }`,
    side: THREE.DoubleSide,
    colorWrite: false,
    // A hair behind the real surface; no slope factor, that would let the far side show along the outline
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: 4
  })
}
