import { MODEL } from './config.js'
import { createSheetMaterials } from './glass.js'
import { smoothSkinnedGeometry } from './smoothGeometry.js'

export const MODEL_URL = '/Iris_animated.glb'

/** The stem is a tube that ends in mid-air. Its lowest ring moves down, so it grows out of the picture. */
function lengthenStem(source, by) {
  const geometry = source.clone()
  const { position } = geometry.attributes
  geometry.computeBoundingBox()
  const end = geometry.boundingBox.min.y + 0.002
  for (let i = 0; i < position.count; i++) if (position.getY(i) < end) position.setY(i, position.getY(i) - by)
  return geometry
}

/**
 * Turns the parts of the loaded model into smooth sheets of glass, and returns them.
 * `throughLens`: they also get two lighter versions, for drawing them many times per frame (glassRenderer.js).
 */
export function makeGlassFlower(scene, uniforms, { throughLens = false } = {}) {
  const meshes = []
  scene.traverse((child) => {
    if (child.isSkinnedMesh) meshes.push(child)
  })
  meshes.forEach((mesh, index) => {
    mesh.frustumCulled = false
    // Once per page: the GLTF is cached and comes back as we left it
    if (!mesh.userData.cage) {
      if (mesh.name === 'Trunk') mesh.geometry = lengthenStem(mesh.geometry, MODEL.moreStem / MODEL.scale)
      mesh.userData.cage = mesh.geometry
      // Round the low-poly outlines for the close-ups
      const levels = MODEL.smoothing[/Petal/.test(mesh.name) ? 'petals' : 'rest']
      mesh.geometry = smoothSkinnedGeometry(mesh.userData.cage, levels)
      if (throughLens) {
        mesh.userData.lighter = smoothSkinnedGeometry(mesh.userData.cage, levels - 1)
        mesh.userData.lightest = smoothSkinnedGeometry(mesh.userData.cage, levels - 2)
      }
    }
    mesh.userData.glass = createSheetMaterials(index, uniforms, MODEL.tuck[mesh.name])
    mesh.material = mesh.userData.glass.view
  })
  return meshes
}
