// GestureEngine — orchestrates the full pipeline:
//
//   MediaPipeBridge -> GestureClassifier -> GestureSmoother -> IntentEmitter
//
// and the mouse/trackpad fallback, which emits the IDENTICAL event shapes so
// the Three.js camera controller and product interaction system never need
// to know whether input came from gestures or a mouse.
//
// Public API (exact, per T008 task spec):
//   const engine = new GestureEngine(spaceConfig.navigation)
//   engine.init()           // starts MediaPipe (if consent) or mouse fallback
//   engine.on('pan', handler)
//   engine.on('zoom', handler)
//   engine.on('select', handler)
//   engine.on('deepInspect', handler)
//   engine.on('idle', handler)
//   engine.dispose()        // stops MediaPipe, removes event listeners
//
// Consent gate: init() checks useSessionStore.getState().cameraConsent BEFORE
// ever touching MediaPipe. If false, MediaPipeBridge is never constructed or
// called — the engine starts in mouse-fallback mode only.

import { useSessionStore } from "../stores/sessionStore.js";
import { devLogStore } from "../stores/devLogStore.js";
import { MediaPipeBridge } from "./MediaPipeBridge.js";
import { classify } from "./GestureClassifier.js";
import { GestureSmoother } from "./GestureSmoother.js";
import { IntentEmitter } from "./IntentEmitter.js";

const DEEP_INSPECT_MOUSE_HOLD_MS = 1200;

// Helper to log only in dev mode
function log(level, category, message, data) {
  if (import.meta.env.VITE_DEV_MODE || import.meta.env.DEV) {
    devLogStore.log(level, category, message, data);
  }
}

export class GestureEngine {
  /**
   * @param {object} navigationConfig - spaceConfig.navigation block
   * @param {object} [deps] - injectable dependencies for testing
   */
  constructor(navigationConfig = {}, deps = {}) {
    this._navigationConfig = navigationConfig;
    this._sessionStore = deps.sessionStore ?? useSessionStore;
    this._target = deps.eventTarget ?? (typeof window !== "undefined" ? window : null);
    this._now = deps.now ?? (() => performance.now());

    this._intentEmitter = deps.intentEmitter ?? new IntentEmitter({ now: this._now });
    this._smoother =
      deps.smoother ??
      new GestureSmoother({
        factor: navigationConfig.smoothingFactor,
        frames: navigationConfig.smoothingFrames,
      });
    this._bridge = deps.bridge ?? null; // lazily created only if consent is true

    this._mode = "none"; // 'gesture' | 'mouse' | 'none'
    this._disposed = false;

    // Mouse fallback state.
    this._mouseDown = false;
    this._mouseDeepInspectTimer = null;
    this._idleTimer = null;
    this._unbindMouse = null;

    // Previous-frame state for the classifier (velocity / zoom delta).
    this._previousWrist = null;
    this._previousHandDistance = null;
  }

  on(type, handler) {
    return this._intentEmitter.on(type, handler);
  }

  off(type, handler) {
    this._intentEmitter.off(type, handler);
  }

  /** Starts MediaPipe (if consent) or mouse fallback. Never starts the camera without consent. */
  async init() {
    const { cameraConsent } = this._sessionStore.getState();

    if (cameraConsent) {
      try {
        await this._startGestureMode();
        return;
      } catch {
        // Camera init failed (denied/unavailable) — fall back to mouse mode.
        this._startMouseMode();
        return;
      }
    }

    this._startMouseMode();
  }

  async _startGestureMode() {
    log('info', 'engine', 'Starting gesture mode...');
    this._bridge = this._bridge ?? new MediaPipeBridge();

    this._bridge.onPermissionDenied((err) => {
      log('warn', 'engine', 'Camera permission denied, falling back to mouse', { error: err.message });
      this._sessionStore.getState().setGesturesActive?.(false);
      this._mode = "none";
      this._startMouseMode();
    });

    this._bridge.onFrame((hands) => this._handleFrame(hands));

    await this._bridge.start();
    log('info', 'engine', 'Gesture mode started successfully');

    this._mode = "gesture";
    this._sessionStore.getState().setGesturesActive?.(true);
  }

  _handleFrame(hands) {
    const classified = classify({
      hands,
      previousWrist: this._previousWrist,
      previousHandDistance: this._previousHandDistance,
    });

    // Log gesture detection
    if (classified.intent && classified.intent !== "idle") {
      log('gesture', 'gesture', `Detected: ${classified.intent}`, {
        confidence: classified.confidence,
        handsDetected: hands.length,
        data: classified.data
      });
    }

    // Update previous-frame state for next velocity/delta calculation.
    if (hands.length >= 2) {
      const wristA = hands[0][0];
      const wristB = hands[1][0];
      const dx = wristA.x - wristB.x;
      const dy = wristA.y - wristB.y;
      this._previousHandDistance = Math.sqrt(dx * dx + dy * dy);
    } else {
      this._previousHandDistance = null;
    }

    if (hands.length === 1) {
      const wrist = hands[0][0];
      this._previousWrist = { wristX: wrist.x, wristY: wrist.y, t: wrist.t };
    } else {
      this._previousWrist = null;
    }

    // Smoothing applies ONLY to position-bearing data, never to the
    // intent/confidence/hold-duration fields themselves.
    let frameForEmitter = classified;
    if (classified.intent === "pan" && classified.data?.wristX != null) {
      const smoothed = this._smoother.smooth({
        x: classified.data.wristX,
        y: classified.data.wristY,
      });
      frameForEmitter = {
        ...classified,
        data: { ...classified.data, wristX: smoothed.x, wristY: smoothed.y },
      };
    } else if (
      (classified.intent === "select" || classified.intent === "deepInspect") &&
      classified.data?.x != null
    ) {
      const smoothed = this._smoother.smooth({
        x: classified.data.x,
        y: classified.data.y,
      });
      frameForEmitter = {
        ...classified,
        data: { ...classified.data, x: smoothed.x, y: smoothed.y },
      };
    }

    this._intentEmitter.feed(frameForEmitter);
  }

  _startMouseMode() {
    if (this._mode === "mouse") return;
    this._mode = "mouse";
    log('info', 'engine', 'Mouse fallback mode active');

    if (!this._target) return; // no DOM (e.g. SSR/test) — nothing to bind

    const onMouseDown = (e) => {
      this._mouseDown = true;
      this._clearIdleTimer();

      this._mouseDeepInspectTimer = setTimeout(() => {
        this._intentEmitter.emit("deepInspect", {
          type: "deepInspect",
          normalizedX: this._normalizedX(e),
          normalizedY: this._normalizedY(e),
        });
      }, DEEP_INSPECT_MOUSE_HOLD_MS);
    };

    const onMouseUp = () => {
      this._mouseDown = false;
      if (this._mouseDeepInspectTimer) {
        clearTimeout(this._mouseDeepInspectTimer);
        this._mouseDeepInspectTimer = null;
      }
      this._scheduleIdle();
    };

    const onMouseMove = (e) => {
      if (!this._mouseDown) return;
      this._clearIdleTimer();
      this._intentEmitter.emit("pan", {
        type: "pan",
        deltaX: e.movementX ?? 0,
        deltaY: e.movementY ?? 0,
        confidence: 1,
      });
    };

    const onWheel = (e) => {
      this._clearIdleTimer();
      this._intentEmitter.emit("zoom", {
        type: "zoom",
        direction: e.deltaY > 0 ? "out" : "in",
        magnitude: Math.min(1, Math.abs(e.deltaY) / 1000),
        confidence: 1,
      });
      this._scheduleIdle();
    };

    const onClick = (e) => {
      this._clearIdleTimer();
      this._intentEmitter.emit("select", {
        type: "select",
        normalizedX: this._normalizedX(e),
        normalizedY: this._normalizedY(e),
      });
      this._scheduleIdle();
    };

    this._target.addEventListener("mousedown", onMouseDown);
    this._target.addEventListener("mouseup", onMouseUp);
    this._target.addEventListener("mousemove", onMouseMove);
    this._target.addEventListener("wheel", onWheel, { passive: true });
    this._target.addEventListener("click", onClick);

    this._unbindMouse = () => {
      this._target.removeEventListener("mousedown", onMouseDown);
      this._target.removeEventListener("mouseup", onMouseUp);
      this._target.removeEventListener("mousemove", onMouseMove);
      this._target.removeEventListener("wheel", onWheel);
      this._target.removeEventListener("click", onClick);
    };
  }

  _normalizedX(e) {
    const width =
      (this._target && "innerWidth" in this._target && this._target.innerWidth) || 1;
    return (e.clientX ?? 0) / width;
  }

  _normalizedY(e) {
    const height =
      (this._target && "innerHeight" in this._target && this._target.innerHeight) || 1;
    return (e.clientY ?? 0) / height;
  }

  _scheduleIdle() {
    this._clearIdleTimer();
    this._idleTimer = setTimeout(() => {
      this._intentEmitter.emit("idle", { type: "idle" });
    }, 500);
  }

  _clearIdleTimer() {
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = null;
    }
  }

  /** Stops MediaPipe (if running), removes mouse listeners, clears timers. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    if (this._bridge) {
      this._bridge.stop();
      this._bridge = null;
    }

    if (this._unbindMouse) {
      this._unbindMouse();
      this._unbindMouse = null;
    }

    if (this._mouseDeepInspectTimer) {
      clearTimeout(this._mouseDeepInspectTimer);
      this._mouseDeepInspectTimer = null;
    }
    this._clearIdleTimer();

    this._intentEmitter.reset();
    this._smoother.reset();
    this._mode = "none";
  }
}
