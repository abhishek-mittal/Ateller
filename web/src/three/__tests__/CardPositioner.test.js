import { describe, it, expect, beforeEach } from "vitest";
import * as THREE from "three";
import { CardPositioner } from "../CardPositioner.js";

describe("CardPositioner.project (pure projection math)", () => {
  it("projects a world position directly in front of the camera to the screen center", () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const worldPos = new THREE.Vector3(0, 0, 0);
    const { x, y } = CardPositioner.project(worldPos, camera, 1920, 1080);

    expect(x).toBeCloseTo(960, 0);
    expect(y).toBeCloseTo(540, 0);
  });

  it("matches the exact formula from the task spec for an off-center point", () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const worldPos = new THREE.Vector3(1, 0.5, 0);

    // Reproduce the exact formula independently to verify CardPositioner
    // doesn't deviate from the task spec's defined math.
    const screenPos = worldPos.clone().project(camera);
    const expectedX = (screenPos.x * 0.5 + 0.5) * 1920;
    const expectedY = (-screenPos.y * 0.5 + 0.5) * 1080;

    const { x, y } = CardPositioner.project(worldPos, camera, 1920, 1080);
    expect(x).toBeCloseTo(expectedX, 6);
    expect(y).toBeCloseTo(expectedY, 6);
  });

  it("places a point above world origin higher on screen (smaller y in pixel space)", () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const center = CardPositioner.project(new THREE.Vector3(0, 0, 0), camera, 1920, 1080);
    const higher = CardPositioner.project(new THREE.Vector3(0, 1, 0), camera, 1920, 1080);

    expect(higher.y).toBeLessThan(center.y);
  });

  it("does not mutate the original world position vector (clones before projecting)", () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const worldPos = new THREE.Vector3(1, 2, 3);
    const before = worldPos.clone();
    CardPositioner.project(worldPos, camera, 1920, 1080);

    expect(worldPos.equals(before)).toBe(true);
  });
});

describe("CardPositioner tracking", () => {
  let positioner;

  beforeEach(() => {
    positioner = new CardPositioner();
  });

  it("tracks and untracks products", () => {
    const worldPos = new THREE.Vector3(0, 0, 0);
    const el = { style: {} };

    positioner.track("product-1", worldPos, el);
    expect(positioner.isTracking("product-1")).toBe(true);

    positioner.untrack("product-1");
    expect(positioner.isTracking("product-1")).toBe(false);
  });

  it("updates the tracked element's transform on update()", () => {
    const originalWindow = globalThis.window;
    globalThis.window = { innerWidth: 1920, innerHeight: 1080 };

    try {
      const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
      camera.position.set(0, 0, 5);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();

      const el = { style: {} };
      positioner.track("product-1", new THREE.Vector3(0, 0, 0), el);
      positioner.update(camera);

      expect(el.style.transform).toMatch(/^translate\(-?\d+(\.\d+)?px, -?\d+(\.\d+)?px\)$/);
    } finally {
      globalThis.window = originalWindow;
    }
  });

  it("untrackAll clears every tracked product", () => {
    positioner.track("a", new THREE.Vector3(), { style: {} });
    positioner.track("b", new THREE.Vector3(), { style: {} });
    positioner.untrackAll();

    expect(positioner.isTracking("a")).toBe(false);
    expect(positioner.isTracking("b")).toBe(false);
  });
});
