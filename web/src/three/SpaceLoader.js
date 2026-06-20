// SpaceLoader — fetches a space config from space-api and builds the scene
// from it, per T009 task spec:
//
//   1. Fetch space config from GET /spaces/{spaceId} (via space-api)
//   2. Call MoodPresets.apply(scene, config.environment.mood)
//   3. Apply any custom lights from config.environment.lights
//   4. Set camera bounds from config.environment.bounds
//   5. Set fog if configured
//   6. For each product in config.products: call ProductLoader.load(product)
//
// Response shape is docs/03-experience/SPACE-SCHEMA.md's top-level shape:
//   { version, meta, environment, products, navigation, analytics }
// space-api's actual handler (internal/handler/space_handler.go) returns
// this shape directly from GET /spaces/:spaceId — no extra envelope.
//
// All `environment.*` fields are optional in practice (space-api omits keys
// that were never set on the space row), so every step below degrades
// gracefully rather than throwing on a sparse config.

import * as THREE from "three";
import { MoodPresets } from "./MoodPresets.js";

function buildCustomLight(lightConfig) {
  const color = lightConfig.color ?? "#ffffff";
  const intensity = lightConfig.intensity ?? 1;
  let light;

  switch (lightConfig.type) {
    case "point":
      light = new THREE.PointLight(color, intensity, lightConfig.distance ?? 0, lightConfig.decay ?? 2);
      break;
    case "spot":
      light = new THREE.SpotLight(color, intensity, lightConfig.distance ?? 0, lightConfig.angle ?? Math.PI / 6, lightConfig.penumbra ?? 0, lightConfig.decay ?? 2);
      break;
    case "directional":
    default:
      light = new THREE.DirectionalLight(color, intensity);
      break;
  }

  const [x, y, z] = lightConfig.position ?? [0, 5, 0];
  light.position.set(x, y, z);

  if (lightConfig.castShadow && (light.isDirectionalLight || light.isSpotLight)) {
    light.castShadow = true;
  }

  light.userData.isCustomSpaceLight = true;
  return light;
}

function applyCustomLights(scene, lights) {
  if (!Array.isArray(lights)) return;
  for (const lightConfig of lights) {
    scene.add(buildCustomLight(lightConfig));
  }
}

function applyFog(scene, fogConfig) {
  if (!fogConfig || fogConfig.enabled === false) {
    scene.fog = null;
    return;
  }
  const color = fogConfig.color ?? "#000000";
  if (fogConfig.density != null) {
    scene.fog = new THREE.FogExp2(color, fogConfig.density);
  } else {
    scene.fog = new THREE.Fog(color, fogConfig.near ?? 10, fogConfig.far ?? 30);
  }
}

function applyFloor(scene, floorConfig) {
  if (!floorConfig || floorConfig.enabled === false) return null;

  const geometry = new THREE.PlaneGeometry(100, 100);
  const material = new THREE.MeshStandardMaterial({
    color: floorConfig.color ?? "#1a1a1a",
    roughness: 1 - (floorConfig.reflectivity ?? 0.15),
    metalness: floorConfig.reflectivity ?? 0.15,
  });
  const floor = new THREE.Mesh(geometry, material);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.userData.isSpaceFloor = true;
  scene.add(floor);
  return floor;
}

export class SpaceLoader {
  /**
   * @param {{fetchImpl?: typeof fetch, productLoader?: import('./ProductLoader.js').ProductLoader}} [deps]
   */
  constructor(deps = {}) {
    // Bind to `window`/`globalThis` so the native fetch's receiver isn't
    // lost when called as `this._fetch(...)` below — calling the bare
    // function reference with `this` bound to the SpaceLoader instance
    // throws "TypeError: Illegal invocation" in real browsers.
    this._fetch =
      deps.fetchImpl ?? (typeof fetch !== "undefined" ? fetch.bind(globalThis) : null);
    this._productLoader = deps.productLoader ?? null;
  }

  /**
   * @param {string} spaceId
   * @returns {Promise<object>} the raw space config response
   */
  async fetchConfig(spaceId) {
    if (!this._fetch) throw new Error("SpaceLoader: no fetch implementation available");

    const response = await this._fetch(`/spaces/${spaceId}`);
    if (!response.ok) {
      throw new Error(`SpaceLoader: failed to fetch space ${spaceId} (status ${response.status})`);
    }
    return response.json();
  }

  /**
   * Builds the scene from an already-fetched config. Exposed separately
   * from `load` so SceneManager (or tests) can drive the fetch and build
   * steps independently.
   *
   * @param {THREE.Scene} scene
   * @param {object} config - space config response (SPACE-SCHEMA shape)
   * @param {{cameraController?: import('./CameraController.js').CameraController}} [opts]
   * @returns {Promise<{products: THREE.LOD[], preset: object}>}
   */
  async build(scene, config, opts = {}) {
    const environment = config.environment ?? {};

    const preset = MoodPresets.apply(scene, environment.mood);
    applyCustomLights(scene, environment.lights);
    applyFog(scene, environment.fog);
    applyFloor(scene, environment.floor);

    if (opts.cameraController && environment.bounds) {
      opts.cameraController.setBounds(environment.bounds);
    }

    const products = [];
    const productConfigs = Array.isArray(config.products) ? config.products : [];

    if (this._productLoader) {
      for (const productConfig of productConfigs) {
        try {
          const lod = await this._productLoader.load(productConfig);
          scene.add(lod);
          products.push(lod);
        } catch (err) {
          // A single broken product must never take down the whole space.
          // eslint-disable-next-line no-console
          console.warn(
            JSON.stringify({
              level: "warn",
              module: "three.SpaceLoader",
              message: "failed to load product",
              productId: productConfig?.id,
              assetId: productConfig?.assetId,
              error: err?.message ?? String(err),
            })
          );
        }
      }
    }

    if (opts.cameraController) {
      opts.cameraController.setRaycastTargets(products);
    }

    return { products, preset, config };
  }

  /**
   * Fetches the config and builds the scene in one call.
   * @param {THREE.Scene} scene
   * @param {string} spaceId
   * @param {object} [opts] - see `build`
   */
  async load(scene, spaceId, opts = {}) {
    const config = await this.fetchConfig(spaceId);
    return this.build(scene, config, opts);
  }
}

export default SpaceLoader;
