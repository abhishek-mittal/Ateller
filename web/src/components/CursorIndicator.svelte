<script>
  // Single circle that follows the palm/cursor position. Position and visual
  // state are updated via direct DOM manipulation, NOT Svelte reactivity —
  // per __specs__/domains/svelte-ui.md "CursorIndicator" and
  // __specs__/tasks/T010-svelte-shell.md: at 30fps, Svelte reactivity would
  // cause layout thrashing.
  //
  // States (exact, per domain spec):
  //   default        - 40px circle, rgba(255,255,255,0.3), no border
  //   confident      - shrinks to 28px, border rgba(255,255,255,0.8)
  //   select-hold    - fills white, shrinks as hold timer progresses (progress ring)
  //   idle           - hidden (opacity 0)
  //
  // GestureEngine's real public API (per T008) has no per-frame screen-space
  // x/y broadcast — MediaPipeBridge's raw landmarks are private to
  // GestureEngine and never piped anywhere else (camera data must never leave
  // the gesture pipeline). So position-following uses real mouse coordinates
  // when input is in mouse-fallback mode (the only case where a screen-space
  // pointer position is meaningful), and visual *state* (default / confident
  // / select-hold / idle) follows the engine's emitted intents in both modes.
  import { onMount, onDestroy } from "svelte";
  import { applyCursorState, applyCursorPosition } from "./cursorIndicatorState.js";

  export let gestureEngine = null;

  let el;
  let unsubscribers = [];

  function setState(state, extra) {
    if (!el) return;
    applyCursorState(el, state, extra);
  }

  function handleMouseMove(e) {
    if (!el) return;
    applyCursorPosition(el, e.clientX, e.clientY);
  }

  onMount(() => {
    // Start hidden until the first confident gesture/mouse signal arrives.
    setState("idle");

    window.addEventListener("mousemove", handleMouseMove);

    if (!gestureEngine) {
      unsubscribers.push(() => window.removeEventListener("mousemove", handleMouseMove));
      return;
    }

    const onPan = () => setState("confident");
    const onZoom = () => setState("confident");
    const onSelect = () => setState("default");
    const onDeepInspect = () => setState("select-hold", { progress: 1 });
    const onIdle = () => setState("idle");

    unsubscribers = [
      gestureEngine.on("pan", onPan),
      gestureEngine.on("zoom", onZoom),
      gestureEngine.on("select", onSelect),
      gestureEngine.on("deepInspect", onDeepInspect),
      gestureEngine.on("idle", onIdle),
      () => window.removeEventListener("mousemove", handleMouseMove),
    ];
  });

  onDestroy(() => {
    unsubscribers.forEach((unsub) => unsub?.());
  });
</script>

<div class="cursor" bind:this={el}></div>

<style>
  .cursor {
    position: fixed;
    top: 0;
    left: 0;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.3);
    border: none;
    pointer-events: none;
    transform: translate(-50%, -50%);
    opacity: 0;
    transition: opacity 200ms ease-out;
    z-index: 80;
  }
</style>
