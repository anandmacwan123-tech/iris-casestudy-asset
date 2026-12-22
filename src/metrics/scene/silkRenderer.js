import * as THREE from 'three'
import { LOOKS } from './looks.js'
import { makeLinearTarget, pass, resize } from './passes.js'
import { LAYER_RADII } from './silk.js'

/**
 * Renders the silk flower (silk.js) in both looks, with depth of field:
 *
 *   1. Collect   the sheets into five layers by how far out of focus they are:
 *                the sharp one at full size, two at half, two at quarter size
 *   2. Blur      each soft layer with a lens-shaped disc of its own fixed radius
 *   3. Color     add the layers up again and turn the sums into the two looks
 */
export function createSilkRenderer(fullscreen) {
  const sharp = makeLinearTarget({ count: 2, depth: true })
  const mid = makeLinearTarget({ count: 4, depth: true, mipmaps: true })
  const far = makeLinearTarget({ count: 4, depth: true, mipmaps: true })
  const midSoft = makeLinearTarget({ count: 4 })
  const farSoft = makeLinearTarget({ count: 4 })
  const looks = makeLinearTarget({ count: 2 })
  const midBlur = createDiscBlur(18, 30)
  const farBlur = createDiscBlur(36, 60)
  const color = createLooks()
  const clearColor = new THREE.Color()

  function collect(gl, scene, camera, uniforms, target, index, w, h, msaa) {
    if (target.samples !== msaa) {
      target.samples = msaa
      target.dispose()
    }
    resize(target, w, h)
    uniforms.uPass.value = index
    gl.setRenderTarget(target)
    gl.clear()
    gl.render(scene, camera)
  }

  /** @param {number} px plate px per px of the 1024px-tall reference frame */
  function render(gl, scene, camera, uniforms, { width, height, px, msaa }) {
    gl.getClearColor(clearColor)
    const clearAlpha = gl.getClearAlpha()
    gl.setClearColor(0x000000, 0)
    collect(gl, scene, camera, uniforms, sharp, 0, width, height, msaa)

    const soft = uniforms.uLens.value.x > 0.05
    if (soft) {
      // Sized so that every blur disc spans a handful of texels at any output size
      for (const [index, target, blurred, material, share, radii] of [
        [1, mid, midSoft, midBlur, Math.min(0.5, 0.75 / px), LAYER_RADII.slice(0, 2)],
        [2, far, farSoft, farBlur, Math.min(0.25, 0.36 / px), LAYER_RADII.slice(2, 4)]
      ]) {
        const w = Math.max(2, Math.round(width * share))
        const h = Math.max(2, Math.round(height * share))
        collect(gl, scene, camera, uniforms, target, index, w, h, msaa)
        resize(blurred, w, h)
        const u = material.uniforms
        target.textures.forEach((texture, i) => {
          u[`t${i}`].value = texture
        })
        radii.forEach((radius, i) => {
          const texels = radius * px * (h / height)
          const { disc, lod } = [
            { disc: u.uDiscA, lod: u.uLodA },
            { disc: u.uDiscB, lod: u.uLodB }
          ][i]
          disc.value.set(texels / w, texels / h)
          lod.value = Math.max(0, Math.log2(texels * Math.sqrt(Math.PI / material.userData.taps[i])))
        })
        fullscreen.draw(gl, material, blurred)
      }
    }

    resize(looks, width, height)
    const u = color.uniforms
    u.tTint0.value = sharp.textures[0]
    u.tGlow0.value = sharp.textures[1]
    ;[midSoft, farSoft].forEach((target, i) => {
      u[`tTint${2 * i + 1}`].value = target.textures[0]
      u[`tGlow${2 * i + 1}`].value = target.textures[1]
      u[`tTint${2 * i + 2}`].value = target.textures[2]
      u[`tGlow${2 * i + 2}`].value = target.textures[3]
    })
    u.uSoft.value = soft ? 1 : 0
    fullscreen.draw(gl, color, looks)
    gl.setClearColor(clearColor, clearAlpha)
    return { dark: looks.textures[0], light: looks.textures[1], width, height }
  }

  return {
    render,
    uniforms: color.uniforms,
    dispose() {
      for (const target of [sharp, mid, far, midSoft, farSoft, looks]) target.dispose()
      for (const material of [midBlur, farBlur, color]) material.dispose()
    }
  }
}

/** Two layers at once (textures 0 + 1 and 2 + 3), each blurred by a disc like a lens opening. */
function createDiscBlur(tapsA, tapsB) {
  const material = pass(
    { t0: null, t1: null, t2: null, t3: null, uDiscA: new THREE.Vector2(), uDiscB: new THREE.Vector2(), uLodA: 0, uLodB: 0 },
    /* glsl */ `
    uniform sampler2D t0;
    uniform sampler2D t1;
    uniform sampler2D t2;
    uniform sampler2D t3;
    uniform vec2 uDiscA;
    uniform vec2 uDiscB;
    uniform float uLodA;
    uniform float uLodB;
    const mat2 GOLDEN = mat2(-0.73736887, 0.67549029, -0.67549029, -0.73736887);
    void main() {
      o0 = o1 = o2 = o3 = vec4(0.0);
      vec2 dir = vec2(1.0, 0.0);
      for (int i = 0; i < ${tapsA}; i++) {
        vec2 uv = vUv + dir * sqrt((float(i) + 0.5) / ${tapsA.toFixed(1)}) * uDiscA;
        o0 += textureLod(t0, uv, uLodA);
        o1 += textureLod(t1, uv, uLodA);
        dir = GOLDEN * dir;
      }
      for (int i = 0; i < ${tapsB}; i++) {
        vec2 uv = vUv + dir * sqrt((float(i) + 0.5) / ${tapsB.toFixed(1)}) * uDiscB;
        o2 += textureLod(t2, uv, uLodB);
        o3 += textureLod(t3, uv, uLodB);
        dir = GOLDEN * dir;
      }
      o0 /= ${tapsA.toFixed(1)};
      o1 /= ${tapsA.toFixed(1)};
      o2 /= ${tapsB.toFixed(1)};
      o3 /= ${tapsB.toFixed(1)};
    }
  `,
    ['o0', 'o1', 'o2', 'o3']
  )
  material.userData.taps = [tapsA, tapsB]
  return material
}

/** From sums to color: the Dark look and the Light look, both linear. */
function createLooks() {
  const { light, dark } = LOOKS
  const layers = [0, 1, 2, 3, 4]
  return pass(
    {
      ...Object.fromEntries(layers.flatMap((i) => [[`tTint${i}`, null], [`tGlow${i}`, null]])),
      uSoft: 0,
      uGround: new THREE.Vector3(...light.ground),
      uGroundTop: new THREE.Vector3(...light.groundTop),
      uNight: new THREE.Vector3(...dark.ground),
      uTintLimit: light.limit,
      uCover: dark.cover
    },
    /* glsl */ `
    ${layers.map((i) => `uniform sampler2D tTint${i};\nuniform sampler2D tGlow${i};`).join('\n')}
    uniform float uSoft;
    uniform vec3 uGround;     // Light: the paper behind the flower, bottom and top
    uniform vec3 uGroundTop;
    uniform vec3 uNight;      // Dark: the space behind it
    uniform float uTintLimit; // however many sheets overlap, they never get deeper than this
    uniform float uCover;     // Dark: how solid one sheet is
    void main() {
      vec4 tint = texture(tTint0, vUv);
      vec4 glow = texture(tGlow0, vUv);
      if (uSoft > 0.5) {
        ${layers.slice(1).map((i) => `tint += texture(tTint${i}, vUv);\nglow += texture(tGlow${i}, vUv);`).join('\n')}
      }
      oDark = vec4(mix(uNight, glow.rgb / max(glow.a, 1e-4), 1.0 - exp(-uCover * tint.a)), 1.0);
      oLight = vec4(mix(uGround, uGroundTop, vUv.y) * exp(-uTintLimit * (1.0 - exp(-tint.rgb / uTintLimit))), 1.0);
    }
  `,
    ['oDark', 'oLight']
  )
}
