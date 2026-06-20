import { describe, it, expect } from "vitest";
import { GestureSmoother } from "../GestureSmoother.js";

describe("GestureSmoother", () => {
  it("seeds the first sample as-is (no prior history to average against)", () => {
    const smoother = new GestureSmoother({ factor: 0.12 });
    const result = smoother.smooth({ x: 0.5, y: 0.4 });
    expect(result.x).toBeCloseTo(0.5, 10);
    expect(result.y).toBeCloseTo(0.4, 10);
  });

  it("applies the exact rolling-average formula from the domain spec", () => {
    const smoother = new GestureSmoother({ factor: 0.12 });
    smoother.smooth({ x: 0.5, y: 0.5 }); // seed
    const result = smoother.smooth({ x: 0.6, y: 0.5 });
    // smoothedX = current*factor + previousSmoothed*(1-factor)
    const expectedX = 0.6 * 0.12 + 0.5 * 0.88;
    expect(result.x).toBeCloseTo(expectedX, 10);
  });

  it("dampens a single noisy spike rather than tracking it 1:1 (jitter removal)", () => {
    const smoother = new GestureSmoother({ factor: 0.12 });
    smoother.smooth({ x: 0.5, y: 0.5 });
    const spike = smoother.smooth({ x: 0.9, y: 0.5 });
    expect(spike.x).toBeLessThan(0.9);
    expect(spike.x).toBeGreaterThan(0.5);
  });

  it("converges toward a sustained new value over repeated frames", () => {
    const smoother = new GestureSmoother({ factor: 0.12 });
    let result = smoother.smooth({ x: 0.2, y: 0.2 });
    for (let i = 0; i < 50; i++) {
      result = smoother.smooth({ x: 0.8, y: 0.8 });
    }
    expect(result.x).toBeCloseTo(0.8, 2);
    expect(result.y).toBeCloseTo(0.8, 2);
  });

  it("passes through non-position fields untouched", () => {
    const smoother = new GestureSmoother({ factor: 0.12 });
    smoother.smooth({ x: 0.5, y: 0.5, confidence: 0.95, holdDurationMs: 800 });
    const result = smoother.smooth({ x: 0.6, y: 0.5, confidence: 0.97, holdDurationMs: 1600 });
    // Smoothing must never touch confidence or hold-duration timers.
    expect(result.confidence).toBe(0.97);
    expect(result.holdDurationMs).toBe(1600);
  });

  it("resets internal state so the next sample is treated as a fresh seed", () => {
    const smoother = new GestureSmoother({ factor: 0.12 });
    smoother.smooth({ x: 0.9, y: 0.9 });
    smoother.reset();
    const result = smoother.smooth({ x: 0.1, y: 0.1 });
    expect(result.x).toBeCloseTo(0.1, 10);
    expect(result.y).toBeCloseTo(0.1, 10);
  });

  it("defaults to factor 0.12 and frames 8 per the domain spec", () => {
    const smoother = new GestureSmoother();
    expect(smoother.factor).toBe(0.12);
    expect(smoother.frames).toBe(8);
  });

  it("honours a custom factor/frames from spaceConfig.navigation", () => {
    const smoother = new GestureSmoother({ factor: 0.5, frames: 4 });
    expect(smoother.factor).toBe(0.5);
    expect(smoother.frames).toBe(4);
  });
});
