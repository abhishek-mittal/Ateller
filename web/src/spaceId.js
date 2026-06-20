// Resolves which space this page load is for. There is no router/multi-page
// app in scope for T010 — Atelier spaces are served at a single customer
// entry point per brand link, with the spaceId carried as a query param
// (e.g. https://app.atelier.example/?space=<uuid>), matching how brand-issued
// embed links work per docs/01-product/PRD.md.
//
// Falls back to the published fixture space used for local dev/testing
// (docs/02-technical/TECH-SPEC.md fixtures: brand
// 11111111-1111-1111-1111-111111111111, space
// 22222222-2222-2222-2222-222222222222) so `npm run dev` works out of the box
// without requiring a query param.
const FIXTURE_SPACE_ID = "22222222-2222-2222-2222-222222222222";

export function resolveSpaceId(location = typeof window !== "undefined" ? window.location : null) {
  if (!location) return FIXTURE_SPACE_ID;
  try {
    const params = new URLSearchParams(location.search);
    return params.get("space") || FIXTURE_SPACE_ID;
  } catch {
    return FIXTURE_SPACE_ID;
  }
}

export { FIXTURE_SPACE_ID };
