# Domain Spec — Gesture Engine

**Location:** `/web/src/gesture/`  
**Skill file:** `.claude/agents/gesture-engine.md`

---

## What this module does

Takes raw MediaPipe landmark output (~30fps), classifies gestures, smooths the result, and emits clean intent events that the Three.js camera controller and product interaction system consume. The gesture engine is the only module allowed to write to the camera. Nothing else moves the camera.

---

## Module structure

```
/web/src/gesture/
├── GestureEngine.js       ← orchestrator, wires pipeline stages together
├── MediaPipeBridge.js     ← initialises MediaPipe, emits raw landmark frames
├── GestureClassifier.js   ← classifies intent from landmarks
├── GestureSmoother.js     ← rolling average smoothing
├── IntentEmitter.js       ← debounces and emits final intent events
└── AnalyticsReporter.js   ← sends dwell/zoom/card events to event-ingress
```

---

## Pipeline

```
MediaPipeBridge (raw landmarks at 30fps)
        ↓
GestureClassifier (pan | zoom | select | deepInspect | idle)
        ↓
GestureSmoother (rolling average, 8 frames, factor 0.12)
        ↓
IntentEmitter (debounced events dispatched to camera controller)
        ↓
AnalyticsReporter (dwell/zoom/card events only → event-ingress)
```

---

## Gesture intents

| Intent | Trigger | Confidence threshold | Hold required |
|---|---|---|---|
| pan | Open palm, wrist velocity in X/Y | 0.85 | None |
| zoom | Both hands, wrist distance changing | 0.80 | None |
| select | Index extended, others curled | 0.90 | 800ms |
| deepInspect | Thumb+index pinch | 0.90 | 1200ms |
| idle | No confident gesture | — | — |

---

## Smoothing algorithm

```js
// Applied to x and y position independently
smoothedX = (currentX * 0.12) + (previousSmoothedX * 0.88)
smoothedY = (currentY * 0.12) + (previousSmoothedY * 0.88)
```

`smoothingFactor` (0.12) and `smoothingFrames` (8) are configurable from the space config's `navigation` block. GestureEngine reads these at init.

---

## Events emitted (consumed by Three.js camera controller)

```js
// Pan
{ type: 'pan', deltaX: float, deltaY: float, confidence: float }

// Zoom
{ type: 'zoom', direction: 'in' | 'out', magnitude: float, confidence: float }

// Select (fires once after hold is confirmed)
{ type: 'select', normalizedX: float, normalizedY: float }

// Deep inspect
{ type: 'deepInspect', normalizedX: float, normalizedY: float }

// Idle (fires when no gesture for > 500ms)
{ type: 'idle' }
```

---

## Analytics events (sent to event-ingress, NOT dispatched to camera)

Only these three. No coordinates. No landmarks. Ever.

```js
// After product dwell confirmed (1500ms camera rest on product)
{ type: 'dwell', productId, durationMs }

// On zoom gesture near a product
{ type: 'zoom', productId, depth }

// When a card layer is triggered
{ type: 'card_layer', productId, layer: 'initial' | 'detail' | 'deep' }
```

---

## Mouse/trackpad fallback

When MediaPipe confidence < 0.6 for > 500ms, or when the customer chooses "Browse without gestures":

| Mouse action | Gesture equivalent |
|---|---|
| Click + drag | Pan |
| Scroll wheel | Zoom |
| Click on product | Select |
| Click + hold 1200ms | Deep inspect |

Fallback emits the same intent events — camera controller and product interaction system do not need to know whether input came from gestures or mouse.

---

## Consent gate

GestureEngine.init() must check `useSessionStore.getState().cameraConsent` before starting MediaPipe. If consent is false:
- Start in fallback (mouse) mode only
- Never call MediaPipe initialisation
- Never access the camera

---

## What you never do in this module

- Never send landmark arrays or coordinates to any server
- Never store MediaPipe output in Zustand stores
- Never add a fourth gesture type
- Never apply smoothing to hold-duration timers (only to position)
- Never start the camera without checking consent state first
