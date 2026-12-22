import * as THREE from 'three'
import { PETAL_GLASS } from './looks.js'

/**
 * Every sheet has one tile of the atlas (glass.js) to itself. The tile doesn't show the
 * whole frame, only a window around the sheet: as far as its rays reach and its blur
 * spreads. So a small petal gets as much detail as one that fills the frame.
 */

/** A window may go this much beyond the frame (share of the frame). */
const BEYOND = 0.05
/** Texels needn't be finer than this (px), nor more than twice as long as wide. */
const FINEST = 0.75
const STRETCH = 2

/** The window of a sheet that is out of sight. */
export const NOWHERE = [2, 2, 1, 1]

const viewProjection = new THREE.Matrix4()
const boneMatrix = new THREE.Matrix4()
const { aside, deep } = farthestRay(PETAL_GLASS)

/** Sets uWindows and uRays; uFrame, uTileSize and uLens are known by now (createGlassUniforms). */
export function placeWindows(uniforms, meshes, camera) {
  const windows = uniforms.uWindows.value
  const rays = uniforms.uRays.value
  const lens = uniforms.uLens.value
  const tile = uniforms.uTileSize.value
  const { x: width, y: height, z: px } = uniforms.uFrame.value
  const [scaleX, , , , , scaleY] = camera.projectionMatrix.elements
  // With some room to spare, for rays that start out at an angle
  rays.set(0.65 * aside * scaleX, 0.65 * aside * scaleY, deep)

  viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  meshes.forEach((mesh, i) => {
    const { left, right, bottom, top, near, far } = boundsOf(mesh)
    const blur = px * lens.x * Math.max(Math.abs(lens.y - 1 / near), Math.abs(lens.y - 1 / far))
    const x = span(left, right, Math.max(blur / width, rays.x / (near + rays.z)), width / tile.x)
    const y = span(bottom, top, Math.max(blur / height, rays.y / (near + rays.z)), height / tile.y)
    if (!x || !y) return windows[i].set(...NOWHERE)

    // From the size of a texel to that of the window
    const coarsest = Math.max(x.texel, y.texel)
    const w = Math.max(x.texel, coarsest / STRETCH, FINEST) / (width / tile.x)
    const h = Math.max(y.texel, coarsest / STRETCH, FINEST) / (height / tile.y)
    windows[i].set(x.middle - w / 2, y.middle - h / 2, w, h)
  })
}

/** From one end to the other plus `more` on both sides, as far as it is in sight. */
function span(from, to, more, pxPerTexel) {
  const a = Math.max(from - more - 0.01, -BEYOND)
  const b = Math.min(to + more + 0.01, 1 + BEYOND)
  return b > a && { middle: (a + b) / 2, texel: (b - a) * pxPerTexel }
}

/** Where a sheet is on screen (shares of the frame), and how near and how far away. */
function boundsOf(mesh) {
  const { points, bones, weights } = controlPoints(mesh)
  mesh.skeleton.update()
  const toScreen = mesh.skeleton.bones.map((_, b) => {
    boneMatrix.fromArray(mesh.skeleton.boneMatrices, b * 16).premultiply(viewProjection)
    return [...boneMatrix.elements]
  })
  const box = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity, near: Infinity, far: 0 }
  for (let i = 0; i < points.length / 3; i++) {
    const [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]
    let sx = 0
    let sy = 0
    let distance = 0
    for (let k = i * 4; k < i * 4 + 4; k++) {
      if (!weights[k]) continue
      const m = toScreen[bones[k]]
      sx += weights[k] * (m[0] * x + m[4] * y + m[8] * z + m[12])
      sy += weights[k] * (m[1] * x + m[5] * y + m[9] * z + m[13])
      distance += weights[k] * (m[3] * x + m[7] * y + m[11] * z + m[15])
    }
    box.near = Math.min(box.near, distance)
    box.far = Math.max(box.far, distance)
    // Next to the camera or behind it, there is no telling: take the whole side
    const d = Math.max(distance, 0.05)
    box.left = Math.min(box.left, 0.5 + (0.5 * sx) / d)
    box.right = Math.max(box.right, 0.5 + (0.5 * sx) / d)
    box.bottom = Math.min(box.bottom, 0.5 + (0.5 * sy) / d)
    box.top = Math.max(box.top, 0.5 + (0.5 * sy) / d)
  }
  box.near = Math.max(box.near, 0.05)
  box.far = Math.max(box.far, 0.05)
  return box
}

const known = new WeakMap()

/** The points of the original, low-poly sheet: the smooth one never leaves their outline. */
function controlPoints(mesh) {
  if (!known.has(mesh)) {
    const { position, skinIndex, skinWeight } = mesh.userData.cage.attributes
    const p = new THREE.Vector3()
    const points = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) p.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix).toArray(points, i * 3)
    known.set(mesh, { points, bones: skinIndex.array, weights: skinWeight.array })
  }
  return known.get(mesh)
}

/** Where the most bent ray of all ends up inside the glass (world units). */
function farthestRay({ ior, dispersion, thickness }) {
  let farthest = { aside: 0, deep: 0 }
  for (let facing = 0.02; facing < 1; facing += 0.02) {
    const turn = Math.acos(facing) - Math.asin(Math.sqrt(1 - facing * facing) / (ior * (1 + dispersion)))
    const aside = THREE.MathUtils.smoothstep(facing, 0, 0.3) * thickness[1] * Math.sin(turn)
    if (aside > farthest.aside) farthest = { aside, deep: thickness[1] * Math.cos(turn) }
  }
  return farthest
}
