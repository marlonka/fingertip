<p align="center">
  <img src="./docs/brand/fingertip-icon.svg" width="128" height="128" alt="Fingertip H5 app icon: pure white tile with subtle corner fiducial dots featuring the black F13 Espresso tactile hand reaching toward a Signal Yellow contact orb and tactile sonar arc." />
</p>

<h1 align="center">Fingertip</h1>

<p align="center">
  <b>Feel educational illustrations with your fingertips.</b><br />
  <i>"Pixels are flat glass. Vectors have edges."</i> English-only, menu-free, voice-controlled tactile vector graphics powered by <b>Gemini 3.8 Live</b>, <b>Gemini 4 Neon</b>, <b>F13 Espresso</b>, <b>Gradium</b>, 120Hz silent-paper ridge haptics, voice-controlled <code>1x</code> / <code>3x</code> zoom, and Android TalkBack direct-touch.<br />
  <i>Engineered end-to-end with <b>Gemini 4 Neon</b> in <b>Google Antigravity</b> by <b>Team Ship Happens</b> for the <b>Big Berlin Hackathon 2026</b> (TECH EUROPE).</i>
</p>

<p align="center">
  <img alt="Big Berlin Hack 2026" src="https://img.shields.io/badge/Big%20Berlin%20Hack-2026-111111?style=flat-square" />
  <img alt="F13 Track: Visualize Anything" src="https://img.shields.io/badge/F13%20Track-Visualize%20Anything-FFCF22?style=flat-square" />
  <img alt="Status: Shipped Build" src="https://img.shields.io/badge/Status-Shipped%20Build-555555?style=flat-square" />
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-555555?style=flat-square" /></a>
  <br />
  <a href="./SECURITY.md"><img alt="Security: Aikido 0-Vuln Target" src="https://img.shields.io/badge/Security-Aikido%200--Vuln%20Target-111111?style=flat-square" /></a>
  <a href="#partner-technologies--apis"><img alt="Core Stack: F13, Gemini, Gradium, Tavily" src="https://img.shields.io/badge/Core%20Stack-F13%20%C2%B7%20Gemini%20%C2%B7%20Gradium%20%C2%B7%20Tavily-555555?style=flat-square" /></a>
  <a href="https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk"><img alt="Android APK: Pixel 11 Pro LRA" src="https://img.shields.io/badge/Android%20APK-Pixel%2011%20Pro%20LRA-555555?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://fingertip-geslr34juq-ey.a.run.app"><img alt="Try Fingertip Live on Google Cloud Run" src="https://img.shields.io/badge/Try%20Fingertip%20Live-Cloud%20Run%20europe--west3-111111?style=for-the-badge" height="38" /></a>
  <br />
  <sub>
    <b>Live Web App:</b> <a href="https://fingertip-geslr34juq-ey.a.run.app">fingertip-geslr34juq-ey.a.run.app</a> ·
    <b>Android APK (Pixel 11 Pro LRA):</b> <a href="https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk">Download fingertip.apk (apk-latest)</a>
  </sub>
</p>

<p align="center">
  <a href="#the-30-second-eyes-closed-demo">30-Second Demo</a> ·
  <a href="#why-native-vector-graphics-are-essential">Why Native SVG</a> ·
  <a href="#generated-by-fingertip">Real SVG Outputs</a> ·
  <a href="#architecture--data-flow">Architecture</a> ·
  <a href="#dual-voice-engine-gemini-38-live--gradium">Dual-Voice Engine</a> ·
  <a href="#partner-technologies--apis">Partner Stack</a> ·
  <a href="#security--privacy-by-design">Security</a> ·
  <a href="#status-local-setup--environment">Setup</a>
</p>

<table>
  <tr>
    <td width="33%" valign="top">
      <a href="./docs/images/app-heart-1x.png"><img src="./docs/images/app-heart-1x.png" width="100%" alt="Live Fingertip mobile screenshot showing the pure white menu-free interface with the H5 header mark, Live status, four corner fiducial dots, the bundled F13 Espresso anatomical Human Heart plate with thick black outer vessel walls and thinner interior chambers, and the Signal Yellow 4px bottom voice hairline." /></a>
      <p align="center"><sub><b>Anatomic Heart (<code>1x</code>).</b> Bundled F13 Espresso plate ready on frame 0 · 8 semantic regions.</sub></p>
    </td>
    <td width="33%" valign="top">
      <a href="./docs/images/app-eiffel-1x.png"><img src="./docs/images/app-eiffel-1x.png" width="100%" alt="Live Fingertip mobile screenshot displaying a live-generated upright 9:16 F13 Espresso Eiffel Tower tactile plate from arched base pillars and horizontal decks to the top antenna spire on pure white paper with Signal Yellow active voice hairline." /></a>
      <p align="center"><sub><b>Eiffel Tower (<code>1x</code>).</b> Live voice-requested F13 Espresso render (<code>39.7 s</code>) · 10 semantic regions.</sub></p>
    </td>
    <td width="33%" valign="top">
      <a href="./docs/images/app-guitar-1x.png"><img src="./docs/images/app-guitar-1x.png" width="100%" alt="Live Fingertip mobile screenshot displaying a live-generated upright 9:16 F13 Espresso Acoustic Guitar tactile plate showing bold outer guitar body, round sound hole and rosette, pickguard, bridge, fretted neck, headstock, and six tuning pegs on pure white paper." /></a>
      <p align="center"><sub><b>Acoustic Guitar (<code>1x</code>).</b> Live voice-requested F13 Espresso render (<code>50.6 s</code>) · 9 semantic regions.</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <sub><b>Real unedited mobile screenshots from the shipped app.</b> Pure <code>#FFFFFF</code> F13 Signature paper, whisper-quiet <code>40px</code> header with H5 mark, zero menu chrome, and a <code>4px</code> <code>#FFCF22</code> always-on voice hairline.</sub>
</p>

<table>
  <tr>
    <td width="25%" valign="top">
      <p><b>01 - Voice-first SVG</b></p>
      Menu-free <code>#FFFFFF</code> canvas (<code>&gt;92%</code> viewport) opens on a bundled anatomical heart; <b>F13 Espresso</b> drafts clean upright 9:16 raised-line vectors on demand.
    </td>
    <td width="25%" valign="top">
      <p><b>02 - 120Hz ridge haptics</b></p>
      Open paper stays silent. Weber-Fechner <code>proximity^1.65</code> gradients and Pixel 11 Pro <code>USAGE_ACCESSIBILITY</code> LRA pulses separate outer walls from inner lines.
    </td>
    <td width="25%" valign="top">
      <p><b>03 - Dual-voice engine</b></p>
      <b>Gemini 3.8 Live</b> handles natural English dialogue and 6 non-blocking tools while <b>Gradium</b> reads 1–3 word part labels under your finger with zero echo collisions.
    </td>
    <td width="25%" valign="top">
      <p><b>04 - Zoom &amp; TalkBack</b></p>
      Say <i>"Zoom in on the aortic arch"</i> for <code>3x</code> magnification, pinch <code>1x–8x</code> at 120Hz, and glide continuously under Android TalkBack direct-touch.
    </td>
  </tr>
</table>

---

## The Problem

Text became accessible decades ago; visual education stayed trapped behind flat glass. Blind and visually impaired students still wait weeks for specialists to hand-craft a single tactile textbook diagram, while flat pixel images force screen readers to compress 2D geometry, relative scale, and spatial relationships into a short verbal summary.

Fingertip removes menus, settings drawers, and multi-tab chrome that fight screen readers. The app launches straight onto pure `#FFFFFF` tactile paper controlled entirely by English voice dialogue and touch.

---

## The 30-Second Eyes-Closed Demo

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>01 · Ask Aloud</h3>
      Launch Fingertip with eyes closed — the bundled F13 Espresso <b>Anatomic Heart</b> renders on frame 0 with zero network flash. <kbd>Ask Aloud</kbd>: <i>"Draw the Eiffel Tower"</i> or <i>"Draw an acoustic guitar."</i> While <b>F13 Espresso</b> drafts the upright 9:16 vector, the previous plate hides behind an F13 grey-yellow loading sheet as <b>Gemini 3.8 Live</b> speaks calm 10-second status check-ins.
    </td>
    <td width="33%" valign="top">
      <h3>02 · Trace Silent Paper</h3>
      <kbd>Glide</kbd> one fingertip across the pure white canvas. Blank paper stays 100% silent. Crossing the bold outer silhouette fires a full-power Pixel 11 Pro double-impact LRA pulse (<code>[0, 62, 16, 48]</code> @ <code>255</code>), tapering into crisp inner-line ticks and a <code>220–660 Hz</code> Y-pitched raised-wire trace.
    </td>
    <td width="33%" valign="top">
      <h3>03 · Zoom &amp; Explore in Sync</h3>
      Enter any chamber or landmark and <b>Gradium</b> reads its concise part name immediately while gating Gemini's mic for <code>260 ms</code>. Say <i>"Zoom in on the aortic arch"</i> to snap to <kbd>Zoom 3x</kbd>, <kbd>Pinch 1x–8x</kbd> for infinite-resolution vector distance queries, or say <i>"Stop listening"</i> / <i>"Close the app"</i> (or press <kbd>Volume Down</kbd> / <kbd>Alt+H</kbd>) to pause or exit cleanly.
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="25%" valign="top">
      <a href="./docs/images/app-generating-eiffel.png"><img src="./docs/images/app-generating-eiffel.png" width="100%" alt="Live Fingertip generating stage showing Drawing in the header, four corner fiducial dots, five smooth grey and Signal Yellow bouncy loading dots, and Drafting Eiffel Tower status text on pure white paper." /></a>
      <p align="center"><sub><b>F13 Generating Stage.</b> Previous plate hidden during live Espresso draft.</sub></p>
    </td>
    <td width="25%" valign="top">
      <a href="./docs/images/app-heart-3x.png"><img src="./docs/images/app-heart-3x.png" width="100%" alt="Live Fingertip screenshot zoomed to 3x on the Human Heart aortic arch with Zoom 3x in the header, a crisp 3.0x Reset control, magnified black arterial vessels, and a Signal Yellow fingertip contact dot inside the arch." /></a>
      <p align="center"><sub><b>Heart <code>3x</code> Zoom.</b> Aortic arch + live fingertip contact dot.</sub></p>
    </td>
    <td width="25%" valign="top">
      <a href="./docs/images/app-eiffel-3x.png"><img src="./docs/images/app-eiffel-3x.png" width="100%" alt="Live Fingertip screenshot zoomed to 3x on the Eiffel Tower antenna spire and summit observation deck with Zoom 3x header and a Signal Yellow fingertip touch dot on the upper shaft." /></a>
      <p align="center"><sub><b>Eiffel Tower <code>3x</code> Zoom.</b> Antenna spire &amp; summit deck detail.</sub></p>
    </td>
    <td width="25%" valign="top">
      <a href="./docs/images/app-guitar-3x.png"><img src="./docs/images/app-guitar-3x.png" width="100%" alt="Live Fingertip screenshot zoomed to 3x on the Acoustic Guitar sound hole, concentric rosette rings, pickguard edge, and bridge with a Signal Yellow fingertip contact dot." /></a>
      <p align="center"><sub><b>Acoustic Guitar <code>3x</code> Zoom.</b> Rosette rings, sound hole &amp; bridge.</sub></p>
    </td>
  </tr>
</table>

---

## Why Native Vector Graphics Are Essential

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/raster-vs-vector-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/images/raster-vs-vector-light.svg" />
    <img src="./docs/images/raster-vs-vector-light.svg" width="100%" alt="Side-by-side comparison of a flat raster JPEG pixel grid with flatline haptics and single alt-text on the left versus an F13 Espresso native semantic SVG on the right showing crisp Bezier curves, anchor handles on the Aorta path, live boundary haptics, and semantic region narration." />
  </picture>
  <br />
  <sub><b>Structural moat, not a visual preference.</b> Tactile contour physics cannot be built on flat RGB pixels.</sub>
</p>

| Requirement | Flat Raster Image (`JPEG` / `PNG`) | F13 Espresso Native Semantic SVG |
| --- | --- | --- |
| **Contour & Outer-Wall Haptics** | Flat RGB grid holds no geometric edge between an outer silhouette and an interior divider; edge detectors break on shading and JPEG noise. | Explicit `<path>` and `<polygon>` geometry drives `TactileEdgeIndex` anti-tunneling crossings and a `256x256` Raised-Ink distance field on 100% silent paper. |
| **Infinite-Resolution `3x` / `8x` Zoom** | Pixel upscaling blurs boundaries into jagged blocks and breaks fingertip-to-part hit-testing. | Zoom-proof `getScreenCTM().inverse()` math switches to exact infinite-resolution vector distance queries at `>= 2.0x` with 120Hz `viewBox` pan and pinch. |
| **Zero-Rasterizer Semantic Binding** | Requires expensive pixel vision re-inference on every crop and still hallucinates spatial boundaries. | Our 6-layer `saxes` sanitizer extracts compact geometric clusters (`<= 14.8 KB` JSON) that `gemini-4-neon` binds directly to clock-face `livingAid.regions`. |
| **Physical Fabrication Readiness** | Cannot isolate crisp `#000000` thermal ink strokes or separate contours from decorative fills. | Sanitized vectors map cleanly to DIN 32976 Marburg-Medium swell-paper specs (`packages/shared/src/braille.ts`) without re-tracing. |

---

## Generated by Fingertip

Four live sanitized F13 SVG plates committed directly under [`docs/examples/`](./docs/examples/) — every file passed through our 6-layer `saxes` XML allowlist sanitizer with `ft_<id>_` prefix isolation and accessible `<title>`/`<desc>` semantics. Click any plate to inspect the raw vector markup.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="./docs/examples/human-heart.svg"><img src="./docs/examples/human-heart.svg" width="100%" alt="Sanitized F13 Espresso anatomical diagram of the human heart showing four chambers, septum, aortic arch with three upper branches, pulmonary vessels, and blood-flow contours." /></a>
      <p align="center"><sub><b>Anatomical Diagram (<code>diagram</code>).</b> Human heart chambers, valves, and open-cubic flow paths — <a href="./docs/examples/human-heart.svg">inspect raw SVG</a>.</sub></p>
    </td>
    <td width="50%" valign="top">
      <a href="./docs/examples/eiffel-tower.svg"><img src="./docs/examples/eiffel-tower.svg" width="100%" alt="Sanitized F13 Espresso tactile vector illustration of the Eiffel Tower standing upright from wide arched base pillars through three horizontal observation decks to the summit antenna spire." /></a>
      <p align="center"><sub><b>Landmark Drawing (<code>drawing</code>).</b> Live-generated Eiffel Tower (<code>39.7 s</code>, 10 bound regions) — <a href="./docs/examples/eiffel-tower.svg">inspect raw SVG</a>.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="./docs/examples/acoustic-guitar.svg"><img src="./docs/examples/acoustic-guitar.svg" width="100%" alt="Sanitized F13 Espresso vector drawing of an acoustic guitar showing soundboard body, rosette, soundhole, pickguard, bridge, fretted neck, headstock, and tuning pegs with German labels." /></a>
      <p align="center"><sub><b>Instrument Drawing (<code>drawing</code>).</b> Acoustic guitar with soundboard, rosette, bridge, and 6 plucked strings — <a href="./docs/examples/acoustic-guitar.svg">inspect raw SVG</a>.</sub></p>
    </td>
    <td width="50%" valign="top">
      <a href="./docs/examples/renewable-chart.svg"><img src="./docs/examples/renewable-chart.svg" width="100%" alt="Sanitized tactile line chart of renewable electricity share rising from 31.6 percent in 2016 to 62.4 percent in 2026 across early, mid, and peak bands with highlighted data nodes." /></a>
      <p align="center"><sub><b>Grounded Data Chart (<code>chart</code>).</b> 2016–2026 renewable share with <code>chartLut</code> pitch curve — <a href="./docs/examples/renewable-chart.svg">inspect raw SVG</a> · <a href="./docs/examples/berlin-mitte.svg">Berlin Mitte map</a>.</sub></p>
    </td>
  </tr>
</table>

*The streamlined `/` mobile app opens directly on the bundled label-free anatomical `human-heart` plate (`apps/web/src/state/defaultHeartPlate.ts`) and drafts fresh upright 9:16 label-free tactile illustrations by voice. Twelve pre-baked offline plates remain hydrated in SQLite (`GET /api/commons`) at zero upstream API calls.*

---

## Architecture & Data Flow

```mermaid
flowchart LR
    U["Blind or Low-Vision Explorer\n(Voice · Touch · Android TalkBack)"] --> WEB["Fingertip Web & Capacitor 8 Android APK\n(React 19 · Vite 8 · Tailwind 4 · Menu-Free #FFFFFF UI\nGeminiLiveClient 16kHz/24kHz · 120Hz TactileSessionController\nVoice 1x/3x Zoom + Pinch LOD · TactileHaptics + TalkBackBridge)"]

    subgraph SEC["Server-Side Security Boundary (Google Cloud Run · europe-west3)"]
        API["Hono 4.13.22 API Proxy (Node 26.13.1)\nCSP/HSTS/CORS · Split Rate Limiters · ft_judge Auth\nSafeHttpClient SSRF Guard · EspressoQueue + SingleFlight"]
        SAN["6-Layer saxes XML SVG Sanitizer\n+ node:sqlite WAL (Plates · BLOB Photos)"]
    end

    F13["F13 Espresso API\n(model: espresso · 9:16 Outlines\nlabels:false · 300s Timeout)"]
    NEON["Google DeepMind Gemini 4 Neon\n(v1 Interactions API · store:false\nPrompt Compiler · LivingAid Binder)"]
    LIVE["Google DeepMind Gemini 3.8 Live\n(models/gemini-3.8-live · Native Audio\n6 NON_BLOCKING Tools · Resumption)"]
    GRA["Gradium Realtime TTS\n(api.gradium.ai · Harper EN\nShort-Lived WS Tokens · REST WAV)"]
    TAV["Tavily Live Grounding\n(api.tavily.com · Parallel Search\n+ 1.7s Extract · HTTPS Citations)"]

    WEB <-->|"Server-Locked Ephemeral Token WSS"| LIVE
    WEB <-->|"HTTPS / SSE (Zero Client Secrets)"| API
    API --> F13 --> SAN
    API --> NEON
    API <--> GRA
    API --> TAV
    SAN --> API
```

### Dual-Voice Engine (Gemini 3.8 Live + Gradium)

Fingertip decouples conversational reasoning from millisecond touch narration so neither voice engine interrupts or echoes into the other:

| Layer | Shipped Engine & Code Path | Engineering Role & Anti-Echo Protocol |
| --- | --- | --- |
| **Conversational Voice & App Control** | **Google DeepMind `gemini-3.8-live`** (`apps/server/src/services/geminiLive.ts`, `apps/web/src/engine/geminiLiveClient.ts`) | Server-locked single-use `v1beta` ephemeral tokens (`POST /api/live/token`, `30 min` session / `2 min` handshake TTL, `Cache-Control: no-store`), `16 kHz` static AudioWorklet capture (`/worklets/live-mic-capture.js`), `24 kHz` native `Aoede` voice playback, `contextWindowCompression` (`25k -> 8k`), `sessionResumption`, and 6 `NON_BLOCKING` tools (`draw_illustration`, `zoom_in`, `zoom_out`, `describe_current_plate`, `stop_voice_session`, `close_app`). |
| **Fast Touch-Driven Part Narration** | **Gradium Realtime TTS** (`apps/server/src/services/gradium.ts`, `apps/web/src/engine/gradiumClient.ts`) | Flagship English `Harper` voice (`api.gradium.ai`) delivers 1–3 word part labels under the moving fingertip via a 4-tier resilience cascade (`WS -> zero-copy REST WAV /api/voice/speak -> HTML5 Audio -> Web Speech`) with automatic `AudioContext.resume()`. |
| **Bidirectional Anti-Echo Arbitration** | `GeminiLiveClient` + `TactileSessionController` + `ExplorePage` | **Gradium -> Gemini gate:** While Gradium names a touched part, the client mutes the `16 kHz` mic AudioWorklet, sends `{ realtimeInput: { audioStreamEnd: true } }`, and holds a `260 ms` acoustic hangover. **Gemini -> Mic & Gradium gate:** `ActivityHandling.NO_INTERRUPTION` plus client playback mic-gating (`420 ms` hangover) prevents speakerphone self-echo cutoffs while Gradium yields immediately and 100% of tactile haptics remain live. In-flight draw deduplication (`isSameDrawSubject`) replies `scheduling: 'SILENT'`. |

---

## Partner Technologies & APIs

Every partner solves a specific structural engineering constraint in the live core path:

| Partner | Exact Model / Endpoint / SDK | Constraint Solved in Shipped Code |
| --- | --- | --- |
| **F13 Espresso** | `model: "espresso"` via `ESPRESSO_BASE_URL/chat/completions` (`apps/server/src/services/espresso.ts`) | Generates native upright 9:16 raised-line SVGs (`TACTILE_SILHOUETTE_DIRECTIVE`, `labels: false`, `photo: false`, bold unbroken outer wall + 4–7 thinner interior contours) under `300s` timeout, `EspressoQueue` (`>= 600 ms` pacing), SHA-256 `SingleFlight` deduplication, `429 Retry-After` backoff, and single `502`/`504` simplified prompt retry. |
| **Google DeepMind Gemini** | `@google/genai 3.6.1` · streamlined **2-model stack**: **`gemini-3.8-live`** (`v1beta` constrained WSS) + **`gemini-4-neon`** (`v1` Interactions API) | **`gemini-3.8-live`** drives hands-free dialogue, 10-second `[PROGRESS_UPDATE]` waiting check-ins, and 6 `NON_BLOCKING` tools (including graceful voice disconnect and native Android `App.exitApp()`). **`gemini-4-neon`** (`store: false`, `UserInputStep`, native JSON `response_format`) compiles upright Espresso prompts (`thinking_level: 'low'`), auto-rephrases `422` rejections, binds zero-rasterizer `livingAid.regions` / `flowPaths` / `chartLut`, and powers `POST /api/explore/query`. Legacy `gemini-decision-1` and `gemini-4-hydrogen` were cleanly removed. |
| **Gradium** | Global host `api.gradium.ai` (`POST /api/voice/token`, `POST /api/voice/speak`, `POST /api/voice/transcribe`) | Server-side `x-api-key` authentication mints single-use WS tokens (`Cache-Control: no-store`) and proxies zero-copy 48 kHz WAV TTS (`8 KB` cap) and MIME-verified STT (`5 MB` cap) so fingertip part naming stays responsive on mobile WebViews and restricted networks. |
| **Tavily** | `api.tavily.com/search` + `/extract` via `SafeHttpClient` (`apps/server/src/services/tavily.ts`) | Dual parallel search (`4.5 s` timeout) + `1.7 s` server / `2.0 s` client extract with `SingleFlight` and bounded TTL caches grounds data-driven educational charts and factual queries with verified `https://` citations before Espresso generation. |
| **Aikido Security** | **Aikido Safe Chain `1.5.30`** + **OSV-Scanner `v2.7.1`** + **`gitleaks 8.30.1`** + ESLint SAST + 6-layer `saxes` sanitizer | Enforces zero leaked keys, zero `npm audit` vulnerabilities, 40-char SHA-pinned GitHub Actions, SSRF IPv4/IPv6 blocking, strict CSP, and non-root digest-pinned Alpine containers across all 6 Aikido categories. |

### Exact Tech Stack (17 Production Packages · Zero Native C++ Addons)

| Layer | Verified Implementation on `main` |
| --- | --- |
| **Runtime & Tooling** | **Node `26.13.1` LTS** (`.nvmrc`, built-in `node:sqlite` WAL), native `npm workspaces` (`packages/shared`, `apps/server`, `apps/web`) under one root `package-lock.json`, dual-pinned **TypeScript `7.0.2` Go compiler (`@fingertip/typescript7`) + TypeScript `6.0.2` ESLint bridge** |
| **Frontend & Mobile** | **React `19.3.1`**, **Vite `8.4.0`** (`334 ms` prod build), **Tailwind CSS `4.3.5`**, Wouter `3.13.0`, Zustand `5.1.0`, RBush `4.0.1`, static CSP-safe AudioWorklets, pure `#FFFFFF` F13 light paper + **H5** mark, **Capacitor `8.6.3`** / Android Kotlin (`MainActivity.kt`, `TactileHapticsPlugin.kt`, `TalkBackBridgePlugin.kt`) + iOS Swift (`TactileHapticsPlugin.swift`) |
| **Backend & Hosting** | **Hono `4.13.22`**, `@hono/node-server 2.1.11`, `@hono/zod-validator 0.9.1`, `ws 8.23.0`, `@google/genai 3.6.1`, `saxes 6.0.0`, `zod 4.6.7`, `pino 10.4.0` — deployed on **Google Cloud Run** (`europe-west3`, project `berlinhack26ber-4269`) via digest-pinned non-root Alpine [Dockerfile](./Dockerfile) (`min=1`, `max=1`, `--no-cpu-throttling`, concurrency `600`, timeout `360s`, `DB_PATH=/tmp/fingertip.sqlite`; [fly.toml](./fly.toml) retained as NVMe fallback) |
| **Built with Google Antigravity** | Designed, refactored, audited, and shipped end-to-end by **Team Ship Happens** with **Gemini 4 Neon** in **Google Antigravity**, including multi-agent `/swarm` security/slop reviews, native Kotlin LRA/TalkBack plugins, and automated living knowledge-graph tracking ([docs/knowledge-graph/MAP.md](./docs/knowledge-graph/MAP.md)) |

---

## 120Hz Tactile Physics, Android LRA & Physical Fabrication

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>Raised Ink on Silent Paper</h3>
      Imperative zero-React-rerender <code>TactileSessionController</code> · 100% silent open space · Weber-Fechner <code>proximity^1.65</code> gradient (<code>0.96 / 48 ms / 3.0 mm</code> outer crest, <code>0.78 / 30 ms / 3.6 mm</code> inner crest, silent <code>&lt; 0.08</code>) · <code>256x256</code> Chamfer distance field + infinite-resolution vector distance at <code>&gt;= 2.0x</code> · Desmos-style <code>220–660 Hz</code> Y-pitch / X-pan wire trace · <code>72–150 BPM</code> cardiac lub-dub &amp; Karplus-Strong strings.
    </td>
    <td width="33%" valign="top">
      <h3>Pixel 11 Pro LRA &amp; TalkBack</h3>
      <code>TactileHapticsPlugin.kt</code> routes all pulses via Android 13+ <code>USAGE_ACCESSIBILITY</code> (unattenuated by sliders or ringer mute): double-impact <code>[0, 62, 16, 48]</code> @ <code>255</code> outer crossing + cached LRA primitives · <code>TalkBackBridgePlugin.kt</code> intercepts <code>ACTION_HOVER_*</code> strictly inside active canvas bounds (<code>12 ms</code> throttle) · <code>MainActivity.kt</code> enforces white system bars, cutout insets, <code>200dp</code> swipe-back shield, and <code>FLAG_KEEP_SCREEN_ON</code>.
    </td>
    <td width="33%" valign="top">
      <h3>DIN 32976 Swell-Paper Spec</h3>
      Shared print geometry engine (<code>packages/shared/src/braille.ts</code> &amp; <code>TACTILE_CONSTANTS</code>) implements DIN 32976 / ISO 17351 Marburg-Medium tactile standards: pure <code>#000000</code> carbon ink for <b>PIAF</b> / <b>ZyFuse</b> thermal heaters, <code>r = 0.60 mm</code> pre-swell dots expanding to <code>1.5 mm</code> domes, <code>2.5 mm</code> BANA white knockout halo, <code>12 mm</code> top-right page orientation notch, and EN + DE Braille mapping.
    </td>
  </tr>
</table>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/swell-paper-export-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/images/swell-paper-export-light.svg" />
    <img src="./docs/images/swell-paper-export-light.svg" width="100%" alt="Three-stage swell-paper pipeline transforming an interactive mobile Fingertip vector plate through clutter stripping, pure black #000000 carbon ink conversion, and distinct tactile hatch patterns into an A4 300 DPI PIAF and ZyFuse thermal print sheet." />
  </picture>
  <br />
  <sub><b>From phone glass to physical raised paper.</b> Print-geometry primitives live in <code>packages/shared/src/braille.ts</code>; one-tap export UI is queued for post-hackathon release after our menu-free voice-first focus.</sub>
</p>

---

## Security & Privacy by Design

Fingertip targets Aikido Security's **Most Secure Build** track with deterministic defense-in-depth across every trust boundary (see [Security Policy (SECURITY.md)](./SECURITY.md)):

| Threat | Fingertip Shipped Control | Aikido / Verification Layer |
| --- | --- | --- |
| **Client Secret Exposure** | `GEMINI_API_KEY`, `ESPRESSO_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, `STAGE_HOST_SECRET`, and `ESPRESSO_BASE_URL` stay strictly in `apps/server/`. Clients receive only single-use server-locked ephemeral tokens (`Cache-Control: no-store`, `10 s` timeout, zero token logging). | CI bundle grep asserts 0 server secret names in `apps/web/dist`; `secret-scan.yml` runs SHA-256 verified **`gitleaks 8.30.1`** with `--ignore-gitleaks-allow`; `.githooks/pre-commit` & `pre-push`. |
| **SVG XSS, XXE & XML Bombs** | 6-layer `saxes` streaming XML allowlist re-serializer (`<= 1.5 MB`, `<= 5,000` elements, `<= 32` depth, 21 tags, strips `<script>`, `<foreignObject>`, `<style>`, `style=`, SMIL, `<!DOCTYPE>`, remote URIs, prefixes `ft_<id>_`) + client `DOMParser('image/svg+xml')` (zero `dangerouslySetInnerHTML`). | Verified in `apps/server/__tests__/security.test.ts` + ESLint `eslint-plugin-security` rules elevated to `error` (`--max-warnings=0`). |
| **SSRF & Rate-Limit Spoofing** | `SafeHttpClient` enforces exact host allowlists, `https:`, `redirect: 'error'`, `16 MiB` stream cap, and blocks IPv4/IPv6 loopback, RFC1918, `169.254/16` metadata, CGNAT, and hex/dotted IPv4-mapped IPv6. Split rate limiters (`post-gen` 20/min, `post-voice` 90/min, `get-api` 400/min) ignore `Fly-Client-IP` on Cloud Run. | Tested in `apps/server/__tests__/security.test.ts`; strict CSP (`script-src 'self'`, `worker-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`) + `ft_judge` `timingSafeEqual(sha256)` cookie. |
| **OWASP LLM01 / LLM05 Prompt Injection** | All untrusted user prompts, plate metadata, Tavily snippets, and mid-session `[CONTEXT]` updates are fixed-point stripped and wrapped in `<untrusted_data>` tags; model outputs pass Zod + `saxes` validation. | Verified in `apps/server/__tests__/liveAndExplore.test.ts` and `apps/web/src/__tests__/geminiLiveCore.test.ts`. |
| **Supply Chain, CI, Container & Mobile** | 17 minimal prod packages, single root `package-lock.json`, SHA-40 pinned GitHub Actions (`persist-credentials: false`), digest-pinned non-root Alpine `Dockerfile`, `AndroidManifest.xml` (`usesCleartextTraffic="false"`, `allowBackup="false"`), and `MainActivity.kt` `https://localhost` audio-only WebView permission lock. | `security-gates.yml` (YAML AST policy, ShellCheck, SHA-256 verified **Aikido Safe Chain `1.5.30`** + **OSV-Scanner `v2.7.1`**) + `npm audit` (**0 vulnerabilities**). |

### Verified Quality & Security Gates

| Gate | Command / Workflow | Verified Result |
| --- | --- | --- |
| **Typecheck & Lint** | `npm run typecheck && npm run lint` | `0` TS `7.0.2` errors · `0` ESLint warnings (`--max-warnings=0`) |
| **High-Signal Test Suites** | `npm run test` (`vitest 5.1.2`) | **`4` Vitest suites / `10` tests** (`security.test.ts`, `liveAndExplore.test.ts`, `geminiLiveCore.test.ts`, `tactileEngine.test.ts`) |
| **Production Build & Secret Check** | `npm run build` + `.github/workflows/ci.yml` | Built in `334 ms` (`71.96 kB gz` entry + `68.14 kB gz` `vendor-react` + `50.07 kB gz` lazy tactile engine) · `0` server keys in `apps/web/dist` |
| **Dependency & Supply Chain** | `npm run audit:deps` + `security-gates.yml` | **`0` `npm audit` vulnerabilities** · Aikido Safe Chain `1.5.30` · OSV-Scanner `v2.7.1` |
| **Secret & Workflow Policy** | `./scripts/check-env.sh --strict` + `secret-scan.yml` | **`0` `gitleaks` leaks** · 40-char SHA-pinned Actions · `0` Aikido MCP findings |

---

## Status, Local Setup & Environment

> [!IMPORTANT]
> **Project Status:** Built during the **Big Berlin Hackathon 2026** (Nov 28–29, 2026). Every feature marked **Shipped** below runs live on [Google Cloud Run](https://fingertip-geslr34juq-ey.a.run.app), inside the rolling [Android APK](https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk), and from this repository.

| Capability | Status | Scope & Code Path |
| --- | --- | --- |
| **Menu-Free Voice-First Tactile Canvas (`/`)** | **Shipped** | Zero-flash bundled Human Heart (`defaultHeartPlate.ts`), `40px` status header, `4px` voice hairline, F13 grey-yellow bouncy loading stage (`TactileGeneratingStage.tsx`) |
| **Dual-Voice Engine (`Gemini 3.8 Live` + `Gradium`)** | **Shipped** | Ephemeral WSS (`POST /api/live/token`), 6 `NON_BLOCKING` tools (`draw_illustration`, `zoom_in`, `zoom_out`, `describe_current_plate`, `stop_voice_session`, `close_app`), `260 ms` / `420 ms` anti-echo arbitration |
| **F13 Espresso + `Gemini 4 Neon` + `saxes` Pipeline** | **Shipped** | `POST /api/explore` SSE stream, upright 9:16 label-free directive, `502`/`504` retry, `422` rephrase, 6-layer XML sanitizer, `LivingAidSpec` semantic binding, optional Tavily grounding |
| **120Hz Tactile Engine, Pixel 11 Pro LRA & TalkBack** | **Shipped** | Silent paper, `proximity^1.65` ridge gradient, `USAGE_ACCESSIBILITY` `[0, 62, 16, 48]` @ `255`, `1x`/`3x` voice zoom + `1x–8x` pinch-LOD, `TalkBackBridgePlugin.kt`, automated `apk-latest` CI |
| **Offline Commons API, Postcard OG & Swell-Paper Core** | **Backend / Shared Ready** | 12 SQLite-hydrated plates (`GET /api/commons`), `GET /api/artifacts/:id`, `/feel/:id` anti-spoiler OG tags, `/ws/experience` + `/ws/stage` hub, `packages/shared/src/braille.ts` |
| **Native iOS TestFlight & 1-Tap Swell-Paper Print UI** | **Post-Hackathon** | `apps/web/ios/` + `TactileHapticsPlugin.swift` + `.github/workflows/build-ios.yml` ready; UI export controls intentionally deferred to keep `/` strictly menu-free |

### Local Setup (Node `26.13.1` LTS)

1. **Clone, activate Git security hooks, and install pinned dependencies:**
   ```bash
   git clone https://github.com/marlonka/fingertip.git
   cd fingertip
   git config core.hooksPath .githooks
   npm ci
   ```
2. **Create `.env` with owner-only permissions (never commit `.env`):**
   ```bash
   install -m 600 .env.example .env
   ```
   Fill in `ESPRESSO_BASE_URL`, `ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, and `TAVILY_API_KEY`.
3. **Run local security hygiene and full verification (`typecheck`, `lint`, `test`, `build`, `audit:deps`):**
   ```bash
   ./scripts/check-env.sh --strict
   npm run verify
   ```
4. **Start local dev servers (Hono API on `http://localhost:3000`, Vite SPA on `http://localhost:5173`):**
   ```bash
   npm run dev
   ```

<details>
<summary><b>Environment Variables Reference (<code>.env.example</code> — server-side only)</b></summary>

| Variable | Required | Boundary | Example Placeholder | Purpose |
| --- | :---: | --- | --- | --- |
| `ESPRESSO_BASE_URL` | Yes | Server config | `https://replace-with-f13-espresso-endpoint/v1` | Private F13 Espresso OpenAI-compatible base URL (never committed) |
| `ESPRESSO_API_KEY` | Yes | Server secret | `replace_with_your_espresso_api_key` | Bearer credential for server-side F13 Espresso vector generation |
| `GEMINI_API_KEY` | Yes | Server secret | `replace_with_your_gemini_api_key` | Key for `gemini-3.8-live` ephemeral token minting and `gemini-4-neon` |
| `GRADIUM_API_KEY` | Yes | Server secret | `replace_with_your_gradium_api_key` | `x-api-key` for `api.gradium.ai` WS token broker and REST WAV TTS/STT |
| `TAVILY_API_KEY` | Optional | Server secret | `replace_with_your_tavily_api_key` | Live web search and extract grounding for data charts and queries |
| `APP_ORIGIN` | Prod | Server config | `http://localhost:3000` | Primary CORS and SSR Open Graph origin allowlist |
| `DB_PATH` | Optional | Server config | `./data/fingertip.sqlite` | `node:sqlite` WAL file path (`/tmp/fingertip.sqlite` on Cloud Run) |
| `JUDGE_PASSCODE` | Optional | Server secret | `replace_with_your_judge_passcode` | Optional `ft_judge` `HttpOnly` cookie gate on billable AI/voice routes |
| `STAGE_HOST_SECRET` | Optional | Server secret | `replace_with_your_stage_host_secret` | Constant-time in-frame auth secret for `/ws/stage` |
| `VITE_API_BASE_URL` | APK only | Public client | `http://localhost:3000` | Sole allowed `VITE_*` variable; points Android/iOS APK to Cloud Run HTTPS |

</details>

### Documentation Map

- [Security Policy (SECURITY.md)](./SECURITY.md) — Defense-in-depth matrix, 6-layer `saxes` sanitizer, SSRF/WS/SQLite/WebView controls, incident response.
- [Contributing Guide (CONTRIBUTING.md)](./CONTRIBUTING.md) — Local security hooks, trunk-based workflow, Conventional Commits, verification gates.
- [Gemini 3.8 Live Prompting Guide (docs/gemini-live-api-prompting-guide.md)](./docs/gemini-live-api-prompting-guide.md) — Ephemeral tokens, non-blocking tools, and anti-echo protocol.
- [Living Code Knowledge Graph (docs/knowledge-graph/MAP.md)](./docs/knowledge-graph/MAP.md) — Deterministically generated module topology and architectural invariants.
- [Gemini Model Registry (GEMINI_MODELS.md)](./GEMINI_MODELS.md) & [API Reference (docs/API-REFERENCE.md)](./docs/API-REFERENCE.md) — Deep technical reference specs for evaluators.

---

## Team & License

**Team Ship Happens** — built in Berlin at the **Big Berlin Hackathon 2026** (TECH EUROPE, November 28–29, 2026):

- **Florian Kohlhase** ([@flo-kohl](https://github.com/flo-kohl)) — Captain
- **Marlon Kaulich** ([@marlonka](https://github.com/marlonka))

Released under the [MIT License (LICENSE)](./LICENSE).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/brand/fingertip-mark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/brand/fingertip-mark-light.svg" />
    <img src="./docs/brand/fingertip-mark-light.svg" width="28" height="28" alt="" />
  </picture>
</p>
