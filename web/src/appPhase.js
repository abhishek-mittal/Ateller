// Pure decision logic for App.svelte's phase state machine, extracted so the
// consent/onboarding branching is unit-testable without mounting Svelte.
//
// Phases: 'loading' | 'error' | 'consent' | 'onboard' | 'active'
//   loading -> session token fetch in flight
//   error   -> session fetch failed
//   consent -> ConsentBanner shown, blocks everything
//   onboard -> GestureOnboarding shown (consent given, never seen onboarding)
//   active  -> ThreeCanvas + gesture engine running
//
// Per __specs__/tasks/T010-svelte-shell.md acceptance criteria:
//   - "Enable camera" -> banner disappears, onboarding appears (unless
//     onboarding was already completed/seen on a prior visit)
//   - "Browse without gestures" -> banner disappears, no camera access,
//     ThreeCanvas loads directly (skips onboarding entirely — there is
//     nothing to onboard if there are no gestures)
//   - Onboarding completes -> ThreeCanvas loads
//   - Second visit (localStorage set) -> onboarding is skipped

/**
 * Decides the next phase after the customer has made a consent choice.
 * @param {{cameraConsent: boolean, onboardingComplete: boolean}} state - current session store state
 * @param {boolean} onboardingAlreadySeen - localStorage `atelier_onboarding === '1'` read
 * @returns {'onboard'|'active'}
 */
export function nextPhaseAfterConsent(state, onboardingAlreadySeen) {
  const { cameraConsent, onboardingComplete } = state;
  if (cameraConsent && !onboardingComplete && !onboardingAlreadySeen) {
    return "onboard";
  }
  return "active";
}
