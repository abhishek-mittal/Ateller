---
name: three-js-renderer
description: Use when working on the Three.js scene: renderer init, LOD loading, lighting, mood presets, CSS3DRenderer for product cards, raycasting, or performance budget.
---

# Atelier — Agent Skill: Three.js Renderer

> Load this skill when working on the 3D scene, product rendering, lighting, materials, LOD, or camera.
> Compatible with: Claude Code, Claude Cowork, GitHub Copilot

---

## What You Are Building

The Three.js renderer is the visual heart of Atelier. It creates and maintains the 3D space that luxury brand customers inhabit. Every visual decision must pass a luxury standard — this is not a game engine, not a product viewer, not a tech demo. It is a boutique.

---

## Non-Negotiables

**PBR materials everywhere.** Every product uses `MeshStandardMaterial` or `MeshPhysicalMaterial`. Never `MeshBasicMaterial` or `MeshLambertMaterial` for products — these do not respond to light and will look cheap.

**Shadows on.** `renderer.shadowMap.enabled = true`, type `PCFSoftShadowMap`. Soft shadows only — hard shadows look harsh and dated.

**Tone mapping.** Always `THREE.ACESFilmicToneMapping` with `renderer.toneMappingExposure = 1.0`. This is what makes renders look cinematic rather than flat.

**Anti-aliasing.** `antialias: true` on the renderer. Non-negotiable for product close-ups.

---

## Renderer Initialisation (always this configuration)

```javascript
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
  powerPreference: 'high-performance'
})

renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)) // cap at 2x — 3x wastes GPU
renderer.setSize(width, height)
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.0
renderer.outputColorSpace = THREE.SRGBColorSpace
```

---

## LOD Loading Strategy

Every product loads in three passes. This is mandatory — a 30MB GLB on load will lose the customer.

```javascript
// Pass 1: LOD0 loads immediately on space entry (< 5K polys, ~500KB)
// Pass 2: LOD1 loads after LOD0 is visible (< 20K polys)
// Pass 3: LOD2 loads when customer zooms toward product (full quality)

const lod = new THREE.LOD()
lod.addLevel(lod0Mesh, 8)   // > 8 units from camera: LOD0
lod.addLevel(lod1Mesh, 3)   // 3–8 units: LOD1
lod.addLevel(lod2Mesh, 0)   // < 3 units: LOD2

// LOD0 is loaded at scene init
// LOD1 and LOD2 are lazy-loaded, triggered by camera proximity
```

---

## Mood Preset → Scene Config Mapping

Brands configure a mood string. The renderer maps it to full scene parameters. Never expose raw lighting values to brands.

```javascript
const MOODS = {
  'evening-boutique': {
    ambientColor: 0x1a1208,
    ambientIntensity: 0.25,
    keyLight: { color: 0xfff5e0, intensity: 1.4, position: [2, 4, 1] },
    fog: { color: 0x0d0a06, density: 0.018 },
    hdri: 'assets/hdri/paris-interior-dusk.hdr',
    toneMappingExposure: 1.1
  },
  'daylight-atelier': {
    ambientColor: 0xf5f5f0,
    ambientIntensity: 0.6,
    keyLight: { color: 0xfffef8, intensity: 0.9, position: [3, 6, 2] },
    fog: null,
    hdri: 'assets/hdri/neutral-studio.hdr',
    toneMappingExposure: 0.9
  },
  'gallery-white': {
    ambientColor: 0xffffff,
    ambientIntensity: 0.8,
    keyLight: { color: 0xffffff, intensity: 0.5, position: [0, 8, 0] },
    fog: null,
    hdri: null,
    background: 0xfafafa,
    toneMappingExposure: 0.85
  },
  'night-vault': {
    ambientColor: 0x000000,
    ambientIntensity: 0.05,
    spotlightsPerProduct: true,
    spotlightColor: 0xfff0e0,
    spotlightIntensity: 2.0,
    fog: { color: 0x000000, density: 0.03 },
    hdri: 'assets/hdri/black-void.hdr',
    toneMappingExposure: 1.3
  }
}
```

---

## Product Card Rendering

Cards are rendered as HTML overlaid on the canvas using CSS3DRenderer — not as Three.js objects. This ensures text is always sharp regardless of zoom level.

```javascript
// Two renderers run in parallel
const webGLRenderer = new THREE.WebGLRenderer({ ... })
const cssRenderer = new CSS3DRenderer()

cssRenderer.setSize(width, height)
cssRenderer.domElement.style.position = 'absolute'
cssRenderer.domElement.style.top = '0'
cssRenderer.domElement.style.pointerEvents = 'none' // cards don't intercept gestures

// Card position is anchored to product world position
// Projected to screen space each frame
function updateCardPosition(product, card) {
  const worldPos = product.position.clone()
  worldPos.y += product.cardAnchorOffsetY
  const screenPos = worldPos.project(camera)
  card.style.left = ((screenPos.x + 1) / 2 * width) + 'px'
  card.style.top = ((-screenPos.y + 1) / 2 * height) + 'px'
}
```

---

## Performance Budget

| Metric | Target | Hard Limit |
|---|---|---|
| Initial load (LOD0 visible) | < 1 second | 2 seconds |
| Full space ready (LOD1) | < 3 seconds | 5 seconds |
| Frame rate | 60fps | 30fps minimum |
| Draw calls per frame | < 50 | 100 |
| GPU memory (textures) | < 200MB | 400MB |

If a scene exceeds the draw call budget, merge static geometry (display cases, floor, walls) into a single BufferGeometry. Products stay separate — they need individual interaction.

---

## Raycasting for Product Selection

When Select intent is emitted by the gesture engine, raycast from camera through estimated hand position to detect which product is targeted:

```javascript
function getTargetProduct(handNormalisedX, handNormalisedY) {
  raycaster.setFromCamera(
    new THREE.Vector2(
      handNormalisedX * 2 - 1,
      -(handNormalisedY * 2 - 1)
    ),
    camera
  )

  const intersects = raycaster.intersectObjects(productMeshes, true)
  return intersects.length > 0 ? intersects[0].object.userData.productId : null
}
```

Only fire Select if a product is hit. Selecting empty space does nothing — no error, no feedback, just silence.

---

## What You Never Do

- Never use `MeshBasicMaterial` or `MeshLambertMaterial` for product meshes
- Never disable anti-aliasing to improve performance — fix the scene instead
- Never set `devicePixelRatio` above 2 — performance cost is not worth it
- Never load LOD2 on scene init — lazy load on proximity only
- Never let the CSS3DRenderer intercept pointer/touch events — gesture engine owns all input
- Never hardcode lighting values — always derive from mood preset map
- Never render product cards as Three.js geometry — use CSS3DRenderer for sharp text
