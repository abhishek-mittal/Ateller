// IntentEmitter — debounces classified+smoothed gesture frames into the final
// intent events consumed by the Three.js camera controller.
//
// Rules (per __specs__/domains/gesture-engine.md + T008 task spec):
//   - pan / zoom: emitted on every frame, no debounce — latency matters
//   - select: starts an 800ms hold timer on the first confident frame;
//     emits `select` only if confidence is maintained for the full duration.
//     Confidence dropping below threshold before the timer completes cancels it.
//   - deepInspect: same shape, 1200ms hold
//   - idle: emitted once after 500ms with no confident gesture (pan/zoom/
//     select/deepInspect). Not re-emitted every frame while idle persists.
//
// Hold timers are real wall-clock durations and are NEVER smoothed — this
// class measures time with `now()` (injectable for tests), not landmark data.
//
// This class is a plain JS EventTarget-like emitter (on/off/emit) with no
// DOM or MediaPipe dependency, so it is unit-testable with a fake clock.

import { CONFIDENCE_THRESHOLDS } from "./GestureClassifier.js";
import { devLogStore } from "../stores/devLogStore.js";

// Helper to log only in dev mode
function log(level, category, message, data) {
  if (import.meta.env.VITE_DEV_MODE || import.meta.env.DEV) {
    devLogStore.log(level, category, message, data);
  }
}

const SELECT_HOLD_MS = 800;
const DEEP_INSPECT_HOLD_MS = 1200;
const IDLE_AFTER_MS = 500;

export class IntentEmitter {
  /**
   * @param {{now?: () => number}} options - inject `now` for deterministic tests
   */
  constructor({ now = () => performance.now() } = {}) {
    this._now = now;
    this._listeners = new Map(); // type -> Set<fn>

    this._holdTimer = null; // { intent, startedAt, durationMs, data }
    this._lastConfidentAt = this._now();
    this._idleEmitted = false;
  }

  on(type, handler) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(handler);
    return () => this.off(type, handler);
  }

  off(type, handler) {
    this._listeners.get(type)?.delete(handler);
  }

  /**
   * Dispatch an already-finalised intent event directly to listeners,
   * bypassing the classified-frame debounce pipeline below. Used by
   * GestureEngine's mouse/trackpad fallback, which has its own immediate
   * (click = select) / held (mousedown 1200ms = deepInspect) timing per the
   * mouse-mapping table and therefore emits pre-built event payloads rather
   * than feeding raw classifier frames through `feed()`.
   */
  emit(type, payload) {
    log('gesture', 'gesture', `Intent emitted: ${type}`, { type, ...payload });
    this._listeners.get(type)?.forEach((handler) => handler(payload));
  }

  _emit(type, payload) {
    this.emit(type, payload);
  }

  /**
   * Feed one classified+smoothed frame into the debouncer.
   * @param {{intent: string, confidence: number, data: object}} frame
   */
  feed(frame) {
    const { intent, confidence, data } = frame;
    const now = this._now();

    const isConfidentGesture =
      intent !== "idle" && confidence >= (CONFIDENCE_THRESHOLDS[intent] ?? 1);

    if (isConfidentGesture) {
      this._lastConfidentAt = now;
      this._idleEmitted = false;
    }

    if (intent === "pan" && isConfidentGesture) {
      this._cancelHold();
      this._emit("pan", {
        type: "pan",
        deltaX: data.velocityX ?? 0,
        deltaY: data.velocityY ?? 0,
        confidence,
      });
      return;
    }

    if (intent === "zoom" && isConfidentGesture) {
      this._cancelHold();
      this._emit("zoom", {
        type: "zoom",
        direction: data.direction,
        magnitude: data.magnitude,
        confidence,
      });
      return;
    }

    if (intent === "select" && isConfidentGesture) {
      this._advanceHold("select", SELECT_HOLD_MS, data, now);
      this._maybeIdleCheck(now);
      return;
    }

    if (intent === "deepInspect" && isConfidentGesture) {
      this._advanceHold("deepInspect", DEEP_INSPECT_HOLD_MS, data, now);
      this._maybeIdleCheck(now);
      return;
    }

    // No confident gesture this frame — cancel any in-flight hold and check idle.
    this._cancelHold();
    this._maybeIdleCheck(now);
  }

  _advanceHold(intent, durationMs, data, now) {
    if (this._holdTimer && this._holdTimer.intent === intent) {
      const elapsed = now - this._holdTimer.startedAt;
      this._holdTimer.data = data;
      if (elapsed >= this._holdTimer.durationMs) {
        this._emit(intent, {
          type: intent,
          normalizedX: data.x,
          normalizedY: data.y,
        });
        this._holdTimer = null;
      }
      return;
    }

    // New hold (either nothing was running, or a different intent was —
    // switching intent restarts the timer from zero).
    this._holdTimer = { intent, startedAt: now, durationMs, data };
  }

  _cancelHold() {
    this._holdTimer = null;
  }

  _maybeIdleCheck(now) {
    if (!this._idleEmitted && now - this._lastConfidentAt >= IDLE_AFTER_MS) {
      this._idleEmitted = true;
      this._emit("idle", { type: "idle" });
    }
  }

  /** Reset all timers/state (e.g. on dispose or tracking lost). */
  reset() {
    this._holdTimer = null;
    this._lastConfidentAt = this._now();
    this._idleEmitted = false;
  }
}
