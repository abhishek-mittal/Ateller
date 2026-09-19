# T008 — Gesture Engine

**Depends on:** T001 (web scaffold)  
**Agent skills:** `.claude/agents/gesture-engine.md`  
**Domain spec:** `__specs__/domains/gesture-engine.md`

---

## What to build

The complete frontend gesture pipeline: MediaPipe initialisation, gesture classification, smoothing, intent event emission, and the analytics reporter. Mouse/trackpad fallback must work identically to gesture control.

---

## Files to create

```
/web/src/gesture/GestureEngine.js
/web/src/gesture/MediaPipeBridge.js
/web/src/gesture/GestureClassifier.js
/web/src/gesture/GestureSmoother.js
/web/src/gesture/IntentEmitter.js
/web/src/gesture/AnalyticsReporter.js
```

---

## GestureEngine.js

Orchestrates the pipeline. Public API:

```js
const engine = new GestureEngine(spaceConfig.navigation)
engine.init()           // starts MediaPipe (if consent) or mouse fallback
engine.on('pan', handler)
engine.on('zoom', handler)
engine.on('select', handler)
engine.on('deepInspect', handler)
engine.on('idle', handler)
engine.dispose()        // stops MediaPipe, removes event listeners
```

At init: check `useSessionStore.getState().cameraConsent`. If false, start in mouse fallback mode only. Never call MediaPipeBridge if consent is false.

---

## MediaPipeBridge.js

Initialises MediaPipe Hands model. Runs inference on each video frame. Emits raw landmark arrays at ~30fps.

```js
bridge.onFrame((landmarks) => {
  // landmarks: array of {x, y, z} for each detected hand
  // NEVER store or transmit these
})
```

Camera access: call `navigator.mediaDevices.getUserMedia({ video: true })`. Handle permission denial gracefully — fall back to mouse mode, update store `gesturesActive: false`.

---

## GestureClassifier.js

Receives raw landmarks, outputs intent + confidence.

Implement the three gesture classifications from `__specs__/domains/gesture-engine.md`:
- Pan: open palm, wrist velocity
- Zoom: two hands, distance change
- Select: index extended, others curled, confidence ≥ 0.90
- Deep inspect: thumb+index pinch, confidence ≥ 0.90

Returns `{ intent: 'pan'|'zoom'|'select'|'deepInspect'|'idle', confidence: float, data: {} }`

---

## GestureSmoother.js

Rolling average over last N frames (configurable, default 8).

```js
smoothed.x = (current.x * factor) + (prev.x * (1 - factor))
smoothed.y = (current.y * factor) + (prev.y * (1 - factor))
```

`factor` and `frames` come from `spaceConfig.navigation.smoothingFactor` and `.smoothingFrames`.

Do NOT apply smoothing to hold-duration timers — only to position values.

---

## IntentEmitter.js

Debounces intents before emitting:
- Pan/zoom: emit on every frame (no debounce — latency matters)
- Select: start 800ms timer on first confident frame, emit `select` if confidence maintained for full duration. Cancel if confidence drops.
- Deep inspect: same with 1200ms timer
- Idle: emit after 500ms of no confident gesture

---

## AnalyticsReporter.js

Batches analytics events and POSTs to event-ingress every 10 seconds.

```js
reporter.trackDwell(productId, durationMs)
reporter.trackZoom(productId, depth)
reporter.trackCardLayer(productId, layer)
```

Uses `sessionToken` from `useSessionStore`. If consent is false: never call this. If no session token: queue events until token is available, max queue size 100.

Sends `POST /events/batch` with the batched events. On network failure: retry once after 5 seconds, then discard batch (do not accumulate unboundedly).

---

## Mouse fallback

In `GestureEngine.js`, when in fallback mode:
- `mousemove` while button held → emit `pan` events
- `wheel` → emit `zoom` events
- `click` → emit `select` at normalised cursor position
- `mousedown` held 1200ms → emit `deepInspect`

Emit identical event shapes to gesture mode. Camera controller and scene are unaware of input source.

---

## Acceptance criteria

- With camera permission granted: gestures move the camera
- Without camera permission: mouse controls work identically
- No landmark data appears in any network request (verify in browser DevTools Network tab)
- Pan gesture smoothly moves camera with no jitter
- Select gesture requires 800ms hold — accidental touches don't trigger it
- Idle for 500ms → gesture engine emits idle event
- Analytics events batch and POST every 10 seconds
