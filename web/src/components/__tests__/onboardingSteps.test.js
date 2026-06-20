// Pure-logic tests for GestureOnboarding.svelte's step data and advancement
// rules. No Svelte/DOM involved — see onboardingSteps.js header comment for
// why this logic was extracted.

import { describe, it, expect } from "vitest";
import {
  ONBOARDING_STEPS,
  LAST_STEP_INDEX,
  AUTO_ADVANCE_MS,
  shouldAdvanceOnIntent,
  nextStepIndex,
} from "../onboardingSteps.js";

describe("ONBOARDING_STEPS", () => {
  it("defines exactly six steps, per domain spec", () => {
    expect(ONBOARDING_STEPS).toHaveLength(6);
    expect(LAST_STEP_INDEX).toBe(5);
  });

  it("has the exact copy text and order from the domain spec", () => {
    expect(ONBOARDING_STEPS.map((s) => s.text)).toEqual([
      "Open your hand to start",
      "Move your hand to look around",
      "Move both hands apart or together to zoom",
      "Point to select a product",
      "Pinch and hold to inspect closely",
      "You're ready",
    ]);
  });

  it("auto-advances after 4000ms", () => {
    expect(AUTO_ADVANCE_MS).toBe(4000);
  });
});

describe("shouldAdvanceOnIntent", () => {
  it("returns true when the intent matches the current step's mapped intent", () => {
    expect(shouldAdvanceOnIntent(1, "pan")).toBe(true); // step 2: pan
    expect(shouldAdvanceOnIntent(2, "zoom")).toBe(true); // step 3: zoom
    expect(shouldAdvanceOnIntent(3, "select")).toBe(true); // step 4: select
    expect(shouldAdvanceOnIntent(4, "deepInspect")).toBe(true); // step 5: deepInspect
  });

  it("returns false when the intent does not match the current step", () => {
    expect(shouldAdvanceOnIntent(1, "zoom")).toBe(false);
    expect(shouldAdvanceOnIntent(0, "pan")).toBe(false);
  });

  it("returns false for steps with no mapped intent (steps 1 and 6 — timer-only)", () => {
    expect(shouldAdvanceOnIntent(0, "pan")).toBe(false);
    expect(shouldAdvanceOnIntent(0, "idle")).toBe(false);
    expect(shouldAdvanceOnIntent(5, "select")).toBe(false);
  });

  it("returns false for an out-of-range step index", () => {
    expect(shouldAdvanceOnIntent(99, "pan")).toBe(false);
    expect(shouldAdvanceOnIntent(-1, "pan")).toBe(false);
  });
});

describe("nextStepIndex", () => {
  it("increments by one", () => {
    expect(nextStepIndex(0)).toBe(1);
    expect(nextStepIndex(3)).toBe(4);
  });

  it("clamps at the last step and does not wrap", () => {
    expect(nextStepIndex(LAST_STEP_INDEX)).toBe(LAST_STEP_INDEX);
    expect(nextStepIndex(LAST_STEP_INDEX + 5)).toBe(LAST_STEP_INDEX);
  });
});
