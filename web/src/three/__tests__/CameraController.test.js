import { describe, it, expect, vi } from "vitest";
import * as THREE from "three";
import { CameraController, boundaryDampingMultiplier, easeOutQuad } from "../CameraController.js";

function makeCamera() {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(0, 1.6, 4);
  return camera;
}

describe("easeOutQuad", () => {
  it("starts at 0 and ends at 1", () => {
    expect(easeOutQuad(0)).toBeCloseTo(0, 10);
    expect(easeOutQuad(1)).toBeCloseTo(1, 10);
  });

  it("decelerates: the rate of change slows as t approaches 1", () => {
    const earlyDelta = easeOutQuad(0.2) - easeOutQuad(0.1);
    const lateDelta = easeOutQuad(0.9) - easeOutQuad(0.8);
    expect(lateDelta).toBeLessThan(earlyDelta);
  });

  it("clamps outside [0, 1]", () => {
    expect(easeOutQuad(-1)).toBeCloseTo(0, 10);
    expect(easeOutQuad(2)).toBeCloseTo(1, 10);
  });
});

describe("boundaryDampingMultiplier", () => {
  const bound = [-10, 10]; // center 0, halfRange 10

  it("applies no damping when well within bounds (below 80% threshold)", () => {
    // position 0 -> 50% to edge after a small delta, still under 80%
    const multiplier = boundaryDampingMultiplier(0, 1, bound);
    expect(multiplier).toBe(1);
  });

  it("applies no damping moving back toward center even near the edge", () => {
    // position near +max edge, delta moving toward center (negative)
    const multiplier = boundaryDampingMultiplier(9.5, -1, bound);
    expect(multiplier).toBe(1);
  });

  it("damps movement once within 20% of the max bound (80% threshold)", () => {
    // position at exactly 85% of the way to +10 = 8.5
    const multiplier = boundaryDampingMultiplier(8.5, 1, bound);
    expect(multiplier).toBeGreaterThan(0);
    expect(multiplier).toBeLessThan(1);
  });

  it("approaches zero damping as position approaches the hard edge", () => {
    const nearEdgeMultiplier = boundaryDampingMultiplier(9.9, 1, bound);
    const midZoneMultiplier = boundaryDampingMultiplier(8.5, 1, bound);
    expect(nearEdgeMultiplier).toBeLessThan(midZoneMultiplier);
  });

  it("never allows the damped delta to push position past the hard bound", () => {
    const position = 9.9;
    const delta = 5; // a huge outward delta
    const multiplier = boundaryDampingMultiplier(position, delta, bound);
    const result = position + delta * multiplier;
    expect(result).toBeLessThanOrEqual(10 + 1e-9);
  });

  it("mirrors the same behavior on the negative (min) edge", () => {
    const multiplier = boundaryDampingMultiplier(-8.5, -1, bound);
    expect(multiplier).toBeGreaterThan(0);
    expect(multiplier).toBeLessThan(1);
  });
});

describe("CameraController pan", () => {
  it("moves target.x and target.y by deltaX/deltaY scaled by panSpeed", () => {
    const camera = makeCamera();
    const controller = new CameraController(camera, { panSpeed: 2, gestureSensitivity: 1 });
    controller.setBounds({ x: [-100, 100], y: [-100, 100], z: [-100, 100] });

    controller._onPan({ deltaX: 1, deltaY: -1 });

    expect(controller.target.x).toBeCloseTo(2, 10);
    expect(controller.target.y).toBeCloseTo(-2, 10);
  });

  it("clamps target to bounds and never exceeds the hard limit", () => {
    const camera = makeCamera();
    const controller = new CameraController(camera, { panSpeed: 1 });
    controller.setBounds({ x: [-5, 5], y: [-2, 2], z: [-5, 5] });

    for (let i = 0; i < 50; i++) {
      controller._onPan({ deltaX: 10, deltaY: 10 });
    }

    expect(controller.target.x).toBeLessThanOrEqual(5);
    expect(controller.target.y).toBeLessThanOrEqual(2);
  });

  it("decelerates pan speed as the target nears the bound (soft resistance)", () => {
    const camera = makeCamera();
    const controller = new CameraController(camera, { panSpeed: 1 });
    controller.setBounds({ x: [-10, 10], y: [-10, 10], z: [-10, 10] });

    controller.target.x = 0;
    controller._onPan({ deltaX: 1, deltaY: 0 });
    const deltaFarFromBound = controller.target.x - 0;

    controller.target.x = 8.5; // inside the 80% soft-resistance zone
    const before = controller.target.x;
    controller._onPan({ deltaX: 1, deltaY: 0 });
    const deltaNearBound = controller.target.x - before;

    expect(deltaNearBound).toBeLessThan(deltaFarFromBound);
  });
});

describe("CameraController zoom", () => {
  it("decreases fov on zoom in and increases on zoom out", () => {
    const camera = makeCamera();
    const controller = new CameraController(camera, { fovDefault: 60, fovMin: 30, fovMax: 90, zoomSpeed: 1 });

    controller._onZoom({ direction: "in", magnitude: 5 });
    expect(camera.fov).toBeCloseTo(55, 10);

    controller._onZoom({ direction: "out", magnitude: 5 });
    expect(camera.fov).toBeCloseTo(60, 10);
  });

  it("clamps fov to [fovMin, fovMax]", () => {
    const camera = makeCamera();
    const controller = new CameraController(camera, { fovDefault: 60, fovMin: 30, fovMax: 90, zoomSpeed: 1 });

    controller._onZoom({ direction: "in", magnitude: 1000 });
    expect(camera.fov).toBe(30);

    controller._onZoom({ direction: "out", magnitude: 1000 });
    expect(camera.fov).toBe(90);
  });

  it("calls camera.updateProjectionMatrix on every zoom event", () => {
    const camera = makeCamera();
    const spy = vi.spyOn(camera, "updateProjectionMatrix");
    const controller = new CameraController(camera, { fovMin: 30, fovMax: 90 });

    controller._onZoom({ direction: "in", magnitude: 1 });
    expect(spy).toHaveBeenCalled();
  });
});

describe("CameraController select", () => {
  it("does nothing when the raycast hits no objects (selecting empty space)", () => {
    const camera = makeCamera();
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const setSelected = vi.fn();
    const productStore = { getState: () => ({ setSelected, setHovered: vi.fn() }) };

    const controller = new CameraController(camera, {}, { productStore, raycastTargets: [] });
    controller._onSelect({ normalizedX: 0.5, normalizedY: 0.5 });

    expect(setSelected).not.toHaveBeenCalled();
  });

  it("calls useProductStore.setSelected with the productId of the hit LOD object", () => {
    const camera = makeCamera();
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    mesh.position.set(0, 0, 0);
    const lod = new THREE.LOD();
    lod.addLevel(mesh, 0);
    lod.userData.productId = "product-42";
    lod.updateMatrixWorld(true);

    const setSelected = vi.fn();
    const productStore = { getState: () => ({ setSelected, setHovered: vi.fn() }) };

    const controller = new CameraController(camera, {}, { productStore, raycastTargets: [lod] });
    // Center of screen in normalised [0,1] coords -> looks straight at origin.
    controller._onSelect({ normalizedX: 0.5, normalizedY: 0.5 });

    expect(setSelected).toHaveBeenCalledWith("product-42");
  });

  it("walks up parents to find userData.productId on an ancestor", () => {
    const camera = makeCamera();
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const childMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    const lod = new THREE.LOD();
    lod.addLevel(childMesh, 0);
    lod.userData.productId = "nested-product";
    lod.updateMatrixWorld(true);

    const controller = new CameraController(camera, {}, { raycastTargets: [lod] });
    const productId = controller._findProductId(childMesh);
    expect(productId).toBe("nested-product");
  });
});

describe("CameraController idle", () => {
  it("clears hover state via useProductStore when idle fires after a hover", () => {
    const camera = makeCamera();
    const setHovered = vi.fn();
    const productStore = { getState: () => ({ setHovered, setSelected: vi.fn() }) };

    const controller = new CameraController(camera, {}, { productStore });
    controller._hoveredProductId = "some-product";

    controller._onIdle();

    expect(setHovered).toHaveBeenCalledWith(null);
  });

  it("does nothing when idle fires with no hovered product", () => {
    const camera = makeCamera();
    const setHovered = vi.fn();
    const productStore = { getState: () => ({ setHovered, setSelected: vi.fn() }) };

    const controller = new CameraController(camera, {}, { productStore });
    controller._onIdle();

    expect(setHovered).not.toHaveBeenCalled();
  });
});

describe("CameraController select sets the Detail card layer", () => {
  it("calls setCardLayer('detail') when select hits a product", () => {
    const camera = makeCamera();
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    const lod = new THREE.LOD();
    lod.addLevel(mesh, 0);
    lod.userData.productId = "product-42";
    lod.updateMatrixWorld(true);

    const setSelected = vi.fn();
    const setCardLayer = vi.fn();
    const productStore = { getState: () => ({ setSelected, setHovered: vi.fn(), setCardLayer }) };

    const controller = new CameraController(camera, {}, { productStore, raycastTargets: [lod] });
    controller._onSelect({ normalizedX: 0.5, normalizedY: 0.5 });

    expect(setCardLayer).toHaveBeenCalledWith("detail");
  });

  it("does not call setCardLayer when select hits empty space", () => {
    const camera = makeCamera();
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const setCardLayer = vi.fn();
    const productStore = { getState: () => ({ setSelected: vi.fn(), setHovered: vi.fn(), setCardLayer }) };

    const controller = new CameraController(camera, {}, { productStore, raycastTargets: [] });
    controller._onSelect({ normalizedX: 0.5, normalizedY: 0.5 });

    expect(setCardLayer).not.toHaveBeenCalled();
  });
});

describe("CameraController deepInspect", () => {
  it("calls setCardLayer('deep') when a product is currently selected", () => {
    const camera = makeCamera();
    const setCardLayer = vi.fn();
    const productStore = { getState: () => ({ selectedProductId: "product-42", setCardLayer }) };

    const controller = new CameraController(camera, {}, { productStore });
    controller._onDeepInspect({ normalizedX: 0.5, normalizedY: 0.5 });

    expect(setCardLayer).toHaveBeenCalledWith("deep");
  });

  it("does nothing when no product is currently selected", () => {
    const camera = makeCamera();
    const setCardLayer = vi.fn();
    const productStore = { getState: () => ({ selectedProductId: null, setCardLayer }) };

    const controller = new CameraController(camera, {}, { productStore });
    controller._onDeepInspect({ normalizedX: 0.5, normalizedY: 0.5 });

    expect(setCardLayer).not.toHaveBeenCalled();
  });
});

describe("CameraController camera-dwell -> Initial card", () => {
  function makeDwellSetup(overrides = {}) {
    const camera = makeCamera();
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    const lod = new THREE.LOD();
    lod.addLevel(mesh, 0);
    lod.userData.productId = overrides.productId ?? "product-42";
    if (overrides.dwellTriggerMs != null) {
      lod.userData.interaction = { dwellTriggerMs: overrides.dwellTriggerMs };
    }
    lod.updateMatrixWorld(true);

    const setHovered = vi.fn();
    const setSelected = vi.fn();
    const setCardLayer = vi.fn();
    const clearSelection = vi.fn();
    const productStore = {
      getState: () => ({ setHovered, setSelected, setCardLayer, clearSelection, selectedProductId: null }),
    };

    let clock = 0;
    const now = () => clock;
    const advance = (ms) => {
      clock += ms;
    };

    const controller = new CameraController(camera, {}, { productStore, raycastTargets: [lod], now });
    return { controller, lod, setHovered, setSelected, setCardLayer, clearSelection, advance };
  }

  it("does nothing before the dwell threshold elapses", () => {
    const { controller, setCardLayer, advance } = makeDwellSetup();

    controller.update(); // dwell starts (t=0)
    advance(1000);
    controller.update(); // still under 1500ms

    expect(setCardLayer).not.toHaveBeenCalled();
  });

  it("fires setHovered/setSelected/setCardLayer('initial') once the camera has rested on a product for 1500ms", () => {
    const { controller, setHovered, setSelected, setCardLayer, advance } = makeDwellSetup();

    controller.update(); // dwell starts
    advance(1500);
    controller.update(); // threshold reached

    expect(setHovered).toHaveBeenCalledWith("product-42");
    expect(setSelected).toHaveBeenCalledWith("product-42");
    expect(setCardLayer).toHaveBeenCalledWith("initial");
  });

  it("only fires the Initial card once per continuous dwell, not every frame past the threshold", () => {
    const { controller, setCardLayer, advance } = makeDwellSetup();

    controller.update();
    advance(1500);
    controller.update();
    advance(16);
    controller.update();
    advance(16);
    controller.update();

    expect(setCardLayer).toHaveBeenCalledTimes(1);
  });

  it("respects a per-product dwellTriggerMs override", () => {
    const { controller, setCardLayer, advance } = makeDwellSetup({ dwellTriggerMs: 500 });

    controller.update();
    advance(500);
    controller.update();

    expect(setCardLayer).toHaveBeenCalledWith("initial");
  });

  it("clearSelection() fires once the camera moves away from a product it had dwelled on", () => {
    const camera = makeCamera();
    camera.position.set(0, 0, 5);
    camera.updateMatrixWorld();

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    const lod = new THREE.LOD();
    lod.addLevel(mesh, 0);
    lod.userData.productId = "product-42";
    lod.position.set(0, 0, 0);
    lod.updateMatrixWorld(true);

    const setCardLayer = vi.fn();
    const clearSelection = vi.fn();
    const productStore = {
      getState: () => ({
        setHovered: vi.fn(),
        setSelected: vi.fn(),
        setCardLayer,
        clearSelection,
        selectedProductId: null,
      }),
    };

    let clock = 0;
    const controller = new CameraController(camera, {}, {
      productStore,
      raycastTargets: [lod],
      now: () => clock,
    });

    // Look straight at the product and dwell past the threshold.
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    controller.update();
    clock += 1500;
    controller.update();
    expect(setCardLayer).toHaveBeenCalledWith("initial");

    // Now look far away — the center raycast no longer hits the product.
    camera.lookAt(100, 100, 100);
    camera.updateMatrixWorld();
    controller.update();

    expect(clearSelection).toHaveBeenCalledTimes(1);
  });

  it("does not call clearSelection when moving away from a product that never reached the dwell threshold", () => {
    const { controller, clearSelection, advance } = makeDwellSetup();

    controller.update(); // dwell starts, never reaches threshold
    advance(200);
    controller._dwellProductId = null; // simulate camera moving off before threshold without a real second raycast
    controller._updateDwell();

    expect(clearSelection).not.toHaveBeenCalled();
  });

  it("does nothing when there are no raycast targets (scene still loading)", () => {
    const camera = makeCamera();
    const controller = new CameraController(camera, {}, { raycastTargets: [] });
    expect(() => controller.update()).not.toThrow();
  });
});

describe("CameraController connect/dispose", () => {
  it("subscribes to all five gesture events and unsubscribes on dispose", () => {
    const camera = makeCamera();
    const unsub = vi.fn();
    const on = vi.fn(() => unsub);
    const gestureEngine = { on };

    const controller = new CameraController(camera, {});
    controller.connect(gestureEngine);

    expect(on).toHaveBeenCalledWith("pan", expect.any(Function));
    expect(on).toHaveBeenCalledWith("zoom", expect.any(Function));
    expect(on).toHaveBeenCalledWith("select", expect.any(Function));
    expect(on).toHaveBeenCalledWith("deepInspect", expect.any(Function));
    expect(on).toHaveBeenCalledWith("idle", expect.any(Function));

    controller.dispose();
    expect(unsub).toHaveBeenCalledTimes(5);
  });
});

describe("CameraController never uses spring/bounce easing", () => {
  it("easeOutQuad is monotonically increasing with no overshoot past 1", () => {
    let prev = -Infinity;
    for (let t = 0; t <= 1; t += 0.05) {
      const value = easeOutQuad(t);
      expect(value).toBeGreaterThanOrEqual(prev);
      expect(value).toBeLessThanOrEqual(1);
      prev = value;
    }
  });
});
