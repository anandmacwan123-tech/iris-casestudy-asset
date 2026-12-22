import * as THREE from 'three'

/**
 * Additions to drei's MeshTransmissionMaterial and the Fresnel shells around it:
 * petal veins for the COLOR close-up, and cleaner sampling.
 */

/** Shared by every petal; the Compositor's looks and shots drive it once per frame. */
export const VEINS = {
  /** Slope of the ribs: 0 = smooth glass. */
  uVeins: { value: 0 }
}

/**
 * Fine ribs running from the heart of the flower to each petal's edge, like the
 * veins of a real iris. Only the normal bends, so they show up in how the glass
 * refracts and catches light. Works from the UVs: u crosses the petal, v runs
 * along it. The slope is in world units, so it looks the same at any resolution.
 */
const VEIN_VERTEX = /* glsl */ `varying vec2 vPetalUv;\n`
const VEIN_FRAGMENT = /* glsl */ `
  varying vec2 vPetalUv;
  uniform float uVeins;
  vec3 veined(vec3 n, vec3 viewPos) {
    if (uVeins <= 0.0) return n;
    vec2 p = vPetalUv;
    float drift = 0.006 * sin(p.y * 17.0 + p.x * 9.0) + 0.003 * sin(p.y * 41.0);
    float a = (p.x + drift) * 6.2831853;
    // Wide folds, veins, and hairlines between them
    float slope = 0.55 * cos(a * 31.0) + 0.75 * cos(a * 74.0 + 1.3) + 0.4 * cos(a * 163.0 + 0.4);
    // Fade ribs that would be thinner than ~2 pixels
    slope *= 1.0 - smoothstep(0.35, 1.2, fwidth(a) * 74.0 / 3.0);
    vec3 dx = dFdx(viewPos);
    vec3 dy = dFdy(viewPos);
    vec3 rx = cross(dy, n);
    vec3 ry = cross(n, dx);
    float det = dot(dx, rx);
    vec3 across = (dFdx(p.x) * rx + dFdy(p.x) * ry) * sign(det);
    float len = length(across);
    return len > 1e-9 ? normalize(n - across / len * slope * uVeins) : n;
  }
`

const addVeinVarying = (vertexShader) =>
  VEIN_VERTEX + vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPetalUv = uv;')

/**
 * Patch one glass material:
 *  - veins (above);
 *  - drei's white noise is swapped for interleaved gradient noise, which spreads
 *    the same few samples evenly over neighbouring pixels so the Compositor's
 *    small clean-up filter can average them away;
 *  - drei bakes `samples` into the shader but not into the program cache key, so
 *    the export could be handed the live page's low-sample shader.
 */
export function refineGlass(material, samples) {
  if (material.userData.samples === samples) return
  const compile = material.userData.compile ?? material.onBeforeCompile
  material.userData.compile = compile
  material.userData.samples = samples
  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer)
    shader.uniforms.uVeins = VEINS.uVeins
    shader.vertexShader = addVeinVarying(shader.vertexShader)
    shader.fragmentShader =
      VEIN_FRAGMENT +
      shader.fragmentShader
        .replace(
          /float rand\(float seed\) \{[\s\S]*?\n\s*\}/,
          `float rand(float seed) {
            vec2 p = gl_FragCoord.xy + 5.588238 * seed;
            return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
          }`
        )
        .replace(
          '#include <normal_fragment_maps>',
          '#include <normal_fragment_maps>\nnormal = veined(normal, -vViewPosition);'
        )
  }
  material.customProgramCacheKey = () => `iris-glass-${samples}`
  material.needsUpdate = true
}

/** Additive Fresnel shell (lab's FresnelHalos): the flower's blue light. */
export function createRimMaterial({ color, power, strength }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uPower: { value: power },
      uStrength: { value: strength },
      uVeins: VEINS.uVeins
    },
    vertexShader: addVeinVarying(/* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      void main() {
        #include <skinbase_vertex>
        #include <beginnormal_vertex>
        #include <skinnormal_vertex>
        #include <defaultnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
        vNormal = normalize(transformedNormal);
        vViewPosition = -mvPosition.xyz;
      }
    `),
    fragmentShader: /* glsl */ `
      ${VEIN_FRAGMENT}
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uStrength;
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      void main() {
        vec3 n = veined(normalize(vNormal), -vViewPosition);
        float fres = pow(1.0 - abs(dot(n, normalize(vViewPosition))), uPower);
        float a = clamp(fres * uStrength, 0.0, 1.0);
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false
  })
}
