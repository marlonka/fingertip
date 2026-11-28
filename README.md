# Fingertip

**Feel diagrams, images, and maps with your fingertips.**

*Voice-first tactile vector graphics, silent open paper with 2-tier outer-line & raised-ink audio-haptics, and real-time voice guidance that let blind and visually impaired people explore visual information independently.*

Built end-to-end with **Gemini 4 Neon** in **Google Antigravity** by **Team Ship Happens** for the **Big Berlin Hackathon 2026** (TECH EUROPE) — targeting **F13 Main Track**, **Google DeepMind ("Best Use of Gemini")**, **Aikido Security ("Most Secure Build")**, **Gradium**, and **Tavily**.

- **Live Demo (Google Cloud Run · `europe-west3`):** https://fingertip-geslr34juq-ey.a.run.app
- **Blind-First Eyes-Closed Postcard Demo:** https://fingertip-geslr34juq-ey.a.run.app/feel/human-heart
- **Android APK (Pixel 11 Pro LRA Optimized):** https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk

---

## The Problem

Blind and visually impaired students wait **weeks** for specialists to hand-craft a tactile version of a single textbook diagram, anatomical chart, or map. Visual knowledge — from biology and physics to everyday tabletop hazards and pre-walk street layouts — stays locked behind flat pixels that screen readers can only summarize in a sentence or two.

## Our Solution

With **Fingertip**, a blind or visually impaired person simply speaks a request aloud (the always-on hands-free microphone auto-arms on `/` with zero bottom buttons, toggleable in `Menu`) or points their phone camera at a physical scene:

1. **Instant Semantic Vectorization (F13 Espresso)** — Native vector generation (`TACTILE_SILHOUETTE_DIRECTIVE` / `applyTactileOutlinePromptStyle`) produces crisp 9:16 vertical raised-line tactile drawings (`labels: false` default, bold unbroken outer contour + 4–8 crisp thinner interior structural landmark lines, zero visual/tactile text clutter, with optional 55-language labels, pixel-aligned `photo: true` overlays, and base64 reference-image redrawing `PNG`/`JPEG`/`WebP` `<= 5 MB`).
2. **Gemini 4 Triad + Millisecond Decisions Gate (Google DeepMind)** — `gemini-decision-1` (`v1beta` Decisions API, 0 output tokens) and conversational intent helpers (`extractDrawableSubject`, `isExplicitTactileFeelIntent`) route every voice or camera turn across 3 lanes in milliseconds; `gemini-4-neon` (`v1` Interactions API with `user_input` multimodal steps, fallback to `gemini-4-hydrogen`) runs 1:1 scene-hazard polygon segmentation, surgical Espresso prompt compilation, and zero-rasterizer `LivingAidSpec` semantic binding; `gemini-4-hydrogen` powers 7-tool `VOICE_AGENT_TOOLS` routing, ear-first fingertip Q&A, and native `google_maps` pre-walk grounding. See [GEMINI_MODELS.md](./GEMINI_MODELS.md) for exact model-to-code mapping.
3. **Explore by Touch, Sound & Haptics (60–120Hz Hot Path)** — Imperative zero-React-rerender touch physics built around **Raised Ink on Silent Paper**:
   - **Silent open space** — Blank paper is 100% silent (zero background static friction hiss or continuous abstract drone).
   - **Max-power 2-tier outer-line haptics & display simplification** — `TactileEdgeIndex` (`svgPath2dExtractor.ts`, 4 outer / 20 explicit outer / 8 inner contours) + `simplifySvgForTactileDisplay` / `autoFrameSvgViewBox` (`svgDomUtils.ts`) + Pixel 11 Pro `TactileHapticsPlugin.kt` (`USAGE_ACCESSIBILITY` full-power double-impact `[0, 62, 16, 48]` @ 255 outer wall hit & `36ms` @ 255 / `3.6mm` outer ridge glide vs. `26ms` @ 165–195 inner structural divider, `edgeHit`/`boundaryTick`) and resonant audio (`playOuterEdgeContact`, `playOuterRidgePulse`, `playInnerEdgeTap`).
   - **True-Ink `256×256` Distance Field & Raised-Wire Trace** — `TactileField` (`tactileField.ts` via `SvgSemanticizer`) builds O(1) distance/fill/region grids with shared-`pathId` disambiguation (for the real Espresso 8-region `human-heart` & 6-region `acoustic-guitar`), multi-element structure coverage (e.g. Brandenburg Gate's 6 columns + 5 silent gaps), and 0-ID live Espresso SVG support; paired with Desmos-style Y-pitch (`220–660 Hz`) / X-pan raised-wire trace with smooth shoulder roll-off (`updateRidgeTrace`), enter/exit step transitions (`playStepTransition`), 16px stitched ridge haptics (`fireRidgeStitch`), prompt velocity-gated landmark naming, and **Single-Part Stencil** touch isolation (`setIsolatedRegion` silencing sibling parts at true `viewBox` coordinates).
   - **Intuitive living specials** — Karplus-Strong plucked guitar strings, continuous chart LUT pitch + ruler ticks, hot/caution hazard pulses, and optional cardiac heartbeat.
4. **Real-Time Voice Narration (Gradium)** — Server-minted short-lived single-use tokens (`POST /api/voice/token`) plus server-side Gradium REST proxies (`POST /api/voice/speak` WAV TTS [8 KB cap] & `POST /api/voice/transcribe` STT [5 MB cap]) drive bilingual (DE/EN) `<flush>` barge-in TTS, session voice onboarding, and `gradiumClient.ts`'s resilient `WS -> REST WAV -> HTML5 Audio -> Web Speech` audio cascade with automatic `AudioContext.resume()`.
5. **Live Factual Grounding (Tavily)** — Parallel `search()` and `2.0s`-capped `extract()` inject verified citations into live charts and fetch Berlin BVG elevator status alerts for pre-walk cognitive maps.
6. **Physical Fabrication & Shared Tactile Experiences** — Export any plate directly to **DIN 32976 Marburg Medium** A4 300 DPI swell-paper SVG/PDF, **120mm 3D-printable STL**, anti-spoiler `/feel/:id` tactile postcards, or a live 300-phone `/stage` ↔ `/experience` auditorium WebSocket session.

### Why Native Vector Graphics Are Essential

You cannot build tactile exploration on top of a JPEG or PNG. A raster image has no geometric boundary between the left ventricle and the aorta. **Native vector generation is the breakthrough**: crisp paths, semantic regions, and zoom-proof `getScreenCTM().inverse()` coordinates drive 2-tier outer/inner edge haptics, true-ink distance fields, contextual voice narration, and physical swell-paper printing from one sanitized SVG.

---

## Shipped Architecture & Tech Stack

```mermaid
flowchart LR
    U["User (Touch + Voice + Camera)"] --> WEB["Fingertip Web & Capacitor 8 Android APK\n(React 19 · Vite 8 · Tailwind 4 · TactileEdgeIndex + 256x256 TactileField · Web Audio · Lazy Three.js)"]
    WEB <--> API["Hono 4 Backend on Google Cloud Run (europe-west3)\n(Node 26 · node:sqlite · saxes 6-layer SVG Sanitizer · 300-phone WS Hub)"]

    API --> GEM["Google DeepMind Gemini 4 Triad\n(gemini-decision-1 v1beta · gemini-4-neon · gemini-4-hydrogen · Google Maps)"]
    API --> TAV["Tavily\n(Parallel Search + 2s Extract · Live Charts & BVG Elevator Alerts)"]
    API --> F13["F13 Espresso\n(9:16 Raised-Line SVGs + Optional Labels / Aligned photo:true / Reference Images)"]
    API <--> GRA["Gradium Realtime Voice\n(Short-Lived WS Token Broker + REST /speak & /transcribe Proxy)"]
    API --> FAB["DIN 32976 Swell-Paper SVG · 120mm 3D STL · /feel/:id Postcards"]
```

| Layer | Shipped Implementation |
| --- | --- |
| **Runtime & Monorepo** | Node `26.13.1` LTS (`node:sqlite` built-in), npm workspaces (`packages/shared`, `apps/server`, `apps/web`), TypeScript `5.9.3` strict |
| **Frontend & Mobile** | React `19.3.1`, Vite `8.4.0`, Tailwind CSS `4.3.5`, Wouter, Zustand, `RBush` (`TactileEdgeIndex` + `256×256` `TactileField`), Web Audio synthesis, lazy Three.js 3D relief (`<= 110 KiB` gz critical-path JS budget), pure F13 `f13-signature` `#FFFFFF` light-paper lock + **H5** brand mark (`FingertipMark`, `favicon.svg`, Android adaptive launcher), Capacitor `8.6.3` Android APK + Pixel 11 Pro 2-tier LRA Kotlin / Swift CoreHaptics plugins & white system-bar/cutout/IME insets |
| **Backend & Realtime** | Hono `4.13.22`, `saxes 6.0.0` allowlist SVG re-serializer, `zod 4.6.7`, `ws 8.23.0` (`N->1` 300-phone hub at 12Hz→30Hz with `timingSafeEqual` stage auth), SSE with `5s` heartbeat |
| **Primary Cloud Host** | **Google Cloud Run** (`europe-west3` Frankfurt, GCP project `berlinhack26ber-4269`) — SHA-256 digest-pinned `node:26.13-alpine` multi-stage [Dockerfile](./Dockerfile), locked to single warm instance (`min=1, max=1`, CPU always allocated, concurrency `600`, timeout `360s`, `DB_PATH=/tmp/fingertip.sqlite`) so all 300 WebSocket phones share one `ExperienceHub` and SQLite store. [fly.toml](./fly.toml) preserved as secondary NVMe host. |
| **AI & Partner APIs** | `@google/genai 3.6.1` (`gemini-decision-1`, `gemini-4-neon`, `gemini-4-hydrogen`, native `google_maps` grounding), F13 Espresso (`ESPRESSO_BASE_URL`, `300s` timeout, `maxRetries: 0`, `TACTILE_SILHOUETTE_DIRECTIVE`), Gradium (`api.gradium.ai` WS token broker + REST `/api/voice/speak` & `/api/voice/transcribe` proxy), Tavily (`search` + `extract`) |

### Routes Shipped (All 8 Verified with Playwright + `@axe-core/playwright` WCAG 2.2 AA/AAA)

- `/` — **Explore (Always-On Voice-First Blind Canvas)**: Slim `44px` header (`H5` mark + `Menu` drawer), `>88%` (~95%) full-viewport simplified pure-white tactile canvas (`fillHeight`, `showControls={false}`, `textCount === 0`, zero bottom speech button), and a razor-thin `4px` always-on voice status hairline (`data-voice-agent-indicator="true"`) powered by hands-free PCM RMS turn detection + anti-echo guard and session voice onboarding. All secondary controls (`Type what to feel`, 7 workspace links, Language, `Voice settings`, `Always-on microphone: On/Off`, `Mute voice`, `Export DIN 32976 / STL`, `Unlock live generation`) live cleanly inside the `Menu` drawer.
- `/lens` — **Lens**: Static scene camera capture → Gemini 4 1:1 hazard polygons (hot mugs, spills, flat buttons) + optional Espresso drawing/diagram upgrade
- `/maps` — **Maps**: Pre-walk cognitive maps with Google Maps grounding, clock-face landmarks, and live Berlin BVG elevator outage alerts (never for live street crossing)
- `/commons` — **Commons**: 12 pre-baked offline-resilient tactile plates (zero-latency fallback even without Wi-Fi, including the real Espresso `human-heart` anatomical plate [8 regions, `-189 -332 387 561`] and 9:16 `acoustic-guitar` [6 regions, `0 0 360 580`])
- `/feel/:id` — **Living Tactile Postcards**: Anti-spoiler eyes-closed Register B specimen tray (4 inner fiducials) with Accessible Region List, keyboard stepping, and HTML-escaped SSR Open Graph metadata
- `/experience` & `/stage` — **Live Auditorium Sync**: Up to 300 audience phones streaming quantized touch coordinates to a single authenticated localized dark `#222222` stage projector
- `/download` — **Android APK**: Direct download + QR code pointing to rolling GitHub Release `apk-latest`

---

## Security & Verification Proof (Aikido 0-Vulnerability Posture)

- **Zero client secrets:** All partner keys stay strictly server-side; only `VITE_API_BASE_URL` is permitted in client builds (verified in CI against `apps/web/dist`). Billable routes — including `POST /api/voice/token`, `POST /api/voice/speak` (8 KB cap), and `POST /api/voice/transcribe` (5 MB MIME-checked cap) — sit behind rate limiting and judge-unlock auth.
- **6-layer `saxes` SVG sanitizer + client `DOMParser` allowlist:** Strips `<script>`, `<foreignObject>`, `<style>`, `on*`, `<use>`, `<image>`, `<a>`, SMIL, XXE `<!DOCTYPE>`/`<!ENTITY>`, and external URLs; prefixes all IDs with `ft_<diagramId>_`; zero `dangerouslySetInnerHTML` or `.innerHTML`.
- **Parameterized SQLite & SSRF guards:** All `node:sqlite` queries (including BLOB photo storage) are parameterized; outbound HTTP enforces explicit timeouts, `https://` allowlists, and RFC1918/link-local/`fc00::/7` IP blocking.
- **Automated Quality & Security Gates:** `npm run verify` (`tsc -b`, `eslint --max-warnings=0`, full Vitest unit/security/tactile-field suites, production builds, `npm audit` = 0 vulns), Playwright + `@axe-core/playwright` E2E suite (desktop + mobile, `f13-signature` light-paper lock even under OS dark mode, `>88%` `/` stage + `4px` always-on voice hairline + `textCount === 0` simplified SVG invariants, `/feel/human-heart` Register B tray & Region list, and 200% zoom reflow), Aikido MCP SAST/OSS = **0 findings**, `gitleaks` = **0 leaks**, SHA-pinned GitHub Actions (`CI`, `Build Android APK`, `Security Gates`, `Secret Scan`).

See [SECURITY.md](./SECURITY.md), [GEMINI_MODELS.md](./GEMINI_MODELS.md), [docs/ARCHITECTURE-AND-PACKAGES.md](./docs/ARCHITECTURE-AND-PACKAGES.md), and [docs/examples/](./docs/examples/).

---

## Built with Gemini 4 Neon in Google Antigravity

Fingertip was engineered end-to-end by **Team Ship Happens** (Marlon Kaulich & Florian Kohlhase) using **Gemini 4 Neon** inside **Google Antigravity** — from initial architecture and shared contracts through native mobile haptics, security hardening, accessibility verification, and production deployment.

- **Full-Stack Web & Server Monorepo:** Built across `packages/shared`, `apps/server` (Hono 4, `node:sqlite`, 300-phone WebSocket hub, Gemini 4 / F13 Espresso / Gradium WS+REST / Tavily pipelines), and `apps/web` (React 19, Vite 8, `TactileEdgeIndex` + `256×256` `TactileField` distance field, silent-paper raised-ink Web Audio synthesis, lazy Three.js relief, and DIN 32976 / STL fabrication).
- **Native Pixel 11 Pro Capacitor & Kotlin Layer:** Authored the Capacitor 8 Android wrapper (`MainActivity.kt` white system bars + `systemBars | displayCutout | ime` insets, H5 adaptive launcher icon) and custom `TactileHapticsPlugin.kt` max-power 2-tier LRA driver (`USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255 outer wall & `36ms` @ 255 glide vs. `26ms` @ 165–195 inner dividers, `edgeHit`/`boundaryTick`) alongside automated GitHub Actions APK builds (`apk-latest`).
- **Aikido Zero-Vulnerability Hardening:** Implemented the 6-layer `saxes` SVG allowlist re-serializer, client `DOMParser` mounting, strict CSP/SSRF guards, parameterized SQLite queries, and Aikido MCP SAST/OSS + `gitleaks` gates to maintain zero findings.
- **Multi-Agent `/swarm` Code Quality & Design Reviews:** Orchestrated parallel specialist `/swarm` agents in Google Antigravity for adversarial security and correctness audits, F13 Swiss visual-system reviews, dead-code simplification, and living knowledge-graph synchronization (`docs/knowledge-graph/`).
- **Playwright WCAG 2.2 AA/AAA Verification:** Authored and executed Playwright + `@axe-core/playwright` suites across all 8 routes (desktop and mobile viewports, pure `f13-signature` light-paper lock under OS dark mode, simplified `/` tactile SVG invariants, `/feel/human-heart` Region list, and 200% zoom reflow).
- **Google Cloud Run Deployment:** Containerized with a SHA-256 digest-pinned multi-stage `Dockerfile` and deployed to `europe-west3` (`min=1, max=1`, concurrency `600`, `360s` timeout) with live verification against the production endpoint.

---

## Local Setup & Quickstart

1. **Clone & install (Node `26.13.1` LTS):**
   ```bash
   git clone https://github.com/marlonka/fingertip.git
   cd fingertip
   git config core.hooksPath .githooks
   npm ci
   ```
2. **Configure environment variables (owner-only permissions, never commit `.env`):**
   ```bash
   cp .env.example .env
   chmod 600 .env
   ```
   Set `ESPRESSO_BASE_URL`, `ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, and `STAGE_HOST_SECRET` inside `.env`.
3. **Verify hygiene, unit/security tests, and production build:**
   ```bash
   ./scripts/check-env.sh --strict
   npm run verify
   npm run test:e2e
   ```
4. **Run locally:**
   ```bash
   npm run dev
   ```
5. **Android APK:** Automatically built by [.github/workflows/build-apk.yml](./.github/workflows/build-apk.yml) and published to [Releases (`apk-latest`)](https://github.com/marlonka/fingertip/releases/tag/apk-latest).

---

## Team — Ship Happens

- **Florian Kohlhase** ([@flo-kohl](https://github.com/flo-kohl)) — Captain
- **Marlon Kaulich** ([@marlonka](https://github.com/marlonka))

Built in Berlin at the **Big Berlin Hackathon** (TECH EUROPE, Nov 28–29, 2026).

---

## License

Released under the [MIT License](./LICENSE).
