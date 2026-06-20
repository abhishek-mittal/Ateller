// ProductLoader — fetches a product's GLB asset(s) from asset-service and
// builds a THREE.LOD object, per T009 task spec:
//
//   1. Fetch presigned LOD0 URL: GET /assets/{assetId}/url?lod=0
//   2. Load GLB with THREE.GLTFLoader
//   3. Create THREE.LOD with the mesh, add to scene at placement.position
//      with placement.rotation and placement.scale
//   4. Attach lod.userData.productId / lod.userData.cardConfig
//   5. Fetch LOD1 and LOD2 asynchronously after LOD0 is placed, add
//      additional levels to the LOD object
//
// LOD distance thresholds (per __specs__/domains/three-js-renderer.md
// "LOD loading strategy" — same numbers as the task spec):
//   lod.addLevel(lod2Mesh, 0)   // < 3 units: closest, full quality
//   lod.addLevel(lod1Mesh, 3)   // 3-8 units: mid range
//   lod.addLevel(lod0Mesh, 8)   // > 8 units: distant, fastest
//
// LOD2 is NEVER loaded at scene init — only LOD0 is fetched eagerly here;
// LOD1/LOD2 are fetched asynchronously afterward (this satisfies "never
// load lod2 on scene initialisation" without requiring proximity-driven
// triggering to live in this module — SceneManager's render loop can later
// drive proximity-based *visibility* swaps via the LOD object's own
// distance-based level selection, which three.js's LOD.update() handles
// automatically once all levels are registered).
//
// Materials: GLTFLoader yields whatever materials the GLB authored. Per the
// non-negotiable, products must use MeshStandardMaterial (PBR) — this loader
// never replaces materials with MeshBasicMaterial, and will coerce any
// MeshBasicMaterial found in a loaded GLB up to MeshStandardMaterial so a
// malformed asset can't violate the renderer's lighting model.

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export const LOD_DISTANCES = Object.freeze({
  lod2: 0, // closest — full quality
  lod1: 3, // mid range
  lod0: 8, // distant
});

/**
 * Walks a loaded GLTF scene and ensures every mesh uses a PBR material.
 * Never silently downgrades — only ever upgrades MeshBasicMaterial /
 * MeshLambertMaterial to MeshStandardMaterial, preserving color/map.
 */
export function enforcePBRMaterials(object3d) {
  object3d.traverse((node) => {
    if (!node.isMesh) return;

    const materials = Array.isArray(node.material) ? node.material : [node.material];
    const upgraded = materials.map((material) => {
      if (!material) return material;
      if (material.isMeshStandardMaterial || material.isMeshPhysicalMaterial) {
        return material;
      }
      // Coerce non-PBR materials (MeshBasicMaterial, MeshLambertMaterial,
      // etc.) up to MeshStandardMaterial so the product still responds to
      // scene lighting per the renderer's non-negotiable.
      return new THREE.MeshStandardMaterial({
        color: material.color ?? new THREE.Color(0xffffff),
        map: material.map ?? null,
        transparent: material.transparent ?? false,
        opacity: material.opacity ?? 1,
      });
    });

    node.material = Array.isArray(node.material) ? upgraded : upgraded[0];
    node.castShadow = true;
    node.receiveShadow = true;
  });
  return object3d;
}

function applyPlacement(object3d, placement = {}) {
  const [px, py, pz] = placement.position ?? [0, 0, 0];
  object3d.position.set(px, py, pz);

  const [rx, ry, rz] = placement.rotation ?? [0, 0, 0];
  object3d.rotation.set(rx, ry, rz);

  const scale = placement.scale ?? 1.0;
  object3d.scale.set(scale, scale, scale);
}

export class ProductLoader {
  /**
   * @param {{fetchImpl?: typeof fetch, gltfLoader?: GLTFLoader}} [deps]
   */
  constructor(deps = {}) {
    // See SpaceLoader.js's constructor comment: must bind to a receiver or
    // calling `this._fetch(...)` throws "Illegal invocation" in browsers.
    this._fetch =
      deps.fetchImpl ?? (typeof fetch !== "undefined" ? fetch.bind(globalThis) : null);
    this._gltfLoader = deps.gltfLoader ?? new GLTFLoader();
  }

  /**
   * Fetches the presigned URL for a given asset/LOD level from asset-service.
   * @param {string} assetId
   * @param {number} lod - 0, 1, or 2
   * @returns {Promise<string>} the presigned URL
   */
  async fetchPresignedUrl(assetId, lod) {
    if (!this._fetch) throw new Error("ProductLoader: no fetch implementation available");

    const response = await this._fetch(`/assets/${assetId}/url?lod=${lod}`);
    if (!response.ok) {
      throw new Error(`ProductLoader: failed to fetch presigned URL for asset ${assetId} lod${lod} (status ${response.status})`);
    }
    const body = await response.json();
    const url = body?.url ?? body?.presignedUrl;
    if (!url) {
      throw new Error(`ProductLoader: presigned URL response for asset ${assetId} lod${lod} did not contain a url`);
    }
    return url;
  }

  /**
   * Loads a single GLB from a URL via THREE.GLTFLoader, returning the root
   * scene object with PBR materials enforced.
   * @param {string} url
   * @returns {Promise<THREE.Object3D>}
   */
  async loadGLB(url) {
    const gltf = await new Promise((resolve, reject) => {
      this._gltfLoader.load(url, resolve, undefined, reject);
    });
    return enforcePBRMaterials(gltf.scene);
  }

  /**
   * Loads a product: fetches LOD0, builds the THREE.LOD object, places it,
   * attaches metadata, and kicks off LOD1/LOD2 loading in the background.
   *
   * @param {object} product - a `products[n]` entry from the space config
   *   (id, slug, assetId, placement, card, interaction)
   * @returns {Promise<THREE.LOD>} resolves once LOD0 is loaded and placed —
   *   callers should add the returned object to the scene immediately and
   *   not wait for LOD1/LOD2.
   */
  async load(product) {
    const { id, assetId, placement, card, interaction } = product;

    const lod0Url = await this.fetchPresignedUrl(assetId, 0);
    const lod0Mesh = await this.loadGLB(lod0Url);

    const lod = new THREE.LOD();
    lod.addLevel(lod0Mesh, LOD_DISTANCES.lod0);

    applyPlacement(lod, placement);

    lod.userData.productId = id;
    lod.userData.cardConfig = card ?? null;
    lod.userData.interaction = interaction ?? null;
    lod.userData.assetId = assetId;

    // Fire-and-forget: LOD1/LOD2 load asynchronously after LOD0 is placed.
    // Never load LOD2 at scene init synchronously with LOD0 — this happens
    // strictly after the LOD0 promise above has already resolved.
    this._loadHigherLevels(lod, assetId).catch((err) => {
      // A failed higher-LOD fetch must never break the (already-visible)
      // LOD0 product — log and move on.
      // eslint-disable-next-line no-console
      console.warn(
        JSON.stringify({
          level: "warn",
          module: "three.ProductLoader",
          message: "failed to load higher LOD levels",
          productId: id,
          assetId,
          error: err?.message ?? String(err),
        })
      );
    });

    return lod;
  }

  async _loadHigherLevels(lod, assetId) {
    const lod1Url = await this.fetchPresignedUrl(assetId, 1);
    const lod1Mesh = await this.loadGLB(lod1Url);
    lod.addLevel(lod1Mesh, LOD_DISTANCES.lod1);

    const lod2Url = await this.fetchPresignedUrl(assetId, 2);
    const lod2Mesh = await this.loadGLB(lod2Url);
    lod.addLevel(lod2Mesh, LOD_DISTANCES.lod2);
  }
}

export default ProductLoader;
