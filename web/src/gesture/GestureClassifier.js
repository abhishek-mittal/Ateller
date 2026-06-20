// GestureClassifier — pure geometry classification.
//
// Receives raw hand landmarks (MediaPipe HandLandmarker output: an array of
// hands, each hand an array of 21 {x, y, z} normalised landmarks) and a small
// piece of timing state (previous wrist position/time, previous inter-hand
// distance) and returns ONE of exactly five intents:
//   pan | zoom | select | deepInspect | idle
//
// Never add a sixth/fourth gesture type. Confidence thresholds below are
// fixed by __specs__/domains/gesture-engine.md and must not be tuned away
// from spec without a product decision.
//
// This module is intentionally pure (no timers, no DOM, no MediaPipe imports)
// so it can be unit tested in isolation.

export const CONFIDENCE_THRESHOLDS = {
  pan: 0.85,
  zoom: 0.8,
  select: 0.9,
  deepInspect: 0.9,
};

// MediaPipe HandLandmarker landmark indices.
const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const INDEX_MCP = 5;
const MIDDLE_TIP = 12;
const MIDDLE_MCP = 9;
const RING_TIP = 16;
const RING_MCP = 13;
const PINKY_TIP = 20;
const PINKY_MCP = 17;

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// A finger counts as "extended" when its tip is meaningfully farther from the
// wrist than its MCP (knuckle) joint is. A finger counts as "curled" when the
// tip is at or closer to the wrist than the MCP joint.
function fingerExtension(landmarks, tipIdx, mcpIdx) {
  const wrist = landmarks[WRIST];
  const tipDist = dist(landmarks[tipIdx], wrist);
  const mcpDist = dist(landmarks[mcpIdx], wrist);
  return tipDist - mcpDist;
}

function isOpenPalm(landmarks) {
  const extensions = [
    fingerExtension(landmarks, INDEX_TIP, INDEX_MCP),
    fingerExtension(landmarks, MIDDLE_TIP, MIDDLE_MCP),
    fingerExtension(landmarks, RING_TIP, RING_MCP),
    fingerExtension(landmarks, PINKY_TIP, PINKY_MCP),
  ];
  const extendedCount = extensions.filter((e) => e > 0.02).length;
  return extendedCount >= 3;
}

function isIndexPointOnly(landmarks) {
  const indexExt = fingerExtension(landmarks, INDEX_TIP, INDEX_MCP);
  const middleExt = fingerExtension(landmarks, MIDDLE_TIP, MIDDLE_MCP);
  const ringExt = fingerExtension(landmarks, RING_TIP, RING_MCP);
  const pinkyExt = fingerExtension(landmarks, PINKY_TIP, PINKY_MCP);

  const indexExtended = indexExt > 0.04;
  const othersCurled = middleExt < 0.0 && ringExt < 0.0 && pinkyExt < 0.0;
  return indexExtended && othersCurled;
}

function pinchDistance(landmarks) {
  return dist(landmarks[THUMB_TIP], landmarks[INDEX_TIP]);
}

/**
 * @param {object} input
 * @param {Array<Array<{x:number,y:number,z:number}>>} input.hands - one entry per detected hand
 * @param {{wristX:number, wristY:number, t:number}|null} input.previousWrist - last frame's primary-hand wrist position/time
 * @param {number|null} input.previousHandDistance - last frame's inter-wrist distance (zoom)
 * @returns {{intent: 'pan'|'zoom'|'select'|'deepInspect'|'idle', confidence: number, data: object}}
 */
export function classify({ hands, previousWrist, previousHandDistance }) {
  if (!hands || hands.length === 0) {
    return { intent: "idle", confidence: 0, data: {} };
  }

  // Two hands present and moving apart/together → zoom takes priority.
  if (hands.length >= 2) {
    const wristA = hands[0][WRIST];
    const wristB = hands[1][WRIST];
    const currentDistance = dist(wristA, wristB);

    if (previousHandDistance != null) {
      const delta = currentDistance - previousHandDistance;
      const magnitude = Math.abs(delta);
      // Confidence scales with how decisive the distance change is, capped at 1.
      const confidence = Math.min(1, 0.8 + magnitude * 4);
      if (confidence >= CONFIDENCE_THRESHOLDS.zoom && magnitude > 0.002) {
        return {
          intent: "zoom",
          confidence,
          data: {
            direction: delta > 0 ? "out" : "in",
            magnitude,
            currentDistance,
          },
        };
      }
    }

    return {
      intent: "idle",
      confidence: 0,
      data: { currentDistance },
    };
  }

  const primary = hands[0];

  // Pinch (thumb + index) → deepInspect candidate.
  const pinch = pinchDistance(primary);
  const PINCH_THRESHOLD = 0.05;
  if (pinch < PINCH_THRESHOLD) {
    // Closer pinch => higher confidence, clamped to [0.9, 1.0] floor at threshold.
    const confidence = Math.min(1, 0.9 + (PINCH_THRESHOLD - pinch) * 2);
    return {
      intent: "deepInspect",
      confidence,
      data: { pinchDistance: pinch },
    };
  }

  // Index extended, others curled → select candidate.
  if (isIndexPointOnly(primary)) {
    const indexExt = fingerExtension(primary, INDEX_TIP, INDEX_MCP);
    const confidence = Math.min(1, 0.9 + indexExt);
    return {
      intent: "select",
      confidence,
      data: {
        x: primary[INDEX_TIP].x,
        y: primary[INDEX_TIP].y,
      },
    };
  }

  // Open palm + wrist velocity → pan candidate.
  if (isOpenPalm(primary)) {
    const wrist = primary[WRIST];
    let velocityX = 0;
    let velocityY = 0;
    let speed = 0;

    if (previousWrist) {
      const dt = Math.max(1, wrist.t ? wrist.t - previousWrist.t : 16);
      velocityX = (wrist.x - previousWrist.wristX) / (dt / 1000);
      velocityY = (wrist.y - previousWrist.wristY) / (dt / 1000);
      speed = Math.sqrt(velocityX * velocityX + velocityY * velocityY);
    }

    // Even a stationary open palm is a valid pan-ready pose; confidence
    // reflects how much velocity backs up the intent (more decisive movement
    // = more confidence), floor at the open-palm base confidence.
    const confidence = Math.min(1, CONFIDENCE_THRESHOLDS.pan + speed * 0.1);

    return {
      intent: "pan",
      confidence,
      data: {
        wristX: wrist.x,
        wristY: wrist.y,
        velocityX,
        velocityY,
      },
    };
  }

  return { intent: "idle", confidence: 0, data: {} };
}
