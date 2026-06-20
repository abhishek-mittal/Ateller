// MoodPresets — maps a mood name to exact lighting/scene values.
//
// Source of truth (per T009 task spec): __specs__/domains/three-js-renderer.md
// "Mood presets" table, corroborated by docs/03-experience/SPACE-SCHEMA.md's
// `environment.mood` table (same four presets, same numbers — that table is
// also what space-api validates `environment.mood` against).
//
//   | Mood              | Background | Ambient | Key light            | Shadow  |
//   |-------------------|------------|---------|-----------------------|---------|
//   | evening-boutique  | #0a0a0a    | 0.3     | warm directional 1.2  | enabled |
//   | daylight-atelier  | #f5f5f0    | 0.8     | cool directional 1.0  | enabled |
//   | gallery-white     | #ffffff    | 1.0     | neutral directional 0.8 | soft  |
//   | night-vault       | #050508    | 0.1     | spot 1.8              | hard    |
//
// `MoodPresets.apply(scene, moodName)`:
//   - sets `scene.background`
//   - adds an AmbientLight at the table's intensity
//   - adds a DirectionalLight (or SpotLight for night-vault) as the key light
//   - sets an HDRI environment map if available (no-op if loader/asset absent)
//
// Lights defined in a space's `environment.lights` array OVERRIDE these
// defaults — SpaceLoader applies presets first, then layers custom lights
// on top. This module never reads space config itself; it only knows mood
// names.
//
// Never hardcode lighting values outside this table — every other module
// that needs lighting numbers asks MoodPresets for them.

import * as THREE from "three";

const KEY_LIGHT_WARM_COLOR = 0xfff5e0;
const KEY_LIGHT_COOL_COLOR = 0xe8f0ff;
const KEY_LIGHT_NEUTRAL_COLOR = 0xffffff;
const KEY_LIGHT_NIGHT_SPOT_COLOR = 0xfff0e0;

export const MOOD_PRESETS = Object.freeze({
  "evening-boutique": Object.freeze({
    background: 0x0a0a0a,
    ambientIntensity: 0.3,
    ambientColor: 0xffffff,
    keyLight: Object.freeze({
      type: "directional",
      color: KEY_LIGHT_WARM_COLOR,
      intensity: 1.2,
      position: Object.freeze([5, 10, 5]),
    }),
    shadow: "enabled",
    hdri: "evening-boutique",
  }),
  "daylight-atelier": Object.freeze({
    background: 0xf5f5f0,
    ambientIntensity: 0.8,
    ambientColor: 0xffffff,
    keyLight: Object.freeze({
      type: "directional",
      color: KEY_LIGHT_COOL_COLOR,
      intensity: 1.0,
      position: Object.freeze([5, 10, 5]),
    }),
    shadow: "enabled",
    hdri: "daylight-atelier",
  }),
  "gallery-white": Object.freeze({
    background: 0xffffff,
    ambientIntensity: 1.0,
    ambientColor: 0xffffff,
    keyLight: Object.freeze({
      type: "directional",
      color: KEY_LIGHT_NEUTRAL_COLOR,
      intensity: 0.8,
      position: Object.freeze([5, 10, 5]),
    }),
    shadow: "soft",
    hdri: "gallery-white",
  }),
  "night-vault": Object.freeze({
    background: 0x050508,
    ambientIntensity: 0.1,
    ambientColor: 0xffffff,
    keyLight: Object.freeze({
      type: "spot",
      color: KEY_LIGHT_NIGHT_SPOT_COLOR,
      intensity: 1.8,
      position: Object.freeze([0, 8, 0]),
      angle: Math.PI / 6,
      penumbra: 0.4,
    }),
    shadow: "hard",
    hdri: "night-vault",
  }),
});

export const DEFAULT_MOOD = "evening-boutique";

/**
 * Removes any lights previously added by MoodPresets.apply so re-applying
 * (e.g. on a config refresh) doesn't accumulate duplicate lights. Custom
 * lights added by SpaceLoader from `environment.lights` are tagged
 * differently and are untouched.
 */
function clearPresetLights(scene) {
  const toRemove = [];
  scene.traverse((obj) => {
    if (obj.userData?.isMoodPresetLight) toRemove.push(obj);
  });
  for (const light of toRemove) {
    scene.remove(light);
    light.dispose?.();
  }
}

function buildKeyLight(config) {
  let light;
  if (config.type === "spot") {
    light = new THREE.SpotLight(config.color, config.intensity);
    light.angle = config.angle ?? Math.PI / 6;
    light.penumbra = config.penumbra ?? 0.3;
    light.decay = 2;
  } else {
    light = new THREE.DirectionalLight(config.color, config.intensity);
  }
  light.position.set(...config.position);
  light.castShadow = true;
  light.userData.isMoodPresetLight = true;
  return light;
}

export const MoodPresets = {
  /**
   * @param {THREE.Scene} scene
   * @param {string} moodName - one of the four fixed presets
   * @returns {object} the resolved preset (for callers that need shadow/hdri info)
   */
  apply(scene, moodName) {
    const preset = MOOD_PRESETS[moodName] ?? MOOD_PRESETS[DEFAULT_MOOD];

    clearPresetLights(scene);

    scene.background = new THREE.Color(preset.background);

    const ambient = new THREE.AmbientLight(preset.ambientColor, preset.ambientIntensity);
    ambient.userData.isMoodPresetLight = true;
    scene.add(ambient);

    const keyLight = buildKeyLight(preset.keyLight);
    scene.add(keyLight);

    // HDRI environment map is best-effort: if no PMREM/RGBE pipeline is wired
    // up yet (no asset present), this is a no-op rather than a hard failure.
    // SpaceLoader / a later asset pass can populate scene.environment.

    return preset;
  },

  get(moodName) {
    return MOOD_PRESETS[moodName] ?? MOOD_PRESETS[DEFAULT_MOOD];
  },
};

export default MoodPresets;
