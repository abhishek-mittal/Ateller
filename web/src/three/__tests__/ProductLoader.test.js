// Tests ProductLoader's LOD-loading mechanics (presigned URL fetch, GLTF
// load sequencing, THREE.LOD.addLevel calls, metadata attachment) without
// depending on a live asset-service or a real GLB file on disk — per T009
// task spec's guidance to stub/mock the presigned-URL fetch and GLTFLoader
// so the mechanics can be proven structurally without the full pipeline.
//
// A real GLTFLoader is NOT used here: GLTFLoader.load() performs binary GLB
// parsing that depends on browser APIs (fetch + ArrayBuffer + ImageBitmap
// pipelines) not meaningfully exercised by a synthetic fixture in Node.
// Instead we inject a fake `gltfLoader` whose `.load(url, onLoad)` calls
// back with a minimal `{ scene: THREE.Group }`, which is the exact shape
// ProductLoader consumes. This proves ProductLoader's own logic (fetch
// sequencing, LOD assembly, placement, userData, material enforcement) is
// structurally correct; it does not prove GLTFLoader itself parses GLB
// correctly (that's three.js's own test surface, not ours).

import { describe, it, expect, vi } from "vitest";
import * as THREE from "three";
import { ProductLoader, enforcePBRMaterials, LOD_DISTANCES } from "../ProductLoader.js";

function makeFakeGltfLoader(sceneFactory) {
  return {
    load: (url, onLoad) => {
      onLoad({ scene: sceneFactory(url) });
    },
  };
}

function makeFakeFetch(urlsByLod) {
  return vi.fn(async (requestUrl) => {
    const match = requestUrl.match(/\/assets\/([^/]+)\/url\?lod=(\d)/);
    if (!match) {
      return { ok: false, status: 404 };
    }
    const [, assetId, lod] = match;
    const url = urlsByLod[lod];
    if (!url) return { ok: false, status: 404 };
    return {
      ok: true,
      status: 200,
      json: async () => ({ url: `${url}?asset=${assetId}` }),
    };
  });
}

function makeBoxMesh() {
  return new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xff0000 }));
}

describe("ProductLoader.fetchPresignedUrl", () => {
  it("requests GET /assets/{assetId}/url?lod={n} and returns the presigned url", async () => {
    const fetchImpl = makeFakeFetch({ 0: "https://r2.example.com/lod0.glb" });
    const loader = new ProductLoader({ fetchImpl });

    const url = await loader.fetchPresignedUrl("asset-1", 0);

    expect(fetchImpl).toHaveBeenCalledWith("/assets/asset-1/url?lod=0");
    expect(url).toBe("https://r2.example.com/lod0.glb?asset=asset-1");
  });

  it("throws when the response is not ok", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 404 }));
    const loader = new ProductLoader({ fetchImpl });

    await expect(loader.fetchPresignedUrl("asset-1", 0)).rejects.toThrow(/404/);
  });
});

describe("ProductLoader.load — LOD assembly mechanics", () => {
  it("builds a THREE.LOD with LOD0 added at distance 8 immediately, and resolves before LOD1/LOD2 are fetched", async () => {
    const fetchImpl = makeFakeFetch({
      0: "https://cdn/lod0.glb",
      1: "https://cdn/lod1.glb",
      2: "https://cdn/lod2.glb",
    });
    const gltfLoader = makeFakeGltfLoader(() => {
      const group = new THREE.Group();
      group.add(makeBoxMesh());
      return group;
    });
    const loader = new ProductLoader({ fetchImpl, gltfLoader });

    const product = {
      id: "product-1",
      assetId: "asset-1",
      placement: { position: [1, 2, 3], rotation: [0, 0.5, 0], scale: 2 },
      card: { initial: { name: "Test" } },
    };

    const lod = await loader.load(product);

    expect(lod.isLOD).toBe(true);
    // Only LOD0 has been fetched/added by the time `load()` resolves —
    // LOD1/LOD2 fetches are fired-and-forgotten afterward (never loaded at
    // scene init).
    expect(lod.levels).toHaveLength(1);
    expect(lod.levels[0].distance).toBe(LOD_DISTANCES.lod0);

    expect(lod.position.toArray()).toEqual([1, 2, 3]);
    expect(lod.rotation.toArray().slice(0, 3)).toEqual([0, 0.5, 0]);
    expect(lod.scale.toArray()).toEqual([2, 2, 2]);

    expect(lod.userData.productId).toBe("product-1");
    expect(lod.userData.cardConfig).toEqual({ initial: { name: "Test" } });
    expect(lod.userData.assetId).toBe("asset-1");
  });

  it("adds LOD1 and LOD2 asynchronously after LOD0, at distances 3 and 0 respectively", async () => {
    const fetchImpl = makeFakeFetch({
      0: "https://cdn/lod0.glb",
      1: "https://cdn/lod1.glb",
      2: "https://cdn/lod2.glb",
    });
    const gltfLoader = makeFakeGltfLoader(() => {
      const group = new THREE.Group();
      group.add(makeBoxMesh());
      return group;
    });
    const loader = new ProductLoader({ fetchImpl, gltfLoader });

    const lod = await loader.load({ id: "p1", assetId: "a1", placement: {} });
    expect(lod.levels).toHaveLength(1); // LOD2 never loaded at scene init

    // `load()` already kicked off LOD1/LOD2 loading in the background
    // (fire-and-forget) — wait for those microtasks to settle rather than
    // invoking the loader a second time (which would double-add levels).
    await vi.waitUntil(() => lod.levels.length === 3);

    const distances = lod.levels.map((l) => l.distance).sort((a, b) => a - b);
    expect(distances).toEqual([LOD_DISTANCES.lod2, LOD_DISTANCES.lod1, LOD_DISTANCES.lod0].sort((a, b) => a - b));
    expect(lod.levels).toHaveLength(3);
  });

  it("never blocks LOD0 resolution on LOD1/LOD2 availability (LOD0 loads even if higher levels later fail)", async () => {
    const fetchImpl = vi.fn(async (requestUrl) => {
      if (requestUrl.includes("lod=0")) {
        return { ok: true, json: async () => ({ url: "https://cdn/lod0.glb" }) };
      }
      return { ok: false, status: 500 };
    });
    const gltfLoader = makeFakeGltfLoader(() => {
      const group = new THREE.Group();
      group.add(makeBoxMesh());
      return group;
    });
    const loader = new ProductLoader({ fetchImpl, gltfLoader });

    const lod = await loader.load({ id: "p1", assetId: "a1", placement: {} });
    expect(lod.levels).toHaveLength(1);

    // `load()` already fired the background LOD1/LOD2 fetch, which will
    // reject — ProductLoader.load() itself catches that rejection (it must
    // never throw unhandled), so by the time the microtask queue drains,
    // LOD0 should remain the only level present.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(lod.levels).toHaveLength(1);
  });
});

describe("enforcePBRMaterials", () => {
  it("upgrades MeshBasicMaterial to MeshStandardMaterial", () => {
    const mesh = makeBoxMesh();
    expect(mesh.material.isMeshBasicMaterial).toBe(true);

    enforcePBRMaterials(mesh);

    expect(mesh.material.isMeshStandardMaterial).toBe(true);
    expect(mesh.material.isMeshBasicMaterial).toBeUndefined();
  });

  it("leaves an existing MeshStandardMaterial untouched", () => {
    const material = new THREE.MeshStandardMaterial({ color: 0x00ff00 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);

    enforcePBRMaterials(mesh);

    expect(mesh.material).toBe(material);
  });

  it("enables shadows on every mesh it processes", () => {
    const mesh = makeBoxMesh();
    enforcePBRMaterials(mesh);
    expect(mesh.castShadow).toBe(true);
    expect(mesh.receiveShadow).toBe(true);
  });

  it("preserves base color when upgrading materials", () => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0x123456 })
    );
    enforcePBRMaterials(mesh);
    expect(mesh.material.color.getHex()).toBe(0x123456);
  });
});
