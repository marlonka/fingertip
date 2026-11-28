# Fingertip — Senior-Engineer Technical Architecture & Exact Package Specification

*Every runtime API, npm peer-dependency range, security advisory, and GitHub Action commit SHA verified live on **November 28, 2026**. Fully aligned with committed **F13 Brand CI** ([f13-brand-ci-presentation.md](./f13-brand-ci-presentation.md) & [f13-website-design.md](./f13-website-design.md)), [MASTER-BUILD-BLUEPRINT.md](./MASTER-BUILD-BLUEPRINT.md), **Capacitor 8** Android `.apk` / iOS CoreHaptics, **Core 5** partners, and **Aikido Security 0-Vulnerability** target.*

---

## 1. Reconciled Staff-Engineer Architecture Decisions

1. **Unified Runtime & Zero-C++ Persistence (`Node 26.13.1` Active LTS + Built-in `node:sqlite`):**
   - Pin **`26.13.1`** ("Lithium", Active LTS) across local dev, `.nvmrc`, GitHub Actions (`node-version-file: '.nvmrc'`), and `Dockerfile` (`node:26.13-alpine@sha256:<digest>`), with root `"engines": { "node": ">=24.0.0 <27.0.0", "npm": ">=11.0.0" }`.
   - Use built-in unflagged **`node:sqlite`** (`const SqliteDb = sqlite.Database ?? sqlite.DatabaseSync` to avoid Node 26 `DEP0210` while staying Node 24-safe), WAL mode, 100% parameterized prepared statements, `PRAGMA wal_checkpoint(TRUNCATE)` on `SIGTERM`, and disk BLOB separation (`/data/photos/<sha256>.png`). Eliminates Windows `node-gyp` C++ build failures and shrinks Aikido SCA surface.
2. **Clean Native `npm workspaces` Monorepo (Zero Tooling Bloat):**
   - Three workspaces (`packages/shared`, `apps/server`, `apps/web`) under **one root `package-lock.json`** (never nested lockfiles — mandatory for accurate Aikido SCA with zero lockfile drift). Beats Turborepo/Nx/pnpm here: zero extra Rust/Go binaries, zero Corepack friction on Windows `npm 11`, `<2s` incremental TypeScript project-reference compiles (`tsc -b`).
3. **Critical Live-Registry Compiler & Linter Pins (Verified Nov 28, 2026):**
   - **`typescript@^5.9.3`** *(avoids `typescript@7.0.2` Go `tsgo` violating `typescript-eslint@8.74` `<6.1.0` and avoids TS 6.0 migration edge cases)*.
   - **`eslint@^9.39.5` + `@eslint/js@^9.39.5`** *(avoids ESLint 10 breaking `eslint-plugin-jsx-a11y@6.10.2` — guarantees zero `--legacy-peer-deps` hacks)*.
   - **`vite@^8.4.0` + `@vitejs/plugin-react@^6.3.0`** *(Rolldown + Oxc unified bundler natively supported by `vitest@^5.1.2` and `@tailwindcss/vite@^4.3.5`; use `build.rolldownOptions` / automatic code splitting rather than removed object-form `rollupOptions.output.manualChunks`)*.
   - Strict `tsconfig.base.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`, `verbatimModuleSyntax: true`, `isolatedModules: true`, `useUnknownInCatchVariables: true` *(pragmatically omits `exactOptionalPropertyTypes` to avoid React 19 / Capacitor / Hono optional-prop churn across parallel agents)*.
4. **HTTP + SSE + WebSocket Framework — Hono 4 (4 Packages, 0 Transitive Deps):**
   - **`hono@^4.13.23` + `@hono/node-server@^2.1.11` + `@hono/zod-validator@^0.9.1` + `ws@^8.23.1`** (vs. ~65–85 transitive packages for Fastify/Express).
   - Built-in `streamSSE`, built-in `upgradeWebSocket` (never deprecated `@hono/node-ws`), `secureHeaders`, `cors`, `bodyLimit`, and zero-socket `app.request()` Vitest integration testing. Pinning `@hono/node-server >= 2.1.11` includes the `2.1.3`/`2.1.6` WS memory-leak and Origin bypass patches.
5. **0-CVE Server SVG Sanitizer — `saxes@^6.0.0` (Zero `jsdom` Bloat):**
   - Streaming W3C XML allowlist re-serializer (**2 packages total**, 0 CVEs, `<5ms`, ~1MB RAM — eliminates `isomorphic-dompurify`/`jsdom`'s 45+ transitive packages and rejects unsafe `linkedom`/`happy-dom` mXSS shims).
   - **6-Layer Hard Caps:** `<= 1.5 MB` input, `<= 5,000` elements, `<= 32` nesting depth, `<= 32` attrs/element, `<= 100,000` path-attr chars, closed 21-element SVG allowlist, strict XML entity re-escaping, zero `<!DOCTYPE>`/`<!ENTITY>`/`<script>`/`<foreignObject>`/`<iframe>`/`<use>`/`<animate>`/`<set>`/`on*`/external URIs *(Stage-0 `--smoke` inlines safe `<style>` rules if Espresso emits them, then strips `<style>`)*. Paired with client `DOMParser('image/svg+xml')` allowlist node-cloner (zero `dangerouslySetInnerHTML`).
6. **Minimal Zero-CVE Partner Clients:**
   - Official **`@google/genai@^3.6.1`** for the **Gemini 4 Triad** (`gemini-decision-1` `v1beta`, `gemini-4-neon` + `gemini-4-hydrogen` `v1`, plus conversational intent helpers `extractDrawableSubject` / `isExplicitTactileFeelIntent` and `VOICE_AGENT_TOOLS` with `labels: false` default).
   - **Native Node `fetch` + `AbortSignal.timeout()`** (`apps/server/src/lib/httpClient.ts`, `redirect: 'error'`, hardcoded host allowlist) for **F13 Espresso** (`ESPRESSO_BASE_URL`, blind-first `TACTILE_SILHOUETTE_DIRECTIVE` / `applyTactileOutlinePromptStyle` defaulting `labels: false`, text prompts `<= 8,000` chars and optional single base64 `image_url` reference image `PNG`/`JPEG`/`WebP` `<= 5 MB`, JSON body `<= 8 MB`, never forwarding remote URLs), **Tavily**, and **Gradium** (`POST /api/voice/token` WS token broker + server-side REST proxies `POST /api/voice/speak` [WAV TTS, `8 KB` cap] and `POST /api/voice/transcribe` [STT `audio/wav|ogg|webm|pcm`, `5 MB` cap]) — eliminating `openai`, `@tavily/core`, `axios`, and `dotenv` (use Node's built-in `--env-file-if-exists=.env` in dev).
7. **1:1 F13 Brand CI Frontend & Capacitor 8 Mobile (`<= 110 KiB` Critical-Path JS, `<1.0s` TTI):**
   - Pure CSS-first Tailwind v4 (`@tailwindcss/vite`) mapped 1:1 to `packages/shared/src/brandTokens.ts` (`F13_BRAND_SEED`): **locked to `f13-signature` pure `#FFFFFF` light paper (`color-scheme: light`) across all app routes** (multi-theme dark switchers and OLED Screen Curtain toggle removed in `c50c8f2`; `/stage` remains localized `#222222` projector mode), **H5** brand mark (`FingertipMark`, `favicon.svg`, Android adaptive launcher), `border-radius: 0px`, `0.5px #8C8C8C` collapsed hairlines, `box-shadow: none`, **zero animation libraries**, **zero emojis**, **zero exclamation marks**, **zero monospace**, self-hosted Latin `Inter` 400/500 WOFF2 (`~44KB`) + drop-in `Saans` slots (zero Google Fonts CDN -> offline APK + `font-src 'self'` CSP + GDPR clean). Primary `/` renders a slim `44px` header (`H5` mark + `Menu` drawer with `Always-on microphone: On/Off`), `>88%` (~95%) full-viewport `TactileSvgCanvas` (`fillHeight`, `showControls={false}`, zero bottom speech button), and a razor-thin `4px` always-on voice status hairline (`data-voice-agent-indicator="true"`); `MainActivity.kt` sets pure white system bars + `systemBars | displayCutout | ime` insets tuned for Pixel 11 Pro.
   - **Strict Hot-Path vs. Cold-Path Split (Silent Paper + Max-Power 2-Tier Outer-Line Haptics + `256×256` Raised-Ink Field):** Imperative `TactileSessionController` runs `60–120Hz` touch with **zero React re-renders**: `TactileEdgeIndex` (`svgPath2dExtractor.ts`, 4 outer / 20 explicit outer / 8 inner contours) + `simplifySvgForTactileDisplay` / `autoFrameSvgViewBox` (`svgDomUtils.ts`) + `256×256` true-ink `TactileField` (`tactileField.ts` via `SvgSemanticizer`, handling multi-element gaps, shared-`pathId` disambiguation, 0-ID live Espresso SVGs, and `setIsolatedRegion` Single-Part Stencil) drive **silent open space** (zero hot-path pink-noise friction or Fourier drone), max-power 2-tier outer/inner edge haptics (`TactileHapticsPlugin.kt` `USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255 outer wall & `36ms` @ 255 / `3.6mm` glide vs. `26ms` @ 165–195 inner + `16px` stitched ridge haptics), resonant edge audio (`playOuterEdgeContact` [boosted gains] / `playOuterRidgePulse` / `playInnerEdgeTap`), Desmos-style Y-pitch (`220–660 Hz`) / X-pan raised-wire trace (`updateRidgeTrace` + shoulder roll-off + `120ms` idle silence), raised-cutout step cues (`playStepTransition`), living specials (Karplus-Strong strings, chart LUT pitch + ruler ticks, hazards, heartbeat), raycast shadows, and `WonderLog`. Zustand (`getState()`) receives only discrete region-entry and phase transitions.
   - Pure-TS **`braille.ts`** (DIN 32976 / ISO 17351 Marburg-Medium: `1.5mm` dot / `r=0.60mm` pre-swell, `2.5mm` pitch, `6.0mm` cell, `10.0mm` line, `#000000` locked) and **`fourier.ts`** (radix-2 FFT) live in `packages/shared/src/` for zero-DOM Vitest verification.
8. **Cross-Cutting Production Contracts:**
   - **Probes:** `GET /healthz` (zero-I/O) + `GET /readyz` (SQLite `SELECT 1` + drain + queue telemetry).
   - **Stage Auth:** Env `STAGE_HOST_SECRET`, sent strictly in first WS `{ type: 'auth', token }` frame within `3s` (never in URL query string), verified via `crypto.timingSafeEqual(sha256(provided), sha256(expected))`.
   - **Berlin Venue-NAT Rate Limiting & Body Caps:** 300 auditorium phones share 1–2 venue NAT IPs -> `400/min` burst on `GET` & WS upgrades + global `500`-socket cap; strict per-IP limits (`12–25/min`) and judge-unlock auth strictly on billable `POST` routes (including `POST /api/voice/token`, `POST /api/voice/speak` [`8 KB` body cap], and `POST /api/voice/transcribe` [`5 MB` cap for `audio/wav|ogg|webm|pcm`]) backed by `singleFlight` dedup (hashing prompt + flags + optional reference image bytes) + serialized `>= 600ms` Espresso queue. Enforce Hono `bodyLimit` at `8 MB` strictly on image-bearing routes (matching Espresso's `413` `8 MB` body cap for `<= 5 MB` base64 PNG/JPEG/WebP reference images) with tighter caps on text-only routes, plus server-side magic-byte validation rejecting SVG uploads and remote `https://` image links.
   - **RFC 9457 Errors & Graceful Shutdown:** Structured `application/problem+json` errors (zero stack traces or SQL leaks in `NODE_ENV=production`); `SIGTERM`/`SIGINT` drains HTTP/WS (`1001 Going Away`), checkpoints SQLite WAL, flushes Pino, exits cleanly.

---

## 2. Exact Package Manifest (18 Production Packages Across Entire Monorepo)

| Workspace | Package | Pin | Direct Deps | Role & Justification |
| --- | --- | --- | :---: | --- |
| **`packages/shared`** *(1 prod)* | `zod` | `^4.6.7` | 0 | Canonical REST/WS/partner schemas & input clamping |
| **`apps/server`** *(7 prod)* | `hono` | `^4.13.23` | 0 | Router, `streamSSE`, `secureHeaders`, `cors`, `bodyLimit`, `app.request()` |
| `apps/server` | `@hono/node-server` | `^2.1.11` | 0 | Node HTTP adapter, `serveStatic`, built-in `upgradeWebSocket` (CVE-patched) |
| `apps/server` | `@hono/zod-validator` | `^0.9.1` | 0 | Zero-dep Standard Schema Zod v4 validator middleware |
| `apps/server` | `ws` | `^8.23.1` | 0 | 300-phone `/ws/experience` + `/ws/stage` + optional Gradium WS relay |
| `apps/server` | `@google/genai` | `^3.6.1` | 4 | Official Google DeepMind Gemini 4 SDK (`Interactions` + `Decisions`) |
| `apps/server` | `saxes` | `^6.0.0` | 1 | Strict W3C XML streaming parser for 0-CVE SVG allowlist re-serializer |
| `apps/server` | `pino` | `^10.4.0` | 11 | Structured JSON logging with strict secret `redact` paths |
| **`apps/web`** *(10 prod)* | `react`, `react-dom` | `^19.3.1` | 0 | UI runtime (`vendor-react` ~56KB gz) |
| `apps/web` | `wouter` | `^3.13.0` | 2 | ~2.2KB router + `@capacitor/app` deep-link navigation (vs. ~30KB `react-router`) |
| `apps/web` | `zustand` | `^5.1.0` | 0 | ~1.2KB cold UI store callable via `getState()` from 120Hz Hot-Path engine |
| `apps/web` | `rbush` | `^4.0.1` | 1 | `<8ms` R-tree bulk-indexing of 4,000 SVG segments; `<0.15ms` hit-testing |
| `apps/web` | `uqr` | `^0.1.3` | 0 | ~2.5KB sharp `0px` SVG/Canvas QR codes for `/download`, `/stage`, Wonder Reel |
| `apps/web` | `three` | `^0.187.0` | 0 | **Strictly `React.lazy()` ONLY** (`SVGLoader` Swiss plaster 3D relief + `STLExporter`) |
| `apps/web` | `@capacitor/core` | `^8.6.3` | 0 | Native Android (API 36) / iOS (SPM) bridge (`TactileHapticsPlugin` Kotlin/Swift) |
| `apps/web` | `@capacitor/camera` | `^8.2.7` | 0 | Native 1024px JPEG capture on Android/iOS APK |
| `apps/web` | `@capacitor/app` | `^8.1.2` | 0 | Native `/feel/:id` deep links & Android back-button handling |
| **Root `devDependencies`** | `typescript` | `^5.9.3` | 0 | Strict compiler compatible with `typescript-eslint@8.74` (`<6.1.0`) |
| Root `devDeps` | `@types/node`, `@types/ws` | `^26.6.11`, `^8.18.2` | 0 | Node 26 `node:sqlite` + Fetch + `ws` typings |
| Root `devDeps` | `tsx`, `concurrently`, `pino-pretty` | `^4.23.15`, `^10.0.7`, `^13.x` | — | Windows-safe dev watch & readable local logs (stripped in Docker runtime) |
| Root `devDeps` | `eslint`, `@eslint/js` | `^9.39.5` | — | Flat config linter compatible with `eslint-plugin-jsx-a11y@6.10.2` |
| Root `devDeps` | `typescript-eslint`, `eslint-plugin-security`, `eslint-plugin-jsx-a11y`, `eslint-plugin-react-hooks`, `globals` | `^8.74.0`, `^4.2.1`, `^6.10.2`, `^7.1.1`, `^17.14.0` | — | Type-checked SAST + blind-first WCAG JSX + React 19 hook rules |
| Root `devDeps` | `vitest`, `@vitest/coverage-v8` | `^5.1.2` | — | Unit, 18+ SVG XSS fuzz, Zod fuzz & `app.request()` integration suite |
| Root `devDeps` | `@playwright/test`, `@axe-core/playwright` | `^1.65.1`, `^4.14.1` | — | Headless Chromium E2E + F13 `0px` visual check + automated WCAG 2.2 gate |
| **`apps/web` `devDeps`** | `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `@types/{react,react-dom,rbush,three}`, `@capacitor/{cli,android,ios}` | `^8.4.0`, `^6.3.0`, `^4.3.5`, `^19.3.x`/`^4.0.0`/`^0.187.0`, `^8.6.3` | — | Vite 8 Rolldown/Oxc bundler, CSS-first Tailwind v4, Capacitor 8 build tooling (Android API 36 + iOS SPM) |

> [!NOTE]
> **Explicitly Banned (Zero Bloat / Zero CVE Debt):** `express`, `fastify`, `better-sqlite3`, `@libsql/client`, `openai`, `@tavily/core`, `isomorphic-dompurify`, `jsdom`, `linkedom`, `happy-dom`, `fast-xml-parser`, `@hono/node-ws`, `axios`, `dotenv`, `react-router`, `framer-motion`, `gsap`, `lucide-react`, `@radix-ui/*`, `@mui/*`, `tone`, `@ffmpeg/ffmpeg`, `@turf/*`, Cordova plugins, external Google Fonts CDN.

**Root `package.json` Scripts:**
`dev` (`concurrently` server + web), `dev:server`, `dev:web`, `build` (shared -> server -> web), `typecheck` (`tsc -b`), `lint` (`eslint . --max-warnings=0`), `test` (`vitest run`), `test:security` (SVG sanitizer + Zod fuzz + route security suite), `test:e2e` (`playwright test`), `audit:deps` (`npm audit --audit-level=moderate --omit=dev && npm audit --audit-level=high`), `cap:sync`, and `verify` (`typecheck && lint && test && build && audit:deps`).

---

## 3. Canonical Directory Tree & Runtime Boundary Diagram

```text
fingertip/                                  # Native npm workspaces + single root package-lock.json
├── .nvmrc                                  # 26.13.1
├── Dockerfile · .dockerignore · fly.toml   # Multi-stage node:26.13-alpine (non-root USER node)
├── eslint.config.mjs · tsconfig.base.json · tsconfig.json · vitest.config.ts · playwright.config.ts
├── .github/workflows/{ci,build-apk,build-ios}.yml   # 40-char SHA-pinned + minimal permissions:
├── packages/shared/                        # @fingertip/shared (ONLY prod dep: zod)
│   ├── src/{types,schemas,brandTokens,braille,fourier}.ts
│   └── __tests__/{schemas,brailleAndFourier}.test.ts
├── apps/server/                            # @fingertip/server (Hono 4 + node:sqlite + saxes)
│   ├── src/
│   │   ├── index.ts · config.ts            # Hono bootstrap, CORS allowlist, CSP, /healthz, /readyz, SIGTERM drain
│   │   ├── lib/{logger,httpClient,errors,singleFlight,espressoQueue}.ts
│   │   ├── middleware/{rateLimit,ogMeta}.ts
│   │   ├── security/svgSanitizer.ts        # saxes 6-layer strict XML allowlist re-serializer
│   │   ├── db/{sqlite,artifactStore}.ts    # node:sqlite WAL + /data/photos/<sha256>.png + 12 Commons seeds
│   │   ├── services/{espresso,gemini,tavily,gradium}.ts  # espresso.ts: text + base64 image_url ref image via ESPRESSO_BASE_URL
│   │   ├── routes/{explore,lens,maps,voice,artifacts,commons}.ts
│   │   └── ws/experienceHub.ts             # 300-phone N->1 (12Hz in -> 30Hz stage out) + timingSafeEqual
│   └── __tests__/{svgSanitizer,routes,decisionGate}.test.ts
├── apps/web/                               # @fingertip/web (Vite 8 + React 19 + Tailwind v4 + Capacitor 8)
│   ├── public/{favicon.svg,fonts,worklets,plates}/  # H5 favicon, self-hosted Inter/Saans WOFF2, static AudioWorklet JS, 12 offline plates (incl. 9:16 human-heart & acoustic-guitar)
│   ├── capacitor.config.ts · android/ · ios/ # MainActivity.kt (white bars + insets) + H5 ic_launcher + TactileHapticsPlugin.{kt,swift} (2-tier LRA)
│   └── src/
│       ├── styles/f13.css                  # @theme inline locked to f13-signature #FFFFFF light paper (0px radius, 400/500 wt)
│       ├── platform/{apiClient,cameraBridge}.ts
│       ├── state/{plateStore,a11yStore,voiceStore}.ts   # Cold UI Zustand stores
│       ├── engine/                         # HOT PATH (60–120Hz imperative TS — ZERO React re-renders)
│       │   ├── TactileSessionController.ts · svgSemanticizer.ts · tactileField.ts · svgPath2dExtractor.ts · svgDomUtils.ts
│       │   ├── tactileAudio.ts · hapticScheduler.ts · nativeHaptics.ts · nativeHapticsTypes.ts · nativeHapticsWeb.ts
│       │   ├── fourierTimbre.ts · orientationAids.ts · gradiumClient.ts · raycastShadow.ts · ThreeReliefCanvas.tsx (React.lazy)
│       ├── export/{swellPaperCompiler,stlExporter,replayExporter}.ts
│       ├── components/{F13Icons,AppShell,TactileSvgCanvas,AccessibilityDrawer,ShareFabricateModal}.tsx
│       ├── pages/{ExplorePage,LensPage,MapsPage,CommonsPage,FeelPostcardPage,ExperiencePhonePage,ExperienceStagePage,DownloadApkPage}.tsx
│       └── __tests__/{tactileField,blindOrientation}.test.ts
├── scripts/seedPlates.ts                   # Stage-0 smoke + pre-bake 12 Commons & stage plates
└── tests/e2e/smoke.spec.ts                 # Playwright + @axe-core/playwright + F13 0px / light-lock / voice-first assertions
```

```mermaid
flowchart LR
    U["Touch / Voice / Camera"] --> HP["HOT PATH (120Hz Imperative TS)\nPointer -> TactileEdgeIndex + 256x256 TactileField\n-> Silent Paper + 2-Tier Outer/Inner & Y-Pitch Trace\n-> Pixel 11 Pro LRA <=15Hz -> Raycast/3D/WonderLog"]
    HP -->|"Discrete region & phase events ONLY"| CP["COLD PATH\nZustand -> React 19 Voice-First F13 UI + ARIA Mirror"]
    U --> CAP["Capacitor 8 Native Bridge\nAndroid Max-Power 2-Tier LRA (USAGE_ACCESSIBILITY) & Insets\nCamera + Deep Links"]
    CP <-->|"HTTPS / SSE / WS (Strict Origin)"| SRV["Hono 4 Server Proxy (Zero Client Keys)\nsaxes SVG Sanitizer + Zod + Venue-NAT Limiter\nGradium WS Token + REST /speak & /transcribe"]
    SRV --> DB["node:sqlite WAL + /data/photos\nSingle-Flight Cache + >=600ms Espresso Queue"]
    SRV --> AI["Core 5 Partners\nGemini 4 Triad · F13 Espresso · Gradium · Tavily"]
    SRV --> WS["/ws/experience (300-Phone N->1)\n-> /ws/stage (timingSafeEqual Auth)"]
```

---

## 4. Aikido 0-Vulnerability Hardening Matrix (All 6 Scan Categories)

See also [../SECURITY.md](../SECURITY.md).

| Aikido Category | Enforced Controls (0-Vulnerability Target) |
| --- | --- |
| **1. SCA (Deps & Licenses)** | 18 minimal prod packages total, single root `package-lock.json`, strict `npm ci`, zero native C++ addons, zero `jsdom`/`axios`/`lodash`, root `"overrides"` escape hatch for transitive CVEs, permissive licenses only (MIT/Apache-2.0/ISC/BSD), CI gate `npm audit --audit-level=moderate --omit=dev && npm audit --audit-level=high`. |
| **2. SAST (Opengrep + ESLint 9)** | `eslint.config.mjs` elevates `eslint-plugin-security@4.2.1` rules (`detect-eval-with-expression`, `detect-child-process`, `detect-non-literal-fs-filename`, `detect-non-literal-regexp`, `detect-non-literal-require`, `detect-possible-timing-attacks`, `detect-pseudo-random-bytes`, `detect-unsafe-regex`, `detect-buffer-noassert`, plus `detect-object-injection` in server/shared) to `error`. Custom rules ban `dangerouslySetInnerHTML`, `.innerHTML`/`.outerHTML`/`insertAdjacentHTML`/`document.write`, `eval`/`new Function`, `child_process` in `apps/*` & `packages/*`, and `Math.random()` in server/shared (`node:crypto` only). Parameterized `node:sqlite`, canonicalized `path.resolve` prefix checks, `timingSafeEqual(sha256, sha256)`, linear regexes, `pino` redaction (`req.headers.authorization`, `req.headers.cookie`, `*.apiKey`, `*.token`, `*.secret`, `body.imageBase64`, `*.image_url`), strict CSP (`default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`), strict CORS allowlist (`APP_ORIGIN`, `https://localhost`, `capacitor://localhost`). |
| **3. Secrets Detection** | Zero keys in code, tests, fixtures, APK, or Vite client bundles (**ONLY `VITE_API_BASE_URL` permitted in `VITE_*`**). `.env.example` uses safe non-matching `replace_with_your_*` placeholders; `.gitignore` excludes `.env*`, `*.jks`, `*.keystore`, `*.p12`, `*.pem`, `*.p8`, `*.apk`, `*.sqlite*`, `android/local.properties`, `android/app/build/`. CI fails if any server key name leaks into `apps/web/dist`. |
| **4. GitHub Actions CI/CD** | Top-level `permissions: { contents: read }` on EVERY workflow; `contents: write` scoped strictly to the isolated `publish-release` job in `build-apk.yml`. **Zero third-party release action** (uses preinstalled `gh release` CLI). All external actions pinned to live-verified 40-char commit SHAs (`actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`, `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`, `actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880 # v6.3.0`, `gradle/actions/setup-gradle@8da46b539cd8fe6ab27ca75128919a18d757604c # v6.4.1`, `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2`). `persist-credentials: false`, `env:`-bound variables (zero `${{ github.event.* }}` shell interpolation), `timeout-minutes` & `concurrency` on every job. |
| **5. Container / Dockerfile** | Multi-stage `node:26.13-alpine@sha256:<digest>` + `apk upgrade --no-cache`, runtime stage strips all devDeps (`npm ci --omit=dev --ignore-scripts`), non-root `USER node`, `NODE_ENV=production`, zero-`curl` native Node `HEALTHCHECK` on `/healthz`, strict `.dockerignore` excluding `.env*`, `.git`, `android/`, `ios/`, `tests/`, `docs/`, `*.apk`, `*.sqlite*`. |
| **6. Android / Mobile** | `AndroidManifest.xml`: `usesCleartextTraffic="false"`, `allowBackup="false"`, `fullBackupContent="false"`, HTTPS-only `network_security_config.xml`, ONLY `MainActivity` exported, never hardcoded `debuggable="true"`. `MainActivity.kt` `onPermissionRequest` validates `request.origin == "https://localhost"` and filters ONLY audio/video capture, enforces pure white `#FFFFFF` system bars + dark icons + `systemBars \| displayCutout \| ime` insets tuned for Pixel 11 Pro. `capacitor.config.ts`: `androidScheme: 'https'`, `webContentsDebuggingEnabled: false` in release, `allowNavigation: []`. Clamped Kotlin/Swift bridge inputs (`[0, 1]`, `1..250ms`, `TactileEdgeTier = 'outer' \| 'inner'`, `edgeHit`/`boundaryTick`). Capacitor 8 Android API 36 target (`AGP 8.13+` / `Gradle 8.14.3` / `JDK 21`), verified `distributionSha256Sum` in `gradle-wrapper.properties`, and `google()` + `mavenCentral()` only. |

---

## 5. Testing Pyramid & Exact CI Workflows

### Automated Verification Pyramid
1. **Vitest `5.1.2` Unit + Security Fuzz Suite (~10s, zero open sockets):**
   - `apps/server/__tests__/svgSanitizer.test.ts` — 18+ adversarial XSS/XXE/DoS payloads (`<script>`, `<foreignObject>`, `<iframe>/<object>/<embed>`, `<use href="data:...">`, `<use xlink:href="https://...">`, `onload=`/`onerror=`/`onfocus=`, `<animate>`/`<set>`, CSS `url(javascript:...)`/`@import`, `<!DOCTYPE ... <!ENTITY`, CDATA smuggling, `>1.5MB` / `>5,000`-node / `>32`-depth bombs) + golden valid F13 Espresso SVG pass-through.
   - `packages/shared/__tests__/schemas.test.ts` — Zod path-traversal (`../`, `%2e%2e`, null bytes), SQLi, prompt/dedication clamping (`<= 8,000` chars), reference-image magic-byte (`PNG`/`JPEG`/`WebP`) & `<= 5 MB` / `<= 8 MB` body cap (rejecting SVG uploads, remote `https://` links, and >1 image), `/ws/experience` frame fuzzing.
   - `packages/shared/__tests__/brailleAndFourier.test.ts` — DIN 32976 / ISO 17351 Marburg-Medium geometry (`1.5mm` / `r=0.60mm` pre-swell dot, `2.5mm` pitch, `6.0mm` cell, `10.0mm` line, `#000000` ink, EN+DE `ä/ö/ü/ß`) & radix-2 FFT harmonic accuracy / Parseval invariance / `<15ms` budget.
   - `apps/server/__tests__/routes.test.ts` & `decisionGate.test.ts` — In-memory Hono `app.request()` integration tests on `:memory:` `node:sqlite` verifying CSP/CORS headers, Venue-NAT rate limits (`429`), Gradium REST `/api/voice/speak` & `/api/voice/transcribe` validation/caps/auth, Espresso `422` auto-rewrite, single-flight queue, base64 `image_url` reference-image forwarding (and Drawing-only routing invariant so diagrams/charts/maps stay text-only), `/feel/:id` SSR OG HTML-escaping & anti-spoiler invariant, conversational intent helpers (`extractDrawableSubject` / `isExplicitTactileFeelIntent`), and `STAGE_HOST_SECRET` `timingSafeEqual` rejection.
   - `apps/web/src/__tests__/tactileField.test.ts` & `blindOrientation.test.ts` — Deterministic pure-JS `256×256` `TactileField` invariants (Brandenburg Gate 6 raised columns + 5 silent gaps + silent sky, Marlon's real Espresso 8-region `human-heart` [`-189 -332 387 561`] & 6-region `acoustic-guitar` shared-`pathId` disambiguation & 2-tier `isMajorWall`, synthetic 0-ID live Espresso SVGs, monotonic `ridgeProximity` shoulder taper, Single-Part Stencil `setIsolatedRegion` + restore, non-rendered/background skip) and clock-face / bezel orientation math.
2. **Playwright `@playwright/test@1.65.1` + `@axe-core/playwright@4.14.1` E2E Smoke (~45s):**
   - Headless Chromium against built `apps/server` + `apps/web/dist` + seeded Commons plates across `/`, `/feel/human-heart`, `/commons`, `/experience`, `/stage`, `/download`.
   - Asserts 0 `console.error` / `pageerror`, F13 visual invariants (`borderRadius === '0px'`, `boxShadow === 'none'`, `colorScheme === 'light'`, zero emojis, pure `f13-signature` `#FFFFFF` light-paper lock even under OS dark mode), always-on hands-free voice-first `/` invariants (slim `44–52px` header with `H5` mark + `Menu >= 48×44`, `Always-on microphone: On` toggle in `Menu`, zero `Workspace tabs` nav / `[data-ft-narration-strip]` / `[data-voice-agent-bar]`, `>88%` viewport `[data-ft-plate-stage]`, `<= 8px` `[data-voice-agent-indicator]` `4px` status hairline, `shapeCount > 0` & `textCount === 0` simplified SVG, 0 theme radios & 0 screen curtain button in `Voice settings`), `/feel/human-heart` Register B 4-dot tray + unclipped Region list + `ArrowRight` stepping, critical JS `<= 110 KiB` gz, and `@axe-core/playwright` (`wcag2a`/`wcag2aa`/`wcag21aa`/`wcag22aa` -> 0 critical/serious violations).

### Shipped Workflows (`.github/workflows/`)
- **`ci.yml`** (`push`/`pull_request`, ~90s): `verify` job (`typecheck` -> `lint` -> `test` -> `build` -> bundle secret grep -> `audit:deps`) + `e2e` job (Playwright Chromium + `axe-core`, uploads report only on failure).
- **`build-apk.yml`** (`push` on web/shared/android paths + `workflow_dispatch`, ~2.5–4m warm): `build-android` job (Node `26.13.1`, Temurin JDK `21`, Gradle cache, builds web with `vars.API_BASE_URL`, `npx cap sync android`, decodes optional `secrets.ANDROID_KEYSTORE_BASE64` into `$RUNNER_TEMP` with `chmod 600` + `trap` cleanup, outputs `fingertip.apk` + `.sha256`) -> isolated `publish-release` job (`permissions: { contents: write }`) updating rolling `apk-latest` via `gh release`.
- **`build-ios.yml`** (`workflow_dispatch` manual trigger on `macos-latest`): compiles unsigned simulator build to verify `TactileHapticsPlugin.swift` or archives/uploads to TestFlight when `APP_STORE_CONNECT_API_KEY_P8` is configured.

---

## 6. Production Multi-Stage `Dockerfile` & Google Cloud Run Deployment (Primary) + Fly.io Fallback

- **Primary Deploy Target — Google Cloud Run (`europe-west3` Frankfurt, project `<redacted-gcp-project>`, ~15ms Berlin RTT):**
  - Builds our existing SHA-256 pinned multi-stage `node:26.13-alpine` `Dockerfile` directly in **Cloud Build** (`gcloud run deploy fingertip --source . --region=europe-west3 --project=<redacted-gcp-project>`).
  - **Mandatory single-warm-instance stateful invariants** (so all 300 auditorium `/ws/experience` phones + `/ws/stage` host share one in-memory `ExperienceHub` and one local `node:sqlite` instance with zero cold starts):
    - `--min-instances=1` and `--max-instances=1`
    - `--no-cpu-throttling` (CPU always allocated for 30Hz WS constellation ticks & SSE heartbeats)
    - `--concurrency=600` (handles 300 audience WS connections + HTTP traffic on 1 container)
    - `--timeout=360` (accommodates F13 Espresso `300s` vector renders + SSE streaming)
    - `--cpu=2 --memory=1Gi`, `DB_PATH=/tmp/fingertip.sqlite` (writable RAM-backed ephemeral FS; 12 seeded Commons plates auto-hydrate on boot from `apps/web/dist/plates/`; **never** mount SQLite WAL files on GCS FUSE).
    - `APP_ORIGIN` set to the live `https://*.run.app` origin; `TRUST_PROXY_CIDRS` includes `169.254.0.0/16` + RFC1918/ULA for Google Front End `X-Forwarded-For` parsing.
    - All partner secrets (`ESPRESSO_BASE_URL`, `ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, `STAGE_HOST_SECRET`, optional `JUDGE_PASSCODE`) injected strictly server-side via Cloud Run environment/Secret Manager (never in client bundle or APK).
    - Update GitHub Actions repo variable `API_BASE_URL` to the live Cloud Run HTTPS URL before re-running `.github/workflows/build-apk.yml` so `fingertip.apk` talks to Cloud Run directly.
  - **Note on temporary hackathon GCP account (`<redacted-gcp-project>`):** Expires after Sunday Nov 29; keep `fly.toml` ready as our post-hackathon permanent NVMe host.
- **Secondary / Post-Hackathon Target — Fly.io (`fra` Frankfurt, `fly.toml`):** Single-instance microVM with 1 GB encrypted NVMe volume at `/data`, `min_machines_running = 1`, `auto_stop_machines = "off"`, `strategy = "immediate"`, `[[http_service.checks]]` hitting `/readyz`, TLS + native SSE/WS pass-through, and `Fly-Client-IP` forwarding.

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
 && mkdir -p /app /data/photos \
 && chown -R node:node /app /data
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/fingertip.sqlite \
    PHOTOS_DIR=/data/photos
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
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "apps/server/dist/index.js"]
```

---

## 7. Ready-to-Execute Stage 0 / 8-Agent / Stage 2 Build Roster (Zero File Collisions)

- **Stage 0 — Foundation Gate (Lead Agent, ~15 min):**
  - Scaffold root `package.json` (`npm workspaces`), `.nvmrc` (`26.13.1`), `tsconfig.base.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `.env.example`, `.gitignore`.
  - Lock `packages/shared/src/{types,schemas,brandTokens,braille,fourier}.ts` (verbatim F13 `F13_BRAND_SEED` + Espresso / Gemini 4 / Gradium contracts) and `apps/web/src/engine/nativeHaptics.ts` interface.
  - Run `npm install` (single root `package-lock.json`) and `scripts/seedPlates.ts --smoke` to verify live keys (or seed deterministic museum-grade fixtures ready to flip live).
- **Stage 1 — 8 Parallel Non-Colliding Coding Agents:**
  1. **`agent-backend-core`:** `apps/server/src/{index,config}.ts`, `lib/{logger,httpClient,errors,singleFlight,espressoQueue}.ts`, `middleware/rateLimit.ts`, `security/svgSanitizer.ts`, `db/{sqlite,artifactStore}.ts`, `services/espresso.ts` (text + base64 `image_url` reference image `<= 5 MB` PNG/JPEG/WebP, `400`/`413`/`422`/`429` handling via `ESPRESSO_BASE_URL`).
  2. **`agent-ai-orchestrator`:** `apps/server/src/services/{gemini,tavily,gradium}.ts`, `apps/server/src/routes/{explore,lens,maps,voice}.ts` (3-Lane Gemini 4 Triad, 7 tools passing server-side `capture_id` instead of raw base64 to Espresso, Tavily live grounding/BVG alerts, Gradium token broker + WS fallback).
  3. **`agent-commons-ws`:** `apps/server/src/routes/{artifacts,commons}.ts`, `apps/server/src/middleware/ogMeta.ts`, `apps/server/src/ws/experienceHub.ts` (300-phone `N->1` hub + `STAGE_HOST_SECRET` auth).
  4. **`agent-tactile-engine`:** `apps/web/public/worklets/tactile-friction.js`, `apps/web/src/platform/{apiClient,cameraBridge}.ts`, `apps/web/src/state/{plateStore,a11yStore,voiceStore}.ts`, `apps/web/src/engine/{TactileSessionController,svgSemanticizer,tactileAudio,hapticScheduler,fourierTimbre,orientationAids,gradiumClient}.ts`.
  5. **`agent-visual-3d`:** `apps/web/src/engine/{raycastShadow.ts,ThreeReliefCanvas.tsx}`, `apps/web/src/export/{swellPaperCompiler,stlExporter}.ts` (F13 Register B Swiss plaster 3D relief + raycasted `photo: true` peel + ISO Braille `.svg` + `120mm` `.stl`).
  6. **`agent-app-pages`:** `apps/web/vite.config.ts`, `apps/web/index.html`, `apps/web/public/{favicon.svg,fonts/*}`, `apps/web/src/styles/f13.css`, `apps/web/src/App.tsx`, `apps/web/src/components/{F13Icons,AppShell,TactileSvgCanvas,AccessibilityDrawer}.tsx`, `apps/web/src/pages/{ExplorePage,LensPage,MapsPage,CommonsPage}.tsx` (1:1 F13 `0px` Swiss UI + pure `f13-signature` `#FFFFFF` light-paper lock + **H5** mark + always-on voice-first `>88%` `/` tactile canvas & `4px` status hairline + `Always-on microphone` toggle in `Menu`).
  7. **`agent-viral-stage`:** `apps/web/src/export/replayExporter.ts`, `apps/web/src/components/ShareFabricateModal.tsx`, `apps/web/src/pages/{FeelPostcardPage,ExperiencePhonePage,ExperienceStagePage,DownloadApkPage}.tsx` (11.5s 9:16 F13 Wonder Reel + `/feel/:id` specimen tray + 100-hand `/stage` projector + `/download` Blueprint QR).
  8. **`agent-mobile-native`:** `apps/web/capacitor.config.ts`, `apps/web/android/` (`MainActivity.kt` origin-checked `onPermissionRequest`, `TactileHapticsPlugin.kt`, `AndroidManifest.xml`, `network_security_config.xml`), `apps/web/ios/` (`TactileHapticsPlugin.swift`, `Info.plist`), `apps/web/src/engine/{nativeHaptics,nativeHapticsWeb}.ts`, `.github/workflows/{ci,build-apk,build-ios}.yml`, `Dockerfile`, `.dockerignore`, `fly.toml`.
- **Stage 2 — `agent-security-qa` (Verification, Seeding & Aikido 0-Vuln Gate):**
  - Writes & runs Vitest suites (`svgSanitizer.test.ts` 18+ XSS/DoS cases, `schemas.test.ts`, `brailleAndFourier.test.ts`, `routes.test.ts`), Playwright + `@axe-core/playwright` E2E (`smoke.spec.ts` incl. F13 `0px`/zero-emoji/WCAG checks), runs `npm run verify` + Aikido Security scan (0 vulnerabilities across all 6 categories), pre-bakes 12 Commons plates + 4 sanitized SVGs in `docs/examples/`, and syncs `README.md` with full model/API documentation.

---

## 8. Synced Mobile/OS Gotchas, Partner Wire Guards, DIN 32976 Swell Physics & Scope-Shedding Ladder

*Additive engineering sync merged from Florian's verified technical research (`research/02_TECHNICAL_AND_F13_ARCHITECTURE.md`) and reconciled with commit `2c619af` (`AGENTS.md` Aikido security gates). Zero lines above were modified or removed — the canonical `Node 26.13.1` + `Hono 4` + `node:sqlite` + `saxes` + `RBush` + `Vite 8` + `Capacitor 8` 18-package stack remains the single source of truth.*

### 8.1 Canonical Physical-mm Tactile & Anti-Chatter Constants (`packages/shared/src/constants.ts`)
Pair Marlon's `RBush` + `hapticScheduler.ts` (`<= 15 Hz`, `>= 28 px` / `>= 65 ms` lockout) with empirically verified Palani & Giudice physical-millimeter sizing and anti-"speech-interruption-wall" velocity gates:

```typescript
export const TACTILE_CONSTANTS = {
  // Physical-mm calibration: pxPerMm = Math.min(innerWidth, innerHeight) / deviceShortEdgeMm
  // Override via ?mm=64 after measuring the physical stage handset with a ruler!
  DEFAULT_MOBILE_SHORT_EDGE_MM: 66,
  DEFAULT_TABLET_SHORT_EDGE_MM: 148,
  EDGE_RAIL_HALF_WIDTH_MM: 1.0,        // 2.0 mm magnetic contour corridor (zoom-compensated)
  OPEN_STROKE_TRACE_WIDTH_MM: 4.0,     // Palani, Fink & Giudice (2020) active line-tracing width
  BEZEL_DEAD_ZONE_GUTTER_X_PX: 36,     // 34–38 px outer horizontal gutter (prevents OS Swipe-Back)
  BEZEL_DEAD_ZONE_GUTTER_Y_PX: 18,     // 16–20 px outer vertical gutter

  // Anti-"Speech-Interruption-Wall" 3-Tier Disclosure Gates
  FAST_SWEEP_SILENCE_PX_PER_SEC: 180,  // Above this speed: ZERO TTS (haptics + non-speech audio only)
  SLOW_SPEAK_MAX_PX_PER_SEC: 120,      // Must slow below this to trigger Tier-2 label
  TIER2_NAME_DWELL_MS: 150,            // Concise 1–3 word cached region label
  TIER3_EXPLAIN_DWELL_MS: 850,         // Deep dwell / double-tap full explanation
  MOTION_ACTIVE_MIN_PX_PER_SEC: 10,    // Below this: stationary finger fades friction silent
  TEXTURE_REPEAT_COOLDOWN_MS: 250,     // Prevents Android Chrome WebView/browser vibration IPC drops
  RESTING_BPM: 72,
  SPRINT_BPM: 150,                     // bpmScale = 2.08 (~2.1x live acceleration)

  // DIN 32976 + BANA Swell-Paper Thermal Physics
  MIN_SWELL_STROKE_MM: 1.0,            // Pure #000000 raised contour
  SWELL_KNOCKOUT_STROKE_MM: 6.0,       // 1.0 + 2 * 2.5 mm = exact 2.5 mm BANA white gap/side
  SWELL_ORIENTATION_NOTCH_MM: 12.0,    // Top-right corner tactile page-orientation mark
  BRAILLE_TARGET_RAISED_HEIGHT_MM: 0.6,// DIN 32976 >= 0.5 mm (0.6–0.7 mm tactile reading height)
  BRAILLE_DOT_PRE_SWELL_RADIUS_MM: 0.60,// 1.20 mm printed dot compensating thermal spread (1.17–1.43 mm)
  BRAILLE_DOT_PITCH_MM: 2.5,
  BRAILLE_CELL_PITCH_MM: 6.0,
  BRAILLE_LINE_PITCH_MM: 10.0,
} as const;
```

- **Zoom-Proof Hit-Testing (`1×–8×`) & Unified Tactile Engine (`77e4429` + Raised-Ink Layer):** Always convert pointer coordinates `(clientX, clientY)` into root SVG space via **`svgEl.getScreenCTM()!.inverse()`** so both spatial indices stay millimeter-accurate under auto-framing and lossless `viewBox` zoom:
  - **Max-Power 2-Tier Outer-Line Index & Display Simplification (`77e4429`):** `TactileEdgeIndex` (`svgPath2dExtractor.ts`, `OUTER_CORRIDOR_VB_FRACTION = 0.03`, `INNER_CORRIDOR_VB_FRACTION = 0.022`, exact `prev->curr` crossing anti-tunneling, `MAX_OUTER_CONTOURS = 4`, `MAX_EXPLICIT_OUTER_CONTOURS = 20`, `MAX_INNER_CONTOURS = 8`, `MIN_LENGTH_DIAG_FRACTION = 0.04`) + `simplifySvgForTactileDisplay` / `autoFrameSvgViewBox` (`svgDomUtils.ts`, run AFTER `semanticizer.build()` so `TactileField` sees original fills & full `plate.viewBox`). Drives `fireOuterEdgeHit` (`1.0 / 65ms`, `28ms` inner preemption, Pixel 11 Pro `USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255), center-weighted `fireOuterRidgePulse` (`proximity^1.65`: `0.96 / 48ms / 3.0mm` crest @ 255 -> tapering edge/shoulder whispers, `<=15Hz`), `fireInnerEdgeTick` (`0.44..0.78` intensity, `22..30ms`, `75ms` cooldown), `playOuterEdgeContact` (boosted gains), `playOuterRidgePulse`, and `playInnerEdgeTap`.
  - **Complementary True-Ink `256×256` Distance Field (`tactileField.ts` + `svgSemanticizer.ts`):** Pure-JS rasterizer + anisotropic 2-pass Chamfer DT computing `edgeDistGrid`, `majorEdgeDistGrid` (`isMajorWall`), `fillMaskGrid`, and `regionIdGrid` with shared-`pathId` disambiguation (real Espresso 8-region `human-heart` [`-189 -332 387 561`] & 6-region `acoustic-guitar`), uncapped multi-element structures (Brandenburg Gate 6 columns + 5 silent gaps), 0-ID arbitrary Espresso SVGs, and `~1.3–3.4ms` Single-Part Stencil (`setIsolatedRegion(id | null)` keeping true auto-framed `viewBox` coordinates).
  - **Raised-Wire Trace, Center-Weighted Ridge Haptics & Prompt Naming (`tactileAudio.ts`, `hapticScheduler.ts`, `TactileSessionController.ts`):** Blank open space (`< 0.08` proximity) stays **100% silent** (zero hot-path pink-noise `updateFriction` or continuous Fourier drone). Active ink combines `edgeIndex` segment distance and `TactileField` `ridgeProximity` into a steep `proximity^1.65` power-curve haptic gradient (`computeRidgeHapticProfile`: full-strength centerline crest -> smooth edge/shoulder whisper drop-off via `fireOuterRidgePulse`/`fireRidgeStitch` -> silent open space), paired with Desmos-style Y-pitch (`220–660 Hz`) / X-pan `updateRidgeTrace` (`120ms` stationary idle silence), `playStepTransition('enter' | 'exit', pan)` on `insideDrawing` transitions, and prompt landmark naming (`<= 300 px/s` at `55ms` debounce, `> 360 px/s` physics-only, `< 120 px/s` `800ms` steady dwell & double-tap detail) harmonized with `320ms`/`1,800ms` cooldowns and `geom-*` skip.

### 8.2 Verified Mobile Browser/OS & Stage Audio Gotchas (Zero-Surprise Checklist)
| Platform / Hardware Gotcha | Verified Root Cause (2026) | Mandatory Engineering & Stage Mitigation |
| --- | --- | --- |
| **Android `DND ON` Kills Vibration** | Android Do Not Disturb silently suppresses `navigator.vibrate()` (web fallback) and system haptics. | Lock stage Android handset strictly to **DND = OFF + Airplane Mode = ON + Wi-Fi = ON + Touch Vibration = 100% + Battery Saver = OFF** (blocks notifications/calls while keeping LRA haptics full-strength). |
| **Android `500 ms` Long-Press & Edge Swipe-Back** | Android Chrome/WebView triggers a native context/selection menu at `500 ms` (before `850 ms` Tier-3 dwell!), and horizontal edge drags fire OS Swipe-Back closing the app. | On `TactileSvgCanvas.tsx`: set `touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; overscroll-behavior: none;`, attach `onContextMenu={(e) => e.preventDefault()}` and `setPointerCapture(e.pointerId)`, stop Web Audio & `nativeHaptics.stop()` immediately on `pointerup`/`pointercancel`/`pointerleave`, and apply **`36 px` outer X / `18 px` outer Y bezel gutter padding** (with a low wooden frame-bump sound). |
| **iOS Safari `audioSession` Earpiece Trap (Tier-1 PWA / `/feel/:id`)** | Setting `navigator.audioSession.type = 'play-and-record'` signals telephony/VoIP on iOS Safari and frequently routes audio to the **quiet top phone earpiece** (and degrades BT to 16 kHz HFP). | Default **`navigator.audioSession.type = 'playback'`** on first user tap (ignores Ring/Silent switch AND drives the **loud bottom media loudspeaker**!). Switch to `'play-and-record'` **strictly while Hold-to-Ask mic capture is active**, stop mic tracks immediately on release, and restore **`'playback'`**. |
| **Mobile Web VoiceOver / TalkBack Touch Interception** | Mobile Safari lacks a web `UIAccessibilityTraitAllowsDirectInteraction` API and Android TalkBack ignores `role="application"` for raw single-finger `pointermove`. | Alongside Direct Tactile Mode and our Capacitor native path, expose a first-class **Accessible Region List Mode** (standard swipeable ARIA buttons + clock-face neighbor cues + Q&A trigger) on all web routes (`/explore`, `/feel/:id`, `/commons`). |
| **Stage Single-Audio-Master Rule** | Playing PA audio from both the presenter handset AND `/stage` projector creates audible SSE/WS echo & drift. | Enforce **strictly ONE PA audio master** on stage: either wired Android handset -> PA with silent visual-only `/stage` projector (for 2-min solo demo), OR muted audience/presenter phones (haptics-only) with `/stage` laptop as sole Venue PA narrator (for the 100-person `/experience` finale). Never both! |

### 8.3 Partner Wire-Level Safeguards (`F13 Espresso`, `Gradium`, `Gemini 4`, `Tavily`)
- **F13 Espresso:**
  - **48-Hour Key Expiry Probe:** Check `GET $ESPRESSO_BASE_URL/models` inside startup / `/readyz` so key expiration never ambushes Sunday judging.
  - **Blind-First Tactile Outline Default (`applyTactileOutlinePromptStyle`):** `apps/server/src/services/espresso.ts` applies `TACTILE_SILHOUETTE_DIRECTIVE` and defaults `labels: false` for clean 9:16 vertical raised-line drawings (bold unbroken outer contour, 4–8 crisp thinner interior structural landmark lines, zero text/leader clutter) unless the caller explicitly sets `labels: true`.
  - **Strict Input/Modality Caps:** Last `user` message max **`8,000` chars** of text and at most **1 reference image** (`image_url` base64 data URL, magic-byte validated `PNG`/`JPEG`/`WebP` `<= 5 MB`, total JSON body `<= 8 MB`; remote `https://` links are never fetched and return `400`). A request with a reference image **always** returns a **Drawing** (never a Diagram, Chart, or Map; words optional; `labels`/`language`/`photo: true` all supported) — so photographed textbook diagrams, charts, and maps must still be compiled by Gemini 4 into text-only Espresso prompts. `photo: true` is **best-effort for Drawings & Diagrams ONLY** (never Charts or Maps; always null-guard `generated_image`; diagram PNG depicts shapes with zero text labels while SVG holds `<text>`).
- **Gradium Realtime Voice:**
  - **Dual Transport (WS Token Broker + Server REST Fallback Proxy):** Expose short-lived single-use WS tokens (`POST /api/voice/token`) alongside rate-limited, judge-gated REST proxies in `apps/server/src/routes/voice.ts` + `gradium.ts`: **`POST /api/voice/speak`** (`POST /api/post/speech/tts`, `8 KB` body cap, returns `audio/wav`) and **`POST /api/voice/transcribe`** (`POST /api/post/speech/asr`, `5 MB` body cap, `audio/wav|ogg|webm|pcm`, returns `{ transcript }`). Client `gradiumClient.ts` executes **`WS -> REST WAV -> HTML5 Audio -> Web Speech`** with automatic `AudioContext.resume()` so speech never stalls silently.
  - **Exact `setup` JSON Placement:** Place `padding_bonus` (`-0.5..-1.5`) and `rewrite_rules` **inside `json_config`** on the TTS `setup` frame (never top-level), and omit top-level `pronunciation_id` unless defined (sending `""` or `null` triggers HTTP `422`!).
  - **Concurrency-Leak Guard (`inFlightReqIds <= 2`) & 240s Rotation:** Ignoring an abandoned `client_req_id` does not stop server synthesis until `end_of_stream`. Cap local in-flight IDs to `<= 2`, LRU-cache decoded Tier-2 short spoken labels in memory (`0` WS calls on revisit), stream Tier-3 explanations sentence-by-sentence, and proactively rotate the persistent TTS WS at **`t = 240 s`** (under the `300 s` session cap).
  - **Dynamic `audioContext.sampleRate` STT Negotiation:** Never assume hardware mic capture is `24 kHz` (sending 48 kHz or 44.1 kHz PCM labeled `pcm_24000` pitch-shifts and breaks STT!). Inspect actual `ctx.sampleRate` at runtime and negotiate Gradium's native `pcm_48000` / `pcm_44100` / `pcm_24000` / `pcm_16000` format directly (falling back to a tiny linear resampler only for exotic rates), loading the AudioWorklet strictly from static `apps/web/public/worklets/` so Vite never inlines `<4 KB` data-URIs against strict CSP (`worker-src 'self'; child-src 'self'`).
- **Google DeepMind Gemini 4:**
  - Wrap all untrusted camera OCR, user transcripts, and Tavily snippets in explicit **`<untrusted_data>`** delimiters (OWASP LLM01/05/06 per `AGENTS.md` Section 4), re-send `system_instruction`, `tools`, and `generation_config` on every `previous_interaction_id` turn, and maintain a root **`GEMINI_MODELS.md`** registry mapping every live Gemini 4 model ID to its exact file/line call site (mirrored in `README.md`).
- **Tavily:**
  - Run **2 parallel targeted `search()` queries** (`searchDepth: "fast"`, `chunksPerSource: 3`, `timeRange: "year"`, excluding low-signal forums) + optional **`2.0 s`-capped** `extract([topUrl])` with automatic fallback to `search()` chunks so slow third-party sites never stall live demos; validate every rendered citation URL against `^https://` with `rel="noopener noreferrer"`.

### 8.4 Physically Accurate DIN 32976 + BANA 3-Layer Swell-Paper Physics (`swellPaperCompiler.ts`)
Upgrading `apps/web/src/export/swellPaperCompiler.ts` & `packages/shared/src/braille.ts` with verified PIAF / ZyFuse thermal-fuser physics (complementing the ISO 17351 Marburg-Medium baseline):
1. **DIN 32976 Tactile Reading Braille (`>= 0.5 mm` / `0.6–0.7 mm` raised height vs. ISO 17351's `0.20 mm` pharma-carton spec):** Keep Marburg-Medium spacing (`2.5 mm` dot / `6.0 mm` cell / `10.0 mm` line, `#000000` pure carbon black), and support **`r = 0.60 mm` (`1.20 mm` printed pre-swell diameter)** on swell-paper output so lateral microcapsule thermal spread expands cleanly into crisp `~1.4–1.5 mm` tactile dots.
2. **Strict 3 Global Paint Layers & `6.0 mm` White Knockout Math:** Painting regions sequentially lets Region B's white knockout halo erase Region A's shared anatomical wall, while a `2.0 mm` white under-stroke leaves only `0.5 mm`/side clearance (thermally bridges on PIAF/ZyFuse!). Emit swell SVGs in **3 global layers**:
   - **Layer 1 (All Anti-Scorch Fills):** Replace solid black fills `> 40 mm²` (which scorch/blister fuser rollers) with sparse pure-black `3×3 mm` `patternUnits="userSpaceOnUse"` hatch tiles built from explicit `45°` `<line>` geometry with **zero `patternTransform`** (prevents PDF/print exporter matrix bugs!).
   - **Layer 2 (All `6.0 mm` `#FFFFFF` Knockouts):** Under-stroke every primary contour at `6.0 mm` white (`(6.0 - 1.0) / 2 = 2.5 mm` BANA blank clearance per side!).
   - **Layer 3 (All `1.0 mm` `#000000` Contours + Landmarks):** Paint primary contours, a **`12 mm` top-right corner tactile orientation notch**, and pure-SVG `<circle>` Braille labels cleanly on top.

### 8.5 Additive Security, Proxy/SSE & Sibling-Agent Sync Guardrails (Aligned With `AGENTS.md` `2c619af`)
- **SVG Sanitizer (`saxes`) Refinements:** Prefix every surviving `id` and internal `#ref` with **`ft_<shortDiagramId>_`** so inline SVGs never collide with `#root` or sibling previews; tag `<defs>`, `<clipPath>`, `<mask>`, `<pattern>`, `<symbol>`, `<marker>`, and `display="none"` as `nonRendered: true` so `svgSemanticizer.ts` / `RBush` skip hidden definitions while keeping `<use>`, `<image>`, `<script>`, `<foreignObject>`, `<style>`, and SMIL strictly stripped per `AGENTS.md` Section 3.
- **SSE Proxy Hygiene & Strict Upload/CSP Checks:** Set `Cache-Control: no-cache`, `Connection: keep-alive`, **`X-Accel-Buffering: no`**, disable compression, and emit `5 s` `: ping\n\n` heartbeats on all SSE streams (prevents Fly.io 75 s idle drops); validate camera uploads by **JPEG/PNG/WebP magic bytes** (rejecting SVG disguised as image!); include **`worker-src 'self'; child-src 'self'`** in Hono CSP for static `AudioWorklet` files; configure explicit private/loopback proxy CIDRs (never blind `trustProxy: true`).
- **Aikido Runtime & Pre-Commit Sync (`2c619af`):** Wire optional **Zen by Aikido (`@aikidosec/firewall@^1.9.1`)** at server startup per `AGENTS.md`, activate `.githooks` (`git config core.hooksPath .githooks`), and run `./scripts/check-env.sh --strict` before every commit (never add `gitleaks:allow` or `.gitleaksignore`).

### 8.6 Hour-0 Sponsor Compliance Quartet & 3-Gate Scope-Shedding Ladder
- **Hour-0 Compliance Quartet (Before Writing Feature Code):**
  1. Confirm `github.com/marlonka/fingertip` is **PUBLIC** (mandatory for Google DeepMind Gemini & Hackathon submission).
  2. **Join the Gradium Discord** (`#gradium`) to claim **100,000 credits** and check the full challenge guide.
  3. Confirm exact **Best Use of Tavily** judging criteria in `#tavily`.
  4. Onboard `marlonka/fingertip` on **Aikido (`https://app.aikido.dev/`)** early, run **Scan #1** right after Stage 0/1 deploy, and capture final **0-vulnerability screenshots (showing repo name + 0 findings)** before Sun 13:00!
- **3-Gate Scope-Shedding Ladder (Guarantees All 5 Sponsors Stay Live Under Time Pressure):**
  - **Gate A (Sat 20:00):** If core tactile exploration (`Explore` + `human-heart` + `photo: true` + Gradium barge-in) slips, drop optional Tavily `extract()` (keep fast parallel `search()`), defer `/experience` 100-phone extras until core works, and lock 4 hero plates before seeding all 12 Commons plates.
  - **Gate B (Sat 23:30 — Feature Freeze):** If live chart regeneration exceeds 8 s p95, lock Mode 2 to cached real F13 chart + **100% live Tavily verification & dynamic SVG comparison marker**, and ship raw DIN 32976 `.svg` download + Print-to-PDF if client PDF conversion has edge-case bugs.
  - **Gate C (Sun 08:00 — Survival Floor):** Zero new features; lock 100% polish on (1) Heart tactile trace + 72↔150 BPM flow + `photo: true` / 3D reveal, (2) Live Tavily chart sonification, (3) at least **1 live Hold-to-Ask `gemini-4-hydrogen` Q&A** + **~2.5 s `gemini-4-neon` Lens polygon demo** (keeping all 5 partners live!), (4) DIN 32976 Swell-Paper `.svg` & physical prop, (5) Aikido 0-vuln screenshots + 5 timed rehearsals + 2-minute Loom video!

### 8.7 Zero-Rasterizer Geometry Guard, Judge Access Gate & Stage-0 `security-gates.yml` CI Sync

- **Gemini 4 Zero-Rasterizer Grounding & Geometry Safety (`apps/server/src/services/gemini.ts`):**
  - On Espresso drawings and diagrams (`photo: true` supported), ground `gemini-4-neon` / `gemini-4-hydrogen` with the aligned `1024×1024` PNG plus a **`< 15 KB` `[0..1000]` normalized cluster JSON** extracted from the sanitized SVG AST; on charts and maps (where `photo: true` is unsupported and raw SVGs approach `~1 MB`), pass **only `< 15 KB` cluster + `<text>` JSON** (never raw `1 MB` SVG XML).
  - Because `getPointAtLength()` crawls backward around closed organ silhouettes, validate any LLM-emitted directional open cubic Bézier `flowPaths` against strict regex **`^M[\d\s.,-]+(C[\d\s.,-]+)+$`** (dropping non-conforming paths), and pre-compute a **256-point `x`-sorted lookup table (LUT)** for continuous line-chart pitch sonification.
  - Keep `1×–8×` lossless zoom edge-rail corridors physically invariant via `edgeRailSvgUnits = EDGE_RAIL_HALF_WIDTH_MM * pxPerMm * (activeViewBoxW / svgRect.width)` alongside `svgEl.getScreenCTM()!.inverse()`.
- **`saxes` CSS Cascade, `<marker>` Probe, Production-CSP Peel & Judge Unlock Gate (`svgSanitizer.ts`, `index.ts`, `rateLimit.ts`):**
  - During Stage-0 `--smoke`, if Espresso emits `<style>` blocks, inline only safe presentation properties in CSS cascade specificity order (`inline > #id > .class > tag > attr`) before stripping `<style>`, and check whether diagrams rely on `<marker>` arrowheads (permitting internal `#id`-only `<marker>` without external URIs if needed).
  - Keep `photo: true` peel opacity 100% compliant with both `AGENTS.md` Section 3 (strictly stripping `<image>` from untrusted SVGs) and `style-src 'self'` CSP by rendering the aligned server-hosted photo as a trusted sibling `<img>`/`<canvas>` layer driven via CSSOM/Tailwind classes (zero inline `style="..."` attributes).
  - Derive rate-limit client IPs strictly from `Fly-Client-IP` or explicit private/loopback CIDRs in `TRUST_PROXY_CIDRS` (never blind `trustProxy: true`). Keep `/commons` and `/feel/:id` open at zero Espresso credit cost, while protecting billable generation and voice-token endpoints with a **1-tap Judge Unlock Passcode modal** (plus Booth QR) exchanging the passcode via `crypto.timingSafeEqual` for a server-`302` `HttpOnly; Secure; SameSite=Strict` cookie so remote and booth judges never hit silent `401`s.
- **Stage-0 CI Integration Notes for Committed `.github/workflows/security-gates.yml` (`2c619af`):**
  1. *Workspace Lockfile Rule (`security-gates.yml` L248–252):* The current loop requires a sibling lockfile next to every `package.json`. When Stage 0 scaffolds `packages/shared`, `apps/server`, and `apps/web` under the single root `package-lock.json` required for accurate Aikido SCA, update that loop to accept npm workspace packages covered by the root `package-lock.json` (preserving fail-closed checks without introducing forbidden nested lockfiles).
  2. *Release Job Permission Policy (`security-gates.yml` L64–66):* The YAML AST policy currently allows only `read`/`none` in job `permissions:`. When Stage 1 adds `build-apk.yml`'s isolated `publish-release` job (`contents: write`), either explicitly allowlist solely that single release job in `security-gates.yml` or distribute the APK via workflow artifact upload.
