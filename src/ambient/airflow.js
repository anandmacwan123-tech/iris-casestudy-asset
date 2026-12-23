import * as THREE from 'three'

/**
 * Super gentle air, moving through the flower.
 *
 * It comes in soft puffs. Every joint answers them like a damped spring: it gives way, drifts
 * back and settles. A puff needs a few seconds to cross the flower, and in a petal the tip
 * follows the middle, which follows the root. So movement runs through the flower and along
 * each petal like a ribbon, instead of everything rocking in step.
 *
 * All of it is a sum of waves that fit the loop a whole number of times. It has no start and
 * no end: the last moment flows into the first, and any moment can be drawn by itself.
 */

const TAU = Math.PI * 2
/** The finest wave fits the loop this many times. */
const WAVES = 20
const SAMPLES = 400

// The model's joints by number ("Bone.025" is 25). The stem, from the ground up to the flower:
const STEM = [48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59]
/**
 * Petals bend at the root, the middle and the tip, and have a joint for either edge.
 * `rhythm` is how long a swing of their own takes (s), `later` how much later the eddies in
 * the air reach them (s). Both differ, so no two petals move alike.
 */
const PETALS = [
  { sheet: 'PurplePetal_02', chain: [0, 1, 4], edges: [2, 3], rhythm: 5, later: 0 }, // the long one
  { sheet: 'WhitePetal_03', chain: [5, 6, 9], edges: [7, 8], rhythm: 4.3, later: 1.7 },
  { sheet: 'PurplePetal_03', chain: [10, 11, 14], edges: [12, 13], rhythm: 5.2, later: 3.1 },
  { sheet: 'WhitePetal_02', chain: [15, 16, 19], edges: [17, 18], rhythm: 4.2, later: 2.3 },
  { sheet: 'WhitePetal_01', chain: [20, 21, 24], edges: [22, 23], rhythm: 4.6, later: 4.4 },
  { sheet: 'PurplePetal_01', chain: [25, 26, 29], edges: [27, 28], rhythm: 5.4, later: 5.6 }
]

/** Petals open away from this point, seen from the end of the stem. */
const HEART = new THREE.Vector3(0, 0.7, 0.15)

/** The strength of a row of puffs over time, taken apart into waves: [speed, cosine part, sine part]. */
function wavesOf(puffs, loop) {
  const strength = (t) => {
    let sum = 0
    for (const [when, strong, rise, fade] of puffs) {
      for (const lap of [-loop, 0, loop]) {
        const since = t - when + lap
        const width = since < 0 ? rise : fade
        sum += strong * Math.exp((-since * since) / (2 * width * width))
      }
    }
    return sum
  }
  return Array.from({ length: WAVES }, (_, i) => {
    const speed = (TAU * (i + 1)) / loop
    let c = 0
    let s = 0
    for (let n = 0; n < SAMPLES; n++) {
      const t = (n / SAMPLES) * loop
      c += (2 / SAMPLES) * strength(t) * Math.cos(speed * t)
      s += (2 / SAMPLES) * strength(t) * Math.sin(speed * t)
    }
    return [speed, c, s]
  })
}

/** How a damped spring follows these waves, `later` seconds after them. Again waves, so it loops as well. */
function follow(waves, { rhythm, damping, later }) {
  return waves.map(([speed, c, s]) => {
    const r = (speed * rhythm) / TAU
    const size = 1 / Math.hypot(1 - r * r, 2 * damping * r)
    const lag = Math.atan2(2 * damping * r, 1 - r * r) + speed * later
    return [speed, size * (c * Math.cos(lag) - s * Math.sin(lag)), size * (c * Math.sin(lag) + s * Math.cos(lag))]
  })
}

/**
 * @param {THREE.Object3D} flower the model, in the pose the air finds it in
 * @param {object} air see AIR in shot.js
 * @returns {(t: number) => void} bends the flower to how it is at t seconds
 */
export function createAirflow(flower, air, loop) {
  flower.updateMatrixWorld(true)
  const joint = (n) => flower.getObjectByName(n ? `Bone${String(n).padStart(3, '0')}` : 'Bone')
  const placeOf = (bone) => new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld)
  const directionOf = (bone) => new THREE.Vector3(0, 1, 0).transformDirection(bone.matrixWorld)
  const between = (a, b) => placeOf(b).sub(placeOf(a)).normalize()

  const downwind = new THREE.Vector3(...air.towards).normalize()
  const aside = new THREE.Vector3(0, 1, 0).cross(downwind).normalize()
  const signals = { push: wavesOf(air.push, loop), aside: wavesOf(air.aside, loop), lift: wavesOf(air.lift, loop) }
  const top = placeOf(joint(STEM.at(-1)))
  const joints = new Map()

  /** Lets a joint turn around `axis` (world). `give`: by how many degrees, for each signal at full strength. */
  function turn(bone, axis, give, { rhythm, damping, later = 0 }) {
    if (!joints.has(bone)) joints.set(bone, { bone, rest: bone.quaternion.clone(), turns: [] })
    const arrives = placeOf(bone).sub(top).dot(downwind) / air.speed
    const waves = Array.from({ length: WAVES }, (_, i) => [(TAU * (i + 1)) / loop, 0, 0])
    for (const [name, degrees] of Object.entries(give)) {
      follow(signals[name], { rhythm, damping, later: arrives + later }).forEach(([, c, s], i) => {
        waves[i][1] += degrees * THREE.MathUtils.DEG2RAD * c
        waves[i][2] += degrees * THREE.MathUtils.DEG2RAD * s
      })
    }
    const toBone = bone.getWorldQuaternion(new THREE.Quaternion()).invert()
    joints.get(bone).turns.push({ axis: axis.clone().normalize().applyQuaternion(toBone), waves })
  }

  // The stem leans slowly, more towards the top
  STEM.map(joint).forEach((bone, i, { length }) => {
    const up = directionOf(bone)
    const give = air.give.stem * (0.28 + (0.72 * i) / (length - 1))
    turn(bone, up.clone().cross(downwind), { push: give }, { rhythm: 7.5, damping: 0.4 })
    turn(bone, up.clone().cross(aside), { aside: 0.8 * give }, { rhythm: 6.6, damping: 0.4, later: 0.6 })
  })

  for (const { sheet, chain, edges, rhythm, later } of PETALS) {
    const mesh = flower.getObjectByName(sheet)
    const [root, middle, tip] = chain.map(joint)
    const sides = edges.map(joint)
    const parts = [
      { bone: root, along: between(root, middle), around: [root, middle] },
      { bone: middle, along: between(middle, tip), around: [middle] },
      { bone: tip, along: directionOf(tip), around: [tip, ...sides] }
    ]
    parts.forEach(({ bone, along, around }, level) => {
      const give = air.give.petal[level]
      const spring = { rhythm: rhythm * (1 - 0.05 * level), damping: 0.28, later: 0.55 * level }
      const eddy = { ...spring, later: spring.later + later }
      // The side that looks away from the heart
      const face = facingOf(mesh, around)
      face.addScaledVector(along, -face.dot(along)).normalize()
      if (face.dot(placeOf(bone).sub(top).sub(HEART)) < 0) face.negate()
      // Air bends a petal across its face, and the more the squarer it hits it
      const caught = (wind) => Math.sign(face.dot(wind)) * (0.3 + 0.7 * Math.abs(face.dot(wind)))
      const bend = along.clone().cross(face)
      turn(bone, bend, { push: give * caught(downwind) }, spring)
      turn(bone, bend, { lift: 0.75 * give, aside: 0.4 * give * caught(aside) }, eddy)
      // … and slowly twists it, which is what moves the shine
      turn(bone, along, { aside: 1.08 * give, lift: 0.67 * give }, { ...spring, rhythm: 1.15 * spring.rhythm, later: spring.later + 0.7 + 0.6 * later })
    })
    // The edges curl a little, one after the other
    const spine = between(middle, tip)
    sides.forEach((bone, i) => {
      const give = air.give.edge * (i ? -1 : 1)
      turn(bone, spine, { push: give, lift: 0.82 * give }, { rhythm: 3.4, damping: 0.3, later: 0.8 + 0.9 * i + 0.5 * later })
    })
  }

  const quaternion = new THREE.Quaternion()
  return (t) => {
    for (const { bone, rest, turns } of joints.values()) {
      bone.quaternion.copy(rest)
      for (const { axis, waves } of turns) {
        let angle = 0
        for (const [speed, c, s] of waves) angle += c * Math.cos(speed * t) + s * Math.sin(speed * t)
        bone.quaternion.multiply(quaternion.setFromAxisAngle(axis, angle))
      }
    }
  }
}

/** Which way a petal faces around these joints: the direction in which its points spread the least. */
function facingOf(mesh, bones) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes
  const ids = bones.map((bone) => mesh.skeleton.bones.indexOf(bone))
  const points = []
  const middle = new THREE.Vector3()
  let total = 0
  for (let i = 0; i < skinIndex.count; i += 5) {
    let weight = 0
    for (let k = 0; k < 4; k++) if (ids.includes(skinIndex.getComponent(i, k))) weight += skinWeight.getComponent(i, k)
    if (weight < 0.25) continue
    const point = mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld)
    points.push([point, weight])
    middle.addScaledVector(point, weight)
    total += weight
  }
  middle.divideScalar(total)

  // Power iteration on (trace − covariance): it turns towards the smallest spread
  const m = [0, 0, 0, 0, 0, 0]
  for (const [point, weight] of points) {
    const { x, y, z } = point.sub(middle)
    ;[y * y + z * z, -x * y, -x * z, x * x + z * z, -y * z, x * x + y * y].forEach((v, i) => (m[i] += weight * v))
  }
  const facing = new THREE.Vector3(0.31, 0.83, 0.47)
  for (let i = 0; i < 200; i++) {
    const { x, y, z } = facing
    facing.set(m[0] * x + m[1] * y + m[2] * z, m[1] * x + m[3] * y + m[4] * z, m[2] * x + m[4] * y + m[5] * z).normalize()
  }
  return facing
}
