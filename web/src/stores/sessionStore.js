// Session store — persists for the life of the page.
//
// Minimal store for T008 (gesture engine). Full wiring into the Svelte UI
// shell (ConsentBanner, GestureOnboarding, etc.) happens in T010 — this file
// only implements the schema needed for GestureEngine / AnalyticsReporter to
// function: consent gate, gestures-active flag, and the session token used to
// authorize analytics POSTs.
//
// Schema per __specs__/domains/svelte-ui.md "Zustand store schema".
//
// Hard rule: never put MediaPipe output (landmarks, coordinates, video
// frames) in this store. Only primitive flags and IDs.
import { create } from "zustand";

export const useSessionStore = create((set) => ({
  cameraConsent: false, // has customer enabled camera
  gesturesActive: false, // is MediaPipe running
  onboardingComplete: false, // has onboarding been shown
  sessionToken: null, // issued by space-api
  spaceId: null,
  brandId: null,

  giveConsent: () => set({ cameraConsent: true }),
  declineConsent: () => set({ cameraConsent: false }),
  setOnboardingComplete: () => set({ onboardingComplete: true }),
  setSessionToken: (token) => set({ sessionToken: token }),
  setGesturesActive: (active) => set({ gesturesActive: active }),
  setSpaceId: (spaceId) => set({ spaceId }),
  setBrandId: (brandId) => set({ brandId }),
}));
