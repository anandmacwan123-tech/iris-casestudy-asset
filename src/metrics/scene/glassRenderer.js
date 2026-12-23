import * as THREE from 'three'
import { ATLAS, ATLAS_MAP, LENS_BLUR, LOOK_THROUGH, SQUASH } from './glass.js'
import { makeLinearTarget, makeMaskTarget, pass, resize } from './passes.js'
import { placeWindows } from './windows.js'

const { columns, rows } = ATLAS
/** The light between the petals is worked out at this fraction of the atlas (it is soft anyway). */
const COARSE = 4
const BOUNCES = 5
/** With a very shallow depth of field: from how many points of the lens every sheet is looked through. */
const POINTS = 12
/** Around this much blur (px of the reference frame), the sharp pictures then go over into the soft ones. */
const SOFT = 12
/** Those are so many times smaller, and there are so many times more of them. */
const SOFT_SIZE = 3
const SOFT_MORE = 4
/** How far apart the pictures through the lens lie, as a share of the blur (÷ √ of how many there are). */
const APART = 1.8
/** The soft ones are evened out a little further: their thin bright outlines would show the longest. */
const SOFT_APART = 2.5
/** What createShade() makes of a sheet: one more bounce, only what shines through it, and then all of it. */
const BOUNCED = 0
const SEEN = 1
const COMPLETE = 2
/** Tiles come in steps of this many texels, so that their mipmaps don't mix. */
const TILE_STEP = 128

/**
 * Renders the glass flower (glass.js) in both looks, with depth of field:
 *
 *   1. Atlas     every sheet's optics, each in its own tile (windows.js)
 *   2. Bounces   light going back and forth between the petals: first solved for flat
 *                sheets, then a few real bounces, which bend and split it
 *   3. Behind    for every sheet, a picture of what it has behind it, bent and split
 *   4. Flower    the sheets as the camera sees them, with that shining through
 *   5. Lens      every sheet out of focus blurs by itself, hidden parts included, and
 *                they are put back together nearest first, as in a real camera
 *
 * That is quick, but where a petal folds over itself, a strong blur can't look behind the fold.
 * `lens` replaces 4 and 5 by the real thing: that many pictures, each from another point of the
 * lens, added up. Slower, and right everywhere; it smooths every edge as well. A very shallow depth
 * of field would take hundreds of them, so there they are made in two sizes (drawShallow).
 *
 * Every frame is worked out from scratch, so a recording looks exactly like the page.
 */
export function createGlassRenderer(fullscreen, shared) {
  const atlas = makeLinearTarget({ count: 3, depth: true, mipmaps: true })
  const cover = makeMaskTarget()
  const bounce = [makeLinearTarget({ count: 2, mipmaps: true }), makeLinearTarget({ count: 2, mipmaps: true })]
  const seen = makeLinearTarget({ count: 2, mipmaps: true })
  const lit = makeLinearTarget({ count: 2, mipmaps: true })
  const behind = makeLinearTarget({ count: 2, mipmaps: true })
  const flower = makeLinearTarget({ count: 2, depth: true })
  const throughLens = makeLinearTarget({ count: 2, depth: true, mipmaps: true })
  const softPictures = makeLinearTarget({ count: 3, depth: true, mipmaps: true })
  const evened = makeLinearTarget({ count: 2 })
  const looks = makeLinearTarget({ count: 2 })

  const passes = { start: createStart(), gather: createGather(), shade: createShade(), soften: createSoften(), settle: createSettle(), even: createEven(), join: createJoin(), compose: createCompose() }
  // Uniforms of the same name are one and the same
  for (const [label, material] of Object.entries(passes)) {
    material.name = label
    for (const name in material.uniforms) if (name in shared) material.uniforms[name] = shared[name]
  }
  shared.tCover.value = cover.texture
  ;[shared.tShine.value, shared.tPlace.value, shared.tPath.value] = atlas.textures
  ;[shared.tLitDark.value, shared.tLitLight.value] = lit.textures
  ;[shared.tPaintedDark.value, shared.tPaintedLight.value] = flower.textures

  const clearColor = new THREE.Color()
  const tile = shared.uTileSize.value

  /** Runs one pass over the atlas; `scale` 1 = every texel, COARSE = every fourth. */
  function overAtlas(gl, material, scale, output, input) {
    const u = material.uniforms
    resize(output, (columns * tile.x) / scale, (rows * tile.y) / scale)
    u.uTile.value.copy(tile).divideScalar(scale)
    u.uLod.value = Math.log2(scale)
    if (input) {
      u.tDark.value = input.textures[0]
      u.tLight.value = input.textures[1]
      if (u.uInputSize) u.uInputSize.value.set(input.width / columns, input.height / rows)
    }
    fullscreen.draw(gl, material, output)
    return output
  }

  function drawSheets(gl, scene, camera, meshes, target, ...kinds) {
    gl.setRenderTarget(target)
    gl.clear()
    for (const kind of kinds) {
      for (const mesh of meshes) mesh.material = mesh.userData.glass[kind]
      gl.render(scene, camera)
    }
  }

  /** `count` pictures from points spread evenly over the lens, and at the same time over the pixel. */
  function drawThroughLens(gl, scene, camera, meshes, target, count, geometry, view) {
    const { textures } = target
    const fine = meshes.map((mesh) => mesh.geometry)
    for (const mesh of meshes) mesh.geometry = mesh.userData[geometry]
    for (const texture of textures) texture.generateMipmaps = false
    gl.setRenderTarget(target)
    gl.clear()
    const step = (shared.uStep.value = shared.uFrame.value.x / target.width)
    shared.uShare.value = 1 / count
    for (let i = 0; i < count; i++) {
      const out = Math.sqrt((i + 0.5) / count)
      const around = i * Math.PI * (3 - Math.sqrt(5))
      shared.uLensPoint.value.set(out * Math.cos(around), out * Math.sin(around), (((i * 0.7548777) % 1) - 0.5) * step, (((i * 0.5698403) % 1) - 0.5) * step)
      gl.clearDepth()
      for (const kind of ['lensDepth', view]) {
        for (const mesh of meshes) mesh.material = mesh.userData.glass[kind]
        // Once, after the last one
        if (i === count - 1 && kind === view) for (const texture of textures) texture.generateMipmaps = true
        gl.render(scene, camera)
      }
    }
    shared.uStep.value = 1
    meshes.forEach((mesh, i) => (mesh.geometry = fine[i]))
  }

  /**
   * The same for a very shallow depth of field, where most of the frame is soft and some of it crisp. What is
   * soft takes many pictures, or its outlines show one by one; but they can be small. What is crisp takes full
   * size, but only a few. So each gets pictures of its own, and `join` lets them go over into each other.
   */
  function drawShallow(gl, scene, camera, meshes, target, count) {
    const { width, height } = target
    const { even, join } = passes
    shared.uSoft.value = SOFT * shared.uFrame.value.z

    const many = SOFT_MORE * count
    shared.uApart.value = even.uniforms.uGap.value = SOFT_APART / Math.sqrt(many)
    resize(softPictures, Math.ceil(width / SOFT_SIZE), Math.ceil(height / SOFT_SIZE))
    drawThroughLens(gl, scene, camera, meshes, softPictures, many, 'lightest', 'lensSoft')
    ;[even.uniforms.tNear.value, even.uniforms.tFar.value, even.uniforms.tMore.value] = softPictures.textures
    resize(evened, softPictures.width, softPictures.height)
    fullscreen.draw(gl, even, evened)

    join.uniforms.uGap.value = APART / Math.sqrt(count)
    resize(throughLens, width, height)
    drawThroughLens(gl, scene, camera, meshes, throughLens, count, 'lighter', 'lensSharp')
    ;[join.uniforms.tNear.value, join.uniforms.tFar.value] = evened.textures
    ;[join.uniforms.tSharp.value, join.uniforms.tMore.value] = throughLens.textures
    fullscreen.draw(gl, join, target)
  }

  /**
   * @param {number} px plate px per px of the 1024px-tall reference frame
   * @param {number} detail texels along one side of a tile, for a 3:4 frame
   * @param {number} [lens] pictures through the lens (see above); 0 = the quick blur
   * @param {boolean} [shallow] with `lens`, for a very shallow depth of field, in the Dark look only: then whatever
   *   shines through a petal or is mirrored in it blurs as well, by how much nearer or further away it is than the petal
   */
  function render(gl, scene, camera, meshes, { width, height, px, msaa, detail, lens = 0, shallow = false }) {
    gl.getClearColor(clearColor)
    const clearAlpha = gl.getClearAlpha()
    gl.setClearColor(0x000000, 0)
    const { start, gather, shade, soften, compose } = passes

    // Tiles follow the shape of the frame
    const stretch = Math.sqrt(width / height / 0.75)
    const side = (texels) => TILE_STEP * Math.min(8, Math.max(2, Math.round(texels / TILE_STEP)))
    tile.set(side(detail * stretch), side(detail / stretch))
    shared.uFrame.value.set(width, height, px)

    // 1. Atlas
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    placeWindows(shared, meshes, camera)
    resize(atlas, columns * tile.x, rows * tile.y)
    drawSheets(gl, scene, camera, meshes, atlas, 'tile')
    resize(cover, columns * tile.x, rows * tile.y)
    drawSheets(gl, scene, camera, meshes, cover, 'mask')

    // 2. Bounces
    let light = overAtlas(gl, start, COARSE, bounce[0])
    shade.uniforms.uWhat.value = BOUNCED
    shade.uniforms.uSteps.value = 8
    for (let i = 1; i < BOUNCES; i++) {
      overAtlas(gl, gather, COARSE, seen, light)
      light = overAtlas(gl, shade, COARSE, bounce[i % 2], seen)
    }
    overAtlas(gl, gather, COARSE, seen, light)
    overAtlas(gl, shade, 1, lit, seen)

    // 3. Behind, and that as seen through the sheet
    gather.uniforms.uPoints.value = shallow ? POINTS : 1
    overAtlas(gl, gather, shallow ? 2 : 1, behind, lit)
    gather.uniforms.uPoints.value = 1
    shade.uniforms.uWhat.value = SEEN
    shade.uniforms.uSteps.value = 16
    overAtlas(gl, shade, 1, lit, behind)

    // 4. Flower
    const samples = lens ? 0 : msaa
    if (flower.samples !== samples) {
      flower.samples = samples
      flower.dispose()
    }
    resize(flower, width, height)
    if (lens && shallow) {
      drawShallow(gl, scene, camera, meshes, flower, lens)
    } else {
      const blur = shared.uLens.value.x
      if (lens) shared.uLens.value.x = 0
      drawSheets(gl, scene, camera, meshes, flower, 'depth', 'view')
      shared.uLens.value.x = blur
      if (lens) {
        resize(throughLens, width, height)
        drawThroughLens(gl, scene, camera, meshes, throughLens, lens, 'lighter', 'lensView')
        ;[passes.settle.uniforms.tDark.value, passes.settle.uniforms.tLight.value] = throughLens.textures
        passes.settle.uniforms.uGap.value = APART / Math.sqrt(lens)
        fullscreen.draw(gl, passes.settle, flower)
      }
    }

    // 5. Lens
    const soft = !lens && shared.uLens.value.x > 0.05
    if (soft) {
      // From here on, what `behind` and `lit` held has served its purpose
      shade.uniforms.uWhat.value = COMPLETE
      overAtlas(gl, shade, 1, behind, lit)
      overAtlas(gl, soften, 1, lit, behind)
    }
    resize(looks, width, height)
    const u = compose.uniforms
    ;[u.tSharpDark.value, u.tSharpLight.value] = flower.textures
    ;[u.tSoftDark.value, u.tSoftLight.value] = lit.textures
    u.uSoft.value = soft
    fullscreen.draw(gl, compose, looks)

    gl.setClearColor(clearColor, clearAlpha)
    return { dark: looks.textures[0], light: looks.textures[1] }
  }

  return {
    render,
    dispose() {
      for (const target of [atlas, cover, ...bounce, seen, lit, behind, flower, throughLens, softPictures, evened, looks]) target.dispose()
      for (const material of Object.values(passes)) material.dispose()
    }
  }
}

// Uniforms start out empty: the ones in createGlassUniforms() replace those of the same name
const vec2 = () => new THREE.Vector2()
const vec3 = () => new THREE.Vector3()
const ground = () => ({ uDark: vec3(), uDarkTop: vec3(), uLight: vec3(), uLightTop: vec3() })

/** What every pass over the atlas knows. */
const atlasUniforms = () => ({
  tCover: null,
  tPlace: null,
  uTile: vec2(),
  uTileSize: vec2(),
  uWindows: null,
  uLod: 0,
  uMirror: vec2(),
  ...ground()
})
const OVER_ATLAS = /* glsl */ `
  uniform sampler2D tCover, tPlace;
  uniform vec2 uTile;  // px of one tile in this pass
  uniform float uLod;  // and which level of the atlas that is
  uniform vec2 uMirror;
  uniform vec3 uDark, uDarkTop, uLight, uLightTop;
  ${ATLAS_MAP}

  // This pixel: which sheet, and where in its tile
  ivec2 here;
  int self;
  void locate() {
    ivec2 px = ivec2(gl_FragCoord.xy);
    ivec2 tile = px / ivec2(uTile);
    here = px - tile * ivec2(uTile);
    self = tile.y * TILES.x + tile.x;
  }
  bool unused() {
    return self >= SHEETS || uWindows[self].x > 1.5;
  }
  ivec2 spot() {
    return ivec2(self % TILES.x, self / TILES.x) * ivec2(uTile) + here;
  }
  vec2 tileUv() {
    return (vec2(here) + 0.5) / uTile;
  }
  // Tiles show their part of the frame at different sizes: the level of another sheet's
  // pictures (size = texels of a tile) that is as fine as this pass
  float levelOf(int sheet, vec2 size) {
    vec2 texels = uWindows[self].zw / uTile * size / uWindows[sheet].zw;
    return max(0.0, log2(max(texels.x, texels.y)));
  }

  // A sheet's distance and coverage at a point of its tile; averaged over a wider area at higher levels
  vec4 placeAt(int sheet, vec2 uv, float lod) {
    return textureLod(tPlace, inAtlas(sheet, uv, lod, uTileSize), lod);
  }

  // How far away a sheet is; next to it, how far away its nearest part is
  float distanceOf(int sheet, vec2 uv) {
    vec2 sum = vec2(0.0);
    for (float lod = uLod; lod < 7.5; lod += 1.0) {
      sum += (1.0 - sum.y) * placeAt(sheet, uv, lod).ra;
      if (sum.y > 0.995) break;
    }
    return sum.x / max(sum.y, 1e-4);
  }
  float distanceAt(vec2 uv) {
    return distanceOf(self, uv);
  }

  // Whether any part of a sheet is within reach of a point of its tile
  bool within(int sheet, vec2 reach, vec2 uv) {
    vec2 d = 0.5 * reach;
    float lod = ceil(log2(max(max(reach.x * uTileSize.x, reach.y * uTileSize.y), 1.0)));
    return placeAt(sheet, uv + d, lod).a + placeAt(sheet, uv - d, lod).a
      + placeAt(sheet, uv + vec2(d.x, -d.y), lod).a + placeAt(sheet, uv + vec2(-d.x, d.y), lod).a > 1e-5;
  }

  // A sheet sees everything behind it, and what is right in front of it
  float sees(float mine, float other) {
    return 1.0 - smoothstep(uMirror.x, uMirror.y, mine - other);
  }

  void groundAt(vec2 frame, out vec3 dark, out vec3 light) {
    dark = mix(uDark, uDarkTop, frame.y);
    light = mix(uLight, uLightTop, frame.y);
  }
`

/** What a sheet gives off by itself. */
const glowUniforms = () => ({ tShine: null, uTintDark: vec3(), uTintLight: vec3(), uRimDark: vec3(), uRimLight: vec3() })
const GLOW = /* glsl */ `
  uniform sampler2D tShine;
  uniform vec3 uTintDark, uTintLight, uRimDark, uRimLight;
  void glowOf(vec4 shine, vec4 place, out vec3 dark, out vec3 light) {
    dark = (shine.rgb + uRimDark * shine.a) / place.a;
    light = (shine.rgb + uRimLight * place.b) / place.a;
  }
`

/** The passes over the atlas write color × coverage, with coverage and distance × coverage in the alphas. */
const OUTPUTS = ['oDark', 'oLight']

/**
 * A first answer for the bounces: the two nearest sheets mirror each other endlessly,
 * which adds up to a simple fraction as long as nothing is bent.
 */
function createStart() {
  return pass(
    { ...atlasUniforms(), ...glowUniforms(), uKeep: 1 },
    /* glsl */ `
    ${OVER_ATLAS}
    ${GLOW}
    uniform float uKeep;

    vec3 between(vec3 front, vec3 back, vec3 throughFront, vec3 throughBack, float covered, float mirrored, vec3 ground) {
      vec3 beyond = mix(ground, back + throughBack * (1.0 - mirrored) * ground, covered);
      return (front + throughFront * beyond) / (1.0 - throughFront * throughBack * covered * mirrored);
    }

    void glowAt(int sheet, vec2 frame, vec4 place, out vec3 dark, out vec3 light) {
      float lod = levelOf(sheet, uTileSize);
      glowOf(textureLod(tShine, inAtlas(sheet, toTile(sheet, frame), lod, uTileSize), lod), place, dark, light);
    }

    void main() {
      locate();
      oDark = oLight = vec4(0.0);
      if (self >= SHEETS || texelFetch(tPlace, spot(), int(uLod)).a < 0.004) return;
      vec2 frame = toFrame(self, tileUv());
      vec3 groundDark, groundLight;
      groundAt(frame, groundDark, groundLight);

      vec4 p[SHEETS];
      int front = -1, back = -1;
      for (int j = 0; j < SHEETS; j++) {
        vec2 at = toTile(j, frame);
        p[j] = inTile(at) ? placeAt(j, at, levelOf(j, uTileSize)) : vec4(0.0);
        if (p[j].a < 0.004) continue;
        float z = p[j].r / p[j].a;
        if (front < 0 || z < p[front].r / p[front].a) { back = front; front = j; }
        else if (back < 0 || z < p[back].r / p[back].a) back = j;
      }
      if (front < 0) return;

      vec4 f = p[front];
      vec3 dark, light;
      glowAt(front, frame, f, dark, light);
      vec3 throughDark = uTintDark * uKeep * f.g / f.a, throughLight = uTintLight * uKeep * f.g / f.a;
      if (back < 0) {
        dark += throughDark * groundDark;
        light += throughLight * groundLight;
      } else {
        vec4 b = p[back];
        vec3 backDark, backLight;
        glowAt(back, frame, b, backDark, backLight);
        float mirrored = f.a * sees(b.r / b.a, f.r / f.a);
        dark = between(dark, backDark, throughDark, uTintDark * uKeep * b.g / b.a, b.a, mirrored, groundDark);
        light = between(light, backLight, throughLight, uTintLight * uKeep * b.g / b.a, b.a, mirrored, groundLight);
      }
      vec4 s = p[self];
      if (self != front) {
        vec3 ownDark, ownLight;
        glowAt(self, frame, s, ownDark, ownLight);
        float mirrored = f.a * sees(s.r / s.a, f.r / f.a);
        dark = ownDark + uTintDark * uKeep * s.g / s.a * mix(groundDark, dark, mirrored);
        light = ownLight + uTintLight * uKeep * s.g / s.a * mix(groundLight, light, mirrored);
      }
      oDark = vec4(dark * s.a, s.a);
      oLight = vec4(light * s.a, s.r);
    }
  `,
    OUTPUTS
  )
}

/** For every sheet: a picture of what it sees, nearest first. */
function createGather() {
  return pass(
    { ...atlasUniforms(), tDark: null, tLight: null, uInputSize: vec2(), uRays: vec3(), uMiddle: 0, uLens: vec2(), uFrame: vec3(), uPoints: 1 },
    /* glsl */ `
    ${OVER_ATLAS}
    uniform sampler2D tDark, tLight;
    uniform vec2 uInputSize, uLens;
    uniform vec3 uRays, uFrame;
    uniform float uMiddle;
    uniform int uPoints; // of the lens; 1 = everything as its middle sees it

    struct Layer {
      vec4 dark; // color × coverage, coverage
      vec3 light;
      float z;
    };
    void nearestFirst(inout Layer a, inout Layer b) {
      if (b.z >= a.z) return;
      Layer nearer = b;
      b = a;
      a = nearer;
    }

    void main() {
      locate();
      oDark = oLight = vec4(0.0);
      if (unused()) return;
      vec2 frame = toFrame(self, tileUv());
      float mine = distanceAt(tileUv());
      // Where it never looks, there is nothing to do. (A few texels more, for the mipmaps)
      if (!within(self, uRays.xy / (uMiddle + mine + uRays.z) / uWindows[self].zw + 16.0 / uTileSize, tileUv())) return;
      vec3 groundDark, groundLight;
      groundAt(frame, groundDark, groundLight);

      // From elsewhere on the lens, what is further away than this sheet, or nearer, shifts against it
      int sheets[SHEETS];
      vec2 shift[SHEETS];
      float level[SHEETS];
      int count = 0;
      for (int j = 0; j < SHEETS; j++) {
        if (j == self) continue;
        vec2 at = toTile(j, frame), moves = vec2(0.0);
        float lod = levelOf(j, uInputSize);
        if (uPoints > 1) {
          if (uWindows[j].x > 1.5) continue;
          moves = uLens.x * uFrame.z * (1.0 / (uMiddle + mine) - 1.0 / (uMiddle + distanceOf(j, at))) / uFrame.xy;
          vec2 reach = abs(moves) / uWindows[j].zw;
          if (!within(j, 2.0 * reach + 4.0 * exp2(lod) / uInputSize, at)) continue;
          reach *= 1.4 / sqrt(float(uPoints)) * uInputSize;
          lod = max(lod, log2(max(max(reach.x, reach.y), 1e-4)));
        }
        sheets[count] = j;
        shift[count] = moves;
        level[count++] = lod;
      }
      for (int i = 0; i < uPoints; i++) {
        float around = 2.399963 * float(i);
        vec2 point = sqrt((float(i) + 0.5) / float(uPoints)) * vec2(cos(around), sin(around));
        // The four nearest are enough: hardly anything shines through more glass than that
        Layer first = Layer(vec4(0.0), vec3(0.0), 1e4), second = first, third = first, fourth = first;
        for (int k = 0; k < count; k++) {
          int j = sheets[k];
          vec2 at = toTile(j, frame + point * shift[k]);
          if (!inTile(at)) continue;
          float lod = level[k];
          at = inAtlas(j, at, lod, uInputSize);
          vec4 dark = textureLod(tDark, at, lod);
          if (dark.a < 0.004) continue;
          vec4 light = textureLod(tLight, at, lod);
          Layer next = Layer(dark, light.rgb, light.a / dark.a);
          next.dark *= sees(mine, next.z);
          next.light *= sees(mine, next.z);
          nearestFirst(first, next);
          nearestFirst(second, next);
          nearestFirst(third, next);
          nearestFirst(fourth, next);
        }
        vec4 left = vec4(1.0); // how much of each we see, past the ones before it
        left.y = left.x * (1.0 - first.dark.a);
        left.z = left.y * (1.0 - second.dark.a);
        left.w = left.z * (1.0 - third.dark.a);
        float ground = left.w * (1.0 - fourth.dark.a);
        oDark.rgb += mat4x3(first.dark.rgb, second.dark.rgb, third.dark.rgb, fourth.dark.rgb) * left + ground * groundDark;
        oLight.rgb += mat4x3(first.light, second.light, third.light, fourth.light) * left + ground * groundLight;
      }
      oDark.rgb /= float(uPoints);
      oLight.rgb /= float(uPoints);
    }
  `,
    OUTPUTS
  )
}

/** For every sheet: its own light, plus what it sees through itself (see BOUNCED, SEEN, COMPLETE). */
function createShade() {
  return pass(
    {
      ...atlasUniforms(),
      ...glowUniforms(),
      tPath: null,
      tDark: null,
      tLight: null,
      uInputSize: vec2(),
      uWhat: COMPLETE,
      uSteps: 16,
      uKeep: 1,
      uReach: vec3(),
      uFrost: 0
    },
    /* glsl */ `
    ${OVER_ATLAS}
    ${GLOW}
    ${LOOK_THROUGH}
    uniform sampler2D tPath, tDark, tLight;
    uniform vec2 uInputSize;
    uniform float uKeep, uSteps;
    uniform int uWhat;

    // Around a tight fold only a texel here and there is edge-on. Those would look elsewhere than
    // the ones around them, as specks: so they join the nearest part of the sheet next to them
    vec4 pathBeside(ivec2 at, vec4 path) {
      float nearest = 1e4;
      for (int i = 0; i < 9; i++) {
        ivec2 to = at + ivec2(i % 3, i / 3) - 1;
        vec4 p = texelFetch(tPlace, to, 0);
        if (p.a < 0.5 || edgeOn(p.a) || p.r > nearest) continue;
        nearest = p.r;
        path = texelFetch(tPath, to, 0);
      }
      return path;
    }

    void main() {
      locate();
      oDark = oLight = vec4(0.0);
      int level = int(uLod);
      ivec2 at = spot();
      float cover = texelFetch(tCover, at, level).r;
      if (cover < 0.004) return;
      // The outline covers a bit more than the pixels it was drawn to: there, use the ones next to it
      vec4 p = texelFetch(tPlace, at, level);
      for (int i = 0; i < 3 && p.a < 0.004; i++) {
        at /= 2;
        level++;
        p = texelFetch(tPlace, at, level);
      }
      if (p.a < 0.004) return;
      vec3 dark, light;
      if (uWhat == ${COMPLETE}) {
        dark = texelFetch(tDark, spot(), 0).rgb / cover;
        light = texelFetch(tLight, spot(), 0).rgb / cover;
      } else {
        vec4 path = texelFetch(tPath, at, level) / p.a;
        if (uWhat == ${SEEN} && (level > 0 || edgeOn(p.a))) path = pathBeside(spot(), path);
        lookThrough(uSteps, tDark, tLight, uInputSize, self, toFrame(self, tileUv()), path, dark, light);
      }
      if (uWhat != ${SEEN}) {
        vec3 ownDark, ownLight;
        glowOf(texelFetch(tShine, at, level), p, ownDark, ownLight);
        float through = p.g / p.a * (uWhat == ${BOUNCED} ? uKeep : 1.0);
        dark = ownDark + uTintDark * through * dark;
        light = ownLight + uTintLight * through * light;
      }
      oDark = cover * vec4(dark, 1.0);
      oLight = cover * vec4(light, p.r / p.a);
    }
  `,
    OUTPUTS
  )
}

/** Blurs every sheet in its own tile, each point by how far out of focus it is. */
function createSoften() {
  return pass(
    { ...atlasUniforms(), tDark: null, tLight: null, uLens: vec2(), uFrame: vec3(), uMiddle: 0 },
    /* glsl */ `
    ${OVER_ATLAS}
    ${LENS_BLUR}
    uniform sampler2D tDark, tLight;
    uniform float uMiddle;
    const mat2 GOLDEN = mat2(-0.73736887, 0.67549029, -0.67549029, -0.73736887);

    // How far this sheet is out of focus around here. Where it folds over itself or drops off steeply,
    // its blur changes so abruptly that it would show as a line. In a real camera, the blur next to it
    // reaches across: so this looks further and further around, for as long as the blur reaches as far
    float blurAround(vec2 uv, float blur) {
      float reached = 1.0;
      for (float reach = 2.0; reach < 40.0; reach *= 2.0) {
        vec2 around = reach * uFrame.z / uFrame.xy / uWindows[self].zw;
        float lod = max(0.0, 0.5 * log2(around.x * uTileSize.x * around.y * uTileSize.y));
        vec2 sum = vec2(0.0);
        for (int i = 0; i < 4; i++) {
          vec4 place = placeAt(self, uv + 0.6 * around * (vec2(i % 2, i / 2) * 2.0 - 1.0), lod);
          if (place.a > 0.002) sum += place.a * vec2(blurAt(uMiddle + place.r / place.a), 1.0);
        }
        float average = sum.y > 0.0 ? sum.x / sum.y : blur;
        reached *= smoothstep(0.5, 1.0, average / reach);
        if (reached < 0.004) break;
        blur = mix(blur, average, reached);
      }
      return blur;
    }

    void main() {
      locate();
      oDark = oLight = vec4(0.0);
      if (unused()) return;
      vec2 uv = tileUv();
      vec2 px = uFrame.z / uFrame.xy / uWindows[self].zw;
      float blur = blurAt(uMiddle + distanceAt(uv));
      if (!within(self, 1.5 * max(blur, leastBlur(self)) * px, uv)) return; // nowhere near it
      vec2 disc = max(blurAround(uv, blur), leastBlur(self)) * px;
      if (!within(self, disc, uv)) return;
      // Each tap stands for its share of the disc
      float texels = 3.1416 * disc.x * uTileSize.x * disc.y * uTileSize.y;
      float taps = floor(clamp(texels, 9.0, 18.0));
      float lod = max(0.0, 0.5 * log2(texels / taps));
      vec2 dir = vec2(1.0, 0.0);
      for (float i = 0.5; i < taps; i++) {
        vec2 at = inAtlas(self, uv + dir * sqrt(i / taps) * disc, lod, uTileSize);
        oDark += textureLod(tDark, at, lod);
        oLight += textureLod(tLight, at, lod);
        dir = GOLDEN * dir;
      }
      oDark /= taps;
      oLight /= taps;
    }
  `,
    OUTPUTS
  )
}

/**
 * Joins the pictures from the points of the lens. Where the blur is wide they lie px apart, which
 * would show as rings: so every pixel spreads out as far as the next picture, and no further.
 */
function createSettle() {
  return pass(
    { tDark: null, tLight: null, uFrame: vec3(), uGap: 0 },
    /* glsl */ `
    uniform sampler2D tDark, tLight; // in the alphas: coverage, blur (px) × coverage
    uniform vec3 uFrame;
    uniform float uGap; // from one picture to the next, as a share of the blur
    const mat2 GOLDEN = mat2(-0.73736887, 0.67549029, -0.67549029, -0.73736887);

    // Px from one picture to the next. Right beside the flower: as in the part next to it
    float gapAt(vec2 uv, vec4 dark, vec4 light) {
      vec2 sum = vec2(light.a, dark.a);
      if (dark.a < 0.3) sum += 0.02 * vec2(textureLod(tLight, uv, 3.0).a, textureLod(tDark, uv, 3.0).a);
      return uGap * sum.x / max(sum.y, 1e-5);
    }

    void main() {
      oDark = textureLod(tDark, vUv, 0.0);
      oLight = textureLod(tLight, vUv, 0.0);
      float gap = gapAt(vUv, oDark, oLight);
      if (gap < 0.3) return;
      const float TAPS = 18.0;
      float total = 1.0;
      vec2 dir = vec2(1.0, 0.0);
      for (float i = 0.5; i < TAPS; i++) {
        float away = sqrt(i / TAPS);
        vec2 at = vUv + dir * away * gap / uFrame.xy;
        vec4 dark = textureLod(tDark, at, 0.0);
        vec4 light = textureLod(tLight, at, 0.0);
        // What is sharper stays where it is
        float share = exp(-2.0 * away * away) * smoothstep(0.5, 1.0, gapAt(at, dark, light) / (away * gap));
        oDark += share * dark;
        oLight += share * light;
        total += share;
        dir = GOLDEN * dir;
      }
      oDark /= total;
      oLight /= total;
    }
  `,
    OUTPUTS
  )
}

/**
 * Evens out the soft pictures (drawShallow): what is nearer than the focus and what is further away, each by
 * itself and as far as the pictures lie apart. The second one comes without holes, as if nothing was in front of it.
 */
function createEven() {
  return pass(
    { tNear: null, tFar: null, tMore: null, uDark: vec3(), uDarkTop: vec3(), uFrame: vec3(), uGap: 0 },
    /* glsl */ `
    ${SQUASH}
    uniform sampler2D tNear, tFar; // color × coverage, coverage
    uniform sampler2D tMore; // coverage of both ÷ blur (px), coverage of what is sharp
    uniform vec3 uDark, uDarkTop, uFrame;
    uniform float uGap; // from one picture to the next, as a share of the blur
    const mat2 GOLDEN = mat2(-0.73736887, 0.67549029, -0.67549029, -0.73736887);
    const float TAPS = 18.0;

    // Px from one picture to the next. Right beside a petal: as in the part next to it
    float gapNear(vec2 uv) {
      vec2 sum = vec2(textureLod(tNear, uv, 0.0).a, textureLod(tMore, uv, 0.0).r);
      if (sum.x < 0.3) sum += 0.02 * vec2(textureLod(tNear, uv, 2.0).a, textureLod(tMore, uv, 2.0).r);
      return uGap * sum.x / max(sum.y, 1e-6);
    }
    float gapFar(vec2 uv) {
      vec2 sum = vec2(textureLod(tFar, uv, 0.0).a, textureLod(tMore, uv, 0.0).g);
      if (sum.x < 0.3) sum += 0.02 * vec2(textureLod(tFar, uv, 2.0).a, textureLod(tMore, uv, 2.0).g);
      return uGap * sum.x / max(sum.y, 1e-6);
    }

    // Everything further away than the focus, down to the ground
    vec4 farAt(vec2 uv, float lod) {
      vec4 far = textureLod(tFar, uv, lod);
      float ground = max(1.0 - far.a - textureLod(tNear, uv, lod).a - textureLod(tMore, uv, lod).b, 0.0);
      return far + ground * vec4(squash(mix(uDark, uDarkTop, uv.y)), 1.0);
    }

    // How much of its neighbour a pixel takes: what is sharper stays where it is
    float shareOf(float away, float next) {
      return exp(-2.0 * away * away) * smoothstep(0.5, 1.0, next / away);
    }
    // So soft that there is nothing left between the taps
    float lodFor(float gap) {
      return max(0.0, log2(1.77 * gap / sqrt(TAPS) * float(textureSize(tNear, 0).x) / uFrame.x));
    }

    void main() {
      oNear = textureLod(tNear, vUv, 0.0);
      oFar = farAt(vUv, 0.0);
      float near = gapNear(vUv), far = gapFar(vUv), total = 1.0;
      vec2 dir = vec2(1.0, 0.0);
      for (float i = 0.5; i < TAPS; i++) {
        float away = sqrt(i / TAPS);
        if (near > 0.3) {
          vec2 at = vUv + dir * away * near / uFrame.xy;
          float share = shareOf(away, gapNear(at) / near);
          oNear += share * textureLod(tNear, at, lodFor(near));
          total += share;
        }
        if (far > 0.3) {
          vec2 at = vUv + dir * away * far / uFrame.xy;
          oFar += shareOf(away, gapFar(at) / far) * farAt(at, lodFor(far));
        }
        dir = GOLDEN * dir;
      }
      oNear /= total;
      // Behind something, as right next to it
      oFar += 0.002 * farAt(vUv, 2.0) + 1e-5 * farAt(vUv, 4.0) + 1e-7 * vec4(squash(mix(uDark, uDarkTop, vUv.y)), 1.0);
      oFar /= oFar.a;
    }
  `,
    ['oNear', 'oFar']
  )
}

/** Puts them together with the pictures of what is nearly in focus (drawShallow). */
function createJoin() {
  return pass(
    { tNear: null, tFar: null, tSharp: null, tMore: null, uFrame: vec3(), uGap: 0 },
    /* glsl */ `
    uniform sampler2D tNear, tFar;
    uniform sampler2D tSharp; // color × coverage, coverage
    uniform sampler2D tMore; // its blur (px) × coverage, and in how many of the pictures something nearer hides it
    uniform vec3 uFrame;
    uniform float uGap; // from one picture to the next, as a share of the blur
    const mat2 GOLDEN = mat2(-0.73736887, 0.67549029, -0.67549029, -0.73736887);

    // Enlarges smoothly, and no softer than it is (Catmull-Rom)
    vec4 enlarged(sampler2D map) {
      vec2 size = vec2(textureSize(map, 0));
      vec2 at = vUv * size, middle = floor(at - 0.5) + 0.5, f = at - middle;
      vec2 a = f * (f * (1.0 - 0.5 * f) - 0.5), d = f * f * (0.5 * f - 0.5);
      vec2 c = f * (f * (2.0 - 1.5 * f) + 0.5), bc = 1.0 - a - d;
      vec2 before = (middle - 1.0) / size, between = (middle + c / bc) / size, after = (middle + 2.0) / size;
      return (texture(map, vec2(before.x, before.y)) * a.x + texture(map, vec2(between.x, before.y)) * bc.x + texture(map, vec2(after.x, before.y)) * d.x) * a.y
        + (texture(map, vec2(before.x, between.y)) * a.x + texture(map, vec2(between.x, between.y)) * bc.x + texture(map, vec2(after.x, between.y)) * d.x) * bc.y
        + (texture(map, vec2(before.x, after.y)) * a.x + texture(map, vec2(between.x, after.y)) * bc.x + texture(map, vec2(after.x, after.y)) * d.x) * d.y;
    }

    // Px from one picture to the next. Right beside what is sharp: as in the part next to it
    float gapAt(vec2 uv, vec4 sharp, vec4 more) {
      vec2 sum = vec2(more.r, sharp.a);
      if (sharp.a < 0.3) sum += 0.02 * vec2(textureLod(tMore, uv, 2.0).r, textureLod(tSharp, uv, 2.0).a);
      return uGap * sum.x / max(sum.y, 1e-5);
    }

    void main() {
      vec4 near = enlarged(tNear);
      vec3 far = enlarged(tFar).rgb;
      vec4 sharp = textureLod(tSharp, vUv, 0.0);
      vec4 more = textureLod(tMore, vUv, 0.0);
      float open = 1.0 - more.g;
      float gap = gapAt(vUv, sharp, more);
      if (gap > 0.3) {
        const float TAPS = 12.0;
        float total = 1.0;
        vec2 dir = vec2(1.0, 0.0);
        for (float i = 0.5; i < TAPS; i++) {
          float away = sqrt(i / TAPS);
          vec2 at = vUv + dir * away * gap / uFrame.xy;
          vec4 sharpThere = textureLod(tSharp, at, 0.0), moreThere = textureLod(tMore, at, 0.0);
          // What is sharper stays where it is
          float share = exp(-2.0 * away * away) * smoothstep(0.5, 1.0, gapAt(at, sharpThere, moreThere) / (away * gap));
          sharp += share * sharpThere;
          open += share * (1.0 - moreThere.g);
          total += share;
          dir = GOLDEN * dir;
        }
        sharp /= total;
        open /= total;
      }
      near = max(near, 0.0);
      vec3 rest = sharp.rgb + max(open - sharp.a, 0.0) * far;
      // The soft pictures know better how much of this is hidden, because there are more of them. Where they
      // disagree, the surroundings fill in: so nothing crisp gets stronger or weaker
      vec4 around = textureLod(tSharp, vUv, 3.0);
      float openAround = 1.0 - textureLod(tMore, vUv, 3.0).g;
      around.rgb += max(openAround - around.a, 0.0) * far + 0.01 * near.rgb / max(near.a, 0.004);
      oDark = vec4(max(near.rgb + rest + (1.0 - near.a - open) * around.rgb / (openAround + 0.01), 0.0), 1.0);
      oLight = oDark;
    }
  `,
    OUTPUTS
  )
}

/**
 * Puts the picture together. The full-size one shows whatever is in focus, already in the
 * right order; the blurred sheets go behind it or, if they are nearer, over it.
 */
function createCompose() {
  return pass(
    {
      ...ground(),
      tSharpDark: null,
      tSharpLight: null,
      tSoftDark: null,
      tSoftLight: null,
      tPlace: null,
      uTileSize: vec2(),
      uWindows: null,
      uSoft: false,
      uLens: vec2(),
      uFrame: vec3(),
      uMiddle: 0
    },
    /* glsl */ `
    ${ATLAS_MAP}
    ${LENS_BLUR}
    ${SQUASH}
    uniform sampler2D tSharpDark, tSharpLight;
    uniform sampler2D tSoftDark, tSoftLight; // the blurred sheets, each in its tile
    uniform sampler2D tPlace;
    uniform vec3 uDark, uDarkTop, uLight, uLightTop;
    uniform bool uSoft;
    uniform float uMiddle;

    // The blurred sheets at this pixel
    vec3 dark[SHEETS];
    vec3 light[SHEETS];
    float a[SHEETS]; // coverage
    float z[SHEETS]; // distance
    float over[SHEETS]; // 1 = nearer than what is in focus here

    void main() {
      vec4 sharpDark = texture(tSharpDark, vUv);
      vec4 sharpLight = texture(tSharpLight, vUv);
      vec3 sumDark = sharpDark.rgb, sumLight = sharpLight.rgb;
      float whole = sharpDark.a;
      float left = 1.0 - whole;

      if (uSoft) {
        float focusZ = uMiddle + sharpLight.a / max(whole, 1e-4);
        float nearest = 1e4;
        for (int j = 0; j < SHEETS; j++) {
          vec2 at = toTile(j, vUv);
          a[j] = 0.0;
          if (!inTile(at)) continue;
          vec4 d = textureLod(tSoftDark, inAtlas(j, at, 0.0, uTileSize), 0.0);
          if (d.a < 0.002) continue;
          a[j] = d.a;
          vec4 l = textureLod(tSoftLight, inAtlas(j, at, 0.0, uTileSize), 0.0);
          dark[j] = squash(d.rgb / d.a);
          light[j] = squash(l.rgb / d.a);
          z[j] = uMiddle + l.a / d.a;
          vec4 place = textureLod(tPlace, inAtlas(j, at, 1.0, uTileSize), 1.0);
          if (place.a > 0.02) nearest = min(nearest, uMiddle + place.r / place.a);
        }

        // Whether the full-size picture shows anything right around here
        float shown = whole;
        for (int i = 0; i < 4; i++) shown = max(shown, texture(tSharpDark, vUv + 1.5 * (vec2(i % 2, i / 2) * 2.0 - 1.0) / uFrame.xy).a);

        float clear = 1.0; // how freely we see what is in focus
        for (int j = 0; j < SHEETS; j++) {
          if (a[j] == 0.0) continue;
          // The share of this sheet that is in the full-size picture: what is in focus, unless hidden
          float there = sharpness(j, blurAt(z[j])) * (1.0 - smoothstep(0.02, 0.05, (z[j] - nearest) / z[j]));
          // That share needs no soft edge around its clean outline
          float fringe = there * shown * (1.0 - smoothstep(0.6, 0.9, a[j]));
          a[j] *= (1.0 - fringe) / (1.0 - min(whole, a[j] * fringe));
          over[j] = (1.0 - there) * smoothstep(0.0, 0.04, (focusZ - z[j]) / focusZ);
          clear *= 1.0 - a[j] * over[j];
          left *= 1.0 - a[j];
        }
        // Nearest first, easing over where two sheets pass through each other
        sumDark *= clear;
        sumLight *= clear;
        float total = whole * clear;
        for (int j = 0; j < SHEETS; j++) {
          if (a[j] == 0.0) continue;
          float share = a[j] * (1.0 - whole * (1.0 - over[j]));
          for (int k = 0; k < SHEETS; k++) {
            if (k != j && a[k] > 0.0) share *= 1.0 - a[k] * smoothstep(-0.03, 0.03, (z[j] - z[k]) / z[j]);
          }
          sumDark += dark[j] * share;
          sumLight += light[j] * share;
          total += share;
        }
        float fill = (1.0 - left) / max(total, 1e-4);
        sumDark *= fill;
        sumLight *= fill;
      }
      oDark = vec4(unsquash(sumDark + left * squash(mix(uDark, uDarkTop, vUv.y))), 1.0);
      oLight = vec4(unsquash(sumLight + left * squash(mix(uLight, uLightTop, vUv.y))), 1.0);
    }
  `,
    OUTPUTS
  )
}
