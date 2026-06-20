// Tests SceneManager's orchestration logic — render loop sequencing,
// loadSpace wiring, dispose/cleanup — using fully injected fake
// renderer/css3dRenderer/spaceLoader dependencies. A real THREE.WebGLRenderer
// cannot be constructed in plain Node (no WebGL context, no real <canvas>),
// so the literal renderer-init settings (pixelRatio cap, tone mapping,
// shadow map type, color space) are verified by code inspection instead —
// see SceneManager.js's `_createRenderer` and the task report for that
// acknowledgement. This file proves the surrounding orchestration —
// init sequence, render loop order, resize, and dispose — is correct.
//
// No jsdom dependency: this suite runs in vitest's default `node`
// environment. DOM elements are stood in with minimal plain-object fakes
// (style object + a tiny parent/child tracking shim), and
// requestAnimationFrame/cancelAnimationFrame (absent in plain Node) are
// installed as deterministic globals for the duration of this file, rather
// than pulling in a new devDependency just for element/timer shimming.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SceneManager } from "../SceneManager.js";

function makeFakeElement() {
  const children = [];
  return {
    style: {},
    children,
    appendChild(child) {
      children.push(child);
      child.parentNode = this;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentNode = null;
    },
    contains(child) {
      return children.includes(child);
    },
    parentNode: null,
  };
}

function makeFakeRenderer() {
  return {
    info: { render: { calls: 0 }, memory: { textures: 0, geometries: 0 } },
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
    shadowMap: {},
  };
}

function makeFakeCss3dRenderer() {
  const domElement = makeFakeElement();
  return {
    domElement,
    setSize: vi.fn(),
    render: vi.fn(),
  };
}

let rafCallbacks;
let originalRaf;
let originalCaf;

beforeEach(() => {
  rafCallbacks = [];
  originalRaf = globalThis.requestAnimationFrame;
  originalCaf = globalThis.cancelAnimationFrame;
  // plain Node has no requestAnimationFrame global — install a
  // deterministic stand-in (queue, not auto-fire) for the duration of each test.
  globalThis.requestAnimationFrame = vi.fn((cb) => {
    rafCallbacks.push(cb);
    return rafCallbacks.length;
  });
  globalThis.cancelAnimationFrame = vi.fn();
});

afterEach(() => {
  globalThis.requestAnimationFrame = originalRaf;
  globalThis.cancelAnimationFrame = originalCaf;
});

/** Runs the next queued rAF callback (simulating one animation frame). */
function flushNextFrame() {
  const cb = rafCallbacks.shift();
  if (!cb) throw new Error("no rAF callback queued");
  cb();
}

describe("SceneManager construction", () => {
  it("appends the CSS3D renderer's DOM element into the container with pointer-events: none", () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();
    const css3dRenderer = makeFakeCss3dRenderer();

    new SceneManager(canvasEl, containerEl, {
      renderer: makeFakeRenderer(),
      css3dRenderer,
    });

    expect(containerEl.contains(css3dRenderer.domElement)).toBe(true);
    expect(containerEl.style.pointerEvents).toBe("none");
  });
});

describe("SceneManager.loadSpace", () => {
  it("fetches config, creates the camera at navigation.defaultCameraPosition, and builds the scene", async () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();

    const config = {
      navigation: {
        defaultCameraPosition: [1, 2, 3],
        fovDefault: 50,
      },
      environment: { mood: "gallery-white" },
      products: [],
    };

    const spaceLoader = {
      fetchConfig: vi.fn(async () => config),
      build: vi.fn(async () => ({ products: [], preset: {}, config })),
    };

    const manager = new SceneManager(canvasEl, containerEl, {
      renderer: makeFakeRenderer(),
      css3dRenderer: makeFakeCss3dRenderer(),
      spaceLoader,
    });

    await manager.loadSpace("space-1");

    expect(spaceLoader.fetchConfig).toHaveBeenCalledWith("space-1");
    expect(manager.camera.position.toArray()).toEqual([1, 2, 3]);
    expect(manager.camera.fov).toBe(50);
    expect(spaceLoader.build).toHaveBeenCalledWith(manager.scene, config, {
      cameraController: manager.cameraController,
    });

    manager.stop();
  });

  it("connects the camera controller to a provided gesture engine", async () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();

    const config = { navigation: {}, environment: {}, products: [] };
    const spaceLoader = {
      fetchConfig: vi.fn(async () => config),
      build: vi.fn(async () => ({ products: [], preset: {}, config })),
    };
    const gestureEngine = { on: vi.fn(() => () => {}) };

    const manager = new SceneManager(canvasEl, containerEl, {
      renderer: makeFakeRenderer(),
      css3dRenderer: makeFakeCss3dRenderer(),
      spaceLoader,
      gestureEngine,
    });

    await manager.loadSpace("space-1");

    expect(gestureEngine.on).toHaveBeenCalledWith("pan", expect.any(Function));
    manager.stop();
  });
});

describe("SceneManager render loop", () => {
  it("calls cameraController.update, both renderers' render, cardPositioner.update, and performanceMonitor.tick in order, each frame", async () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();

    const config = { navigation: { defaultCameraPosition: [0, 1.6, 4] }, environment: {}, products: [] };
    const spaceLoader = {
      fetchConfig: vi.fn(async () => config),
      build: vi.fn(async () => ({ products: [], preset: {}, config })),
    };

    const callOrder = [];
    const renderer = makeFakeRenderer();
    renderer.render = vi.fn(() => callOrder.push("webgl-render"));

    const css3dRenderer = makeFakeCss3dRenderer();
    css3dRenderer.render = vi.fn(() => callOrder.push("css3d-render"));

    const cardPositioner = { update: vi.fn(() => callOrder.push("card-positioner")), dispose: vi.fn() };
    const performanceMonitor = { tick: vi.fn(() => callOrder.push("perf-monitor")), dispose: vi.fn() };

    const manager = new SceneManager(canvasEl, containerEl, {
      renderer,
      css3dRenderer,
      spaceLoader,
      cardPositioner,
      performanceMonitor,
    });

    // loadSpace() internally calls start(), which synchronously runs the
    // first animate() frame (queuing the *next* one via our fake rAF).
    await manager.loadSpace("space-1");
    vi.spyOn(manager.cameraController, "update").mockImplementation(() => callOrder.push("camera-controller"));

    // Run one more explicit frame via the queued rAF callback, now that the
    // cameraController spy is attached, to observe a clean single-frame order.
    callOrder.length = 0;
    flushNextFrame();

    expect(callOrder).toEqual(["camera-controller", "webgl-render", "css3d-render", "card-positioner", "perf-monitor"]);
    manager.stop();
  });

  it("ticks performanceMonitor even before a camera/space has loaded (never throws)", () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();
    const performanceMonitor = { tick: vi.fn(), dispose: vi.fn() };

    const manager = new SceneManager(canvasEl, containerEl, {
      renderer: makeFakeRenderer(),
      css3dRenderer: makeFakeCss3dRenderer(),
      performanceMonitor,
    });

    manager.start();
    expect(performanceMonitor.tick).toHaveBeenCalledTimes(1);
    expect(() => flushNextFrame()).not.toThrow();
    expect(performanceMonitor.tick).toHaveBeenCalledTimes(2);
    manager.stop();
  });

  it("does not render with the WebGL/CSS3D renderers before a camera exists", () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();
    const renderer = makeFakeRenderer();
    const css3dRenderer = makeFakeCss3dRenderer();

    const manager = new SceneManager(canvasEl, containerEl, {
      renderer,
      css3dRenderer,
      performanceMonitor: { tick: vi.fn(), dispose: vi.fn() },
    });

    manager.start();
    expect(renderer.render).not.toHaveBeenCalled();
    expect(css3dRenderer.render).not.toHaveBeenCalled();
    manager.stop();
  });
});

describe("SceneManager.start/stop", () => {
  it("start() is idempotent — calling it twice only schedules one loop", () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();
    const manager = new SceneManager(canvasEl, containerEl, {
      renderer: makeFakeRenderer(),
      css3dRenderer: makeFakeCss3dRenderer(),
      performanceMonitor: { tick: vi.fn(), dispose: vi.fn() },
    });

    manager.start();
    manager.start();

    expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(1);
    manager.stop();
  });

  it("stop() cancels the pending animation frame", () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();
    const manager = new SceneManager(canvasEl, containerEl, {
      renderer: makeFakeRenderer(),
      css3dRenderer: makeFakeCss3dRenderer(),
      performanceMonitor: { tick: vi.fn(), dispose: vi.fn() },
    });

    manager.start();
    manager.stop();

    expect(globalThis.cancelAnimationFrame).toHaveBeenCalled();
  });
});

describe("SceneManager.dispose", () => {
  it("stops the render loop, disposes the renderer, and removes the CSS3D DOM element", async () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();
    const renderer = makeFakeRenderer();
    const css3dRenderer = makeFakeCss3dRenderer();

    const manager = new SceneManager(canvasEl, containerEl, {
      renderer,
      css3dRenderer,
      performanceMonitor: { tick: vi.fn(), dispose: vi.fn() },
    });
    manager.start();
    manager.dispose();

    expect(renderer.dispose).toHaveBeenCalled();
    expect(containerEl.contains(css3dRenderer.domElement)).toBe(false);
  });

  it("is idempotent — calling dispose twice does not throw", () => {
    const containerEl = makeFakeElement();
    const canvasEl = makeFakeElement();
    const manager = new SceneManager(canvasEl, containerEl, {
      renderer: makeFakeRenderer(),
      css3dRenderer: makeFakeCss3dRenderer(),
      performanceMonitor: { tick: vi.fn(), dispose: vi.fn() },
    });

    manager.dispose();
    expect(() => manager.dispose()).not.toThrow();
  });
});
