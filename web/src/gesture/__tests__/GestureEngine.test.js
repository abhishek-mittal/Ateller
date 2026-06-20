import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GestureEngine } from "../GestureEngine.js";

// Minimal fake EventTarget standing in for `window` in tests. Real DOM /
// MediaPipe / camera behaviour cannot be exercised headlessly — this only
// verifies the mouse-fallback wiring and the consent gate logic, which are
// pure JS control flow.
function makeFakeEventTarget() {
  const listeners = new Map();
  return {
    innerWidth: 1000,
    innerHeight: 800,
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler);
    },
    dispatch(type, event) {
      listeners.get(type)?.forEach((handler) => handler(event));
    },
  };
}

function makeFakeSessionStore(initialState) {
  const state = { setGesturesActive: vi.fn(), ...initialState };
  return { getState: () => state };
}

describe("GestureEngine consent gate", () => {
  it("never constructs or calls MediaPipeBridge when cameraConsent is false", async () => {
    const fakeBridge = { onPermissionDenied: vi.fn(), onFrame: vi.fn(), start: vi.fn(), stop: vi.fn() };
    const target = makeFakeEventTarget();
    const sessionStore = makeFakeSessionStore({ cameraConsent: false });

    const engine = new GestureEngine(
      {},
      { eventTarget: target, sessionStore, bridge: fakeBridge },
    );
    await engine.init();

    expect(fakeBridge.start).not.toHaveBeenCalled();
    engine.dispose();
  });

  it("attempts MediaPipeBridge.start() when cameraConsent is true", async () => {
    const fakeBridge = {
      onPermissionDenied: vi.fn(),
      onFrame: vi.fn(),
      start: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn(),
    };
    const target = makeFakeEventTarget();
    const sessionStore = makeFakeSessionStore({ cameraConsent: true });

    const engine = new GestureEngine(
      {},
      { eventTarget: target, sessionStore, bridge: fakeBridge },
    );
    await engine.init();

    expect(fakeBridge.start).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it("falls back to mouse mode if MediaPipeBridge.start() rejects (camera denied)", async () => {
    const fakeBridge = {
      onPermissionDenied: vi.fn(),
      onFrame: vi.fn(),
      start: vi.fn().mockRejectedValue(new Error("permission denied")),
      stop: vi.fn(),
    };
    const target = makeFakeEventTarget();
    const sessionStore = makeFakeSessionStore({ cameraConsent: true });

    const panHandler = vi.fn();
    const engine = new GestureEngine(
      {},
      { eventTarget: target, sessionStore, bridge: fakeBridge },
    );
    engine.on("pan", panHandler);
    await engine.init();

    // Mouse fallback should now be wired up even though consent was true.
    target.dispatch("mousedown", { clientX: 0, clientY: 0 });
    target.dispatch("mousemove", { movementX: 5, movementY: 0 });
    expect(panHandler).toHaveBeenCalledWith(expect.objectContaining({ type: "pan", deltaX: 5 }));

    engine.dispose();
  });
});

describe("GestureEngine mouse/trackpad fallback", () => {
  let target;
  let sessionStore;
  let engine;

  beforeEach(() => {
    vi.useFakeTimers();
    target = makeFakeEventTarget();
    sessionStore = makeFakeSessionStore({ cameraConsent: false });
    engine = new GestureEngine({}, { eventTarget: target, sessionStore });
  });

  afterEach(() => {
    engine.dispose();
    vi.useRealTimers();
  });

  it("emits pan on mousemove while the mouse button is held", async () => {
    const panHandler = vi.fn();
    engine.on("pan", panHandler);
    await engine.init();

    target.dispatch("mousedown", { clientX: 100, clientY: 100 });
    target.dispatch("mousemove", { movementX: 12, movementY: -4 });

    expect(panHandler).toHaveBeenCalledWith(
      expect.objectContaining({ type: "pan", deltaX: 12, deltaY: -4 }),
    );
  });

  it("does not emit pan on mousemove when the button is not held", async () => {
    const panHandler = vi.fn();
    engine.on("pan", panHandler);
    await engine.init();

    target.dispatch("mousemove", { movementX: 12, movementY: -4 });

    expect(panHandler).not.toHaveBeenCalled();
  });

  it("emits zoom on wheel events", async () => {
    const zoomHandler = vi.fn();
    engine.on("zoom", zoomHandler);
    await engine.init();

    target.dispatch("wheel", { deltaY: 100 });

    expect(zoomHandler).toHaveBeenCalledWith(
      expect.objectContaining({ type: "zoom", direction: "out" }),
    );
  });

  it("emits select immediately on click, at the normalised cursor position", async () => {
    const selectHandler = vi.fn();
    engine.on("select", selectHandler);
    await engine.init();

    target.dispatch("click", { clientX: 500, clientY: 400 }); // center of 1000x800

    expect(selectHandler).toHaveBeenCalledWith({
      type: "select",
      normalizedX: 0.5,
      normalizedY: 0.5,
    });
  });

  it("emits deepInspect after the mouse is held down for 1200ms", async () => {
    const deepHandler = vi.fn();
    engine.on("deepInspect", deepHandler);
    await engine.init();

    target.dispatch("mousedown", { clientX: 250, clientY: 200 }); // 0.25, 0.25
    expect(deepHandler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1199);
    expect(deepHandler).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(deepHandler).toHaveBeenCalledWith({
      type: "deepInspect",
      normalizedX: 0.25,
      normalizedY: 0.25,
    });
  });

  it("cancels the deepInspect timer if the mouse is released before 1200ms", async () => {
    const deepHandler = vi.fn();
    engine.on("deepInspect", deepHandler);
    await engine.init();

    target.dispatch("mousedown", { clientX: 0, clientY: 0 });
    vi.advanceTimersByTime(600);
    target.dispatch("mouseup", {});
    vi.advanceTimersByTime(1200);

    expect(deepHandler).not.toHaveBeenCalled();
  });

  it("emits idle after 500ms of no mouse activity", async () => {
    const idleHandler = vi.fn();
    engine.on("idle", idleHandler);
    await engine.init();

    target.dispatch("click", { clientX: 0, clientY: 0 });
    vi.advanceTimersByTime(500);

    expect(idleHandler).toHaveBeenCalledWith({ type: "idle" });
  });

  it("removes all mouse listeners on dispose", async () => {
    const panHandler = vi.fn();
    engine.on("pan", panHandler);
    await engine.init();
    engine.dispose();

    target.dispatch("mousedown", { clientX: 0, clientY: 0 });
    target.dispatch("mousemove", { movementX: 10, movementY: 10 });

    expect(panHandler).not.toHaveBeenCalled();
  });
});
