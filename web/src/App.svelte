<script>
  // Root component. Owns the customer-facing flow end to end, per
  // __specs__/tasks/T010-svelte-shell.md "App.svelte":
  //
  //   1. On mount: fetch a session token from POST /spaces/{spaceId}/session,
  //      store it in useSessionStore.
  //   2. Show ConsentBanner first — blocks everything behind it.
  //   3. After consent: show GestureOnboarding if onboardingComplete is false.
  //   4. After onboarding (or if already complete): mount ThreeCanvas, start
  //      the gesture engine.
  //   5. Always render CursorIndicator once gestures are active.
  //
  // `phase` is a single explicit state machine driven by useSessionStore
  // (plus the one-time localStorage read for "onboarding already seen on a
  // prior visit", which the store alone cannot know on first mount) rather
  // than several independently-derived `$:` booleans, so there is exactly
  // one place that decides what is on screen.
  //
  //   loading  -> session token fetch in flight
  //   error    -> session fetch failed
  //   consent  -> ConsentBanner shown, blocks everything
  //   onboard  -> GestureOnboarding shown (consent given, never seen onboarding)
  //   active   -> ThreeCanvas + gesture engine running; CursorIndicator shown
  //               once gesturesActive flips true in the store
  //
  // GestureEngine is constructed here (not inside ThreeCanvas) because both
  // ThreeCanvas (to wire SceneManager's CameraController via
  // `deps.gestureEngine`) and CursorIndicator (to reflect live gesture state)
  // need the same instance. It is passed down as a plain prop, read once by
  // each child in onMount — not Svelte reactivity touching the canvas.
  import { onMount, onDestroy } from "svelte";
  import { useSessionStore } from "./stores/sessionStore.js";
  import { GestureEngine } from "./gesture/GestureEngine.js";
  import { resolveSpaceId } from "./spaceId.js";
  import { nextPhaseAfterConsent } from "./appPhase.js";
  import ThreeCanvas from "./components/ThreeCanvas.svelte";
  import ConsentBanner from "./components/ConsentBanner.svelte";
  import GestureOnboarding from "./components/GestureOnboarding.svelte";
  import CursorIndicator from "./components/CursorIndicator.svelte";

  const FIXTURE_BRAND_ID = "11111111-1111-1111-1111-111111111111";

  const { setSessionToken, setSpaceId, setBrandId } = useSessionStore.getState();

  const spaceId = resolveSpaceId();

  /** @type {'loading'|'error'|'consent'|'onboard'|'active'} */
  let phase = "loading";
  let gestureEngine = null;
  let gesturesActive = useSessionStore.getState().gesturesActive;

  const unsubscribe = useSessionStore.subscribe((state) => {
    gesturesActive = state.gesturesActive;
  });

  function onboardingAlreadySeen() {
    try {
      return localStorage.getItem("atelier_onboarding") === "1";
    } catch {
      return false;
    }
  }

  async function fetchSessionToken(id) {
    const response = await fetch(`/spaces/${id}/session`, { method: "POST" });
    if (!response.ok) {
      throw new Error(`session request failed: ${response.status}`);
    }
    return response.json();
  }

  async function ensureGestureEngineStarted() {
    if (gestureEngine) return;
    gestureEngine = new GestureEngine();
    await gestureEngine.init();
  }

  /** ConsentBanner has decided (either "enable" or "decline") — both write
   *  to the store via giveConsent()/declineConsent() before this fires.
   *  The engine is started here (not deferred to onboarding completion) so
   *  GestureOnboarding receives a live instance and can advance steps on
   *  real gesture intents, not just the 4s timer fallback. */
  async function handleConsentDecided() {
    await ensureGestureEngineStarted();
    const next = nextPhaseAfterConsent(useSessionStore.getState(), onboardingAlreadySeen());
    phase = next === "onboard" ? "onboard" : "active";
  }

  function handleOnboardingComplete() {
    phase = "active";
  }

  onMount(async () => {
    setSpaceId(spaceId);
    setBrandId(FIXTURE_BRAND_ID);

    try {
      const { sessionToken } = await fetchSessionToken(spaceId);
      setSessionToken(sessionToken);
      phase = "consent";
    } catch {
      phase = "error";
    }
  });

  onDestroy(() => {
    unsubscribe();
    gestureEngine?.dispose();
  });
</script>

<main class="app-root">
  {#if phase === "error"}
    <div class="session-error" role="alert">
      Unable to load this space. Please refresh and try again.
    </div>
  {:else if phase === "consent"}
    <ConsentBanner on:enable={handleConsentDecided} on:decline={handleConsentDecided} />
  {:else if phase === "onboard"}
    <GestureOnboarding {gestureEngine} on:complete={handleOnboardingComplete} />
  {:else if phase === "active"}
    <ThreeCanvas {spaceId} {gestureEngine} />
    {#if gesturesActive}
      <CursorIndicator {gestureEngine} />
    {/if}
  {/if}
</main>

<style>
  .app-root {
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    background: #000;
  }

  .session-error {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: Georgia, serif;
    font-weight: 400;
    font-size: 18px;
    color: rgba(255, 255, 255, 0.85);
    background: #000;
    text-align: center;
    padding: 0 24px;
  }
</style>
