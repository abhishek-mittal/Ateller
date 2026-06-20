// GestureSmoother — exponential rolling average applied ONLY to position
// values (x/y style fields). Never apply this to hold-duration timers — those
// need precise, unsmoothed timing (see IntentEmitter).
//
// Algorithm (per __specs__/domains/gesture-engine.md):
//   smoothedX = (currentX * factor) + (previousSmoothedX * (1 - factor))
//   smoothedY = (currentY * factor) + (previousSmoothedY * (1 - factor))
//
// `factor` and `frames` come from spaceConfig.navigation.smoothingFactor /
// .smoothingFrames. `frames` is exposed for callers that want a fixed-size
// window (e.g. averaging over the last N raw samples) but the default
// behaviour here is the exponential moving average described above, which is
// the formula in the spec and is O(1) per frame regardless of `frames`.

const DEFAULT_FACTOR = 0.12;
const DEFAULT_FRAMES = 8;

export class GestureSmoother {
  /**
   * @param {{factor?: number, frames?: number}} options
   */
  constructor({ factor = DEFAULT_FACTOR, frames = DEFAULT_FRAMES } = {}) {
    this.factor = factor;
    this.frames = frames;
    this._smoothed = null; // { x, y } | null
  }

  /**
   * Smooth a single {x, y} position sample. Any other fields on `position`
   * (e.g. confidence, timestamps, hold-duration counters) are passed through
   * untouched — only x/y are averaged.
   * @param {{x: number, y: number, [key: string]: any}} position
   * @returns {{x: number, y: number, [key: string]: any}}
   */
  smooth(position) {
    if (this._smoothed == null) {
      this._smoothed = { x: position.x, y: position.y };
      return { ...position, x: this._smoothed.x, y: this._smoothed.y };
    }

    const smoothedX =
      position.x * this.factor + this._smoothed.x * (1 - this.factor);
    const smoothedY =
      position.y * this.factor + this._smoothed.y * (1 - this.factor);

    this._smoothed = { x: smoothedX, y: smoothedY };

    return { ...position, x: smoothedX, y: smoothedY };
  }

  /** Reset internal state (e.g. when tracking is lost). */
  reset() {
    this._smoothed = null;
  }
}
