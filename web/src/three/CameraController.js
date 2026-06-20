// CameraController — subscribes to the gesture engine's pan/zoom/select/idle
// intent events and moves the camera TARGET (never the camera position
// directly — position follows target via a fixed look-at offset so the
// renderer never has to reconcile two independently-driven transforms).
//
// Per T009 task spec + __specs__/domains/three-js-renderer.md "Camera
// controller":
//
//   pan:  target.x += deltaX * panSpeed   (clamped to bounds, soft resistance)
//         target.y += deltaY * panSpeed
//   zoom: camera.fov += direction === 'in' ? -magnitude : magnitude
//         camera.fov clamped to [fovMin, fovMax]; updateProjectionMatrix()
//   select: raycast from normalised gesture coords, find intersecting LOD
//           object, trigger product selection via useProductStore
//   idle: if a product was hovered, clear hover state
//
// Soft boundary resistance: once the target is within 20% of a bound's max
// distance from center (i.e. at or beyond 80% of the way to the bound), an
// easeOut damping factor is applied to the incoming delta so the approach
// decelerates rather than hitting a hard wall. This matches
// docs/03-experience/SPACE-SCHEMA.md ("soft resistance at 80% of the
// boundary, hard stop at 100%") and the task spec's "within 20% of max bound"
// — both describe the same threshold (80% of the way from center to edge).
//
// This module NEVER stores Three.js objects in Zustand — only the resolved
// productId (a string) is ever passed to useProductStore.
//
// Ease-out only. No spring, no bounce, anywhere in this file.

import * as THREE from "three";

const DEFAULT_PAN_SPEED = 1.0;
const DEFAULT_ZOOM_SPEED = 1.0;
const DEFAULT_FOV_MIN = 30;
const DEFAULT_FOV_MAX = 90;
const DEFAULT_FOV = 60;

// Soft-resistance starts once the target is this fraction of the way from
// center to the bound on a given axis (80% per the domain spec).
const SOFT_RESISTANCE_START_FRACTION = 0.8;

/**
 * Classic ease-out curve (quadratic): fast at t=0, decelerating to 0 at t=1.
 * Used ONLY for damping pan deltas near boundaries — never for position
 * tweening/animation (no spring/bounce anywhere in this module).
 * @param {number} t - 0..1
 */
function easeOutQuad(t) {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - (1 - clamped) * (1 - clamped);
}

/**
 * Computes a damping multiplier (0..1) for movement further OUTWARD along
 * one axis, given the current position, the bound on that axis, and a
 * resistance start fraction. Movement back toward center is never damped.
 *
 * @param {number} position - current coordinate value
 * @param {number} delta - proposed change (signed)
 * @param {[number, number]} bound - [min, max] for this axis
 * @returns {number} damping multiplier to apply to `delta`
 */
function boundaryDampingMultiplier(position, delta, bound) {
  if (delta === 0) return 1;

  const [min, max] = bound;
  const center = (min + max) / 2;
  const halfRange = (max - min) / 2;
  if (halfRange <= 0) return 1;

  // Which edge is the delta pushing toward?
  const movingTowardMax = delta > 0;
  const edge = movingTowardMax ? max : min;
  const distanceFromCenter = movingTowardMax ? position - center : center - position;
  const fractionToEdge = distanceFromCenter / halfRange; // can exceed 1 if already past

  if (fractionToEdge < SOFT_RESISTANCE_START_FRACTION) return 1;

  // Inside the soft-resistance zone (last 20% before the edge): the closer
  // to the edge, the stronger the damping. At the edge itself, damping -> 0.
  const remainingFraction = Math.max(
    0,
    1 -
      (fractionToEdge - SOFT_RESISTANCE_START_FRACTION) /
        (1 - SOFT_RESISTANCE_START_FRACTION)
  );
  const damping = easeOutQuad(remainingFraction);

  // Guard against ever moving past the hard bound regardless of damping.
  const projected = position + delta * damping;
  if (movingTowardMax && projected > edge) {
    return Math.max(0, (edge - position) / delta);
  }
  if (!movingTowardMax && projected < edge) {
    return Math.max(0, (edge - position) / delta);
  }

  return damping;
}

export class CameraController {
  /**
   * @param {import('three').PerspectiveCamera} camera
   * @param {object} navigationConfig - space.navigation block
   * @param {object} [deps] - injectable deps for testing
   * @param {object} [deps.productStore] - Zustand product store (useProductStore).
   *   Optional: T010/T011 own this store; CameraController degrades to a
   *   no-op for selection state if it isn't provided yet.
   * @param {THREE.Object3D[]} [deps.raycastTargets] - LOD objects to raycast
   *   against; SceneManager/SpaceLoader keep this list updated as products load.
   */
  constructor(camera, navigationConfig = {}, deps = {}) {
    this._camera = camera;
    this._config = navigationConfig;
    this._productStore = deps.productStore ?? null;
    this._raycastTargets = deps.raycastTargets ?? [];
    this._raycaster = deps.raycaster ?? new THREE.Raycaster();

    this._panSpeed = navigationConfig.panSpeed ?? DEFAULT_PAN_SPEED;
    this._zoomSpeed = navigationConfig.zoomSpeed ?? DEFAULT_ZOOM_SPEED;
    this._gestureSensitivity = navigationConfig.gestureSensitivity ?? 1.0;
    this._fovMin = navigationConfig.fovMin ?? DEFAULT_FOV_MIN;
    this._fovMax = navigationConfig.fovMax ?? DEFAULT_FOV_MAX;

    const [targetX, targetY, targetZ] = navigationConfig.defaultCameraTarget ?? [0, 0, 0];
    this.target = new THREE.Vector3(targetX, targetY, targetZ);

    this.bounds = {
      x: [-Infinity, Infinity],
      y: [-Infinity, Infinity],
      z: [-Infinity, Infinity],
    };

    this._hoveredProductId = null;
    this._unsubscribers = [];
    this._gestureEngine = null;

    if (camera) {
      camera.fov = navigationConfig.fovDefault ?? DEFAULT_FOV;
      camera.updateProjectionMatrix?.();
    }
  }

  /** Sets camera movement bounds, typically from config.environment.bounds. */
  setBounds(bounds) {
    if (!bounds) return;
    this.bounds = {
      x: bounds.x ?? this.bounds.x,
      y: bounds.y ?? this.bounds.y,
      z: bounds.z ?? this.bounds.z,
    };
  }

  /** Replaces the list of objects select-raycasts are tested against. */
  setRaycastTargets(targets) {
    this._raycastTargets = targets ?? [];
  }

  /**
   * Subscribes to the gesture engine's intent events. Call once per
   * controller lifetime; `dispose()` removes all listeners.
   * @param {{on: (type: string, handler: Function) => Function}} gestureEngine
   */
  connect(gestureEngine) {
    this._gestureEngine = gestureEngine;
    this._unsubscribers.push(gestureEngine.on("pan", (e) => this._onPan(e)));
    this._unsubscribers.push(gestureEngine.on("zoom", (e) => this._onZoom(e)));
    this._unsubscribers.push(gestureEngine.on("select", (e) => this._onSelect(e)));
    this._unsubscribers.push(gestureEngine.on("idle", () => this._onIdle()));
  }

  _onPan({ deltaX = 0, deltaY = 0 } = {}) {
    const scale = this._panSpeed * this._gestureSensitivity;
    const rawDeltaX = deltaX * scale;
    const rawDeltaY = deltaY * scale;

    const dampedDeltaX = rawDeltaX * boundaryDampingMultiplier(this.target.x, rawDeltaX, this.bounds.x);
    const dampedDeltaY = rawDeltaY * boundaryDampingMultiplier(this.target.y, rawDeltaY, this.bounds.y);

    this.target.x = clamp(this.target.x + dampedDeltaX, this.bounds.x[0], this.bounds.x[1]);
    this.target.y = clamp(this.target.y + dampedDeltaY, this.bounds.y[0], this.bounds.y[1]);
  }

  _onZoom({ direction, magnitude = 0 } = {}) {
    if (!this._camera) return;

    const scaledMagnitude = magnitude * this._zoomSpeed * this._gestureSensitivity;
    const delta = direction === "in" ? -scaledMagnitude : scaledMagnitude;

    this._camera.fov = clamp(this._camera.fov + delta, this._fovMin, this._fovMax);
    this._camera.updateProjectionMatrix();
  }

  _onSelect({ normalizedX, normalizedY } = {}) {
    if (!this._camera || normalizedX == null || normalizedY == null) return;

    // Convert normalised [0,1] gesture coords to NDC [-1, 1] per the
    // raycasting convention used across this module (and the gesture engine
    // skill file's getTargetProduct example).
    this._raycaster.setFromCamera(
      new THREE.Vector2(normalizedX * 2 - 1, -(normalizedY * 2 - 1)),
      this._camera
    );

    const intersects = this._raycaster.intersectObjects(this._raycastTargets, true);
    if (intersects.length === 0) {
      // Selecting empty space does nothing — no error, no feedback.
      return;
    }

    const productId = this._findProductId(intersects[0].object);
    if (!productId) return;

    this._hoveredProductId = productId;
    this._productStore?.getState?.().setSelected?.(productId);
  }

  _onIdle() {
    if (this._hoveredProductId != null) {
      this._productStore?.getState?.().setHovered?.(null);
      this._hoveredProductId = null;
    }
  }

  /** Walks up from the hit object to find the THREE.LOD ancestor carrying productId. */
  _findProductId(object) {
    let current = object;
    while (current) {
      if (current.userData?.productId != null) return current.userData.productId;
      current = current.parent;
    }
    return null;
  }

  /**
   * Call once per animation frame. Currently a hook point for future
   * per-frame camera easing (e.g. position lerp toward target) — pan/zoom
   * are already applied immediately on intent events since the gesture
   * engine itself owns smoothing (per task spec: "smoothing is in gesture
   * engine — renderer just follows").
   */
  update() {
    if (!this._camera) return;
    // Camera position follows target by maintaining its existing offset —
    // no spring/bounce, just a direct look-at so position is always
    // consistent with the gesture-driven target.
    this._camera.lookAt(this.target);
  }

  dispose() {
    for (const unsubscribe of this._unsubscribers) {
      try {
        unsubscribe?.();
      } catch {
        // Best-effort cleanup.
      }
    }
    this._unsubscribers = [];
    this._gestureEngine = null;
  }
}

function clamp(value, min, max) {
  if (min > max) return value;
  return Math.min(max, Math.max(min, value));
}

export { boundaryDampingMultiplier, easeOutQuad };
export default CameraController;
