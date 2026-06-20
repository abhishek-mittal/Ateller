// PerformanceMonitor — tracks draw calls, GPU texture memory, and fps each
// frame, logging structured warnings when the performance budget (per
// __specs__/domains/three-js-renderer.md "Performance budget") is exceeded.
//
//   | Metric                          | Target  |
//   |---------------------------------|---------|
//   | Draw calls                      | < 50    |
//   | GPU texture memory              | < 200MB |
//   | Frame rate                      | 60fps target, 30fps minimum |
//   | Pixel ratio                     | Never exceed 2 |
//
// This module NEVER throws — a perf warning must never crash the experience.
// Logging is console-based but matches the zerolog-style structured pattern
// used across the Go services (level + message + key/value fields) so the
// same eyes reading server logs can read these without context-switching.
//
// Usage:
//   const monitor = new PerformanceMonitor(renderer)
//   // each frame, after renderer.render(...):
//   monitor.tick()

const DRAW_CALL_BUDGET = 50;
const GPU_MEMORY_BUDGET_BYTES = 200 * 1024 * 1024; // 200MB
const TARGET_FPS = 60;
const MIN_FPS = 30;

// Avoid spamming the console every single frame once a budget is exceeded —
// re-warn at most once per this many ms for a given metric.
const WARNING_THROTTLE_MS = 2000;

function structuredWarn(message, fields) {
  try {
    // zerolog-compatible shape: level, message, then key/value fields.
    // eslint-disable-next-line no-console
    console.warn(
      JSON.stringify({
        level: "warn",
        module: "three.PerformanceMonitor",
        message,
        ...fields,
      })
    );
  } catch {
    // Never let a logging failure affect the render loop.
  }
}

export class PerformanceMonitor {
  /**
   * @param {import('three').WebGLRenderer} renderer
   * @param {{now?: () => number}} [deps] - injectable clock for tests
   */
  constructor(renderer, deps = {}) {
    this._renderer = renderer ?? null;
    this._now = deps.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));

    this._lastFrameTime = this._now();
    this._fps = TARGET_FPS;
    this._frameCount = 0;

    this._lastWarnAt = {
      drawCalls: -Infinity,
      gpuMemory: -Infinity,
      fps: -Infinity,
      pixelRatio: -Infinity,
    };

    this._lastStats = {
      drawCalls: 0,
      gpuMemoryBytes: 0,
      fps: TARGET_FPS,
    };
  }

  /** Call once per frame, after the scene has rendered. Never throws. */
  tick() {
    try {
      this._tickInternal();
    } catch (err) {
      // Defensive: a perf-tracking bug must never break the render loop.
      structuredWarn("performance monitor tick failed", {
        error: err?.message ?? String(err),
      });
    }
  }

  _tickInternal() {
    const now = this._now();
    const deltaMs = now - this._lastFrameTime;
    this._lastFrameTime = now;
    this._frameCount += 1;

    if (deltaMs > 0) {
      const instantFps = 1000 / deltaMs;
      // Light exponential smoothing so a single slow frame doesn't trigger a
      // false-positive warning.
      this._fps = this._fps * 0.9 + instantFps * 0.1;
    }

    const info = this._renderer?.info;
    const drawCalls = info?.render?.calls ?? 0;
    const gpuMemoryBytes = this._estimateTextureMemory(info);

    this._lastStats = {
      drawCalls,
      gpuMemoryBytes,
      fps: this._fps,
    };

    if (drawCalls > DRAW_CALL_BUDGET) {
      this._warnThrottled("drawCalls", now, "draw call budget exceeded", {
        drawCalls,
        budget: DRAW_CALL_BUDGET,
      });
    }

    if (gpuMemoryBytes > GPU_MEMORY_BUDGET_BYTES) {
      this._warnThrottled("gpuMemory", now, "GPU texture memory budget exceeded", {
        gpuMemoryMB: Math.round(gpuMemoryBytes / (1024 * 1024)),
        budgetMB: Math.round(GPU_MEMORY_BUDGET_BYTES / (1024 * 1024)),
      });
    }

    // Only start judging fps once we have a handful of frames of history —
    // the very first frames are noisy (asset decode, GC, etc).
    if (this._frameCount > 10 && this._fps < MIN_FPS) {
      this._warnThrottled("fps", now, "frame rate below minimum budget", {
        fps: Math.round(this._fps * 10) / 10,
        minimum: MIN_FPS,
        target: TARGET_FPS,
      });
    }
  }

  _estimateTextureMemory(info) {
    // three.js's renderer.info does not expose byte-accurate GPU memory, only
    // counts (info.memory.textures, info.memory.geometries). We track texture
    // *count* against a heuristic budget-correlated number so the warning
    // still fires on runaway texture growth, without pretending to have an
    // exact byte reading WebGL doesn't expose.
    const textureCount = info?.memory?.textures ?? 0;
    // Heuristic: assume an average of 4MB per active texture (covers a
    // typical 2K PBR texture set: albedo/normal/roughness/AO at moderate
    // compression). This is intentionally conservative — see module doc.
    const ASSUMED_BYTES_PER_TEXTURE = 4 * 1024 * 1024;
    return textureCount * ASSUMED_BYTES_PER_TEXTURE;
  }

  _warnThrottled(key, now, message, fields) {
    if (now - this._lastWarnAt[key] < WARNING_THROTTLE_MS) return;
    this._lastWarnAt[key] = now;
    structuredWarn(message, fields);
  }

  /** Verifies pixelRatio never exceeds 2; warns (never throws) otherwise. */
  checkPixelRatio(pixelRatio) {
    if (pixelRatio > 2) {
      structuredWarn("pixelRatio exceeds the hard cap of 2", { pixelRatio });
      return false;
    }
    return true;
  }

  getStats() {
    return { ...this._lastStats };
  }

  dispose() {
    this._renderer = null;
  }
}

export default PerformanceMonitor;
