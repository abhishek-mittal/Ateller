<script>
  // ProductCard — one card, three layers, per
  // __specs__/tasks/T011-product-cards.md "ProductCard.svelte" /
  // "Card layer content" / "CSS (exact values)" / "Transition timing".
  //
  // Only one card is ever shown — for `selectedProductId`. Content is
  // pulled from the space config product data: `products` (the resolved
  // array from GET /spaces/:spaceId, each entry carrying `card.initial` /
  // `card.detail` / `card.deep`) and `currency` (from `meta.currency`).
  // Both are passed down as plain props from ThreeCanvas/App — this
  // component never imports Three.js and never reaches into the scene
  // graph itself (per svelte-ui skill: "never import Three.js in any Svelte
  // component").
  //
  // Positioning: CardPositioner.js (T009) sets this card's `transform` via
  // direct DOM manipulation each frame (too fast for Svelte reactivity, same
  // reasoning as CursorIndicator) — see the `use:trackCardEl` action on the
  // card div below and ThreeCanvas.svelte's registration of that element
  // with the SceneManager's CardPositioner. This component owns layout
  // (top/left anchor at 0,0) and lets the transform translate it into place.
  //
  // Registration uses a Svelte action (not onMount/onDestroy on the
  // component) because the card <div> itself is created/destroyed by the
  // `{#if selectedProductId && product}` block below, independently of this
  // component's own mount/destroy — App.svelte mounts <ProductCard> once,
  // unconditionally, for the whole "active" phase, then the inner div comes
  // and goes every time a dwell/select cycle starts and ends. An action's
  // update/destroy functions fire exactly on that inner element's lifecycle.
  //
  // useProductStore is a Zustand VANILLA store (see stores/productStore.js
  // — `create()` from the plain "zustand" entry point, the same one
  // sessionStore.js uses). It is read here the same way App.svelte reads
  // useSessionStore: `.getState()` once, plus `.subscribe()` into plain
  // Svelte-reactive `let` bindings. It is NOT called as `useProductStore()`
  // — that invokes React's `useSyncExternalStoreWithSelector` internally
  // and throws outside a React tree (there is no React anywhere in this
  // app, per CLAUDE.md's locked stack: Svelte 5 + Zustand vanilla).
  import { onDestroy } from "svelte";
  import { useProductStore } from "../stores/productStore.js";

  /** @type {Array<object>} resolved `products` array from the space config */
  export let products = [];
  /** @type {string} ISO 4217 currency code from `meta.currency` */
  export let currency = "";
  /** @type {(productId: string, el: HTMLElement) => void} called once on mount with the
   *  selected productId and the card root, so the caller (App.svelte, via
   *  ThreeCanvas.trackCard) can register it with CardPositioner.track() */
  export let registerCardEl = null;
  /** @type {(productId: string, el: HTMLElement) => void} called on destroy so the
   *  caller can CardPositioner.untrack() */
  export let unregisterCardEl = null;

  let selectedProductId = useProductStore.getState().selectedProductId;
  let activeCardLayer = useProductStore.getState().activeCardLayer;

  const unsubscribeProductStore = useProductStore.subscribe((state) => {
    selectedProductId = state.selectedProductId;
    activeCardLayer = state.activeCardLayer;
  });

  // Tracks the previous visibility state so the exit (300ms ease-in) and
  // enter (400ms ease-out) transitions per the task spec's CSS apply on the
  // correct edge rather than every reactive re-render.
  let visibilityClass = "entering";
  let previousSelectedId = null;

  /**
   * Svelte action: registers the card div with CardPositioner (via
   * registerCardEl) the moment it's created, and unregisters it (via
   * unregisterCardEl) the moment it's destroyed. `productId` is captured
   * from the action's argument rather than the live `selectedProductId`
   * binding, so cleanup always unregisters the same id this exact element
   * was registered under, even if selectedProductId has since changed.
   */
  function trackCardEl(node, productId) {
    registerCardEl?.(productId, node);
    return {
      destroy() {
        unregisterCardEl?.(productId, node);
      },
    };
  }

  $: {
    if (selectedProductId && selectedProductId !== previousSelectedId) {
      visibilityClass = "entering";
      // Flip to visible on the next tick so the `entering` starting state
      // (opacity 0, translateY 8px) actually paints before transitioning —
      // a synchronous class swap would never trigger the CSS transition.
      requestAnimationFrame(() => {
        visibilityClass = "visible";
      });
    } else if (!selectedProductId && previousSelectedId) {
      visibilityClass = "exiting";
    }
    previousSelectedId = selectedProductId;
  }

  $: product = products.find((p) => p.id === selectedProductId) ?? null;

  onDestroy(() => unsubscribeProductStore());
</script>

{#if selectedProductId && product}
  <div
    use:trackCardEl={selectedProductId}
    class="product-card {visibilityClass}"
    class:layer-initial={activeCardLayer === "initial"}
    class:layer-detail={activeCardLayer === "detail"}
    class:layer-deep={activeCardLayer === "deep"}
  >
    {#if activeCardLayer === "initial"}
      <div class="layer initial">
        <p class="product-name">{product.card?.initial?.name}</p>
        <p class="product-material">{product.card?.initial?.material}</p>
      </div>
    {:else if activeCardLayer === "detail"}
      <div class="layer detail">
        <p class="product-price">{currency} {product.card?.detail?.price}</p>
        <p class="product-dims">{product.card?.detail?.dimensions}</p>
        <p class="product-desc">{product.card?.detail?.description}</p>
        {#if product.card?.detail?.colours?.length}
          <p class="product-colours">{product.card.detail.colours.join(" · ")}</p>
        {/if}
      </div>
    {:else if activeCardLayer === "deep"}
      <div class="layer deep">
        <p class="craft-note">{product.card?.deep?.craftNote}</p>
        <a
          href={product.card?.deep?.ctaUrl}
          target="_blank"
          rel="noopener"
          class="cta-btn"
        >
          {product.card?.deep?.ctaLabel}
        </a>
      </div>
    {/if}
  </div>
{/if}

<style>
  .product-card {
    position: absolute;
    top: 0;
    left: 0;
    width: 280px;
    padding: 20px 24px;
    background: rgba(10, 10, 10, 0.72);
    backdrop-filter: blur(24px);
    -webkit-backdrop-filter: blur(24px);
    border-radius: 12px;
    pointer-events: none;
    font-family: system-ui, -apple-system, sans-serif;
    font-weight: 400; /* never bold */
    color: #ffffff;
    transform-origin: top left;
    transition: opacity 400ms ease-out, transform 400ms ease-out;
  }

  .product-card.entering {
    opacity: 0;
    transform: translateY(8px);
  }

  .product-card.visible {
    opacity: 1;
    transform: translateY(0);
  }

  .product-card.exiting {
    transition: opacity 300ms ease-in;
    opacity: 0;
  }

  .layer {
    transition: opacity 200ms;
  }

  .product-name {
    font-family: Georgia, "Times New Roman", serif;
    font-size: 18px;
    font-weight: 400;
    margin: 0 0 6px;
  }

  .product-material {
    font-size: 13px;
    color: rgba(255, 255, 255, 0.6);
    margin: 0;
  }

  .product-price {
    font-family: Georgia, "Times New Roman", serif;
    font-size: 22px;
    font-weight: 400;
    margin: 0 0 8px;
  }

  .product-dims {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.5);
    margin: 0 0 8px;
  }

  .product-desc {
    font-size: 13px;
    line-height: 1.5;
    margin: 8px 0 0;
  }

  .product-colours {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.5);
    margin: 8px 0 0;
  }

  .craft-note {
    font-family: Georgia, "Times New Roman", serif;
    font-style: italic;
    font-size: 13px;
    color: rgba(255, 255, 255, 0.8);
    line-height: 1.6;
    margin: 0 0 16px;
  }

  .cta-btn {
    display: inline-block;
    padding: 10px 20px;
    border: 1px solid rgba(255, 255, 255, 0.4);
    border-radius: 4px;
    font-size: 13px;
    font-weight: 400;
    color: #ffffff;
    text-decoration: none;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    pointer-events: auto; /* CTA is the ONLY element with pointer events */
  }
</style>
