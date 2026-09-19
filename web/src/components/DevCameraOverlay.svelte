<!--
  DevCameraOverlay — Premium floating camera preview with hand tracking visualization.
  Only renders when VITE_DEV_MODE=true (set in .env for local development).

  Features:
  - Small floating card (320x240) with dark glass aesthetic
  - Live camera feed with hand landmark overlay
  - Hand tracking status indicator
  - Draggable position (top-right default)
  - Minimize/expand toggle
-->
<script>
  import { onMount, onDestroy } from "svelte";
  import { useSessionStore } from "../stores/sessionStore.js";

  export let mediaPipeBridge = null;

  const PREVIEW_WIDTH = 320;
  const PREVIEW_HEIGHT = 240;
  const LANDMARK_RADIUS = 3;
  const CONNECTION_WIDTH = 2;

  // Hand connections for visualization (MediaPipe hand skeleton)
  const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],    // Thumb
    [0, 5], [5, 6], [6, 7], [7, 8],    // Index
    [0, 9], [9, 10], [10, 11], [11, 12], // Middle
    [0, 13], [13, 14], [14, 15], [15, 16], // Ring
    [0, 17], [17, 18], [18, 19], [19, 20], // Pinky
    [5, 9], [9, 13], [13, 17]           // Palm
  ];

  let videoEl;
  let canvasEl;
  let ctx;
  let isMinimized = false;
  let isDragging = false;
  let position = { x: window.innerWidth - PREVIEW_WIDTH - 24, y: 24 };
  let dragOffset = { x: 0, y: 0 };
  let handsDetected = 0;
  let isActive = false;
  let unsubscribe;

  $: if (mediaPipeBridge && !unsubscribe) {
    setupBridge();
  }

  function setupBridge() {
    // Get video element from bridge if available
    if (mediaPipeBridge._videoEl) {
      videoEl = mediaPipeBridge._videoEl;
    }

    // Subscribe to frame updates
    unsubscribe = mediaPipeBridge.onFrame((hands) => {
      handsDetected = hands.length;
      isActive = hands.length > 0;
      drawOverlay(hands);
    });
  }

  function drawOverlay(hands) {
    if (!canvasEl || !videoEl) return;

    ctx = ctx || canvasEl.getContext("2d");
    const width = PREVIEW_WIDTH;
    const height = PREVIEW_HEIGHT;

    // Clear canvas
    ctx.clearRect(0, 0, width, height);

    // Draw video frame (mirrored)
    ctx.save();
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoEl, 0, 0, width, height);
    ctx.restore();

    // Draw hand landmarks
    hands.forEach((hand) => {
      drawHand(hand.landmarks || hand);
    });
  }

  function drawHand(landmarks) {
    if (!landmarks || landmarks.length === 0) return;

    const width = PREVIEW_WIDTH;
    const height = PREVIEW_HEIGHT;

    // Draw connections
    ctx.strokeStyle = "rgba(99, 102, 241, 0.8)"; // Indigo
    ctx.lineWidth = CONNECTION_WIDTH;

    HAND_CONNECTIONS.forEach(([start, end]) => {
      const p1 = landmarks[start];
      const p2 = landmarks[end];
      if (p1 && p2) {
        ctx.beginPath();
        ctx.moveTo((1 - p1.x) * width, p1.y * height); // Mirror x
        ctx.lineTo((1 - p2.x) * width, p2.y * height);
        ctx.stroke();
      }
    });

    // Draw landmarks
    landmarks.forEach((point, index) => {
      const x = (1 - point.x) * width; // Mirror for display
      const y = point.y * height;

      // Wrist and finger tips get special treatment
      const isTip = [4, 8, 12, 16, 20].includes(index);
      const isWrist = index === 0;

      ctx.beginPath();
      ctx.arc(x, y, isWrist ? LANDMARK_RADIUS * 1.5 : LANDMARK_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = isTip
        ? "rgba(52, 211, 153, 0.9)" // Emerald for tips
        : isWrist
          ? "rgba(251, 113, 133, 0.9)" // Rose for wrist
          : "rgba(99, 102, 241, 0.7)"; // Indigo for joints
      ctx.fill();
    });
  }

  function handleMouseDown(e) {
    isDragging = true;
    dragOffset = {
      x: e.clientX - position.x,
      y: e.clientY - position.y
    };
  }

  function handleMouseMove(e) {
    if (!isDragging) return;
    position = {
      x: Math.max(0, Math.min(window.innerWidth - PREVIEW_WIDTH, e.clientX - dragOffset.x)),
      y: Math.max(0, Math.min(window.innerHeight - (isMinimized ? 40 : PREVIEW_HEIGHT), e.clientY - dragOffset.y))
    };
  }

  function handleMouseUp() {
    isDragging = false;
  }

  function toggleMinimize() {
    isMinimized = !isMinimized;
  }

  onMount(() => {
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  });

  onDestroy(() => {
    if (unsubscribe) unsubscribe();
  });
</script>

{#if !isMinimized}
  <div
    class="dev-camera-overlay"
    style="left: {position.x}px; top: {position.y}px; width: {PREVIEW_WIDTH}px;"
    class:dragging={isDragging}
  >
    <!-- Header / Drag handle -->
    <div class="overlay-header" on:mousedown={handleMouseDown} role="button" tabindex="0">
      <div class="header-left">
        <span class="status-dot" class:active={isActive}></span>
        <span class="header-title">Camera Preview</span>
        {#if handsDetected > 0}
          <span class="hands-badge">{handsDetected} hand{handsDetected > 1 ? 's' : ''}</span>
        {/if}
      </div>
      <button class="minimize-btn" on:click={toggleMinimize} aria-label="Minimize">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <line x1="2" y1="6" x2="10" y2="6" stroke="currentColor" stroke-width="1.5"/>
        </svg>
      </button>
    </div>

    <!-- Video canvas -->
    <div class="video-container" style="height: {PREVIEW_HEIGHT}px;">
      <canvas
        bind:this={canvasEl}
        width={PREVIEW_WIDTH}
        height={PREVIEW_HEIGHT}
        class="preview-canvas"
      />
      {#if handsDetected === 0}
        <div class="no-hands-overlay">
          <span class="no-hands-icon">👋</span>
          <span class="no-hands-text">Show hands to track</span>
        </div>
      {/if}
    </div>

    <!-- Footer info -->
    <div class="overlay-footer">
      <span class="fps-indicator">30 FPS</span>
      <span class="resolution">640×480</span>
    </div>
  </div>
{:else}
  <!-- Minimized state -->
  <div
    class="dev-camera-overlay minimized"
    style="left: {position.x}px; top: {position.y}px;"
    class:dragging={isDragging}
  >
    <div class="overlay-header" on:mousedown={handleMouseDown} role="button" tabindex="0">
      <div class="header-left">
        <span class="status-dot" class:active={isActive}></span>
        <span class="header-title">Camera</span>
        {#if handsDetected > 0}
          <span class="hands-badge">{handsDetected}</span>
        {/if}
      </div>
      <button class="minimize-btn" on:click={toggleMinimize} aria-label="Expand">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <rect x="2" y="5" width="8" height="2" fill="currentColor"/>
          <rect x="5" y="2" width="2" height="8" fill="currentColor"/>
        </svg>
      </button>
    </div>
  </div>
{/if}

<style>
  .dev-camera-overlay {
    position: fixed;
    z-index: 9999;
    background: rgba(17, 24, 39, 0.95);
    border: 1px solid rgba(99, 102, 241, 0.3);
    border-radius: 12px;
    overflow: hidden;
    box-shadow:
      0 25px 50px -12px rgba(0, 0, 0, 0.5),
      0 0 0 1px rgba(255, 255, 255, 0.05) inset;
    backdrop-filter: blur(20px);
    font-family: system-ui, -apple-system, sans-serif;
    user-select: none;
    transition: box-shadow 0.2s ease;
  }

  .dev-camera-overlay.dragging {
    box-shadow:
      0 35px 60px -15px rgba(0, 0, 0, 0.6),
      0 0 0 1px rgba(99, 102, 241, 0.2) inset;
    cursor: grabbing;
  }

  .dev-camera-overlay.minimized {
    width: 140px;
  }

  .overlay-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    background: linear-gradient(180deg, rgba(31, 41, 55, 0.8) 0%, rgba(17, 24, 39, 0.9) 100%);
    border-bottom: 1px solid rgba(99, 102, 241, 0.2);
    cursor: grab;
  }

  .dev-camera-overlay.dragging .overlay-header {
    cursor: grabbing;
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: rgba(107, 114, 128, 0.8);
    transition: background 0.2s ease;
  }

  .status-dot.active {
    background: #34d399;
    box-shadow: 0 0 8px rgba(52, 211, 153, 0.5);
  }

  .header-title {
    font-size: 12px;
    font-weight: 500;
    color: rgba(243, 244, 246, 0.9);
    letter-spacing: 0.02em;
  }

  .hands-badge {
    font-size: 10px;
    font-weight: 600;
    color: rgba(52, 211, 153, 0.9);
    background: rgba(52, 211, 153, 0.15);
    padding: 2px 6px;
    border-radius: 10px;
  }

  .minimize-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: none;
    background: rgba(55, 65, 81, 0.5);
    border-radius: 6px;
    color: rgba(156, 163, 175, 0.8);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .minimize-btn:hover {
    background: rgba(75, 85, 99, 0.7);
    color: rgba(243, 244, 246, 0.9);
  }

  .video-container {
    position: relative;
    background: #000;
    overflow: hidden;
  }

  .preview-canvas {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .no-hands-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
    gap: 8px;
  }

  .no-hands-icon {
    font-size: 32px;
    opacity: 0.5;
  }

  .no-hands-text {
    font-size: 12px;
    color: rgba(156, 163, 175, 0.8);
  }

  .overlay-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    background: rgba(17, 24, 39, 0.8);
    border-top: 1px solid rgba(99, 102, 241, 0.15);
  }

  .fps-indicator {
    font-size: 10px;
    font-weight: 500;
    color: rgba(52, 211, 153, 0.8);
    font-variant-numeric: tabular-nums;
  }

  .resolution {
    font-size: 10px;
    color: rgba(107, 114, 128, 0.8);
    font-variant-numeric: tabular-nums;
  }
</style>
