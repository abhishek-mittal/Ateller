<script>
  // Deliberately thin, per __specs__/tasks/T010-svelte-shell.md
  // "ThreeCanvas.svelte" and __specs__/domains/svelte-ui.md. No Svelte
  // reactivity touches the canvas. Three.js is only ever imported inside
  // SceneManager.js and its siblings in /web/src/three/ — never here.
  //
  // `gestureEngine` is accepted as a plain prop (read once, in onMount) so
  // SceneManager can wire it into CameraController via its constructor's
  // `deps.gestureEngine` (see SceneManager.js's `loadSpace` →
  // `cameraController.connect(gestureEngine)`). This is a pass-through, not
  // reactivity: the prop is never read again after the manager is created,
  // and no `$:` statement depends on it.
  import { onMount, onDestroy } from "svelte";
  import { SceneManager } from "../three/SceneManager.js";

  export let spaceId;
  export let gestureEngine = null;

  let canvas;
  let manager;

  onMount(async () => {
    manager = new SceneManager(canvas, canvas.parentElement, { gestureEngine });
    await manager.loadSpace(spaceId);
  });

  onDestroy(() => manager?.dispose());
</script>

<canvas bind:this={canvas} />

<style>
  canvas {
    display: block;
    width: 100vw;
    height: 100vh;
    touch-action: none; /* gesture engine owns all touch */
  }
</style>
