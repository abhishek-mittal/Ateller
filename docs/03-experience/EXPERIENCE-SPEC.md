# Atelier — Brand Experience Specification

> Version: 0.1 · Status: Draft · Date: 2026-06-19
> This document is the design contract for the experience layer.
> Every decision here is non-negotiable without a brand review.

---

## 1. The Experience Philosophy

Atelier is not a website. It is not an app. It is not a 3D product viewer.

It is a room. The customer is in it.

Everything — timing, typography, gesture response, card design, lighting — must reinforce this. The moment anything feels like a UI, the illusion breaks. The moment anything feels rushed or mechanical, the luxury perception collapses.

**Three principles that govern every decision:**

**Restraint.** Less on screen at any moment than feels necessary. Luxury is editing.

**Intentionality.** Nothing appears without the customer asking for it. No auto-playing information, no tooltips on hover, no pop-ups.

**Pace.** Things take slightly longer to appear and disappear than feels technically necessary. This is deliberate. Luxury moves at a different tempo than commerce.

---

## 2. Interaction Grammar

### 2.1 The Three Gestures (only three, ever)

| Gesture | Action | Spatial Metaphor |
|---|---|---|
| Open palm, move in any direction | Pan — move through the space | Walking along a display |
| Both hands apart / together | Zoom out / Zoom in | Leaning toward a piece |
| Index finger raised, held 800ms | Select — focus a product | The SA handing it to you |
| Thumb + index pinch, held 1200ms | Deep inspect | Turning it over in your hands |

**Why only three gestures:** More gestures = cognitive load = the customer is managing a UI, not experiencing a space. Every gesture added is a luxury experience point lost.

### 2.2 Gesture Feedback

Gesture state is communicated through the cursor indicator — a minimal circle in the bottom-right quadrant of the viewport:

| State | Indicator |
|---|---|
| Tracking active, idle | Thin circle, 16px, 40% opacity white |
| Pan detected | Circle fills slightly, moves in pan direction |
| Zoom detected | Circle scales up (zoom in) or down (zoom out) |
| Select dwell building | Circle fills clockwise over 800ms |
| Select confirmed | Circle flashes once, disappears |

No text labels. No icons. No progress bars. Just the circle.

### 2.3 Navigation Bounds

The space is finite. Customers cannot drift beyond the bounds set in the space config. At the boundary:
- Camera movement decelerates over the last 20% of available travel (spring resistance)
- No hard stop, no bounce — a gentle resistance, like a room's wall

---

## 3. Product Card System

### 3.1 Trigger

A product card appears when the customer dwells near a product for **1,500ms** with an open palm. This duration is intentional — it filters accidental passes from deliberate attention.

### 3.2 Three-Layer Card Architecture

Cards reveal information in three layers. Each layer requires a deliberate gesture to unlock.

**Layer 1 — Initial (auto-appears at 1,500ms dwell)**

```
┌─────────────────────────────┐
│                             │
│  Neverfull MM               │  ← Product name, 18px, light weight
│                             │
│  Crafted in Monogram        │  ← One-line story, 12px, muted
│  canvas since 1930.         │
│                             │
│  Coated canvas ·            │  ← Material line, 11px, most muted
│  Gold-color hardware        │
│                             │
└─────────────────────────────┘
```

**Layer 2 — Detail (index finger raised → select gesture)**

```
┌─────────────────────────────┐
│  Neverfull MM               │
│  Crafted in Monogram...     │
│  ─────────────────          │  ← Separator line
│                             │
│  The Neverfull MM in        │  ← Full description, 12px
│  iconic Monogram canvas...  │
│                             │
│  Noir · Marine Rouge        │  ← Colorways as text, not swatches
│  Beige Crème                │
│                             │
│  €1,550                     │  ← Price, 16px, same weight as name
│  31 × 28 × 14 cm           │
│                             │
│  ────────────────────────   │
│  Explore →                  │  ← Link to brand's PDP
└─────────────────────────────┘
```

**Layer 3 — Deep Inspect (pinch + hold 1,200ms)**

```
┌─────────────────────────────┐
│  [Layer 2 content]          │
│  ─────────────────          │
│                             │
│  Made in France             │  ← Origin
│                             │
│  Each canvas is heat-       │  ← Craftsman note — this is
│  stamped individually       │    the most important line
│  at the Asnières atelier.   │    for luxury perception
│                             │
│  Care: Wipe with a soft     │  ← Care note
│  dry cloth. Avoid           │
│  prolonged exposure.        │
│                             │
└─────────────────────────────┘
```

### 3.3 Card Visual Design

- **Background:** rgba(10, 10, 10, 0.72) — near-black glass
- **Backdrop filter:** blur(24px) saturate(180%)
- **Border:** 1px solid rgba(255, 255, 255, 0.08)
- **Border radius:** 12px
- **Padding:** 24px
- **Max width:** 280px
- **Position:** Anchored in 3D space above/beside product — not a 2D overlay
- **Typography:** System serif for product name (Georgia, 'Times New Roman'). System sans for all other text (-apple-system, 'Inter').

### 3.4 Card Animation

| Event | Animation | Duration | Easing |
|---|---|---|---|
| Card appears | Opacity 0→1, translateY +8px→0 | 400ms | ease-out |
| Layer transition | Content cross-fades | 250ms | ease-in-out |
| Card disappears | Opacity 1→0 | 300ms | ease-in |

**Non-negotiable:** No spring physics, no bounce, no scale transforms on cards. These feel playful. Luxury cards simply appear and disappear.

---

## 4. Mood Presets

Brands select a mood. Atelier maps mood to full environment config. Brands do not configure individual lighting parameters.

### evening-boutique
Warm, directional lighting. Deep shadow. Amber undertones. Reference: LV Champs-Élysées at 8pm.
- Ambient: 0.25 intensity, #1a1208
- Key light: 1.4 intensity, #fff5e0, position [2, 4, 1]
- Background: Dark interior HDRI
- Fog: Enabled, density 0.018, #0d0a06

### daylight-atelier
Cool, diffuse lighting. Soft shadows. White walls. Reference: Hermès workshop, midday.
- Ambient: 0.6 intensity, #f5f5f0
- Key light: 0.9 intensity, #fffef8, position [3, 6, 2]
- Background: Bright interior HDRI
- Fog: Disabled

### gallery-white
Maximum neutrality. Products read against a white void. Reference: Gagosian.
- Ambient: 0.8 intensity, #ffffff
- Key light: 0.5 intensity, #ffffff, position [0, 8, 0]
- Background: Pure white (#fafafa)
- Fog: Disabled

### night-vault
Dramatic, theatrical. Single spotlight per product. Deep black surround. Reference: Cartier jewellery vault.
- Ambient: 0.05 intensity, #000000
- Spotlights: 2.0 intensity per product position, #fff0e0
- Background: Pitch black HDRI
- Fog: Enabled, density 0.03, #000000

---

## 5. Session Onboarding

The first 10 seconds determine whether the customer understands how to navigate. Get this wrong and they leave.

### 5.1 Sequence

1. **Space loads** — product visible, camera at start position, everything still
2. **Consent banner appears** (see §5.2) — 600ms fade in
3. **Customer grants camera** — banner fades out
4. **Onboarding gesture prompt** — single animation plays once (see §5.3)
5. **Tracking begins** — cursor indicator appears
6. **Customer navigates freely**

No skip button on the gesture prompt. It plays once, 3 seconds, then disappears automatically.

### 5.2 Privacy Consent Banner

```
┌────────────────────────────────────────────┐
│                                            │
│  This experience uses your camera          │
│  to read hand gestures.                    │
│                                            │
│  Your camera feed is processed entirely    │
│  on your device. Nothing is recorded       │
│  or transmitted.                           │
│                                            │
│  [Enable camera]    [Browse without gestures] │
│                                            │
└────────────────────────────────────────────┘
```

- "Browse without gestures" falls back to mouse/trackpad — identical experience, no gesture recognition
- Banner language is reviewed per brand — some brands may localise it

### 5.3 Gesture Prompt Animation

A single looping hand silhouette animation, 3 seconds:
- Open palm appears, moves left → right (pan)
- Pauses 0.5s
- Both hands appear, move apart (zoom)
- Pauses 0.5s
- Index finger raises, holds (select)
- Fades out

Rendered as an SVG animation — no video file, no external asset.

---

## 6. Typography Scale

| Use | Font | Size | Weight | Color |
|---|---|---|---|---|
| Product name (card) | Georgia, serif | 18px | 300 | rgba(255,255,255,0.95) |
| Story / description | -apple-system, sans | 12px | 400 | rgba(255,255,255,0.65) |
| Material / meta | -apple-system, sans | 11px | 400 | rgba(255,255,255,0.40) |
| Price | -apple-system, sans | 16px | 300 | rgba(255,255,255,0.90) |
| UI elements (cursor label) | -apple-system, sans | 10px | 400 | rgba(255,255,255,0.30) |
| CTA (Explore →) | -apple-system, sans | 12px | 400 | rgba(255,255,255,0.55) |

No bold weights in cards. Luxury communicates through restraint, not emphasis.

---

## 7. Loading State

Space load is progressive — customers should see something within 1 second.

**Load sequence:**
1. 0–200ms: Black screen with brand logo (centered, white, 120px wide)
2. 200ms–1s: LOD0 (low poly) products appear in space — ghosted at 40% opacity
3. 1s–3s: LOD0 renders fully, space elements load in
4. 3s+: LOD1/LOD2 stream in as customer navigates — invisible transition

**What never happens:** A loading spinner on a white background. A percentage counter. A "Loading assets..." message.

---

## 8. What Atelier Never Does

These are design laws, not guidelines:

- No auto-rotation of products
- No auto-play of any kind
- No push notifications or prompts after onboarding
- No grid or list view of products
- No search bar in the space
- No social sharing buttons inside the space
- No price comparison features
- No "customers also viewed" or recommendation logic
- No sound or music (brands may request this — default is always silent)
- No hamburger menu
- No visible URL bar manipulation (space runs on a clean, full-viewport canvas)
