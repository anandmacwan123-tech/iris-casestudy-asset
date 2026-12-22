import * as THREE from 'three'

/**
 * The two color modes, lifted from the lab's SCENE_PRESETS (src/lab/App.jsx).
 * Dark = the base flower (Figma frame bg #281a25), Light = what the window reveals.
 */
export const LOOKS = {
  dark: {
    glass: {
      thickness: 0.4,
      reflectivity: 0.2,
      roughness: 0.2,
      color: '#fffab7',
      chromaticAberration: 0.13
    },
    rim: { color: '#0036ff', power: 0.5, strength: 0.93 },
    scene: { wash: '#221523', washAmount: 0.99, envBlur: 0.46, envIntensity: 1.01 }
  },
  light: {
    glass: {
      thickness: 0.4,
      reflectivity: 0.2,
      roughness: 0.2,
      color: '#d7ccf5',
      chromaticAberration: 0.13
    },
    rim: { color: '#060541', power: 1.65, strength: 1.47 },
    scene: { wash: '#b4cadb', washAmount: 0.81, envBlur: 0.46, envIntensity: 1.01 }
  }
}

/** Pre-parse colors once so applying a look per frame allocates nothing. */
function compile(look) {
  return {
    ...look,
    glassColor: new THREE.Color(look.glass.color),
    rimColor: new THREE.Color(look.rim.color),
    washColor: new THREE.Color(look.scene.wash)
  }
}

export const COMPILED_LOOKS = {
  dark: compile(LOOKS.dark),
  light: compile(LOOKS.light)
}

/**
 * Write a look onto the live scene: glass materials, Fresnel rims, wash sphere,
 * env blur/intensity. Cheap uniform writes only — no material swaps.
 */
export function applyLook(look, registry, scene) {
  for (const entry of registry.glass.values()) {
    const m = entry.material
    if (m) {
      m.color.copy(look.glassColor)
      m.thickness = look.glass.thickness
      m.roughness = look.glass.roughness
      m.reflectivity = look.glass.reflectivity
      m.chromaticAberration = look.glass.chromaticAberration + registry.spectrum
    }
    const u = entry.rim?.material?.uniforms
    if (u) {
      u.uColor.value.copy(look.rimColor)
      u.uPower.value = look.rim.power
      u.uStrength.value = look.rim.strength
    }
  }
  if (registry.wash) {
    registry.wash.color.copy(look.washColor)
    registry.wash.opacity = look.scene.washAmount
  }
  scene.backgroundBlurriness = look.scene.envBlur
  scene.environmentIntensity = look.scene.envIntensity
}
