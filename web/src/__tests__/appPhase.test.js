import { describe, it, expect } from "vitest";
import { nextPhaseAfterConsent } from "../appPhase.js";

describe("nextPhaseAfterConsent", () => {
  it("goes to onboarding when consent given, onboarding not yet complete, and never seen before", () => {
    const phase = nextPhaseAfterConsent(
      { cameraConsent: true, onboardingComplete: false },
      false
    );
    expect(phase).toBe("onboard");
  });

  it("skips onboarding and goes straight to active when consent declined", () => {
    const phase = nextPhaseAfterConsent(
      { cameraConsent: false, onboardingComplete: false },
      false
    );
    expect(phase).toBe("active");
  });

  it("skips onboarding when onboardingComplete is already true in the store", () => {
    const phase = nextPhaseAfterConsent(
      { cameraConsent: true, onboardingComplete: true },
      false
    );
    expect(phase).toBe("active");
  });

  it("skips onboarding on a second visit (localStorage atelier_onboarding already set)", () => {
    const phase = nextPhaseAfterConsent(
      { cameraConsent: true, onboardingComplete: false },
      true
    );
    expect(phase).toBe("active");
  });
});
