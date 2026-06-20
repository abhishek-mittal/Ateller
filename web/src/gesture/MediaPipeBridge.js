// MediaPipeBridge — owns the camera stream and the MediaPipe HandLandmarker
// model. Emits raw landmark frames at ~30fps via onFrame(callback).
//
// Hard rules:
//   - Never store or transmit raw landmarks anywhere outside this pipeline's
//     in-memory callbacks. They never touch a Zustand store and never go
//     into a network request.
//   - Never called unless the caller (GestureEngine) has already confirmed
//     camera consent. This module does not itself re-check consent — that is
//     intentional (single responsibility) but callers MUST gate it.
//
// Uses @mediapipe/tasks-vision's HandLandmarker (the actively maintained
// MediaPipe Tasks API) rather than the legacy, frozen @mediapipe/hands
// package.

const TARGET_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;

const MODEL_ASSET_PATH =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const WASM_BASE_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";

export class MediaPipeBridge {
  constructor({ numHands = 2 } = {}) {
    this._numHands = numHands;
    this._handLandmarker = null;
    this._videoEl = null;
    this._stream = null;
    this._rafHandle = null;
    this._lastFrameTime = 0;
    this._frameListeners = new Set();
    this._permissionDeniedListeners = new Set();
    this._running = false;
  }

  /** Register a callback invoked with raw per-hand landmark arrays at ~30fps. */
  onFrame(callback) {
    this._frameListeners.add(callback);
    return () => this._frameListeners.delete(callback);
  }

  /** Register a callback invoked if camera permission is denied/unavailable. */
  onPermissionDenied(callback) {
    this._permissionDeniedListeners.add(callback);
    return () => this._permissionDeniedListeners.delete(callback);
  }

  /**
   * Start the camera + model. Resolves once frames are flowing, or rejects
   * (after notifying permission-denied listeners) if the camera can't be
   * accessed. Caller is responsible for checking consent BEFORE calling this.
   */
  async start() {
    try {
      this._stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480 },
        audio: false,
      });
    } catch (err) {
      this._permissionDeniedListeners.forEach((cb) => cb(err));
      throw err;
    }

    this._videoEl = document.createElement("video");
    this._videoEl.srcObject = this._stream;
    this._videoEl.playsInline = true;
    this._videoEl.muted = true;
    await this._videoEl.play();

    this._handLandmarker = await this._createHandLandmarker();

    this._running = true;
    this._lastFrameTime = 0;
    this._tick();
  }

  async _createHandLandmarker() {
    const { HandLandmarker, FilesetResolver } = await import(
      "@mediapipe/tasks-vision"
    );
    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_URL);
    return HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MODEL_ASSET_PATH,
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      numHands: this._numHands,
    });
  }

  _tick() {
    if (!this._running) return;

    this._rafHandle = requestAnimationFrame((timestamp) => {
      if (timestamp - this._lastFrameTime >= FRAME_INTERVAL_MS) {
        this._lastFrameTime = timestamp;
        this._detect(timestamp);
      }
      this._tick();
    });
  }

  _detect(timestamp) {
    if (!this._handLandmarker || !this._videoEl) return;

    const result = this._handLandmarker.detectForVideo(
      this._videoEl,
      timestamp,
    );

    // Attach a frame timestamp to each hand's wrist landmark so downstream
    // classification can compute velocity. This stays in-memory only.
    const hands = (result.landmarks ?? []).map((hand) =>
      hand.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z, t: timestamp })),
    );

    this._frameListeners.forEach((cb) => cb(hands));
  }

  /** Stop the camera, model, and frame loop. Releases the media stream. */
  stop() {
    this._running = false;
    if (this._rafHandle != null) {
      cancelAnimationFrame(this._rafHandle);
      this._rafHandle = null;
    }
    if (this._stream) {
      this._stream.getTracks().forEach((track) => track.stop());
      this._stream = null;
    }
    if (this._videoEl) {
      this._videoEl.srcObject = null;
      this._videoEl = null;
    }
    if (this._handLandmarker) {
      this._handLandmarker.close?.();
      this._handLandmarker = null;
    }
    this._frameListeners.clear();
    this._permissionDeniedListeners.clear();
  }
}
