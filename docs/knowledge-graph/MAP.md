# Fingertip — Living Code Knowledge Graph

> Auto-generated deterministically by `.agents/skills/knowledge-graph/scripts/kg.mjs build`. Do not edit by hand — edit `docs/knowledge-graph/contracts.json` for semantic flows/invariants and re-run `kg.mjs build`.

- **Graph Digest:** `344662ce19a74fb4` (schema `1.0.0`)
- **Nodes:** 79 modules · 18 HTTP endpoints · 3 WS channels · 14 env vars · 4 partners · 2 DB tables · 1 static assets
- **Edges:** 425 total · **Diagnostics:** 0 errors, 0 warnings

## 1. Live Dependency Topology

```mermaid
flowchart LR
  L_server_bootstrap["server-bootstrap (3)"]
  L_server_db["server-db (2)"]
  L_server_lib["server-lib (8)"]
  L_server_middleware["server-middleware (2)"]
  L_server_route["server-route (4)"]
  L_server_security["server-security (1)"]
  L_server_service["server-service (10)"]
  L_server_ws["server-ws (1)"]
  L_shared_contract["shared-contract (7)"]
  L_test["test (5)"]
  L_web_cold_state["web-cold-state (4)"]
  L_web_component["web-component (4)"]
  L_web_config["web-config (2)"]
  L_web_engine_contract["web-engine-contract (1)"]
  L_web_hot_path["web-hot-path (15)"]
  L_web_page["web-page (3)"]
  L_web_platform["web-platform (7)"]
  X_http["HTTP Endpoints (18)"]
  X_ws["WebSocket Channels (3)"]
  X_partners["External Partners (4)"]
  X_db["SQLite Tables (2)"]
  L_server_bootstrap --> L_server_db
  L_server_bootstrap --> L_server_lib
  L_server_bootstrap --> L_server_middleware
  L_server_bootstrap --> L_server_route
  L_server_bootstrap --> L_server_security
  L_server_bootstrap --> L_server_service
  L_server_bootstrap --> L_server_ws
  L_server_bootstrap --> L_shared_contract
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
  L_test --> L_server_route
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
```

## 2. Module Inventory

| Module | Layer | LOC | Exports | Fan-In | Fan-Out | Tests |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `apps/server/__tests__/liveAndExplore.test.ts` | `test` | 376 | 0 | 0 | 13 | 0 |
| `apps/server/__tests__/security.test.ts` | `test` | 504 | 0 | 0 | 16 | 0 |
| `apps/server/src/app.ts` | `server-bootstrap` | 182 | 5 | 11 | 3 | 2 |
| `apps/server/src/config.ts` | `server-bootstrap` | 109 | 5 | 6 | 0 | 2 |
| `apps/server/src/db/artifactStore.ts` | `server-db` | 229 | 6 | 3 | 4 | 1 |
| `apps/server/src/db/sqlite.ts` | `server-db` | 67 | 2 | 3 | 0 | 1 |
| `apps/server/src/index.ts` | `server-bootstrap` | 333 | 5 | 4 | 27 | 2 |
| `apps/server/src/lib/errors.ts` | `server-lib` | 85 | 12 | 11 | 1 | 0 |
| `apps/server/src/lib/espressoQueue.ts` | `server-lib` | 103 | 2 | 1 | 2 | 0 |
| `apps/server/src/lib/httpClient.ts` | `server-lib` | 162 | 5 | 5 | 2 | 1 |
| `apps/server/src/lib/ipNet.ts` | `server-lib` | 112 | 7 | 3 | 0 | 0 |
| `apps/server/src/lib/logger.ts` | `server-lib` | 23 | 3 | 9 | 1 | 0 |
| `apps/server/src/lib/pathGuards.ts` | `server-lib` | 41 | 2 | 3 | 0 | 0 |
| `apps/server/src/lib/routeHelpers.ts` | `server-lib` | 58 | 3 | 4 | 1 | 0 |
| `apps/server/src/lib/singleFlight.ts` | `server-lib` | 121 | 2 | 3 | 0 | 0 |
| `apps/server/src/middleware/ogMeta.ts` | `server-middleware` | 156 | 2 | 1 | 4 | 0 |
| `apps/server/src/middleware/rateLimit.ts` | `server-middleware` | 165 | 7 | 2 | 4 | 1 |
| `apps/server/src/routes/artifacts.ts` | `server-route` | 81 | 3 | 1 | 8 | 1 |
| `apps/server/src/routes/commons.ts` | `server-route` | 64 | 3 | 1 | 5 | 0 |
| `apps/server/src/routes/explore.ts` | `server-route` | 207 | 8 | 3 | 9 | 2 |
| `apps/server/src/routes/voice.ts` | `server-route` | 111 | 2 | 1 | 8 | 1 |
| `apps/server/src/security/svgSanitizer.ts` | `server-security` | 787 | 6 | 2 | 3 | 1 |
| `apps/server/src/services/espresso.ts` | `server-service` | 214 | 8 | 4 | 7 | 1 |
| `apps/server/src/services/gemini.ts` | `server-service` | 49 | 1 | 6 | 10 | 2 |
| `apps/server/src/services/gemini/client.ts` | `server-service` | 62 | 4 | 5 | 3 | 0 |
| `apps/server/src/services/gemini/espressoPrompt.ts` | `server-service` | 126 | 4 | 2 | 5 | 0 |
| `apps/server/src/services/gemini/livingAid.ts` | `server-service` | 340 | 8 | 2 | 4 | 0 |
| `apps/server/src/services/gemini/shared.ts` | `server-service` | 97 | 12 | 7 | 1 | 0 |
| `apps/server/src/services/gemini/voiceCompanion.ts` | `server-service` | 125 | 2 | 2 | 4 | 0 |
| `apps/server/src/services/geminiLive.ts` | `server-service` | 198 | 8 | 5 | 4 | 2 |
| `apps/server/src/services/gradium.ts` | `server-service` | 188 | 6 | 4 | 6 | 2 |
| `apps/server/src/services/tavily.ts` | `server-service` | 150 | 4 | 4 | 5 | 2 |
| `apps/server/src/ws/experienceHub.ts` | `server-ws` | 453 | 5 | 3 | 4 | 1 |
| `apps/web/capacitor.config.ts` | `web-config` | 18 | 1 | 0 | 0 | 0 |
| `apps/web/public/worklets/live-mic-capture.js` | `web-hot-path` | 192 | 0 | 0 | 0 | 0 |
| `apps/web/src/__tests__/geminiLiveCore.test.ts` | `test` | 698 | 0 | 0 | 9 | 0 |
| `apps/web/src/__tests__/tactileEngine.test.ts` | `test` | 383 | 0 | 0 | 11 | 0 |
| `apps/web/src/App.tsx` | `web-page` | 52 | 2 | 1 | 3 | 0 |
| `apps/web/src/components/AppShell.tsx` | `web-component` | 49 | 3 | 1 | 1 | 0 |
| `apps/web/src/components/F13Icons.tsx` | `web-component` | 74 | 3 | 3 | 0 | 0 |
| `apps/web/src/components/TactileGeneratingStage.tsx` | `web-component` | 58 | 3 | 1 | 1 | 0 |
| `apps/web/src/components/TactileSvgCanvas.tsx` | `web-component` | 913 | 14 | 4 | 17 | 2 |
| `apps/web/src/engine/geminiLiveClient.ts` | `web-hot-path` | 1094 | 8 | 4 | 6 | 1 |
| `apps/web/src/engine/gradiumClient.ts` | `web-hot-path` | 682 | 3 | 2 | 7 | 0 |
| `apps/web/src/engine/hapticScheduler.ts` | `web-hot-path` | 159 | 4 | 2 | 6 | 1 |
| `apps/web/src/engine/nativeHaptics.ts` | `web-hot-path` | 50 | 8 | 1 | 4 | 0 |
| `apps/web/src/engine/nativeHapticsTypes.ts` | `web-engine-contract` | 24 | 12 | 11 | 1 | 1 |
| `apps/web/src/engine/nativeHapticsWeb.ts` | `web-hot-path` | 71 | 1 | 1 | 2 | 0 |
| `apps/web/src/engine/orientationAids.ts` | `web-hot-path` | 180 | 10 | 6 | 3 | 0 |
| `apps/web/src/engine/pcmCodec.ts` | `web-hot-path` | 74 | 4 | 2 | 1 | 0 |
| `apps/web/src/engine/svgDomUtils.ts` | `web-hot-path` | 415 | 25 | 6 | 2 | 1 |
| `apps/web/src/engine/svgGeom.ts` | `web-hot-path` | 489 | 31 | 8 | 1 | 0 |
| `apps/web/src/engine/svgPath2dExtractor.ts` | `web-hot-path` | 531 | 7 | 2 | 6 | 1 |
| `apps/web/src/engine/svgSemanticizer.ts` | `web-hot-path` | 320 | 4 | 3 | 6 | 1 |
| `apps/web/src/engine/tactileAudio.ts` | `web-hot-path` | 423 | 2 | 2 | 2 | 0 |
| `apps/web/src/engine/tactileField.ts` | `web-hot-path` | 649 | 5 | 3 | 4 | 1 |
| `apps/web/src/engine/TactileSessionController.ts` | `web-hot-path` | 935 | 6 | 4 | 19 | 1 |
| `apps/web/src/main.tsx` | `web-page` | 13 | 0 | 0 | 1 | 0 |
| `apps/web/src/pages/ExplorePage.tsx` | `web-page` | 550 | 10 | 2 | 15 | 1 |
| `apps/web/src/platform/a11yAnnouncer.ts` | `web-platform` | 100 | 6 | 4 | 1 | 1 |
| `apps/web/src/platform/apiClient.ts` | `web-platform` | 188 | 8 | 3 | 2 | 0 |
| `apps/web/src/platform/audioSession.ts` | `web-platform` | 132 | 7 | 5 | 0 | 1 |
| `apps/web/src/platform/capacitorEnv.ts` | `web-platform` | 49 | 5 | 4 | 0 | 0 |
| `apps/web/src/platform/hardwareKeys.ts` | `web-platform` | 118 | 4 | 2 | 0 | 0 |
| `apps/web/src/platform/talkBackBridge.ts` | `web-platform` | 132 | 4 | 2 | 0 | 0 |
| `apps/web/src/platform/wsGuards.ts` | `web-platform` | 3 | 1 | 2 | 0 | 0 |
| `apps/web/src/state/a11yStore.ts` | `web-cold-state` | 93 | 4 | 4 | 2 | 0 |
| `apps/web/src/state/defaultHeartPlate.ts` | `web-cold-state` | 31 | 1 | 1 | 1 | 0 |
| `apps/web/src/state/plateStore.ts` | `web-cold-state` | 56 | 2 | 4 | 3 | 1 |
| `apps/web/src/state/voiceStore.ts` | `web-cold-state` | 37 | 3 | 7 | 0 | 2 |
| `apps/web/vite.config.ts` | `web-config` | 45 | 1 | 0 | 0 | 0 |
| `packages/shared/src/brandTokens.ts` | `shared-contract` | 28 | 4 | 1 | 0 | 0 |
| `packages/shared/src/chartLut.ts` | `shared-contract` | 20 | 1 | 1 | 1 | 0 |
| `packages/shared/src/constants.ts` | `shared-contract` | 78 | 13 | 4 | 0 | 0 |
| `packages/shared/src/imageMagic.ts` | `shared-contract` | 40 | 5 | 1 | 1 | 0 |
| `packages/shared/src/index.ts` | `shared-contract` | 6 | 0 | 73 | 6 | 4 |
| `packages/shared/src/schemas.ts` | `shared-contract` | 192 | 30 | 1 | 1 | 0 |
| `packages/shared/src/types.ts` | `shared-contract` | 249 | 40 | 2 | 1 | 0 |
| `tests/e2e/smoke.spec.ts` | `test` | 52 | 0 | 0 | 0 | 0 |

## 3. Cross-Boundary Surface

### HTTP Endpoints
| Endpoint | Registered By | Called By |
| --- | --- | --- |
| `GET /api/artifacts/:param` | `apps/server/src/routes/artifacts.ts` | _none_ |
| `GET /api/artifacts/:param/photo` | `apps/server/src/routes/artifacts.ts` | _none_ |
| `GET /api/auth/judge-status` | `apps/server/src/app.ts` | _none_ |
| `GET /api/commons` | `apps/server/src/routes/commons.ts` | _none_ |
| `GET /api/commons/:param` | `apps/server/src/routes/commons.ts` | _none_ |
| `GET /commons/:param` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /feel/:param` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /healthz` | `apps/server/src/app.ts` | `apps/server/__tests__/security.test.ts` |
| `GET /index.html` | `apps/server/src/middleware/ogMeta.ts` | _none_ |
| `GET /readyz` | `apps/server/src/app.ts` | _none_ |
| `POST /api/artifacts/publish` | `apps/server/src/routes/artifacts.ts` | `apps/server/__tests__/security.test.ts` |
| `POST /api/auth/judge-unlock` | `apps/server/src/app.ts` | `apps/server/__tests__/liveAndExplore.test.ts`, `apps/server/__tests__/security.test.ts` |
| `POST /api/explore` | `apps/server/src/routes/explore.ts` | `apps/server/__tests__/liveAndExplore.test.ts`, `apps/web/src/platform/apiClient.ts` |
| `POST /api/explore/query` | `apps/server/src/routes/explore.ts` | _none_ |
| `POST /api/live/token` | `apps/server/src/routes/voice.ts` | `apps/server/__tests__/liveAndExplore.test.ts` |
| `POST /api/voice/speak` | `apps/server/src/routes/voice.ts` | `apps/web/src/platform/apiClient.ts` |
| `POST /api/voice/token` | `apps/server/src/routes/voice.ts` | _none_ |
| `POST /api/voice/transcribe` | `apps/server/src/routes/voice.ts` | _none_ |

### Environment Variables
| Variable | Boundary Class | Read By |
| --- | --- | --- |
| `APP_ORIGIN` | `server-config` | `apps/server/src/config.ts` |
| `DB_PATH` | `server-config` | `apps/server/src/config.ts` |
| `EXTRA_ALLOWED_ORIGINS` | `server-config` | `apps/server/src/config.ts` |
| `FLY_APP_NAME` | `server-config` | `apps/server/src/middleware/rateLimit.ts` |
| `GEMINI_API_KEY` | `server-secret` | `apps/server/src/services/gemini/client.ts`, `apps/server/src/services/geminiLive.ts` |
| `GRADIUM_API_KEY` | `server-secret` | `apps/server/src/services/gradium.ts` |
| `HOST` | `server-config` | `apps/server/src/config.ts` |
| `LOG_LEVEL` | `server-config` | `apps/server/src/config.ts` |
| `NODE_ENV` | `server-config` | `apps/server/src/app.ts`, `apps/server/src/config.ts`, `apps/server/src/lib/errors.ts` |
| `PORT` | `server-config` | `apps/server/src/config.ts` |
| `TAVILY_API_KEY` | `server-secret` | `apps/server/src/services/tavily.ts` |
| `TRUST_PROXY_CIDRS` | `server-config` | `apps/server/src/config.ts` |
| `VITE_API_BASE_URL` | `public-client` | `apps/web/src/platform/apiClient.ts` |
| `WEB_DIST_DIR` | `server-config` | `apps/server/src/config.ts` |

### WebSocket Channels
| Channel | Handled By | Connected By |
| --- | --- | --- |
| `/ws/experience` | `apps/server/__tests__/security.test.ts`, `apps/server/src/index.ts`, `apps/server/src/ws/experienceHub.ts` | _none_ |
| `/ws/stage` | `apps/server/__tests__/security.test.ts`, `apps/server/src/ws/experienceHub.ts` | _none_ |
| `wss://api.gradium.ai` | _none_ | `apps/web/src/__tests__/geminiLiveCore.test.ts` |

### External Partners & Models
| Partner | Signals / Models | Modules |
| --- | --- | --- |
| `espresso` | `model:espresso` | `apps/server/__tests__/liveAndExplore.test.ts` |
| `gemini` | `@google/genai`, `GEMINI_API_KEY`, `gemini-3.8-live`, `gemini-4-neon` | `apps/server/__tests__/liveAndExplore.test.ts`, `apps/server/src/services/gemini.ts`, `apps/server/src/services/gemini/client.ts`, `apps/server/src/services/gemini/shared.ts`, `apps/server/src/services/gemini/voiceCompanion.ts`, `apps/server/src/services/geminiLive.ts`, `apps/web/src/__tests__/geminiLiveCore.test.ts`, `packages/shared/src/constants.ts` |
| `gradium` | `GRADIUM_API_KEY`, `api.gradium.ai` | `apps/server/src/services/gradium.ts`, `apps/web/src/__tests__/geminiLiveCore.test.ts`, `apps/web/src/engine/gradiumClient.ts`, `packages/shared/src/constants.ts` |
| `tavily` | `TAVILY_API_KEY`, `api.tavily.com` | `apps/server/src/services/tavily.ts` |

### SQLite Tables
| Table | Touched By |
| --- | --- |
| `photos` | `apps/server/__tests__/security.test.ts (FROM)`, `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |
| `plates` | `apps/server/src/db/artifactStore.ts (INSERT)`, `apps/server/src/db/sqlite.ts (CREATE)` |

## 4. End-to-End Flows & Architectural Invariants (`contracts.json`)

- **Server Health & Readiness Probes** (`health-and-readiness`): `GET /healthz` -> `GET /readyz` -> `apps/server/src/app.ts#createApp`
- **Judge Passcode Auth Gate** (`judge-unlock`): `packages/shared/src/schemas.ts#judgeUnlockRequestSchema` -> `GET /api/auth/judge-status` -> `POST /api/auth/judge-unlock` -> `apps/server/src/app.ts#constantTimeEquals` -> `apps/server/src/app.ts#isJudgeSessionAuthorized`
- **Explore: Gemini 3.8 Live Voice -> Gemini 4 Neon -> Espresso -> saxes -> Tactile Engine** (`explore-voice-to-tactile`): `packages/shared/src/schemas.ts#exploreRequestSchema` -> `packages/shared/src/types.ts#ExploreSseEvent` -> `POST /api/live/token` -> `POST /api/explore` -> `apps/server/src/routes/voice.ts` -> `apps/server/src/routes/explore.ts` -> `apps/server/src/services/geminiLive.ts` -> `apps/server/src/services/gemini.ts` -> `apps/server/src/services/gemini/voiceCompanion.ts` -> `apps/server/src/services/espresso.ts` -> `apps/server/src/security/svgSanitizer.ts` -> `apps/web/src/engine/geminiLiveClient.ts` -> `apps/web/src/engine/TactileSessionController.ts` -> `apps/web/src/pages/ExplorePage.tsx`
- **Live /ws/experience -> Authenticated /ws/stage Constellation Hub** (`stage-constellation-ws`): `packages/shared/src/schemas.ts#audienceClientMessageSchema` -> `packages/shared/src/schemas.ts#stageHostMessageSchema` -> `apps/server/src/ws/experienceHub.ts` -> `apps/web/src/platform/apiClient.ts`
- **Raised-Ink Tactile Field & Chart Sonification Rendering** (`raised-ink-tactile-field`): `packages/shared/src/chartLut.ts` -> `apps/web/src/engine/tactileField.ts` -> `apps/web/src/components/TactileSvgCanvas.tsx`

| Invariant | Status | Rule |
| --- | --- | --- |
| `shared-contract-purity` | `active` | packages/shared depends only on zod and never imports from apps/server or apps/web. |
| `server-csp-and-auth-headers` | `active` | apps/server/src/app.ts enforces strict CSP (script-src 'self', worker-src 'self'), CORS allowlist, and timingSafeEqual passcode checks. |
| `hot-path-native-haptics-clamping` | `active` | 120Hz tactile engine never imports React; native haptics payloads clamp intensity [0,1], duration [1,250]ms, and BPM [40,220]. |

## 5. Active Diagnostics

| Severity | Code | Node | Message |
| --- | --- | --- | --- |
| **INFO** | `UNTESTED_CRITICAL_NODE` | `apps/server/src/routes/commons.ts` | Security/core node (server-route) has 0 incoming TESTS edges. |
