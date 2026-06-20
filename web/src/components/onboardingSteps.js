// Pure data + advancement logic for GestureOnboarding.svelte, kept out of the
// component so the step sequence and auto-advance rules are unit-testable
// without mounting Svelte/DOM (per __specs__/domains/svelte-ui.md and
// __specs__/tasks/T010-svelte-shell.md "GestureOnboarding").
//
// Six steps, each advances either:
//   - automatically after AUTO_ADVANCE_MS (4000ms), or
//   - immediately when the gesture engine emits that step's `intent`
//
// Step 1 ("open hand to start") has no corresponding gesture-engine intent
// (there is no "open palm" event emitted anywhere in the gesture pipeline —
// see GestureEngine.js's emitted types: pan, zoom, select, deepInspect, idle)
// so it only advances on the timer.

export const AUTO_ADVANCE_MS = 4000;

export const ONBOARDING_STEPS = [
  { id: 1, text: "Open your hand to start", svg: "open-hand", intent: null },
  { id: 2, text: "Move your hand to look around", svg: "pan", intent: "pan" },
  { id: 3, text: "Move both hands apart or together to zoom", svg: "zoom", intent: "zoom" },
  { id: 4, text: "Point to select a product", svg: "point", intent: "select" },
  { id: 5, text: "Pinch and hold to inspect closely", svg: "pinch", intent: "deepInspect" },
  { id: 6, text: "You're ready", svg: "ready", intent: null },
];

export const LAST_STEP_INDEX = ONBOARDING_STEPS.length - 1;

/**
 * Given the current step index and an incoming gesture-engine intent type,
 * returns true if that intent should advance the current step.
 * @param {number} stepIndex - 0-based index into ONBOARDING_STEPS
 * @param {string} intentType - 'pan' | 'zoom' | 'select' | 'deepInspect' | 'idle'
 */
export function shouldAdvanceOnIntent(stepIndex, intentType) {
  const step = ONBOARDING_STEPS[stepIndex];
  if (!step) return false;
  return step.intent === intentType;
}

/**
 * Returns the next step index, clamped at the last step (does not wrap or
 * auto-dismiss — dismissal is the caller's responsibility once stepIndex
 * reaches LAST_STEP_INDEX and the user confirms/times out on it).
 */
export function nextStepIndex(stepIndex) {
  return Math.min(stepIndex + 1, LAST_STEP_INDEX);
}
