import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { MoodPresets, MOOD_PRESETS, DEFAULT_MOOD } from "../MoodPresets.js";

describe("MoodPresets value table", () => {
  it("matches the exact evening-boutique values from the domain spec table", () => {
    const preset = MOOD_PRESETS["evening-boutique"];
    expect(preset.background).toBe(0x0a0a0a);
    expect(preset.ambientIntensity).toBe(0.3);
    expect(preset.keyLight.type).toBe("directional");
    expect(preset.keyLight.intensity).toBe(1.2);
    expect(preset.shadow).toBe("enabled");
  });

  it("matches the exact daylight-atelier values from the domain spec table", () => {
    const preset = MOOD_PRESETS["daylight-atelier"];
    expect(preset.background).toBe(0xf5f5f0);
    expect(preset.ambientIntensity).toBe(0.8);
    expect(preset.keyLight.type).toBe("directional");
    expect(preset.keyLight.intensity).toBe(1.0);
    expect(preset.shadow).toBe("enabled");
  });

  it("matches the exact gallery-white values from the domain spec table", () => {
    const preset = MOOD_PRESETS["gallery-white"];
    expect(preset.background).toBe(0xffffff);
    expect(preset.ambientIntensity).toBe(1.0);
    expect(preset.keyLight.type).toBe("directional");
    expect(preset.keyLight.intensity).toBe(0.8);
    expect(preset.shadow).toBe("soft");
  });

  it("matches the exact night-vault values from the domain spec table", () => {
    const preset = MOOD_PRESETS["night-vault"];
    expect(preset.background).toBe(0x050508);
    expect(preset.ambientIntensity).toBe(0.1);
    expect(preset.keyLight.type).toBe("spot");
    expect(preset.keyLight.intensity).toBe(1.8);
    expect(preset.shadow).toBe("hard");
  });

  it("falls back to evening-boutique for an unknown mood", () => {
    expect(MoodPresets.get("not-a-real-mood")).toBe(MOOD_PRESETS[DEFAULT_MOOD]);
  });
});

describe("MoodPresets.apply", () => {
  it("sets scene.background to the preset color", () => {
    const scene = new THREE.Scene();
    MoodPresets.apply(scene, "gallery-white");
    expect(scene.background.getHex()).toBe(0xffffff);
  });

  it("adds exactly one AmbientLight at the preset intensity", () => {
    const scene = new THREE.Scene();
    MoodPresets.apply(scene, "daylight-atelier");

    const ambientLights = [];
    scene.traverse((obj) => {
      if (obj.isAmbientLight) ambientLights.push(obj);
    });

    expect(ambientLights).toHaveLength(1);
    expect(ambientLights[0].intensity).toBeCloseTo(0.8, 10);
  });

  it("adds a DirectionalLight as key light for evening-boutique", () => {
    const scene = new THREE.Scene();
    MoodPresets.apply(scene, "evening-boutique");

    const directionalLights = [];
    scene.traverse((obj) => {
      if (obj.isDirectionalLight) directionalLights.push(obj);
    });

    expect(directionalLights).toHaveLength(1);
    expect(directionalLights[0].intensity).toBeCloseTo(1.2, 10);
    expect(directionalLights[0].castShadow).toBe(true);
  });

  it("adds a SpotLight as key light for night-vault", () => {
    const scene = new THREE.Scene();
    MoodPresets.apply(scene, "night-vault");

    const spotLights = [];
    scene.traverse((obj) => {
      if (obj.isSpotLight) spotLights.push(obj);
    });

    expect(spotLights).toHaveLength(1);
    expect(spotLights[0].intensity).toBeCloseTo(1.8, 10);
  });

  it("removes previously-applied preset lights when re-applying a different mood", () => {
    const scene = new THREE.Scene();
    MoodPresets.apply(scene, "evening-boutique");
    MoodPresets.apply(scene, "gallery-white");

    let lightCount = 0;
    scene.traverse((obj) => {
      if (obj.isLight) lightCount += 1;
    });

    // Exactly one ambient + one key light should remain, not four.
    expect(lightCount).toBe(2);
  });

  it("falls back to the default mood when given an unrecognised name", () => {
    const scene = new THREE.Scene();
    MoodPresets.apply(scene, "unknown-mood-xyz");
    expect(scene.background.getHex()).toBe(MOOD_PRESETS[DEFAULT_MOOD].background);
  });
});
