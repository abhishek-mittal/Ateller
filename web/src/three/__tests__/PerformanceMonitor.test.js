import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PerformanceMonitor } from "../PerformanceMonitor.js";

function makeFakeRenderer({ drawCalls = 0, textures = 0 } = {}) {
  return {
    info: {
      render: { calls: drawCalls },
      memory: { textures, geometries: 0 },
    },
  };
}

describe("PerformanceMonitor.tick", () => {
  let warnSpy;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("never throws even when the renderer is null", () => {
    const monitor = new PerformanceMonitor(null);
    expect(() => monitor.tick()).not.toThrow();
  });

  it("never throws when renderer.info is malformed", () => {
    const monitor = new PerformanceMonitor({ info: null });
    expect(() => monitor.tick()).not.toThrow();
  });

  it("does not warn when draw calls are within budget", () => {
    const renderer = makeFakeRenderer({ drawCalls: 10 });
    const monitor = new PerformanceMonitor(renderer);
    monitor.tick();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("logs a structured warning when draw calls exceed the budget (50)", () => {
    const renderer = makeFakeRenderer({ drawCalls: 75 });
    const monitor = new PerformanceMonitor(renderer);
    monitor.tick();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const loggedJson = JSON.parse(warnSpy.mock.calls[0][0]);
    expect(loggedJson.level).toBe("warn");
    expect(loggedJson.message).toMatch(/draw call/i);
    expect(loggedJson.drawCalls).toBe(75);
  });

  it("logs a structured warning when GPU texture memory exceeds the 200MB budget", () => {
    // 4MB heuristic per texture x 60 textures = 240MB > 200MB budget
    const renderer = makeFakeRenderer({ textures: 60 });
    const monitor = new PerformanceMonitor(renderer);
    monitor.tick();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const loggedJson = JSON.parse(warnSpy.mock.calls[0][0]);
    expect(loggedJson.message).toMatch(/gpu texture memory/i);
  });

  it("throttles repeated warnings for the same metric within the throttle window", () => {
    let now = 0;
    const renderer = makeFakeRenderer({ drawCalls: 75 });
    const monitor = new PerformanceMonitor(renderer, { now: () => now });

    monitor.tick();
    now += 100; // well within the 2000ms throttle window
    monitor.tick();

    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("re-warns after the throttle window elapses", () => {
    let now = 0;
    const renderer = makeFakeRenderer({ drawCalls: 75 });
    const monitor = new PerformanceMonitor(renderer, { now: () => now });

    monitor.tick();
    now += 3000; // past the 2000ms throttle window
    monitor.tick();

    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it("flags a frame rate below the 30fps minimum after enough frames of history", () => {
    let now = 0;
    const renderer = makeFakeRenderer();
    const monitor = new PerformanceMonitor(renderer, { now: () => now });

    // Simulate ~15fps (66ms/frame) for enough frames to pass the warmup
    // window and let the smoothed fps estimate settle below 30.
    for (let i = 0; i < 30; i++) {
      now += 66;
      monitor.tick();
    }

    const fpsWarnings = warnSpy.mock.calls
      .map((call) => JSON.parse(call[0]))
      .filter((entry) => /frame rate/i.test(entry.message));

    expect(fpsWarnings.length).toBeGreaterThan(0);
  });

  it("does not flag fps during the initial warmup frames", () => {
    let now = 0;
    const renderer = makeFakeRenderer();
    const monitor = new PerformanceMonitor(renderer, { now: () => now });

    // First frame's delta is huge/undefined-ish; must not immediately warn.
    now += 1000;
    monitor.tick();

    const fpsWarnings = warnSpy.mock.calls
      .map((call) => JSON.parse(call[0]))
      .filter((entry) => /frame rate/i.test(entry.message));
    expect(fpsWarnings).toHaveLength(0);
  });
});

describe("PerformanceMonitor.checkPixelRatio", () => {
  let warnSpy;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("returns true and does not warn for pixelRatio <= 2", () => {
    const monitor = new PerformanceMonitor(null);
    expect(monitor.checkPixelRatio(1)).toBe(true);
    expect(monitor.checkPixelRatio(2)).toBe(true);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("returns false and warns for pixelRatio > 2", () => {
    const monitor = new PerformanceMonitor(null);
    expect(monitor.checkPixelRatio(3)).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe("PerformanceMonitor.getStats", () => {
  it("returns the most recent draw call / fps snapshot", () => {
    const renderer = makeFakeRenderer({ drawCalls: 12 });
    const monitor = new PerformanceMonitor(renderer, { now: () => 0 });
    monitor.tick();

    const stats = monitor.getStats();
    expect(stats.drawCalls).toBe(12);
    expect(typeof stats.fps).toBe("number");
  });
});
