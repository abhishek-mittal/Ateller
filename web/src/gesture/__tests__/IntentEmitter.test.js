import { describe, it, expect, beforeEach } from "vitest";
import { IntentEmitter } from "../IntentEmitter.js";

// Fake clock so hold-timer behaviour (800ms select, 1200ms deepInspect,
// 500ms idle) can be tested deterministically without real timers.
function makeClock(start = 0) {
  let t = start;
  return {
    now: () => t,
    advance: (ms) => {
      t += ms;
    },
  };
}

function collect(emitter, type) {
  const events = [];
  emitter.on(type, (payload) => events.push(payload));
  return events;
}

describe("IntentEmitter", () => {
  let clock;
  let emitter;

  beforeEach(() => {
    clock = makeClock();
    emitter = new IntentEmitter({ now: clock.now });
  });

  it("emits pan on every confident frame with no debounce", () => {
    const panEvents = collect(emitter, "pan");

    emitter.feed({ intent: "pan", confidence: 0.9, data: { velocityX: 1, velocityY: 0 } });
    emitter.feed({ intent: "pan", confidence: 0.9, data: { velocityX: 1, velocityY: 0 } });

    expect(panEvents).toHaveLength(2);
    expect(panEvents[0]).toMatchObject({ type: "pan", deltaX: 1, deltaY: 0 });
  });

  it("emits zoom on every confident frame with no debounce", () => {
    const zoomEvents = collect(emitter, "zoom");

    emitter.feed({ intent: "zoom", confidence: 0.85, data: { direction: "in", magnitude: 0.1 } });
    emitter.feed({ intent: "zoom", confidence: 0.85, data: { direction: "in", magnitude: 0.1 } });
    emitter.feed({ intent: "zoom", confidence: 0.85, data: { direction: "in", magnitude: 0.1 } });

    expect(zoomEvents).toHaveLength(3);
  });

  it("does NOT emit select before the 800ms hold completes", () => {
    const selectEvents = collect(emitter, "select");

    emitter.feed({ intent: "select", confidence: 0.95, data: { x: 0.5, y: 0.5 } });
    clock.advance(799);
    emitter.feed({ intent: "select", confidence: 0.95, data: { x: 0.5, y: 0.5 } });

    expect(selectEvents).toHaveLength(0);
  });

  it("emits select exactly once after confidence is held for the full 800ms", () => {
    const selectEvents = collect(emitter, "select");

    emitter.feed({ intent: "select", confidence: 0.95, data: { x: 0.4, y: 0.6 } });
    clock.advance(800);
    emitter.feed({ intent: "select", confidence: 0.95, data: { x: 0.4, y: 0.6 } });

    expect(selectEvents).toHaveLength(1);
    expect(selectEvents[0]).toEqual({ type: "select", normalizedX: 0.4, normalizedY: 0.6 });
  });

  it("cancels the select hold if confidence drops before 800ms (accidental touch protection)", () => {
    const selectEvents = collect(emitter, "select");

    emitter.feed({ intent: "select", confidence: 0.95, data: { x: 0.5, y: 0.5 } });
    clock.advance(400);
    // Confidence drops below threshold -> hold must cancel.
    emitter.feed({ intent: "idle", confidence: 0, data: {} });
    clock.advance(800);
    emitter.feed({ intent: "select", confidence: 0.95, data: { x: 0.5, y: 0.5 } });

    // Only 400ms has elapsed since the hold restarted -> not enough to fire.
    expect(selectEvents).toHaveLength(0);
  });

  it("does NOT emit deepInspect before the 1200ms hold completes", () => {
    const deepEvents = collect(emitter, "deepInspect");

    emitter.feed({ intent: "deepInspect", confidence: 0.95, data: { x: 0.5, y: 0.5 } });
    clock.advance(1199);
    emitter.feed({ intent: "deepInspect", confidence: 0.95, data: { x: 0.5, y: 0.5 } });

    expect(deepEvents).toHaveLength(0);
  });

  it("emits deepInspect exactly once after confidence is held for the full 1200ms", () => {
    const deepEvents = collect(emitter, "deepInspect");

    emitter.feed({ intent: "deepInspect", confidence: 0.95, data: { x: 0.3, y: 0.7 } });
    clock.advance(1200);
    emitter.feed({ intent: "deepInspect", confidence: 0.95, data: { x: 0.3, y: 0.7 } });

    expect(deepEvents).toHaveLength(1);
    expect(deepEvents[0]).toEqual({ type: "deepInspect", normalizedX: 0.3, normalizedY: 0.7 });
  });

  it("emits idle after 500ms of no confident gesture", () => {
    const idleEvents = collect(emitter, "idle");

    emitter.feed({ intent: "idle", confidence: 0, data: {} });
    clock.advance(500);
    emitter.feed({ intent: "idle", confidence: 0, data: {} });

    expect(idleEvents).toHaveLength(1);
  });

  it("does not re-emit idle every frame while idle persists", () => {
    const idleEvents = collect(emitter, "idle");

    emitter.feed({ intent: "idle", confidence: 0, data: {} });
    clock.advance(500);
    emitter.feed({ intent: "idle", confidence: 0, data: {} });
    clock.advance(500);
    emitter.feed({ intent: "idle", confidence: 0, data: {} });

    expect(idleEvents).toHaveLength(1);
  });

  it("resets the idle clock on a fresh confident gesture", () => {
    const idleEvents = collect(emitter, "idle");

    emitter.feed({ intent: "pan", confidence: 0.9, data: { velocityX: 0, velocityY: 0 } });
    clock.advance(500);
    emitter.feed({ intent: "idle", confidence: 0, data: {} });

    expect(idleEvents).toHaveLength(1);
  });
});
