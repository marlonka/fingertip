# Fingertip — Living Code Knowledge Graph

> Auto-generated deterministically by `.agents/skills/knowledge-graph/scripts/kg.mjs build`. Do not edit by hand — edit `docs/knowledge-graph/contracts.json` for semantic flows/invariants and re-run `kg.mjs build`.

- **Graph Digest:** `9ab93c4084d8b9da` (schema `1.0.0`)
- **Nodes:** 81 modules · 20 HTTP endpoints · 3 WS channels · 19 env vars · 4 partners · 4 DB tables · 27 static assets
- **Edges:** 494 total · **Diagnostics:** 10 errors, 0 warnings

## 1. Live Dependency Topology

```mermaid
flowchart LR
  L_script["script (1)"]
  L_server_bootstrap["server-bootstrap (3)"]
  L_server_db["server-db (2)"]
  L_server_lib["server-lib (7)"]
  L_server_middleware["server-middleware (2)"]
  L_server_route["server-route (5)"]
  L_server_security["server-security (1)"]
  L_server_service["server-service (11)"]
  L_server_ws["server-ws (1)"]
  L_shared_contract["shared-contract (8)"]
  L_test["test (5)"]
  L_web_cold_state["web-cold-state (3)"]
  L_web_component["web-component (4)"]
  L_web_config["web-config (2)"]
  L_web_engine_contract["web-engine-contract (1)"]
  L_web_hot_path["web-hot-path (15)"]
  L_web_page["web-page (3)"]
  L_web_platform["web-platform (7)"]
  X_http["HTTP Endpoints (20)"]
  X_ws["WebSocket Channels (3)"]
  X_partners["External Partners (4)"]
  X_db["SQLite Tables (4)"]
  L_script --> L_server_security
  L_script --> L_shared_contract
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
  L_server_middleware --> L_server_lib
  L_server_middleware --> L_shared_contract
  L_server_middleware -->|registers| X_http
  L_server_route --> L_server_bootstrap
  L_server_route --> L_server_db
  L_server_route --> L_server_lib
  L_server_route --> L_server_service
  L_server_route --> L_shared_contract
  L_server_route --> X_partners
  L_server_route -->|registers| X_http
  L_server_security --> L_server_lib
  L_server_security --> L_shared_contract
  L_server_service --> L_server_lib
  L_server_service --> L_shared_contract
  L_server_service --> X_db
  L_server_service --> X_partners
  L_server_ws --> L_server_bootstrap
  L_server_ws --> L_server_lib
  L_server_ws --> L_shared_contract
  L_server_ws -->|ws| X_ws
  L_shared_contract --> X_partners
  L_test --> L_server_bootstrap
  L_test --> L_server_lib
  L_test --> L_server_security
  L_test --> L_server_service
  L_test --> L_shared_contract
  L_test --> L_web_cold_state
  L_test --> L_web_component
  L_test --> L_web_engine_contract
  L_test --> L_web_hot_path
  L_test --> L_web_page
  L_test --> L_web_platform
  L_test --> X_partners
  L_test -->|calls| X_http
  L_test -->|ws| X_ws
  L_web_cold_state --> L_shared_contract
  L_web_component --> L_shared_contract
  L_web_component --> L_web_cold_state
  L_web_component --> L_web_hot_path
  L_web_component --> L_web_platform
  L_web_engine_contract --> L_shared_contract
  L_web_hot_path --> L_shared_contract
  L_web_hot_path --> L_web_cold_state
  L_web_hot_path --> L_web_engine_contract
  L_web_hot_path --> L_web_platform
  L_web_hot_path --> X_partners
  L_web_page --> L_shared_contract
  L_web_page --> L_web_cold_state
  L_web_page --> L_web_component
  L_web_page --> L_web_hot_path
  L_web_page --> L_web_platform
  L_web_platform --> L_shared_contract
  L_web_platform --> L_web_cold_state
  L_web_platform -->|calls| X_http
  L_web_platform -->|ws| X_ws
```

## 2. Module Inventory

| Module | Layer | LOC | Exports | Fan-In | Fan-Out | Tests |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `apps/server/__tests__/liveAndFloorplan.test.ts` | `test` | 362 | 0 | 0 | 13 | 0 |
| `apps/server/__tests__/security.test.ts` | `test` | 149 | 0 | 0 | 9 | 0 |
| `apps/server/src/app.ts` | `server-bootstrap` | 259 | 5 | 11 | 3 | 2 |
| `apps/server/src/config.ts` | `server-bootstrap` | 194 | 5 | 6 | 0 | 2 |
| `apps/server/src/db/artifactStore.ts` | `server-db` | 609 | 8 | 2 | 4 | 0 |
| `apps/server/src/db/sqlite.ts` | `server-db` | 123 | 2 | 2 | 0 | 0 |
| `apps/server/src/index.ts` | `server-bootstrap` | 647 | 5 | 4 | 28 | 2 |
| `apps/server/src/lib/errors.ts` | `server-lib` | 175 | 12 | 12 | 1 | 0 |
| `apps/server/src/lib/espressoQueue.ts` | `server-lib` | 160 | 2 | 1 | 2 | 0 |
| `apps/server/src/lib/httpClient.ts` | `server-lib` | 389 | 6 | 4 | 1 | 1 |
| `apps/server/src/lib/logger.ts` | `server-lib` | 41 | 3 | 10 | 1 | 0 |
| `apps/server/src/lib/pathGuards.ts` | `server-lib` | 41 | 2 | 3 | 0 | 0 |
| `apps/server/src/lib/routeHelpers.ts` | `server-lib` | 58 | 3 | 5 | 1 | 0 |
| `apps/server/src/lib/singleFlight.ts` | `server-lib` | 121 | 2 | 3 | 0 | 0 |
| `apps/server/src/middleware/ogMeta.ts` | `server-middleware` | 362 | 2 | 1 | 4 | 0 |
| `apps/server/src/middleware/rateLimit.ts` | `server-middleware` | 332 | 5 | 1 | 2 | 0 |
| `apps/server/src/routes/artifacts.ts` | `server-route` | 168 | 3 | 1 | 8 | 0 |
| `apps/server/src/routes/commons.ts` | `server-route` | 115 | 3 | 1 | 5 | 0 |
| `apps/server/src/routes/explore.ts` | `server-route` | 448 | 8 | 4 | 10 | 0 |
| `apps/server/src/routes/lens.ts` | `server-route` | 577 | 4 | 1 | 9 | 1 |
| `apps/server/src/routes/voice.ts` | `server-route` | 280 | 2 | 1 | 8 | 1 |
| `apps/server/src/security/svgSanitizer.ts` | `server-security` | 1753 | 6 | 3 | 3 | 1 |
| `apps/server/src/services/espresso.ts` | `server-service` | 563 | 10 | 5 | 7 | 1 |
| `apps/server/src/services/gemini.ts` | `server-service` | 72 | 1 | 8 | 12 | 2 |
| `apps/server/src/services/gemini/client.ts` | `server-service` | 82 | 4 | 6 | 3 | 0 |
| `apps/server/src/services/gemini/espressoPrompt.ts` | `server-service` | 284 | 4 | 2 | 5 | 0 |
| `apps/server/src/services/gemini/livingAid.ts` | `server-service` | 1045 | 8 | 2 | 4 | 0 |
| `apps/server/src/services/gemini/shared.ts` | `server-service` | 251 | 12 | 7 | 1 | 0 |
| `apps/server/src/services/gemini/vision.ts` | `server-service` | 584 | 7 | 2 | 5 | 0 |
| `apps/server/src/services/gemini/voiceCompanion.ts` | `server-service` | 232 | 2 | 2 | 4 | 0 |
| `apps/server/src/services/geminiLive.ts` | `server-service` | 405 | 7 | 5 | 3 | 2 |
| `apps/server/src/services/gradium.ts` | `server-service` | 448 | 6 | 4 | 5 | 2 |
| `apps/server/src/services/tavily.ts` | `server-service` | 484 | 5 | 4 | 5 | 2 |
| `apps/server/src/ws/experienceHub.ts` | `server-ws` | 786 | 5 | 2 | 4 | 0 |
| `apps/web/capacitor.config.ts` | `web-config` | 18 | 1 | 0 | 0 | 0 |
| `apps/web/public/worklets/live-mic-capture.js` | `web-hot-path` | 89 | 0 | 0 | 0 | 0 |
| `apps/web/public/worklets/tactile-friction.js` | `web-hot-path` | 56 | 0 | 0 | 0 | 0 |
| `apps/web/src/__tests__/geminiLiveCore.test.ts` | `test` | 419 | 0 | 0 | 10 | 0 |
| `apps/web/src/__tests__/tactileEngine.test.ts` | `test` | 182 | 0 | 0 | 8 | 0 |
| `apps/web/src/App.tsx` | `web-page` | 103 | 2 | 1 | 5 | 0 |
| `apps/web/src/components/AppShell.tsx` | `web-component` | 104 | 3 | 1 | 1 | 0 |
| `apps/web/src/components/F13Icons.tsx` | `web-component` | 114 | 4 | 2 | 0 | 0 |
| `apps/web/src/components/FloorPlanCameraOverlay.tsx` | `web-component` | 414 | 4 | 3 | 2 | 1 |
| `apps/web/src/components/TactileSvgCanvas.tsx` | `web-component` | 2922 | 14 | 4 | 19 | 2 |
| `apps/web/src/engine/geminiLiveClient.ts` | `web-hot-path` | 1331 | 5 | 4 | 4 | 1 |
| `apps/web/src/engine/gradiumClient.ts` | `web-hot-path` | 2125 | 4 | 2 | 5 | 0 |
| `apps/web/src/engine/hapticScheduler.ts` | `web-hot-path` | 559 | 4 | 2 | 6 | 1 |
| `apps/web/src/engine/nativeHaptics.ts` | `web-hot-path` | 108 | 8 | 1 | 4 | 0 |
| `apps/web/src/engine/nativeHapticsTypes.ts` | `web-engine-contract` | 88 | 12 | 11 | 1 | 1 |
| `apps/web/src/engine/nativeHapticsWeb.ts` | `web-hot-path` | 199 | 1 | 1 | 2 | 0 |
| `apps/web/src/engine/orientationAids.ts` | `web-hot-path` | 522 | 13 | 6 | 2 | 0 |
| `apps/web/src/engine/raycastShadow.ts` | `web-hot-path` | 642 | 4 | 2 | 3 | 0 |
| `apps/web/src/engine/svgDomUtils.ts` | `web-hot-path` | 1192 | 26 | 6 | 1 | 0 |
| `apps/web/src/engine/svgPath2dExtractor.ts` | `web-hot-path` | 2215 | 10 | 1 | 4 | 0 |
| `apps/web/src/engine/svgSemanticizer.ts` | `web-hot-path` | 733 | 4 | 2 | 5 | 0 |
| `apps/web/src/engine/tactileAudio.ts` | `web-hot-path` | 1606 | 2 | 2 | 1 | 0 |
| `apps/web/src/engine/tactileField.ts` | `web-hot-path` | 2367 | 5 | 3 | 2 | 1 |
| `apps/web/src/engine/TactileSessionController.ts` | `web-hot-path` | 2786 | 7 | 4 | 20 | 1 |
| `apps/web/src/main.tsx` | `web-page` | 13 | 0 | 0 | 1 | 0 |
| `apps/web/src/pages/ExplorePage.tsx` | `web-page` | 1004 | 10 | 2 | 15 | 1 |
| `apps/web/src/platform/a11yAnnouncer.ts` | `web-platform` | 178 | 6 | 3 | 1 | 1 |
| `apps/web/src/platform/apiClient.ts` | `web-platform` | 736 | 21 | 5 | 2 | 0 |
| `apps/web/src/platform/cameraBridge.ts` | `web-platform` | 366 | 7 | 4 | 3 | 1 |
| `apps/web/src/platform/capacitorEnv.ts` | `web-platform` | 8 | 1 | 4 | 0 | 0 |
| `apps/web/src/platform/hardwareKeys.ts` | `web-platform` | 209 | 4 | 2 | 0 | 0 |
| `apps/web/src/platform/talkBackBridge.ts` | `web-platform` | 315 | 7 | 2 | 0 | 0 |
| `apps/web/src/platform/wsGuards.ts` | `web-platform` | 13 | 4 | 2 | 1 | 0 |
| `apps/web/src/state/a11yStore.ts` | `web-cold-state` | 194 | 4 | 5 | 2 | 0 |
| `apps/web/src/state/plateStore.ts` | `web-cold-state` | 759 | 3 | 5 | 2 | 1 |
| `apps/web/src/state/voiceStore.ts` | `web-cold-state` | 64 | 3 | 7 | 0 | 2 |
| `apps/web/vite.config.ts` | `web-config` | 54 | 1 | 0 | 0 | 0 |
| `packages/shared/src/braille.ts` | `shared-contract` | 513 | 13 | 1 | 4 | 0 |
| `packages/shared/src/brandTokens.ts` | `shared-contract` | 147 | 4 | 2 | 0 | 0 |
| `packages/shared/src/chartLut.ts` | `shared-contract` | 71 | 2 | 1 | 1 | 0 |
| `packages/shared/src/constants.ts` | `shared-contract` | 144 | 13 | 6 | 0 | 0 |
| `packages/shared/src/imageMagic.ts` | `shared-contract` | 82 | 5 | 2 | 1 | 0 |
| `packages/shared/src/index.ts` | `shared-contract` | 7 | 0 | 81 | 7 | 4 |
| `packages/shared/src/schemas.ts` | `shared-contract` | 333 | 36 | 1 | 2 | 0 |
| `packages/shared/src/types.ts` | `shared-contract` | 407 | 46 | 3 | 1 | 0 |
| `scripts/seedPlates.ts` | `script` | 1989 | 0 | 0 | 3 | 0 |
| `tests/e2e/smoke.spec.ts` | `test` | 52 | 0 | 0 | 0 | 0 |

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
| `GET /healthz` | `apps/server/src/app.ts` | `apps/server/__tests__/security.test.ts` |
| `GET /index.html` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /readyz` | `apps/server/src/app.ts` | _none_ |
| `POST /api/artifacts/publish` | `apps/server/src/routes/artifacts.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/auth/judge-unlock` | `apps/server/src/app.ts` | `apps/server/__tests__/liveAndFloorplan.test.ts`, `apps/server/__tests__/security.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/explore` | `apps/server/src/routes/explore.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/explore/query` | `apps/server/src/routes/explore.ts` | _none_ |
| `POST /api/lens/analyze` | `apps/server/src/routes/lens.ts` | `apps/server/__tests__/liveAndFloorplan.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/lens/upgrade` | `apps/server/src/routes/lens.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/live/token` | `apps/server/src/routes/voice.ts` | `apps/server/__tests__/liveAndFloorplan.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/voice/speak` | `apps/server/src/routes/voice.ts` | _none_ |
| `POST /api/voice/token` | `apps/server/src/routes/voice.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/voice/transcribe` | `apps/server/src/routes/voice.ts` | _none_ |

### Environment Variables
| Variable | Boundary Class | Read By |
| --- | --- | --- |
| `APP_ORIGIN` | `server-config` | `apps/server/src/config.ts` |
| `DB_PATH` | `server-config` | `apps/server/src/config.ts` |
| `DEV` | `public-client` | `apps/web/src/platform/apiClient.ts` |
| `ESPRESSO_API_KEY` | `server-secret` | `apps/server/src/config.ts` |
| `ESPRESSO_BASE_URL` | `server-config` | `apps/server/src/config.ts` |
| `EXTRA_ALLOWED_ORIGINS` | `server-config` | `apps/server/src/config.ts` |
| `FLY_APP_NAME` | `server-config` | `apps/server/src/middleware/rateLimit.ts` |
| `GEMINI_API_KEY` | `server-secret` | `apps/server/src/config.ts`, `apps/server/src/services/gemini/client.ts`, `apps/server/src/services/geminiLive.ts` |
| `GRADIUM_API_KEY` | `server-secret` | `apps/server/src/config.ts`, `apps/server/src/services/gradium.ts` |
| `HOST` | `server-config` | `apps/server/src/config.ts` |
| `JUDGE_PASSCODE` | `server-secret` | `apps/server/src/config.ts` |
| `LOG_LEVEL` | `server-config` | `apps/server/src/config.ts` |
| `NODE_ENV` | `server-config` | `apps/server/src/app.ts`, `apps/server/src/config.ts`, `apps/server/src/lib/errors.ts` |
| `PORT` | `server-config` | `apps/server/src/config.ts` |
| `STAGE_HOST_SECRET` | `server-secret` | `apps/server/src/config.ts` |
| `TAVILY_API_KEY` | `server-secret` | `apps/server/src/config.ts`, `apps/server/src/services/tavily.ts` |
| `TRUST_PROXY_CIDRS` | `server-config` | `apps/server/src/config.ts` |
| `VITE_API_BASE_URL` | `public-client` | `apps/web/src/platform/apiClient.ts` |
| `WEB_DIST_DIR` | `server-config` | `apps/server/src/config.ts` |

### WebSocket Channels
| Channel | Handled By | Connected By |
| --- | --- | --- |
| `/ws/experience` | `apps/server/src/index.ts`, `apps/server/src/ws/experienceHub.ts` | `apps/web/src/platform/apiClient.ts` |
| `/ws/stage` | `apps/server/src/ws/experienceHub.ts` | `apps/web/src/platform/apiClient.ts` |
| `wss://api.gradium.ai` | _none_ | `apps/web/src/__tests__/geminiLiveCore.test.ts` |

### External Partners & Models
| Partner | Signals / Models | Modules |
| --- | --- | --- |
| `espresso` | `ESPRESSO_API_KEY`, `ESPRESSO_BASE_URL`, `model:espresso` | `apps/server/__tests__/liveAndFloorplan.test.ts`, `apps/server/src/config.ts` |
| `gemini` | `@google/genai`, `GEMINI_API_KEY`, `gemini-3.8-live`, `gemini-4-neon`, `gemini-live-unconfigured` | `apps/server/__tests__/liveAndFloorplan.test.ts`, `apps/server/src/config.ts`, `apps/server/src/routes/voice.ts`, `apps/server/src/services/gemini.ts`, `apps/server/src/services/gemini/client.ts`, `apps/server/src/services/gemini/shared.ts`, `apps/server/src/services/gemini/vision.ts`, `apps/server/src/services/gemini/voiceCompanion.ts`, `apps/server/src/services/geminiLive.ts`, `apps/web/src/__tests__/geminiLiveCore.test.ts`, `packages/shared/src/constants.ts` |
| `gradium` | `GRADIUM_API_KEY`, `api.gradium.ai` | `apps/server/src/config.ts`, `apps/server/src/services/gradium.ts`, `apps/web/src/__tests__/geminiLiveCore.test.ts`, `apps/web/src/engine/gradiumClient.ts`, `packages/shared/src/constants.ts` |
| `tavily` | `TAVILY_API_KEY`, `api.tavily.com` | `apps/server/src/config.ts`, `apps/server/src/services/tavily.ts` |

### SQLite Tables
| Table | Touched By |
| --- | --- |
| `captures` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |
| `photos` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |
| `plates` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |
| `under` | `apps/server/src/services/geminiLive.ts (UPDATE)` |

## 4. End-to-End Flows & Architectural Invariants (`contracts.json`)

- **Server Health & Readiness Probes** (`health-and-readiness`): `GET /healthz` -> `GET /readyz` -> `apps/server/src/app.ts#createApp`
- **Judge Passcode Auth Gate** (`judge-unlock`): `packages/shared/src/schemas.ts#judgeUnlockRequestSchema` -> `GET /api/auth/judge-status` -> `POST /api/auth/judge-unlock` -> `apps/server/src/app.ts#constantTimeEquals` -> `apps/server/src/app.ts#isJudgeSessionAuthorized`
- **Explore: Gemini 3.8 Live Voice -> Gemini 4 Neon -> Espresso -> saxes -> Tactile Engine** (`explore-voice-to-tactile`): `packages/shared/src/schemas.ts#exploreRequestSchema` -> `packages/shared/src/types.ts#ExploreSseEvent` -> `POST /api/live/token` -> `POST /api/explore` -> `apps/server/src/routes/voice.ts` -> `apps/server/src/routes/explore.ts` -> `apps/server/src/services/geminiLive.ts` -> `apps/server/src/services/gemini.ts` -> `apps/server/src/services/gemini/voiceCompanion.ts` -> `apps/server/src/services/espresso.ts` -> `apps/server/src/security/svgSanitizer.ts` -> `apps/web/src/engine/geminiLiveClient.ts` -> `apps/web/src/engine/TactileSessionController.ts` -> `apps/web/src/pages/ExplorePage.tsx`
- **Lens: Camera Capture -> Magic Bytes -> 2D Floor Plan / Espresso Ref / Braille** (`lens-camera-to-polygons`): `packages/shared/src/imageMagic.ts` -> `packages/shared/src/schemas.ts#imageBase64InputSchema` -> `packages/shared/src/schemas.ts#lensAnalyzeRequestSchema` -> `packages/shared/src/schemas.ts#lensUpgradeRequestSchema` -> `POST /api/lens/analyze` -> `POST /api/lens/upgrade` -> `apps/server/src/routes/lens.ts` -> `apps/web/src/components/FloorPlanCameraOverlay.tsx`
- **Live /ws/experience -> Authenticated /ws/stage Constellation Hub** (`stage-constellation-ws`): `packages/shared/src/schemas.ts#audienceClientMessageSchema` -> `packages/shared/src/schemas.ts#stageHostMessageSchema` -> `apps/server/src/ws/experienceHub.ts` -> `apps/web/src/platform/apiClient.ts`
- **DIN 32976 Braille & Raised-Ink Tactile Field Rendering** (`din-braille-swell-export`): `packages/shared/src/braille.ts` -> `packages/shared/src/chartLut.ts` -> `apps/web/src/engine/tactileField.ts` -> `apps/web/src/components/TactileSvgCanvas.tsx`

| Invariant | Status | Rule |
| --- | --- | --- |
| `shared-contract-purity` | `active` | packages/shared depends only on zod and never imports from apps/server or apps/web. |
| `server-csp-and-auth-headers` | `active` | apps/server/src/app.ts enforces strict CSP (script-src 'self', worker-src 'self'), CORS allowlist, and timingSafeEqual passcode checks. |
| `hot-path-native-haptics-clamping` | `active` | 120Hz tactile engine never imports React; native haptics payloads clamp intensity [0,1], duration [1,250]ms, and BPM [40,220]. |

## 5. Active Diagnostics

| Severity | Code | Node | Message |
| --- | --- | --- | --- |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/berlin-mitte.png` | Referenced public asset "/plates/berlin-mitte.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/berlin-tv-tower.png` | Referenced public asset "/plates/berlin-tv-tower.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/brandenburg-gate.png` | Referenced public asset "/plates/brandenburg-gate.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/dna-double-helix.png` | Referenced public asset "/plates/dna-double-helix.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/espresso-machine.png` | Referenced public asset "/plates/espresso-machine.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/germany-map.png` | Referenced public asset "/plates/germany-map.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/plant-cell.png` | Referenced public asset "/plates/plant-cell.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/renewable-chart.png` | Referenced public asset "/plates/renewable-chart.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/solar-system.png` | Referenced public asset "/plates/solar-system.png" does not exist under apps/web/public/. |
| **ERROR** | `MISSING_STATIC_ASSET` | `asset:/plates/water-cycle.png` | Referenced public asset "/plates/water-cycle.png" does not exist under apps/web/public/. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/artifacts.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/commons.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/explore.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/ws/experienceHub.ts` | Security/core node (server-ws) has 0 incoming TESTS edges. |
