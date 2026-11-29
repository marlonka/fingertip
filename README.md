<p align="left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/brand/fingertip-wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/brand/fingertip-wordmark-light.svg" />
    <img alt="Fingertip — Tactile Vector Explorer" src="./docs/brand/fingertip-wordmark-light.svg" width="360" />
  </picture>
</p>

**Feel educational illustrations and building floor plans with your fingertips.**

*English-only, menu-free, voice-controlled tactile vector graphics powered by **Gemini 3.8 Live**, **Gemini 4 Neon**, **F13 Espresso**, **Gradium**, 120Hz silent-paper ridge haptics, voice-controlled `1x` / `3x` zoom, and Android TalkBack direct-touch.*

Engineered end-to-end with **Gemini 4 Neon** in **Google Antigravity** by **Team Ship Happens** for the **Big Berlin Hackathon 2026** (TECH EUROPE), targeting **F13 Main Track**, **Google DeepMind ("Best Use of Gemini")**, **Aikido Security ("Most Secure Build")**, and **Gradium**.

- **Live Demo (Google Cloud Run · `europe-west3`):** https://fingertip-geslr34juq-ey.a.run.app
- **Android APK (Pixel 11 Pro LRA Optimized):** https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk

[Two Core Features](#two-core-features) · [Architecture & Stack](#shipped-architecture-and-tech-stack) · [Dual-Voice Engine](#dual-voice-architecture-gemini-38-live--gradium) · [Security](#security-and-verification-proof) · [Quickstart](#local-setup-and-quickstart)

---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/hero-tactile-explorer-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/images/hero-tactile-explorer-light.svg" />
    <img alt="Fingertip smartphone tactile vector explorer displaying a semantic Human Heart plate with fingertip touch ripple, haptic response, and spoken narration" src="./docs/images/hero-tactile-explorer-light.svg" width="100%" />
  </picture>
</p>

## The Problem

Blind and visually impaired students wait weeks for specialists to hand-craft a single tactile textbook diagram, and visitors entering an unfamiliar university or public building have no independent way to feel the posted 2D floor plan or locate rooms, stairs, and emergency exits. Flat pixel images lock spatial knowledge behind glass that screen readers can only compress into a short verbal summary, stripping away geometry, proportions, and independent spatial exploration.

---

## Two Core Features

Fingertip strips away menus, settings drawers, and multi-tab chrome that fight screen readers. The app opens directly into a **pure `#FFFFFF` edge-to-edge tactile canvas (`>92%` of the viewport)** controlled entirely by natural English voice dialogue and touch.

### 1. Education — Voice-Requested Interactive Tactile Illustrations
- Ask **Gemini 3.8 Live** naturally (*"Draw a human heart"*, *"Show me a plant cell"*, *"Let me feel the Brandenburg Gate"*, *"Explain the aortic arch"*).
- Gemini 3.8 Live invokes the non-blocking `draw_illustration` tool, **Gemini 4 Neon** (`thinking_level: 'medium'`) compiles a clean blind-first prompt, **F13 Espresso** synthesizes a tall 9:16 raised-line vector SVG (`labels: false`, bold extra-thick unbroken outer outline ~3.5x heavier than crisp thinner interior landmark lines, zero text or hatching clutter), and **Gemini 4 Neon** binds every anatomical or structural part into semantic `livingAid.regions`.
- Slide one finger across silent paper to feel thick outer walls and crisp inner contours while **Gradium** reads concise part labels under your fingertip.

### 2. Camera — 2D Building Floor Plans & Maps with Legends (Orientation & Security)
- Say *"Open the camera"* to launch the full-screen F13 viewfinder (`FloorPlanCameraOverlay`), point at a posted **2D building or university floor plan**, and say *"Capture"* (or tap anywhere on the viewfinder).
- **F13 Espresso** (`TACTILE_FLOORPLAN_DIRECTIVE`, `referenceImage`, `labels: false`) converts the photographed map into a clean top-down 2D raised-line architectural SVG: thick unbroken exterior building walls paired with crisp thinner interior room walls, corridors, doorways, stairs, elevators, and emergency exits — zero printed text noise on the tactile lines.
- **Gemini 4 Neon** (`thinking_level: 'medium'`) simultaneously inspects the **original 1600px floor-plan photograph** (including its printed map legend and room numbers) alongside the sanitized Espresso SVG geometry and maps every room, corridor, staircase, elevator, restroom, entrance, and emergency exit onto `livingAid.regions`.
- Slide your finger across the rooms while **Gradium** speaks each room name and legend label instantaneously, and ask **Gemini 3.8 Live** orientation or safety questions (*"Where is the nearest emergency exit?"*, *"Zoom in on Room 204"*).

### Voice-Controlled `1x` / `3x` Zoom + 120Hz Pinch-to-Zoom
- Say *"Zoom in"* or *"Zoom in on the main entrance"* -> Gemini 3.8 Live calls `zoom_in` to snap cleanly to **`3x` magnification** centered on the named room/part (or current fingertip), revealing sharper room boundaries and fine interior detail corridors.
- Say *"Zoom out"* or *"Original size"* -> Gemini 3.8 Live calls `zoom_out` to return to **`1x` full-plate overview**.
- Two-finger `1x–8x` pinch-to-zoom remains active at 120Hz with infinite-resolution vector distance queries at `>= 2.0x`.

---

## Dual-Voice Architecture (Gemini 3.8 Live + Gradium)

Fingertip separates conversational intelligence from ultra-fast touch narration so each voice engine plays to its strength without ever colliding or triggering feedback loops:

| Role | Engine | Why |
| --- | --- | --- |
| **Conversational Voice Companion & App Control** | **Google DeepMind `gemini-3.8-live`** (native WebSocket via server-locked `v1beta` ephemeral tokens) | Full-duplex natural English dialogue, instant barge-in, context compression, session resumption, and 7 `NON_BLOCKING` tools (`draw_illustration`, `open_camera`, `capture_floor_plan`, `close_camera`, `zoom_in`, `zoom_out`, `describe_current_plate`) |
| **Fast Touch-Driven Region & Room Narration** | **Gradium Realtime TTS** (`api.gradium.ai`, WS -> REST WAV -> HTML5 -> Web Speech cascade) | Ultra-low-latency 1–3 word part names and floor-plan room/legend callouts as the finger glides over raised contours |
| **Anti-Gradium-Echo Hardware + Protocol Arbitration** | `GeminiLiveClient` + `live-mic-capture.js` AudioWorklet + `TactileSessionController` | Whenever Gradium speaks a touched room/part name, the client immediately mutes the 16 kHz mic AudioWorklet, sends `{ realtimeInput: { audioStreamEnd: true } }` to Gemini Live, and holds a `260 ms` acoustic hangover so Gradium never tricks Gemini. Conversely, whenever Gemini 3.8 Live speaks, Gradium touch speech yields immediately while 100% of tactile haptics and earcons stay active |

---

## Why Native Vector Graphics Are Essential

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/raster-vs-vector-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/images/raster-vs-vector-light.svg" />
    <img alt="Comparison of a flat raster JPEG image versus an F13 Espresso native semantic SVG with zoom-proof geometric boundaries" src="./docs/images/raster-vs-vector-light.svg" width="100%" />
  </picture>
</p>

A flat JPEG or PNG contains no geometric boundary between an exterior building wall, an interior corridor, or an aortic arch. Native F13 Espresso vector generation provides crisp paths and zoom-proof `getScreenCTM().inverse()` coordinates that drive silent-paper ridge haptics, `256x256` distance fields, infinite-resolution `3x`/`8x` zoom, and room-by-room spoken legends from one sanitized SVG.

---

## Shipped Architecture and Tech Stack

```mermaid
flowchart LR
    U["Blind or Low-Vision User\n(Voice · Touch · Camera · TalkBack)"] --> WEB["Fingertip Web & Capacitor 8 Android APK\n(React 19 · Vite 8 · Tailwind 4 · Menu-Free English UI\nGeminiLiveClient 16kHz/24kHz · 120Hz TactileSessionController\nVoice 1x/3x Zoom + Pinch LOD · TalkBackBridge)"]

    WEB <-->|Server-Locked Ephemeral Token WSS| LIVE["Google DeepMind Gemini 3.8 Live\n(models/gemini-3.8-live · Native Audio\n7 NON_BLOCKING Tools · Barge-In · Resumption)"]

    subgraph SEC["Server-Side Security Boundary (Google Cloud Run · europe-west3)"]
        API["Hono 4 Backend (Node 26.13.1)\nCSP/HSTS/CORS · Split Rate Limiters · ft_judge Auth\n6-Layer saxes SVG Sanitizer · SafeHttpClient SSRF Guard\nnode:sqlite (WAL · BLOB Photos · FIFO Captures)"]
    end

    WEB <--> API
    API --> NEON["Google DeepMind Gemini 4 Neon (medium)\n(v1 Interactions API · store:false\nEspresso Prompt Compiler · Floor-Plan Legend Binder)"]
    API --> F13["F13 Espresso API\n(9:16 Educational Outlines · 2D Floor-Plan Reference Drawings\nEspressoQueue + SHA-256 SingleFlight)"]
    API <--> GRA["Gradium Realtime TTS\n(api.gradium.ai Short-Lived WS Tokens · REST /speak)"]
    API --> TAV["Tavily Grounding\n(Optional Factual Context for Educational Diagrams)"]
```

### Exact Tech Stack and Verification Metrics

| Layer | Shipped Implementation (Verified on `main`) |
| --- | --- |
| **AI Models (Streamlined 2-Model Stack)** | **`gemini-3.8-live`** (all real-time voice conversation & 7 `NON_BLOCKING` tools via server-locked `v1beta` ephemeral tokens) + **`gemini-4-neon` (`thinking_level: 'medium'`)** (server-side Espresso prompt compilation & floor-plan legend/region binding). Legacy `gemini-decision-1` and `gemini-4-hydrogen` fully removed |
| **Vector & Voice Partners** | **F13 Espresso** (`apps/server/src/services/espresso.ts`: `TACTILE_SILHOUETTE_DIRECTIVE` + `TACTILE_FLOORPLAN_DIRECTIVE`, `300s` timeout, `EspressoQueue`, `SingleFlight`) + **Gradium** (`api.gradium.ai` English fast touch narration) |
| **Runtime & Compilers** | Node `26.13.1` LTS (`.nvmrc`, built-in `node:sqlite`), npm workspaces (`packages/shared`, `apps/server`, `apps/web`), dual-pinned **TypeScript `7.0.2` Go compiler + TypeScript `6.0.2` ESLint bridge** |
| **Frontend & Mobile** | React `19.3.1`, Vite `8.4.0`, Tailwind CSS `4.3.5`, Wouter `3.13.0`, Zustand `5.1.0`, RBush `4.0.1`, static CSP-safe AudioWorklets (`/worklets/live-mic-capture.js`, `/worklets/tactile-friction.js`), pure `#FFFFFF` F13 light paper + H5 mark, Capacitor `8.6.3` / `@capacitor/camera` / Android Kotlin `TactileHapticsPlugin.kt` (`USAGE_ACCESSIBILITY` Pixel 11 Pro LRA) + `TalkBackBridgePlugin.kt` |
| **Backend & Cloud Run** | Hono `4.13.22`, `@google/genai 3.6.1`, `saxes 6.0.0`, `zod 4.6.7`, `pino 10.4.0`, `node:sqlite` WAL — deployed to **Google Cloud Run** (`europe-west3`, project `berlinhack26ber-4269`) via SHA-256 digest-pinned non-root Alpine [Dockerfile](./Dockerfile) (`min=1`, `max=1`, `--no-cpu-throttling`, concurrency `600`, timeout `360s`) |
| **120Hz Tactile Engine** | Silent open paper + Weber-Fechner `proximity^1.65` ridge haptic gradient (`computeRidgeHapticProfile`), Pixel 11 Pro double-impact outer wall crossing `[0, 62, 16, 48]` @ `255`, `256x256` Raised-Ink distance field, `1x` / `3x` voice zoom + `1x–8x` pinch zoom-LOD, Android TalkBack direct-touch hover interception |
| **Verified Checks** | `tsc -b` (`0` errors), `eslint . --max-warnings=0` (`0` warnings), **`15` Vitest suites / `246` tests pass** (including `32` `svgSanitizer` XSS/XXE/DoS tests, Gemini 3.8 Live protocol/gate/tool/resumption tests, and TalkBack direct-hover tests), **`0` `gitleaks` leaks**, **`0` Aikido MCP findings** |

---

## Security and Verification Proof

Fingertip targets Aikido Security's **Most Secure Build** track:
- **Zero Client Secrets:** All API keys (`GEMINI_API_KEY`, `ESPRESSO_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`) stay strictly server-side; the client only receives single-use server-locked Gemini Live ephemeral tokens (`POST /api/live/token` with `Cache-Control: no-store`, `10s` bounded timeout, 8 KB body limit, 20/min/IP rate limit, judge-unlock gate, and zero token logging).
- **Strict CSP & Zero `Blob` Workers:** `script-src 'self'`, `worker-src 'self'` (static `/worklets/live-mic-capture.js`), `object-src 'none'`, `frame-ancestors 'none'`, `connect-src` restricted to `'self'`, `api.gradium.ai`, and `wss://generativelanguage.googleapis.com`.
- **OWASP LLM01 Prompt-Injection Boundaries:** All untrusted plate metadata, photographed floor-plan text, and mid-session `[CONTEXT]` updates are fixed-point stripped and wrapped in explicit `<untrusted_data>` tags.
- **6-Layer `saxes` SVG Sanitizer + Magic-Byte Verification:** Rejects `<script>`, `<foreignObject>`, `<style>`, inline `style`, SMIL animations, remote URIs, XXE `<!DOCTYPE>`, and disguised SVG image uploads; mounts SVGs client-side strictly via `DOMParser('image/svg+xml')`.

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
   Populate `ESPRESSO_BASE_URL`, `ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, and `TAVILY_API_KEY` inside `.env`.
3. **Run checks and build:**
   ```bash
   ./scripts/check-env.sh --strict
   npm run verify
   ```
4. **Start local dev servers (Hono API on `:3000`, Vite SPA on `:5173`):**
   ```bash
   npm run dev
   ```

---

## Team — Ship Happens

- **Florian Kohlhase** ([@flo-kohl](https://github.com/flo-kohl)) — Captain
- **Marlon Kaulich** ([@marlonka](https://github.com/marlonka))

Built in Berlin at the **Big Berlin Hackathon** (TECH EUROPE, November 28–29, 2026).

## License

Released under the [MIT License](./LICENSE).
