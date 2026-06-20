// Pure-logic tests for CursorIndicator.svelte's state->style mapping. Uses a
// plain fake element (just a `style` object) rather than jsdom — same pattern
// as SceneManager.test.js (see that file's header comment): no DOM library
// dependency, the indicator's style mutations are plain property writes.

import { describe, it, expect } from "vitest";
import { applyCursorState, applyCursorPosition, CURSOR_STATES } from "../cursorIndicatorState.js";

function makeFakeElement() {
  return { style: {} };
}

describe("CURSOR_STATES", () => {
  it("lists the four states from the domain spec", () => {
    expect(CURSOR_STATES).toEqual(["default", "confident", "select-hold", "idle"]);
  });
});

describe("applyCursorState", () => {
  it("idle: hides the cursor (opacity 0), per domain spec", () => {
    const el = makeFakeElement();
    applyCursorState(el, "idle");
    expect(el.style.opacity).toBe("0");
  });

  it("default: 40px circle, rgba(255,255,255,0.3), no border", () => {
    const el = makeFakeElement();
    applyCursorState(el, "default");
    expect(el.style.opacity).toBe("1");
    expect(el.style.width).toBe("40px");
    expect(el.style.height).toBe("40px");
    expect(el.style.background).toBe("rgba(255,255,255,0.3)");
    expect(el.style.border).toBe("none");
  });

  it("confident: shrinks to 28px, border rgba(255,255,255,0.8)", () => {
    const el = makeFakeElement();
    applyCursorState(el, "confident");
    expect(el.style.opacity).toBe("1");
    expect(el.style.width).toBe("28px");
    expect(el.style.height).toBe("28px");
    expect(el.style.border).toBe("1px solid rgba(255,255,255,0.8)");
  });

  it("select-hold: fills white, no border", () => {
    const el = makeFakeElement();
    applyCursorState(el, "select-hold", { progress: 0 });
    expect(el.style.opacity).toBe("1");
    expect(el.style.background).toBe("rgba(255,255,255,1)");
    expect(el.style.border).toBe("none");
  });

  it("select-hold: shrinks as hold timer progresses (progress ring)", () => {
    const el = makeFakeElement();
    applyCursorState(el, "select-hold", { progress: 0 });
    const sizeAtStart = parseFloat(el.style.width);

    applyCursorState(el, "select-hold", { progress: 1 });
    const sizeAtEnd = parseFloat(el.style.width);

    expect(sizeAtEnd).toBeLessThan(sizeAtStart);
  });

  it("select-hold: clamps progress to [0, 1]", () => {
    const el = makeFakeElement();
    applyCursorState(el, "select-hold", { progress: -5 });
    const clampedLow = parseFloat(el.style.width);

    applyCursorState(el, "select-hold", { progress: 0 });
    expect(parseFloat(el.style.width)).toBe(clampedLow);

    applyCursorState(el, "select-hold", { progress: 50 });
    const clampedHigh = parseFloat(el.style.width);

    applyCursorState(el, "select-hold", { progress: 1 });
    expect(parseFloat(el.style.width)).toBe(clampedHigh);
  });

  it("defaults to the 'default' visual state for an unrecognised state", () => {
    const el = makeFakeElement();
    applyCursorState(el, "not-a-real-state");
    expect(el.style.width).toBe("40px");
    expect(el.style.background).toBe("rgba(255,255,255,0.3)");
  });
});

describe("applyCursorPosition", () => {
  it("writes left/top in pixels", () => {
    const el = makeFakeElement();
    applyCursorPosition(el, 120, 340);
    expect(el.style.left).toBe("120px");
    expect(el.style.top).toBe("340px");
  });
});
