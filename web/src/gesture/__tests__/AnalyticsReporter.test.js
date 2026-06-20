import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AnalyticsReporter } from "../AnalyticsReporter.js";

function makeFetch({ ok = true, status = 200 } = {}) {
  return vi.fn().mockResolvedValue({ ok, status });
}

describe("AnalyticsReporter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("queues events without sending when there is no session token yet", () => {
    const fetchImpl = makeFetch();
    const reporter = new AnalyticsReporter({ getSessionToken: () => null, fetchImpl });

    reporter.trackDwell("prod-1", 1500);
    reporter.trackZoom("prod-1", 0.8);
    reporter._flush();

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(reporter.queueLength).toBe(2);
  });

  it("caps the queue at 100 events, dropping the oldest", () => {
    const reporter = new AnalyticsReporter({ getSessionToken: () => null, fetchImpl: makeFetch() });

    for (let i = 0; i < 105; i++) {
      reporter.trackDwell(`prod-${i}`, 100);
    }

    expect(reporter.queueLength).toBe(100);
  });

  it("sends the batch as POST /events/batch once a session token is available", () => {
    const fetchImpl = makeFetch();
    const reporter = new AnalyticsReporter({ getSessionToken: () => "tok-123", fetchImpl });

    reporter.trackDwell("prod-1", 1500);
    reporter.trackCardLayer("prod-1", "detail");
    reporter._flush();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe("/events/batch");
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer tok-123");

    const body = JSON.parse(options.body);
    expect(body.events).toEqual([
      { type: "dwell", productId: "prod-1", durationMs: 1500 },
      { type: "card_layer", productId: "prod-1", layer: "detail" },
    ]);
  });

  it("never includes coordinates or landmark data in any event shape", () => {
    const fetchImpl = makeFetch();
    const reporter = new AnalyticsReporter({ getSessionToken: () => "tok-123", fetchImpl });

    reporter.trackDwell("prod-1", 1500);
    reporter.trackZoom("prod-1", 0.4);
    reporter.trackCardLayer("prod-1", "deep");
    reporter._flush();

    const [, options] = fetchImpl.mock.calls[0];
    const body = JSON.parse(options.body);
    for (const event of body.events) {
      expect(event).not.toHaveProperty("x");
      expect(event).not.toHaveProperty("y");
      expect(event).not.toHaveProperty("landmarks");
      expect(Object.keys(event).sort()).not.toContain("coordinates");
    }
  });

  it("empties the queue immediately after handing it off to send (no double-send)", () => {
    const fetchImpl = makeFetch();
    const reporter = new AnalyticsReporter({ getSessionToken: () => "tok-123", fetchImpl });

    reporter.trackDwell("prod-1", 1500);
    reporter._flush();

    expect(reporter.queueLength).toBe(0);
  });

  it("retries once after 5s on network failure, then succeeds if the retry works", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    const reporter = new AnalyticsReporter({ getSessionToken: () => "tok-123", fetchImpl });

    reporter.trackDwell("prod-1", 1500);
    reporter._flush();
    await Promise.resolve(); // let the first failed fetch's promise settle
    await Promise.resolve();

    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("discards the batch after the retry also fails (never accumulates unboundedly)", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    const reporter = new AnalyticsReporter({ getSessionToken: () => "tok-123", fetchImpl });

    reporter.trackDwell("prod-1", 1500);
    reporter._flush();
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(5000);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // Queue was already cleared on flush; nothing should have been re-added.
    expect(reporter.queueLength).toBe(0);
  });

  it("starts and stops a 10-second flush interval via start()/stop()", () => {
    vi.useFakeTimers();
    const setIntervalSpy = vi.spyOn(global, "setInterval");
    const reporter = new AnalyticsReporter({ getSessionToken: () => "tok-123", fetchImpl: makeFetch() });

    reporter.start();
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 10_000);

    reporter.stop();
    setIntervalSpy.mockRestore();
  });
});
