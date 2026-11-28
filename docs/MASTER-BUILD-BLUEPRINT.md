# Fingertip — Master Product, Mobile & Launch Blueprint

> **"Pixels are flat glass. Vectors have edges. Feel the visual world."**

**Voice-First Mobile App (Android `.apk` + iOS + Zero-Install Viral Web) for Blind & Visually Impaired People · Core 5 Stack (`F13 Espresso` · `Gemini 4 Triad` · `Gradium DE/EN WS` · `Tavily` · `Aikido Security`) · 1:1 F13 Brand CI**

Companion technical specification: [ARCHITECTURE-AND-PACKAGES.md](./ARCHITECTURE-AND-PACKAGES.md) · Brand design sources: [f13-brand-ci-presentation.md](./f13-brand-ci-presentation.md) & [f13-website-design.md](./f13-website-design.md).

---

## 1. Product Identity, Dignity Framing & Mission-Pure Virality

### Core Positioning (Zero Pity, Zero Gimmicks)
- **What Fingertip Does:** Turns any spoken question, static camera snapshot, live dataset, or pre-walk city map into a clean, semantic vector plate you can explore by fingertip through sub-10ms velocity-coupled tactile audio, native LRA/CoreHaptics, `<15ms` Fourier shape timbre, word-synced bilingual (DE/EN) Gradium voice, and one-tap physical fabrication (ISO 17351 Marburg-Medium Braille Swell-Paper `.svg` and 3D-printable `.stl` plaques).
- **Dignity Rule:** Never claim to "give blind people sight" or "cure blindness." Fingertip **makes the visual world tangible by touch and sound** — restoring 2D spatial simultaneity where screen readers flatten space into slow 1D text, and compressing **4–8 weeks** of waiting for a single hand-embossed diagram into **seconds**.
- **One Canvas, Three Equal Users:**
  1. **Totally Blind Explorers:** OLED Screen Curtain (`#000000` 0-nit veil keeping DOM, ARIA, touch, and haptics 100% live), VoiceOver/TalkBack-safe dual-mode ARIA mirror + refreshable Braille support, hands-free Gradium Semantic-VAD voice loop.
  2. **~85% of Visually Impaired Users with Residual Sight:** Low-Vision Vector Studio with F13-aligned WCAG 2.2 AAA themes (`>= 10.9:1` to `21:1` contrast), `1×–3.5×` non-scaling bold contours, lossless `1×–8×` vector zoom, and `-48px` offset tactile loupe.
  3. **Sighted Family, Teachers & Friends:** 2D raycasted visibility shadows peeling Espresso's exact-frame `photo: true` image into a Swiss architectural 3D sculptural relief, plus 15-second eyes-closed co-exploration.
- **Radical Safety Honesty ("The Geometry Truth Rule"):** Explicitly framed and spoken on entry as a **Pre-Walk Cognitive Map & Static Scene Explorer** — *never* real-time street-crossing or moving-obstacle avoidance. Personal tabletop/stove hazard scenes strictly use 1:1 `gemini-4-neon` polygon segmentation (`~2.5s`) rather than generative redrawing; single physical objects, products, prototypes, or artwork can be upgraded via F13 Espresso's native **reference image** input (`image_url` base64 PNG/JPEG/WebP `<= 5 MB`) into a clean labeled vector drawing of that exact object.

### 5 Mission-Pure Viral Loops Built Directly Into the App
Every public viral route serves persisted `node:sqlite` + `/data/photos` payloads at **0 Espresso API calls per view**, protecting F13's `2 req/s` rate limit under viral spikes:

1. **Loop 1 — Living Tactile Postcards (`/feel/:id`):** Send a child's crayon drawing or personal object (sent directly as an F13 Espresso base64 **reference image** with `labels: true` + `photo: true`), Berlin landmark, museum painting, or textbook diagram as a tactile postcard styled in F13 Register B Lithographic Specimen Trays (`#EFF0ED` tray + 4 inner `#20231F` fiducial dots), complete with a Gradium word-synced voice dedication, HTML-escaped SSR Open Graph preview, and 1-tap Braille/`.stl` keepsake.
2. **Loop 2 — "Draw by Voice, Verify by Touch" (Two-Way Agency Flip):** Blind creators voice-direct an Espresso `labels: true` + `photo: true` creation, verify its spatial proportions under their own fingertips, refine via Gemini stateful prompt rewrites, and publish their own touch-verified visual gift back to sighted loved ones.
3. **Loop 3 — Open Tactile Commons (`/commons`, `#AdoptADiagram`):** Every published plate joins a free 55-language tactile library (pre-seeded with 12 museum-grade plates across STEM, Landmarks, Instruments/Objects, and Maps/Data) with instant 1-tap **ISO 17351 Marburg Braille Swell-Paper (`.svg`)** and **120mm FDM-Safe 3D Plaque (`.stl`)** export.
4. **Loop 4 — 11.5s Swiss-Editorial 9:16 Wonder Reel (`replayExporter.ts`):** Pure client-side `Path2D` + Web Audio `MediaRecorder` MP4 export (MP4-first probe for iOS Safari, no timeslice, `<120ms` PNG instant fallback, zero `ffmpeg.wasm`) capturing a user's quiet fingertip trace blooming into raycasted `photo: true`, 3D relief, Braille preview, and sharp `0px` `uqr` QR linking to `/feel/:id`.
5. **Loop 5 — `#FeelMyCity` Pre-Walk Guides + Live 100-Person Eyes-Closed Stage Finale (`/experience` & `/stage`):** Shareable Berlin pre-walk neighborhood plates with live Tavily BVG elevator status, paired with a synchronized auditorium finale where 100+ audience phones (silent speakers, haptics-only, `12Hz` quantized `N->1` WebSocket stream) co-trace the exact same vector contours in darkness before a unified 4K reveal.

---

## 2. Mobile Stack Verdict: Capacitor 8 + Vite 8 / React 19 / TypeScript (vs. Flutter)

Evaluating Flutter against Fingertip's exact SVG, DSP, viral web, and Aikido security requirements yields a decisive architecture verdict:

| Decision Axis | **Capacitor 8 + React/TS (WINNER)** | **Pure Flutter (Dart)** | **React Native / Expo** | **Dual-Client (Flutter + Web)** |
| --- | --- | --- | --- | --- |
| **Interactive F13 SVG DOM (`getPointAtLength`, `<text>`, hit-test)** | **10/10 Native** (`DOMParser` + `RBush` `<30ms`) | **FATAL BLOCKER** (`flutter_svg` flattens SVGs to opaque Skia `Picture`s; no DOM or `<text>` bboxes) | **Poor** (`react-native-svg` lacks full DOM geometry) | Still hits Flutter SVG blocker + 2× bugs |
| **Sub-10ms Procedural Audio (Friction, `<15ms` FFT, Karplus-Strong)** | **10/10 Native** (Web Audio `AudioWorklet` C++ thread) | **FATAL BLOCKER** (no Web Audio; needs custom C++ Oboe/CoreAudio FFI) | Split Web vs. native C++ dev client | Double DSP codebase |
| **True Native Haptics (Android LRA + iOS CoreHaptics)** | **10/10** via ~150L custom `TactileHapticsPlugin` (Kotlin + Swift) | Still needs custom Kotlin/Swift MethodChannel | Needs custom TurboModule (breaks Expo Go) | Still needs custom MethodChannel |
| **3D Relief (`photo: true`) + 9:16 MP4 + Zero-Install `/feel/:id` & `/experience`** | **10/10 Single Codebase** (`<=110KB` critical-path JS, SSR OG, 100 phones join QR in 2s) | **Fails Stage Finale** (3–5MB CanvasKit load, weak mobile VoiceOver/OG, +35MB `ffmpeg_kit`) | Breaks RN-Web once native DSP enters | Doubles frontend + Brand CI drift |
| **Local Dev & Aikido 0-Vuln (Windows Node 26, no local JDK/Flutter)** | **Instant 50ms HMR** + full Aikido npm/TS + Gradle SCA/SAST | Blocked locally (0 Dart toolchain) + weaker Aikido Dart SCA | Slow EAS queues (10–30m) | Half blind (Dart), split security |

### Native Mobile Capabilities, Automated Android `.apk` & Honest Two-Tier iOS Path
1. **Custom `TactileHapticsPlugin` (~70L Kotlin + ~80L Swift + Web Fallback):**
   - **Android (`TactileHapticsPlugin.kt`):** `VibratorManager` (API 31+) + `VibrationEffect.startComposition()` (`PRIMITIVE_TICK`, `PRIMITIVE_LOW_TICK`, `PRIMITIVE_CLICK` on API 30+; `createWaveform` fallback on API 26–29).
   - **iOS (`TactileHapticsPlugin.swift`):** Persistent `CHHapticEngine` with auto-recovery + continuous velocity-modulated `CHHapticDynamicParameter` (`.hapticIntensityControl`, `.hapticSharpnessControl`).
   - **JS Bridge (`apps/web/src/engine/nativeHaptics.ts`):** `edgeTick`, `surfaceTexture`, `heartbeat`, `hazardPulse`, `stop` — strictly clamped inputs (`intensity/sharpness` in `[0, 1]`, `durationMs` in `1..250`, enum allowlist), fire-and-forget at `<= 15 Hz` via our Spatial-Displacement Scheduler (`>= 28px` / `>= 65ms` lockout), always firing `AudioWorklet` **first** (`<10ms`), falling back to `navigator.vibrate()` (Android Web) or `65–140Hz` chassis thumps (iOS Safari).
2. **Mandatory Android WebView Mic/Camera Fix (`MainActivity.kt`) & Capacitor 8 Edge-to-Edge:** Capacitor's default WebView silently rejects `getUserMedia`. Override `BridgeWebChromeClient.onPermissionRequest()` to verify `request.origin.toString() == "https://localhost"`, request runtime `RECORD_AUDIO` + `CAMERA` permissions, and grant **only** `RESOURCE_AUDIO_CAPTURE` / `RESOURCE_VIDEO_CAPTURE` (never blind `request.grant(request.resources)`). Keep `server.androidScheme: 'https'`, serve the `AudioWorklet` processor statically from `apps/web/public/worklets/tactile-friction.js`, explicitly allowlist `https://localhost` & `capacitor://localhost` in Hono CORS, and apply `env(safe-area-inset-bottom)` on the flush-edge bottom dock to support Capacitor 8's default Android edge-to-edge layout (Android API 36 / AGP 8.13+ / Gradle 8.14.3).
3. **Offline-Resilient `.apk` & `<4-Minute` GitHub Actions Delivery:**
   - Bundle `apps/web/dist` + 12 pre-seeded offline Commons plates directly inside `fingertip.apk` (~12–18 MB) so core exploration, audio, and haptics keep working even if venue Wi-Fi drops (`VITE_API_BASE_URL` points to our deployed Google Cloud Run `europe-west3` HTTPS backend — or Fly.io fallback; zero secrets in APK).
   - `.github/workflows/build-apk.yml` on `ubuntu-latest` (SHA-pinned Actions, **Node `26.13.1` Active LTS + Temurin JDK 21 + cached Gradle** -> **2.5–4 min warm builds**) publishes via preinstalled `gh release` CLI to rolling release `https://github.com/marlonka/fingertip/releases/download/apk-latest/fingertip.apk`, linked by permanent QR on `/download` and `README.md`.
4. **Honest Two-Tier iOS Path (Developing on Windows Without a Mac):**
   - *Apple platform rule (identical for Flutter and Capacitor):* signed `.ipa` distribution requires macOS + Xcode + Apple Developer enrollment.
   - **Tier 1 (Live Today on Any iPhone, $0, Zero Mac):** Safari -> **Add to Home Screen PWA** (`AudioWorklet` DSP, `65–140Hz` chassis thumps, Gradium WS voice, Camera, 3D relief, `/experience` all work immediately).
   - **Tier 2 (Native CoreHaptics Ready in Repo):** `apps/web/ios/` (Swift Package Manager default in Capacitor 8) + `TactileHapticsPlugin.swift` + `Info.plist` + `.github/workflows/build-ios.yml` (`workflow_dispatch` on `macos-latest`, ready for TestFlight once `APP_STORE_CONNECT_API_KEY_P8` is added).

---

## 3. Where Tactile SVG Beats Voice 100× & Bilingual (DE/EN) Agent Pipeline

### Smart Tactile-Utility Taxonomy
> **Golden Rule:** *If a blind user's hand can already safely hold an object (a cold Fritz-Kola bottle already in their palm) OR the input is pure linear prose (a plain receipt), voice wins in `<1s` — never force an unnecessary SVG wait. Tactile SVG is 100× irreplaceable whenever vision carries **shape, scale, proportion, beauty, hazard geometry, or 2D spatial layout**.*

| Category | Why Voice Alone Fails | Everyday Blind-Life Examples | Smart Routing Lane |
| --- | --- | --- | --- |
| **A. Things You Cannot Physically Touch / Personal Objects & Art** | Too large, microscopic, behind glass, distant, flat ink, or dangerous — or a specific personal item/drawing whose exact shape matters. | Landmarks (Brandenburg Gate, TV Tower), museum paintings, event posters/illustrations, animals, anatomy (heart/cells), planets, products/prototypes, a child's crayon drawing. | **Lane 3a (Single Object/Product/Art Photo):** **F13 Espresso Reference Image** (`image_url` base64 PNG/JPEG/WebP `<= 5 MB` + optional caption -> always a **Drawing**, `labels: true`, `language`, `photo: true`) · **Lane 3b (Textbook Diagram / Spoken Subject):** `~2.5s` Tier-1 polygons -> **Text-Only F13 Espresso SVG** (`labels: true`, `language`, `photo: true`) + Tavily facts *(text-only required for Diagrams because reference images force Drawing mode)* |
| **B. 2D Spatial Layout & Hazard Geometry** | Linear prose causes cognitive overload and burn/spill accidents. | **Café table *before* reaching out** (*scalding espresso at 2 Uhr vs. cold Fritz-Kola at 10 Uhr*), **flat-glass induction stoves / coffee touchscreens**, pre-walk Berlin maps, live data curves/charts. | **Personal scene (table/stove):** **Lane 2** (`gemini-4-neon` 1:1 polygons in `~2.5s`, zero hallucination) · **Maps/Charts:** **Lane 3b** (Text-only Espresso — never pass reference image for Charts/Maps) |
| **C. Text + Visual Hybrid** | Pure OCR loses spatial layout; waiting 15s for the title frustrates users. | Posters, flyers, restaurant menus, product packaging, presentation slides, transit signs. | **Hybrid Lane 1 + 3:** `<1s` Gradium headline readout + parallel tactile graphic (Espresso reference image for visual objects/packaging, or text-only Espresso for charts/diagrams) & **ISO Braille layout** |
| **D. Pure Text / Already Held Object** | Linear text wants instant speech, not a slow drawing. | Receipts, letters, book pages, single bottle already in hand. | **Lane 1 (Smart Restraint):** `<1s` Gradium readout + *"Soll ich es dir auch in Braille anzeigen?"* |

### Bilingual (DE + EN) Voice-First Agent Flow (`S0`–`S6`)

```mermaid
flowchart LR
    V["Blind User Speaks (DE/EN)\nGradium STT WS (pcm_24000, Semantic VAD)"] --> D["Stage 0: gemini-decision-1\n(~200ms, 0 tokens — Framing & 3-Lane Gate)"]
    D -->|"Lane 1: Pure Text"| TTS1["Gradium TTS (<1s Readout\n+ Optional Braille Mode)"]
    D -->|"Lane 2: Table / Stove"| N1["Stage 1: gemini-4-neon\n(~2.5s 1:1 Polygon SVG + Hazard Pulses)"]
    D -->|"Lane 3a/3b: Object Photo / Diagram / Map"| N2["Stage 1: gemini-4-neon\n(Tier-1 Preview + Caption or Text Prompt)"]
    N2 --> E["F13 Espresso (Server Queue >=600ms)\nText or Base64 Ref Image (<=5MB) + labels/photo"]
    E --> S["saxes 6-Layer XML SVG Sanitizer\n+ Ready Chime & Double Haptic"]
    S --> TTS2["Gradium TTS:\n'Es ist fertig — fahr mit dem Finger drüber.'"]
    TTS2 --> T["Active Touch Exploration\n(Native LRA/CoreHaptics + <10ms Audio + <15ms FFT)"]
    T <--> H["Stage 2: gemini-4-hydrogen\n(Streaming Finger-Aware Q&A + google_maps + Tavily)"]
```

### Verified Core 5 Partner Contracts (Zero Legacy/Deprecated Calls)
1. **Google DeepMind Gemini 4 Triad (`@google/genai@^3.6.1`, Interactions API `v1` + Decisions API `v1beta`):**
   - **`gemini-decision-1`** (`v1beta` `decisions.create`, 0 output tokens, `~150–300ms`): 6 calibrated checks (`frame_quality` for live camera aim coaching, `utility_category`, `needs_tactile_svg`, `espresso_kind`, `needs_live_web_context`, `user_language`).
   - **`gemini-4-neon`** (`v1` `interactions.create`, `thinking_level: "low"|"medium"`): Camera Vision, `~2.5s` Tier-1 `segment_scene_polygons` (`hazard_hot`, `spillable`, `touch_button`), surgical Espresso prompt compiler (routing single objects/products/artwork to **Lane 3a Reference-Image Espresso** with a short object caption, while routing photographed textbook diagrams/charts/maps to **Lane 3b Text-Only Espresso** because reference images always force Drawing mode), and `LivingAidSpec` binder *(auto-fallback to `gemini-4-hydrogen` on paid-tier 403)*.
   - **`gemini-4-hydrogen`** (`v1` `interactions.create`, `thinking_level: "low"`, `stream: true`, `~400–700ms` TTFT): 7-tool bilingual voice router (`open_and_capture_camera`, `generate_espresso_tactile_svg` — accepting an optional opaque server-side `capture_id` instead of raw base64, `segment_scene_polygons`, `read_text_and_braille_layout`, `search_live_context_tavily`, `prewalk_google_maps`, `answer_finger_query`), native `google_maps` grounding (with mandatory `translate="no"` source citations), and touch-anchored Q&A.
   - *Hard SDK guardrails:* Never use legacy `generateContent`/`gemini-2.5-*`; never pass `temperature`/`top_p`/`top_k`/`thinking_budget`/`thinking_level: "minimal"`; re-pass `tools` & `system_instruction` with `previous_interaction_id`; resize camera JPEGs to `<= 1024px q=80`.
2. **Gradium Realtime Voice (Single Global Host `https://api.gradium.ai/api` & `wss://api.gradium.ai/api/speech/{asr|tts}` — NEVER retired `eu.api`):**
   - Server mints short-lived `/api/api-keys/token` (`?token=` on client; zero client keys; optional server WS relay fallback).
   - Flagship Voices: **DE Lorena** (`aBNlTApBeOlVKa23`, alt Anton `3ZKKapPOvuWFcw9f`) · **EN Harper** (`4SZHfMpw-p46Ywgs`, alt Garrett `POBHtemksfWQbng0`).
   - STT: `pcm_24000`, hardware AEC (`echoCancellation: true`), `delay_in_frames: 6` (480ms), Semantic VAD (`horizon_s === 2.0`, `inactivity_prob > 0.72` -> `flush` -> wait `flushed` -> `" ".join(words)`), dynamic single-token `keywords` (`boost: 3`) seeded from active SVG `<text>` labels.
   - TTS: `close_ws_on_eos: false`, top-level `pronunciation_id` (`"Fingertip"`, `"Espresso"`, `"Braille"`, `"Gradium"`), `padding_bonus: -0.5..-1.5`, `<flush>` at sentence boundaries, instant barge-in + `-14 dB` synth ducking, and word-level `start_s`/`stop_s` SVG contour synchronization.
3. **F13 Espresso (Server-side native `fetch` to `ESPRESSO_BASE_URL`):** `model: "espresso"`, `timeout: 300_000`, `maxRetries: 0`, serialized queue (`>= 600ms` spacing < `2 req/s`), `singleFlight` `sha256` deduplication (prompt + flags + optional reference image bytes), text-only (`<= 8,000` chars) OR optional single **reference image** (`image_url` base64 data URL, magic-byte validated `PNG`/`JPEG`/`WebP` `<= 5 MB`, total JSON body `<= 8 MB`, no remote links; always returns a **Drawing** with optional words and full `labels`/`language`/`photo: true` support), `422` auto-rephrase retry once (text-only), persistent `node:sqlite` + `/data/photos/<sha256>.png` cache + 12 pre-seeded Commons plates.
4. **Tavily (Server-side native `fetch`):** Injects verified live data *before* Espresso chart generation, fetches live Berlin BVG elevator/step-free alerts for `Maps`, and grounds double-tap STEM/culture Q&A with cited URLs.
5. **Aikido Security (0-Vulnerability Target across all 6 categories):** Hono 4 zero-secret proxy, `saxes` 6-layer XML allowlist SVG sanitizer, parameterized `node:sqlite`, SHA-pinned GitHub Actions, multi-stage non-root Alpine Docker, hardened AndroidManifest + origin-checked WebView permissions. Full controls in [ARCHITECTURE-AND-PACKAGES.md](./ARCHITECTURE-AND-PACKAGES.md#4-aikido-0-vulnerability-hardening-matrix-all-6-scan-categories).

---

## 4. 1:1 F13 Brand CI & WCAG 2.2 AAA Design System

Aligned verbatim with [f13-brand-ci-presentation.md](./f13-brand-ci-presentation.md) and [f13-website-design.md](./f13-website-design.md). All colors, radii, weights, and motion tokens derive from a single source of truth — `F13_BRAND_SEED` in `packages/shared/src/brandTokens.ts` — synced to `:root[data-theme="..."]` CSS variables (`--ft-*`) and Tailwind v4 `@theme inline`.

### Non-Negotiable F13 Design Laws
- **Dual-Register System (Never mix registers on the same surface):**
  - **Register A — Live Web & Mobile App UI (`color-scheme: light` globally):** `#FFFFFF` canvas, `#F0F0F0` specimen stage, `#F5F5F5` inset/dot-matrix/Bézier anchors, localized **`#222222`** Espresso/Gradium telemetry & live narration bar, `#000000` primary ink, **`#595959`** (`7.00:1` AAA) secondary text (`#4D4D4D` on `#F0F0F0`), `#8C8C8C` strictly for `0.5px` collapsed hairlines & decorative `+` grid marks, **`#FFCF22`** Signal Yellow (`<= 5%` visual budget, max 1 CTA per group, always `#000000` ink = `14.20:1` AAA).
  - **Register B — Presentation Deck, Print & `/feel/:id` / `/commons` Specimen Trays:** `#F8F9F7` canvas, `#EFF0ED` borderless specimen tray with 4 inner `#20231F` fiducial dots, `#FBFCFA` paper artboard, `#222521` prompt bar, `#F6C537` cover monolith, mineral celadon/sage (`#D3D9D3`, `#62706A`) + single warm gold focal (`#E7B742`).
- **Geometry & Framing:** `border-radius: 0px` across 100% of rectangular UI (only 6px/9px/12px registration dots & radios are circular), `0.5px solid #8C8C8C` collapsed seams (`border-r-0` / `-ml-[0.5px]`), `box-shadow: none` everywhere, zero gradients, zero `backdrop-blur`.
- **Typography (`Saans` / Self-Hosted `Inter` — Zero Monospace, Zero Uppercase, 2 Weights Only):** Exclusively `400` Regular and `500` Medium (never `600`–`900`), `@font-face` optical centering (`ascent-override: 101%; descent-override: 11.5%; line-gap-override: 0%`), `font-variant-numeric: tabular-nums` on all numbers (`01`, `4.12 s done`, `x 412 · y 208`). Self-hosted Latin WOFF2 in `apps/web/public/fonts/` with drop-in `Saans-Regular.woff2` / `Saans-Medium.woff2` slots (zero Google Fonts CDN -> offline APK + `font-src 'self'` CSP + GDPR clean).
- **Motion & Verbal Identity:** **Zero animation libraries** (pure monotonic CSS transitions: `0ms` snap on `#FFCF22` CTA/modals, `150ms` utility hover, `700ms cubic-bezier(0.16, 1, 0.3, 1)` grid-row accordions, `900ms` `.cap-draw` schematics; `prefers-reduced-motion: reduce` stops autonomous loops while keeping live touch 100% responsive). Calm Berlin design-engineer voice: **strictly zero emojis and zero exclamation marks in all UI copy**, terminal periods on web/app hero headlines (`Feel any diagram.` / `Jede Grafik ertasten.`), `<= 2 words` sentence-case CTAs (`Visualize`, `Capture`, `Speak`, `Export`).
- **Swiss Architectural 3D Relief (`ThreeReliefCanvas.tsx`):** Register B plaster/mineral plinth (`#EFF0ED` base, `#D3D9D3` celadon plate, `#20231F` `pointsToStroke` ribs, ONLY active contour rib in `#FFCF22`; flips to `#222222` plinth + `#FFFFFF` ribs + `#FFCF22` active highlight on `/stage` dark reveal — zero neon cyberpunk shaders).

### Verified WCAG 2.2 AAA Contrast Adjustments & 5 Harmonized Themes
| Theme / Token Adjustment | Contrast & Spec | Purpose |
| --- | --- | --- |
| **`f13-signature`** *(Default)* | `#000` on `#FFF` (`21:1`), `#595959` secondary (`7.00:1` AAA), `#B30000` alert text (`7.18:1` AAA; keeps `#FF1F17` for borders/4×4 squares), `#05661E` / `#2CE65C` success text (`7.14:1` / `9.53:1` AAA), `#BFBFBF` meta on `#222` (`8.65:1` AAA) | 1:1 F13 Register A light workspace + localized `#222222` Espresso telemetry |
| **`f13-high-contrast-aaa`** | `#000` / `#FFF` / `#FFCF22` (`21:1` / `14.20:1`), `2px` `#000` borders, `500` wt, `>=16px` body, `2.0×` contours, grid off | Matches F13 `data-contrast="high"` 1:1 |
| **`obsidian-gold-aaa`** | `#FFCF22` / `#FFF` / `#00F0FF` on `#000` (`14.20:1`–`21:1`), `2.5×` contours, `0px` F13 geometry | Low-vision photophobia, cataracts, retinitis pigmentosa |
| **`amber-night`** | `#FFB000` / `#FFD670` on `#0A0804` (`10.92:1`–`14.39:1`), `2.0×` contours, zero blue light | Cone dystrophy / nocturnal low-vision comfort |
| **`oled-screen-curtain`** | `100% #000000` 0-nit pixels; DOM, ARIA mirror, touch, haptics, and Gradium 100% live | Totally blind privacy & eyes-closed mode (3-finger triple-tap or voice toggle) |

*Immutable Invariants:* Double-contrast `0px` `:focus-visible` ring (`2px solid #000000` outer + `2px solid #FFCF22` inner), `touchTargetMinPx = 48` (`56–64px` flush-edge bottom dock for screen-edge blind landmarks), and `brailleExportInk = '#000000'`.

---

## 5. Unified App Experience & Tactile-Audio Grammar

### Routes & Muscle-Memory Shell
- **Primary App Tabs (Flush-Edge `0px` Bottom Dock `56–64px`, directly beneath a `48px` `#222222` Live Narration Strip):**
  - `Explore` (`/` & `/explore`) — Say-Anything living vectors, Tavily live data charts, DE/EN toggle, two-way "Draw by Voice, Verify by Touch", and lossless/recursive Dive-Inside zoom.
  - `Lens` (`/lens`) — Static camera capture -> `~2.5s` `gemini-4-neon` 1:1 polygon SVG (with hot-liquid / fragile hazard pulses) + optional 1-tap **Reference-Image Espresso drawing** (single objects/products/artwork via base64 `image_url` `<= 5 MB` + `labels: true` + `photo: true`) or **text-compiled Espresso textbook diagram/chart/map redraw**.
  - `Maps` (`/maps`) — Pre-walk cognitive map via `gemini-4-hydrogen` native `google_maps` grounding + live Tavily Berlin BVG elevator alerts + Espresso overview map & transit flowchart.
  - `Commons` (`/commons`) — Open 55-language Tactile Library (12 pre-seeded museum-grade plates, zero Espresso cost per view) with 1-tap Braille `.svg` & 3D `.stl` fabrication.
- **Zero-Install Public, Stage & Mobile Routes:** `/feel/:id` (Specimen Tray Tactile Postcard), `/experience` (silent haptics-only audience phone client), `/stage` (4K 100-hand constellation projector + Venue PA Gradium narrator), `/download` (F13 Blueprint QR + permanent `apk-latest/fingertip.apk` download).

### Sub-30ms Sensory Grammar
| Semantic SVG Element | Native LRA / CoreHaptics (`<= 15 Hz`) | Universal Web Audio (`<10ms`, iOS + Android + PA) | Voice & Orientation |
| --- | --- | --- | --- |
| **Structural Edge / Contour** | `PRIMITIVE_CLICK` (`65ms` lockout) | 18ms woodblock ridge notch + 80Hz chassis thump | Crisp `#FFCF22` `3px` stroke + `6×6px` hollow Bézier anchors |
| **Filled Region** | `PRIMITIVE_LOW_TICK` every **28px** travel | Velocity-coupled filtered material friction (silent when still) | 0ms cached Gradium label on `180ms` dwell or slow slide |
| **Traceable Path / Curve** | Groove pulse every 35px; double-tick at >30° bends | **Magnetic Vinyl Groove** (18px corridor + Y-pitch glide) | Street/river/series readout + turn cues |
| **POI / Living Aid** | Detent / 72–150 BPM lub-dub / hazard double-pulse | Stereo marimba chime, Karplus-Strong plucked strings, `<15ms` FFT timbre | Immediate cached label + word-timestamp sync |
| **Acoustic Compass & Perimeter** | Target lock / dull knock on 16px frame | **Sonoice Parking-Sensor Sonar** (`1.5Hz -> 12Hz`) + 90Hz frame knock | One-shot clock-face bearing (*"Aorta — 11 o'clock"*) |

---

## 6. 5-Minute Live Stage Keynote Script & 2-Minute Submission Video

**Stage Rig:** Android phone running `fingertip.apk` (real LRA haptics + Screen Curtain) synced live to 4K `/stage` projector + Venue PA stereo audio.

1. **0:00–0:40 — The Quiet Opening (Pixels Are Flat Glass; Vectors Have Edges):**
   - *Pitch:* "2.2 billion people live with vision impairment. Text became accessible decades ago — yet today, a blind student still waits six weeks for one hand-embossed biology diagram. Static AI images are flat pixels. F13's native SVG model emits real edges."
   - *Live Action:* Rest one fingertip on a dark phone screen (`human-heart`, `photo: true`). On the `#222222` 4K instrument canvas, crisp `#FFCF22` contours and `6×6px` Bézier anchor nodes awaken strictly along the fingertip; Venue PA plays the boundary tick, `<15ms` Fourier timbre, and **72 BPM lub-dub**. Speak *"Make me sprint — walk me through it."* Heart surges to **150 BPM** while Gradium's word-level timestamps illuminate the Left Ventricle and Aorta on the exact millisecond spoken, as 2D raycasted shadows peel open `photo: true` and the Swiss plaster 3D relief rises out of the photograph.
2. **0:40–1:30 — Bilingual Wonder + Physical Fabrication (Guitar + Braille `.svg` & 3D `.stl`):**
   - *Live Action:* Switch to `"an acoustic guitar"` (`labels: true`, `language: "de"`, `photo: true`). Rake thumb across vector strings -> **real Karplus-Strong acoustic chord** rings across the hall while Gradium Lorena speaks German labels (*"Schallloch... Saiten..."*). Flip to `f13-high-contrast-aaa` / `obsidian-gold-aaa` (`2.5×` bold strokes) for residual sight. Tap **Export** -> `<180ms` **Dual-Ink ISO 17351 Marburg-Medium Braille Swell-Paper `.svg`** + **`120mm` FDM-safe `.stl` Tactile Plaque** published straight to `/commons`.
3. **1:30–2:30 — Zero Smoke-and-Mirrors Live Proof (Camera Lens + Pre-Walk Berlin + Live Tavily Chart):**
   - *Live Action (Uncached):* Snap a live photo of the stage table (hot espresso mug at 2 o'clock + cold bottle at 10 o'clock) -> **`gemini-decision-1` + `gemini-4-neon`** emit a 1:1 true-geometry polygon SVG in **~2.5s** with a hot-liquid hazard double-pulse at 2 o'clock (zero generative hallucination).
   - Switch to **`Maps`**: *"Help me picture Brandenburg Gate before I walk."* State our safety ethos explicitly (pre-walk cognitive map, never street-crossing autopilot) -> `gemini-4-hydrogen` `google_maps` grounding + **Tavily live Berlin BVG elevator alert** + Espresso Berlin map with flowing Spree River haptics.
   - Ask live: *"Chart Berlin's renewable energy growth."* -> Tavily verifies figures -> Espresso generates live SVG -> thumb glides musically up the curve.
4. **2:30–4:30 — The Climax: Synchronized 100-Person Eyes-Closed Finale (`/experience`):**
   - *Live Action:* Giant sharp `0px` QR hits `/stage` (`fingertip.app/experience`). *"We want every judge and every person in this room to feel what we built — together. Scan, keep your speaker muted, tap Ready, and close your eyes for 20 seconds."*
   - Audience phones run haptics-only; Venue PA carries ONE unified Gradium narrator + gentle heartbeat. Presenter triggers `dark_explore` -> on the `#222222` CAD canvas (`x001`/`y001` axes), **100 sharp `6×6px` white fingertip markers converge on `#FFCF22` contours** as Gradium speaks: *"Right now, 90 hands in this room are tracing the exact same curve of the aorta — without seeing a single pixel."*
   - At `T = +20s`, presenter triggers `reveal_reality`: the canvas glides (`600ms expo-out`) into Register B's `#F8F9F7`/`#EFF0ED` 4-dot specimen plate with raycasted `photo: true` + 3D relief. Every phone instantly offers **1-Tap 11.5s 9:16 Wonder Reel** + **Send `/feel/:id`**.
5. **4:30–5:00 — Security, Architecture & Close:**
   - Flash the **0-vulnerability Aikido Security scan report** across all 6 categories + Core 5 summary (`F13 Espresso · Gemini 4 Triad · Gradium · Tavily · Aikido`).
   - *Closing Line:* *"Six weeks compressed into seconds. Built for blind independence, playable by everyone. This is Fingertip."*

**2-Minute Submission Video (Due Sun 14:00 CET):** Four 30-second beats matching the exact same arc (Heart trace + 3D relief + Gradium word-sync -> Guitar strum + Low-Vision Studio + Braille `.svg`/`.stl` -> ~2.5s Camera Polygon Lens + Pre-Walk Berlin Map + Two-Way `/feel/:id` Postcard -> 100-hand constellation reveal + Aikido 0-vuln screenshot + live repo/model docs).

---

## 7. 20-Second Viral Film Storyboard & 48-Hour Organic Seeding Plan

*Tone: Apple "The Greatest" meets Swiss editorial documentary craft. Natural light, crisp tactile sound design, zero melodrama, 100% readable on mute.*

| Time | Visual (Camera & Screen) | Sound Design, Haptics & Voice | On-Screen Typography (`Saans`, `0px`) |
| --- | --- | --- | --- |
| **0.0–2.5s** | **The Quiet Hook:** Macro close-up of a dark smartphone screen (OLED Screen Curtain active) in warm afternoon window light. A blind user rests one fingertip calmly on the black glass. | Quiet room air. One crisp LRA haptic *tick* + warm resonant Fourier harmonic as her finger finds an invisible edge. | **What if you could feel a picture.** |
| **2.5–6.5s** | **Geometry Awakens:** Overhead overlay showing Fingertip's `#222222` drafting layer: as her fingertip sweeps upward, crisp `#FFCF22` F13 Espresso contours and `6×6px` Bézier nodes illuminate strictly along her trail across the chambers of a human heart. | Smooth `<15ms` Fourier contour tone shifts texture between chambers; subtle lub-dub beat. Gradium speaks cleanly on crossings: *"Left ventricle."* ... *"Aorta."* | **Every line is a real vector.** / **Every boundary has a feel.** |
| **6.5–11.0s** | **The Reveal:** Camera subtly orbits into 3D as her thumb rounds the arch. Beneath the active contour, Espresso's exact-frame `photo: true` blooms softly while the SVG contours rise into a Swiss mineral 3D tactile relief casting real-time raycasted shadows. She asks aloud: *"Which valve opens next?"* | Single restrained acoustic swell. Gradium answers immediately while the aortic valve highlights `#FFCF22` in exact millisecond sync with the spoken word. | *(Visual breathes — zero text clutter for 3 seconds)* |
| **11.0–15.5s** | **Three 1.5s Two-Way Human Cuts:** (1) Child's crayon drawing snapped -> blind grandfather tracing the sun as child's voice plays (*"I drew this for you, Opa."*). (2) Blind creator speaking *"Acoustic guitar"*, strumming SVG strings by touch, publishing a `/feel/:id` postcard. (3) One tap on **Export** -> crisp A4 ISO 17351 Braille Swell-Paper `.svg` & 3D `.stl` plaque in German, Japanese, and Arabic. | Warm Karplus-Strong guitar chord strummed directly by fingertip -> crisp paper/click cadence. | **Drawings. Diagrams. Maps.** / **55 languages. Seconds, not weeks.** |
| **15.5–20.0s** | **The Invitation:** Smooth glide to Register B `#F8F9F7` / `#EFF0ED` 4-dot specimen plate, fading to a single `#FFCF22` heart contour above a sharp `0px` QR code (`/feel/human-heart`). | One soft final heartbeat pulse. Clean silence. | **Close your eyes for 15 seconds.** / **Feel it yourself.** / **Fingertip** |

### First-48-Hour Organic Seeding Plan (Zero Ad Spend)
1. **Co-Design Seeding First (Hour 0–6):** Share `/feel/human-heart` and `/feel/acoustic-guitar` privately with blind/low-vision creators, assistive-tech reviewers, and Berlin's **ABSV (Allgemeiner Blinden- und Sehbehindertenverein Berlin)** for candid co-design critique.
2. **Partner & Stage Ignition (Hour 2–12):** Post the launch thread + 20-second film + 10-second over-the-shoulder clip of the Berlin auditorium closing their eyes during `/experience`, crediting F13, Google DeepMind, Gradium, Tavily, Aikido, and TECH EUROPE with concrete technical detail.
3. **Developer & Educator Dual Wave (Hour 12–36):** `Show HN` technical write-up (*native SVGs + `<15ms` Fourier contour audio + 2D raycasted path shadows + 1-tap Braille/STL + 18-package 0-CVE stack*) alongside `#AdoptADiagram` STEM educator invitations linking directly to `/commons`.
4. **Hometown Relay (`#FeelMyCity`, Hour 24–48):** Launch `/feel/berlin-mitte` (live BVG elevator alerts + pre-walk cognitive map) and invite hackathon teams across Europe to publish their hometown's tactile specimen plate.

---

## 8. Synced Market Evidence, Competitive Moat, Blind-HCI Proof & 2-Minute Showcase Formula

*Additive sync merged from Florian's deep market, HCI, and global showcase research (`research/00_EXECUTIVE_SUMMARY.md`–`03_` & `research/showcase-research/00_REVIEW_GUIDE.md`–`04_`). Zero lines above were modified or removed — this section supplies primary-source numbers, legal/competitive proof, living vector refinements, and our 120-second functionality-first submission formula directly aligned with the blueprint above.*

### 8.1 Primary-Source DACH / Berlin Market Anchor, APH Breakdown & BFSG Legal Wedge
- **Verified German & Berlin Anchors (Sharper Than Generic Global Stats):** Beyond **2.2B+** globally (**~43M** blind, **>=19M** children <15, WHO), Germany counts **~1.2M** people meeting WHO vision-impairment criteria (**~10,000** newly blind/year; DBSV), **~14,000** school-age students, and **~2,000–3,000** university students anchored by **blista Marburg**, **dzb lesen Leipzig**, **KIT SZS / ACCESS@KIT**, Berlin's **Johann-August-Zeune-Schule für Blinde** (est. 1806, Mobile Dienste), **ABSV Berlin**, and the **Zentralstelle für Anfragen nach Schulbuchdateien** (Friedberg).
- **Exact APH Federal Quota K–12 Reading Medium Reality (Avoid Overclaiming):** **~85%–90%** of legally blind K–12 students attend mainstream public schools alongside sighted classmates, with primary reading media split as **~32.3%–35%** print/large-print visual readers, **~24%–32.7%** symbolic/non-readers, **~16.4%–21%** pre-readers, **~10.8%–12%** auditory readers, and **~7.8%–8%** primary Braille readers. *(Validates both our Low-Vision Vector Studio + `photo: true` contrast slider and our mainstream classroom co-exploration wedge without conflating `100% - 8%` into low-vision print readers.)*
- **Manual Tactile Bottleneck & Hardware Economics:** Manual transcription of a STEM textbook costs **$5,000–$6,000+ per book** and takes weeks to a full semester. Existing school fusers (**PIAF / ZyFuse / Swell Form**, **$1,475–$1,995** + **$1.20–$1.40/A4 sheet**) and embossers (**ViewPlus Tiger**, **$1,995–$10,500+**) still require hours of manual vector design per diagram.
- **Nuanced EU EAA (Directive 2019/882) & German BFSG B2B Wedge:**
  - **June 28, 2025:** **§ 1 Abs. 3 Nr. 4 BFSG** mandated digital accessibility (EPUB 3 / WCAG 2.2 AA / PDF-UA) for *newly marketed* digital e-books and reading software.
  - **§ 38 BFSG Transition (until June 27, 2030):** Covers pre-existing service contracts / legacy offerings placed on market before June 28, 2025.
  - **§ 16 / § 17 (*Fundamental Alteration / Disproportionate Burden*):** Educational publishers (*Verband Bildungsmedien*) actively invoke § 17 on dense STEM figures specifically because manual conversion costs **$5k–$6k/book**. Fingertip collapses that cost barrier to seconds — turning § 17 legal defense into an affordable B2B publisher API ahead of the 2030 deadline.

### 8.2 Verified Competitive White-Space & True-Vector Moat Refinements

| Category & Verified Competitors | Verified Cost / Model | Exact Spatial / Generative Gap Fingertip Owns |
| --- | --- | --- |
| **Refreshable Tactile Hardware** *(APH Monarch, Dot Pad / X, Graphiti, Canute 360)* | **$5,000–$25,000** *(Monarch $15.5k, Dot Pad $8k–$12k, Graphiti $15k–$25k, Canute $5k text-only)* | Institutional pricing; depends on static pre-authored catalogs (TGIL/BRF) rather than on-demand AI vectorization. |
| **Vibro-Audio Tactile Tablets** *(Vital, Feelif Creator/Pro)* | **€2,000–€3,000** *(Feelif)* / Institutional *(Vital)* | Proves vibro-audio STEM pedagogy works, **but** requires proprietary relief-grid tablets and manual teacher markup per static image. |
| **Free Smartphone VLM / OS Raster Tools** *(Apple VoiceOver "Explore Image", Be My AI, Seeing AI, Google Lookout, Envision)* | Free *(or $2.5k–$3.5k Envision Glasses)* | Operates on **flat raster pixels** — produces linear prose or noisy raster CV bounding boxes with documented frame-of-reference errors, zero generative STEM redraw, zero path dynamics, and zero swell-paper/STL export. |
| **Manual Authoring CAD / Talk-Tablets** *(TactileView, Touch Graphics T3, ViewPlus IVEO, Desmos Audio Trace)* | **$595–$1,290** *(Desmos free, algebra-only)* | Desktop-bound sighted authoring or algebraic-equation-only; cannot capture a biology diagram or live web chart on a pocket phone. |

**Four Living True-Vector Mechanics (Defeating *"Why Not SAM-2 + JPEG?"* Live):**
1. **Regex-Guarded Open-Bézier Physiological `flowPaths`:** Because textbook organs (Aorta, Vena Cava) are closed filled silhouettes (`M ... Z`), marching beads around an outline runs backward down the wrong wall. Have `gemini-4-neon` emit 2–4 explicit open directional cubic Bézier `flowPaths` (strictly validated against `^M[\d\s.,-]+(C[\d\s.,-]+)+$`) that animate via `getPointAtLength()` and accelerate **`2.1×`** in lockstep when sprinting from **72 BPM -> 150 BPM**.
2. **Infinite-Resolution Region Isolation Zoom (`"Isolate Aorta"`):** Smoothly interpolate `<svg viewBox>` to **500%+** magnification on any named region while dimming sibling vectors to `18%` opacity and keeping pointer hit-testing exact via `svgEl.getScreenCTM()!.inverse()`.
3. **Deterministic `"line chart of ..."` `x`-Sorted LUT + Live Dynamic Tavily Comparison Marker:** Because `getPointAtLength(s)` is arc-length parameterized (not fingertip `x`), prompt charts explicitly as `"line chart of ..."`, sample 256 `(x, y)` points sorted by `x` for exact fingertip-to-pitch binary search, and drop a **live glowing Tavily-verified vector marker** (with validated `^https://` cited source strip) straight into the SVG coordinate plane.
4. **3-Tier Velocity-Gated Anti-Chatter & Mobile Web Screen-Reader Parity:** Eliminate the continuous-TTS "speech interruption wall" via speed gates (`>180 px/s` fast sweep = haptics + non-speech audio only; `<120 px/s` + `150 ms` dwell = concise 1–3 word name; `850 ms` deep dwell/double-tap = full explanation; `<10 px/s` still = friction fades silent). Because mobile Safari VoiceOver and Android TalkBack intercept single-finger `pointermove` on web views (`role="application"` does not bypass it in mobile browsers), pair Direct Tactile Mode on web routes (`/feel/:id`, `/commons`, PWA) with a first-class **Accessible Region List Mode** (native swipeable ARIA buttons + neighbor bearings + Q&A trigger).

### 8.3 Peer-Reviewed Blind-HCI Proof (DOIs) & Blindfold Ethics Safeguard
- **Functional Equivalence & Physical Corridor Math:** **Giudice, Palani et al.** (*ASSETS '12* `10.1145/2384916.2384935`; *IEEE Haptics '16* `10.1109/HAPTICS.2016.7463189`; **Palani, Fink & Giudice, *IJHCI* 2020** `10.1080/10447318.2020.1752464`) proved blind users achieve **statistically equal spatial map accuracy** on vibro-audio touchscreens vs. physical hardcopy tactile graphics — requiring **`1 mm`** for simple detection but **`4 mm`** recommended width/gap for **active line tracing & parallel discrimination**.
- **Voice + Sonification Lift:** **VoxLens** (Sharif et al., *CHI '22* `10.1145/3491102.3517431`) proved voice Q&A + sonification + summaries drove **+122% data accuracy** and **-36% interaction time**. Supported further by **ImageExplorer** (*ASSETS '21* / *CHI '22*), **ChartA11y** (*ASSETS '24* — confirming simple single-finger gestures beat complex multi-finger chords), **MAIDR** (*CHI '24* / *ASSETS '24*), and **AltCanvas** (*ASSETS '24*).
- **Critical Blindfold Framing Safeguard (Silverman *JBIR* 2015 / NFB 2017; Bennett & Rosner *CHI* 2019):** Controlled studies prove putting a blindfold on an *unprepared* sighted person simulates sudden panic/helplessness rather than blind competence — and walking an unprepared judge onto stage burns 25–35 seconds of a 120-second pitch. **Stage Rule:** During the timed 2-minute pitch/video, showcase **calm, fluent eyes-closed competence** (a rehearsed presenter tracing pitch-black glass effortlessly) + hand a **real fused/raised physical swell-paper sheet** directly into judges' hands + invite judges to explore the veiled handset during Q&A (while keeping Section 6's **100-Person Synchronized `/experience` Finale** as the 5-minute Stage 2 climax where the narrator guides the whole room calmly together!).

### 8.4 Battle-Tested 2-Minute (120s) Functionality-First Showcase Formula
Distilled from **40 verified global disability hackathon winners (2018–2026)** (*TouchSpace*, *HaptiDraw*, *Sunday*, *FROM YOUR EYES*, *6-dot brick*, *ViddyScribe*, *SmartARM*, *Gaze Link*, *Steady Hands*, *Project Metis*) and **21 primary Apple, Anthropic, and OpenAI launch teardowns** (full dossiers in `research/showcase-research/00_REVIEW_GUIDE.md` & `04_FINGERTIP_2MIN_WINNING_FORMULA.md`):

1. **The `Show > Sell` Ratio (>=80% Live Working Product; First Live Action by `0:10–0:15`):** Zero slide decks, zero login screens, zero WHO charity slides. Target **`225–265` spoken words** across 120s (`~145 wpm`) with **~20–25s of deliberate silent pauses** so PA audio (heartbeat, `<5 ms` barge-in, Karplus-Strong strings, rising chart pitch, live Q&A) lands cleanly without presenter talk-over.
2. **The Apple × Anthropic × OpenAI Triple-Helix Formula:**
   - **Steal From Apple (*Dignity + WWDC19 Audio-Haptic Grammar*):** Anchor on **one high-agency protagonist** (*Lina*, Berlin biology Abitur student — ending "image poverty", never pity), use a **Rule-of-Three verbal spine** (*"Feel the edges, hear the anatomy, print the sheet"*), render **WWDC19 Session 207 visual haptic telemetry** on `/stage` / `/mirror` (sharp transient edge spikes + continuous 72/150 BPM waveforms synced frame-for-frame with PA earcons), and glide smoothly into `photo: true` (*Math Notes* transform).
   - **Steal From Anthropic (*Radical Proof + Visible Mechanism + Latency Candor*):** Flash a 6-second live **Vector X-Ray** showing real `<path>` / Bézier skeletons + `getPointAtLength()` blood flow + `<0.2 ms` hit-test telemetry proving why native F13 vectors crush SAM-2 + JPEG; display Espresso's real live compile stopwatch/pill openly in the corner (zero faking!) with an understated **Aikido 0-vuln** trust readout.
   - **Steal From OpenAI (*Un-Fakeable Liveness + Physical Camera Immediacy*):** Photograph a **real physical printed textbook page / table** in the first 15s (proving it isn't pre-recorded), stage a **deliberate mid-word `<5 ms` Gradium `<flush>` barge-in** (`"Left ventr—"` -> `"Aorta!"`), and escalate through distinct modalities every 15–20 seconds.
3. **Dual-Branch Espresso Latency Protocol + SmartARM Zero-Panic Rule:** Fire a real live Espresso job early (`0:10`) while `<2 s` Gemini 4 + Gradium preview plays immediately. Explore pre-generated real F13 Vault plates during the 65–75s cooking runway: if the live job chimes ready before `1:24` (**Branch A**), open it live for Q&A; if still compiling on venue Wi-Fi (**Branch B**), **never pause or apologize** (Microsoft Imagine Cup World Champion *SmartARM* composure rule) — run live spatial Q&A seamlessly on the active Heart plate while the live corner badge proves authentic processing.
4. **Tangible Physical Memory Anchor:** Mirroring *Wonder Reader*, *6-dot brick* (Berlin-inspired), *Project Metis*, and *YEIGO*, hand **real fused/raised physical DIN 32976 swell-paper Heart sheets** directly into judges' hands during the final 15 seconds while the matching export preview glows on screen.

> **Companion Research Dossiers (In-Repo Reference):** [`research/showcase-research/00_REVIEW_GUIDE.md`](../research/showcase-research/00_REVIEW_GUIDE.md) (3-minute review dashboard) · [`research/showcase-research/04_FINGERTIP_2MIN_WINNING_FORMULA.md`](../research/showcase-research/04_FINGERTIP_2MIN_WINNING_FORMULA.md) (second-by-second 120s script, Murphy's Law fallback matrix & 6 rapid-fire 15s Judge Q&A proofs) · [`research/01_MARKET_AND_OSS.md`](../research/01_MARKET_AND_OSS.md) (primary-source market, legal, competitor & HCI DOI tables).

### 8.5 Stage Rig Pre-Flight, Judge Unlock, Hour-0 Compliance & Scope-Shedding Safety Net

*Operational safeguards synced with [MARKET-HCI-AND-RESEARCH.md](./MARKET-HCI-AND-RESEARCH.md), [ARCHITECTURE-AND-PACKAGES.md](./ARCHITECTURE-AND-PACKAGES.md), and [HACKATHON.md](../HACKATHON.md) (Hard Submission Deadline: **Sunday, 29 Nov 2026, 14:00 CET**).*

- **2-Device Stage Split & Zero-Echo Single Audio Master:**
  - Keep the Presenter/Judge's PA-wired Android `.apk` handset dedicated strictly to live tracing + `/stage` sync (**zero mid-pitch cable handoffs**); fire any live uncached Espresso generation early or from **Device #2** (second phone/laptop camera) into the same room ID, and keep the scripted **"Still Baking" pivot** ready (if an uncached Espresso call exceeds `~105 s` on stage, immediately run **1 live `gemini-4-hydrogen` spatial Q&A** on the active plate while pointing to the live SSE oven timer).
  - Lock **strictly ONE Venue PA audio master** on stage (never play live audio simultaneously from both the presenter phone and `/stage` laptop, preventing hall echo and mic feedback).
  - **Android Stage Rig Pre-Flight:** Lock **Do-Not-Disturb = OFF + Airplane Mode = ON + Wi-Fi = ON** (blocks calls/SMS without Android DND silently killing vibration!), Touch Vibration ON, Battery Saver OFF, and enforce a **`34–38 px` left/right outer bezel gutter** (with low frame-bump knock) so eyes-closed sweeps never trigger Android OS Swipe-Back.
- **Audience Sensory HUD on `/stage` & Judge-Friendly Access Gate:**
  - Pair the `#222222` 4K `/stage` instrument canvas with an F13 Register A/B tabular telemetry strip (`tabular-nums`, `0px` radius, `0.5px` hairlines) showing the **live haptic pulse oscilloscope waveform**, **active edge-rail magnet vector**, and **`<5 ms` Gradium barge-in status** so sighted judges *see* invisible haptics in real time.
  - Keep `/commons`, `/feel/:id`, and `/experience` **100% open at 0 Espresso calls**, while guarding billable generation/voice routes with a **1-tap Judge Unlock Passcode modal + Booth QR** (constant-time `crypto.timingSafeEqual` + server-`302` `HttpOnly` cookie; passcode supplied in the private submission form) so remote and booth judges never hit silent `401` lockouts.
- **Mandatory Hour-0 Sponsor Compliance Quartet (Saturday Kickoff):**
  1. Confirm `marlonka/fingertip` GitHub repository is **PUBLIC** (mandatory for Overall Submission + Google DeepMind Gemini).
  2. **Join Gradium Discord (`#gradium`)** to claim **100,000 hackathon Gradium credits** and review the full Gradium challenge guide.
  3. Confirm exact **Tavily** judging priorities with the Berlin rep (`#tavily`) alongside parallel `search()` + `2.0 s`-capped `extract()` with live citations.
  4. Onboard `marlonka/fingertip` to **Aikido Security** (`"Hackathon"` in *"Where did you hear about Aikido?"*, `#aikido`), run early Scan #1 Saturday afternoon, and ship **`GEMINI_MODELS.md`** alongside **`README.md`** model docs.
- **3-Gate Scope-Shedding Safety Net (Protecting Sun 14:00 CET Delivery):**
  - **Gate 1 (Sat 20:00):** If core tactile/voice feel lags, cut secondary polish (e.g., selective Tavily `extract()`, non-hero extra plates) to guarantee Hero Heart (`72 ↔ 150 BPM` + Gradium word-sync + `photo: true` reveal) and Guitar strum feel effortless.
  - **Gate 2 (Sat 23:30 — Feature Freeze):** If live uncached chart generation or secondary fabrication lags, lock **live parallel Tavily verification + glowing dynamic comparison marker** over our cached F13 chart (keeping live uncached Espresso generation on the Camera/Voice lane) and lock print-ready **DIN 32976 + BANA Swell-Paper `.svg` export**.
  - **Gate 3 (Sun 08:00 — Survival & Submission Floor):** Hard freeze on new features; **MANDATE keeping all 5 partners 100% live** (retaining at least **1 live Hold-to-Ask `gemini-4-hydrogen` spatial Q&A** even under hard freeze!), resolving 100% of Aikido findings + capturing final post-push Aikido report screenshots, recording the mandatory **2-minute Loom demo video**, and rehearsing the 5-minute Finalist Keynote well ahead of **Sun 14:00 CET**.

### 8.6 Rapid-Fire Judge Q&A Defenses & 4 Post-Hackathon Expansion Markets

| Tough Judge Question | Crisp 1-Sentence Stage Defense |
| --- | --- |
| **"Why couldn't you build this with Nano Banana / Flux + SAM-2 masks?"** | Raster masks cannot animate open-Bézier `72 ↔ 150 BPM` blood flow or pluck Karplus-Strong vector strings, cannot zoom `1×–8×` losslessly without pixelation, bake garbled text into pixels instead of Espresso's text-free aligned `photo: true`, and produce scorched mush rather than DIN 32976 swell-paper vectors. |
| **"How does touch work for blind users when mobile TalkBack/VoiceOver intercepts drags in web PWAs?"** | Because mobile browsers lack a web Direct-Touch API, Fingertip pairs a native VoiceOver/TalkBack-safe **Accessible Region List Mode** on web routes (`/feel/:id`, `/commons`, PWA) with our native **Capacitor 8** Android `.apk` / CoreHaptics shell for direct tactile control. |
| **"Doesn't Germany's BFSG allow publishers § 17 exemptions and 2030 legacy timelines?"** | Exactly—publishers invoke **§ 17 ("Disproportionate Burden")** on dense STEM schoolbooks specifically because manual transcription costs `$5k–$6k/book`, and Fingertip collapses that cost barrier to seconds ahead of the 2030 § 38 horizon. |
| **"Isn't ISO 17351 pharmaceutical carton Braille (`0.20 mm`) rather than paper tactile graphics?"** | Yes—we adopt Marburg Medium `2.5 / 6.0 / 10.0 mm` pitch calibrated specifically to **DIN 32976** (`>= 0.5 mm` / target `0.6–0.7 mm` tactile reading height) + **BANA Guidelines**, using `r = 0.60 mm` (`1.2 mm` pre-swell) thermal compensation, anti-scorch hatches, and 3-layer `6.0 mm` white knockout halos. |

**4 High-Value Post-Hackathon Expansion Markets** *(detailed in [MARKET-HCI-AND-RESEARCH.md](./MARKET-HCI-AND-RESEARCH.md)):*
1. **B2B BFSG § 17 Publishing Automation:** API + batch conversion pipeline for DACH/EU educational publishers (Cornelsen, Klett, Westermann, Springer) turning static textbook figures into WCAG/EPUB-ready interactive vectors + swell-paper sheets.
2. **55-Language DIN-Compliant Museum & Cultural Heritage Guides:** Zero-hardware tactile audio guides for paintings, architecture, and floor plans paired with downloadable tactile museum plates.
3. **Curb-Cut Universal K–12 Multimodal STEM EdTech:** Kinesthetic + auditory + visual exploration for sighted, low-vision, and neurodivergent classrooms sharing one canvas.
4. **Dynamic Campus, Hospital & Transit Tactile Wayfinding:** On-demand accessible pre-walk floor and neighborhood maps updated live with elevator/closure alerts via Tavily.
