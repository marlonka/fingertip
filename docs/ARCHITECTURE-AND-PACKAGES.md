# Fingertip — Senior-Engineer Technical Architecture & Exact Package Specification

*Every runtime API, npm pin, test count, bundle budget, security control, and GitHub Action commit SHA verified against the shipped codebase (**November 29, 2026**, commit `7bc001e`). Fully aligned with committed **F13 Brand CI** ([f13-brand-ci-presentation.md](./f13-brand-ci-presentation.md) & [f13-website-design.md](./f13-website-design.md)), [MASTER-BUILD-BLUEPRINT.md](./MASTER-BUILD-BLUEPRINT.md), [API-REFERENCE.md](./API-REFERENCE.md), [gemini-live-api-prompting-guide.md](./gemini-live-api-prompting-guide.md), **Capacitor 8** Android `.apk` / iOS CoreHaptics, **Core 5** partners, and **Aikido Security 0-Vulnerability** target.*

---

## 1. Reconciled Staff-Engineer Architecture Decisions

1. **Unified Runtime & Zero-C++ SQLite BLOB Persistence (`Node 26.13.1` Active LTS + Built-in `node:sqlite`):**
   - Pin **`26.13.1`** ("Lithium", Active LTS) across local dev, `.nvmrc`, GitHub Actions (`node-version-file: '.nvmrc'`), and `Dockerfile` (`node:26.13-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5`), with root `"engines": { "node": ">=24.0.0 <27.0.0", "npm": ">=11.0.0" }`.
   - Use built-in unflagged **`node:sqlite`** (`const SqliteDatabase = sqlite.Database ?? sqlite.DatabaseSync` to avoid Node 26 `DEP0210` while staying Node 24-safe), WAL mode (`synchronous = NORMAL`, `busy_timeout = 5000`, `foreign_keys = ON`), `PRAGMA wal_checkpoint(TRUNCATE)` on `SIGTERM`, idempotent **`braille_document_json`** column migration (`ensurePlatesColumns()`), and **cached prepared statements (`PreparedStatements`)** in `ArtifactStore` (`apps/server/src/db/artifactStore.ts`).
   - **100% SQLite BLOB Asset Storage (Zero Loose Disk Photo Tree):** Generated PNG reference photos are stored content-addressed by `sha256` inside the SQLite `photos` table (`png_bytes BLOB`, served via `GET /api/artifacts/:id/photo`), and ephemeral camera uploads live in the **`captures`** table with **FIFO capacity caps (`MAX_CAPTURES = 32`, `MAX_TOTAL_CAPTURE_BYTES = 64 MiB`)**, `15 min` TTL, and a `5 min` background sweep timer (`unref()`ed) so RAM-backed Cloud Run `/tmp/fingertip.sqlite` never leaks memory. Eliminates Windows `node-gyp` C++ build failures, removes `PHOTOS_DIR`, and shrinks the Aikido SCA surface.
2. **Clean Native `npm workspaces` Monorepo (Zero Tooling Bloat, Tree-Shakeable Shared Contract):**
   - Three workspaces (`packages/shared`, `apps/server`, `apps/web`) under **one root `package-lock.json`** (never nested lockfiles — mandatory for accurate Aikido SCA with zero lockfile drift). Beats Turborepo/Nx/pnpm here: zero extra Rust/Go binaries, zero Corepack friction on Windows `npm 11`, `<2s` incremental TypeScript project-reference compiles (`tsc -b`).
   - `@fingertip/shared` declares **`"sideEffects": false`** and exports pure ES modules (`constants.ts`, `brandTokens.ts`, `types.ts`, `imageMagic.ts`, `schemas.ts`, `braille.ts`, `chartLut.ts`), paired with Vite 8 / Rolldown `moduleSideEffects` pruning so client bundles drop unused server/Zod validation code. Dead `fourier.ts`, `fourierTimbre.ts`, and `TactileFrictionProcessor` have been removed.
3. **Dual-Pinned TypeScript 7 Go Compiler + TypeScript 6 ESLint Bridge (Verified Nov 29, 2026):**
   - **`@fingertip/typescript7`: `npm:typescript@^7.0.2`** (TypeScript 7 Go compiler `tsgo`) paired with **`typescript`: `npm:@typescript/typescript6@^6.0.2`** as the ESLint parser bridge compatible with `typescript-eslint@^8.74.0`.
   - **`eslint@^9.39.5` + `@eslint/js@^9.39.5`** *(keeps `eslint-plugin-jsx-a11y@^6.10.2` cleanly satisfied with zero `--legacy-peer-deps` hacks)*.
   - **`vite@^8.4.0` + `@vitejs/plugin-react@^6.3.0` + `tailwindcss@^4.3.5` + `@tailwindcss/vite@^4.3.5`** *(Rolldown + Oxc unified bundler natively supported by `vitest@^5.1.2`; uses `build.rolldownOptions.output.codeSplitting.groups` for `vendor-react` and lazy-only `vendor-three`)*.
   - Root `"overrides"` (`es-module-lexer@^3.0.5`, `fs-extra@^11.4.1`, `yargs@^18.2.0`) keep `npm audit` at **0 vulnerabilities**.
   - Strict `tsconfig.base.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`, `verbatimModuleSyntax: true`, `isolatedModules: true`, `useUnknownInCatchVariables: true` *(pragmatically omits `exactOptionalPropertyTypes` to avoid React 19 / Capacitor / Hono optional-prop churn)*.
4. **HTTP + SSE + WebSocket Framework — Hono 4 (4 Packages, 0 Transitive Deps):**
   - **`hono@4.13.22`** (exact pin) + **`@hono/node-server@^2.1.11`** + **`@hono/zod-validator@^0.9.1`** + **`ws@8.23.0`** (exact pin).
   - Clean separation between **`apps/server/src/app.ts`** (Hono bootstrap, strict CSP + `secureHeaders`, CORS allowlist, `/healthz`, `/readyz`, Judge Unlock `/api/auth/judge-status` & `/api/auth/judge-unlock`, RFC 9457 error boundary), **`apps/server/src/index.ts`** (dependency wiring, seed-plate hydration, split rate limiters, graceful `SIGTERM`/`SIGINT` drain), **`apps/server/src/lib/routeHelpers.ts`** (`boundedBodyLimit`, `requireJudgeUnlock`, `zodProblemHook`), and **`apps/server/src/lib/pathGuards.ts`** (`hasSuspiciousRawPath`, `validateSafeRouteIdentifier`). Built-in `streamSSE` + zero-socket `app.request()` Vitest integration testing; `@hono/node-server >= 2.1.11` includes the `2.1.3`/`2.1.6` WS memory-leak and Origin bypass patches.
5. **0-CVE Server SVG Sanitizer — `saxes@^6.0.0` (Zero `jsdom` Bloat):**
   - Streaming W3C XML allowlist re-serializer (**2 packages total**, 0 CVEs, `<5ms`, ~1MB RAM — eliminates `isomorphic-dompurify`/`jsdom`'s 45+ transitive packages and rejects unsafe `linkedom`/`happy-dom` mXSS shims).
   - **6-Layer Hard Caps:** `<= 1.5 MB` input, `<= 5,000` elements, `<= 32` nesting depth, `<= 32` attrs/element, `<= 100,000` path-attr chars, closed 21-element SVG allowlist, CSS specificity cascade inlining (`inline > #id > .class > tag > xml-attr`) followed by `<style>` removal, `ft_<diagramId>_` ID/`#ref` prefixing, strict XML entity re-escaping, zero `<!DOCTYPE>`/`<!ENTITY>`/`<script>`/`<foreignObject>`/`<iframe>`/`<use>`/`<animate>`/`<set>`/`on*`/external URIs. Verified by **32 tests** in `apps/server/__tests__/svgSanitizer.test.ts` and paired with client `DOMParser('image/svg+xml')` allowlist node-cloning (`svgDomUtils.ts`, zero `dangerouslySetInnerHTML`).
6. **Minimal Zero-CVE Partner Clients & 8-Module DeepMind Triad:**
   - Official **`@google/genai@^3.6.1`** structured as an **8-module DeepMind Triad** under `apps/server/src/services/gemini/{shared,client,decisionGate,vision,espressoPrompt,livingAid,maps,voiceCompanion}.ts` behind the thin facade `apps/server/src/services/gemini.ts` (`gemini-decision-1` on `v1beta`; `gemini-4-neon` with automatic `403` fallback to `gemini-4-hydrogen` on `v1` Interactions API). See [API-REFERENCE.md](./API-REFERENCE.md) and [gemini-live-api-prompting-guide.md](./gemini-live-api-prompting-guide.md).
   - **Native Node `fetch` + `SafeHttpClient`** (`apps/server/src/lib/httpClient.ts`, `redirect: 'error'`, strict host allowlists, private/metadata IP blocking) for:
     - **F13 Espresso** (`apps/server/src/services/espresso.ts`): blind-first `TACTILE_SILHOUETTE_DIRECTIVE` / `applyTactileOutlinePromptStyle` defaulting `labels: false`, text prompts `<= 8,000` chars + optional single base64 `image_url` reference image (`PNG`/`JPEG`/`WebP` `<= 5 MB`, JSON body `<= 8 MB`, never forwarding remote URLs), backed by a **decoupled `EspressoQueue`** (`>= 600ms` dispatch pacing decoupled from HTTP round-trip completion + **4-way concurrency**, `maxDepth = 24`, `Retry-After` backoff) and `SingleFlight` dedup. Obsolete `/api/explore/draft` was removed (active Explore endpoints: `POST /api/explore` SSE + `POST /api/explore/query`).
     - **Tavily** (`apps/server/src/services/tavily.ts`): routed through `SafeHttpClient` (`api.tavily.com` allowlist) with **`BoundedTtlMap` TTL caching** (`2 min` search / `5 min` Berlin BVG alerts, 64 entries) and `SingleFlight` dedup.
     - **Gradium** (`apps/server/src/services/gradium.ts`): `POST /api/voice/token` WS token broker, **zero-copy WAV proxy** `POST /api/voice/speak` (`decodeText: false`, raw `Uint8Array<ArrayBuffer>` passthrough, `8 KB` cap), `POST /api/voice/transcribe` (`5 MB` cap for `audio/wav|ogg|webm|pcm`), and `POST /api/voice/converse` (`24 KB` cap, Gemini 4 Neon multi-turn voice companion). Eliminates `openai`, `@tavily/core`, `axios`, and `dotenv` (uses Node's built-in `--env-file-if-exists=../../.env` in dev).
7. **1:1 F13 Brand CI Frontend & Capacitor 8 Mobile (`80.74 KiB gz` Critical JS vs `<= 110 KiB` Budget; `/lens` `60.44 kB / 16.89 kB gz`):**
   - Pure CSS-first Tailwind v4 (`@tailwindcss/vite`) mapped 1:1 to `packages/shared/src/brandTokens.ts` (`F13_BRAND_SEED`): **locked to `f13-signature` pure `#FFFFFF` light paper (`color-scheme: light`) across all app routes** (`/stage` remains localized `#222222` projector mode), **H5** brand mark (`FingertipMark`, `favicon.svg`, Android adaptive launcher), `border-radius: 0px`, `0.5px #8C8C8C` collapsed hairlines, `box-shadow: none`, **zero animation libraries**, **zero emojis**, **zero exclamation marks**, **zero monospace**, self-hosted Latin `Inter` 400/500 WOFF2 (`~44KB`) + drop-in `Saans` slots (zero Google Fonts CDN -> offline APK + `font-src 'self'` CSP + GDPR clean).
   - **Voice-First `/` Shell (`ExplorePage.tsx`):** Opens directly into a slim `44px` header (`H5` mark + `Menu` drawer with typed prompt fallback, route links, Export, and Voice settings), an **`~86%` pure edge-to-edge tactile SVG canvas** (`fillHeight`, `showControls={false}`, zero `<text>` clutter), and a wide **`min-h-[82px]` Push-to-Talk / Tap-to-Talk bottom voice companion dock seam** (`data-voice-agent-bar="true"`, F13 yellow `#FFCF22` idle / `#111111` listening, tactile seam cue on finger hover, hybrid hold `>= 380ms` release-to-send OR tap-to-start/tap-to-stop, plus Volume Down / `Alt+H` hands-free toggle). `MainActivity.kt` enforces pure white system bars + `systemBars | displayCutout | ime` insets tuned for Pixel 11 Pro.
   - **`/lens` Live Camera Viewfinder + 1-Step `espresso_ref` + Hybrid Picture-to-Braille (`LensPage.tsx`):** Live `getUserMedia` camera viewfinder with front/rear flip and gallery/native Capacitor fallback; defaults to **1-step `espresso_ref`** portrait/object raised-line drawing (`POST /api/lens/analyze` `mode: 'espresso_ref'` -> direct Lane 3a Espresso drawing), alongside 1:1 `scene_polygons` hazard mapping, textbook diagram compilation, and **Hybrid Picture-to-Braille** (`BrailleReaderBar.tsx` + `packages/shared/src/braille.ts`: `<1 ms` deterministic client-side DE/EN macro-Braille SVG synthesis, 1- or 2-cell frames, bezel edge-turn navigation in Flow depth, DIN 32976 / STL export).
   - **Android TalkBack Direct Hover & Single-Voice AT Announcer:** Native **`TalkBackBridgePlugin.kt`** (`@CapacitorPlugin(name = "TalkBackBridge")`) + **`apps/web/src/platform/talkBackBridge.ts`** intercept Android TalkBack Explore-by-Touch `ACTION_HOVER_*` strictly inside active normalized canvas bounds (`12ms` move throttle, clamped `[0, 1]` coordinates) so TalkBack stays silent over tactile drawings while continuing native navigation over header, Menu, dialogs, and bottom Voice dock. Paired with single-voice **`apps/web/src/platform/a11yAnnouncer.ts`** (Baseline Sept 2026 `ariaNotify()` + centralized `#ft-live-polite` / `#ft-live-assertive` fallback enforcing 3 laws: mic-silence, canvas single-voice while Gradium is unmuted, and chrome anti-double-speak).
   - **120Hz Hot-Path Tactile Engine + Pinch-to-Zoom & Zoom-Adaptive LOD:** Imperative `TactileSessionController` runs `60–120Hz` touch with **zero React re-renders** and **120Hz lossless SVG `viewBox` pinch-to-zoom (`1×–8×`) + zoom-adaptive LOD** (`TactileSvgCanvas.tsx`, `svgDomUtils.ts` stroke scaling & progressive detail reveal). Combines `TactileEdgeIndex` (`svgPath2dExtractor.ts`, 4 outer / 20 explicit outer / 8 inner contours), `simplifySvgForTactileDisplay` / `autoFrameSvgViewBox`, and `256×256` true-ink `TactileField` (`tactileField.ts` via `SvgSemanticizer`, handling shared-`pathId` disambiguation, 0-ID live Espresso SVGs, and `setIsolatedRegion` Single-Part Stencil) to drive **silent open space** (zero hot-path pink-noise friction or Fourier drone; `apps/web/public/worklets/tactile-friction.js` registers solely `gradium-pcm-capture-processor` for hardware-rate STT PCM capture), max-power 2-tier outer/inner edge haptics (`TactileHapticsPlugin.kt` `USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255 outer wall + `proximity^1.65` ridge gradient), resonant edge audio + Desmos-style Y-pitch (`220–660 Hz`) / X-pan raised-wire trace (`updateRidgeTrace`), living specials (Karplus-Strong strings, `chartLut.ts` pitch + ruler ticks, hazards, heartbeat), raycast shadows, and `WonderLog`. Zustand (`getState()`) receives only discrete region-entry and phase transitions.
   - Pure-TS **`braille.ts`** (DIN 32976 / ISO 17351 Marburg-Medium + macro-Braille SVG/region builders), **`chartLut.ts`** (256-point `x`-sorted LUT builder/sampler), and **`imageMagic.ts`** (PNG/JPEG/WebP magic-byte verification + base64 decoder) live in `packages/shared/src/` for zero-DOM Vitest verification.
8. **Cross-Cutting Production Contracts:**
   - **Probes:** `GET /healthz` (zero-I/O) + `GET /readyz` (SQLite `SELECT 1` + drain + queue/WS/Espresso-key telemetry).
   - **Stage Auth:** Env `STAGE_HOST_SECRET`, sent strictly in first WS `{ type: 'auth', token }` frame within `3s` (never in URL query string), verified via `crypto.timingSafeEqual(sha256(provided), sha256(expected))`.
   - **Split Cost-Tier Rate Limiters, Cloud Run `Fly-Client-IP` Gating & Body Caps:**
     - `get-api` (`400/min/IP` on `GET /api/*`) absorbs 300 auditorium phones behind 1–2 venue NAT IPs alongside a global `500`-socket audience cap.
     - `post-gen` (`20/min/IP` on `POST /api/explore`, `/api/lens/*`, `/api/maps/*`) isolates heavy Espresso/Lens/Maps generation from **`post-voice` (`90/min/IP` on `POST /api/voice/*`, `/api/explore/query`)** so interactive speech & finger Q&A never starve under generation load; `post-judge-auth` (`15/min/IP` on `/api/auth/judge-unlock`) and `post-publish` (`25/min/IP` on `/api/artifacts/publish`) cap auth and publishing independently.
     - **`Fly-Client-IP` Gating (`apps/server/src/middleware/rateLimit.ts`):** `Fly-Client-IP` is trusted **only** when `FLY_APP_NAME` is present in the environment (never spoofable on Google Cloud Run). Behind Cloud Run / trusted reverse proxies, `resolveClientIp` walks `X-Forwarded-For` right-to-left stripping configured `TRUST_PROXY_CIDRS` hops and fails closed (`'unknown'`) when socket `remoteAddress` is absent.
     - Enforce `boundedBodyLimit` at `8 MB` strictly on image-bearing routes (`/api/lens/analyze`, matching Espresso's `8 MB` body cap for `<= 5 MB` base64 PNG/JPEG/WebP reference images), `5 MB` on `/api/voice/transcribe`, `64 KB` on `/api/explore`, `32 KB` on `/api/explore/query` & `/api/lens/upgrade`, `24 KB` on `/api/voice/converse`, and `8 KB` on `/api/voice/token` & `/api/voice/speak`, plus server-side magic-byte validation rejecting SVG uploads and remote `https://` links.
   - **RFC 9457 Errors & Graceful Shutdown:** Structured `application/problem+json` errors (zero stack traces or SQL leaks in `NODE_ENV=production`); `SIGTERM`/`SIGINT` drains HTTP/WS (`1001 Going Away`), stops background timers (`artifactStore.dispose()`), checkpoints SQLite WAL, flushes Pino, exits cleanly.

---

## 2. Exact Package Manifest (18 Production Packages Across Entire Monorepo)

| Workspace | Package | Pin | Direct Deps | Role & Justification |
| --- | --- | --- | :---: | --- |
| **`packages/shared`** *(1 prod, `sideEffects: false`)* | `zod` | `^4.6.7` | 0 | Canonical REST/WS/partner schemas & input clamping |
| **`apps/server`** *(7 prod)* | `hono` | `4.13.22` | 0 | Router, `streamSSE`, `secureHeaders`, `cors`, `bodyLimit`, `app.request()` |
| `apps/server` | `@hono/node-server` | `^2.1.11` | 0 | Node HTTP adapter, `serveStatic`, built-in `upgradeWebSocket` (CVE-patched) |
| `apps/server` | `@hono/zod-validator` | `^0.9.1` | 0 | Zero-dep Standard Schema Zod v4 validator middleware |
| `apps/server` | `ws` | `8.23.0` | 0 | 300-phone `/ws/experience` + `/ws/stage` WebSocket hub |
| `apps/server` | `@google/genai` | `^3.6.1` | 4 | Official Google DeepMind Gemini 4 SDK (`Interactions` `v1` + `Decisions` `v1beta`) |
| `apps/server` | `saxes` | `^6.0.0` | 1 | Strict W3C XML streaming parser for 0-CVE SVG allowlist re-serializer |
| `apps/server` | `pino` | `^10.4.0` | 11 | Structured JSON logging with strict secret `redact` paths |
| **`apps/web`** *(10 prod)* | `react`, `react-dom` | `^19.3.1` | 0 | UI runtime (`vendor-react` split chunk) |
| `apps/web` | `wouter` | `^3.13.0` | 2 | ~2.2KB router + `@capacitor/app` deep-link navigation (vs. ~30KB `react-router`) |
| `apps/web` | `zustand` | `^5.1.0` | 0 | ~1.2KB cold UI store callable via `getState()` from 120Hz Hot-Path engine |
| `apps/web` | `rbush` | `^4.0.1` | 1 | `<8ms` R-tree bulk-indexing of 4,000 SVG segments; `<0.15ms` hit-testing |
| `apps/web` | `uqr` | `^0.1.3` | 0 | ~2.5KB sharp `0px` SVG/Canvas QR codes for `/download`, `/stage`, Wonder Reel |
| `apps/web` | `three` | `^0.187.0` | 0 | **Strictly `React.lazy()` ONLY** (`SVGLoader` Swiss plaster 3D relief + `STLExporter`) |
| `apps/web` | `@capacitor/core` | `^8.6.3` | 0 | Native Android (API 36) / iOS (SPM) bridge (`TactileHapticsPlugin`, `TalkBackBridgePlugin`) |
| `apps/web` | `@capacitor/camera` | `8.2.6` | 0 | Native 1024px JPEG capture on Android/iOS APK |
| `apps/web` | `@capacitor/app` | `^8.1.2` | 0 | Native `/feel/:id` deep links & Android back-button handling |
| **Root `devDependencies`** | `@fingertip/typescript7` (`npm:typescript@^7.0.2`) | `^7.0.2` | 0 | TypeScript 7 Go native compiler (`tsgo`) |
| Root `devDeps` | `typescript` (`npm:@typescript/typescript6@^6.0.2`) | `^6.0.2` | 0 | TypeScript 6 ESLint AST bridge compatible with `typescript-eslint@^8.74.0` |
| Root `devDeps` | `@types/node`, `@types/ws` | `^26.6.11`, `^8.18.2` | 0 | Node 26 `node:sqlite` + Fetch + `ws` typings |
| Root `devDeps` | `tsx`, `concurrently`, `pino-pretty` | `^4.23.15`, `^10.0.7`, `^13.0.0` | — | Windows-safe dev watch & readable local logs (stripped in Docker runtime) |
| Root `devDeps` | `eslint`, `@eslint/js` | `^9.39.5` | — | Flat config linter compatible with `eslint-plugin-jsx-a11y@^6.10.2` |
| Root `devDeps` | `typescript-eslint`, `eslint-plugin-security`, `eslint-plugin-jsx-a11y`, `eslint-plugin-react-hooks`, `globals` | `^8.74.0`, `^4.2.1`, `^6.10.2`, `^7.1.1`, `^17.14.0` | — | Type-checked SAST + blind-first WCAG JSX + React 19 hook rules |
| Root `devDeps` | `vitest`, `@vitest/coverage-v8` | `^5.1.2` | — | Unit, 32-case SVG XSS fuzz, Zod fuzz & `app.request()` integration suite |
| Root `devDeps` | `@playwright/test`, `@axe-core/playwright` | `^1.65.1`, `^4.14.1` | — | Headless Chromium E2E + F13 `0px` visual check + automated WCAG 2.2 gate |
| **`apps/web` `devDeps`** | `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `@types/{react,react-dom,rbush,three}`, `@capacitor/{cli,android,ios}` | `^8.4.0`, `^6.3.0`, `^4.3.5`, `^19.2.0`/`^4.0.0`/`^0.187.0`, `^8.6.3` | — | Vite 8 Rolldown/Oxc bundler, CSS-first Tailwind v4, Capacitor 8 build tooling (Android API 36 + iOS SPM) |

**Root `"overrides"`:** `es-module-lexer@^3.0.5`, `fs-extra@^11.4.1`, `yargs@^18.2.0` (`0` `npm audit` vulnerabilities).

> [!NOTE]
> **Explicitly Banned (Zero Bloat / Zero CVE Debt):** `express`, `fastify`, `better-sqlite3`, `@libsql/client`, `openai`, `@tavily/core`, `isomorphic-dompurify`, `jsdom`, `linkedom`, `happy-dom`, `fast-xml-parser`, `@hono/node-ws`, `axios`, `dotenv`, `react-router`, `framer-motion`, `gsap`, `lucide-react`, `@radix-ui/*`, `@mui/*`, `tone`, `@ffmpeg/ffmpeg`, `@turf/*`, Cordova plugins, external Google Fonts CDN.

**Root `package.json` Scripts:**
`dev` (`concurrently` server + web), `dev:server`, `dev:web`, `build` (shared -> server -> web), `typecheck` (`tsc -b`), `lint` (`eslint . --max-warnings=0`), `test` (`vitest run`), `test:security` (SVG sanitizer + Zod fuzz + route security suite), `test:e2e` (`playwright test`), `audit:deps` (`npm audit --audit-level=moderate --omit=dev && npm audit --audit-level=high`), `cap:sync`, and `verify` (`typecheck && lint && test && build && audit:deps`).

---

## 3. Canonical Directory Tree & Runtime Boundary Diagram

```text
fingertip/                                  # Native npm workspaces + single root package-lock.json
├── .nvmrc                                  # 26.13.1
├── Dockerfile · .dockerignore · fly.toml   # Multi-stage node:26.13-alpine (non-root USER node, SQLite BLOB photos)
├── eslint.config.mjs · tsconfig.base.json · tsconfig.json · vitest.config.ts · playwright.config.ts
├── .github/workflows/{ci,build-apk,build-ios,secret-scan,security-gates}.yml   # 40-char SHA-pinned + minimal permissions
├── packages/shared/                        # @fingertip/shared ("sideEffects": false; ONLY prod dep: zod)
│   ├── src/{index,constants,brandTokens,types,imageMagic,schemas,braille,chartLut}.ts
│   └── __tests__/{schemas,brailleAndFourier}.test.ts
├── apps/server/                            # @fingertip/server (Hono 4.13.22 + node:sqlite + saxes)
│   ├── src/
│   │   ├── index.ts · app.ts · config.ts   # Hono app factory, CSP/CORS, /healthz, /readyz, split limiters, SIGTERM drain
│   │   ├── lib/{logger,httpClient,errors,singleFlight,espressoQueue,routeHelpers,pathGuards}.ts
│   │   ├── middleware/{rateLimit,ogMeta}.ts
│   │   ├── security/svgSanitizer.ts        # saxes 6-layer strict XML allowlist re-serializer + CSS cascade inline
│   │   ├── db/{sqlite,artifactStore}.ts    # node:sqlite WAL + BLOB photos + FIFO captures (32 / 64 MiB) + prepared stmts
│   │   ├── services/
│   │   │   ├── gemini.ts                   # Thin facade over 8-module DeepMind Triad
│   │   │   ├── gemini/{shared,client,decisionGate,vision,espressoPrompt,livingAid,maps,voiceCompanion}.ts
│   │   │   └── {espresso,gradium,tavily}.ts # EspressoQueue + zero-copy WAV proxy + SafeHttpClient TTL cache
│   │   ├── routes/{explore,lens,maps,voice,artifacts,commons}.ts
│   │   └── ws/experienceHub.ts             # 300-phone N->1 (12Hz in -> 30Hz stage out) + timingSafeEqual
│   └── __tests__/{svgSanitizer,routes,decisionGate,voiceConverse}.test.ts
├── apps/web/                               # @fingertip/web (Vite 8.4 + React 19.3 + Tailwind 4.3 + Capacitor 8)
│   ├── public/{favicon.svg,og-tactile-plate.png,audio/cues/,fonts/,worklets/tactile-friction.js,plates/}
│   ├── capacitor.config.ts · android/ · ios/ # MainActivity.kt + TactileHapticsPlugin.{kt,swift} + TalkBackBridgePlugin.kt
│   └── src/
│       ├── styles/f13.css                  # @theme inline locked to f13-signature #FFFFFF light paper (0px radius, 400/500 wt)
│       ├── platform/{a11yAnnouncer,apiClient,cameraBridge,capacitorEnv,hardwareKeys,talkBackBridge,useDialogSync,wsGuards}.ts
│       ├── state/{plateStore,a11yStore,voiceStore}.ts   # Cold UI Zustand stores
│       ├── engine/                         # HOT PATH (60–120Hz imperative TS — ZERO React re-renders)
│       │   ├── TactileSessionController.ts · svgSemanticizer.ts · tactileField.ts · svgPath2dExtractor.ts · svgDomUtils.ts
│       │   ├── tactileAudio.ts · hapticScheduler.ts · nativeHaptics.ts · nativeHapticsTypes.ts · nativeHapticsWeb.ts
│       │   ├── orientationAids.ts · gradiumClient.ts · raycastShadow.ts · voiceCues.ts · ThreeReliefCanvas.tsx (React.lazy)
│       ├── export/{filenameSlug,swellPaperCompiler,stlExporter,replayExporter}.ts
│       ├── components/{F13Icons,AppShell,TactileSvgCanvas,BrailleReaderBar,AccessibilityDrawer,GesturesHelpModal,ShareFabricateModal,SharpQrCode,ElapsedStopwatch}.tsx
│       ├── pages/{ExplorePage,LensPage,MapsPage,CommonsPage,FeelPostcardPage,ExperiencePhonePage,ExperienceStagePage,DownloadApkPage}.tsx
│       └── __tests__/{a11yAnnouncer,blindOrientation,canvasTalkBackIntegration,directHover,ridgeHaptics,tactileField,voiceMicUx,zoomLodTactile}.test.ts
├── scripts/{seedPlates.ts,check-env.sh}    # Pre-bake 12 Commons plates + strict gitleaks/env hygiene gate
└── tests/e2e/smoke.spec.ts                 # Playwright + @axe-core/playwright + F13 0px / light-lock / 200% zoom assertions
```

```mermaid
flowchart LR
    U["Touch / Voice / Camera / TalkBack"] --> HP["HOT PATH (120Hz Imperative TS)\nPointer & Pinch-to-Zoom (1x-8x + Zoom-Adaptive LOD)\n-> TactileEdgeIndex + 256x256 TactileField\n-> Silent Paper + 2-Tier LRA & Y-Pitch Trace"]
    HP -->|"Discrete region & phase events ONLY"| CP["COLD PATH\nZustand -> React 19 F13 UI (~86% Canvas + 82px Voice Bar)\nSingle-Voice a11yAnnouncer + BrailleReaderBar"]
    U --> CAP["Capacitor 8 Native Bridge\nAndroid 2-Tier LRA (USAGE_ACCESSIBILITY) + TalkBackBridgePlugin.kt\nCamera + Deep Links"]
    CP <-->|"HTTPS / SSE / WS (Strict Origin)"| SRV["Hono 4.13.22 Server Proxy (Zero Client Keys)\nsaxes SVG Sanitizer + Zod + Split Rate Limiters (post-gen / post-voice)\nZero-Copy Gradium WAV Proxy + WS Token Broker"]
    SRV --> DB["node:sqlite WAL (plates + BLOB photos + FIFO captures 32/64MiB)\nCached Prepared Stmts + >=600ms / 4-Way EspressoQueue"]
    SRV --> AI["Core 5 Partners\n8-Module Gemini 4 Triad · F13 Espresso · Gradium · Tavily (TTL Cache)"]
    SRV --> WS["/ws/experience (300-Phone N->1)\n-> /ws/stage (timingSafeEqual Auth)"]
```

---

## 4. Aikido 0-Vulnerability Hardening Matrix (All 6 Scan Categories)

See also [../SECURITY.md](../SECURITY.md) and [API-REFERENCE.md](./API-REFERENCE.md).

| Aikido Category | Enforced Controls (0-Vulnerability Target — Verified Clean) |
| --- | --- |
| **1. SCA (Deps & Licenses)** | 18 minimal prod packages total (`hono@4.13.22`, `ws@8.23.0`, `@capacitor/camera@8.2.6`), single root `package-lock.json`, strict `npm ci`, zero native C++ addons, zero `jsdom`/`axios`/`lodash`, root `"overrides"` (`es-module-lexer`, `fs-extra`, `yargs`), permissive licenses only (MIT/Apache-2.0/ISC/BSD), **0 `npm audit` vulnerabilities** (`npm audit --audit-level=moderate --omit=dev && npm audit --audit-level=high`), CI Aikido Safe Chain `1.5.30` + OSV-Scanner `v2.7.1`. |
| **2. SAST (Opengrep + ESLint 9)** | `eslint.config.mjs` elevates `eslint-plugin-security@4.2.1` rules (`detect-eval-with-expression`, `detect-child-process`, `detect-non-literal-fs-filename`, `detect-non-literal-regexp`, `detect-non-literal-require`, `detect-possible-timing-attacks`, `detect-pseudoRandomBytes`, `detect-unsafe-regex`, `detect-buffer-noassert`, plus `detect-object-injection` in server/shared) to `error`. Custom rules ban `dangerouslySetInnerHTML`, `.innerHTML`/`.outerHTML`/`insertAdjacentHTML`/`document.write`, `eval`/`new Function`, `child_process` in `apps/*` & `packages/*`, and `Math.random()` in server/shared (`node:crypto` only). Parameterized cached `node:sqlite` statements, `pathGuards.ts` raw-path traversal blocking, `timingSafeEqual(sha256, sha256)`, linear regexes (`FLOW_PATH_REGEX`), `pino` redaction (`req.headers.authorization`, `req.headers.cookie`, `*.apiKey`, `*.token`, `*.secret`, `body.imageBase64`, `*.image_url`), strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; worker-src 'self'; object-src 'none'; frame-ancestors 'none'`), strict CORS allowlist (`APP_ORIGIN`, `EXTRA_ALLOWED_ORIGINS`, `https://localhost`, `capacitor://localhost`). |
| **3. Secrets Detection** | **0 gitleaks leaks** across Git history, staged changes, and working tree. Zero keys in code, tests, fixtures, APK, or Vite client bundles (**ONLY `VITE_API_BASE_URL` permitted in `VITE_*`**). `.env.example` uses safe non-matching `replace_with_your_*` placeholders synced 1:1 with `apps/server/src/config.ts`; `.gitignore` excludes `.env*`, `*.jks`, `*.keystore`, `*.p12`, `*.pem`, `*.p8`, `*.apk`, `*.sqlite*`, `android/local.properties`, `android/app/build/`. CI fails if any server key name leaks into `apps/web/dist`. |
| **4. GitHub Actions CI/CD** | Top-level `permissions: { contents: read }` on EVERY workflow; `contents: write` scoped strictly to the isolated `publish-release` job in `build-apk.yml` (explicitly allowlisted in `security-gates.yml`). **Zero third-party release action** (uses preinstalled `gh release` CLI). All external actions pinned to verified 40-char commit SHAs (`actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`, `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`, `actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880 # v6.3.0`, `gradle/actions/setup-gradle@8da46b539cd8fe6ab27ca75128919a18d757604c # v6.4.1`, `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2`, `actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2`). `persist-credentials: false`, `env:`-bound variables (zero `${{ github.event.* }}` shell interpolation), `timeout-minutes` & `concurrency` on every job. |
| **5. Container / Dockerfile** | Multi-stage `node:26.13-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5` + `apk upgrade --no-cache`, runtime stage strips all devDeps (`npm ci --omit=dev --workspace=@fingertip/shared --workspace=@fingertip/server --ignore-scripts`), non-root `USER node`, `NODE_ENV=production`, zero-`curl` native Node `HEALTHCHECK` on `/healthz`, SQLite BLOB storage (`DB_PATH=/data/fingertip.sqlite` locally / `/tmp/fingertip.sqlite` on Cloud Run, no `PHOTOS_DIR`), strict `.dockerignore`. |
| **6. Android / Mobile** | `AndroidManifest.xml`: `usesCleartextTraffic="false"`, `allowBackup="false"`, `fullBackupContent="false"`, HTTPS-only `network_security_config.xml`, ONLY `MainActivity` exported, never hardcoded `debuggable="true"`. `MainActivity.kt` `onPermissionRequest` validates `request.origin == "https://localhost"` and filters ONLY audio/video capture, enforces pure white `#FFFFFF` system bars + dark icons + `systemBars \| displayCutout \| ime` insets tuned for Pixel 11 Pro. `capacitor.config.ts`: `androidScheme: 'https'`, `webContentsDebuggingEnabled: false` in release, `allowNavigation: []`. Clamped Kotlin/Swift bridge inputs (`[0, 1]`, `1..250ms`, `TactileEdgeTier = 'outer' \| 'inner'`), plus `TalkBackBridgePlugin.kt` strictly clamping normalized `[0, 1]` hover coordinates inside active canvas bounds (`12ms` throttle). Capacitor 8 Android API 36 target (`AGP 8.13+` / `Gradle 8.14.3` / `JDK 21`), verified `distributionSha256Sum` in `gradle-wrapper.properties`, and `google()` + `mavenCentral()` only. |

---

## 5. Testing Pyramid, Verified Baselines & Exact CI Workflows

### Verified Quality Baselines (`7bc001e`)
- **Vitest Unit & Security Suite:** **14 test files / 261 tests passing** (including **32 `svgSanitizer` tests**).
- **Bundle Budgets:** Critical-path JS **`80.74 KiB gz`** (well under the `110 KiB gz` ceiling; `vendor-three` lazy-only); lazy `/lens` route chunk **`60.44 kB / 16.89 kB gz`**.
- **Security Scans:** **`0` `npm audit` vulnerabilities**, **`0` gitleaks leaks**, `eslint . --max-warnings=0` clean.

### Automated Verification Pyramid
1. **Vitest `5.1.2` Unit + Security Fuzz Suite (14 files / 261 tests, zero open sockets):**
   - `apps/server/__tests__/svgSanitizer.test.ts` (**32 tests**) — Adversarial XSS/XXE/DoS payloads (`<script>`, `<foreignObject>`, `<iframe>/<object>/<embed>`, `<use href="data:...">`, `<use xlink:href="https://...">`, `onload=`/`onerror=`/`onfocus=`, `<animate>`/`<set>`, CSS `url(javascript:...)`/`@import`, `<!DOCTYPE ... <!ENTITY`, CDATA smuggling, `>1.5MB` / `>5,000`-node / `>32`-depth bombs), CSS cascade inlining (`inline > #id > .class > tag > xml-attr`), `<marker>` internal-ref policy, and `< 15 KB` dense cluster summary budget.
   - `packages/shared/__tests__/schemas.test.ts` — Zod path-traversal (`../`, `%2e%2e`, null bytes), SQLi, prompt/dedication clamping (`<= 8,000` chars), `imageMagic.ts` magic-byte (`PNG`/`JPEG`/`WebP`) & `<= 5 MB` / `<= 8 MB` body caps (rejecting SVG uploads, remote `https://` links, and >1 image), `/ws/experience` frame fuzzing.
   - `packages/shared/__tests__/brailleAndFourier.test.ts` — DIN 32976 / ISO 17351 Marburg-Medium geometry (`1.5mm` / `r=0.60mm` pre-swell dot, `2.5mm` pitch, `6.0mm` cell, `10.0mm` line, `#000000` ink, EN+DE `ä/ö/ü/ß`), macro-Braille SVG & region builders, and `chartLut.ts` 256-point sorted LUT interpolation.
   - `apps/server/__tests__/routes.test.ts`, `decisionGate.test.ts` & `voiceConverse.test.ts` — In-memory Hono `app.request()` integration tests on `:memory:` `node:sqlite` verifying CSP/CORS headers, split cost-tier rate limits (`post-gen` vs `post-voice`), Cloud Run `Fly-Client-IP` gating (`FLY_APP_NAME`), SQLite BLOB `photos` & FIFO-capped `captures` (`MAX_CAPTURES = 32 / 64 MiB`), zero-copy Gradium REST `/api/voice/speak` & `/api/voice/transcribe`, multi-turn `/api/voice/converse`, Espresso `422` auto-rewrite, decoupled `EspressoQueue`, 1-step `/api/lens/analyze` (`espresso_ref` + `braille`), `/feel/:id` SSR OG HTML-escaping & anti-spoiler invariant, and `STAGE_HOST_SECRET` `timingSafeEqual` rejection.
   - `apps/web/src/__tests__/` (8 files: `tactileField.test.ts`, `blindOrientation.test.ts`, `ridgeHaptics.test.ts`, `zoomLodTactile.test.ts`, `a11yAnnouncer.test.ts`, `directHover.test.ts`, `canvasTalkBackIntegration.test.ts`, `voiceMicUx.test.ts`) — Deterministic pure-JS `256×256` `TactileField` invariants, `proximity^1.65` ridge haptic gradient, 120Hz pinch-to-zoom & zoom-adaptive LOD, single-voice `a11yAnnouncer` 3-law enforcement, TalkBack direct-hover bounds & integration, clock-face orientation math, and hybrid Push-to-Talk / Tap-to-Talk button gesture reducer.
2. **Playwright `@playwright/test@1.65.1` + `@axe-core/playwright@4.14.1` E2E Smoke (`tests/e2e/smoke.spec.ts`):**
   - Headless Chromium against built `apps/server` + `apps/web/dist` + seeded Commons plates across all 8 routes (`/`, `/lens`, `/maps`, `/commons`, `/feel/human-heart`, `/experience`, `/stage`, `/download`).
   - Asserts 0 `console.error` / `pageerror`, F13 visual invariants (`borderRadius === '0px'`, `boxShadow === 'none'`, `colorScheme === 'light'`, zero emojis, zero `!`, pure `f13-signature` `#FFFFFF` light-paper lock even under OS dark mode), voice-first `/` invariants (slim `44–52px` header with `H5` mark + `Menu >= 48×44`, zero `Workspace tabs` nav / `[data-ft-narration-strip]`, `>80%` (`~86%`) viewport `[data-ft-plate-stage]`, `>= 80px` (`min-h-[82px]`) `[data-voice-agent-bar="true"]` "Hold or tap to talk", `shapeCount > 0` & `textCount === 0` simplified SVG, 0 theme radios & 0 screen curtain button in `Voice settings`), `/feel/human-heart` Register B 4-dot tray + unclipped Region list + `ArrowRight` stepping + `?` Touch & keyboard guide, WCAG 1.4.4 / 1.4.10 `200%` text zoom zero-overflow reflow, critical JS `<= 110 KiB gz` (`80.74 KiB gz` actual) with lazy `vendor-three`, zero client secrets, and `@axe-core/playwright` (`wcag2a`/`wcag2aa`/`wcag21aa`/`wcag22aa` -> 0 critical/serious violations).

### Shipped Workflows (`.github/workflows/`)
- **`ci.yml`** (`push`/`pull_request`/`workflow_dispatch`): `verify` job (`typecheck` -> `lint` -> `test` -> `build` -> bundle secret grep -> `audit:deps`) + `e2e` job (Playwright Chromium + `axe-core`, uploads report only on failure).
- **`security-gates.yml`** (`push`/`pull_request`): YAML AST security policy check (40-char SHA pins, `persist-credentials: false`, least-privilege `permissions:` allowlisting only `build-apk.yml`'s `publish-release` `contents: write`, zero `run:` expression interpolation), ShellCheck on `.githooks/*` & `scripts/*.sh`, SHA-256 verified **Aikido Safe Chain `1.5.30`** + **OSV-Scanner `v2.7.1`** with npm workspace root-lockfile verification.
- **`secret-scan.yml`** (`push`/`pull_request`): Automated `gitleaks` repository secret scanning (0 leaks).
- **`build-apk.yml`** (`push` on web/shared/android paths + `pull_request` + `workflow_dispatch`): `build-android` job (Node `26.13.1`, Temurin JDK `21`, Gradle cache, builds web with `vars.API_BASE_URL || 'https://fingertip-geslr34juq-ey.a.run.app'`, `npx --workspace=@fingertip/web cap sync android`, decodes optional `secrets.ANDROID_KEYSTORE_BASE64` into `$RUNNER_TEMP` with `chmod 600` + `trap` cleanup, outputs `fingertip.apk` + `.sha256`) -> isolated `publish-release` job (`permissions: { contents: write }`) updating rolling `apk-latest` via `gh release`.
- **`build-ios.yml`** (`workflow_dispatch` manual trigger on `macos-latest`): builds web with `vars.API_BASE_URL || 'https://fingertip-geslr34juq-ey.a.run.app'`, syncs Capacitor iOS, and compiles an unsigned simulator build to verify `TactileHapticsPlugin.swift`.

---

## 6. Production Multi-Stage `Dockerfile` & Google Cloud Run Deployment (Primary) + Fly.io Fallback

- **Primary Deploy Target — Google Cloud Run (`europe-west3` Frankfurt, project `berlinhack26ber-4269`, live URL `https://fingertip-geslr34juq-ey.a.run.app`, ~15ms Berlin RTT):**
  - Builds our SHA-256 pinned multi-stage `node:26.13-alpine` `Dockerfile` directly in **Cloud Build** (`gcloud run deploy fingertip --source . --region=europe-west3 --project=berlinhack26ber-4269`).
  - **Mandatory single-warm-instance stateful invariants** (so all 300 auditorium `/ws/experience` phones + `/ws/stage` host share one in-memory `ExperienceHub` and one local `node:sqlite` instance with zero cold starts):
    - `--min-instances=1` and `--max-instances=1`
    - `--no-cpu-throttling` (CPU always allocated for 30Hz WS constellation ticks & SSE heartbeats)
    - `--concurrency=600` (handles 300 audience WS connections + HTTP traffic on 1 container)
    - `--timeout=360` (accommodates F13 Espresso `300s` vector renders + SSE streaming)
    - `--cpu=2 --memory=1Gi`, `DB_PATH=/tmp/fingertip.sqlite` (writable RAM-backed ephemeral FS; 12 seeded Commons plates and aligned PNG BLOBs auto-hydrate on boot from `apps/web/dist/plates/`; FIFO capture caps `32 / 64 MiB` bound RAM usage; **never** mount SQLite WAL files on GCS FUSE).
    - `APP_ORIGIN=https://fingertip-geslr34juq-ey.a.run.app`; `TRUST_PROXY_CIDRS` defaults include `169.254.0.0/16` + RFC1918/ULA for Google Front End `X-Forwarded-For` parsing (`Fly-Client-IP` is ignored automatically because `FLY_APP_NAME` is unset on Cloud Run).
    - All partner secrets (`ESPRESSO_BASE_URL`, `ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, `STAGE_HOST_SECRET`, optional `JUDGE_PASSCODE`) injected strictly server-side via Cloud Run environment/Secret Manager (never in client bundle or APK).
    - Both `.github/workflows/build-apk.yml` and `.github/workflows/build-ios.yml` default `VITE_API_BASE_URL` to `https://fingertip-geslr34juq-ey.a.run.app` (overridable via repo variable `vars.API_BASE_URL`).
  - **Note on temporary hackathon GCP account (`berlinhack26ber-4269`):** Expires after Sunday Nov 29; keep `fly.toml` ready as our post-hackathon permanent NVMe host.
- **Secondary / Post-Hackathon Target — Fly.io (`fra` Frankfurt, `fly.toml`):** Single-instance microVM with 1 GB encrypted NVMe volume at `/data` (`DB_PATH=/data/fingertip.sqlite`, zero `PHOTOS_DIR`), `min_machines_running = 1`, `auto_stop_machines = "off"`, `strategy = "immediate"`, `[[http_service.checks]]` hitting `/readyz`, TLS + native SSE/WS pass-through, and `Fly-Client-IP` enabled automatically via Fly's injected `FLY_APP_NAME`.

```dockerfile
# syntax=docker/dockerfile:1.7

FROM node:26.13-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci

FROM deps AS build
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web
COPY tsconfig.base.json tsconfig.json ./
RUN npm run build --workspace=@fingertip/shared \
 && npm run build --workspace=@fingertip/web \
 && npm run build --workspace=@fingertip/server \
 && npm ci --omit=dev --workspace=@fingertip/shared --workspace=@fingertip/server --ignore-scripts

FROM node:26.13-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS runtime
RUN apk upgrade --no-cache \
 && mkdir -p /app /data \
 && chown -R node:node /app /data
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/fingertip.sqlite
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages/shared/package.json ./packages/shared/
COPY --from=build --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=node:node /app/apps/server/package.json ./apps/server/
COPY --from=build --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --from=build --chown=node:node /app/apps/web/dist ./apps/web/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "apps/server/dist/index.js"]
```

---

## 7. Shipped Ownership Slices & Module Boundaries (Zero File Collisions)

*Reference map of the shipped monorepo slices (all endpoints documented in [API-REFERENCE.md](./API-REFERENCE.md)):*

- **Foundation (`@fingertip/shared` & Root Config):**
  - Root `package.json` (`npm workspaces`, dual-pinned TS 7.0.2 + TS 6.0.2 ESLint bridge), `.nvmrc` (`26.13.1`), `tsconfig.base.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `.env.example` (1:1 with `config.ts`).
  - Tree-shakeable `packages/shared/src/{index,constants,brandTokens,types,imageMagic,schemas,braille,chartLut}.ts` (`"sideEffects": false`).
- **Backend Slices (`@fingertip/server`):**
  1. **Backend Core:** `apps/server/src/{index,app,config}.ts`, `lib/{logger,httpClient,errors,singleFlight,espressoQueue,routeHelpers,pathGuards}.ts`, `middleware/rateLimit.ts`, `security/svgSanitizer.ts`, `db/{sqlite,artifactStore}.ts`, `services/espresso.ts`.
  2. **AI & Partner Orchestration:** 8-module DeepMind Triad under `apps/server/src/services/gemini/{shared,client,decisionGate,vision,espressoPrompt,livingAid,maps,voiceCompanion}.ts` + facade `services/gemini.ts`, `services/{tavily,gradium}.ts`, `routes/{explore,lens,maps,voice}.ts`.
  3. **Commons, OG & Realtime Stage:** `apps/server/src/routes/{artifacts,commons}.ts`, `middleware/ogMeta.ts`, `ws/experienceHub.ts`.
- **Frontend & Mobile Slices (`@fingertip/web`):**
  4. **Tactile & Voice Engine:** `apps/web/public/worklets/tactile-friction.js` (`gradium-pcm-capture-processor`), `platform/{a11yAnnouncer,apiClient,cameraBridge,capacitorEnv,hardwareKeys,talkBackBridge,useDialogSync,wsGuards}.ts`, `state/{plateStore,a11yStore,voiceStore}.ts`, `engine/{TactileSessionController,svgSemanticizer,tactileField,svgPath2dExtractor,svgDomUtils,tactileAudio,hapticScheduler,nativeHaptics,nativeHapticsTypes,nativeHapticsWeb,orientationAids,gradiumClient,voiceCues}.ts`.
  5. **3D Relief & Fabrication Exports:** `engine/{raycastShadow.ts,ThreeReliefCanvas.tsx}`, `export/{filenameSlug,swellPaperCompiler,stlExporter,replayExporter}.ts`.
  6. **Core App Pages & Components:** `apps/web/vite.config.ts`, `index.html`, `public/{favicon.svg,fonts/*,audio/cues/*,plates/*}`, `styles/f13.css`, `App.tsx`, `components/{F13Icons,AppShell,TactileSvgCanvas,BrailleReaderBar,AccessibilityDrawer,GesturesHelpModal,ShareFabricateModal,SharpQrCode,ElapsedStopwatch}.tsx`, `pages/{ExplorePage,LensPage,MapsPage,CommonsPage,FeelPostcardPage,ExperiencePhonePage,ExperienceStagePage,DownloadApkPage}.tsx`.
  7. **Native Capacitor 8 & DevOps:** `apps/web/capacitor.config.ts`, `apps/web/android/` (`MainActivity.kt`, `TactileHapticsPlugin.kt`, `TalkBackBridgePlugin.kt`, `AndroidManifest.xml`, `network_security_config.xml`), `apps/web/ios/` (`TactileHapticsPlugin.swift`, `Info.plist`), `.github/workflows/{ci,build-apk,build-ios,secret-scan,security-gates}.yml`, `Dockerfile`, `.dockerignore`, `fly.toml`.
- **Verification & Pre-Baked Assets:** 14 Vitest test files (261 tests), `tests/e2e/smoke.spec.ts`, `scripts/seedPlates.ts` + 12 seeded Commons plates in `apps/web/public/plates/`, 4 golden sanitized SVGs in `docs/examples/`, and `scripts/check-env.sh --strict`.

---

## 8. Synced Mobile/OS Gotchas, Partner Wire Guards, DIN 32976 Swell Physics & Shipped Security Gates

### 8.1 Canonical Physical-mm Tactile & Anti-Chatter Constants (`packages/shared/src/constants.ts`)
Pairs `RBush` + `hapticScheduler.ts` (`<= 15 Hz`, `>= 28 px` / `>= 65 ms` lockout) with empirically verified Palani & Giudice physical-millimeter sizing and DIN 32976 swell-paper physics:

```typescript
export const TACTILE_CONSTANTS = {
  // Physical-mm calibration: pxPerMm = Math.min(innerWidth, innerHeight) / deviceShortEdgeMm
  // Override via ?mm=64 after measuring the physical stage handset with a ruler.
  DEFAULT_MOBILE_SHORT_EDGE_MM: 66,
  DEFAULT_TABLET_SHORT_EDGE_MM: 148,
  EDGE_RAIL_HALF_WIDTH_MM: 1.0,          // 2.0 mm magnetic contour corridor (zoom-compensated)
  BEZEL_DEAD_ZONE_GUTTER_X_PX: 36,       // 34–38 px outer horizontal gutter (prevents OS Swipe-Back)
  BEZEL_DEAD_ZONE_GUTTER_Y_PX: 18,       // 16–20 px outer vertical gutter

  MOTION_ACTIVE_MIN_PX_PER_SEC: 10,      // Below this: stationary finger fades silent
  TEXTURE_REPEAT_COOLDOWN_MS: 250,       // Prevents Android Chrome WebView/browser vibration IPC drops
  HAPTIC_MAX_HZ: 15,                     // Native bridge rate cap (<= 15 Hz)
  HAPTIC_MIN_LOCKOUT_MS: 65,             // Minimum temporal lockout between discrete ticks
  HAPTIC_MIN_DISPLACEMENT_PX: 28,        // Spatial displacement lockout inside filled regions
  RESTING_BPM: 72,
  SPRINT_BPM: 150,                       // bpmScale = 2.08 (~2.1x live acceleration)

  // DIN 32976 + BANA Swell-Paper Thermal Physics
  MIN_SWELL_STROKE_MM: 1.0,              // Pure #000000 raised contour
  SWELL_KNOCKOUT_STROKE_MM: 6.0,         // 1.0 + 2 * 2.5 mm = exact 2.5 mm BANA white gap/side
  SWELL_ORIENTATION_NOTCH_MM: 12.0,      // Top-right corner tactile page-orientation mark
  BRAILLE_TARGET_RAISED_HEIGHT_MM: 0.6,  // DIN 32976 >= 0.5 mm (0.6–0.7 mm tactile reading height)
  BRAILLE_DOT_PRE_SWELL_RADIUS_MM: 0.6,  // 1.20 mm printed dot compensating thermal spread (1.17–1.43 mm)
  BRAILLE_DOT_NOMINAL_DIAMETER_MM: 1.5,  // ISO 17351 Marburg-Medium tactile dot diameter
  BRAILLE_DOT_PITCH_MM: 2.5,
  BRAILLE_CELL_PITCH_MM: 6.0,
  BRAILLE_LINE_PITCH_MM: 10.0,
} as const;
```

- **120Hz Pinch-to-Zoom (`1×–8×`), Zoom-Adaptive LOD & Unified Tactile Engine:** Always convert pointer coordinates `(clientX, clientY)` into root SVG space via **`svgEl.getScreenCTM()!.inverse()`** so both spatial indices stay millimeter-accurate under auto-framing and lossless `viewBox` pinch-to-zoom (`TactileSvgCanvas.tsx` + `svgDomUtils.ts` zoom-adaptive LOD stroke scaling and progressive inner-detail reveal at higher zoom milestones `2×/3×/4×/6×/8×`):
  - **Max-Power 2-Tier Outer-Line Index & Display Simplification:** `TactileEdgeIndex` (`svgPath2dExtractor.ts`, `OUTER_CORRIDOR_VB_FRACTION = 0.03`, `INNER_CORRIDOR_VB_FRACTION = 0.022`, exact `prev->curr` crossing anti-tunneling, `MAX_OUTER_CONTOURS = 4`, `MAX_EXPLICIT_OUTER_CONTOURS = 20`, `MAX_INNER_CONTOURS = 8`, `MIN_LENGTH_DIAG_FRACTION = 0.04`) + `simplifySvgForTactileDisplay` / `autoFrameSvgViewBox` (`svgDomUtils.ts`, run AFTER `semanticizer.build()` so `TactileField` sees original fills & full `plate.viewBox`). Drives `fireOuterEdgeHit` (`1.0 / 65ms`, `28ms` inner preemption, Pixel 11 Pro `USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255), center-weighted `fireOuterRidgePulse` (`proximity^1.65`: `0.96 / 48ms / 3.0mm` crest @ 255 -> tapering edge/shoulder whispers, `<=15Hz`), `fireInnerEdgeTick` (`0.44..0.78` intensity, `22..30ms`, `75ms` cooldown), `playOuterEdgeContact`, `playOuterRidgePulse`, and `playInnerEdgeTap`.
  - **Complementary True-Ink `256×256` Distance Field (`tactileField.ts` + `svgSemanticizer.ts`):** Pure-JS rasterizer + anisotropic 2-pass Chamfer DT computing `edgeDistGrid`, `majorEdgeDistGrid` (`isMajorWall`), `fillMaskGrid`, and `regionIdGrid` with shared-`pathId` disambiguation (real Espresso 8-region `human-heart` [`-189 -332 387 561`] & 6-region `acoustic-guitar`), uncapped multi-element structures (Brandenburg Gate 6 columns + 5 silent gaps), 0-ID arbitrary Espresso SVGs, and `~1.3–3.4ms` Single-Part Stencil (`setIsolatedRegion(id | null)` keeping true auto-framed `viewBox` coordinates).
  - **Raised-Wire Trace, Center-Weighted Ridge Haptics & Prompt Naming (`tactileAudio.ts`, `hapticScheduler.ts`, `TactileSessionController.ts`):** Blank open space (`< 0.08` proximity) stays **100% silent** (zero hot-path pink-noise friction or continuous Fourier drone). Active ink combines `edgeIndex` segment distance and `TactileField` `ridgeProximity` into a steep `proximity^1.65` power-curve haptic gradient (`computeRidgeHapticProfile`), paired with Desmos-style Y-pitch (`220–660 Hz`) / X-pan `updateRidgeTrace` (`120ms` stationary idle silence), `playStepTransition('enter' | 'exit', pan)` on `insideDrawing` transitions, and prompt landmark naming (`<= 300 px/s` at `55ms` debounce, `> 360 px/s` physics-only, `< 120 px/s` `800ms` steady dwell & double-tap detail) harmonized with `320ms`/`1,800ms` cooldowns and `geom-*` skip.

### 8.2 Verified Mobile Browser/OS & Stage Audio Gotchas (Zero-Surprise Checklist)
| Platform / Hardware Gotcha | Verified Root Cause (2026) | Mandatory Engineering & Stage Mitigation |
| --- | --- | --- |
| **Android `DND ON` Kills Vibration** | Android Do Not Disturb silently suppresses `navigator.vibrate()` (web fallback) and system haptics. | Lock stage Android handset strictly to **DND = OFF + Airplane Mode = ON + Wi-Fi = ON + Touch Vibration = 100% + Battery Saver = OFF** (blocks notifications/calls while keeping LRA haptics full-strength). |
| **Android `500 ms` Long-Press & Edge Swipe-Back** | Android Chrome/WebView triggers a native context/selection menu at `500 ms` (before `850 ms` Tier-3 dwell!), and horizontal edge drags fire OS Swipe-Back closing the app. | On `TactileSvgCanvas.tsx`: set `touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; overscroll-behavior: none;`, attach `onContextMenu={(e) => e.preventDefault()}` and `setPointerCapture(e.pointerId)`, stop Web Audio & `nativeHaptics.stop()` immediately on `pointerup`/`pointercancel`/`pointerleave`, and apply **`36 px` outer X / `18 px` outer Y bezel gutter padding** (with a low wooden frame-bump sound). |
| **iOS Safari `audioSession` Earpiece Trap (Tier-1 PWA / `/feel/:id`)** | Setting `navigator.audioSession.type = 'play-and-record'` signals telephony/VoIP on iOS Safari and frequently routes audio to the **quiet top phone earpiece** (and degrades BT to 16 kHz HFP). | Default **`navigator.audioSession.type = 'playback'`** on first user tap (ignores Ring/Silent switch AND drives the **loud bottom media loudspeaker**!). Switch to `'play-and-record'` **strictly while Hold/Tap-to-Talk mic capture is active**, stop mic tracks immediately on release, and restore **`'playback'`**. |
| **Mobile Web VoiceOver / TalkBack Touch Interception** | Mobile Safari lacks a web `UIAccessibilityTraitAllowsDirectInteraction` API and Android TalkBack intercepts single-finger `pointermove` as `ACTION_HOVER_*`. | On Android APK, **`TalkBackBridgePlugin.kt` + `talkBackBridge.ts`** intercept `ACTION_HOVER_*` strictly inside active canvas bounds (`12ms` throttle) for seamless direct touch while keeping native TalkBack over chrome/dialogs, backed by single-voice **`a11yAnnouncer.ts`**. On mobile web, expose **Accessible Region List Mode** (standard swipeable ARIA buttons + clock-face neighbor cues + Q&A trigger). |
| **Stage Single-Audio-Master Rule** | Playing PA audio from both the presenter handset AND `/stage` projector creates audible SSE/WS echo & drift. | Enforce **strictly ONE PA audio master** on stage: either wired Android handset -> PA with silent visual-only `/stage` projector (for 2-min solo demo), OR muted audience/presenter phones (haptics-only) with `/stage` laptop as sole Venue PA narrator (for the 100-person `/experience` finale). Never both. |

### 8.3 Partner Wire-Level Safeguards (`F13 Espresso`, `Gradium`, `Gemini 4`, `Tavily`)
- **F13 Espresso:**
  - **48-Hour Key Expiry Probe:** Non-blocking `GET $ESPRESSO_BASE_URL/models` check on startup surfaced via `/readyz` (`espressoKeyStatus`).
  - **Decoupled `EspressoQueue`:** Enforces `>= 600ms` spacing between request dispatches (`MIN_QUEUE_SPACING_MS = 600`) while allowing **4 concurrent in-flight renders** (`maxConcurrency = 4`, `maxDepth = 24`, `Retry-After` backoff on `429`), paired with `SingleFlight` dedup.
  - **Blind-First Tactile Outline Default (`applyTactileOutlinePromptStyle`):** `apps/server/src/services/espresso.ts` applies `TACTILE_SILHOUETTE_DIRECTIVE` and defaults `labels: false` for clean 9:16 vertical raised-line drawings unless the caller explicitly sets `labels: true`.
  - **Strict Input/Modality Caps:** Last `user` message max **`8,000` chars** of text and at most **1 reference image** (`image_url` base64 data URL, magic-byte validated `PNG`/`JPEG`/`WebP` `<= 5 MB`, total JSON body `<= 8 MB`; remote `https://` links are never fetched and return `400`). A request with a reference image **always** returns a **Drawing** (never a Diagram, Chart, or Map; words optional; `labels`/`language`/`photo: true` all supported) — so photographed textbook diagrams, charts, and maps must still be compiled by Gemini 4 into text-only Espresso prompts. `photo: true` is **best-effort for Drawings & Diagrams ONLY** (never Charts or Maps; always null-guard `generated_image`).
- **Gradium Realtime Voice:**
  - **Dual Transport + Zero-Copy REST Proxy:** Exposes short-lived single-use WS tokens (`POST /api/voice/token`) alongside rate-limited (`post-voice`, `90/min`), judge-gated REST proxies in `apps/server/src/routes/voice.ts` + `gradium.ts`: **`POST /api/voice/speak`** (`POST /api/post/speech/tts`, `8 KB` body cap, **zero-copy `decodeText: false`** returning raw 48 kHz 16-bit mono `audio/wav` bytes), **`POST /api/voice/transcribe`** (`POST /api/post/speech/asr`, `5 MB` cap, `audio/wav|ogg|webm|pcm`, returns `{ transcript }`), and **`POST /api/voice/converse`** (`24 KB` cap, Gemini 4 Neon multi-turn voice companion). Client `gradiumClient.ts` executes **`WS -> REST WAV -> HTML5 Audio -> Web Speech`** with automatic `AudioContext.resume()`.
  - **Exact `setup` JSON Placement:** Place `padding_bonus` (`-0.5..-1.5`, mapped dynamically from `0.8x..2.5x` speech rate) and `rewrite_rules` **inside `json_config`** on the TTS `setup` frame (never top-level), and omit top-level `pronunciation_id` unless defined (sending `""` or `null` triggers HTTP `422`).
  - **Concurrency-Leak Guard (`inFlightReqIds <= 2`) & 240s Rotation:** Cap local in-flight IDs to `<= 2`, LRU-cache decoded Tier-2 short spoken labels in memory (`0` WS calls on revisit), stream Tier-3 explanations sentence-by-sentence, and proactively rotate the persistent TTS WS at **`t = 240 s`** (under the `300 s` session cap).
  - **Dynamic `audioContext.sampleRate` STT Negotiation:** Inspect actual `ctx.sampleRate` at runtime and negotiate Gradium's native `pcm_48000` / `pcm_44100` / `pcm_24000` / `pcm_16000` format directly, loading static `apps/web/public/worklets/tactile-friction.js` (`gradium-pcm-capture-processor` only; dead `TactileFrictionProcessor` removed) under strict CSP (`worker-src 'self'; child-src 'self'`).
- **Google DeepMind Gemini 4 (8-Module Triad under `apps/server/src/services/gemini/`):**
  - Wrap all untrusted camera OCR, user transcripts, and Tavily snippets in explicit **`<untrusted_data>`** delimiters (OWASP LLM01/05/06 per `AGENTS.md` Section 4), wrap stable `v1` multimodal inputs in `UserInputStep` (`{ type: 'user_input', content: [...] }`), re-send `system_instruction` and `generation_config` on every `previous_interaction_id` turn, and maintain root **`GEMINI_MODELS.md`** alongside [gemini-live-api-prompting-guide.md](./gemini-live-api-prompting-guide.md) and [API-REFERENCE.md](./API-REFERENCE.md).
- **Tavily (`apps/server/src/services/tavily.ts`):**
  - Routed through **`SafeHttpClient`** (`api.tavily.com` allowlist + private/metadata IP guard) with **`BoundedTtlMap` TTL caching** (`2 min` search / `5 min` Berlin BVG alerts, 64 entries) and `SingleFlight` dedup. Runs **2 parallel targeted `search()` queries** (`search_depth: "fast"`, `chunks_per_source: 3`, `time_range: "year"`, excluding low-signal domains) + optional **`2.0 s`-capped** `extract([topUrl])` with automatic fallback to `search()` chunks; validates every rendered citation URL against `^https://` with `rel="noopener noreferrer"`.

### 8.4 Physically Accurate DIN 32976 + BANA 3-Layer Swell-Paper Physics (`swellPaperCompiler.ts`)
Implemented in `apps/web/src/export/swellPaperCompiler.ts` & `packages/shared/src/braille.ts` with verified PIAF / ZyFuse thermal-fuser physics (complementing the ISO 17351 Marburg-Medium baseline):
1. **DIN 32976 Tactile Reading Braille (`>= 0.5 mm` / `0.6–0.7 mm` raised height vs. ISO 17351's `0.20 mm` pharma-carton spec):** Keeps Marburg-Medium spacing (`2.5 mm` dot / `6.0 mm` cell / `10.0 mm` line, `#000000` pure carbon black), and uses **`r = 0.60 mm` (`1.20 mm` printed pre-swell diameter)** on swell-paper output so lateral microcapsule thermal spread expands cleanly into crisp `~1.4–1.5 mm` tactile dots.
2. **Strict 3 Global Paint Layers & `6.0 mm` White Knockout Math:** Emits swell SVGs in **3 global layers**:
   - **Layer 1 (All Anti-Scorch Fills):** Replaces solid black fills `> 40 mm²` with sparse pure-black `3×3 mm` `patternUnits="userSpaceOnUse"` hatch tiles built from explicit `45°` `<line>` geometry with **zero `patternTransform`**.
   - **Layer 2 (All `6.0 mm` `#FFFFFF` Knockouts):** Under-strokes every primary contour at `6.0 mm` white (`(6.0 - 1.0) / 2 = 2.5 mm` BANA blank clearance per side).
   - **Layer 3 (All `1.0 mm` `#000000` Contours + Landmarks):** Paints primary contours, a **`12 mm` top-right corner tactile orientation notch**, and pure-SVG `<circle>` Braille labels cleanly on top.

### 8.5 Additive Security, Proxy/SSE & Sync Guardrails
- **SVG Sanitizer (`saxes`) Controls:** Prefixes every surviving `id` and internal `#ref` with **`ft_<shortDiagramId>_`** so inline SVGs never collide with `#root` or sibling previews; tags `<defs>`, `<clipPath>`, `<mask>`, `<pattern>`, `<symbol>`, `<marker>`, and `display="none"` as `nonRendered: true` so `svgSemanticizer.ts` / `RBush` skip hidden definitions while keeping `<use>`, `<image>`, `<script>`, `<foreignObject>`, `<style>`, and SMIL strictly stripped per `AGENTS.md` Section 3.
- **SSE Proxy Hygiene & Strict Upload/CSP Checks:** Sets `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, **`X-Accel-Buffering: no`**, and emits `5 s` `: ping\n\n` heartbeats on `/api/explore` SSE streams; validates camera uploads by **JPEG/PNG/WebP magic bytes** (`packages/shared/src/imageMagic.ts`, rejecting SVG disguised as image); includes **`worker-src 'self'; child-src 'self'`** in Hono CSP for static `AudioWorklet` files; enforces explicit `TRUST_PROXY_CIDRS` + `FLY_APP_NAME`-gated `Fly-Client-IP`.
- **Aikido Pre-Commit & CI Hygiene:** `.githooks` (`git config core.hooksPath .githooks`) + `./scripts/check-env.sh --strict` run gitleaks fail-closed with zero `gitleaks:allow` or `.gitleaksignore` suppressions.

### 8.6 Sponsor Compliance Quartet & Demo Readiness Floor
- **Sponsor Compliance Quartet:**
  1. `github.com/marlonka/fingertip` is **PUBLIC** (mandatory for Google DeepMind Gemini & Hackathon submission).
  2. **Gradium** live WS + zero-copy REST WAV TTS/STT verified on `api.gradium.ai`.
  3. **Tavily** parallel `search()` + `2.0 s` `extract()` + Berlin BVG alerts + verified HTTPS citations live with TTL caching.
  4. **Aikido Security** onboarded with **0 vulnerabilities** (`0` `npm audit`, `0` gitleaks, OSV-Scanner + Safe Chain + YAML AST policy green).
- **Verified Demo Floor:** (1) Human Heart tactile trace + `72↔150 BPM` flow + `photo: true` / 3D reveal, (2) Live Tavily chart sonification (`chartLut.ts`), (3) Live Push-to-Talk/Tap-to-Talk Gemini 4 voice companion (`/api/voice/converse` + `/api/explore`), (4) `/lens` live camera viewfinder 1-step `espresso_ref` portrait drawing & Hybrid Picture-to-Braille (`BrailleReaderBar.tsx`), (5) DIN 32976 Swell-Paper `.svg` + `120mm` `.stl` fabrication export, (6) 300-phone `/experience` -> `/stage` constellation hub.

### 8.7 Zero-Rasterizer Geometry Guard, Judge Access Gate & Shipped `security-gates.yml` CI Controls

- **Gemini 4 Zero-Rasterizer Grounding & Geometry Safety (`apps/server/src/services/gemini/livingAid.ts` & `packages/shared/src/chartLut.ts`):**
  - On Espresso drawings and diagrams (`photo: true` supported), grounds `gemini-4-neon` (with `gemini-4-hydrogen` fallback) using the aligned `1024×1024` PNG plus a **`< 15 KB` `[0..1000]` normalized cluster JSON** extracted from the sanitized SVG AST; on charts and maps (where `photo: true` is unsupported), passes **only `< 15 KB` cluster + `<text>` JSON** (never raw `1 MB` SVG XML).
  - Validates LLM-emitted directional open cubic Bézier `flowPaths` against ReDoS-safe linear regex **`FLOW_PATH_REGEX = /^M[\d\s.,-]+C[\d\s.,C-]+$/`** (dropping non-conforming paths), and pre-computes a **256-point `x`-sorted lookup table (LUT)** (`buildSortedChartLut` / `sampleChartLutY` in `packages/shared/src/chartLut.ts`) for continuous line-chart pitch sonification.
  - Keeps `1×–8×` lossless pinch-to-zoom edge-rail corridors physically invariant via `edgeRailSvgUnits = EDGE_RAIL_HALF_WIDTH_MM * pxPerMm * (activeViewBoxW / svgRect.width)` alongside `svgEl.getScreenCTM()!.inverse()`.
- **`saxes` CSS Cascade, `<marker>` Policy, Production-CSP Peel & Judge Unlock Gate (`svgSanitizer.ts`, `app.ts`, `rateLimit.ts`):**
  - `svgSanitizer.ts` inlines safe presentation properties from `<style>` blocks in strict CSS cascade specificity order (`inline > #id > .class > tag > xml-attr`) before stripping `<style>`, and permits internal `#id`-only `<marker>` references solely when `allowInternalMarkers` is explicitly enabled.
  - `photo: true` peel opacity stays 100% compliant with both `AGENTS.md` Section 3 (strictly stripping `<image>` from untrusted SVGs) and `style-src 'self'` CSP by rendering the aligned server-hosted photo (`/api/artifacts/:id/photo` from SQLite BLOB `photos`) as a trusted sibling `<img>`/`<canvas>` layer driven via CSSOM/Tailwind classes.
  - Derives rate-limit client IPs strictly from `Fly-Client-IP` **only when `FLY_APP_NAME` is set** (never spoofable on Cloud Run) or right-to-left `X-Forwarded-For` stripping trusted `TRUST_PROXY_CIDRS` hops. Keeps `/commons` and `/feel/:id` open at zero Espresso credit cost, while protecting billable generation and voice endpoints with the **1-tap Judge Unlock Passcode modal** exchanging `JUDGE_PASSCODE` via `crypto.timingSafeEqual` for an `HttpOnly; SameSite=Strict` (`; Secure` in production) cookie (`ft_judge`).
- **Shipped `.github/workflows/security-gates.yml` CI Controls (DONE):**
  1. **Workspace Lockfile Rule — Shipped & Active (`security-gates.yml` L250–281):** `is_declared_workspace` accepts npm workspace packages (`packages/shared`, `apps/server`, `apps/web`) covered by the single root `package-lock.json` while failing closed on any undeclared `package.json` or Python manifest missing a lockfile, then runs OSV-Scanner `v2.7.1` recursively.
  2. **Release Job Permission Allowlist — Shipped & Active (`security-gates.yml` L64–74):** The YAML AST policy enforces `read`/`none` everywhere across `.github/workflows/*.yml` and explicitly allowlists solely `.github/workflows/build-apk.yml`'s isolated `publish-release` job for `contents: write`.
