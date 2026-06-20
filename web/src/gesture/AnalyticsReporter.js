// AnalyticsReporter — batches the ONLY three analytics events this product
// ever sends to a server: dwell, zoom (depth, not coordinates), card_layer.
//
// Hard rule: never send landmark arrays, hand/camera coordinates, or any x/y/
// z position data. The event shapes below are exhaustive — do not extend them.
//
//   { type: 'dwell',      productId, durationMs }
//   { type: 'zoom',       productId, depth }
//   { type: 'card_layer', productId, layer: 'initial' | 'detail' | 'deep' }
//
// Behaviour (per T008 task spec):
//   - Batches in memory, flushes via POST /events/batch every 10 seconds.
//   - If cameraConsent is false, this reporter must never be invoked by
//     callers (GestureEngine enforces this) — this class does not itself
//     read the session store's consent flag a second time, to keep it a pure
//     batching/transport utility, but it DOES require a sessionToken before
//     it will send anything over the wire.
//   - If no sessionToken yet: events queue (not sent), capped at 100. Once a
//     token becomes available the queue is flushed on the next tick.
//   - On network failure: retry the same batch once after 5s; if that retry
//     also fails, discard the batch (never accumulate unboundedly).

const FLUSH_INTERVAL_MS = 10_000;
const RETRY_DELAY_MS = 5_000;
const MAX_QUEUE_SIZE = 100;
const EVENTS_ENDPOINT = "/events/batch";

export class AnalyticsReporter {
  /**
   * @param {object} options
   * @param {() => string|null} options.getSessionToken - returns current session token, or null
   * @param {typeof fetch} [options.fetchImpl] - injectable for tests
   * @param {(fn: () => void, ms: number) => any} [options.setTimeoutImpl]
   * @param {(handle: any) => void} [options.clearTimeoutImpl]
   * @param {string} [options.endpoint]
   */
  constructor({
    getSessionToken,
    fetchImpl = (...args) => fetch(...args),
    setTimeoutImpl = (fn, ms) => setTimeout(fn, ms),
    clearTimeoutImpl = (handle) => clearTimeout(handle),
    endpoint = EVENTS_ENDPOINT,
  }) {
    this._getSessionToken = getSessionToken;
    this._fetch = fetchImpl;
    this._setTimeout = setTimeoutImpl;
    this._clearTimeout = clearTimeoutImpl;
    this._endpoint = endpoint;

    this._queue = [];
    this._flushTimer = null;
  }

  start() {
    if (this._flushTimer) return;
    this._flushTimer = setInterval(() => this._flush(), FLUSH_INTERVAL_MS);
  }

  stop() {
    if (this._flushTimer) {
      clearInterval(this._flushTimer);
      this._flushTimer = null;
    }
  }

  trackDwell(productId, durationMs) {
    this._enqueue({ type: "dwell", productId, durationMs });
  }

  trackZoom(productId, depth) {
    this._enqueue({ type: "zoom", productId, depth });
  }

  trackCardLayer(productId, layer) {
    this._enqueue({ type: "card_layer", productId, layer });
  }

  _enqueue(event) {
    if (this._queue.length >= MAX_QUEUE_SIZE) {
      // Drop oldest to make room — never grow unboundedly.
      this._queue.shift();
    }
    this._queue.push(event);
  }

  _flush() {
    if (this._queue.length === 0) return;

    const token = this._getSessionToken();
    if (!token) {
      // No session token yet — keep queueing (already capped at 100 in
      // _enqueue). Try again on the next tick.
      return;
    }

    const batch = this._queue;
    this._queue = [];

    this._send(batch, token, { isRetry: false });
  }

  _send(batch, token, { isRetry }) {
    this._fetch(this._endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ events: batch }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`event-ingress responded ${res.status}`);
      })
      .catch(() => {
        if (isRetry) {
          // Already retried once — discard per spec (do not accumulate).
          return;
        }
        this._setTimeout(() => {
          const tokenNow = this._getSessionToken();
          if (!tokenNow) return; // can't retry without a token; discard
          this._send(batch, tokenNow, { isRetry: true });
        }, RETRY_DELAY_MS);
      });
  }

  /** Number of events currently queued (for tests/inspection). */
  get queueLength() {
    return this._queue.length;
  }
}
