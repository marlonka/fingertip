# Fingertip — Living Code Knowledge Graph

> Auto-generated deterministically by `.agents/skills/knowledge-graph/scripts/kg.mjs build`. Do not edit by hand — edit `docs/knowledge-graph/contracts.json` for semantic flows/invariants and re-run `kg.mjs build`.

- **Graph Digest:** `ff2c0d8201c9cd6e` (schema `1.0.0`)
- **Nodes:** 92 modules · 23 HTTP endpoints · 3 WS channels · 19 env vars · 4 partners · 3 DB tables · 27 static assets
- **Edges:** 611 total · **Diagnostics:** 20 errors, 0 warnings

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
  L_test["test (16)"]
  L_web_cold_state["web-cold-state (3)"]
  L_web_component["web-component (4)"]
  L_web_config["web-config (2)"]
  L_web_engine_contract["web-engine-contract (1)"]
  L_web_hot_path["web-hot-path (15)"]
  L_web_page["web-page (3)"]
  L_web_platform["web-platform (7)"]
  X_http["HTTP Endpoints (23)"]
  X_ws["WebSocket Channels (3)"]
  X_partners["External Partners (4)"]
  X_db["SQLite Tables (3)"]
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
  L_server_service --> X_partners
  L_server_ws --> L_server_bootstrap
  L_server_ws --> L_server_lib
  L_server_ws --> L_shared_contract
  L_server_ws -->|ws| X_ws
  L_shared_contract --> X_partners
  L_test --> L_server_bootstrap
  L_test --> L_server_db
  L_test --> L_server_lib
  L_test --> L_server_middleware
  L_test --> L_server_security
  L_test --> L_server_service
  L_test --> L_server_ws
  L_test --> L_shared_contract
  L_test --> L_web_cold_state
  L_test --> L_web_component
  L_test --> L_web_engine_contract
  L_test --> L_web_hot_path
  L_test --> L_web_page
  L_test --> L_web_platform
  L_test --> X_db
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
| `apps/server/__tests__/espresso.test.ts` | `test` | 214 | 0 | 0 | 5 | 0 |
| `apps/server/__tests__/geminiLiveToken.test.ts` | `test` | 500 | 0 | 0 | 11 | 0 |
| `apps/server/__tests__/routes.test.ts` | `test` | 1542 | 0 | 0 | 17 | 0 |
| `apps/server/__tests__/svgSanitizer.test.ts` | `test` | 286 | 0 | 0 | 2 | 0 |
| `apps/server/src/app.ts` | `server-bootstrap` | 259 | 5 | 11 | 3 | 2 |
| `apps/server/src/config.ts` | `server-bootstrap` | 194 | 5 | 6 | 0 | 2 |
| `apps/server/src/db/artifactStore.ts` | `server-db` | 609 | 8 | 3 | 4 | 1 |
| `apps/server/src/db/sqlite.ts` | `server-db` | 123 | 2 | 3 | 0 | 1 |
| `apps/server/src/index.ts` | `server-bootstrap` | 647 | 5 | 4 | 28 | 2 |
| `apps/server/src/lib/errors.ts` | `server-lib` | 175 | 12 | 14 | 1 | 2 |
| `apps/server/src/lib/espressoQueue.ts` | `server-lib` | 160 | 2 | 2 | 2 | 1 |
| `apps/server/src/lib/httpClient.ts` | `server-lib` | 389 | 6 | 5 | 1 | 2 |
| `apps/server/src/lib/logger.ts` | `server-lib` | 41 | 3 | 10 | 1 | 0 |
| `apps/server/src/lib/pathGuards.ts` | `server-lib` | 41 | 2 | 3 | 0 | 0 |
| `apps/server/src/lib/routeHelpers.ts` | `server-lib` | 58 | 3 | 5 | 1 | 0 |
| `apps/server/src/lib/singleFlight.ts` | `server-lib` | 121 | 2 | 3 | 0 | 0 |
| `apps/server/src/middleware/ogMeta.ts` | `server-middleware` | 362 | 2 | 1 | 4 | 0 |
| `apps/server/src/middleware/rateLimit.ts` | `server-middleware` | 332 | 5 | 2 | 2 | 1 |
| `apps/server/src/routes/artifacts.ts` | `server-route` | 168 | 3 | 1 | 8 | 1 |
| `apps/server/src/routes/commons.ts` | `server-route` | 115 | 3 | 1 | 5 | 1 |
| `apps/server/src/routes/explore.ts` | `server-route` | 448 | 8 | 4 | 10 | 1 |
| `apps/server/src/routes/lens.ts` | `server-route` | 577 | 4 | 1 | 9 | 2 |
| `apps/server/src/routes/voice.ts` | `server-route` | 280 | 2 | 1 | 8 | 2 |
| `apps/server/src/security/svgSanitizer.ts` | `server-security` | 1753 | 6 | 4 | 3 | 2 |
| `apps/server/src/services/espresso.ts` | `server-service` | 504 | 10 | 7 | 7 | 3 |
| `apps/server/src/services/gemini.ts` | `server-service` | 72 | 1 | 9 | 12 | 3 |
| `apps/server/src/services/gemini/client.ts` | `server-service` | 81 | 4 | 6 | 3 | 0 |
| `apps/server/src/services/gemini/espressoPrompt.ts` | `server-service` | 303 | 4 | 2 | 5 | 0 |
| `apps/server/src/services/gemini/livingAid.ts` | `server-service` | 1044 | 8 | 2 | 4 | 0 |
| `apps/server/src/services/gemini/shared.ts` | `server-service` | 251 | 12 | 7 | 1 | 0 |
| `apps/server/src/services/gemini/vision.ts` | `server-service` | 584 | 7 | 2 | 5 | 0 |
| `apps/server/src/services/gemini/voiceCompanion.ts` | `server-service` | 232 | 2 | 2 | 4 | 0 |
| `apps/server/src/services/geminiLive.ts` | `server-service` | 402 | 7 | 4 | 3 | 1 |
| `apps/server/src/services/gradium.ts` | `server-service` | 448 | 6 | 4 | 5 | 2 |
| `apps/server/src/services/tavily.ts` | `server-service` | 484 | 5 | 4 | 5 | 2 |
| `apps/server/src/ws/experienceHub.ts` | `server-ws` | 786 | 5 | 3 | 4 | 1 |
| `apps/web/capacitor.config.ts` | `web-config` | 18 | 1 | 0 | 0 | 0 |
| `apps/web/public/worklets/live-mic-capture.js` | `web-hot-path` | 89 | 0 | 0 | 0 | 0 |
| `apps/web/public/worklets/tactile-friction.js` | `web-hot-path` | 56 | 0 | 0 | 0 | 0 |
| `apps/web/src/__tests__/a11yAnnouncer.test.ts` | `test` | 231 | 0 | 0 | 3 | 0 |
| `apps/web/src/__tests__/blindOrientation.test.ts` | `test` | 364 | 0 | 0 | 3 | 0 |
| `apps/web/src/__tests__/canvasTalkBackIntegration.test.ts` | `test` | 340 | 0 | 0 | 7 | 0 |
| `apps/web/src/__tests__/directHover.test.ts` | `test` | 729 | 0 | 0 | 6 | 0 |
| `apps/web/src/__tests__/geminiLiveClient.test.ts` | `test` | 666 | 0 | 0 | 4 | 0 |
| `apps/web/src/__tests__/ridgeHaptics.test.ts` | `test` | 395 | 0 | 0 | 5 | 0 |
| `apps/web/src/__tests__/tactileField.test.ts` | `test` | 615 | 0 | 0 | 7 | 0 |
| `apps/web/src/__tests__/voiceMicUx.test.ts` | `test` | 1138 | 0 | 0 | 13 | 0 |
| `apps/web/src/__tests__/zoomLodTactile.test.ts` | `test` | 876 | 0 | 0 | 5 | 0 |
| `apps/web/src/App.tsx` | `web-page` | 103 | 2 | 1 | 5 | 0 |
| `apps/web/src/components/AppShell.tsx` | `web-component` | 104 | 3 | 1 | 1 | 0 |
| `apps/web/src/components/F13Icons.tsx` | `web-component` | 114 | 4 | 2 | 0 | 0 |
| `apps/web/src/components/FloorPlanCameraOverlay.tsx` | `web-component` | 414 | 4 | 3 | 2 | 1 |
| `apps/web/src/components/TactileSvgCanvas.tsx` | `web-component` | 2920 | 14 | 5 | 19 | 2 |
| `apps/web/src/engine/geminiLiveClient.ts` | `web-hot-path` | 1190 | 5 | 5 | 4 | 2 |
| `apps/web/src/engine/gradiumClient.ts` | `web-hot-path` | 2125 | 4 | 3 | 5 | 1 |
| `apps/web/src/engine/hapticScheduler.ts` | `web-hot-path` | 559 | 4 | 3 | 6 | 2 |
| `apps/web/src/engine/nativeHaptics.ts` | `web-hot-path` | 108 | 8 | 1 | 4 | 0 |
| `apps/web/src/engine/nativeHapticsTypes.ts` | `web-engine-contract` | 88 | 12 | 14 | 1 | 4 |
| `apps/web/src/engine/nativeHapticsWeb.ts` | `web-hot-path` | 199 | 1 | 2 | 2 | 1 |
| `apps/web/src/engine/orientationAids.ts` | `web-hot-path` | 522 | 13 | 9 | 2 | 2 |
| `apps/web/src/engine/raycastShadow.ts` | `web-hot-path` | 642 | 4 | 2 | 3 | 0 |
| `apps/web/src/engine/svgDomUtils.ts` | `web-hot-path` | 1192 | 26 | 8 | 1 | 2 |
| `apps/web/src/engine/svgPath2dExtractor.ts` | `web-hot-path` | 2215 | 10 | 2 | 4 | 1 |
| `apps/web/src/engine/svgSemanticizer.ts` | `web-hot-path` | 733 | 4 | 3 | 5 | 1 |
| `apps/web/src/engine/tactileAudio.ts` | `web-hot-path` | 1606 | 2 | 2 | 1 | 0 |
| `apps/web/src/engine/tactileField.ts` | `web-hot-path` | 2367 | 5 | 4 | 2 | 2 |
| `apps/web/src/engine/TactileSessionController.ts` | `web-hot-path` | 2877 | 7 | 8 | 20 | 4 |
| `apps/web/src/main.tsx` | `web-page` | 13 | 0 | 0 | 1 | 0 |
| `apps/web/src/pages/ExplorePage.tsx` | `web-page` | 888 | 10 | 2 | 15 | 1 |
| `apps/web/src/platform/a11yAnnouncer.ts` | `web-platform` | 178 | 6 | 6 | 1 | 3 |
| `apps/web/src/platform/apiClient.ts` | `web-platform` | 736 | 21 | 6 | 2 | 1 |
| `apps/web/src/platform/cameraBridge.ts` | `web-platform` | 366 | 7 | 4 | 3 | 1 |
| `apps/web/src/platform/capacitorEnv.ts` | `web-platform` | 8 | 1 | 4 | 0 | 0 |
| `apps/web/src/platform/hardwareKeys.ts` | `web-platform` | 209 | 4 | 2 | 0 | 0 |
| `apps/web/src/platform/talkBackBridge.ts` | `web-platform` | 315 | 7 | 2 | 0 | 0 |
| `apps/web/src/platform/wsGuards.ts` | `web-platform` | 13 | 4 | 2 | 1 | 0 |
| `apps/web/src/state/a11yStore.ts` | `web-cold-state` | 194 | 4 | 5 | 2 | 0 |
| `apps/web/src/state/plateStore.ts` | `web-cold-state` | 759 | 3 | 7 | 2 | 3 |
| `apps/web/src/state/voiceStore.ts` | `web-cold-state` | 64 | 3 | 9 | 0 | 4 |
| `apps/web/vite.config.ts` | `web-config` | 54 | 1 | 0 | 0 | 0 |
| `packages/shared/__tests__/brailleAndFourier.test.ts` | `test` | 239 | 0 | 0 | 2 | 0 |
| `packages/shared/__tests__/schemas.test.ts` | `test` | 402 | 0 | 0 | 1 | 0 |
| `packages/shared/src/braille.ts` | `shared-contract` | 513 | 13 | 1 | 4 | 0 |
| `packages/shared/src/brandTokens.ts` | `shared-contract` | 147 | 4 | 2 | 0 | 0 |
| `packages/shared/src/chartLut.ts` | `shared-contract` | 71 | 2 | 1 | 1 | 0 |
| `packages/shared/src/constants.ts` | `shared-contract` | 144 | 13 | 6 | 0 | 0 |
| `packages/shared/src/imageMagic.ts` | `shared-contract` | 82 | 5 | 2 | 1 | 0 |
| `packages/shared/src/index.ts` | `shared-contract` | 7 | 0 | 93 | 7 | 12 |
| `packages/shared/src/schemas.ts` | `shared-contract` | 333 | 36 | 1 | 2 | 0 |
| `packages/shared/src/types.ts` | `shared-contract` | 407 | 46 | 3 | 1 | 0 |
| `scripts/seedPlates.ts` | `script` | 1989 | 0 | 0 | 3 | 0 |
| `tests/e2e/smoke.spec.ts` | `test` | 994 | 0 | 0 | 0 | 0 |

## 3. Cross-Boundary Surface

### HTTP Endpoints
| Endpoint | Registered By | Called By |
| --- | --- | --- |
| `GET /api/artifacts/:param` | `apps/server/src/routes/artifacts.ts` | `apps/server/__tests__/routes.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `GET /api/artifacts/:param/photo` | `apps/server/src/routes/artifacts.ts` | `apps/server/__tests__/routes.test.ts` |
| `GET /api/auth/judge-status` | `apps/server/src/app.ts` | `apps/web/src/platform/apiClient.ts` |
| `GET /api/commons` | `apps/server/src/routes/commons.ts` | `apps/server/__tests__/routes.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `GET /api/commons/:param` | `apps/server/src/routes/commons.ts` | _none_ |
| `GET /api/commons/acoustic-guitar` | **MISSING** | `apps/server/__tests__/routes.test.ts` |
| `GET /api/commons/human-heart` | **MISSING** | `apps/server/__tests__/routes.test.ts` |
| `GET /commons/:param` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /feel/:param` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /feel/secret-sub-card` | **MISSING** | `apps/server/__tests__/routes.test.ts` |
| `GET /healthz` | `apps/server/src/app.ts` | _none_ |
| `GET /index.html` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /readyz` | `apps/server/src/app.ts` | _none_ |
| `POST /api/artifacts/publish` | `apps/server/src/routes/artifacts.ts` | `apps/server/__tests__/routes.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/auth/judge-unlock` | `apps/server/src/app.ts` | `apps/server/__tests__/geminiLiveToken.test.ts`, `apps/server/__tests__/routes.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/explore` | `apps/server/src/routes/explore.ts` | `apps/server/__tests__/routes.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/explore/query` | `apps/server/src/routes/explore.ts` | `apps/server/__tests__/routes.test.ts` |
| `POST /api/lens/analyze` | `apps/server/src/routes/lens.ts` | `apps/server/__tests__/geminiLiveToken.test.ts`, `apps/server/__tests__/routes.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/lens/upgrade` | `apps/server/src/routes/lens.ts` | `apps/server/__tests__/routes.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/live/token` | `apps/server/src/routes/voice.ts` | `apps/server/__tests__/geminiLiveToken.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/voice/speak` | `apps/server/src/routes/voice.ts` | _none_ |
| `POST /api/voice/token` | `apps/server/src/routes/voice.ts` | `apps/server/__tests__/routes.test.ts`, `apps/web/src/platform/apiClient.ts` |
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
| `/ws/experience` | `apps/server/__tests__/routes.test.ts`, `apps/server/src/index.ts`, `apps/server/src/ws/experienceHub.ts` | `apps/web/src/platform/apiClient.ts` |
| `/ws/stage` | `apps/server/__tests__/routes.test.ts`, `apps/server/src/ws/experienceHub.ts` | `apps/web/src/platform/apiClient.ts` |
| `wss://api.gradium.ai` | `apps/server/__tests__/routes.test.ts` | `apps/web/src/__tests__/voiceMicUx.test.ts` |

### External Partners & Models
| Partner | Signals / Models | Modules |
| --- | --- | --- |
| `espresso` | `ESPRESSO_API_KEY`, `ESPRESSO_BASE_URL`, `model:espresso` | `apps/server/__tests__/espresso.test.ts`, `apps/server/__tests__/geminiLiveToken.test.ts`, `apps/server/__tests__/routes.test.ts`, `apps/server/src/config.ts` |
| `gemini` | `@google/genai`, `GEMINI_API_KEY`, `gemini-3.8-live`, `gemini-4-neon`, `gemini-live-unconfigured` | `apps/server/__tests__/geminiLiveToken.test.ts`, `apps/server/src/config.ts`, `apps/server/src/routes/voice.ts`, `apps/server/src/services/gemini.ts`, `apps/server/src/services/gemini/client.ts`, `apps/server/src/services/gemini/shared.ts`, `apps/server/src/services/gemini/vision.ts`, `apps/server/src/services/gemini/voiceCompanion.ts`, `apps/server/src/services/geminiLive.ts`, `apps/web/src/__tests__/geminiLiveClient.test.ts`, `packages/shared/__tests__/schemas.test.ts`, `packages/shared/src/constants.ts` |
| `gradium` | `GRADIUM_API_KEY`, `api.gradium.ai` | `apps/server/__tests__/routes.test.ts`, `apps/server/src/config.ts`, `apps/server/src/services/gradium.ts`, `apps/web/src/__tests__/voiceMicUx.test.ts`, `apps/web/src/engine/gradiumClient.ts`, `packages/shared/src/constants.ts` |
| `tavily` | `TAVILY_API_KEY`, `api.tavily.com` | `apps/server/src/config.ts`, `apps/server/src/services/tavily.ts` |

### SQLite Tables
| Table | Touched By |
| --- | --- |
| `captures` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |
| `photos` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |
| `plates` | `apps/server/__tests__/routes.test.ts (UPDATE)`, `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |

## 4. End-to-End Flows & Architectural Invariants (`contracts.json`)

- **Server Health & Readiness Probes** (`health-and-readiness`): `GET /healthz` -> `GET /readyz` -> `apps/server/src/app.ts#createApp`
- **Judge Passcode Auth Gate** (`judge-unlock`): `packages/shared/src/schemas.ts#judgeUnlockRequestSchema` -> `GET /api/auth/judge-status` -> `POST /api/auth/judge-unlock` -> `apps/server/src/app.ts#constantTimeEquals` -> `apps/server/src/app.ts#isJudgeSessionAuthorized`
- **Explore: Voice/Text -> Gemini 4 Triad -> Espresso -> saxes -> Tactile Engine** (`explore-voice-to-tactile`): `packages/shared/src/schemas.ts#exploreRequestSchema` -> `packages/shared/src/types.ts#ExploreSseEvent` -> `POST /api/explore` -> `POST /api/voice/converse` -> `apps/server/src/routes/explore.ts` -> `apps/server/src/services/gemini.ts` -> `apps/server/src/services/gemini/decisionGate.ts` -> `apps/server/src/services/gemini/voiceCompanion.ts` -> `apps/server/src/services/espresso.ts` -> `apps/server/src/security/svgSanitizer.ts` -> `apps/web/src/engine/TactileSessionController.ts`
- **Lens: Camera Capture -> Magic Bytes -> Gemini Polygons / Espresso Ref / Braille** (`lens-camera-to-polygons`): `packages/shared/src/imageMagic.ts` -> `packages/shared/src/schemas.ts#imageBase64InputSchema` -> `packages/shared/src/schemas.ts#lensAnalyzeRequestSchema` -> `packages/shared/src/schemas.ts#lensUpgradeRequestSchema` -> `POST /api/lens/analyze` -> `POST /api/lens/upgrade` -> `apps/server/src/routes/lens.ts`
- **Live 300-Phone /ws/experience -> Authenticated /ws/stage Constellation** (`stage-constellation-ws`): `packages/shared/src/schemas.ts#audienceClientMessageSchema` -> `packages/shared/src/schemas.ts#stageHostMessageSchema` -> `apps/server/src/ws/experienceHub.ts` -> `apps/web/src/pages/ExperiencePhonePage.tsx` -> `apps/web/src/pages/ExperienceStagePage.tsx`
- **DIN 32976 Braille & 3-Layer Swell-Paper / 3D STL Export** (`din-braille-swell-export`): `packages/shared/src/braille.ts` -> `packages/shared/src/chartLut.ts` -> `apps/web/src/export/swellPaperCompiler.ts` -> `apps/web/src/engine/ThreeReliefCanvas.tsx`

| Invariant | Status | Rule |
| --- | --- | --- |
| `shared-contract-purity` | `active` | packages/shared depends only on zod and never imports from apps/server or apps/web. |
| `server-csp-and-auth-headers` | `active` | apps/server/src/app.ts enforces strict CSP (script-src 'self', worker-src 'self'), CORS allowlist, and timingSafeEqual passcode checks. |
| `hot-path-native-haptics-clamping` | `active` | 120Hz tactile engine never imports React; native haptics payloads clamp intensity [0,1], duration [1,250]ms, and BPM [40,220]. |
| `lazy-three-bundle-budget` | `active` | Three.js and ThreeReliefCanvas.tsx must be loaded strictly via React.lazy() to stay within <= 110 KB critical-path JS. |

## 5. Active Diagnostics

| Severity | Code | Node | Message |
| --- | --- | --- | --- |
| **ERROR** | `BROKEN_ROUTE_CALL` | `route:GET /api/commons/acoustic-guitar` | Route GET /api/commons/acoustic-guitar is called by apps/server/__tests__/routes.test.ts but not registered on server. |
| **ERROR** | `BROKEN_ROUTE_CALL` | `route:GET /api/commons/human-heart` | Route GET /api/commons/human-heart is called by apps/server/__tests__/routes.test.ts but not registered on server. |
| **ERROR** | `BROKEN_ROUTE_CALL` | `route:GET /feel/secret-sub-card` | Route GET /feel/secret-sub-card is called by apps/server/__tests__/routes.test.ts but not registered on server. |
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
| **ERROR** | `STALE_CONTRACT_ANCHOR` | `apps/server/src/services/gemini/decisionGate.ts` | Contract flow "explore-voice-to-tactile" references missing module "apps/server/src/services/gemini/decisionGate.ts". |
| **ERROR** | `STALE_CONTRACT_ANCHOR` | `apps/web/src/engine/ThreeReliefCanvas.tsx` | Contract flow "din-braille-swell-export" references missing module "apps/web/src/engine/ThreeReliefCanvas.tsx". |
| **ERROR** | `STALE_CONTRACT_ANCHOR` | `apps/web/src/engine/ThreeReliefCanvas.tsx` | Contract invariant "lazy-three-bundle-budget" references missing node "apps/web/src/engine/ThreeReliefCanvas.tsx". |
| **ERROR** | `STALE_CONTRACT_ANCHOR` | `apps/web/src/export/swellPaperCompiler.ts` | Contract flow "din-braille-swell-export" references missing module "apps/web/src/export/swellPaperCompiler.ts". |
| **ERROR** | `STALE_CONTRACT_ANCHOR` | `apps/web/src/pages/ExperiencePhonePage.tsx` | Contract flow "stage-constellation-ws" references missing module "apps/web/src/pages/ExperiencePhonePage.tsx". |
| **ERROR** | `STALE_CONTRACT_ANCHOR` | `apps/web/src/pages/ExperienceStagePage.tsx` | Contract flow "stage-constellation-ws" references missing module "apps/web/src/pages/ExperienceStagePage.tsx". |
| **ERROR** | `STALE_CONTRACT_ANCHOR` | `route:POST /api/voice/converse` | Contract flow "explore-voice-to-tactile" references unregistered route "POST /api/voice/converse". |
