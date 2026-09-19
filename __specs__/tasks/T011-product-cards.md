# T011 — Product Cards

**Depends on:** T009, T010  
**Agent skills:** `.claude/agents/svelte-ui.md` + `.claude/agents/three-js-renderer.md`

---

## What to build

The `ProductCard.svelte` component with all three layers, and the wiring that connects gesture engine select/deepInspect events → product store → card visibility. Cards are positioned by `CardPositioner.js` (already built in T009).

---

## ProductCard.svelte

One card component, three layers. Only one card visible at a time (for `selectedProductId`).

```svelte
<script>
  import { useProductStore } from '../stores/productStore.js'
  const { selectedProductId, activeCardLayer } = useProductStore()
</script>

{#if $selectedProductId}
  <div class="product-card" class:layer-initial={$activeCardLayer === 'initial'}
                            class:layer-detail={$activeCardLayer === 'detail'}
                            class:layer-deep={$activeCardLayer === 'deep'}>
    <!-- content driven by activeCardLayer -->
  </div>
{/if}
```

---

## Card layer content

Pull card content from the space config product data (available in the product store after T009 loads the scene).

**Initial layer:**
```html
<div class="layer initial">
  <p class="product-name">{product.card.initial.name}</p>
  <p class="product-material">{product.card.initial.material}</p>
</div>
```

**Detail layer:**
```html
<div class="layer detail">
  <p class="product-price">{currency} {product.card.detail.price}</p>
  <p class="product-dims">{product.card.detail.dimensions}</p>
  <p class="product-desc">{product.card.detail.description}</p>
  <!-- colour swatches if provided -->
</div>
```

**Deep layer:**
```html
<div class="layer deep">
  <p class="craft-note">{product.card.deep.craftNote}</p>
  <a href={product.card.deep.ctaUrl} target="_blank" rel="noopener" class="cta-btn">
    {product.card.deep.ctaLabel}
  </a>
</div>
```

---

## CSS (exact values — do not deviate)

```css
.product-card {
  position: absolute;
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
}

.product-name {
  font-family: Georgia, 'Times New Roman', serif;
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
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 22px;
  font-weight: 400;
  margin: 0 0 8px;
}

.product-desc {
  font-size: 13px;
  line-height: 1.5;
  margin: 8px 0 0;
}

.craft-note {
  font-family: Georgia, 'Times New Roman', serif;
  font-style: italic;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.8);
  line-height: 1.6;
  margin: 0 0 16px;
}

.cta-btn {
  display: inline-block;
  padding: 10px 20px;
  border: 1px solid rgba(255,255,255,0.4);
  border-radius: 4px;
  font-size: 13px;
  font-weight: 400;
  color: #ffffff;
  text-decoration: none;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  pointer-events: auto; /* CTA is the ONLY element with pointer events */
}
```

---

## Transition timing

```css
.product-card {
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
```

Layer changes: 200ms opacity cross-fade only. No movement. No scale. No spring. No bounce.

---

## Gesture wiring

In `CameraController.js` (or `GestureEngine.js` — whichever owns product interaction):

- Camera dwells on a product for 1500ms → `useProductStore.setCardLayer('initial')`
- `select` intent fires on that product → `useProductStore.setCardLayer('detail')`
- `deepInspect` intent fires → `useProductStore.setCardLayer('deep')`
- Camera moves away from product → `useProductStore.clearSelection()`

---

## Acceptance criteria

- Hovering camera over a product for 1.5 seconds shows the Initial card
- Select gesture on a product shows the Detail card
- Deep inspect shows the Deep card with craft note and CTA button
- CTA button opens the brand URL in a new tab
- Moving camera away from product hides the card with a 300ms fade-out
- Card follows the product as camera pans (CardPositioner handles this)
- Zero bold text anywhere in the card
- Card never intercepts gesture events (pointer-events: none except CTA)
