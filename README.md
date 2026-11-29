<p align="left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/brand/fingertip-wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/brand/fingertip-wordmark-light.svg" />
    <img alt="Fingertip — Tactile Vector Explorer" src="./docs/brand/fingertip-wordmark-light.svg" width="360" />
  </picture>
</p>

**Feel diagrams, images, and maps with your fingertips.**

*Voice-first native tactile vector graphics, 120Hz silent-paper ridge haptics, infinite-resolution pinch-to-zoom, Android TalkBack direct-touch, and DIN 32976 Picture-to-Braille for blind and visually impaired explorers.*

Engineered end-to-end with **Gemini 4 Neon** in **Google Antigravity** by **Team Ship Happens** for the **Big Berlin Hackathon 2026** (TECH EUROPE), targeting **F13 Main Track**, **Google DeepMind ("Best Use of Gemini")**, **Aikido Security ("Most Secure Build")**, **Gradium**, and **Tavily**.

- **Live Demo (Google Cloud Run · `europe-west3`):** https://fingertip-geslr34juq-ey.a.run.app
- **Eyes-Closed Tactile Postcard Demo:** https://fingertip-geslr34juq-ey.a.run.app/feel/human-heart
- **Android APK (Pixel 11 Pro LRA Optimized):** https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk

[Architecture](#shipped-architecture-and-tech-stack) · [Gemini 4 Triad](#2-google-deepmind-gemini-4-triad-8-module-architecture) · [API Reference](./docs/API-REFERENCE.md) · [Security](#security-and-verification-proof) · [Verification](#exact-tech-stack-and-verification-metrics) · [Quickstart](#local-setup-and-quickstart)

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/hero-tactile-explorer-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/images/hero-tactile-explorer-light.svg" />
    <img alt="Fingertip smartphone tactile vector explorer displaying a semantic Human Heart plate with fingertip touch ripple, haptic response, and spoken narration" src="./docs/images/hero-tactile-explorer-light.svg" width="100%" />
  </picture>
</p>

## The Problem

Blind and visually impaired students wait weeks for specialists to hand-craft a single tactile textbook diagram, anatomical plate, or neighborhood map. Flat pixel images lock spatial knowledge behind glass that screen readers can only compress into a brief verbal summary, stripping away geometry, relative proportions, and independent spatial discovery.

## Six Shipped Technical Pillars

### 1. Native Semantic Vectorization (F13 Espresso)

Fingertip calls F13 Espresso strictly server-side (`apps/server/src/services/espresso.ts`) to synthesize clean geometric vector plates instead of flat rasters:

- **Blind-First 9:16 Tactile Outlines:** `TACTILE_SILHOUETTE_DIRECTIVE` and `applyTactileOutlinePromptStyle` default `labels: false` and `photo: false`, producing tall upright 9:16 raised-line drawings on pure `#FFFFFF` white with an extra-thick unbroken outer contour (~3.5x heavier than interior lines), 4 to 7 crisp thinner interior landmark lines, and zero text or shading clutter. Optional 55-language labels (`ESPRESSO_LANGUAGES`) and pixel-aligned `photo: true` overlays remain selectable per request.
- **1-Step Likeness-Preserving Photo Drawings:** On `/lens`, selecting `mode: 'espresso_ref'` attaches the verified camera photograph (magic-byte checked `PNG`/`JPEG`/`WebP` `<= 5 MB` base64 data URL inside an `8 MB` body cap) with `TACTILE_REFERENCE_DETAIL_DIRECTIVE` to generate an authentic raised-line portrait or object drawing whose fine interior contours scale cleanly under `2x–8x` pinch-to-zoom.
- **Resilient Dispatch and Deduplication:** Enforces a `300s` explicit timeout, `maxRetries: 0`, `EspressoQueue` (`>= 600ms` dispatch pacing decoupled from bounded 4-way concurrency, max depth `24`, `Retry-After` backoff on `429`), pre-serialization algebraic `8 MB` payload checks, and SHA-256 `SingleFlight` deduplication.

### 2. Google DeepMind Gemini 4 Triad (8-Module Architecture)

All Google DeepMind orchestration is decomposed into an 8-module architecture under `apps/server/src/services/gemini/` (`shared.ts`, `client.ts`, `decisionGate.ts`, `vision.ts`, `espressoPrompt.ts`, `livingAid.ts`, `maps.ts`, `voiceCompanion.ts`) behind a thin facade (`apps/server/src/services/gemini.ts`) on `@google/genai@3.6.1`:

- **`gemini-decision-1` (`v1beta` Decisions API · 0 Output Tokens):** Cached `betaClient` (`6s` HTTP timeout) evaluates up to 7 atomic questions in one forward pass (`utility_category`, `needs_tactile_svg`, `espresso_kind`, `needs_live_web_context`, conditional `user_language` preserving German locale on silent camera snapshots, plus `has_spatial_hazard` and `frame_quality` on photos) with UTF-8 `other` catch-all keys and confidence-gated escalation (`< 0.75`, hazard `> 0.50`, live web `>= 0.65` with confidence `>= 0.55`).
- **`gemini-4-neon` (`v1` Interactions API · Automatic 403 Hydrogen Fallback):** Wraps all multimodal payloads in `v1` `UserInputStep` (`{ type: 'user_input', content: [...] }`), enforces `store: false` on stateless camera and OCR requests, and uses native `response_format` JSON schemas across 5 call sites: 1:1 camera hazard polygon segmentation, high-resolution Picture-to-Braille OCR, surgical Espresso prompt compilation, zero-rasterizer `LivingAidSpec` + `chartLut` binding, and the multi-turn conversational voice companion (`POST /api/voice/converse`).
- **`gemini-4-hydrogen` (`v1` Interactions API):** Drives `< 1s` Lane 1 direct voice answers, stateful touch-anchored finger Q&A (`previous_interaction_id` with same-plate context compaction), single-pass `422` Espresso prompt rephrasing, and native `google_maps` pre-walk cognitive map grounding with structured `response_format` and `https://` `MapsGroundingChunk` citations.

| Routing Lane | Trigger | Primary Models & Partners | Tactile Output |
| --- | --- | --- | --- |
| **Lane 1 — Direct Voice / Braille** | Pure prose, receipts, quick factual Q&A, or `mode: 'braille'` | `gemini-decision-1` -> `gemini-4-hydrogen` or `gemini-4-neon` OCR | `< 1s` spoken reply or macro 1/2-cell DIN 32976 Braille SVG |
| **Lane 2 — 1:1 Hazard Polygons** | Tabletops, hot vessels, spills, flat buttons, or hazard prob `> 0.50` | `gemini-decision-1` -> `gemini-4-neon` (`store: false`) | True `[0..1000]` camera-geometry polygon SVG (`hazard_hot` / `hazard_spill` / `touch_button`) |
| **Lane 3a — Photo Drawing** | Physical objects, portraits, or artworks (`mode: 'espresso_ref'`) | `gemini-4-neon` compiler -> F13 Espresso (base64 ref) -> `bindLivingAidSpec` | Likeness-preserving raised-line SVG with fine zoomable interior contours |
| **Lane 3b — Text-Only Espresso** | Spoken requests, textbook diagrams, charts, or pre-walk maps | `gemini-decision-1` -> optional Tavily / `google_maps` -> F13 Espresso -> `bindLivingAidSpec` | 9:16 raised-line SVG with semantic regions, `flowPaths`, `strings`, or `chartLut` |

See [GEMINI_MODELS.md](./GEMINI_MODELS.md) for the verified line-by-line registry of all 10 live model call sites and [docs/gemini-live-api-prompting-guide.md](./docs/gemini-live-api-prompting-guide.md) for our November 2026 Gemini 3.8 Live voice protocol guide.

### 3. 120Hz Tactile Physics, Zoom-LOD, TalkBack Direct-Touch and Picture-to-Braille

`TactileSessionController.ts` executes an imperative zero-React-rerender 120Hz touch loop built on **Raised Ink on Silent Paper**:

- **Silent Paper and Weber-Fechner Ridge Gradient:** Open paper is 100% silent (zero pink-noise friction or ambient drone). `computeRidgeHapticProfile` (`hapticScheduler.ts`) shapes a steep `proximity^1.65` power curve from full-power outer crest (`0.96 / 48 ms`) and inner crest (`0.78 / 30 ms`) down to shoulder whispers and `null` silence below `0.08`. On Android, `TactileHapticsPlugin.kt` routes all pulses through `VibrationAttributes.USAGE_ACCESSIBILITY` for unattenuated Pixel 11 Pro LRA force: double-impact `[0, 62, 16, 48]` at amplitude `255` on outer wall crossing, proportional outer/inner ridge crests, and a triple-beat rising LRA dock seam when sliding onto the bottom Talk button.
- **256x256 Distance Field and Infinite-Resolution Zoom-LOD (`1x–8x`):** `TactileField` (`tactileField.ts`) pairs with `TactileEdgeIndex` (`svgPath2dExtractor.ts`: `4` outer / `20` explicit outer / `8` inner contours at `1x`, plus up to `64` progressive detail contours revealed at `>= 1.6x`). At `>= 2.0x` zoom, touch physics switches to exact infinite-resolution vector distance queries while imperative `viewBox` updates keep `1x–8x` pinch-to-zoom at 120Hz.
- **Android TalkBack Direct-Touch and Single-Voice Discipline:** `TalkBackBridgePlugin.kt` intercepts `ACTION_HOVER_ENTER/MOVE/EXIT` strictly inside normalized active canvas bounds so blind TalkBack users trace raised lines continuously while TalkBack keeps full navigation of top chrome, `Menu`, dialogs, and the Talk dock. `a11yAnnouncer.ts` enforces three single-voice laws (`ariaNotify` with `#ft-live-*` fallback): mic-silence during capture, canvas-silence while Gradium voice is active, and chrome anti-double-speak.
- **Hybrid Picture-to-Braille:** `extractTextForBraille` feeds structured UTF-8 blocks into our deterministic bilingual compiler (`packages/shared/src/braille.ts`: German DIN 32976 Basisschrift umlauts/ß and English Grade 1), rendering macro 1-cell and 2-cell SVGs with distinct solid-dome (`data-role="braille-dot"`) versus hollow-socket (`data-role="braille-socket"`) touch physics and word/cell navigation in `BrailleReaderBar.tsx`.

### 4. Gradium Realtime Voice

Server-side voice orchestration (`apps/server/src/services/gradium.ts`) authenticates against global host `api.gradium.ai` via `x-api-key` without exposing credentials to clients. `POST /api/voice/token` mints short-lived single-use WebSocket tokens, while `POST /api/voice/speak` (`8 KB` body cap, zero-copy raw 48 kHz WAV bytes) and `POST /api/voice/transcribe` (`5 MB` MIME-checked cap) backstop a 4-tier client audio cascade in `gradiumClient.ts` (`WS -> REST WAV -> HTML5 Audio -> Web Speech`) with automatic `AudioContext.resume()`.

### 5. Tavily Live Factual Grounding

`apps/server/src/services/tavily.ts` runs dual parallel `search()` queries (`4.5s` timeout) plus a `1.7s` server / `2.0s` client `extract()` pass strictly through `SafeHttpClient`, `SingleFlight`, and bounded TTL caches (`2 min` search, `5 min` Berlin BVG transit alerts). Verified `https://` citations ground live charts, finger Q&A, and Berlin S-Bahn/U-Bahn elevator outage alerts on `/maps`.

### 6. Physical Fabrication and 300-Phone Live Stage

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/swell-paper-export-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/images/swell-paper-export-light.svg" />
    <img alt="Three-stage swell-paper tactile export pipeline converting Fingertip interactive SVG to DIN 32976 A4 300 DPI print-ready output and 3D STL relief" src="./docs/images/swell-paper-export-light.svg" width="100%" />
  </picture>
</p>

Every plate exports directly to **DIN 32976 Marburg Medium** A4/Letter 300 DPI swell-paper SVG/PDF (`r = 0.60 mm` pre-swell dot compensating thermal spread to `1.5 mm`, `2.5 mm` BANA white knockout halo, `12 mm` top-right orientation notch), **120 mm 3D-printable STL** relief meshes, anti-spoiler `/feel/:id` tactile postcards, or a live 300-phone `/stage` to `/experience` WebSocket constellation hub (`apps/server/src/ws/experienceHub.ts`).

---

## Why Native Vector Graphics Are Essential

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/raster-vs-vector-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/images/raster-vs-vector-light.svg" />
    <img alt="Comparison of a flat raster JPEG image versus an F13 Espresso native semantic SVG with zoom-proof geometric boundaries" src="./docs/images/raster-vs-vector-light.svg" width="100%" />
  </picture>
</p>

A JPEG or PNG contains no geometric boundary between an aortic arch and a left ventricle. Native vector generation supplies crisp paths, semantic region IDs, and zoom-proof `getScreenCTM().inverse()` coordinates that drive 2-tier ridge haptics, `256x256` distance fields, infinite-resolution `8x` zoom, touch-anchored Gemini Q&A, and physical DIN 32976 printing from one sanitized SVG.

---

## Real Sanitized Output Gallery

Inspect four live sanitized SVG plates checked directly into [docs/examples/](./docs/examples/) (passed through our 6-layer `saxes` allowlist sanitizer with `ft_<id>_` prefixing and accessible `<title>`/`<desc>` semantics):

| Anatomical Diagram (`diagram`) | Musical Instrument (`drawing`) |
| :---: | :---: |
| [<img src="./docs/examples/human-heart.svg" alt="Sanitized F13 Espresso human heart anatomical diagram" width="280" />](./docs/examples/human-heart.svg)<br/>**[human-heart.svg](./docs/examples/human-heart.svg)** · Cardiac chambers, valves, and open-cubic flow paths | [<img src="./docs/examples/acoustic-guitar.svg" alt="Sanitized F13 Espresso acoustic guitar drawing with German labels" width="220" />](./docs/examples/acoustic-guitar.svg)<br/>**[acoustic-guitar.svg](./docs/examples/acoustic-guitar.svg)** · Soundboard, rosette, bridge, and 6 plucked strings |
| **Pre-Walk Cognitive Map (`map`)** | **Live Grounded Data Chart (`chart`)** |
| [<img src="./docs/examples/berlin-mitte.svg" alt="Sanitized Berlin Mitte pre-walk cognitive map" width="280" />](./docs/examples/berlin-mitte.svg)<br/>**[berlin-mitte.svg](./docs/examples/berlin-mitte.svg)** · Spree River, Brandenburg Gate, and clock-face hubs | [<img src="./docs/examples/renewable-chart.svg" alt="Sanitized renewable electricity share tactile line chart" width="280" />](./docs/examples/renewable-chart.svg)<br/>**[renewable-chart.svg](./docs/examples/renewable-chart.svg)** · 2016–2026 renewable share with `chartLut` sonification |

---

## Shipped Architecture and Tech Stack

```mermaid
flowchart LR
    U["Blind or Sighted Explorer\n(Touch · Voice · Camera · TalkBack)"] --> WEB["Fingertip Web & Capacitor 8 Android APK\n(React 19 · Vite 8 · Tailwind 4 · 120Hz TactileSessionController · Zoom-LOD 1x-8x · TalkBackBridge · Braille)"]

    subgraph SEC["Server-Side Security Boundary (Google Cloud Run · europe-west3)"]
        API["Hono 4 Backend (Node 26.13.1)\nCSP/HSTS/CORS · Split Rate Limiters · ft_judge Auth\nsaxes 6-Layer SVG Sanitizer · SafeHttpClient SSRF Guard\nnode:sqlite (WAL · BLOB Photos · FIFO Captures) · 300-Phone WS Hub"]
    end

    WEB <--> API
    API --> GEM["Google DeepMind Gemini 4 Triad\ngemini-decision-1 (v1beta) · gemini-4-neon · gemini-4-hydrogen · google_maps"]
    API --> F13["F13 Espresso\n9:16 Raised-Line SVGs · espresso_ref Photos · EspressoQueue + SingleFlight"]
    API <--> GRA["Gradium Realtime Voice\napi.gradium.ai Short-Lived WS Tokens · Zero-Copy REST /speak & /transcribe"]
    API --> TAV["Tavily Grounding\nParallel Search + 1.7s/2.0s Extract · Live Charts & Berlin BVG Alerts"]
    WEB --> FAB["Physical Fabrication\nDIN 32976 A4/Letter Swell-Paper SVG/PDF · 120mm 3D STL · /feel/:id Postcards"]
```

### Exact Tech Stack and Verification Metrics

| Layer | Shipped Implementation (Verified on `main`) |
| --- | --- |
| **Runtime & Compilers** | Node `26.13.1` LTS (`.nvmrc`, built-in `node:sqlite`), npm workspaces (`packages/shared`, `apps/server`, `apps/web`), dual-pinned **TypeScript `7.0.2` Go compiler (`@fingertip/typescript7`) + TypeScript `6.0.2` ESLint bridge** |
| **Frontend & Mobile** | React `19.3.1`, Vite `8.4.0`, Tailwind CSS `4.3.5`, Wouter `3.13.0`, Zustand `5.1.0`, RBush `4.0.1`, lazy Three.js `0.187.0`, pure `#FFFFFF` `f13-signature` lock + H5 mark, Capacitor `8.6.3` / `@capacitor/camera 8.2.6` / Android Kotlin `TactileHapticsPlugin.kt` + `TalkBackBridgePlugin.kt` |
| **Backend & Realtime** | Hono `4.13.22`, `@google/genai 3.6.1`, `saxes 6.0.0`, `zod 4.6.7`, `ws 8.23.0`, `pino 10.4.0`, `node:sqlite` with cached prepared statements, content-addressed `photos` BLOB table, and FIFO-capped `captures` (`MAX_CAPTURES = 32` / `64 MiB`) |
| **Cloud Production Host** | **Google Cloud Run** (`europe-west3` Frankfurt, project `berlinhack26ber-4269`) — SHA-256 digest-pinned non-root `node:26.13-alpine` multi-stage [Dockerfile](./Dockerfile), locked to single warm instance (`min=1`, `max=1`, `--no-cpu-throttling`, concurrency `600`, timeout `360s`, `DB_PATH=/tmp/fingertip.sqlite`) so all `/ws/experience` phones share one hub and SQLite store. [fly.toml](./fly.toml) retained as NVMe fallback |
| **Verified Performance & Tests** | Critical entry JS **`80.74 KiB gz`** (`<= 110 KiB` budget); lazy `/lens` chunk **`60.44 kB` (`16.89 kB gz`)**; **`14` Vitest test files / `261` tests** (including **`32` `svgSanitizer`** XSS/XXE/DoS tests); **Playwright + `@axe-core/playwright`** WCAG 2.2 AA/AAA across all 8 routes; **`0` `npm audit` vulnerabilities**; **`0` `gitleaks` leaks**; **`0` Aikido MCP findings** |

### All 8 Shipped Routes

| Route | Experience & Verified Contract |
| --- | --- |
| `/` (alias `/explore`) | **Explore (Blind-First Tactile Workspace):** Slim `44px` header (`H5` mark + `Menu` drawer), `~86%` pure `#FFFFFF` edge-to-edge simplified tactile canvas (`fillHeight`, `showControls={false}`), and wide `min-h-[82px]` Push-to-Talk / Tap-to-Talk bottom voice companion dock (`data-voice-agent-bar="true"`, triple-beat LRA dock seam, `< 380ms` quick tap promotes to Tap-to-Talk, `>= 380ms` hold releases to send, Volume Down / `Alt+H` hands-free trigger). Typed prompt, workspace navigation, language, voice settings, DIN 32976 / STL export, and judge unlock live inside `Menu`. |
| `/lens` | **Lens (Camera, Portrait Drawing & Picture-to-Braille):** Live camera viewfinder (`openLiveCameraStream`, front/rear flip, gallery resize fallback) across 5 modes: `Photo drawing` (1-step likeness-preserving `espresso_ref`), `Auto`, `Braille` (DIN 32976 / EN OCR + `BrailleReaderBar`), `1:1 Polygons` (hazard-tagged true geometry), and `Textbook diagram` (Lane 3b text-only transcription). |
| `/maps` | **Maps (Pre-Walk Cognitive Maps):** Parallel `gemini-4-hydrogen` `google_maps` grounding + Tavily Berlin BVG elevator outage alerts rendered as clock-face tactile corridor plates (explicitly framed as pre-walk orientation, never live street crossing). |
| `/commons` (`/commons/:slug`) | **Commons (Offline-Resilient Tactile Library):** 12 pre-baked plates hydrated into SQLite at startup (`human-heart`, `acoustic-guitar`, `berlin-mitte`, `renewable-chart`, `brandenburg-gate`, `berlin-tv-tower`, `plant-cell`, `solar-system`, `espresso-machine`, `dna-double-helix`, `water-cycle`, `germany-map`) served at zero partner API calls. |
| `/feel/:id` | **Living Tactile Postcards:** Anti-spoiler eyes-closed Register B specimen tray with Accessible Region List, keyboard stepping, and HTML-escaped SSR Open Graph metadata that never leaks the subject title prior to reveal. |
| `/experience` | **Live Auditorium Phone:** Audience handset client streaming quantized `[0, 1]` touch coordinates at `<= 12 Hz` over `/ws/experience` with synchronized phase, plate, BPM, and narration broadcasts. |
| `/stage` | **Live Auditorium Stage Projector:** Localized `#222222` dark projector renderer authenticated via `3s` in-frame `timingSafeEqual` handshake over `/ws/stage`, rendering 30Hz constellation heatmaps and host phase/BPM controls. |
| `/download` | **Android APK Installer:** Direct download link and vector QR code pointing to the rolling GitHub Release `apk-latest`. |

---

## Security and Verification Proof

Fingertip targets Aikido Security's **Most Secure Build** track with zero client-exposed secrets, strict CSP (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `HttpOnly; SameSite=Strict` judge cookies verified with `timingSafeEqual(sha256)`, Cloud Run `Fly-Client-IP` anti-spoofing, split cost-tier rate limiters, `SafeHttpClient` SSRF protection (blocking RFC1918, link-local, `100.64/10`, and hex/dotted IPv4-mapped IPv6 addresses), a 6-layer `saxes` SVG allowlist re-serializer paired with client `DOMParser`, parameterized `node:sqlite` queries with `/tmp` FIFO capture eviction, 16-path Pino log redaction, and SHA-pinned GitHub Actions.

| Gate | Command / Workflow | Verified Result |
| --- | --- | --- |
| **Typecheck & Lint** | `npm run typecheck && npm run lint` | 0 TS 7.0.2 errors, 0 ESLint warnings (`--max-warnings=0`) |
| **Unit & Security Suites** | `npm run test` & `npm run test:security` | 14 files / 261 tests pass (32 `svgSanitizer` XSS/XXE/DoS tests) |
| **WCAG 2.2 AA/AAA E2E** | `npm run test:e2e` | All 8 routes pass desktop + mobile Playwright + `@axe-core/playwright` |
| **Bundle & Secret Leak Check** | `npm run build` + `.github/workflows/ci.yml` | `80.74 KiB gz` critical JS; 0 server secret identifiers in `apps/web/dist` |
| **SCA & Supply Chain** | `npm run audit:deps` + `security-gates.yml` | 0 npm audit vulns, OSV-Scanner `v2.7.1`, Aikido Safe Chain `1.5.30` |
| **Secret & Policy Scan** | `./scripts/check-env.sh --strict` + `secret-scan.yml` | 0 `gitleaks` leaks across history, staged, and working tree; 40-char SHA pins |

---

## Built with Gemini 4 Neon in Google Antigravity

Fingertip was designed, built, audited, and deployed end-to-end by **Team Ship Happens** using **Gemini 4 Neon** inside **Google Antigravity**:

- **Full-Stack TypeScript Monorepo:** Built across `packages/shared`, `apps/server`, and `apps/web` with TypeScript 7.0.2 Go typechecking, zero ESLint warnings, and shared Zod contracts.
- **Native Pixel 11 Pro Kotlin Layer:** Authored Capacitor 8 Android integration (`MainActivity.kt` origin-locked WebView permissions and white edge-to-edge insets, `TactileHapticsPlugin.kt` `USAGE_ACCESSIBILITY` LRA waveforms, `TalkBackBridgePlugin.kt` direct-touch hover bridge) and automated `apk-latest` CI releases.
- **Multi-Agent `/swarm` Audits and Simplification:** Orchestrated parallel Google Antigravity `/swarm` specialists for adversarial OWASP/Aikido audits, DeepMind API idiom verification, F13 Swiss editorial reviews, dead-code removal, and knowledge-graph synchronization (`docs/knowledge-graph/`).
- **Playwright WCAG 2.2 AA/AAA and Cloud Run Deployment:** Verified accessibility across all 8 routes and deployed a SHA-256 digest-pinned non-root Alpine container to Google Cloud Run (`europe-west3`).

---

## Local Setup and Quickstart

1. **Clone and install (Node `26.13.1` LTS):**
   ```bash
   git clone https://github.com/marlonka/fingertip.git
   cd fingertip
   git config core.hooksPath .githooks
   npm ci
   ```
2. **Configure server-side environment variables (owner-only permissions, never commit `.env`):**
   ```bash
   install -m 600 .env.example .env
   ```
   Populate `ESPRESSO_BASE_URL`, `ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, and `STAGE_HOST_SECRET` inside `.env` (see [docs/API-REFERENCE.md](./docs/API-REFERENCE.md#5-environment-variables-reference)).
3. **Run security hygiene, unit/security suites, production builds, and Playwright E2E:**
   ```bash
   ./scripts/check-env.sh --strict
   npm run verify
   npm run test:security
   npm run test:e2e
   ```
4. **Start local dev servers (Hono API on `:3000`, Vite SPA on `:5173`):**
   ```bash
   npm run dev
   ```

---

## Documentation Map

| Document | Audience & Scope |
| --- | --- |
| [GEMINI_MODELS.md](./GEMINI_MODELS.md) | Google DeepMind judges — 8-module architecture, all 10 live model call sites, Decisions API calibration, OWASP LLM guards |
| [SECURITY.md](./SECURITY.md) | Aikido Security judges — defense-in-depth matrix, 6-layer `saxes` sanitizer, SSRF/WS/SQLite/WebView controls, CI gates |
| [docs/API-REFERENCE.md](./docs/API-REFERENCE.md) | Engineers & evaluators — all 18 HTTP/SSE endpoints, 2 WebSocket channels, partner wire contracts, tactile physics, env vars |
| [docs/ARCHITECTURE-AND-PACKAGES.md](./docs/ARCHITECTURE-AND-PACKAGES.md) | Full monorepo layout, exact package manifest, and architectural invariants |
| [docs/gemini-live-api-prompting-guide.md](./docs/gemini-live-api-prompting-guide.md) | Gemini 3.8 Live voice prompting and non-blocking tool protocol reference |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Local hooks, trunk-based workflow, Conventional Commits, and pre-push verification |

---

## Team — Ship Happens

- **Florian Kohlhase** ([@flo-kohl](https://github.com/flo-kohl)) — Captain
- **Marlon Kaulich** ([@marlonka](https://github.com/marlonka))

Built in Berlin at the **Big Berlin Hackathon** (TECH EUROPE, November 28–29, 2026).

## License

Released under the [MIT License](./LICENSE).
