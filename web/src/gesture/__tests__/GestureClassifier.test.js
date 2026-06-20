import { describe, it, expect } from "vitest";
import { classify, CONFIDENCE_THRESHOLDS } from "../GestureClassifier.js";

// MediaPipe HandLandmarker landmark indices used by the classifier.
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

function baseHand() {
  return Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
}

function openPalmHand() {
  const lm = baseHand();
  lm[WRIST] = { x: 0.5, y: 0.5, z: 0 };
  lm[INDEX_MCP] = { x: 0.5, y: 0.45, z: 0 };
  lm[INDEX_TIP] = { x: 0.5, y: 0.3, z: 0 };
  lm[MIDDLE_MCP] = { x: 0.52, y: 0.45, z: 0 };
  lm[MIDDLE_TIP] = { x: 0.52, y: 0.28, z: 0 };
  lm[RING_MCP] = { x: 0.54, y: 0.45, z: 0 };
  lm[RING_TIP] = { x: 0.54, y: 0.3, z: 0 };
  lm[PINKY_MCP] = { x: 0.56, y: 0.45, z: 0 };
  lm[PINKY_TIP] = { x: 0.56, y: 0.33, z: 0 };
  lm[THUMB_TIP] = { x: 0.4, y: 0.5, z: 0 };
  return lm;
}

function curledFistHand() {
  const lm = baseHand();
  lm[WRIST] = { x: 0.5, y: 0.5, z: 0 };
  for (const [tip, mcp] of [
    [INDEX_TIP, INDEX_MCP],
    [MIDDLE_TIP, MIDDLE_MCP],
    [RING_TIP, RING_MCP],
    [PINKY_TIP, PINKY_MCP],
  ]) {
    lm[mcp] = { x: 0.52, y: 0.45, z: 0 };
    lm[tip] = { x: 0.52, y: 0.48, z: 0 }; // tip closer to wrist than mcp -> curled
  }
  lm[THUMB_TIP] = { x: 0.4, y: 0.5, z: 0 };
  return lm;
}

function pointingHand() {
  const lm = curledFistHand();
  lm[INDEX_MCP] = { x: 0.5, y: 0.45, z: 0 };
  lm[INDEX_TIP] = { x: 0.5, y: 0.25, z: 0 }; // extended far from wrist
  return lm;
}

function pinchHand() {
  const lm = curledFistHand();
  lm[THUMB_TIP] = { x: 0.45, y: 0.45, z: 0 };
  lm[INDEX_TIP] = { x: 0.46, y: 0.46, z: 0 }; // very close to thumb tip
  return lm;
}

describe("GestureClassifier.classify", () => {
  it("returns idle with zero confidence when no hands are present", () => {
    const result = classify({ hands: [], previousWrist: null, previousHandDistance: null });
    expect(result).toEqual({ intent: "idle", confidence: 0, data: {} });
  });

  it("classifies an open palm as pan with confidence >= the pan threshold", () => {
    const result = classify({
      hands: [openPalmHand()],
      previousWrist: null,
      previousHandDistance: null,
    });
    expect(result.intent).toBe("pan");
    expect(result.confidence).toBeGreaterThanOrEqual(CONFIDENCE_THRESHOLDS.pan);
    expect(result.data).toHaveProperty("wristX");
    expect(result.data).toHaveProperty("wristY");
  });

  it("increases pan confidence with wrist velocity from the previous frame", () => {
    const stationary = classify({
      hands: [openPalmHand()],
      previousWrist: { wristX: 0.5, wristY: 0.5, t: 0 },
      previousHandDistance: null,
    });
    const moving = classify({
      hands: [openPalmHand()],
      previousWrist: { wristX: 0.3, wristY: 0.5, t: -16 },
      previousHandDistance: null,
    });
    expect(moving.confidence).toBeGreaterThanOrEqual(stationary.confidence);
  });

  it("classifies a curled fist (no extended fingers, no pinch) as idle", () => {
    const result = classify({
      hands: [curledFistHand()],
      previousWrist: null,
      previousHandDistance: null,
    });
    expect(result.intent).toBe("idle");
  });

  it("classifies index-extended-others-curled as select with confidence >= 0.90", () => {
    const result = classify({
      hands: [pointingHand()],
      previousWrist: null,
      previousHandDistance: null,
    });
    expect(result.intent).toBe("select");
    expect(result.confidence).toBeGreaterThanOrEqual(0.9);
    expect(result.data).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
  });

  it("classifies a thumb+index pinch as deepInspect with confidence >= 0.90", () => {
    const result = classify({
      hands: [pinchHand()],
      previousWrist: null,
      previousHandDistance: null,
    });
    expect(result.intent).toBe("deepInspect");
    expect(result.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it("classifies two hands moving apart as zoom out", () => {
    const handA = baseHand();
    handA[WRIST] = { x: 0.3, y: 0.5, z: 0 };
    const handB = baseHand();
    handB[WRIST] = { x: 0.7, y: 0.5, z: 0 };

    const result = classify({
      hands: [handA, handB],
      previousWrist: null,
      previousHandDistance: 0.3, // distance now 0.4 -> grew -> "out"
    });
    expect(result.intent).toBe("zoom");
    expect(result.data.direction).toBe("out");
    expect(result.confidence).toBeGreaterThanOrEqual(CONFIDENCE_THRESHOLDS.zoom);
  });

  it("classifies two hands moving together as zoom in", () => {
    const handA = baseHand();
    handA[WRIST] = { x: 0.4, y: 0.5, z: 0 };
    const handB = baseHand();
    handB[WRIST] = { x: 0.6, y: 0.5, z: 0 };

    const result = classify({
      hands: [handA, handB],
      previousWrist: null,
      previousHandDistance: 0.5, // distance now 0.2 -> shrank -> "in"
    });
    expect(result.intent).toBe("zoom");
    expect(result.data.direction).toBe("in");
  });

  it("never returns an intent outside the five allowed values", () => {
    const allowed = new Set(["pan", "zoom", "select", "deepInspect", "idle"]);
    const samples = [
      classify({ hands: [], previousWrist: null, previousHandDistance: null }),
      classify({ hands: [openPalmHand()], previousWrist: null, previousHandDistance: null }),
      classify({ hands: [pointingHand()], previousWrist: null, previousHandDistance: null }),
      classify({ hands: [pinchHand()], previousWrist: null, previousHandDistance: null }),
      classify({ hands: [curledFistHand()], previousWrist: null, previousHandDistance: null }),
    ];
    for (const s of samples) {
      expect(allowed.has(s.intent)).toBe(true);
    }
  });
});
