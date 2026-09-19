# Atelier — Space Configuration Schema

> This document defines the complete JSON schema that brands use to configure an Atelier space.
> Stored in the `config` JSONB column of the `spaces` table. Validated by space-api on every write.
> Referenced by TECH-SPEC.md §5.

---

## Overview

A space config is a single JSON object that fully describes everything a Three.js renderer needs to build a brand's virtual space: the environment, where products are placed, how each product card is configured, what lighting mood is set, and what analytics are enabled.

The renderer fetches this via `GET /spaces/:slug/config` and rebuilds the entire scene from it. No other API call is needed to initialise a space.

---

## Top-Level Shape

```json
{
  "version": "1",
  "meta": { ... },
  "environment": { ... },
  "products": [ ... ],
  "navigation": { ... },
  "analytics": { ... }
}
```

---

## Full Schema Reference

### `version`

```json
"version": "1"
```

Schema version. space-api rejects configs where `version` does not match the current supported version. Increment only when breaking changes are introduced.

---

### `meta`

```json
"meta": {
  "brandId": "uuid",
  "spaceId": "uuid",
  "slug": "maison-lumiere",
  "name": "Maison Lumière — Spring Collection",
  "locale": "en",
  "currency": "EUR"
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `brandId` | UUID string | yes | Must match the JWT brand_id — space-api enforces this |
| `spaceId` | UUID string | yes | Must match the spaces table row |
| `slug` | string | yes | URL-safe identifier, alphanum+hyphens |
| `name` | string | yes | Display name shown in the browser tab |
| `locale` | string | yes | BCP 47 language tag — used for card text formatting |
| `currency` | string | yes | ISO 4217 currency code — used in price display |

---

### `environment`

Defines the visual environment of the 3D space.

```json
"environment": {
  "mood": "evening-boutique",
  "hdri": "evening-boutique",
  "background": {
    "color": "#0a0a0a",
    "gradient": false
  },
  "fog": {
    "enabled": true,
    "color": "#0a0a0a",
    "near": 10,
    "far": 30
  },
  "bounds": {
    "x": [-5, 5],
    "y": [-2, 2],
    "z": [-5, 5]
  },
  "floor": {
    "enabled": true,
    "color": "#1a1a1a",
    "reflectivity": 0.15
  },
  "ambient": {
    "intensity": 0.3
  },
  "lights": [
    {
      "type": "directional",
      "intensity": 1.2,
      "position": [5, 10, 5],
      "castShadow": true
    },
    {
      "type": "point",
      "intensity": 0.8,
      "position": [0, 3, 0],
      "color": "#ffeedd",
      "distance": 12,
      "decay": 2
    }
  ]
}
```

#### `environment.mood`

One of four fixed presets. The renderer maps this to a full scene config:

| Preset | Background | Ambient Intensity | Key Light | HDRI |
|---|---|---|---|---|
| `evening-boutique` | `#0a0a0a` | 0.3 | warm directional 1.2 | `evening-boutique` |
| `daylight-atelier` | `#f5f5f0` | 0.8 | cool directional 1.0 | `daylight-atelier` |
| `gallery-white` | `#ffffff` | 1.0 | neutral directional 0.8 | `gallery-white` |
| `night-vault` | `#050508` | 0.1 | spot 1.8 | `night-vault` |

If `mood` is set, the renderer applies the preset. Lights defined in the `lights` array **override** the preset's defaults.

#### `environment.bounds`

Camera movement is clamped to these world-unit bounds. The gesture engine enforces soft resistance at 80% of the boundary and hard stop at 100%.

```json
"bounds": {
  "x": [-5, 5],   // left–right pan limits
  "y": [-2, 2],   // up–down tilt limits
  "z": [-5, 5]    // forward–back dolly limits
}
```

#### `environment.lights`

Array of supplemental lights beyond what the mood preset provides.

| Field | Values | Description |
|---|---|---|
| `type` | `"directional"`, `"point"`, `"spot"` | Three.js light type |
| `intensity` | float | Multiplier on top of preset ambient |
| `position` | [x, y, z] | World units |
| `color` | hex string | Defaults to `#ffffff` |
| `castShadow` | boolean | Only directional and spot lights cast shadows |
| `distance` | float | Point/spot only — attenuation distance |
| `decay` | float | Point/spot only — physically correct = 2 |
| `angle` | float (radians) | Spot only — cone half-angle |
| `penumbra` | float 0–1 | Spot only — soft edge fraction |

---

### `products`

Array of products placed in the space. Each product is an object with placement, asset references, and card configuration.

```json
"products": [
  {
    "id": "uuid",
    "slug": "le-sac-noir",
    "assetId": "uuid",
    "placement": {
      "position": [0, 0, 0],
      "rotation": [0, 0.785, 0],
      "scale": 1.0
    },
    "interaction": {
      "selectRadius": 1.2,
      "inspectDistance": 1.5,
      "dwellTriggerMs": 1500
    },
    "card": {
      "initial": {
        "name": "Le Sac Noir",
        "material": "Full-grain calfskin"
      },
      "detail": {
        "price": "1250",
        "dimensions": "30 × 22 × 10 cm",
        "description": "Hand-stitched in our Lyon atelier. Single interior compartment, brass closure.",
        "colours": ["Noir", "Cognac", "Ivoire"]
      },
      "deep": {
        "craftNote": "72 individual pieces. 6 hours of hand work. Third-generation leather artisan.",
        "ctaLabel": "Reserve",
        "ctaUrl": "https://brand.com/products/le-sac-noir"
      }
    }
  }
]
```

#### `products[n].placement`

| Field | Type | Description |
|---|---|---|
| `position` | [x, y, z] | World position in the space |
| `rotation` | [rx, ry, rz] | Euler angles in radians |
| `scale` | float | Uniform scale factor. 1.0 = true-to-life scale |

#### `products[n].interaction`

| Field | Type | Description |
|---|---|---|
| `selectRadius` | float | Radius in world units within which a select gesture triggers |
| `inspectDistance` | float | Camera target distance when product enters inspect state |
| `dwellTriggerMs` | integer | Milliseconds of camera dwell before Initial card appears. Default: 1500 |

#### `products[n].card`

Three card layers shown progressively. Each layer is shown when the previous one's trigger is satisfied (dwell → Initial, select gesture → Detail, pinch hold → Deep).

**card.initial** — shown after dwell:

| Field | Type | Notes |
|---|---|---|
| `name` | string | Product name — Georgia serif, 18px |
| `material` | string | Primary material — system sans, 13px |

**card.detail** — shown on select gesture:

| Field | Type | Notes |
|---|---|---|
| `price` | string | Numeric string, currency from meta.currency |
| `dimensions` | string | Free text, shown as-is |
| `description` | string | Max 120 characters |
| `colours` | string[] | Available colour names — max 6 |

**card.deep** — shown on 1200ms pinch hold:

| Field | Type | Notes |
|---|---|---|
| `craftNote` | string | Brand story / artisan note — max 200 characters |
| `ctaLabel` | string | Button label text — max 20 characters |
| `ctaUrl` | string | Absolute URL — must be HTTPS. Opens in new tab |

---

### `navigation`

Controls how the gesture engine is configured for this specific space.

```json
"navigation": {
  "gestureSensitivity": 1.0,
  "smoothingFactor": 0.12,
  "smoothingFrames": 8,
  "defaultCameraPosition": [0, 1.6, 4],
  "defaultCameraTarget": [0, 0, 0],
  "fovDefault": 60,
  "fovMin": 30,
  "fovMax": 90,
  "panSpeed": 1.0,
  "zoomSpeed": 1.0,
  "fallbackEnabled": true
}
```

| Field | Type | Default | Description |
|---|---|---|---|
| `gestureSensitivity` | float | 1.0 | Multiplier on gesture delta before applying to camera. 0.5 = half sensitivity |
| `smoothingFactor` | float | 0.12 | Current frame weight in rolling average. Lower = more lag, smoother |
| `smoothingFrames` | integer | 8 | Number of frames in the rolling average window |
| `defaultCameraPosition` | [x, y, z] | [0, 1.6, 4] | Where the camera starts when the space loads |
| `defaultCameraTarget` | [x, y, z] | [0, 0, 0] | Where the camera looks on load |
| `fovDefault` | integer (degrees) | 60 | Starting field of view |
| `fovMin` | integer (degrees) | 30 | Minimum FOV (maximum zoom-in) |
| `fovMax` | integer (degrees) | 90 | Maximum FOV (maximum zoom-out) |
| `panSpeed` | float | 1.0 | Multiplier on pan gesture delta |
| `zoomSpeed` | float | 1.0 | Multiplier on zoom gesture delta |
| `fallbackEnabled` | boolean | true | Whether mouse/trackpad fallback is available for this space |

---

### `analytics`

Controls what analytics are collected for this space.

```json
"analytics": {
  "enabled": true,
  "consentRequired": true,
  "retentionDays": 90,
  "events": {
    "dwell": true,
    "zoom": true,
    "cardLayer": true,
    "pan": false,
    "sessionBoundary": true
  }
}
```

| Field | Type | Description |
|---|---|---|
| `enabled` | boolean | Master switch. If false, no events are ever sent regardless of customer consent |
| `consentRequired` | boolean | If true, consent banner is shown and analytics begin only after customer accepts |
| `retentionDays` | integer | How long raw events are kept in TimescaleDB. Max: brand plan limit |
| `events.dwell` | boolean | Track how long camera rests on a product |
| `events.zoom` | boolean | Track zoom depth changes near products |
| `events.cardLayer` | boolean | Track which card layers customers reach |
| `events.pan` | boolean | Track pan gestures (aggregate direction only — never coordinates) |
| `events.sessionBoundary` | boolean | Track session start and end events |

**Important:** even when all event types are enabled, no coordinates, landmark data, or camera positions are sent. Only aggregate values (duration in ms, depth as float) and categorical labels (card layer name) are transmitted.

---

## Validation Rules (enforced by space-api)

space-api validates the config against these rules before writing to the database. Any violation returns a 400 with field-level error messages.

| Rule | Detail |
|---|---|
| `meta.brandId` must match JWT brand_id | Server-enforced — cannot be spoofed via request |
| `version` must be `"1"` | Other values rejected until schema version is incremented |
| `environment.mood` must be one of the four presets | No custom moods in Phase 1 |
| `environment.bounds` x, y, z arrays must each have exactly 2 elements | [min, max] |
| `products` array — max 20 products per space | Phase 1 limit |
| `products[n].assetId` must reference an asset with `status = 'ready'` | Prevents placing unprocessed assets |
| `products[n].placement.scale` must be between 0.1 and 10.0 | Prevents invisible or scene-breaking objects |
| `products[n].card.deep.ctaUrl` must be HTTPS | No HTTP links |
| `products[n].card.detail.description` max 120 characters | Enforced for card layout integrity |
| `products[n].card.deep.craftNote` max 200 characters | Enforced for card layout integrity |
| `navigation.smoothingFactor` must be between 0.05 and 0.5 | Outside this range breaks the smoothing algorithm |
| `analytics.retentionDays` max determined by brand plan | starter: 30, pro: 90, enterprise: 365 |

---

## Minimal Valid Config (for testing)

A space with a single product, evening mood, no analytics:

```json
{
  "version": "1",
  "meta": {
    "brandId": "00000000-0000-0000-0000-000000000001",
    "spaceId": "00000000-0000-0000-0000-000000000002",
    "slug": "test-space",
    "name": "Test Space",
    "locale": "en",
    "currency": "EUR"
  },
  "environment": {
    "mood": "evening-boutique",
    "bounds": {
      "x": [-5, 5],
      "y": [-2, 2],
      "z": [-5, 5]
    }
  },
  "products": [
    {
      "id": "00000000-0000-0000-0000-000000000003",
      "slug": "test-product",
      "assetId": "00000000-0000-0000-0000-000000000004",
      "placement": {
        "position": [0, 0, 0],
        "rotation": [0, 0, 0],
        "scale": 1.0
      },
      "card": {
        "initial": {
          "name": "Test Product",
          "material": "Test material"
        },
        "detail": {
          "price": "100",
          "description": "A test product."
        },
        "deep": {
          "craftNote": "Made for testing.",
          "ctaLabel": "View",
          "ctaUrl": "https://example.com/test"
        }
      }
    }
  ],
  "navigation": {},
  "analytics": {
    "enabled": false,
    "consentRequired": true
  }
}
```

All omitted fields default to the values listed in this document.
