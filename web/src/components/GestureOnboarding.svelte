<script>
  // Six-step tutorial shown after consent, on first visit only (skipped if
  // `onboardingComplete` is already true / atelier_onboarding is set in
  // localStorage). Exact copy and step order per
  // __specs__/domains/svelte-ui.md "GestureOnboarding" and
  // __specs__/tasks/T010-svelte-shell.md "GestureOnboarding.svelte".
  //
  // Step data and advance-on-intent logic live in onboardingSteps.js so they
  // can be unit-tested without mounting this component.
  import { onMount, onDestroy, createEventDispatcher } from "svelte";
  import { useSessionStore } from "../stores/sessionStore.js";
  import {
    ONBOARDING_STEPS,
    LAST_STEP_INDEX,
    AUTO_ADVANCE_MS,
    shouldAdvanceOnIntent,
    nextStepIndex,
  } from "./onboardingSteps.js";

  export let gestureEngine = null;

  const dispatch = createEventDispatcher();
  const { setOnboardingComplete } = useSessionStore.getState();

  let stepIndex = 0;
  let timer = null;
  let unsubscribers = [];

  $: currentStep = ONBOARDING_STEPS[stepIndex];

  function clearTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleAutoAdvance() {
    clearTimer();
    timer = setTimeout(() => {
      advance();
    }, AUTO_ADVANCE_MS);
  }

  function advance() {
    if (stepIndex >= LAST_STEP_INDEX) {
      complete();
      return;
    }
    stepIndex = nextStepIndex(stepIndex);
  }

  function handleIntent(intentType) {
    if (shouldAdvanceOnIntent(stepIndex, intentType)) {
      advance();
    }
  }

  function handleSkip() {
    stepIndex = LAST_STEP_INDEX;
    complete();
  }

  function complete() {
    clearTimer();
    try {
      localStorage.setItem("atelier_onboarding", "1");
    } catch {
      // localStorage unavailable (private mode / disabled) — non-fatal,
      // onboarding will simply replay next visit.
    }
    setOnboardingComplete();
    dispatch("complete");
  }

  $: if (currentStep) {
    scheduleAutoAdvance();
  }

  onMount(() => {
    if (gestureEngine) {
      const intentTypes = ["pan", "zoom", "select", "deepInspect", "idle"];
      unsubscribers = intentTypes.map((type) =>
        gestureEngine.on(type, () => handleIntent(type))
      );
    }
  });

  onDestroy(() => {
    clearTimer();
    unsubscribers.forEach((unsub) => unsub?.());
  });
</script>

<div class="onboarding" role="dialog" aria-modal="true" aria-labelledby="onboarding-step-text">
  <button type="button" class="skip-btn" on:click={handleSkip}>Skip</button>

  <div class="onboarding-content">
    <div class="onboarding-svg" aria-hidden="true">
      {#if currentStep.svg === "open-hand"}
        <svg viewBox="0 0 100 100" width="120" height="120" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2">
          <path d="M30 60 L30 30 Q30 25 35 25 Q40 25 40 30 L40 55" />
          <path d="M40 55 L40 22 Q40 17 45 17 Q50 17 50 22 L50 55" />
          <path d="M50 55 L50 20 Q50 15 55 15 Q60 15 60 20 L60 55" />
          <path d="M60 55 L60 28 Q60 23 65 23 Q70 23 70 28 L70 58" />
          <path d="M30 60 Q30 75 50 80 Q65 82 70 70 L70 58" />
        </svg>
      {:else if currentStep.svg === "pan"}
        <svg viewBox="0 0 100 100" width="120" height="120" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2">
          <circle cx="50" cy="50" r="14" />
          <path d="M20 50 L8 50 M8 50 L14 44 M8 50 L14 56" />
          <path d="M80 50 L92 50 M92 50 L86 44 M92 50 L86 56" />
        </svg>
      {:else if currentStep.svg === "zoom"}
        <svg viewBox="0 0 100 100" width="120" height="120" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2">
          <circle cx="32" cy="50" r="10" />
          <circle cx="68" cy="50" r="10" />
          <path d="M44 50 L56 50 M56 50 L50 45 M56 50 L50 55" />
        </svg>
      {:else if currentStep.svg === "point"}
        <svg viewBox="0 0 100 100" width="120" height="120" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2">
          <path d="M45 65 L45 30 Q45 25 50 25 Q55 25 55 30 L55 65" />
          <circle cx="50" cy="20" r="4" fill="rgba(255,255,255,0.85)" />
          <path d="M45 65 Q45 78 60 78 Q72 78 72 65 L72 50" />
        </svg>
      {:else if currentStep.svg === "pinch"}
        <svg viewBox="0 0 100 100" width="120" height="120" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2">
          <path d="M35 35 L55 55" />
          <path d="M35 65 L55 55" />
          <circle cx="55" cy="55" r="6" fill="rgba(255,255,255,0.85)" />
          <circle cx="55" cy="55" r="16" stroke-dasharray="3 3" />
        </svg>
      {:else}
        <svg viewBox="0 0 100 100" width="120" height="120" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2">
          <circle cx="50" cy="50" r="30" />
          <path d="M38 50 L48 60 L64 40" />
        </svg>
      {/if}
    </div>

    <p id="onboarding-step-text" class="onboarding-text">{currentStep.text}</p>
  </div>
</div>

<style>
  .onboarding {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(0, 0, 0, 0.85);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .skip-btn {
    position: absolute;
    top: 24px;
    right: 24px;
    background: transparent;
    border: none;
    font-family:
      -apple-system,
      BlinkMacSystemFont,
      "Segoe UI",
      Roboto,
      sans-serif;
    font-weight: 400;
    font-size: 13px;
    color: rgba(255, 255, 255, 0.55);
    cursor: pointer;
  }

  .onboarding-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
  }

  .onboarding-svg {
    width: 120px;
    height: 120px;
  }

  .onboarding-text {
    font-family:
      -apple-system,
      BlinkMacSystemFont,
      "Segoe UI",
      Roboto,
      sans-serif;
    font-weight: 400;
    font-size: 16px;
    color: rgba(255, 255, 255, 0.9);
    text-align: center;
    max-width: 360px;
    margin: 0;
  }
</style>
