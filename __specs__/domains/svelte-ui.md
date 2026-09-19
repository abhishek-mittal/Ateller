# Domain Spec — Svelte UI Shell

**Location:** `/web/src/`  
**Skill file:** `.claude/agents/svelte-ui.md`

---

## What this module does

The Svelte layer is a thin shell. It owns: the consent banner, the gesture onboarding sequence, the cursor indicator, the product card HTML/CSS, and the fallback mouse controls. It does not own the 3D scene — that is Three.js's job. Svelte components read from Zustand stores and render UI. They never touch the canvas directly.

---

## Component tree

```
App.svelte
├── ThreeCanvas.svelte         ← mounts canvas, inits SceneManager, nothing else
├── ConsentBanner.svelte       ← shown before camera starts, blocks analytics
├── GestureOnboarding.svelte   ← 6-step tutorial, shown on first visit
├── CursorIndicator.svelte     ← circular gesture feedback indicator
├── ProductCard.svelte         ← three-layer card (initial / detail / deep)
└── FallbackControls.svelte    ← mouse/trackpad controls when gestures unavailable
```

---

## Zustand store schema

```js
// Session store — persists for life of page
const useSessionStore = create((set) => ({
  cameraConsent: false,       // has customer enabled camera
  gesturesActive: false,      // is MediaPipe running
  onboardingComplete: false,  // has onboarding been shown
  sessionToken: null,         // issued by space-api
  spaceId: null,
  brandId: null,

  giveConsent: () => set({ cameraConsent: true }),
  declineConsent: () => set({ cameraConsent: false }),
  setOnboardingComplete: () => set({ onboardingComplete: true }),
  setSessionToken: (token) => set({ sessionToken: token }),
}))

// Product store — active product interaction state
const useProductStore = create((set) => ({
  hoveredProductId: null,     // product camera is resting on
  selectedProductId: null,    // product in select/inspect state
  activeCardLayer: null,      // 'initial' | 'detail' | 'deep'

  setHovered: (id) => set({ hoveredProductId: id }),
  setSelected: (id) => set({ selectedProductId: id }),
  setCardLayer: (layer) => set({ activeCardLayer: layer }),
  clearSelection: () => set({ selectedProductId: null, activeCardLayer: null }),
}))
```

Three.js objects are **never** stored here. Only IDs and state flags.

---

## ConsentBanner

Shown immediately on space load, blocks everything behind it until customer chooses.

**Two choices:**
- "Enable camera" → sets `cameraConsent: true`, hides banner, starts GestureOnboarding
- "Browse without gestures" → sets `cameraConsent: false`, hides banner, shows FallbackControls

**Copy (exact):**
- Headline: "To navigate with your hands, we need camera access."
- Subtext: "Your camera stays on your device. Nothing is recorded or sent."
- Primary CTA: "Enable camera"
- Secondary: "Browse without gestures"

---

## GestureOnboarding

Six-step sequence. Shown after consent is given. Skipped if `onboardingComplete` is already true (localStorage).

Steps:
1. "Open your hand to start" — SVG animation of open palm
2. "Move your hand to look around" — panning demo
3. "Move both hands apart or together to zoom" — zoom demo
4. "Point to select a product" — index finger extend demo
5. "Pinch and hold to inspect closely" — pinch demo
6. "You're ready" — dismiss

Each step shows an SVG animation. Advance on successful gesture detection or after 4 seconds. Skip button visible at all times.

---

## CursorIndicator

A circle that follows the palm position, showing gesture confidence. Positioned using `position: fixed`, updated via JavaScript (not Svelte reactivity — too slow at 30fps).

States:
- Default: 40px circle, `rgba(255,255,255,0.3)`, no border
- Confident gesture: shrinks to 28px, border appears `rgba(255,255,255,0.8)`
- Select hold: fills with white, shrinks as hold timer progresses (progress ring)
- Idle (no hand): hidden

---

## ProductCard

Three layers, shown progressively. One card visible at a time (for the selected product).

**Initial layer** (shown after 1500ms dwell):
- Product name — Georgia serif, 18px, white, normal weight (never bold)
- Material — system sans, 13px, `rgba(255,255,255,0.6)`

**Detail layer** (shown on select gesture):
- Price — Georgia serif, 22px, white
- Dimensions — sans, 12px, `rgba(255,255,255,0.5)`
- Description — sans, 13px, white, max 120 chars
- Colour swatches (if provided)

**Deep layer** (shown on 1200ms pinch hold):
- Craft note — serif italic, 13px, `rgba(255,255,255,0.8)`, max 200 chars
- CTA button — "Reserve" or custom label, opens ctaUrl in new tab

**Card styles:**
```css
.product-card {
  background: rgba(10, 10, 10, 0.72);
  backdrop-filter: blur(24px);
  border-radius: 12px;
  width: 280px;
  padding: 20px;
  pointer-events: none;  /* never remove this */
  font-weight: 400;      /* never bold */
}
```

**Transitions:**
- Card appears: 400ms ease-out opacity + translateY(8px → 0)
- Card disappears: 300ms ease-in opacity
- Layer change: 200ms cross-fade
- Never: spring, bounce, scale pop

---

## What you never do in this module

- Never put Three.js objects, meshes, or geometries into Svelte stores
- Never add transitions or animations to the canvas element
- Never add `pointer-events` to product cards (always `none`)
- Never use bold font weight anywhere in product cards
- Never import Three.js in any Svelte component — only in `/web/src/three/`
- Never start the camera without checking `cameraConsent` from the store
