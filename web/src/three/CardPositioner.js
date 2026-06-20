// CardPositioner — projects tracked products' 3D world positions to 2D
// screen coordinates each frame, and updates the corresponding card div's
// CSS transform. Per T009 task spec exact formula:
//
//   const screenPos = worldPos.clone().project(camera)
//   const x = (screenPos.x * 0.5 + 0.5) * window.innerWidth
//   const y = (-screenPos.y * 0.5 + 0.5) * window.innerHeight
//   cardEl.style.transform = `translate(${x}px, ${y}px)`
//
// Cards are plain HTML divs (owned by the Svelte layer in T010/T011) — this
// module never creates or styles them beyond the transform, and never adds
// pointer-event handling (cards are always pointer-events: none; the gesture
// engine owns all input).
//
// This module holds no Three.js scene-graph objects of its own beyond the
// THREE.Vector3 world positions callers register — it never touches meshes,
// materials, or the renderer.

export class CardPositioner {
  constructor() {
    /** @type {Map<string, import('three').Vector3>} */
    this._trackedProducts = new Map();
    /** @type {Map<string, HTMLElement>} */
    this._cardEls = new Map();
  }

  /**
   * Start tracking a product's world position for card positioning.
   * @param {string} productId
   * @param {import('three').Vector3} worldPosition
   * @param {HTMLElement} cardEl - the card's root div; must already have
   *   pointer-events: none set by its owning component (T011 ProductCard).
   */
  track(productId, worldPosition, cardEl) {
    this._trackedProducts.set(productId, worldPosition);
    this._cardEls.set(productId, cardEl);
  }

  untrack(productId) {
    this._trackedProducts.delete(productId);
    this._cardEls.delete(productId);
  }

  untrackAll() {
    this._trackedProducts.clear();
    this._cardEls.clear();
  }

  isTracking(productId) {
    return this._trackedProducts.has(productId);
  }

  /**
   * Projects each tracked product's world position into normalised device
   * coordinates (NDC) and returns the screen-space pixel position. Exposed
   * separately from `update` so the projection math is independently
   * testable without a DOM.
   *
   * @param {import('three').Vector3} worldPos
   * @param {import('three').Camera} camera
   * @param {number} viewportWidth
   * @param {number} viewportHeight
   * @returns {{x: number, y: number}}
   */
  static project(worldPos, camera, viewportWidth, viewportHeight) {
    const screenPos = worldPos.clone().project(camera);
    const x = (screenPos.x * 0.5 + 0.5) * viewportWidth;
    const y = (-screenPos.y * 0.5 + 0.5) * viewportHeight;
    return { x, y };
  }

  /**
   * Call once per frame (after both renderers have rendered).
   * @param {import('three').Camera} camera
   */
  update(camera) {
    const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 0;
    const viewportHeight = typeof window !== "undefined" ? window.innerHeight : 0;

    for (const [productId, worldPos] of this._trackedProducts) {
      const cardEl = this._cardEls.get(productId);
      if (!cardEl) continue;

      const { x, y } = CardPositioner.project(worldPos, camera, viewportWidth, viewportHeight);
      cardEl.style.transform = `translate(${x}px, ${y}px)`;
    }
  }

  dispose() {
    this.untrackAll();
  }
}

export default CardPositioner;
