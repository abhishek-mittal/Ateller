<script>
  // Deliberately thin, per __specs__/tasks/T010-svelte-shell.md
  // "ThreeCanvas.svelte" and __specs__/domains/svelte-ui.md. No Svelte
  // reactivity touches the canvas. Three.js is only ever imported inside
  // SceneManager.js and its siblings in /web/src/three/ — never here.
  //
  // `gestureEngine` and `productStore` are accepted as plain props (read
  // once, in onMount) so SceneManager can wire them into CameraController
  // via its constructor's `deps.gestureEngine` / `deps.productStore` (see
  // SceneManager.js's `loadSpace` -> `cameraController.connect(gestureEngine)`
  // and `new CameraController(camera, navigation, { productStore })`). This
  // is a pass-through, not reactivity: neither prop is read again after the
  // manager is created, and no `$:` statement depends on them.
  //
  // Per __specs__/tasks/T011-product-cards.md, ProductCard.svelte is a
  // sibling of this component under App.svelte (not nested inside it) — see
  // __specs__/domains/svelte-ui.md's component tree. App.svelte still needs
  // two things only this module has: the resolved space config (for product
  // card content/currency) and CardPositioner (for following the selected
  // product on screen). Both are exposed as exported functions so App.svelte
  // can call them via `bind:this` — never via Svelte reactivity reaching
  // into the canvas/scene.
  import { onMount, onDestroy } from "svelte";
  import { SceneManager } from "../three/SceneManager.js";

  export let spaceId;
  export let gestureEngine = null;
  export let productStore = null;
  /** Called once the space config has resolved, with the raw config
   *  (products[], meta.currency, ...) so App.svelte can feed ProductCard. */
  export let onSpaceLoaded = null;

  let canvas;
  let manager;
  let lods = [];

  onMount(async () => {
    manager = new SceneManager(canvas, canvas.parentElement, { gestureEngine, productStore });
    const result = await manager.loadSpace(spaceId);
    lods = result?.products ?? [];
    onSpaceLoaded?.(result?.config ?? null);
  });

  onDestroy(() => manager?.dispose());

  /** Registers a product card's root element with CardPositioner so it
   *  follows that product's world position every frame (T009's projection
   *  formula, applied via direct style.transform writes — never Svelte
   *  reactivity, which is too slow at 60fps). */
  export function trackCard(productId, cardEl) {
    const lod = lods.find((l) => l.userData?.productId === productId);
    if (!lod || !cardEl) return;
    manager?.cardPositioner?.track(productId, lod.position, cardEl);
  }

  export function untrackCard(productId) {
    manager?.cardPositioner?.untrack(productId);
  }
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
