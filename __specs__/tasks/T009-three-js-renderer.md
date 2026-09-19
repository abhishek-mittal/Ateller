# T009 — Three.js Renderer

**Depends on:** T001, T003 (space config endpoint must be live)  
**Agent skills:** `.claude/agents/three-js-renderer.md`  
**Domain spec:** `__specs__/domains/three-js-renderer.md`

---

## What to build

The complete Three.js scene: renderer initialisation, space config loading, product GLB placement with LOD, mood preset lighting, CSS3D card positioning, and camera controller wired to gesture events.

---

## Files to create

```
/web/src/three/SceneManager.js
/web/src/three/CameraController.js
/web/src/three/SpaceLoader.js
/web/src/three/ProductLoader.js
/web/src/three/MoodPresets.js
/web/src/three/CardPositioner.js
/web/src/three/PerformanceMonitor.js
```

---

## SceneManager.js

Public API:

```js
const scene = new SceneManager(canvasEl, containerEl)
await scene.loadSpace(spaceId)   // fetches config, builds scene
scene.dispose()                   // clean up renderer, remove listeners
```

Init sequence:
1. Create `THREE.WebGLRenderer` with settings from domain spec
2. Create `THREE.CSS3DRenderer`, append its DOM element over the canvas (absolute positioned, pointer-events: none on the container)
3. Create perspective camera at `navigation.defaultCameraPosition`
4. Create `CameraController`, pass it the camera and `navigation` config from space
5. Call `SpaceLoader.load(spaceConfig)` to build the scene

Render loop:
```js
function animate() {
  requestAnimationFrame(animate)
  cameraController.update()
  renderer.render(scene, camera)
  css3dRenderer.render(css3dScene, camera)
  cardPositioner.update(camera)
  performanceMonitor.tick()
}
```

---

## SpaceLoader.js

1. Fetch space config from `GET /spaces/{spaceId}` (via space-api)
2. Call `MoodPresets.apply(scene, config.environment.mood)`
3. Apply any custom lights from `config.environment.lights`
4. Set camera bounds from `config.environment.bounds`
5. Set fog if configured
6. For each product in `config.products`: call `ProductLoader.load(product)`

---

## ProductLoader.js

For each product:
1. Fetch presigned LOD0 URL: `GET /assets/{assetId}/url?lod=0`
2. Load GLB with `THREE.GLTFLoader`
3. Create `THREE.LOD` object with the mesh, add to scene at `placement.position` with `placement.rotation` and `placement.scale`
4. Attach product metadata to the LOD object: `lod.userData.productId`, `lod.userData.cardConfig`
5. Fetch LOD1 and LOD2 asynchronously after LOD0 is placed, add additional levels to the LOD object

Materials: use `MeshStandardMaterial` from the GLB. Never replace with `MeshBasicMaterial`.

---

## MoodPresets.js

```js
MoodPresets.apply(scene, 'evening-boutique')
```

Applies exact lighting values per mood from `__specs__/domains/three-js-renderer.md`. Sets `scene.background`, adds `AmbientLight`, adds `DirectionalLight` (or `SpotLight` for night-vault). Sets HDRI environment map if available.

---

## CameraController.js

Subscribes to gesture engine events. Moves the camera target (not position directly):

- `pan`: `target.x += deltaX * panSpeed`, `target.y += deltaY * panSpeed`, clamp to bounds
- `zoom`: adjust `camera.fov`, call `camera.updateProjectionMatrix()`, clamp to fovMin/fovMax
- `select`: raycast from normalised gesture coords, find intersecting LOD object, trigger product selection via `useProductStore`
- `idle`: if a product was hovered, clear hover state

Soft boundary resistance: when camera target is within 20% of max bound, apply `easeOut` damping to delta.

---

## CardPositioner.js

Each frame: for each product with an active card, project its 3D world position to 2D screen coordinates, update the card div's CSS transform.

```js
update(camera) {
  for (const [productId, worldPos] of this.trackedProducts) {
    const screenPos = worldPos.clone().project(camera)
    const x = (screenPos.x * 0.5 + 0.5) * window.innerWidth
    const y = (-screenPos.y * 0.5 + 0.5) * window.innerHeight
    this.cardEls.get(productId).style.transform = `translate(${x}px, ${y}px)`
  }
}
```

---

## Acceptance criteria

- Space loads with correct mood lighting
- All products appear at their configured positions
- LOD0 loads first; LOD1/2 replace it as camera moves closer (verify in browser)
- Camera pan is smooth with no jitter (smoothing is in gesture engine — renderer just follows)
- Product card div position tracks the product as camera pans
- 60fps on a mid-range laptop with 5 products (check via browser performance panel)
- `pixelRatio` never exceeds 2 (verify in renderer settings)
