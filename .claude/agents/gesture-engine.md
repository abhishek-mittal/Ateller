---
name: gesture-engine
description: Use when working on the MediaPipe integration, gesture classification, smoothing algorithm, camera bridge, or analytics event emission from the frontend.
---

# Atelier — Agent Skill: Gesture Engine

> Load this skill when working on MediaPipe tracking, gesture classification, smoothing, or the Three.js camera control bridge.
> Compatible with: Claude Code, Claude Cowork, GitHub Copilot

---

## What You Are Building

The gesture engine is Atelier's core IP. It sits between MediaPipe's raw landmark output and Three.js camera controls. Its job: classify raw hand/face landmark data into one of three user intents (Pan, Zoom, Select), smooth the signal to remove jitter, and emit clean camera delta events.

Camera data never leaves the browser. No landmark data is sent to any server. This is a hard product constraint and a hard code constraint.

---

## The Three Intents (Only Three, Ever)

| Intent | Input Signal | Confidence Threshold | Hold Duration |
|---|---|---|---|
| Pan | Open palm detected, wrist velocity > threshold in X or Y | 0.85 | Immediate |
| Zoom | Both hands detected, inter-wrist distance changing | 0.80 | Immediate |
| Select | Index extended, others curled, position stable | 0.90 | 800ms |
| Deep Inspect | Thumb + index pinch, position stable | 0.90 | 1200ms |
| Idle | No confident gesture | — | — |

Do not add new intents without a product decision. More gestures = more cognitive load = worse luxury experience.

---

## Pipeline Architecture

```
MediaPipe frame output (21 landmarks/hand, 30fps)
        ↓
LandmarkValidator     — filters low-confidence frames (< 0.6 threshold)
        ↓
GestureClassifier     — maps landmark geometry to Intent enum
        ↓
TemporalSmoother      — rolling average, removes jitter
        ↓
IntentEmitter         — debounces, applies hold timers, emits confirmed intents
        ↓
CameraController      — translates intents into Three.js camera delta
        ↓
Three.js Scene        — camera position updated each frame
```

---

## Smoothing Algorithm

Rolling average over last 8 frames (~267ms at 30fps):

```javascript
// smoothingFactor is configurable per space via gestureMapping.smoothing
// Default: 0.12
smoothedX = (currentX * smoothingFactor) + (previousSmoothedX * (1 - smoothingFactor))
smoothedY = (currentY * smoothingFactor) + (previousSmoothedY * (1 - smoothingFactor))
```

**Why 0.12:** Low enough to eliminate jitter, high enough that movement feels responsive. Brands can tune this per space — a jewellery space wants 0.08 (slower), a fashion space wants 0.15 (more responsive).

---

## Coordinate Mapping

MediaPipe landmarks are normalised 0–1 relative to viewport. Map to camera deltas:

```javascript
// Pan
panDeltaX = (smoothedPalmX - previousPalmX) * panSensitivity * viewportWidth
panDeltaY = (smoothedPalmY - previousPalmY) * panSensitivity * viewportHeight

// Apply to camera target, not position directly
camera.target.x += panDeltaX
camera.target.y -= panDeltaY  // Y inverted (screen vs world space)
camera.target.clamp(bounds.min, bounds.max)  // enforce space bounds

// Zoom
zoomDelta = (currentHandDistance - previousHandDistance) * zoomSensitivity
camera.fov = clamp(camera.fov - zoomDelta, fovMin, fovMax)
camera.updateProjectionMatrix()
```

---

## Camera Bounds Enforcement

The space is finite. Camera target must never leave the bounds defined in space config:

```javascript
// Soft boundary: decelerate in the last 20% of available travel
function applyBoundaryResistance(value, min, max) {
  const range = max - min
  const resistanceZone = range * 0.2

  if (value < min + resistanceZone) {
    const t = (value - min) / resistanceZone
    return min + resistanceZone * easeOut(t)
  }
  if (value > max - resistanceZone) {
    const t = (max - value) / resistanceZone
    return max - resistanceZone * easeOut(t)
  }
  return value
}
```

No hard stops. No bouncing. Gentle spring resistance like a room's wall.

---

## Fallback — Mouse / Trackpad

If MediaPipe confidence < 0.6 for > 500ms continuously, emit `tracking:lost` event. UI shows subtle "show your hand" prompt. Mouse/trackpad fallback activates automatically — mirrors gesture grammar exactly:

| Mouse action | Gesture equivalent |
|---|---|
| Click + drag | Pan |
| Scroll wheel | Zoom |
| Click (hold 800ms) | Select |
| Right-click + hold | Deep inspect |

The fallback is not a degraded experience — it must feel identical.

---

## Event Schema (emitted by IntentEmitter)

```javascript
// All events follow this shape
{
  type: 'pan' | 'zoom' | 'select' | 'deep-inspect' | 'idle' | 'tracking:lost' | 'tracking:restored',
  delta: { x: number, y: number },   // for pan
  scale: number,                      // for zoom (1.0 = no change)
  productId: string | null,           // for select/deep-inspect
  confidence: number,                 // 0–1
  timestamp: number                   // performance.now()
}
```

Three.js scene subscribes to these events. The gesture engine never touches the scene directly — event-driven decoupling only.

---

## Analytics Events (client-side, batched)

The gesture engine also emits analytics signals that the client batches and sends to event-ingress every 10 seconds:

```javascript
// Dwell — when user pauses near a product > 1000ms
{ type: 'dwell', productId, durationMs }

// Zoom depth — when user zooms in on a product
{ type: 'zoom', productId, depth }  // depth = camera.fov inverse

// Card layer — when a card layer is revealed
{ type: 'card_layer', productId, layer: 'initial' | 'detail' | 'deep' }
```

These are the only events sent to the server. No raw landmark data, no gesture coordinates, no frame data.

---

## What You Never Do

- Never send landmark data, gesture coordinates, or camera positions to any server
- Never add a fourth gesture without a product decision
- Never apply smoothing to Select/DeepInspect hold timers — these need precise timing
- Never fire Select on a product the camera cannot clearly see (ray-cast check required)
- Never let jitter cause accidental Select events — confidence threshold is 0.90 for this reason
