# Domain Spec — Three.js Renderer

**Location:** `/web/src/three/`  
**Skill file:** `.claude/agents/three-js-renderer.md`

---

## What this module does

Owns the entire 3D scene. Initialises the WebGL renderer, loads space config, places products at their configured positions, applies the correct lighting mood, loads LOD variants progressively, positions CSS3D product cards over their 3D counterparts, and hands off camera control to the gesture engine. Nothing outside this module touches the Three.js scene graph.

---

## Module structure

```
/web/src/three/
├── SceneManager.js        ← init, update loop, dispose
├── CameraController.js    ← consumes gesture intent events, moves camera
├── SpaceLoader.js         ← fetches space config, builds scene from it
├── ProductLoader.js       ← loads GLB via THREE.LOD, places in scene
├── MoodPresets.js         ← maps mood name → exact lighting config
├── CardPositioner.js      ← projects 3D product positions to screen coords for CSS3D
└── PerformanceMonitor.js  ← tracks draw calls, GPU memory, fps
```

---

## Renderer init

```js
renderer = new THREE.WebGLRenderer({
  canvas: canvasEl,
  antialias: true,
  alpha: false,
  powerPreference: 'high-performance'
})
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)) // never exceed 2
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.0
renderer.outputColorSpace = THREE.SRGBColorSpace
```

---

## LOD loading strategy

Each product has three LOD variants. Load in this sequence:
1. On scene init: load lod0 for all products (lowest poly, fastest)
2. At mid-zoom distance (< 8 units): load lod1 if not already loaded
3. On select/inspect (< 3 units): load lod2

```js
const lod = new THREE.LOD()
lod.addLevel(lod2Mesh, 0)   // closest — full quality
lod.addLevel(lod1Mesh, 3)   // mid range
lod.addLevel(lod0Mesh, 8)   // distant
scene.add(lod)
```

LOD files fetched from asset-service presigned URLs, cached by browser.

---

## Mood presets

| Mood | Background | Ambient | Key light | Shadow |
|---|---|---|---|---|
| evening-boutique | #0a0a0a | 0.3 | warm directional 1.2 | enabled |
| daylight-atelier | #f5f5f0 | 0.8 | cool directional 1.0 | enabled |
| gallery-white | #ffffff | 1.0 | neutral directional 0.8 | soft |
| night-vault | #050508 | 0.1 | spot 1.8 | hard |

Apply via `MoodPresets.apply(scene, moodName)`. Lights defined in space config override preset defaults.

---

## CSS3D product cards

Cards live in a CSS3DRenderer that runs in parallel with the WebGL renderer. They are not 3D geometry — they are HTML divs positioned over the canvas.

Each frame:
1. For each product with an active card: project its world position to screen coordinates
2. Set the card div's `transform: translate(x, y)`
3. Cards always have `pointer-events: none` — gesture engine owns all input

The CSS3DRenderer div sits directly on top of the WebGL canvas via absolute positioning. They share the same container element.

---

## Camera controller

Consumes intent events from the gesture engine:

```js
gestureEngine.on('pan', ({ deltaX, deltaY }) => {
  camera.target.x += deltaX * panSpeed
  camera.target.y += deltaY * panSpeed
  // clamp to space bounds from config
  camera.target.clamp(boundsMin, boundsMax)
})

gestureEngine.on('zoom', ({ direction, magnitude }) => {
  camera.fov += direction === 'in' ? -magnitude : magnitude
  camera.fov = Math.max(fovMin, Math.min(fovMax, camera.fov))
  camera.updateProjectionMatrix()
})
```

Soft boundary resistance: apply `easeOut` damping as camera approaches bounds (starts at 80% of max).

---

## Performance budget

| Metric | Target |
|---|---|
| Draw calls | < 50 per frame |
| GPU texture memory | < 200MB |
| Frame rate | 60fps target, 30fps minimum |
| Initial load (lod0 all products) | < 3 seconds on 10Mbps |
| Pixel ratio | Never exceed 2 |

PerformanceMonitor logs warnings (via zerolog-compatible console pattern) when any limit is exceeded. Does not throw — never crash the experience for a perf warning.

---

## What you never do in this module

- Never use MeshBasicMaterial for products — always MeshStandardMaterial (PBR)
- Never set pixelRatio above 2
- Never load lod2 on scene initialisation
- Never put Three.js objects (meshes, scenes, cameras) into Zustand stores
- Never add pointer events to product card overlays
- Never use spring or bounce easing — ease-out only
