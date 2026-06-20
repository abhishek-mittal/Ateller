// Tests SpaceLoader's config-fetch and scene-build orchestration against a
// mocked fetch (so no live space-api is required) and a fake ProductLoader
// (so no GLTFLoader/network is required) — exercising the real shape that
// space-api's GET /spaces/:spaceId returns (docs/03-experience/SPACE-SCHEMA.md).

import { describe, it, expect, vi } from "vitest";
import * as THREE from "three";
import { SpaceLoader } from "../SpaceLoader.js";

// Mirrors the live space-api fixture response observed from
// GET /spaces/22222222-2222-2222-2222-222222222222 during manual verification.
const LIVE_FIXTURE_RESPONSE = {
  version: "1",
  meta: {
    brandId: "11111111-1111-1111-1111-111111111111",
    spaceId: "22222222-2222-2222-2222-222222222222",
    slug: "spring-collection",
    name: "Maison Lumière — Spring Collection",
    locale: "en",
    currency: "EUR",
  },
  environment: {
    mood: "evening-boutique",
    bounds: { x: [-5, 5], y: [-2, 2], z: [-5, 5] },
    lights: [],
  },
  products: [
    {
      id: "33333333-3333-3333-3333-333333333333",
      slug: "le-sac-noir",
      name: "Le Sac Noir",
      assetId: "44444444-4444-4444-4444-444444444444",
      placement: { scale: 1.0, position: [0, 0, 0], rotation: [0, 0.785, 0] },
      card: { initial: { name: "Le Sac Noir", material: "Full-grain calfskin" } },
    },
  ],
  navigation: { fovDefault: 60, smoothingFactor: 0.12, smoothingFrames: 8 },
  analytics: { enabled: true, consentRequired: true },
};

function makeFetch(responseBody, ok = true) {
  return vi.fn(async () => ({
    ok,
    status: ok ? 200 : 500,
    json: async () => responseBody,
  }));
}

function makeFakeProductLoader(lodFactory) {
  return {
    load: vi.fn(async (product) => lodFactory(product)),
  };
}

function makeLodFor(product) {
  const lod = new THREE.LOD();
  lod.addLevel(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()), 8);
  lod.userData.productId = product.id;
  return lod;
}

describe("SpaceLoader.fetchConfig", () => {
  it("fetches GET /spaces/{spaceId} and returns the parsed config", async () => {
    const fetchImpl = makeFetch(LIVE_FIXTURE_RESPONSE);
    const loader = new SpaceLoader({ fetchImpl });

    const config = await loader.fetchConfig("22222222-2222-2222-2222-222222222222");

    expect(fetchImpl).toHaveBeenCalledWith("/spaces/22222222-2222-2222-2222-222222222222");
    expect(config.meta.slug).toBe("spring-collection");
  });

  it("throws when space-api responds with a non-ok status", async () => {
    const fetchImpl = makeFetch({}, false);
    const loader = new SpaceLoader({ fetchImpl });

    await expect(loader.fetchConfig("missing-space")).rejects.toThrow(/missing-space/);
  });
});

describe("SpaceLoader.build", () => {
  it("applies the mood preset's background color from environment.mood", async () => {
    const productLoader = makeFakeProductLoader(makeLodFor);
    const loader = new SpaceLoader({ productLoader });
    const scene = new THREE.Scene();

    await loader.build(scene, LIVE_FIXTURE_RESPONSE);

    expect(scene.background.getHex()).toBe(0x0a0a0a); // evening-boutique
  });

  it("loads every product in config.products and adds each LOD to the scene", async () => {
    const productLoader = makeFakeProductLoader(makeLodFor);
    const loader = new SpaceLoader({ productLoader });
    const scene = new THREE.Scene();

    const { products } = await loader.build(scene, LIVE_FIXTURE_RESPONSE);

    expect(productLoader.load).toHaveBeenCalledTimes(1);
    expect(productLoader.load).toHaveBeenCalledWith(LIVE_FIXTURE_RESPONSE.products[0]);
    expect(products).toHaveLength(1);

    let lodInScene = false;
    scene.traverse((obj) => {
      if (obj.isLOD && obj.userData.productId === "33333333-3333-3333-3333-333333333333") {
        lodInScene = true;
      }
    });
    expect(lodInScene).toBe(true);
  });

  it("sets camera bounds on the camera controller from environment.bounds", async () => {
    const productLoader = makeFakeProductLoader(makeLodFor);
    const loader = new SpaceLoader({ productLoader });
    const scene = new THREE.Scene();
    const setBounds = vi.fn();
    const setRaycastTargets = vi.fn();

    await loader.build(scene, LIVE_FIXTURE_RESPONSE, {
      cameraController: { setBounds, setRaycastTargets },
    });

    expect(setBounds).toHaveBeenCalledWith({ x: [-5, 5], y: [-2, 2], z: [-5, 5] });
  });

  it("does not throw when environment is sparse (no fog, no lights, no floor)", async () => {
    const productLoader = makeFakeProductLoader(makeLodFor);
    const loader = new SpaceLoader({ productLoader });
    const scene = new THREE.Scene();

    const sparseConfig = {
      ...LIVE_FIXTURE_RESPONSE,
      environment: { mood: "gallery-white" },
    };

    await expect(loader.build(scene, sparseConfig)).resolves.toBeTruthy();
    expect(scene.fog).toBeNull();
  });

  it("continues loading remaining products when one product fails to load", async () => {
    let callCount = 0;
    const productLoader = {
      load: vi.fn(async (product) => {
        callCount += 1;
        if (callCount === 1) throw new Error("boom");
        return makeLodFor(product);
      }),
    };
    const loader = new SpaceLoader({ productLoader });
    const scene = new THREE.Scene();

    const twoProductConfig = {
      ...LIVE_FIXTURE_RESPONSE,
      products: [
        { ...LIVE_FIXTURE_RESPONSE.products[0], id: "fails" },
        { ...LIVE_FIXTURE_RESPONSE.products[0], id: "succeeds" },
      ],
    };

    const { products } = await loader.build(scene, twoProductConfig);
    expect(products).toHaveLength(1);
    expect(products[0].userData.productId).toBe("succeeds");
  });

  it("applies fog when configured with a density (FogExp2)", async () => {
    const productLoader = makeFakeProductLoader(makeLodFor);
    const loader = new SpaceLoader({ productLoader });
    const scene = new THREE.Scene();

    const configWithFog = {
      ...LIVE_FIXTURE_RESPONSE,
      environment: {
        ...LIVE_FIXTURE_RESPONSE.environment,
        fog: { enabled: true, color: "#0a0a0a", density: 0.02 },
      },
    };

    await loader.build(scene, configWithFog);
    expect(scene.fog).toBeInstanceOf(THREE.FogExp2);
  });

  it("applies custom lights from environment.lights on top of the mood preset", async () => {
    const productLoader = makeFakeProductLoader(makeLodFor);
    const loader = new SpaceLoader({ productLoader });
    const scene = new THREE.Scene();

    const configWithLights = {
      ...LIVE_FIXTURE_RESPONSE,
      environment: {
        ...LIVE_FIXTURE_RESPONSE.environment,
        lights: [{ type: "point", intensity: 0.8, position: [0, 3, 0], color: "#ffeedd" }],
      },
    };

    await loader.build(scene, configWithLights);

    let pointLights = 0;
    scene.traverse((obj) => {
      if (obj.isPointLight) pointLights += 1;
    });
    expect(pointLights).toBe(1);
  });
});
