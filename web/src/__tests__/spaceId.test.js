// Pure-logic tests for resolveSpaceId — the query-param read used by
// App.svelte to pick which space to load, with a fallback to the published
// fixture space used for local dev/testing.

import { describe, it, expect } from "vitest";
import { resolveSpaceId, FIXTURE_SPACE_ID } from "../spaceId.js";

function makeFakeLocation(search) {
  return { search };
}

describe("resolveSpaceId", () => {
  it("reads the spaceId from the ?space= query param when present", () => {
    const id = resolveSpaceId(makeFakeLocation("?space=99999999-9999-9999-9999-999999999999"));
    expect(id).toBe("99999999-9999-9999-9999-999999999999");
  });

  it("falls back to the fixture space when no query param is present", () => {
    expect(resolveSpaceId(makeFakeLocation(""))).toBe(FIXTURE_SPACE_ID);
  });

  it("falls back to the fixture space when location is unavailable (SSR/test)", () => {
    expect(resolveSpaceId(null)).toBe(FIXTURE_SPACE_ID);
  });

  it("falls back to the fixture space for an empty ?space= value", () => {
    expect(resolveSpaceId(makeFakeLocation("?space="))).toBe(FIXTURE_SPACE_ID);
  });
});
