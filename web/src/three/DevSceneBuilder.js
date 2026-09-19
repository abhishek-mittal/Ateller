// DevSceneBuilder — populates the scene with visible placeholder geometry
// when no real product assets are loaded (typical in local dev: the seed
// data has a placeholder assetId with no backing GLB). Only invoked when
// VITE_DEV_MODE=true, so it never ships to production.
//
// Hard rules respected:
//   - All Three.js objects stay inside this module; nothing here is ever
//     placed into a Svelte store or reactive state.
//   - The dev meshes are tagged with userData.isDevPlaceholderMesh = true
//     so SpaceLoader/scene dispose can clean them up deterministically.
//   - The "no bold" / "no spring/bounce" frontend rules don't apply to
//     3D scene assets, but the visual language is intentionally restrained:
//     warm neutral palette, soft shadows, slow auto-rotation only.

import * as THREE from "three";

const DEV_PALETTE = Object.freeze({
  floor: 0xeae5dc,
  podium: 0xd9d2c5,
  showcase: 0xc4b9a3,
  accent: 0x8a7456,
  ring: 0xb8a986,
  background: 0xf2ede4,
});

/**
 * Adds a curated set of dev-only meshes to the scene so the user can
 * immediately see pan/zoom/select working. Idempotent: if dev meshes are
 * already present, this is a no-op.
 *
 * Layout (units in metres, looking down -Z from the camera at z=4):
 *
 *   z=0   ───────────────────────────────  y=0  (floor)
 *            ┌──────┐  ┌──────┐
 *            │  P1  │  │  P2  │   y=0.5  (two side pedestals)
 *            └──────┘  └──────┘
 *                  ╔══════╗
 *                  ║  H   ║   y=0..2  (center hero showcase)
 *                  ╚══════╝
 *                       ┌────┐
 *                       │ P3 │          y=0.4  (front pedestal)
 *                       └────┘
 *
 * @param {THREE.Scene} scene
 * @returns {boolean} true if dev meshes were added, false if already present
 */
export function applyDevScene(scene) {
  if (scene.userData.devSceneApplied) return false;
  scene.userData.devSceneApplied = true;

  // Lighter, warmer background so the scene reads as a light showroom
  // instead of a black void (which the seeded "evening-boutique" mood
  // would otherwise produce on a fresh database).
  scene.background = new THREE.Color(DEV_PALETTE.background);
  scene.fog = new THREE.Fog(DEV_PALETTE.background, 12, 28);

  // Floor — large soft plane
  const floorGeo = new THREE.PlaneGeometry(40, 40);
  const floorMat = new THREE.MeshStandardMaterial({
    color: DEV_PALETTE.floor,
    roughness: 0.85,
    metalness: 0.0,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  floor.receiveShadow = true;
  floor.userData.isDevPlaceholderMesh = true;
  scene.add(floor);

  // Subtle grid for spatial reference (helps confirm pan/zoom movement)
  const grid = new THREE.GridHelper(20, 20, DEV_PALETTE.accent, DEV_PALETTE.ring);
  grid.position.y = 0.001;
  grid.material.opacity = 0.18;
  grid.material.transparent = true;
  grid.userData.isDevPlaceholderMesh = true;
  scene.add(grid);

  // Center hero showcase — a tall hexagonal prism with a glowing top
  const heroGeo = new THREE.CylinderGeometry(0.55, 0.7, 2.0, 6);
  const heroMat = new THREE.MeshStandardMaterial({
    color: DEV_PALETTE.showcase,
    roughness: 0.35,
    metalness: 0.15,
    flatShading: true,
  });
  const hero = new THREE.Mesh(heroGeo, heroMat);
  hero.position.set(0, 1.0, 0);
  hero.castShadow = true;
  hero.receiveShadow = true;
  hero.userData.isDevPlaceholderMesh = true;
  hero.userData.isDevHero = true;
  scene.add(hero);

  // Glowing ring on top of the hero (so it's clearly visible at any zoom)
  const ringGeo = new THREE.TorusGeometry(0.65, 0.05, 16, 64);
  const ringMat = new THREE.MeshStandardMaterial({
    color: DEV_PALETTE.ring,
    roughness: 0.2,
    metalness: 0.6,
    emissive: DEV_PALETTE.ring,
    emissiveIntensity: 0.35,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.set(0, 2.05, 0);
  ring.rotation.x = Math.PI / 2;
  ring.userData.isDevPlaceholderMesh = true;
  scene.add(ring);

  // Three smaller pedestals (boxes) — one in front, two on the sides.
  // The product card flow targets these as if they were products, so
  // hovering/selecting demonstrates the full interaction.
  const pedestalPositions = [
    { x: -2.2, z: 0.0, h: 0.6, label: "A" },
    { x: 2.2, z: 0.0, h: 0.6, label: "B" },
    { x: 0.0, z: 2.0, h: 0.4, label: "C" },
  ];
  for (const p of pedestalPositions) {
    const pedGeo = new THREE.BoxGeometry(0.7, p.h, 0.7);
    const pedMat = new THREE.MeshStandardMaterial({
      color: DEV_PALETTE.podium,
      roughness: 0.7,
      metalness: 0.05,
    });
    const pedestal = new THREE.Mesh(pedGeo, pedMat);
    pedestal.position.set(p.x, p.h / 2, p.z);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    pedestal.userData.isDevPlaceholderMesh = true;
    pedestal.userData.isDevPedestal = true;
    pedestal.userData.productId = `dev-pedestal-${p.label}`;
    scene.add(pedestal);

    // Small accent cube on top of each pedestal
    const accentGeo = new THREE.BoxGeometry(0.32, 0.32, 0.32);
    const accentMat = new THREE.MeshStandardMaterial({
      color: DEV_PALETTE.accent,
      roughness: 0.4,
      metalness: 0.3,
    });
    const accent = new THREE.Mesh(accentGeo, accentMat);
    accent.position.set(p.x, p.h + 0.16, p.z);
    accent.rotation.y = Math.PI / 4;
    accent.castShadow = true;
    accent.userData.isDevPlaceholderMesh = true;
    accent.userData.productId = `dev-pedestal-${p.label}`;
    scene.add(accent);
  }

  // Soft fill lighting so the scene reads well without depending on the
  // (potentially dark) mood preset's key light. MoodPresets is the source
  // of truth for production lighting; these are additive dev lights only.
  const devAmbient = new THREE.AmbientLight(0xffffff, 0.55);
  devAmbient.userData.isDevPlaceholderMesh = true;
  scene.add(devAmbient);

  const devHemi = new THREE.HemisphereLight(0xffffff, 0xeae5dc, 0.45);
  devHemi.position.set(0, 10, 0);
  devHemi.userData.isDevPlaceholderMesh = true;
  scene.add(devHemi);

  return true;
}

/**
 * Removes any dev meshes from the scene. Called on dispose so the scene
 * can be reused for a real space load.
 * @param {THREE.Scene} scene
 */
export function clearDevScene(scene) {
  if (!scene.userData.devSceneApplied) return;
  const toRemove = [];
  scene.traverse((obj) => {
    if (obj.userData?.isDevPlaceholderMesh) toRemove.push(obj);
  });
  for (const obj of toRemove) {
    if (obj.parent) obj.parent.remove(obj);
    obj.geometry?.dispose?.();
    if (Array.isArray(obj.material)) {
      obj.material.forEach((m) => m.dispose?.());
    } else {
      obj.material?.dispose?.();
    }
  }
  scene.userData.devSceneApplied = false;
}
