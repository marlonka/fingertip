# Fingertip — Senior-Engineer Technical Architecture & Exact Package Specification

*Every runtime API, npm peer-dependency range, security advisory, and GitHub Action commit SHA verified live on **November 28, 2026**. Fully aligned with committed **F13 Brand CI** ([f13-brand-ci-presentation.md](./f13-brand-ci-presentation.md) & [f13-website-design.md](./f13-website-design.md)), [MASTER-BUILD-BLUEPRINT.md](./MASTER-BUILD-BLUEPRINT.md), **Capacitor 7** Android `.apk` / iOS CoreHaptics, **Core 5** partners, and **Aikido Security 0-Vulnerability** target.*

---

## 1. Reconciled Staff-Engineer Architecture Decisions

1. **Unified Runtime & Zero-C++ Persistence (`Node 26.13.0` Active LTS + Built-in `node:sqlite`):**
   - Pin **`26.13.0`** ("Lithium", Active LTS) across local dev, `.nvmrc`, GitHub Actions (`node-version-file: '.nvmrc'`), and `Dockerfile` (`node:26.13-alpine@sha256:<digest>`), with root `"engines": { "node": ">=24.0.0 <27.0.0", "npm": ">=11.0.0" }`.
   - Use built-in unflagged **`node:sqlite`** (`const SqliteDb = sqlite.Database ?? sqlite.DatabaseSync` to avoid Node 26 `DEP0210` while staying Node 24-safe), WAL mode, 100% parameterized prepared statements, `PRAGMA wal_checkpoint(TRUNCATE)` on `SIGTERM`, and disk BLOB separation (`/data/photos/<sha256>.png`). Eliminates Windows `node-gyp` C++ build failures and shrinks Aikido SCA surface.
2. **Clean Native `npm workspaces` Monorepo (Zero Tooling Bloat):**
   - Three workspaces (`packages/shared`, `apps/server`, `apps/web`) under **one root `package-lock.json`** (never nested lockfiles — mandatory for accurate Aikido SCA with zero lockfile drift). Beats Turborepo/Nx/pnpm here: zero extra Rust/Go binaries, zero Corepack friction on Windows `npm 11`, `<2s` incremental TypeScript project-reference compiles (`tsc -b`).
3. **Critical Live-Registry Compiler & Linter Pins (Verified Nov 28, 2026):**
   - **`typescript@^5.9.3`** *(avoids `typescript@7.0.2` Go `tsgo` violating `typescript-eslint@8.74` `<6.1.0` and avoids TS 6.0 migration edge cases)*.
   - **`eslint@^9.39.5` + `@eslint/js@^9.39.5`** *(avoids ESLint 10 breaking `eslint-plugin-jsx-a11y@6.10.2` — guarantees zero `--legacy-peer-deps` hacks)*.
   - **`vite@^7.3.8`** *(clears Vite 6 asset-serving CVEs while avoiding Vite 8 Rolldown `manualChunks` churn)*.
   - Strict `tsconfig.base.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`, `verbatimModuleSyntax: true`, `isolatedModules: true`, `useUnknownInCatchVariables: true` *(pragmatically omits `exactOptionalPropertyTypes` to avoid React 19 / Capacitor / Hono optional-prop churn across parallel agents)*.
4. **HTTP + SSE + WebSocket Framework — Hono 4 (4 Packages, 0 Transitive Deps):**
   - **`hono@^4.13.23` + `@hono/node-server@^2.1.11` + `@hono/zod-validator@^0.9.1` + `ws@^8.23.1`** (vs. ~65–85 transitive packages for Fastify/Express).
   - Built-in `streamSSE`, built-in `upgradeWebSocket` (never deprecated `@hono/node-ws`), `secureHeaders`, `cors`, `bodyLimit`, and zero-socket `app.request()` Vitest integration testing. Pinning `@hono/node-server >= 2.1.11` includes the `2.1.3`/`2.1.6` WS memory-leak and Origin bypass patches.
5. **0-CVE Server SVG Sanitizer — `saxes@^6.0.0` (Zero `jsdom` Bloat):**
   - Streaming W3C XML allowlist re-serializer (**2 packages total**, 0 CVEs, `<5ms`, ~1MB RAM — eliminates `isomorphic-dompurify`/`jsdom`'s 45+ transitive packages and rejects unsafe `linkedom`/`happy-dom` mXSS shims).
   - **6-Layer Hard Caps:** `<= 1.5 MB` input, `<= 5,000` elements, `<= 32` nesting depth, `<= 32` attrs/element, `<= 100,000` path-attr chars, closed 21-element SVG allowlist, strict XML entity re-escaping, zero `<!DOCTYPE>`/`<!ENTITY>`/`<script>`/`<foreignObject>`/`<iframe>`/`<use>`/`<animate>`/`<set>`/`on*`/external URIs *(Stage-0 `--smoke` inlines safe `<style>` rules if Espresso emits them, then strips `<style>`)*. Paired with client `DOMParser('image/svg+xml')` allowlist node-cloner (zero `dangerouslySetInnerHTML`).
6. **Minimal Zero-CVE Partner Clients:**
   - Official **`@google/genai@^3.6.1`** for the **Gemini 4 Triad** (`gemini-decision-1` `v1beta`, `gemini-4-neon` + `gemini-4-hydrogen` `v1`).
   - **Native Node `fetch` + `AbortSignal.timeout()`** (`apps/server/src/lib/httpClient.ts`, `redirect: 'error'`, hardcoded host allowlist) for **F13 Espresso**, **Tavily**, and **Gradium** — eliminating `openai`, `@tavily/core`, `axios`, and `dotenv` (use Node's built-in `--env-file-if-exists=.env` in dev).
7. **1:1 F13 Brand CI Frontend & Capacitor 7 Mobile (`<= 110 KB` Critical-Path JS, `<1.0s` TTI):**
   - Pure CSS-first Tailwind v4 (`@tailwindcss/vite`) mapped 1:1 to `packages/shared/src/brandTokens.ts` (`F13_BRAND_SEED`): `color-scheme: light`, `border-radius: 0px`, `0.5px #8C8C8C` collapsed hairlines, `box-shadow: none`, **zero animation libraries**, **zero emojis**, **zero exclamation marks**, **zero monospace**, self-hosted Latin `Inter` 400/500 WOFF2 (`~44KB`) + drop-in `Saans` slots (zero Google Fonts CDN -> offline APK + `font-src 'self'` CSP + GDPR clean).
   - **Strict Hot-Path vs. Cold-Path Split:** Imperative `TactileSessionController` runs `60–120Hz` touch, `RBush` hit-testing, `<10ms` `AudioWorklet` friction, `<= 15Hz` native LRA/CoreHaptics, raycast shadows, and `WonderLog` with **zero React re-renders**; Zustand (`getState()`) receives only discrete region-entry and phase transitions.
   - Pure-TS **`braille.ts`** (ISO 17351 Marburg-Medium: `1.5mm` dot, `2.5mm` pitch, `6.0mm` cell, `10.0mm` line, `#000000` locked) and **`fourier.ts`** (radix-2 FFT) live in `packages/shared/src/` for zero-DOM Vitest verification.
8. **Cross-Cutting Production Contracts:**
   - **Probes:** `GET /healthz` (zero-I/O) + `GET /readyz` (SQLite `SELECT 1` + drain + queue telemetry).
   - **Stage Auth:** Env `STAGE_HOST_SECRET`, sent strictly in first WS `{ type: 'auth', token }` frame within `3s` (never in URL query string), verified via `crypto.timingSafeEqual(sha256(provided), sha256(expected))`.
   - **Berlin Venue-NAT Rate Limiting:** 300 auditorium phones share 1–2 venue NAT IPs -> `400/min` burst on `GET` & WS upgrades + global `500`-socket cap; strict per-IP limits (`12–25/min`) strictly on billable `POST` routes backed by `singleFlight` dedup + serialized `>= 600ms` Espresso queue.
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
| `apps/web` | `@capacitor/core` | `^7.6.11` | 0 | Native Android/iOS bridge (`TactileHapticsPlugin` Kotlin/Swift) |
| `apps/web` | `@capacitor/camera` | `^7.0.5` | 0 | Native 1024px JPEG capture on Android/iOS APK |
| `apps/web` | `@capacitor/app` | `^7.1.2` | 0 | Native `/feel/:id` deep links & Android back-button handling |
| **Root `devDependencies`** | `typescript` | `^5.9.3` | 0 | Strict compiler compatible with `typescript-eslint@8.74` (`<6.1.0`) |
| Root `devDeps` | `@types/node`, `@types/ws` | `^26.6.11`, `^8.18.1` | 0 | Node 26 `node:sqlite` + Fetch + `ws` typings |
| Root `devDeps` | `tsx`, `concurrently`, `pino-pretty` | `^4.23.15`, `^10.0.7`, `^13.x` | — | Windows-safe dev watch & readable local logs (stripped in Docker runtime) |
| Root `devDeps` | `eslint`, `@eslint/js` | `^9.39.5` | — | Flat config linter compatible with `eslint-plugin-jsx-a11y@6.10.2` |
| Root `devDeps` | `typescript-eslint`, `eslint-plugin-security`, `eslint-plugin-jsx-a11y`, `eslint-plugin-react-hooks`, `globals` | `^8.74.0`, `^4.2.1`, `^6.10.2`, `^7.1.1`, `^17.14.0` | — | Type-checked SAST + blind-first WCAG JSX + React 19 hook rules |
| Root `devDeps` | `vitest`, `@vitest/coverage-v8` | `^5.1.2` | — | Unit, 18+ SVG XSS fuzz, Zod fuzz & `app.request()` integration suite |
| Root `devDeps` | `@playwright/test`, `@axe-core/playwright` | `^1.65.1`, `^4.14.1` | — | Headless Chromium E2E + F13 `0px` visual check + automated WCAG 2.2 gate |
| **`apps/web` `devDeps`** | `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `@types/{react,react-dom,rbush,three}`, `@capacitor/{cli,android,ios}` | `^7.3.8`, `^5.2.0`, `^4.3.5`, `^19.3.x`/`^4.0.0`/`^0.187.0`, `^7.6.11` | — | Vite 7 Rollup `manualChunks`, CSS-first Tailwind v4, Capacitor 7 build tooling |

> [!NOTE]
> **Explicitly Banned (Zero Bloat / Zero CVE Debt):** `express`, `fastify`, `better-sqlite3`, `@libsql/client`, `openai`, `@tavily/core`, `isomorphic-dompurify`, `jsdom`, `linkedom`, `happy-dom`, `fast-xml-parser`, `@hono/node-ws`, `axios`, `dotenv`, `react-router`, `framer-motion`, `gsap`, `lucide-react`, `@radix-ui/*`, `@mui/*`, `tone`, `@ffmpeg/ffmpeg`, `@turf/*`, Cordova plugins, external Google Fonts CDN.

**Root `package.json` Scripts:**
`dev` (`concurrently` server + web), `dev:server`, `dev:web`, `build` (shared -> server -> web), `typecheck` (`tsc -b`), `lint` (`eslint . --max-warnings=0`), `test` (`vitest run`), `test:security` (SVG sanitizer + Zod fuzz + route security suite), `test:e2e` (`playwright test`), `audit:deps` (`npm audit --audit-level=moderate --omit=dev && npm audit --audit-level=high`), `cap:sync`, and `verify` (`typecheck && lint && test && build && audit:deps`).

---

## 3. Canonical Directory Tree & Runtime Boundary Diagram

```text
fingertip/                                  # Native npm workspaces + single root package-lock.json
├── .nvmrc                                  # 26.13.0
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
│   │   ├── services/{espresso,gemini,tavily,gradium}.ts
│   │   ├── routes/{explore,lens,maps,voice,artifacts,commons}.ts
│   │   └── ws/experienceHub.ts             # 300-phone N->1 (12Hz in -> 30Hz stage out) + timingSafeEqual
│   └── __tests__/{svgSanitizer,routes}.test.ts
├── apps/web/                               # @fingertip/web (Vite 7 + React 19 + Tailwind v4 + Capacitor 7)
│   ├── public/{fonts,worklets,plates}/     # Self-hosted Inter/Saans WOFF2, static AudioWorklet JS, offline plates
│   ├── capacitor.config.ts · android/ · ios/ # MainActivity.kt + TactileHapticsPlugin.{kt,swift}
│   └── src/
│       ├── styles/f13.css                  # @theme inline mapped 1:1 to --ft-* tokens (0px radius, 400/500 wt)
│       ├── platform/{apiClient,cameraBridge}.ts
│       ├── state/{plateStore,a11yStore,voiceStore}.ts   # Cold UI Zustand stores
│       ├── engine/                         # HOT PATH (60–120Hz imperative TS — ZERO React re-renders)
│       │   ├── TactileSessionController.ts · svgSemanticizer.ts · tactileAudio.ts · hapticScheduler.ts
│       │   ├── nativeHaptics.ts · nativeHapticsWeb.ts · fourierTimbre.ts · orientationAids.ts
│       │   ├── gradiumClient.ts · raycastShadow.ts · ThreeReliefCanvas.tsx (React.lazy)
│       ├── export/{swellPaperCompiler,stlExporter,replayExporter}.ts
│       ├── components/{F13Icons,AppShell,TactileSvgCanvas,AccessibilityDrawer,ShareFabricateModal}.tsx
│       └── pages/{ExplorePage,LensPage,MapsPage,CommonsPage,FeelPostcardPage,ExperiencePhonePage,ExperienceStagePage,DownloadApkPage}.tsx
├── scripts/seedPlates.ts                   # Stage-0 smoke + pre-bake 12 Commons & stage plates
└── tests/e2e/smoke.spec.ts                 # Playwright + @axe-core/playwright + F13 0px assertions
```

```mermaid
flowchart LR
    U["Touch / Voice / Camera"] --> HP["HOT PATH (120Hz Imperative TS)\nPointer -> RBush -> AudioWorklet <10ms\n-> nativeHaptics <=15Hz -> Raycast/3D/WonderLog"]
    HP -->|"Discrete region & phase events ONLY"| CP["COLD PATH\nZustand -> React 19 F13 UI + ARIA Mirror"]
    U --> CAP["Capacitor 7 Native Bridge\nAndroid LRA Composition / iOS CHHapticEngine\nCamera + Deep Links"]
    CP <-->|"HTTPS / SSE / WS (Strict Origin)"| SRV["Hono 4 Server Proxy (Zero Client Keys)\nsaxes SVG Sanitizer + Zod + Venue-NAT Limiter"]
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
| **2. SAST (Opengrep + ESLint 9)** | `eslint.config.mjs` elevates `eslint-plugin-security@4.2.1` rules (`detect-eval-with-expression`, `detect-child-process`, `detect-non-literal-fs-filename`, `detect-non-literal-regexp`, `detect-non-literal-require`, `detect-possible-timing-attacks`, `detect-pseudo-random-bytes`, `detect-unsafe-regex`, `detect-buffer-noassert`, plus `detect-object-injection` in server/shared) to `error`. Custom rules ban `dangerouslySetInnerHTML`, `.innerHTML`/`.outerHTML`/`insertAdjacentHTML`/`document.write`, `eval`/`new Function`, `child_process` in `apps/*` & `packages/*`, and `Math.random()` in server/shared (`node:crypto` only). Parameterized `node:sqlite`, canonicalized `path.resolve` prefix checks, `timingSafeEqual(sha256, sha256)`, linear regexes, `pino` redaction (`req.headers.authorization`, `req.headers.cookie`, `*.apiKey`, `*.token`, `*.secret`, `body.imageBase64`), strict CSP (`default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`), strict CORS allowlist (`APP_ORIGIN`, `https://localhost`, `capacitor://localhost`). |
| **3. Secrets Detection** | Zero keys in code, tests, fixtures, APK, or Vite client bundles (**ONLY `VITE_API_BASE_URL` permitted in `VITE_*`**). `.env.example` uses safe non-matching `replace_with_your_*` placeholders; `.gitignore` excludes `.env*`, `*.jks`, `*.keystore`, `*.p12`, `*.pem`, `*.p8`, `*.apk`, `*.sqlite*`, `android/local.properties`, `android/app/build/`. CI fails if any server key name leaks into `apps/web/dist`. |
| **4. GitHub Actions CI/CD** | Top-level `permissions: { contents: read }` on EVERY workflow; `contents: write` scoped strictly to the isolated `publish-release` job in `build-apk.yml`. **Zero third-party release action** (uses preinstalled `gh release` CLI). All external actions pinned to live-verified 40-char commit SHAs (`actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`, `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`, `actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880 # v6.3.0`, `gradle/actions/setup-gradle@8da46b539cd8fe6ab27ca75128919a18d757604c # v6.4.1`, `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2`). `persist-credentials: false`, `env:`-bound variables (zero `${{ github.event.* }}` shell interpolation), `timeout-minutes` & `concurrency` on every job. |
| **5. Container / Dockerfile** | Multi-stage `node:26.13-alpine@sha256:<digest>` + `apk upgrade --no-cache`, runtime stage strips all devDeps (`npm ci --omit=dev --ignore-scripts`), non-root `USER node`, `NODE_ENV=production`, zero-`curl` native Node `HEALTHCHECK` on `/healthz`, strict `.dockerignore` excluding `.env*`, `.git`, `android/`, `ios/`, `tests/`, `docs/`, `*.apk`, `*.sqlite*`. |
| **6. Android / Mobile** | `AndroidManifest.xml`: `usesCleartextTraffic="false"`, `allowBackup="false"`, `fullBackupContent="false"`, HTTPS-only `network_security_config.xml`, ONLY `MainActivity` exported, never hardcoded `debuggable="true"`. `MainActivity.kt` `onPermissionRequest` validates `request.origin == "https://localhost"` and filters ONLY audio/video capture. `capacitor.config.ts`: `androidScheme: 'https'`, `webContentsDebuggingEnabled: false` in release, `allowNavigation: []`. Clamped Kotlin/Swift bridge inputs (`[0, 1]`, `1..250ms`). Verified `distributionSha256Sum` in `gradle-wrapper.properties`; `google()` + `mavenCentral()` only. |

---

## 5. Testing Pyramid & Exact CI Workflows

### Automated Verification Pyramid
1. **Vitest `5.1.2` Unit + Security Fuzz Suite (~10s, zero open sockets):**
   - `apps/server/__tests__/svgSanitizer.test.ts` — 18+ adversarial XSS/XXE/DoS payloads (`<script>`, `<foreignObject>`, `<iframe>/<object>/<embed>`, `<use href="data:...">`, `<use xlink:href="https://...">`, `onload=`/`onerror=`/`onfocus=`, `<animate>`/`<set>`, CSS `url(javascript:...)`/`@import`, `<!DOCTYPE ... <!ENTITY`, CDATA smuggling, `>1.5MB` / `>5,000`-node / `>32`-depth bombs) + golden valid F13 Espresso SVG pass-through.
   - `packages/shared/__tests__/schemas.test.ts` — Zod path-traversal (`../`, `%2e%2e`, null bytes), SQLi, prompt/dedication clamping, base64 MIME/`<=5MB` cap, `/ws/experience` frame fuzzing.
   - `packages/shared/__tests__/brailleAndFourier.test.ts` — ISO 17351 Marburg-Medium geometry (`1.5mm` dot, `2.5mm` pitch, `6.0mm` cell, `10.0mm` line, `#000000` ink, EN+DE `ä/ö/ü/ß`) & radix-2 FFT harmonic accuracy / Parseval invariance / `<15ms` budget.
   - `apps/server/__tests__/routes.test.ts` — In-memory Hono `app.request()` integration tests on `:memory:` `node:sqlite` verifying CSP/CORS headers, Venue-NAT rate limits (`429`), Espresso `422` auto-rewrite & single-flight queue, `/feel/:id` SSR OG HTML-escaping & anti-spoiler invariant, and `STAGE_HOST_SECRET` `timingSafeEqual` rejection.
2. **Playwright `@playwright/test@1.65.1` + `@axe-core/playwright@4.14.1` E2E Smoke (~45s):**
   - Headless Chromium against built `apps/server` + `apps/web/dist` + seeded Commons plates across `/`, `/feel/human-heart`, `/commons`, `/experience`, `/stage`, `/download`.
   - Asserts 0 `console.error` / `pageerror`, F13 visual invariants (`borderRadius === '0px'`, `boxShadow === 'none'`, `colorScheme === 'light'`, zero emojis, `>= 48px` mobile dock targets), `@axe-core/playwright` (`wcag2a`/`wcag2aa`/`wcag21aa`/`wcag22aa` -> 0 critical/serious violations across `f13-signature`, `f13-high-contrast-aaa`, and `obsidian-gold-aaa`), and live ARIA preservation under Screen Curtain.

### Shipped Workflows (`.github/workflows/`)
- **`ci.yml`** (`push`/`pull_request`, ~90s): `verify` job (`typecheck` -> `lint` -> `test` -> `build` -> bundle secret grep -> `audit:deps`) + `e2e` job (Playwright Chromium + `axe-core`, uploads report only on failure).
- **`build-apk.yml`** (`push` on web/shared/android paths + `workflow_dispatch`, ~2.5–4m warm): `build-android` job (Node `26.13.0`, Temurin JDK `21`, Gradle cache, builds web with `vars.API_BASE_URL`, `npx cap sync android`, decodes optional `secrets.ANDROID_KEYSTORE_BASE64` into `$RUNNER_TEMP` with `chmod 600` + `trap` cleanup, outputs `fingertip.apk` + `.sha256`) -> isolated `publish-release` job (`permissions: { contents: write }`) updating rolling `apk-latest` via `gh release`.
- **`build-ios.yml`** (`workflow_dispatch` manual trigger on `macos-latest`): compiles unsigned simulator build to verify `TactileHapticsPlugin.swift` or archives/uploads to TestFlight when `APP_STORE_CONNECT_API_KEY_P8` is configured.

---

## 6. Production Multi-Stage `Dockerfile` & Fly.io Deployment

```dockerfile
# syntax=docker/dockerfile:1.7
# Pin exact SHA256 digest in Stage 0 via: docker buildx imagetools inspect node:26.13-alpine
FROM node:26.13-alpine AS deps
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
COPY tsconfig.base.json ./
RUN npm run build --workspace=@fingertip/shared \
 && npm run build --workspace=@fingertip/web \
 && npm run build --workspace=@fingertip/server \
 && npm ci --omit=dev --workspace=@fingertip/shared --workspace=@fingertip/server --ignore-scripts

FROM node:26.13-alpine AS runtime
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

- **Primary Deploy Target — Fly.io (`fra` Frankfurt, ~10ms Berlin RTT):** Single-instance `fly.toml` with 1 GB encrypted NVMe volume at `/data`, `min_machines_running = 1`, `auto_stop_machines = "off"`, `strategy = "immediate"` (clean single-volume SQLite handover), `[[http_service.checks]]` hitting `/readyz`, TLS + native SSE/WS pass-through, and `Fly-Client-IP` forwarding.
- **2-Minute Backup — Railway (EU West):** Exact same `Dockerfile` + mounted `/data` volume via GitHub integration.

---

## 7. Ready-to-Execute Stage 0 / 8-Agent / Stage 2 Build Roster (Zero File Collisions)

- **Stage 0 — Foundation Gate (Lead Agent, ~15 min):**
  - Scaffold root `package.json` (`npm workspaces`), `.nvmrc` (`26.13.0`), `tsconfig.base.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `.env.example`, `.gitignore`.
  - Lock `packages/shared/src/{types,schemas,brandTokens,braille,fourier}.ts` (verbatim F13 `F13_BRAND_SEED` + Gemini 4 / Gradium contracts) and `apps/web/src/engine/nativeHaptics.ts` interface.
  - Run `npm install` (single root `package-lock.json`) and `scripts/seedPlates.ts --smoke` to verify live keys (or seed deterministic museum-grade fixtures ready to flip live).
- **Stage 1 — 8 Parallel Non-Colliding Coding Agents:**
  1. **`agent-backend-core`:** `apps/server/src/{index,config}.ts`, `lib/{logger,httpClient,errors,singleFlight,espressoQueue}.ts`, `middleware/rateLimit.ts`, `security/svgSanitizer.ts`, `db/{sqlite,artifactStore}.ts`, `services/espresso.ts`.
  2. **`agent-ai-orchestrator`:** `apps/server/src/services/{gemini,tavily,gradium}.ts`, `apps/server/src/routes/{explore,lens,maps,voice}.ts` (3-Lane Gemini 4 Triad, 7 tools, Tavily live grounding/BVG alerts, Gradium token broker + WS fallback).
  3. **`agent-commons-ws`:** `apps/server/src/routes/{artifacts,commons}.ts`, `apps/server/src/middleware/ogMeta.ts`, `apps/server/src/ws/experienceHub.ts` (300-phone `N->1` hub + `STAGE_HOST_SECRET` auth).
  4. **`agent-tactile-engine`:** `apps/web/public/worklets/tactile-friction.js`, `apps/web/src/platform/{apiClient,cameraBridge}.ts`, `apps/web/src/state/{plateStore,a11yStore,voiceStore}.ts`, `apps/web/src/engine/{TactileSessionController,svgSemanticizer,tactileAudio,hapticScheduler,fourierTimbre,orientationAids,gradiumClient}.ts`.
  5. **`agent-visual-3d`:** `apps/web/src/engine/{raycastShadow.ts,ThreeReliefCanvas.tsx}`, `apps/web/src/export/{swellPaperCompiler,stlExporter}.ts` (F13 Register B Swiss plaster 3D relief + raycasted `photo: true` peel + ISO Braille `.svg` + `120mm` `.stl`).
  6. **`agent-app-pages`:** `apps/web/vite.config.ts`, `apps/web/index.html`, `apps/web/public/fonts/*`, `apps/web/src/styles/f13.css`, `apps/web/src/App.tsx`, `apps/web/src/components/{F13Icons,AppShell,TactileSvgCanvas,AccessibilityDrawer}.tsx`, `apps/web/src/pages/{ExplorePage,LensPage,MapsPage,CommonsPage}.tsx` (1:1 F13 `0px` Swiss UI + WCAG AAA Low-Vision + Screen Curtain).
  7. **`agent-viral-stage`:** `apps/web/src/export/replayExporter.ts`, `apps/web/src/components/ShareFabricateModal.tsx`, `apps/web/src/pages/{FeelPostcardPage,ExperiencePhonePage,ExperienceStagePage,DownloadApkPage}.tsx` (11.5s 9:16 F13 Wonder Reel + `/feel/:id` specimen tray + 100-hand `/stage` projector + `/download` Blueprint QR).
  8. **`agent-mobile-native`:** `apps/web/capacitor.config.ts`, `apps/web/android/` (`MainActivity.kt` origin-checked `onPermissionRequest`, `TactileHapticsPlugin.kt`, `AndroidManifest.xml`, `network_security_config.xml`), `apps/web/ios/` (`TactileHapticsPlugin.swift`, `Info.plist`), `apps/web/src/engine/{nativeHaptics,nativeHapticsWeb}.ts`, `.github/workflows/{ci,build-apk,build-ios}.yml`, `Dockerfile`, `.dockerignore`, `fly.toml`.
- **Stage 2 — `agent-security-qa` (Verification, Seeding & Aikido 0-Vuln Gate):**
  - Writes & runs Vitest suites (`svgSanitizer.test.ts` 18+ XSS/DoS cases, `schemas.test.ts`, `brailleAndFourier.test.ts`, `routes.test.ts`), Playwright + `@axe-core/playwright` E2E (`smoke.spec.ts` incl. F13 `0px`/zero-emoji/WCAG checks), runs `npm run verify` + Aikido Security scan (0 vulnerabilities across all 6 categories), pre-bakes 12 Commons plates + 4 sanitized SVGs in `docs/examples/`, and syncs `README.md` with full model/API documentation.
