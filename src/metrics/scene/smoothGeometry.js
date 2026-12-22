import * as THREE from 'three'

/**
 * Loop subdivision for the iris' skinned sheets.
 *
 * Each petal in the GLB is only ~570 triangles. That is fine from afar, but the
 * close-ups show its outline as straight, faceted segments. This rounds the
 * outline and the surface once at load time. Position, normal and bone weights
 * all go through the same stencils, so the bloom animation drives the smoothed
 * petals exactly like the originals. UVs come along too: on the petals they run
 * from root to tip, which is what the veins follow (glass.js).
 *
 * Boundary edges use the cubic B-spline rule, which is what rounds the petals'
 * outlines. Sharp boundary corners (leaf and petal tips) are pinned.
 */
const SHARP_CORNER_COS = Math.cos((62 * Math.PI) / 180)
/** Per-vertex row: position (3), normal (3), uv (2), then one weight per bone. */
const WEIGHTS = 8

export function smoothSkinnedGeometry(source, levels = 2) {
  const { position, normal, uv, skinIndex, skinWeight } = source.attributes
  if (!source.index || !position || !normal || !uv || !skinIndex || !skinWeight) return source

  // Weights as one dense column per bone this mesh uses, so stencils can blend them
  const bones = []
  const column = new Map()
  for (let i = 0; i < skinIndex.count; i++) {
    for (let k = 0; k < 4; k++) {
      const bone = skinIndex.getComponent(i, k)
      if (skinWeight.getComponent(i, k) > 0 && !column.has(bone)) {
        column.set(bone, bones.length)
        bones.push(bone)
      }
    }
  }
  const stride = WEIGHTS + bones.length
  let count = position.count
  let data = new Float64Array(count * stride)
  for (let i = 0; i < count; i++) {
    const o = i * stride
    data[o] = position.getX(i)
    data[o + 1] = position.getY(i)
    data[o + 2] = position.getZ(i)
    data[o + 3] = normal.getX(i)
    data[o + 4] = normal.getY(i)
    data[o + 5] = normal.getZ(i)
    data[o + 6] = uv.getX(i)
    data[o + 7] = uv.getY(i)
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k)
      if (w > 0) data[o + WEIGHTS + column.get(skinIndex.getComponent(i, k))] += w
    }
  }

  let index = Array.from(source.index.array)
  const pinned = new Set() // old vertices keep their index through every level
  for (let level = 0; level < levels; level++) {
    const next = subdivide(index, data, count, stride, level === 0 ? pinned : null, pinned)
    index = next.index
    data = next.data
    count = next.count
  }
  return build(index, data, count, stride, bones)
}

function subdivide(index, data, count, stride, findCorners, pinned) {
  // Edges with their opposite vertices, and each vertex's neighbours
  const edges = new Map()
  const addEdge = (a, b, opposite) => {
    const key = a < b ? a * count + b : b * count + a
    let e = edges.get(key)
    if (!e) edges.set(key, (e = { a, b, opposite: [], id: count + edges.size }))
    e.opposite.push(opposite)
    return e.id
  }
  const triangleEdges = []
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i]
    const b = index[i + 1]
    const c = index[i + 2]
    triangleEdges.push(addEdge(a, b, c), addEdge(b, c, a), addEdge(c, a, b))
  }
  const neighbours = Array.from({ length: count }, () => [])
  const boundary = Array.from({ length: count }, () => [])
  for (const e of edges.values()) {
    neighbours[e.a].push(e.b)
    neighbours[e.b].push(e.a)
    if (e.opposite.length !== 2) {
      boundary[e.a].push(e.b)
      boundary[e.b].push(e.a)
    }
  }

  if (findCorners) {
    for (let v = 0; v < count; v++) {
      if (boundary[v].length === 0) continue
      if (boundary[v].length !== 2 || turnCos(data, stride, v, boundary[v]) < SHARP_CORNER_COS) findCorners.add(v)
    }
  }

  const out = new Float64Array((count + edges.size) * stride)
  const add = (to, from, k) => {
    const a = to * stride
    const b = from * stride
    for (let j = 0; j < stride; j++) out[a + j] += data[b + j] * k
  }

  // Existing vertices relax towards their neighbours
  for (let v = 0; v < count; v++) {
    const rim = boundary[v]
    if (pinned.has(v) || (rim.length > 0 && rim.length !== 2)) {
      add(v, v, 1)
    } else if (rim.length === 2) {
      add(v, v, 0.75)
      add(v, rim[0], 0.125)
      add(v, rim[1], 0.125)
    } else {
      const ring = neighbours[v]
      const beta = ring.length === 3 ? 3 / 16 : 3 / (8 * Math.max(1, ring.length))
      add(v, v, 1 - beta * ring.length)
      for (const n of ring) add(v, n, beta)
    }
  }
  // One new vertex per edge
  for (const e of edges.values()) {
    if (e.opposite.length === 2) {
      add(e.id, e.a, 3 / 8)
      add(e.id, e.b, 3 / 8)
      add(e.id, e.opposite[0], 1 / 8)
      add(e.id, e.opposite[1], 1 / 8)
    } else {
      add(e.id, e.a, 0.5)
      add(e.id, e.b, 0.5)
    }
  }

  const nextIndex = []
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]]
    const [ab, bc, ca] = [triangleEdges[i], triangleEdges[i + 1], triangleEdges[i + 2]]
    nextIndex.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca)
  }
  return { index: nextIndex, data: out, count: count + edges.size }
}

/** Cosine of how much the outline turns at a boundary vertex (1 = straight on). */
function turnCos(data, stride, v, [p, q]) {
  const at = (i) => [data[i * stride], data[i * stride + 1], data[i * stride + 2]]
  const [a, b, c] = [at(p), at(v), at(q)]
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const w = [c[0] - b[0], c[1] - b[1], c[2] - b[2]]
  const len = Math.hypot(...u) * Math.hypot(...w)
  return len > 0 ? (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / len : 1
}

function build(index, data, count, stride, bones) {
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const skinIndex = new Uint16Array(count * 4)
  const skinWeight = new Float32Array(count * 4)
  const order = bones.map((_, k) => k)
  for (let i = 0; i < count; i++) {
    const o = i * stride
    position.set([data[o], data[o + 1], data[o + 2]], i * 3)
    const len = Math.hypot(data[o + 3], data[o + 4], data[o + 5]) || 1
    normal.set([data[o + 3] / len, data[o + 4] / len, data[o + 5] / len], i * 3)
    uv.set([data[o + 6], data[o + 7]], i * 2)
    // Strongest four bones, renormalised
    const w = o + WEIGHTS
    order.sort((x, y) => data[w + y] - data[w + x])
    let sum = 0
    for (let k = 0; k < Math.min(4, bones.length); k++) sum += data[w + order[k]]
    for (let k = 0; k < Math.min(4, bones.length); k++) {
      skinIndex[i * 4 + k] = bones[order[k]]
      skinWeight[i * 4 + k] = sum > 0 ? data[w + order[k]] / sum : k === 0 ? 1 : 0
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4))
  geometry.setIndex(count > 65535 ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1))
  return geometry
}
