// Pure DOM-mutation helpers for CursorIndicator.svelte, extracted so the
// state->style mapping is unit-testable with a plain object standing in for
// an element (same pattern used by SceneManager.test.js — no jsdom
// dependency, see that file's header comment).
//
// States, exact per __specs__/domains/svelte-ui.md "CursorIndicator":
//   default     - 40px circle, rgba(255,255,255,0.3), no border
//   confident   - shrinks to 28px, border rgba(255,255,255,0.8)
//   select-hold - fills white, shrinks as hold timer progresses (progress ring)
//   idle        - hidden

export const CURSOR_STATES = ["default", "confident", "select-hold", "idle"];

const SELECT_HOLD_MIN_SIZE = 20;
const SELECT_HOLD_MAX_SIZE = 28;

/**
 * Mutates `el.style` directly for the given state. No Svelte reactivity
 * involved — called from raw DOM/gesture-engine event callbacks at up to
 * 30fps.
 * @param {{style: object}} el - real or fake element exposing a `style` object
 * @param {'default'|'confident'|'select-hold'|'idle'} state
 * @param {{progress?: number}} [extra] - progress: 0..1 hold-timer completion, used by 'select-hold'
 */
export function applyCursorState(el, state, extra = {}) {
  switch (state) {
    case "idle":
      el.style.opacity = "0";
      return;

    case "confident":
      el.style.opacity = "1";
      el.style.width = "28px";
      el.style.height = "28px";
      el.style.background = "rgba(255,255,255,0.3)";
      el.style.border = "1px solid rgba(255,255,255,0.8)";
      return;

    case "select-hold": {
      const progress = Math.min(1, Math.max(0, extra.progress ?? 0));
      const size =
        SELECT_HOLD_MAX_SIZE - (SELECT_HOLD_MAX_SIZE - SELECT_HOLD_MIN_SIZE) * progress;
      el.style.opacity = "1";
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.style.background = "rgba(255,255,255,1)";
      el.style.border = "none";
      return;
    }

    case "default":
    default:
      el.style.opacity = "1";
      el.style.width = "40px";
      el.style.height = "40px";
      el.style.background = "rgba(255,255,255,0.3)";
      el.style.border = "none";
  }
}

/**
 * Mutates `el.style.left`/`top` directly for the given pixel position.
 * Separated from applyCursorState so position updates (every mousemove /
 * frame) never have to re-derive visual state.
 */
export function applyCursorPosition(el, x, y) {
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
}
