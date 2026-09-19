# T010 — Svelte UI Shell

**Depends on:** T001, T008, T009  
**Agent skills:** `.claude/agents/svelte-ui.md`  
**Domain spec:** `__specs__/domains/svelte-ui.md`

---

## What to build

The full Svelte UI shell: App.svelte wiring, ConsentBanner, GestureOnboarding, and CursorIndicator. This task does not include the ProductCard (T011) or analytics (already in gesture engine).

---

## App.svelte

The root component. Responsible for:
1. On mount: fetch session token from `POST /spaces/{spaceId}/session`, store in session store
2. Show `ConsentBanner` first — block everything behind it
3. After consent: show `GestureOnboarding` if `onboardingComplete` is false
4. After onboarding (or if already complete): mount `ThreeCanvas`, start gesture engine
5. Always render `CursorIndicator` once gestures are active

State driven purely by `useSessionStore`.

---

## ThreeCanvas.svelte

Deliberately thin component. Do not add reactivity here.

```svelte
<script>
  import { onMount, onDestroy } from 'svelte'
  import { SceneManager } from '../three/SceneManager.js'

  let canvas
  let manager

  onMount(async () => {
    manager = new SceneManager(canvas, canvas.parentElement)
    await manager.loadSpace(spaceId)
  })

  onDestroy(() => manager?.dispose())
</script>

<canvas bind:this={canvas} />
```

Nothing else. No Svelte reactivity touching the canvas. No Three.js imports anywhere else.

---

## ConsentBanner.svelte

Full-screen overlay, centred content, dark semi-transparent background.

Content (exact copy from domain spec):
- Headline: "To navigate with your hands, we need camera access."
- Subtext: "Your camera stays on your device. Nothing is recorded or sent."
- Primary button: "Enable camera" → calls `giveConsent()`, hides banner
- Secondary button: "Browse without gestures" → calls `declineConsent()`, hides banner

Styles: `position: fixed`, `inset: 0`, `z-index: 100`, `background: rgba(0,0,0,0.85)`. Typography: Georgia serif headline, system sans subtext. No animations — instant show/hide based on `cameraConsent` state.

---

## GestureOnboarding.svelte

Shown after consent is given, if `onboardingComplete` is false.

Six steps as defined in domain spec. Each step:
- Large SVG animation in the centre
- Step description text below
- "Skip" button top right — jumps to step 6 then dismisses
- Auto-advances after 4 seconds or when gesture engine emits the relevant intent

On completion: `setOnboardingComplete()` in store, write `atelier_onboarding = '1'` to localStorage, hide component.

---

## CursorIndicator.svelte

A single `<div>` circle. Position updated via JavaScript directly (not Svelte reactivity — at 30fps, Svelte reactivity would cause layout thrashing).

```svelte
<script>
  import { onMount } from 'svelte'
  let el

  onMount(() => {
    gestureEngine.onRawPosition((x, y, confidence) => {
      // direct DOM update — bypass Svelte reactivity for performance
      el.style.left = x + 'px'
      el.style.top = y + 'px'
      el.style.opacity = confidence > 0.5 ? '1' : '0'
    })
  })
</script>

<div class="cursor" bind:this={el} />
```

---

## Acceptance criteria

- On first load: ConsentBanner is the only thing visible
- "Enable camera" → banner disappears, onboarding appears
- "Browse without gestures" → banner disappears, no camera access, ThreeCanvas loads directly
- Onboarding completes → ThreeCanvas loads, CursorIndicator appears
- Second visit (localStorage set): onboarding is skipped
- CursorIndicator follows hand position at 30fps with no visible lag
- All text in the UI uses Georgia serif for headings, system sans for body
