---
name: svelte-ui
description: Use when working on Svelte components: ThreeCanvas, ConsentBanner, GestureOnboarding, CursorIndicator, ProductCard, FallbackControls, or Zustand stores.
---

# Atelier — Agent Skill: Svelte UI Shell

> Load this skill when working on the Svelte frontend — UI shell, product cards, consent banner, onboarding, brand selector.
> Compatible with: Claude Code, Claude Cowork, GitHub Copilot

---

## What You Are Building

The Svelte shell wraps the Three.js canvas and owns everything the customer sees outside the 3D space — the consent banner, gesture onboarding animation, product card layers, and the subtle cursor indicator. The shell is invisible when the experience is working correctly.

Svelte 5 with Vite. No React. No Vue. No additional UI framework on top of Svelte.

---

## Core Principle

The UI shell must never compete with the 3D space for attention. If the user is looking at a UI element, something has gone wrong with the experience. Every component should aim to be noticed as little as possible.

---

## Component Map

```
App.svelte                    — Root. Mounts canvas, wires gesture engine, manages session state.
  ├── ThreeCanvas.svelte      — Canvas element. Three.js attaches here. No Svelte logic inside.
  ├── ConsentBanner.svelte    — Camera permission request. First thing user sees.
  ├── GestureOnboarding.svelte — SVG animation. Plays once after consent. Auto-dismisses.
  ├── CursorIndicator.svelte  — Gesture state circle. Bottom-right. Always visible post-onboarding.
  ├── ProductCard.svelte      — Three-layer card. Positioned by Three.js, rendered in HTML.
  └── FallbackControls.svelte — Mouse/trackpad UI. Activates when tracking is lost.
```

---

## State Management (Zustand)

```javascript
// stores/session.js — single source of truth
import { create } from 'zustand'

export const useSession = create((set) => ({
  // Consent
  cameraConsented: false,
  fallbackMode: false,

  // Tracking
  trackingActive: false,
  gestureIntent: 'idle', // idle | pan | zoom | select | deep-inspect

  // Space
  spaceId: null,
  spaceConfig: null,
  spaceLoaded: false,

  // Product interaction
  activeProductId: null,
  cardLayer: null, // null | 'initial' | 'detail' | 'deep'

  // Actions
  setConsented: () => set({ cameraConsented: true }),
  setFallback: () => set({ fallbackMode: true, trackingActive: false }),
  setIntent: (intent) => set({ gestureIntent: intent }),
  setActiveProduct: (id, layer) => set({ activeProductId: id, cardLayer: layer }),
  clearActiveProduct: () => set({ activeProductId: null, cardLayer: null }),
}))
```

Never put Three.js objects, Three.js scene references, or MediaPipe objects in Zustand. These are not serialisable and will break the store. Pass them through context or module-level singletons.

---

## ThreeCanvas Component

```svelte
<!-- ThreeCanvas.svelte -->
<!-- This component is deliberately thin. Three.js owns the canvas. -->
<script>
  import { onMount, onDestroy } from 'svelte'
  import { initScene, destroyScene } from '../three/scene.js'

  let canvas

  onMount(() => {
    initScene(canvas)
  })

  onDestroy(() => {
    destroyScene()
  })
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
```

No Svelte reactivity touching the canvas. No `$:` statements that trigger canvas re-renders. Three.js runs its own loop.

---

## ProductCard Component

Cards are positioned absolutely, anchored to product world position updated by the renderer each frame.

```svelte
<!-- ProductCard.svelte -->
<script>
  export let product    // product config from space JSON
  export let layer      // 'initial' | 'detail' | 'deep'
  export let position   // { x, y } screen coordinates from Three.js projection
</script>

<div
  class="card"
  class:layer-detail={layer === 'detail'}
  class:layer-deep={layer === 'deep'}
  style="left: {position.x}px; top: {position.y}px"
>
  <!-- Layer 1: always visible when card is shown -->
  <h2 class="product-name">{product.card.layers.initial.title}</h2>
  <p class="product-story">{product.card.layers.initial.story}</p>
  <p class="product-material">{product.card.layers.initial.material}</p>

  <!-- Layer 2: visible at 'detail' and 'deep' -->
  {#if layer === 'detail' || layer === 'deep'}
    <hr class="separator" />
    <p class="product-description">{product.card.layers.detail.description}</p>
    <p class="product-colorways">{product.card.layers.detail.colorways.join(' · ')}</p>
    <p class="product-price">{product.card.layers.detail.price}</p>
    <a class="product-cta" href={product.pdpUrl} target="_blank">Explore →</a>
  {/if}

  <!-- Layer 3: visible only at 'deep' -->
  {#if layer === 'deep'}
    <hr class="separator" />
    <p class="craft-note">{product.card.layers.deep.craftNote}</p>
    <p class="origin">{product.card.layers.deep.origin}</p>
  {/if}
</div>

<style>
  .card {
    position: absolute;
    transform: translate(-50%, -110%);
    width: 280px;
    padding: 24px;
    background: rgba(10, 10, 10, 0.72);
    backdrop-filter: blur(24px) saturate(180%);
    -webkit-backdrop-filter: blur(24px) saturate(180%);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 12px;
    pointer-events: none; /* gesture engine owns input */
    animation: cardIn 400ms ease-out forwards;
  }

  @keyframes cardIn {
    from { opacity: 0; transform: translate(-50%, -118%); }
    to   { opacity: 1; transform: translate(-50%, -110%); }
  }

  .product-name    { font-family: Georgia, serif; font-size: 18px; font-weight: 300; color: rgba(255,255,255,0.95); margin: 0 0 8px; }
  .product-story   { font-size: 12px; color: rgba(255,255,255,0.65); margin: 0 0 4px; line-height: 1.5; }
  .product-material{ font-size: 11px; color: rgba(255,255,255,0.40); margin: 0; }
  .separator       { border: none; border-top: 1px solid rgba(255,255,255,0.08); margin: 16px 0; }
  .product-price   { font-size: 16px; font-weight: 300; color: rgba(255,255,255,0.90); }
  .product-cta     { font-size: 12px; color: rgba(255,255,255,0.55); text-decoration: none; }
  .craft-note      { font-size: 11px; color: rgba(255,255,255,0.50); line-height: 1.6; font-style: italic; }
  .origin          { font-size: 10px; color: rgba(255,255,255,0.35); }
</style>
```

---

## Animation Rules

| Element | In | Out | Duration | Easing |
|---|---|---|---|---|
| Card appears | opacity 0→1, translateY +8px→0 | opacity 1→0 | 400ms in / 300ms out | ease-out / ease-in |
| Card layer transition | content cross-fade | — | 250ms | ease-in-out |
| Consent banner | opacity 0→1 | opacity 1→0 | 600ms | ease-out |
| Onboarding | plays once, auto-dismiss | opacity 1→0 | 3000ms total | — |
| Cursor indicator | opacity 0→1 | — | 200ms | ease-out |

No spring physics. No bounce. No scale transforms. These feel playful — wrong register for luxury.

---

## What You Never Do

- Never put Three.js objects in Svelte stores or reactive state
- Never use Svelte transitions on the canvas element
- Never let card components intercept pointer or touch events — `pointer-events: none` always
- Never add a loading percentage counter or spinner text visible to the customer
- Never add any UI element not listed in the component map without a product decision
- Never use bold font weight in product cards
- Never use icon libraries — text and SVG only
