# Fingertip — Living Code Knowledge Graph

> Auto-generated deterministically by `.agents/skills/knowledge-graph/scripts/kg.mjs build`. Do not edit by hand — edit `docs/knowledge-graph/contracts.json` for semantic flows/invariants and re-run `kg.mjs build`.

- **Graph Digest:** `fde79ed2cb00bade` (schema `1.0.0`)
- **Nodes:** 71 modules · 18 HTTP endpoints · 2 WS channels · 18 env vars · 4 partners · 3 DB tables · 25 static assets
- **Edges:** 382 total · **Diagnostics:** 24 errors, 0 warnings

## 1. Live Dependency Topology

```mermaid
flowchart LR
  L_server_bootstrap["server-bootstrap (3)"]
  L_server_db["server-db (2)"]
  L_server_lib["server-lib (5)"]
  L_server_middleware["server-middleware (2)"]
  L_server_route["server-route (6)"]
  L_server_security["server-security (1)"]
  L_server_service["server-service (4)"]
  L_server_ws["server-ws (1)"]
  L_shared_contract["shared-contract (7)"]
  L_test["test (2)"]
  L_web_3d_lazy["web-3d-lazy (1)"]
  L_web_cold_state["web-cold-state (3)"]
  L_web_component["web-component (5)"]
  L_web_config["web-config (2)"]
  L_web_engine_contract["web-engine-contract (1)"]
  L_web_export["web-export (3)"]
  L_web_hot_path["web-hot-path (11)"]
  L_web_page["web-page (10)"]
  L_web_platform["web-platform (2)"]
  X_http["HTTP Endpoints (18)"]
  X_ws["WebSocket Channels (2)"]
  X_partners["External Partners (4)"]
  X_db["SQLite Tables (3)"]
  L_server_bootstrap --> L_server_db
  L_server_bootstrap --> L_server_lib
  L_server_bootstrap --> L_server_middleware
  L_server_bootstrap --> L_server_route
  L_server_bootstrap --> L_server_security
  L_server_bootstrap --> L_server_service
  L_server_bootstrap --> L_server_ws
  L_server_bootstrap --> L_shared_contract
  L_server_bootstrap --> X_partners
  L_server_bootstrap -->|registers| X_http
  L_server_bootstrap -->|ws| X_ws
  L_server_db --> L_server_lib
  L_server_db --> L_shared_contract
  L_server_db --> X_db
  L_server_lib --> L_server_bootstrap
  L_server_lib --> L_shared_contract
  L_server_middleware --> L_server_bootstrap
  L_server_middleware --> L_shared_contract
  L_server_middleware -->|registers| X_http
  L_server_route --> L_server_bootstrap
  L_server_route --> L_server_service
  L_server_route --> L_shared_contract
  L_server_route -->|registers| X_http
  L_server_security --> L_server_lib
  L_server_security --> L_shared_contract
  L_server_service --> L_server_lib
  L_server_service --> L_shared_contract
  L_server_service --> X_partners
  L_server_ws --> L_server_bootstrap
  L_server_ws --> L_shared_contract
  L_server_ws -->|ws| X_ws
  L_shared_contract --> X_partners
  L_test --> L_server_lib
  L_test --> L_server_security
  L_test --> L_shared_contract
  L_web_3d_lazy --> L_shared_contract
  L_web_cold_state --> L_shared_contract
  L_web_component --> L_shared_contract
  L_web_component --> L_web_3d_lazy
  L_web_component --> L_web_cold_state
  L_web_component --> L_web_export
  L_web_component --> L_web_hot_path
  L_web_component --> L_web_platform
  L_web_engine_contract --> L_shared_contract
  L_web_export --> L_shared_contract
  L_web_export --> L_web_cold_state
  L_web_export --> L_web_platform
  L_web_hot_path --> L_shared_contract
  L_web_hot_path --> L_web_cold_state
  L_web_hot_path --> L_web_engine_contract
  L_web_hot_path --> L_web_platform
  L_web_page --> L_shared_contract
  L_web_page --> L_web_3d_lazy
  L_web_page --> L_web_cold_state
  L_web_page --> L_web_component
  L_web_page --> L_web_export
  L_web_page --> L_web_hot_path
  L_web_page --> L_web_platform
  L_web_page -->|ws| X_ws
  L_web_platform --> L_shared_contract
  L_web_platform -->|calls| X_http
  L_web_platform -->|ws| X_ws
```

## 2. Module Inventory

| Module | Layer | LOC | Exports | Fan-In | Fan-Out | Tests |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `apps/server/__tests__/svgSanitizer.test.ts` | `test` | 269 | 0 | 0 | 2 | 0 |
| `apps/server/src/app.ts` | `server-bootstrap` | 257 | 8 | 12 | 2 | 0 |
| `apps/server/src/config.ts` | `server-bootstrap` | 196 | 4 | 3 | 0 | 0 |
| `apps/server/src/db/artifactStore.ts` | `server-db` | 428 | 5 | 1 | 4 | 0 |
| `apps/server/src/db/sqlite.ts` | `server-db` | 111 | 2 | 2 | 0 | 0 |
| `apps/server/src/index.ts` | `server-bootstrap` | 627 | 5 | 0 | 27 | 0 |
| `apps/server/src/lib/errors.ts` | `server-lib` | 165 | 13 | 6 | 2 | 1 |
| `apps/server/src/lib/espressoQueue.ts` | `server-lib` | 72 | 2 | 1 | 2 | 0 |
| `apps/server/src/lib/httpClient.ts` | `server-lib` | 241 | 5 | 1 | 1 | 0 |
| `apps/server/src/lib/logger.ts` | `server-lib` | 35 | 3 | 3 | 1 | 0 |
| `apps/server/src/lib/singleFlight.ts` | `server-lib` | 24 | 1 | 1 | 0 | 0 |
| `apps/server/src/middleware/ogMeta.ts` | `server-middleware` | 418 | 4 | 1 | 3 | 0 |
| `apps/server/src/middleware/rateLimit.ts` | `server-middleware` | 306 | 5 | 1 | 1 | 0 |
| `apps/server/src/routes/artifacts.ts` | `server-route` | 258 | 4 | 1 | 3 | 0 |
| `apps/server/src/routes/commons.ts` | `server-route` | 187 | 3 | 1 | 3 | 0 |
| `apps/server/src/routes/explore.ts` | `server-route` | 481 | 9 | 7 | 6 | 0 |
| `apps/server/src/routes/lens.ts` | `server-route` | 379 | 4 | 1 | 7 | 0 |
| `apps/server/src/routes/maps.ts` | `server-route` | 188 | 2 | 1 | 7 | 0 |
| `apps/server/src/routes/voice.ts` | `server-route` | 95 | 2 | 1 | 6 | 0 |
| `apps/server/src/security/svgSanitizer.ts` | `server-security` | 1487 | 6 | 2 | 3 | 1 |
| `apps/server/src/services/espresso.ts` | `server-service` | 362 | 7 | 1 | 7 | 0 |
| `apps/server/src/services/gemini.ts` | `server-service` | 2213 | 19 | 7 | 2 | 0 |
| `apps/server/src/services/gradium.ts` | `server-service` | 327 | 13 | 3 | 2 | 0 |
| `apps/server/src/services/tavily.ts` | `server-service` | 400 | 6 | 3 | 2 | 0 |
| `apps/server/src/ws/experienceHub.ts` | `server-ws` | 763 | 6 | 2 | 3 | 0 |
| `apps/web/capacitor.config.ts` | `web-config` | 18 | 1 | 0 | 0 | 0 |
| `apps/web/public/worklets/tactile-friction.js` | `web-hot-path` | 257 | 0 | 0 | 0 | 0 |
| `apps/web/src/App.tsx` | `web-page` | 287 | 2 | 1 | 14 | 0 |
| `apps/web/src/components/AccessibilityDrawer.tsx` | `web-component` | 399 | 3 | 1 | 3 | 0 |
| `apps/web/src/components/AppShell.tsx` | `web-component` | 299 | 4 | 5 | 4 | 0 |
| `apps/web/src/components/F13Icons.tsx` | `web-component` | 135 | 9 | 7 | 0 | 0 |
| `apps/web/src/components/ShareFabricateModal.tsx` | `web-component` | 958 | 4 | 3 | 8 | 0 |
| `apps/web/src/components/TactileSvgCanvas.tsx` | `web-component` | 1147 | 3 | 5 | 12 | 0 |
| `apps/web/src/engine/fourierTimbre.ts` | `web-hot-path` | 241 | 5 | 2 | 2 | 0 |
| `apps/web/src/engine/gradiumClient.ts` | `web-hot-path` | 1004 | 3 | 2 | 4 | 0 |
| `apps/web/src/engine/hapticScheduler.ts` | `web-hot-path` | 166 | 2 | 1 | 5 | 0 |
| `apps/web/src/engine/nativeHaptics.ts` | `web-hot-path` | 102 | 7 | 1 | 4 | 0 |
| `apps/web/src/engine/nativeHapticsTypes.ts` | `web-engine-contract` | 85 | 11 | 8 | 1 | 0 |
| `apps/web/src/engine/nativeHapticsWeb.ts` | `web-hot-path` | 174 | 1 | 1 | 2 | 0 |
| `apps/web/src/engine/orientationAids.ts` | `web-hot-path` | 158 | 10 | 3 | 2 | 0 |
| `apps/web/src/engine/raycastShadow.ts` | `web-hot-path` | 685 | 5 | 2 | 2 | 0 |
| `apps/web/src/engine/svgSemanticizer.ts` | `web-hot-path` | 461 | 4 | 1 | 2 | 0 |
| `apps/web/src/engine/tactileAudio.ts` | `web-hot-path` | 683 | 2 | 1 | 4 | 0 |
| `apps/web/src/engine/TactileSessionController.ts` | `web-hot-path` | 687 | 4 | 7 | 13 | 0 |
| `apps/web/src/engine/ThreeReliefCanvas.tsx` | `web-3d-lazy` | 816 | 3 | 3 | 2 | 0 |
| `apps/web/src/export/replayExporter.ts` | `web-export` | 1288 | 4 | 2 | 4 | 0 |
| `apps/web/src/export/stlExporter.ts` | `web-export` | 331 | 4 | 1 | 2 | 0 |
| `apps/web/src/export/swellPaperCompiler.ts` | `web-export` | 921 | 4 | 3 | 2 | 0 |
| `apps/web/src/main.tsx` | `web-page` | 13 | 0 | 0 | 1 | 0 |
| `apps/web/src/pages/CommonsPage.tsx` | `web-page` | 350 | 3 | 1 | 7 | 0 |
| `apps/web/src/pages/DownloadApkPage.tsx` | `web-page` | 339 | 2 | 1 | 2 | 0 |
| `apps/web/src/pages/ExperiencePhonePage.tsx` | `web-page` | 640 | 2 | 1 | 11 | 0 |
| `apps/web/src/pages/ExperienceStagePage.tsx` | `web-page` | 1187 | 2 | 1 | 7 | 0 |
| `apps/web/src/pages/ExplorePage.tsx` | `web-page` | 1004 | 3 | 4 | 9 | 0 |
| `apps/web/src/pages/FeelPostcardPage.tsx` | `web-page` | 503 | 2 | 1 | 12 | 0 |
| `apps/web/src/pages/LensPage.tsx` | `web-page` | 472 | 2 | 1 | 11 | 0 |
| `apps/web/src/pages/MapsPage.tsx` | `web-page` | 377 | 2 | 1 | 9 | 0 |
| `apps/web/src/platform/apiClient.ts` | `web-platform` | 505 | 15 | 12 | 2 | 0 |
| `apps/web/src/platform/cameraBridge.ts` | `web-platform` | 270 | 4 | 2 | 2 | 0 |
| `apps/web/src/state/a11yStore.ts` | `web-cold-state` | 200 | 2 | 14 | 2 | 0 |
| `apps/web/src/state/plateStore.ts` | `web-cold-state` | 801 | 4 | 16 | 2 | 0 |
| `apps/web/src/state/voiceStore.ts` | `web-cold-state` | 72 | 2 | 6 | 0 | 0 |
| `apps/web/vite.config.ts` | `web-config` | 54 | 1 | 0 | 0 | 0 |
| `packages/shared/__tests__/brailleAndFourier.test.ts` | `test` | 210 | 0 | 0 | 2 | 0 |
| `packages/shared/src/braille.ts` | `shared-contract` | 265 | 8 | 1 | 2 | 0 |
| `packages/shared/src/brandTokens.ts` | `shared-contract` | 253 | 4 | 3 | 0 | 0 |
| `packages/shared/src/constants.ts` | `shared-contract` | 142 | 12 | 4 | 0 | 0 |
| `packages/shared/src/fourier.ts` | `shared-contract` | 299 | 11 | 1 | 1 | 0 |
| `packages/shared/src/index.ts` | `shared-contract` | 6 | 0 | 84 | 6 | 1 |
| `packages/shared/src/schemas.ts` | `shared-contract` | 409 | 42 | 1 | 2 | 0 |
| `packages/shared/src/types.ts` | `shared-contract` | 415 | 46 | 2 | 1 | 0 |

## 3. Cross-Boundary Surface

### HTTP Endpoints
| Endpoint | Registered By | Called By |
| --- | --- | --- |
| `GET /api/artifacts/:param` | `apps/server/src/routes/artifacts.ts` | `apps/web/src/platform/apiClient.ts` |
| `GET /api/artifacts/:param/photo` | `apps/server/src/routes/artifacts.ts` | _none_ |
| `GET /api/auth/judge-status` | `apps/server/src/app.ts` | `apps/web/src/platform/apiClient.ts` |
| `GET /api/commons` | `apps/server/src/routes/commons.ts` | `apps/web/src/platform/apiClient.ts` |
| `GET /api/commons/:param` | `apps/server/src/routes/commons.ts` | _none_ |
| `GET /commons/:param` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /feel/:param` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /healthz` | `apps/server/src/app.ts` | _none_ |
| `GET /index.html` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /readyz` | `apps/server/src/app.ts` | _none_ |
| `POST /api/artifacts/publish` | `apps/server/src/routes/artifacts.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/auth/judge-unlock` | `apps/server/src/app.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/explore` | `apps/server/src/routes/explore.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/explore/query` | `apps/server/src/routes/explore.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/lens/analyze` | `apps/server/src/routes/lens.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/lens/upgrade` | `apps/server/src/routes/lens.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/maps/prewalk` | `apps/server/src/routes/maps.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/voice/token` | `apps/server/src/routes/voice.ts` | `apps/web/src/platform/apiClient.ts` |

### Environment Variables
| Variable | Boundary Class | Read By |
| --- | --- | --- |
| `APP_ORIGIN` | `server-config` | `apps/server/src/config.ts` |
| `DB_PATH` | `server-config` | `apps/server/src/config.ts` |
| `ESPRESSO_API_KEY` | `server-secret` | `apps/server/src/config.ts` |
| `ESPRESSO_BASE_URL` | `server-config` | `apps/server/src/config.ts` |
| `EXTRA_ALLOWED_ORIGINS` | `server-config` | `apps/server/src/config.ts` |
| `GEMINI_API_KEY` | `server-secret` | `apps/server/src/config.ts`, `apps/server/src/services/gemini.ts` |
| `GRADIUM_API_KEY` | `server-secret` | `apps/server/src/config.ts`, `apps/server/src/services/gradium.ts` |
| `HOST` | `server-config` | `apps/server/src/config.ts` |
| `JUDGE_PASSCODE` | `server-secret` | `apps/server/src/config.ts` |
| `LOG_LEVEL` | `server-config` | `apps/server/src/config.ts` |
| `NODE_ENV` | `server-config` | `apps/server/src/app.ts`, `apps/server/src/config.ts`, `apps/server/src/lib/errors.ts` |
| `PHOTOS_DIR` | `server-config` | `apps/server/src/config.ts` |
| `PORT` | `server-config` | `apps/server/src/config.ts` |
| `STAGE_HOST_SECRET` | `server-secret` | `apps/server/src/config.ts` |
| `TAVILY_API_KEY` | `server-secret` | `apps/server/src/config.ts`, `apps/server/src/services/tavily.ts` |
| `TRUST_PROXY_CIDRS` | `server-config` | `apps/server/src/config.ts` |
| `VITE_API_BASE_URL` | `public-client` | `apps/web/src/platform/apiClient.ts` |
| `WEB_DIST_DIR` | `server-config` | `apps/server/src/config.ts` |

### WebSocket Channels
| Channel | Handled By | Connected By |
| --- | --- | --- |
| `/ws/experience` | `apps/server/src/index.ts`, `apps/server/src/ws/experienceHub.ts` | `apps/web/src/pages/ExperiencePhonePage.tsx`, `apps/web/src/platform/apiClient.ts` |
| `/ws/stage` | `apps/server/src/ws/experienceHub.ts` | `apps/web/src/pages/ExperienceStagePage.tsx`, `apps/web/src/platform/apiClient.ts` |

### External Partners & Models
| Partner | Signals / Models | Modules |
| --- | --- | --- |
| `espresso` | `ESPRESSO_API_KEY`, `ESPRESSO_BASE_URL` | `apps/server/src/config.ts` |
| `gemini` | `@google/genai`, `GEMINI_API_KEY`, `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-decision-1` | `apps/server/src/config.ts`, `apps/server/src/services/gemini.ts`, `packages/shared/src/constants.ts` |
| `gradium` | `GRADIUM_API_KEY`, `api.gradium.ai` | `apps/server/src/config.ts`, `apps/server/src/services/gradium.ts`, `packages/shared/src/constants.ts` |
| `tavily` | `TAVILY_API_KEY`, `api.tavily.com` | `apps/server/src/config.ts`, `apps/server/src/services/tavily.ts` |

### SQLite Tables
| Table | Touched By |
| --- | --- |
| `captures` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |
| `photos` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |
| `plates` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |

## 4. End-to-End Flows & Architectural Invariants (`contracts.json`)

- **Server Health & Readiness Probes** (`health-and-readiness`): `GET /healthz` -> `GET /readyz` -> `apps/server/src/app.ts#createApp`
- **Judge Passcode Auth Gate** (`judge-unlock`): `packages/shared/src/schemas.ts#judgeUnlockRequestSchema` -> `GET /api/auth/judge-status` -> `POST /api/auth/judge-unlock` -> `apps/server/src/app.ts#constantTimeEquals` -> `apps/server/src/app.ts#isJudgeSessionAuthorized`
- **Explore: Voice/Text -> Gemini 4 -> Espresso -> saxes -> Tactile Engine** (`explore-voice-to-tactile`): `packages/shared/src/schemas.ts#exploreRequestSchema` -> `packages/shared/src/types.ts#ExploreSseEvent` -> `POST /api/explore` -> `apps/server/src/routes/explore.ts` -> `apps/server/src/services/gemini.ts` -> `apps/server/src/services/espresso.ts` -> `apps/server/src/security/svgSanitizer.ts` -> `apps/web/src/engine/TactileSessionController.ts`
- **Lens: Camera Capture -> Magic Bytes -> Gemini Polygons -> Optional Espresso Upgrade** (`lens-camera-to-polygons`): `packages/shared/src/schemas.ts#imageBase64InputSchema` -> `packages/shared/src/schemas.ts#lensAnalyzeRequestSchema` -> `packages/shared/src/schemas.ts#lensUpgradeRequestSchema` -> `POST /api/lens/analyze` -> `POST /api/lens/upgrade` -> `apps/server/src/routes/lens.ts`
- **Live 300-Phone /ws/experience -> Authenticated /ws/stage Constellation** (`stage-constellation-ws`): `packages/shared/src/schemas.ts#audienceClientMessageSchema` -> `packages/shared/src/schemas.ts#stageHostMessageSchema` -> `apps/server/src/ws/experienceHub.ts` -> `apps/web/src/pages/ExperiencePhonePage.tsx` -> `apps/web/src/pages/ExperienceStagePage.tsx`
- **DIN 32976 Braille & 3-Layer Swell-Paper / 3D STL Export** (`din-braille-swell-export`): `packages/shared/src/braille.ts` -> `packages/shared/src/fourier.ts` -> `apps/web/src/export/swellPaperCompiler.ts` -> `apps/web/src/engine/ThreeReliefCanvas.tsx`

| Invariant | Status | Rule |
| --- | --- | --- |
| `shared-contract-purity` | `active` | packages/shared depends only on zod and never imports from apps/server or apps/web. |
| `server-csp-and-auth-headers` | `active` | apps/server/src/app.ts enforces strict CSP (script-src 'self', worker-src 'self'), CORS allowlist, and timingSafeEqual passcode checks. |
| `hot-path-native-haptics-clamping` | `active` | 120Hz tactile engine never imports React; native haptics payloads clamp intensity [0,1], duration [1,250]ms, and BPM [40,220]. |
| `lazy-three-bundle-budget` | `active` | Three.js and ThreeReliefCanvas.tsx must be loaded strictly via React.lazy() to stay within <= 110 KB critical-path JS. |

## 5. Active Diagnostics

| Severity | Code | Node | Message |
| --- | --- | --- | --- |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/acoustic-guitar.json` | Referenced public asset "/plates/acoustic-guitar.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/acoustic-guitar.png` | Referenced public asset "/plates/acoustic-guitar.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/berlin-mitte.json` | Referenced public asset "/plates/berlin-mitte.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/berlin-mitte.png` | Referenced public asset "/plates/berlin-mitte.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/berlin-tv-tower.json` | Referenced public asset "/plates/berlin-tv-tower.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/berlin-tv-tower.png` | Referenced public asset "/plates/berlin-tv-tower.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/brandenburg-gate.json` | Referenced public asset "/plates/brandenburg-gate.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/brandenburg-gate.png` | Referenced public asset "/plates/brandenburg-gate.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/dna-double-helix.json` | Referenced public asset "/plates/dna-double-helix.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/dna-double-helix.png` | Referenced public asset "/plates/dna-double-helix.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/espresso-machine.json` | Referenced public asset "/plates/espresso-machine.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/espresso-machine.png` | Referenced public asset "/plates/espresso-machine.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/germany-map.json` | Referenced public asset "/plates/germany-map.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/germany-map.png` | Referenced public asset "/plates/germany-map.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/human-heart.json` | Referenced public asset "/plates/human-heart.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/human-heart.png` | Referenced public asset "/plates/human-heart.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/plant-cell.json` | Referenced public asset "/plates/plant-cell.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/plant-cell.png` | Referenced public asset "/plates/plant-cell.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/renewable-chart.json` | Referenced public asset "/plates/renewable-chart.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/renewable-chart.png` | Referenced public asset "/plates/renewable-chart.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/solar-system.json` | Referenced public asset "/plates/solar-system.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/solar-system.png` | Referenced public asset "/plates/solar-system.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/water-cycle.json` | Referenced public asset "/plates/water-cycle.json" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/water-cycle.png` | Referenced public asset "/plates/water-cycle.png" does not exist under apps/web/public/. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/app.ts` | Security/core node (server-bootstrap) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/config.ts` | Security/core node (server-bootstrap) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/index.ts` | Security/core node (server-bootstrap) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/artifacts.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/commons.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/explore.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/lens.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/maps.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/voice.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/ws/experienceHub.ts` | Security/core node (server-ws) has 0 incoming TESTS edges. |
