# Fingertip — Technical & F13 Architecture Blueprint

> **Project:** Fingertip: Focused 70/30 Edition — Interactive Tactile, Haptic & Voice-Narrated Vector Diagrams  
> **Event:** Big Berlin Hackathon (28–29 November 2026) — F13 Main Track + Gradium, Google DeepMind Gemini, Tavily, Aikido Security  
> **Role of This Document:** **Single Source of Truth** for system architecture, verified API contracts, hardware/haptics/accessibility constraints, physical-millimeter tactile constants (`packages/shared/src/constants.ts`), DIN 32976 / BANA swell-paper export, Aikido 0-vulnerability hardening, and the ~14-package production MIT/Apache-2.0 stack for 2 engineers in 24–36 hours.  
> **Epistemic Tagging:** **[VERIFIED]** marks facts confirmed directly from official API/SDK specs, CVE advisories, repository files, or 2025/2026 platform documentation; **[PROBE HOUR 1]** marks empirical checks executed during Saturday 12:00–14:00 kickoff.

---

## Executive Summary & Locked Architectural Decisions

Fingertip turns textbook diagrams, live data charts, and camera-captured figures into a **living, touch-explorable native vector instrument** with sub-frame edge haptics, velocity-coupled spatial audio textures, instant Gradium voice narration, live animated vector physiology + infinite-resolution zoom, and print-ready **DIN 32976 + BANA swell-paper (PIAF / ZyFuse)** export.

Seven locked architectural decisions govern the entire build:

1. **Focused 2-Mode MVP + Lean Permissive Stack (~14 Production MIT / Apache-2.0 Runtime Deps + Build Tooling):** MVP ships **2 deeply polished flagship modes** — **(1) Human Heart / Textbook Diagram** (Blindfold Challenge + open-Bézier animated blood-flow + **"Simulate Sprinting 150 BPM"** 2.1× live heart-rate acceleration + infinite-crisp vector isolation zoom + aligned `photo: true` X-Ray Reveal & Low-Vision Slider) and **(2) Live Tavily-Grounded Line Chart** (Hold-to-Ask live parallel Tavily verification + visible cited sources + dynamic SVG target marker + continuous pitch/haptic curve tracing) — plus **Live Camera Capture**, **1-Click Swell-Paper Export**, an **Accessible Region List Mode** for TalkBack/VoiceOver users, and a **Silent `/mirror` Audience Sensory HUD**. Berlin Map and Bilingual Strummable Guitar sit strictly in Tier-2 post-MVP extras. **Vite 6 + React 19 + Fastify 5 (Node 22 LTS)** avoids serverless timeouts on 300s Espresso calls and keeps Aikido SCA tiny (no `vite-plugin-pwa`/Workbox, no server `pdfkit`, no server `dompurify`/`linkedom`, no `@resvg/resvg-js`).
2. **Zero-Server-Rasterizer Grounding + True-Vector F13 Mechanics:** We eliminate all server graphics/PNG libraries completely. For diagrams/drawings (`photo: true`), `gemini-4-neon` receives the **raw untouched Espresso `1024×1024` PNG + `<15 KB` cluster JSON in Gemini's native `[0..1000]` normalized coordinates** (`[ymin, xmin, ymax, xmax]` + `[cy, cx]`); for charts/maps (where `photo: true` is unsupported), `gemini-4-neon` receives **`<15 KB` cluster + `<text>` JSON only**. On-stage true-vector differentiation runs on regex-validated **open cubic Bézier `flowPaths`** (never crawling backward around closed organ outlines!), **`x`-sorted 256-entry line-chart LUTs**, and **`svgEl.getScreenCTM()!.inverse()` zoom-proof `viewBox` isolation**.
3. **Production-Hardened SVG Pipeline & Aikido Zero-Vulnerability Controls:** Server XML parsing mandates `fast-xml-parser >= 5.11.2` with **`preserveOrder: true` AND `processEntities: false`** (preserving SVG z-order and blocking `CVE-2026-26278`, `CVE-2026-33036`, `CVE-2026-33349`, `CVE-2026-41650`), enforces hard AST & `<use>` recursion caps (blocking SVG `<use>` Billion Laughs DoS), allowlists **21 safe SVG tags** (including `<marker>` arrowheads!), namespaces all DOM `id`/`#ref`s with `ft_${shortDiagramId}_`, folds safe CSS presentation rules with cascade specificity into a complete **React 19 camelCase `SVG_ATTR_TO_REACT`** map (zero `dangerouslySetInnerHTML`), pins **`jspdf >= 4.2.1`** (fixing 4 2025–2026 CVEs), serves `AudioWorklet` statically from `public/worklets/pcm48k-processor.js` under `worker-src 'self'; child-src 'self'`, sets **explicit private/loopback `trustProxy` CIDRs** (avoiding SAST IP-spoofing rate-limit bypass alerts!), adds a **constant-time (`crypto.timingSafeEqual`) Demo Access Gate** with server `302` `HttpOnly` cookie + **1-tap Judge Unlock Passcode modal**, and ships a hardened **`USER node` + `HEALTHCHECK` + digest-pinned multi-stage `Dockerfile` + `.dockerignore`**.
4. **Physically Accurate `512×512` Spatial Engine, Long-Press Guard & Android Bezel Gutter:** `spatialIndex.ts` computes `pxPerMm` from device physical short-edge millimeters (`66 mm` mobile / `148 mm` tablet, ruler-calibrated via `?mm=64` — never raw CSS `getBoundingClientRect().width`!), uses **uniform aspect-ratio letterboxing** inside `512×512` (zero anisotropic 16:9 SDF warping), excludes `nonRendered` `<defs>`/`<marker>`/`display:none` subtrees, expands bounded `<use>` shapes, respects **true SVG painter's z-order** separating `fill !== 'none'` vs `stroke !== 'none'`, paints dilated `4.0 mm` open curves in a final overlay pass, suppresses **Android's `500 ms` OS long-press context menu** cleanly during `850 ms` Tier-3 dwells, and enforces a **`34–38 px` outer left/right gutter bezel dead-zone** (wooden frame-bump click, never clipping SVG bounds!) so blindfolded sweeping never triggers Android OS Swipe-Back!
5. **Mobile Haptics, iOS Audio Routing & Screen-Reader Honesty:**
   - **Android Chrome PWA (Primary Stage Handset):** Single-Owner Haptic Arbiter (`65 ms` edge / `>=250 ms` texture cooldown) with **Do Not Disturb = OFF + Airplane Mode = ON + Wi-Fi = ON**.
   - **iOS Safari (BYOD / Backup):** No `navigator.vibrate()`; hidden `<input type="checkbox" switch>` `.click()` strictly limited to synchronous discrete taps (`click`/`pointerup`) per WebKit PR #38473. Defaults to **`navigator.audioSession.type = 'playback'`** (bypasses silent switch + routes to loud bottom loudspeaker — NEVER `'play-and-record'` at rest!), switching to `'play-and-record'` ONLY during Hold-to-Ask and restoring `'playback'` on release.
   - **TalkBack / VoiceOver Honesty:** Mobile PWAs cannot bypass OS single-finger screen-reader interception (`role="application"` fails on TalkBack; no web `UIAccessibilityTraitAllowsDirectInteraction`). Fingertip ships **Accessible Region List Mode** alongside **Direct Tactile Mode**, with a thin native Direct-Touch + CoreHaptics shell scoped as Day-2 post-hackathon work.
6. **Hardened Gradium Realtime Voice + Single Audio Master:** Caps `inFlightReqIds.size <= 2` on the single persistent multiplexed TTS WS (placing `padding_bonus` & `rewrite_rules` inside `json_config`, omitting undefined `pronunciation_id`, sentence-by-sentence Tier-3 dispatch, LRU cache for Tier-2 names), dynamically negotiates STT `input_format` from runtime **`audioContext.sampleRate`** (`pcm_48000` / `pcm_44100` / `pcm_24000` / `pcm_16000`), and enforces **strictly ONE audio master** on stage while silent `/mirror` renders the **Audience Sensory HUD** fed by throttled `15–20 Hz` `POST /api/mirror/:sessionId/state` (with `X-Accel-Buffering: no` + disabled compression on SSE routes).
7. **Physically Accurate 3-Layer DIN 32976 + BANA Swell-Paper Export (`svg2pdf.js + jsPDF >= 4.2.1` + Raw `.svg`):** Shared pure-TS `packages/shared/src/swellSvgBuilder.ts` emits **3 strict global paint layers** (Layer 1: all anti-scorch `<pattern>` fills → Layer 2: all **`6.0 mm` `#FFFFFF` knockout under-strokes** leaving `2.5 mm` clearance/side without erasing adjacent shared walls! → Layer 3: all `1.0 mm` `#000000` contours + `12 mm` top-right orientation notch) with zero-`patternTransform` diagonal `<line>` tiles and DIN 32976 Marburg Medium Braille (`>= 0.5 mm` target raised height, **`r = 0.60 mm` / `1.2 mm` pre-swell dots**), tested against **production `vite build` + Fastify Helmet CSP**!

---

## Existing Repository Patterns & Conventions

- **[README.md](../README.md):** Defines the Mobile Web App ↔ Backend API Proxy ↔ Partner APIs + Swell-Paper boundary under the **MIT License** (`LICENSE`). **Pre-Submission Sync:** Update `README.md` to reflect the focused 2-mode scope (removing Tier-2 Berlin Map pitch), add the **Gemini Models** summary table paired with **`GEMINI_MODELS.md`**, and verify root `LICENSE` exists.
- **[SECURITY.md](../SECURITY.md):** Mandates zero client secrets, strict allowlist SVG sanitization, schema/size validation, explicit outbound timeouts, and minimal pinned lockfiles.
- **[.env.example](../.env.example):** Canonical server env vars (`NODE_ENV`, `PORT`, `APP_ORIGIN`, `ESPRESSO_BASE_URL`, `ESPRESSO_API_KEY`, `GRADIUM_API_KEY`, `GEMINI_API_KEY`, `TAVILY_API_KEY`). **Required Kickoff Cleanup:** Remove commented-out Vonage & ClickHouse entries (lines 26–33), add `DEMO_ACCESS_KEY=replace_with_random_stage_token`, `TRUST_PROXY_CIDRS=127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7`, and set default non-secret `ESPRESSO_BASE_URL=https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1`.
- **Verified Partner Specs:** `espresso-api/SKILL.md`, `espresso-api/references/sdk-and-examples.md`, `gradium-api/SKILL.md`, `gradium-text-to-speech/references/streaming.md`, `gradium-speech-to-text/references/realtime.md`, `gradium-text-to-speech/references/flagship-voices.md`, `gemini-api-dev/SKILL.md`, and `tavily-sdk/SKILL.md`.

---

## 1. F13 (Espresso API) Deep Dive, True-Vector Mechanics & Hit-Testing

### 1.1 Exact Verified API Contract & Hard Constraints

All constraints below are **[VERIFIED]** from `docs/f13-espresso-api.md` and `espresso-api/SKILL.md` (updated for Reference Image support, 27 Nov 2026):

| Dimension | Exact Specification | Architectural Implication |
|---|---|---|
| **Base URL & Endpoints** | `https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1`<br>`POST /chat/completions` · `GET /models` | OpenAI Chat Completions JSON; call via native Node `fetch` server-side only (zero extra OpenAI SDK). |
| **Auth & 48h Expiry** | `Authorization: Bearer $ESPRESSO_API_KEY`; **48-hour expiry**; browsers blocked directly | `GET /api/health` / `/readyz` probes `GET /models` on startup so key expiration never ambushes demos. |
| **Model & Statelessness** | `model: "espresso"`; only last `user` message read (max **8,000 chars** text + at most **1 reference image `<= 5 MB`**, total JSON body **`<= 8 MB`**; `413` above 8 MB); prior turns ignored | Gemini compiles standalone, complete prompts for diagrams/charts/maps, or pairs an optional caption with a base64 reference image for single-object drawings. |
| **Reference Image & Refused Inputs (`400`)** | **Supported:** 1 base64 `image_url` data URL (`PNG`/`JPEG`/`WebP` `<= 5 MB`, words optional, `labels`/`language`/`photo` all work; **always returns a Drawing**, never a Diagram/Chart/Map).<br>**Refused (`400`):** `stream: true`, `n > 1`, `tools`, non-text `response_format`, `audio`, and unusable reference images (remote `https://` links are never fetched, non-PNG/JPEG/WebP, `> 5 MB`, unreadable, or `> 1` image). | **Critical Routing Rule:** Single objects/products/artwork can use Espresso reference images directly; **Gemini 4 multimodal remains structurally required** to convert photographed **textbook diagrams, charts, and maps** into text-only Espresso prompts (since a reference image always forces Drawing mode). Never ask an LLM agent to output base64 in tool args — pass an opaque `image_path`/`capture_id`. |
| **Latency & Retries** | **Up to 300s (minutes-long)** non-streaming JSON; set `timeout: 300_000` ms & **`maxRetries: 0`** | Must run on persistent Node server via async job queue + SSE; never auto-retry slow requests. |
| **Rate Limit** | **Max 2 req/s per email** (shared across keys for same email); `429` sends `Retry-After` | Server token-bucket queue (max 1 req/s, burst 2) + SHA-256 disk cache (including image bytes when present) + Demo Access Gate protecting stage quota. |
| **4 Picture Kinds** | Selected implicitly by prompt phrasing (unless a reference image is attached, which **always** forces **Drawing**):<br>1. **Drawing** (default or any reference-image request; supports `labels: true` + 55-lang `language` + `photo: true`)<br>2. **Diagram** (textbook phrasing, text-only; own labels; supports `photo: true`)<br>3. **Chart** (17 types, text-only; inline prose data; labels follow prompt language; **NO `photo: true`**)<br>4. **Map** (explicit map/river phrasing, text-only; largest SVGs up to ~1 MB; **NO `photo: true`**) | Mode 1 uses **Textbook Diagrams (+ `photo: true`, text-only)**; Mode 2 strictly prompts **`"line chart of ..."`** (text-only, never ambiguous Line/Bar!) so chart LUT sonification is deterministic; single real objects/products/artwork can use **Reference-Image Drawings**. |
| **Aligned `photo: true` PNG** | Best-effort `generated_image.image` (`1024×1024` base64 PNG) for **drawings & diagrams ONLY**. Frame-aligned with the SVG; diagram PNG depicts shapes with **no text** (labels stay `<text>` in SVG). | Always null-guard `generated_image`. **[PROBE HOUR 1]:** Confirm `"the human heart, labelled" --photo` returns `generated_image.image`. Powers Blindfold X-Ray Reveal, Low-Vision Contrast Slider (~32–35% print readers), and zero-rasterizer Gemini grounding! |
| **SVG Output Spec** | Self-contained `<svg xmlns="http://www.w3.org/2000/svg">` with `width`, `height`, `viewBox`; zero scripts/external loads; real `<text>` (`Saans, 'Helvetica Neue', Helvetica, Arial, sans-serif`); size few KB to **~1 MB**. | Treat all external SVGs as untrusted; preserve document z-order (`preserveOrder: true`); fold safe CSS presentation rules into allowlisted attributes. |

### 1.2 Mitigating 30–300s Non-Streaming Latency + Locked 4-Asset Demo Vault

1. **Async Job Pipeline + SSE (`POST /api/diagrams` → `GET /api/diagrams/:jobId/events`):** Returns `202 Accepted { jobId }` in <30 ms; emits `preview_ready` (<2s), `espresso_rendering` (5s `: ping\n\n` heartbeats), `enriching_regions` (+2–4s), and `ready`. **Proxy Buffering Hygiene:** All SSE routes (`/api/diagrams/:id/events` and `/api/mirror/:id/stream`) MUST set `Cache-Control: no-cache`, `Connection: keep-alive`, **`X-Accel-Buffering: no`**, and **disable response compression** so Fly.io (75s idle timeout) / Railway proxies flush every chunk immediately!
2. **Zero-Dead-Air <2s Verbal Preview:** `gemini-4-hydrogen` immediately speaks a 1–2 sentence orientation via Gradium while Espresso renders asynchronously in the background ("Fire Early, Explore While Cooking" — giving Beat 2 a full 105-second runway!).
3. **Locked 4-Asset Instant Demo Vault (`apps/server/vault/`):** Pre-generated Saturday using **real live Espresso API calls**, with aligned PNGs stored as **separate binary `.png` files** (never high-entropy base64 blobs inside JSON!):
   - `human_heart` — Textbook Diagram + `photo: true` (**Stage Hero Mode 1**)
   - `renewable_energy_2026` — Strictly `"line chart of ..."` Tavily-grounded chart (**Stage Hero Mode 2**)
   - `volcano_cross_section` — Textbook Diagram + `photo: true` (Backup Hero / Camera Stand-In)
   - `plant_cell` — Textbook Diagram + `photo: true` (Biology Textbook Backup)
4. **Content-Addressed Persistent Disk Cache (`data/cache/<sha256>.json` + `<sha256>.png`):** Protects the 2 req/s quota during rehearsals and demos.

### 1.3 Defeating "Why Not SAM-2 + JPEG?": Three Living True-Vector F13 Mechanics

Every stage beat demonstrates native vector capabilities that are **mathematically impossible on raster JPEGs or SAM-2 pixel masks**:

1. **Open-Bézier Physiological Vector Flow + *"Simulate Sprinting (150 BPM)"* (~25 LOC Creativity Rocket Booster!):**
   - **Why NOT raw `getPointAtLength()` on closed organ outlines:** In textbook illustrations, the Aorta and Vena Cava are closed filled tube shapes (`M ... Z`); marching along a closed silhouette sends beads *up* the left wall and *backward* down the right wall!
   - **Clean Vector Solution:** `gemini-4-neon` outputs 2–4 explicit **open directional cubic Bézier `flowPaths`** in normalized `[0..1000]` SVG coordinates (e.g., `left_ventricle → aortic_arch → descending_aorta`, coral-red; `superior_vena_cava → right_atrium`, cobalt-blue; verified on the Vault Heart in 60 seconds!). Enforce a strict SVG path regex guard (**`^M[\d\s.,-]+(C[\d\s.,-]+)+$`**) on LLM-emitted `flowPaths` so malformed strings on uncached live diagrams never throw or draw stray lines. `SafeSvgRenderer` animates glowing beads strictly along these open `<path>` curves via `pathEl.getPointAtLength((t * bpmScale * len) % len)` at 60 fps!
   - **Live Interactive *"Simulate Sprinting (150 BPM)"* Toggle:** One tap or voice command flips `bpmScale` from `1.0` (Resting 72 BPM) → **`2.1` (Sprinting 150 BPM)**, accelerating the **SVG vector blood-flow beads**, the **Android LRA *lub-dub* haptic pulse cadence**, and the **Web Audio heartbeat thump** together in real time — turning a static textbook graphic into a living, playable tactile instrument!
2. **Mode 2 Strictly `"line chart of ..."` `x`-Sorted LUT + Live Dynamic Tavily Vector Overlay:**
   - Because `getPointAtLength(s)` is parameterized by arc length (not fingertip `x`), Mode 2 strictly prompts **`"line chart of ..."`**, extracts the primary open data curve (`<path>`/`<polyline>`, stripping any closing bottom-baseline segment), samples **256 `(x, y)` points sorted by `x`**, and binary-searches by fingertip `x` so both a glowing vector trace spark and continuous pentatonic pitch (`220–880 Hz`) track exact mathematical chart values!
   - Live Tavily verification can also drop a **dynamic glowing SVG target/comparison marker** (e.g., *"2026 Live Verified: 62% — Fraunhofer ISE"*) directly into the SVG coordinate plane!
3. **Zoom-Proof Infinite-Resolution Vector Region Isolation (`getScreenCTM().inverse()`):**
   - Double-tap or say *"Isolate Aorta"*: smoothly interpolates the root `<svg viewBox>` onto the region's exact mathematical bounding box at **500%+ magnification with zero pixelation** while dimming sibling vectors to 18% opacity.
   - Aligned `photo: true` X-Ray Reveal & Low-Vision Contrast Slider render the trusted PNG via React-controlled **`<image href={alignedPhotoUrl} opacity={sliderVal} width={vbW} height={vbH} />` inside the root `<svg>`** — SVG presentation attributes are exempt from `style-src 'self'` (zero inline HTML `style=""`!) and automatically track 500% `viewBox` zoom with millimeter alignment!
   - Pointer hit-testing ALWAYS converts `(clientX, clientY)` into original SVG root space via **`svgEl.getScreenCTM()!.inverse()`**, computing the exact zoom-compensated SDF rail threshold in `512×512` grid pixels:
     ```typescript
     const edgeRailSdfPx =
       EDGE_RAIL_HALF_WIDTH_MM * pxPerMm * (activeViewBoxW / svgRect.width) * letterboxScale;
     ```

### 1.4 Hardened SVG Sanitizer, Zero-Rasterizer Grounding & Aspect-Preserving Spatial Engine

```mermaid
flowchart TB
    RAW["Raw Espresso SVG (~10KB–1MB)\n+ Optional Aligned 1024x1024 PNG"] --> SAN["1. Hardened XML Sanitizer (fast-xml-parser >=5.11.2)\n• preserveOrder:true (keeps z-order!) + processEntities:false\n• 21-tag allowlist (<marker>) + <=5000 nodes, depth <=24, <use> depth <=3, max 64 <use>, cycle check\n• Namespace every id/#ref with ft_<diagramId>_\n• CSS specificity cascade (inline > #id > .class > tag > attr) + React 19 camelCase map\n• Flag nonRendered:true on <defs>/<clipPath>/<mask>/<pattern>/<symbol>/<marker>/display:none"]
    SAN --> CLUS["2. Structural Pre-Clusterer (<30ms)\n• Exclude nonRendered subtrees & >85% background rects\n• Extract <text> anchors + leader lines + [0..1000] normalized bboxes/centroids\n• Group into 8–25 semantic candidate clusters (<15 KB JSON — ZERO raw 1 MB XML!)"]
    CLUS --> GEM["3. GA v1 Gemini 4 Grounding (gemini-4-neon, ZERO server PNG lib!)\n• Diagrams/Drawings: raw Espresso 1024x1024 PNG + <15 KB [0..1000] cluster JSON\n• Charts/Maps (no photo): <15 KB cluster + <text> JSON ONLY\n→ Outputs TactileDiagramSpec JSON (+ regex-guarded open Bézier flowPaths)"]
    CLUS -. "Deterministic Fallback\n(Leader-line + Voronoi nearest <text>)" .-> SPEC["TactileDiagramSpec + SafeSvgNode AST"]
    GEM --> SPEC
    SPEC --> CLIENT["Client Init (~25–35ms once per diagram)"]
    CLIENT --> IDB["Uniform Letterboxed 512x512 Uint8Array ID-Buffer\n• Uniform scale s = 512 / max(vbW, vbH) (zero 16:9 SDF warp!)\n• All 7 primitives + bounded flattened <use> + skip nonRendered\n• True SVG painter's z-order separating fill!=='none' vs stroke!=='none'\n• Final overlay pass: dilated 4.0 mm open curves & landmarks"]
    IDB --> SDF["Felzenszwalb-Huttenlocher 2D EDT (SDF)\nO(W·H) isotropic distance & gradient field (~10ms pure TS)"]
    SDF --> LOOP["60–120Hz Pointer Loop (<0.2ms / frame)\n• svgEl.getScreenCTM().inverse() + zoom-scaled edgeRailSdfPx\n• 500ms Android Long-Press Guard + 36px Outer Gutter + 3-Tier Disclosure"]
```

#### Six Mandatory Rules in `apps/server/src/services/svgSanitizer.ts`

1. **Preserve Exact SVG Document Order & Block Entity CVEs:**
   ```typescript
   const parser = new XMLParser({
     preserveOrder: true,          // MANDATORY: default false scrambles SVG painter's z-order!
     ignoreAttributes: false,
     attributeNamePrefix: "@_",
     processEntities: false,       // Blocks CVE-2026-26278, CVE-2026-33036, CVE-2026-33349, CVE-2026-41650
     allowBooleanAttributes: true,
   });
   ```
2. **Hard Structural & `<use>` Amplification Caps (Blocks SVG "Billion Laughs" DoS):** Reject or truncate cleanly beyond **`MAX_AST_NODES = 5_000`**, **`MAX_TREE_DEPTH = 24`**, **`MAX_USE_DEPTH = 3`**, **`MAX_USE_INSTANCES = 64`**, with explicit **`visitedIds` cycle detection** during `<use>` dereferencing!
3. **Per-Diagram Global DOM ID Namespacing:** Prefix every `id` and every internal `#ref` (`href`, `url(#id)`, `clip-path`, `mask`, `fill`, `stroke`, `marker-start`, `marker-mid`, `marker-end`) with **`ft_${shortDiagramId}_`** so inline SVGs can never collide with React's `#root` or between `SafeSvgRenderer` and `SwellExportModal`'s live preview!
4. **Strict 21-Tag Allowlist + `nonRendered` Tagging (Preserving Arrowheads!):** Allow strictly `svg, g, path, circle, ellipse, rect, line, polyline, polygon, text, tspan, defs, linearGradient, radialGradient, stop, clipPath, pattern, use, mask, symbol, marker` (internal fragment `#id` refs ONLY; strip `<script>`, `<foreignObject>`, `<animate*>`, `<set>`, `<iframe>`, `<object>`, `<embed>`, external `<image>`, and all `on*` handlers). Mark `nonRendered: true` on `<defs>`, `<clipPath>`, `<mask>`, `<pattern>`, `<symbol>`, `<marker>`, and any node with `display="none"` or `visibility="hidden"` so `spatialIndex.ts` skips non-visible definitions while `SafeSvgRenderer` renders `<defs>` arrowheads normally! Also flatten bounded `<use href="#...">` references into transformed geometry records for `spatialIndex.ts`.
5. **CSS Cascade Folding:** Parse safe presentation declarations (`fill`, `stroke`, `stroke-width`, `opacity`, `fill-opacity`, `stroke-opacity`, `stroke-dasharray`, `stroke-dashoffset`, `stroke-linecap`, `stroke-linejoin`, `stroke-miterlimit`, `fill-rule`, `clip-rule`, `vector-effect`, `paint-order`, `marker-start`, `marker-mid`, `marker-end`, `font-family`, `font-size`, `font-style`, `font-weight`, `letter-spacing`, `text-anchor`, `text-decoration`, `dominant-baseline`, `stop-color`, `stop-opacity`, `shape-rendering`, `display`, `visibility`) with explicit specificity precedence **`inline style` > `#id` > `.class` > `tag` > existing presentation attr** (honoring `!important`), rejecting any value containing `url(http`, `javascript:`, or `expression(`, and preserving SVG's default `fill="#000000"` vs explicit `fill="none"`.
6. **Complete React 19 `SVG_ATTR_TO_REACT` Prop Map:** `SafeSvgRenderer.tsx` maps every allowlisted XML attribute to its exact React 19 prop name: `viewBox`, `preserveAspectRatio`, `gradientUnits`, `gradientTransform`, `patternUnits`, `patternContentUnits`, `patternTransform`, `clipPathUnits`, `maskUnits`, `spreadMethod`, `markerWidth`, `markerHeight`, `refX`, `refY`, `orient`, `marker-start`→`markerStart`, `marker-mid`→`markerMid`, `marker-end`→`markerEnd`, `stroke-width`→`strokeWidth`, `stroke-dasharray`→`strokeDasharray`, `stroke-dashoffset`→`strokeDashoffset`, `stroke-linecap`→`strokeLinecap`, `stroke-linejoin`→`strokeLinejoin`, `stroke-miterlimit`→`strokeMiterlimit`, `stroke-opacity`→`strokeOpacity`, `fill-rule`→`fillRule`, `fill-opacity`→`fillOpacity`, `clip-path`→`clipPath`, `clip-rule`→`clipRule`, `vector-effect`→`vectorEffect`, `paint-order`→`paintOrder`, `font-family`→`fontFamily`, `font-size`→`fontSize`, `font-style`→`fontStyle`, `font-weight`→`fontWeight`, `letter-spacing`→`letterSpacing`, `text-anchor`→`textAnchor`, `text-decoration`→`textDecoration`, `dominant-baseline`→`dominantBaseline`, `stop-color`→`stopColor`, `stop-opacity`→`stopOpacity`, `shape-rendering`→`shapeRendering`, `class`→`className`, `xlink:href`→`href` (strictly `#id` only), while **explicitly dropping deprecated `xml:space`**.

#### Zero-Rasterizer Grounding & Isotropic `spatialIndex.ts`

- **Grounding Without Any Server PNG Library:** `svgClusterer.ts` normalizes every cluster's bounding box `[ymin, xmin, ymax, xmax]` and centroid `[cy, cx]` into Gemini's native **`[0..1000]`** spatial coordinate system (`<15 KB` JSON). For diagrams/drawings with `photo: true`, we send the **raw untouched Espresso `1024×1024` PNG + `<15 KB` `[0..1000]` cluster JSON** directly to `gemini-4-neon`. For charts/maps (where Espresso does NOT emit `photo: true`), we send **`<15 KB` cluster + `<text>` JSON only** (charts already carry explicit axis/series `<text>` labels!).
- **Isotropic Letterboxed `512×512` ID-Buffer & True Painter's Z-Order:**
  - Compute uniform scale **`s = 512 / Math.max(vbW, vbH)`** with centered offsets `(ox, oy)` so 16:9 charts never distort Euclidean distances or SDF normals `(nx, ny)`!
  - Paint visible shapes (`!node.nonRendered`, excluding full-canvas background `<rect>`s `> 85%` viewBox area) in **true SVG document painter's z-order** (expanding bounded `<use>` refs and pre-flattened `<g transform>` matrices), calling `ctx.fill()` ONLY when resolved `fill !== "none"` and `ctx.stroke()` ONLY when resolved `stroke !== "none"`.
  - Run a **final overlay pass** painting open stroked curves (line charts, rivers) dilated to physical `OPEN_STROKE_TRACE_WIDTH_MM = 4.0 mm` and point landmarks so thin features remain easily touch-selectable on top of filled regions!

---

## 2. Single Source of Truth: Tactile Constants, Mobile Haptics & Accessibility Reality

### 2.1 Canonical Physical-Millimeter & Interaction Constants (`packages/shared/src/constants.ts`)

All documents (`00`–`03`) and client/server modules reference **these exact constants**:

```typescript
export const TACTILE_CONSTANTS = {
  // Spatial & Palani-Giudice Physical Thresholds
  // pxPerMm = Math.min(window.innerWidth, window.innerHeight) / deviceShortEdgeMm
  // (deviceShortEdgeMm defaults: 66 mm mobile <=500 CSS px, 148 mm tablet; ruler-calibrated via ?mm=64!)
  ID_BUFFER_SIZE: 512,                     // Uniform letterboxed Uint8Array + Felzenszwalb SDF grid
  DEFAULT_MOBILE_SHORT_EDGE_MM: 66,        // Physical screen width fallback for smartphones
  DEFAULT_TABLET_SHORT_EDGE_MM: 148,       // Physical screen width fallback for tablets
  EDGE_RAIL_HALF_WIDTH_MM: 1.0,            // Total magnetic boundary rail width = 2.0 mm (zoom-compensated)
  OPEN_STROKE_TRACE_WIDTH_MM: 4.0,         // Active line-tracing width (Palani, Fink & Giudice 2020 verified)
  BEZEL_DEAD_ZONE_GUTTER_X_PX: 36,         // 34–38 px OUTER left/right padding gutter (prevents Android Swipe-Back without clipping SVG!)
  BEZEL_DEAD_ZONE_GUTTER_Y_PX: 18,         // 16–20 px outer top/bottom padding gutter

  // DIN 32976 + BANA Swell-Paper Export Physics
  MIN_SWELL_STROKE_MM: 1.0,                // Primary pure-#000000 contour stroke width
  SWELL_KNOCKOUT_STROKE_MM: 6.0,           // White under-stroke = 1.0 + 2×2.5 mm → 2.5 mm clearance/side!
  SWELL_ORIENTATION_NOTCH_MM: 12.0,        // Top-right corner tactile page-orientation mark
  BRAILLE_TARGET_RAISED_HEIGHT_MM: 0.6,    // DIN 32976 >= 0.5 mm (target 0.6–0.7 mm raised dot height)
  BRAILLE_DOT_PRE_SWELL_RADIUS_MM: 0.60,   // 1.20 mm printed dot (within 1.17–1.43 mm swell optimal range)
  BRAILLE_DOT_PITCH_MM: 2.5,               // Intra-cell horizontal & vertical center-to-center
  BRAILLE_CELL_PITCH_MM: 6.0,              // Inter-cell horizontal center-to-center
  BRAILLE_LINE_PITCH_MM: 10.0,             // Baseline-to-baseline line spacing

  // Anti-"Speech-Interruption-Wall" Velocity & 3-Tier Disclosure Gates
  FAST_SWEEP_SILENCE_PX_PER_SEC: 180,      // Above this speed: ZERO TTS (haptics + non-speech audio only)
  SLOW_SPEAK_MAX_PX_PER_SEC: 120,          // Must slow below this to trigger Tier-2 name
  TIER2_NAME_DWELL_MS: 150,                // Dwell to announce concise 1–3 word region label
  TIER3_EXPLAIN_DWELL_MS: 850,             // Deep dwell (or double-tap) for full 1–2 sentence explanation
  MOTION_ACTIVE_MIN_PX_PER_SEC: 10,        // Below this: finger stationary → surface friction fades silent

  // Single-Owner Android Haptic Arbiter & Live Physiology
  EDGE_SNAP_MS: 20,                        // Crisp boundary crossing pulse
  EDGE_SNAP_COOLDOWN_MS: 65,               // Minimum spacing between boundary snaps
  TEXTURE_REPEAT_COOLDOWN_MS: 250,         // Minimum spacing between region texture pulses (prevents IPC drops)
  RESTING_BPM: 72,                         // bpmScale = 1.0
  SPRINT_BPM: 150,                         // bpmScale = 2.08 (~2.1× live acceleration!)
  MIRROR_PUBLISH_HZ: 16,                   // ~62 ms throttled cursor/HUD telemetry to POST /api/mirror/:id/state
  PATTERNS: {
    pulse_heartbeat: [30, 75, 45],         // Ventricles / heart chambers (lub-dub; interval scales with 1/bpmScale)
    flow_smooth:     [16, 28, 16, 28],     // Aorta / vessels / rivers
    ridge_rough:     [12, 14, 12, 14, 12], // Volcano walls / cell membrane
    solid_dense:     [42],                 // Dense bars / core structures
    landmark_pin:    [18, 35, 18],         // Pins / chart peaks
    harmonic_curve:  [14],                 // Curve intercepts / data ticks
  },
} as const;
```

### 2.2 Verified 2025/2026 Platform Reality Matrix (Haptics, Audio Routing, Edge Gestures & Screen Readers)

| Platform Constraint | Verified 2025/2026 Truth | Concrete Engineering Solution in Fingertip |
|---|---|---|
| **Android Chrome Vibration, IPC Throttling, `500 ms` Long-Press & Edge-Back** | `navigator.vibrate()` works with sticky user activation (foreground tab only), **but** rapid calls on `pointermove` trigger Chromium IPC drops, **Android Do Not Disturb (`DND ON`) silently kills vibration**, **Android Chrome fires a native `500 ms` long-press context/selection menu** (350 ms BEFORE our `850 ms` Tier-3 dwell!), and edge sweeps trigger **Android OS Swipe-Back** closing the PWA! | Route all pulses through a **Single-Owner Haptic Arbiter** (`edge_snap > region_texture`, `65 ms` edge / `>=250 ms` texture cooldown). Stage phone runs **DND = OFF + Airplane Mode = ON + Wi-Fi = ON**. On `TactileCanvas.tsx`, lock CSS `touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; overscroll-behavior: none;`, attach `onContextMenu={(e) => e.preventDefault()}` and `setPointerCapture(e.pointerId)` on `pointerdown`, silence Web Audio + call `navigator.vibrate(0)` immediately on `pointerup`/`pointercancel`/`pointerleave`, and apply **`34–38 px` outer left/right gutter padding** (`16–20 px` top/bottom; low wooden frame-bump click) so the SVG is never clipped while preventing OS Swipe-Back! |
| **iOS Safari Haptics (`navigator.vibrate` & `switch`)** | `navigator.vibrate()` permanently unsupported. WebKit PR #38473 restricts hidden `<input type="checkbox" switch>` `<label>.click()` strictly to synchronous discrete taps (`click`/`pointerup`) — fails in timers and degrades continuous dragging. | On iOS, restrict switch-tick strictly to discrete button/`pointerup` confirmations; continuous drag exploration runs 100% on the **Web Audio-Tactile Synthesizer** (10 ms boundary clicks + velocity-coupled friction + 55–110 Hz speaker-coil sub-bass + stereo panning + sonar). |
| **iOS `navigator.audioSession` Loudspeaker vs. Earpiece** | `'play-and-record'` signals telephony/VoIP and frequently routes iOS audio to the **quiet top earpiece** (and 16 kHz HFP BT). **`'playback'`** ignores the Ring/Silent switch AND drives the **loud bottom media loudspeaker** [VERIFIED]. | Default **`navigator.audioSession.type = 'playback'`** on first tap! Switch to `'play-and-record'` **ONLY** while Hold-to-Ask mic capture is active (TTS paused), stop all mic tracks immediately on release, and restore **`'playback'`**! |
| **Mobile TalkBack & VoiceOver Single-Finger Interception** | Android TalkBack ignores `role="application"`; iOS VoiceOver has no web `UIAccessibilityTraitAllowsDirectInteraction` API. Single-finger drags are intercepted when TalkBack/VoiceOver is active. | Ship **Direct Tactile Mode** alongside a native-swipeable **Accessible Region List Mode** (`AccessibleRegionList.tsx`, standard ARIA buttons + neighbor clues + Q&A trigger), scoping a thin native Direct-Touch + CoreHaptics wrapper honestly as Day-2 post-hackathon work. |

### 2.3 Stage Single-Audio-Master, Silent `/mirror` Audience Sensory HUD & Hardware Contingency

- **STRICTLY ONE AUDIO MASTER ON STAGE:**
  - **Recommended:** Judge's Android phone outputs **both tactile LRA haptics AND PA audio (USB-C/3.5mm cable or single low-latency speaker at stage mic)** while projector `/mirror` runs **100% SILENT VISUAL-ONLY** (zero Web Audio, zero Gradium sockets, zero PA echo!).
  - **Wireless Backup (no cable to judge):** Mute phone media volume (`0%`, haptics-only) while `/mirror` laptop runs as the sole PA audio master (pausing cleanly on Hold-to-Ask `mic_start`). **NEVER play audio from both devices!**
- **Projector `/mirror` Audience Sensory HUD:** Receives coalesced `15–20 Hz` state packets from `POST /api/mirror/:sessionId/state` over `GET /api/mirror/:sessionId/stream` SSE and renders beside the translucent vector + glowing neon fingertip trail: **(1) live haptic pulse oscilloscope waveform**, **(2) SDF edge-rail magnet vector**, **(3) active region + `<5 ms` Gradium barge-in meter**, and **(4) 20s blindfold countdown timer** so the entire auditorium *sees* what the blindfolded judge feels!
- **Pre-Kickoff Android Hardware Gate (Before Sat 12:00):** Confirm physical **Android LRA flagship** (Pixel/Galaxy) owner + measure physical screen width in mm for `?mm=` calibration. *Plan B:* Borrow organizer/mentor Pixel/Galaxy at Hour 0, or run iPhone-only fallback (`audioSession.type = 'playback'` loudspeaker Web Audio-Tactile + discrete tap switch ticks + physical tactile prop).

---

## 3. Full Partner Stack Architecture (Zero Bolted-On Fluff)

```mermaid
sequenceDiagram
    autonumber
    actor User as Student / Blindfolded Judge (Phone PWA)
    participant API as Fastify Backend (CIDR trustProxy, Demo Gate)
    participant GEM as Gemini 4 Hydrogen / Neon (GA v1)
    participant TAV as Tavily Search + Extract API
    participant F13 as F13 Espresso SVG API
    participant GRA as Gradium WS (1 TTS + On-Demand STT)
    participant HUD as Silent Projector /mirror HUD

    Note over User,HUD: Flow A: Camera Photo or Live Voice → F13 Tactile Vector
    User->>GRA: Hold-to-Ask: open on-demand STT WS (dynamic ctx.sampleRate PCM)
    GRA-->>User: Boosted diagram keywords + Semantic VAD → flush → close STT
    User->>API: POST /api/diagrams (X-Demo-Key / HttpOnly cookie)
    opt Mode 2 Live Data Grounding (Parallel Search + Extract)
        API->>TAV: Promise.all([search(q1), search(q2)]) + selective extract(topUrl)
        TAV-->>API: Verified 2026 numbers + validated https:// citation URLs
    end
    API->>GEM: gemini-4-hydrogen (v1, <untrusted_data> delimiters): Prompt + <2s verbal overview
    API-->>User: SSE preview_ready (instant overview + Tavily sources shown & spoken in <2s!)
    API->>F13: POST /chat/completions { model:"espresso", photo:true (diagrams only) } (300s, 0 retries)
    F13-->>API: SVG (~10KB–1MB) + optional aligned 1024x1024 PNG
    API->>API: Hardened XML Sanitizer (preserveOrder:true, processEntities:false, <use> caps) + 8–25 Clusterer
    API->>GEM: gemini-4-neon (v1): raw Espresso PNG + <15 KB [0..1000] cluster JSON (or JSON-only for charts)
    API-->>User: SSE ready { ast, regions, flowPaths, alignedPhotoUrl, citations }

    Note over User,HUD: Flow B: <16ms Haptics, Open-Bézier Flow (72↔150 BPM), <5ms Barge-In & Silent HUD
    User->>User: pointermove → getScreenCTM().inverse() → ID-Buffer+SDF (<0.2ms) → Haptic Arbiter + WebAudio
    User-->>API: POST /api/mirror/:id/state (throttled 15–20 Hz cursor + telemetry)
    API-->>HUD: SSE /api/mirror/:id/stream (SILENT visual-only oscilloscope + trail!)
    User->>GRA: Single TTS WS (inFlightReqIds<=2, setup+text+<flush>+eos)
    GRA-->>User: Streaming PCM (~120–220ms TTFA); exit stops WebAudio (<5ms)
    User->>API: Voice Q&A grounded in touched regionId
    API->>GEM: gemini-4-hydrogen (v1, stream:true, previous_interaction_id + re-sent system_instruction!)
    API-->>User: Sentence-by-sentence stream → Gradium TTS WS (<flush>)
```

### 3.1 Gradium Realtime Voice (Concurrency-Safe & Sample-Rate-Safe Protocol)

All wire semantics are **[VERIFIED]** from `gradium-api/SKILL.md`, `gradium-text-to-speech/references/streaming.md`, `gradium-speech-to-text/references/realtime.md`, and `gradium-text-to-speech/references/flagship-voices.md`:

- **Canonical Global Host:** `https://api.gradium.ai/api` and `wss://api.gradium.ai/api/speech/{tts|asr}` — **NEVER** retired `eu.api.gradium.ai`.
- **Auth + Proxy Fallback:** `POST /api/voice/token` (protected by Demo Access Gate) mints a short-lived `?token=` via `GET https://api.gradium.ai/api/api-keys/token` (`x-api-key: $GRADIUM_API_KEY`). **[PROBE HOUR 1]:** Confirm exact JSON response field, TTL, and browser CORS; deterministic fallback = 40-line Fastify WS proxy (`/api/voice/ws`, `@fastify/websocket`, MIT).
- **TTS WebSocket — Concurrency-Leak-Proof Barge-In (`inFlightReqIds.size <= 2`):**
  - Open **1 persistent TTS WS** on the active handset (`close_ws_on_eos: false`, `output_format: "pcm_24000"`, **0 sockets on `/mirror`**!). Every multiplexed utterance sends its own `setup` + unique `client_req_id` + `text` (`"<flush>"`) + `end_of_stream`, placing **`padding_bonus` and `rewrite_rules` strictly inside `json_config`** (verified in `gradium-text-to-speech/SKILL.md` L59–74 — NOT top-level `setup`!):
    ```json
    {"type":"setup","client_req_id":"r43","model_name":"default","voice_id":"4SZHfMpw-p46Ywgs","output_format":"pcm_24000","close_ws_on_eos":false,"json_config":{"temp":0.4,"padding_bonus":-1.0,"rewrite_rules":"en"}}
    ```
    *(Include top-level `pronunciation_id` ONLY when defined — never send `""` or `null`, which triggers `422`!)*
  - **CRITICAL Concurrency Fix:** Ignoring an abandoned `client_req_id` does NOT stop Gradium's server from completing synthesis until `end_of_stream`. Therefore:
    1. Enforce **`inFlightReqIds.size <= 2`** locally.
    2. Cache decoded PCM of short 1–3 word Tier-2 `shortSpokenLabel` clips in a client LRU map so region revisits cost **zero WS calls** (<25 ms!).
    3. Dispatch Tier-3 Gemini explanations **one sentence at a time**; if the user barges in mid-paragraph, cleanly abort/reopen the TTS WS (or let the short in-flight chunk drain) so abandoned requests never exhaust the hackathon 2–5 stream cap!
    4. Proactively rotate the TTS WS at `t = 240s` (under the 300s session cap).
  - **Verified Flagship Voices:** Primary EN **`4SZHfMpw-p46Ywgs` (Harper)**; primary DE **`p6Uutkyi3j2iNAUu` (Annika)** / `3ZKKapPOvuWFcw9f` (Anton).
- **STT WebSocket — Static Worklet + Dynamic `audioContext.sampleRate` Negotiation:**
  - Load static **`apps/web/public/worklets/pcm48k-processor.js`** via `audioContext.audioWorklet.addModule('/worklets/pcm48k-processor.js')` (zero Vite `<4 KB` data-URI inlining → 100% compatible with production CSP `script-src 'self'; worker-src 'self'; child-src 'self'`!).
  - **Runtime Sample-Rate Negotiation (Prevents Pitch-Shifted Garbled STT!):** Request `new AudioContext({ sampleRate: 48000 })`, **inspect actual `ctx.sampleRate`**, and map directly to Gradium's verified native formats (`48000 → "pcm_48000"`, `44100 → "pcm_44100"`, `24000 → "pcm_24000"`, `16000 → "pcm_16000"` [VERIFIED in `realtime.md` line 21!]), falling back to a 10-line linear resampler ONLY for exotic rates!
  - Open **1 on-demand STT WS** strictly during Hold-to-Ask (`delay_in_frames: 6`, explicit `language`, dynamic single-token diagram-label keyword boosting `boost: 3`, max 500 entries, JSON text frames with base64 ~80 ms chunks, native Semantic VAD `step.vad` + `flush` → space-joined `text` tokens) and close immediately after `end_of_stream`.

### 3.2 Google DeepMind Gemini (GA `v1` Core Path + Per-Turn `system_instruction` Rule)

All model IDs and GA `v1` Interactions API rules are **[VERIFIED]** from `gemini-api-dev/SKILL.md`:

- **SDK:** `@google/genai >= 3.5.0` (Apache-2.0) on **GA `v1` Interactions API** (`client.interactions.create`) — zero legacy `@google/generative-ai` or deprecated `2.5`/`2.0`/`1.5` models.
- **CRITICAL GA `v1` Gotcha (Verified Line 62 of `gemini-api-dev/SKILL.md`):** **`tools`, `system_instruction`, and `generation_config` are interaction-scoped — they MUST be re-specified on EVERY turn**, even when passing `previous_interaction_id`! Re-sending our strict 1–2 sentence blind-conciseness `system_instruction` on every Q&A turn guarantees Gemini never drifts into multi-paragraph markdown essays.
- **Hour-0 Docs Verification:** Fetch `image-understanding.md` and `structured-output.md` from the Gemini Docs MCP / `aistudio.google.com/docs` at Hour 0 to confirm exact Interactions API multimodal image block shape (`{ type: "image", data, mime_type }`) before coding `geminiService.ts`.
- **Two GA `v1` Models in Live Core Path:**
  1. **`gemini-4-hydrogen` (`v1`):** Camera textbook JPEG / voice request (wrapped in `<untrusted_data>` tags!) → tactile Espresso prompt + immediate <2s spoken overview; AND stateful (`previous_interaction_id` + re-sent `system_instruction`, `stream: true`) finger-grounded live voice Q&A.
  2. **`gemini-4-neon` (`v1`):** Maps **raw Espresso `1024×1024` PNG + `<15 KB` `[0..1000]` cluster JSON** (diagrams/drawings) OR **`<15 KB` cluster + `<text>` JSON only** (charts/maps) → `TactileDiagramSpec` JSON (regions, neighbor graph, haptic profiles, AND explicit open cubic Bézier `flowPaths`!).
  - *Optional Async Stretch:* `gemini-decision-1` (`v1beta`) strictly offline/async after generation — NEVER in the serial voice critical path!
- **DeepMind Track Docs:** Document exact model IDs, API versions, and live file/line call sites in both **`GEMINI_MODELS.md`** (included in repo root) and a summary table in **`README.md`**.

### 3.3 Tavily (Parallel Multi-Query `search()` + Selective `extract()` Pipeline)

Verified from `tavily-sdk/SKILL.md` (`@tavily/core`, MIT, queries <= 400 chars):

1. **Mode 2 Live Verification & Data Grounding (`< 2s` via `Promise.all`):** Execute **2 parallel targeted `search()` queries** (`timeRange: "year"`, `excludeDomains: ["reddit.com", "quora.com"]`, `searchDepth: "fast"`, **`chunksPerSource: 3`**, `maxResults: 4` — e.g., Germany 2026 renewable share overall + solar/wind breakdown) + **selective `extract()`** using the exact `@tavily/core` positional signature `client.extract([topUrl], { extractDepth: "basic", query, chunksPerSource: 2 })` wrapped in a **strict `2.0 s` `Promise.race` timeout** (falling back cleanly to the already-retrieved `search()` chunks so third-party slow/Cloudflare sites never stall Beat 4!).
   - Surfaces a crisp **"Tavily Verified Sources"** strip (domain, title, extracted figure, strictly validated `^https://` link with `rel="noopener noreferrer"`) right beside the sonified F13 line chart, and injects verified figures into Gemini/Espresso prompts (or drops a **live glowing SVG target/comparison marker** onto the verified F13 chart if Hour-1 Probe #3 shows chart latency > 8s!).
2. **Live Voice Q&A Fact-Checking (`searchDepth: "ultra-fast"`, `maxResults: 3`):** Triggered selectively for current-data follow-up questions, wrapped inside `<untrusted_data>` delimiters before passing to `gemini-4-hydrogen`.
3. **Hour-0 Sponsor Check:** Confirm exact "Best Use of Tavily" judging criteria with Tavily's Berlin sponsor rep at Sat 12:00 kickoff.

### 3.4 Physically Accurate DIN 32976 + BANA Swell-Paper Export (`svg2pdf.js + jsPDF >= 4.2.1`)

Physical specs below are **[VERIFIED]** against **DIN 32976** (German tactile writing standard, Marburg Medium pitch), **BANA Guidelines and Standards for Tactile Graphics**, and PIAF/ZyFuse thermal physics *(NOT pharma-box ISO 17351)*:

| Physical Parameter | Verified DIN 32976 / BANA / PIAF Spec | Exact Rule in `packages/shared/src/swellSvgBuilder.ts` |
|---|---|---|
| **Pure Carbon Ink** | **100% Pure Carbon Black (`#000000` / `K=100%`)** only | All raised lines/dots = `#000000`; background & knockout halos = `#FFFFFF`; zero grays/gradients. |
| **Anti-Scorch Hatch Fills (Zero `patternTransform`!)** | Large black fills (`> 40 mm²`) overheat/blister PIAF/ZyFuse rollers; `svg2pdf.js` breaks on `patternTransform="rotate(45)"` [VERIFIED] | Define 4 pure-black `patternUnits="userSpaceOnUse"` tiles (`3×3 mm`) using **explicit diagonal/horizontal `<line>` and `<circle>` geometry with ZERO `patternTransform` and ZERO nested `viewBox`**! |
| **3-Layer Paint Order & Correct `6.0 mm` White Knockout Halo** | Contours **`1.0 mm`** (`>= 0.8 mm`); BANA requires **`2.0–3.0 mm` blank clearance per side** around lines/markers. Because SVG `stroke-width` splits half per side, a `2.0 mm` white stroke only leaves `0.5 mm`/side (thermally bridges!), AND drawing regions sequentially causes Region B's halo to erase Region A's adjacent shared wall! | Emit `swellSvgBuilder.ts` in **3 strict global layers**: **Layer 1** = all anti-scorch `<pattern>` region fills → **Layer 2** = all **`SWELL_KNOCKOUT_STROKE_MM = 6.0 mm`** `#FFFFFF` knockout under-strokes (`(6.0 - 1.0)/2 = 2.5 mm` gap/side!) → **Layer 3** = all `1.0 mm` `#000000` primary contours + **`12 mm` top-right orientation notch** on top! Drop micro-clutter (`bbox < 2.5 mm`). Preview in `SwellExportModal.tsx` via `SafeSvgRenderer` (or Blob `<img>` — zero `dangerouslySetInnerHTML`). |
| **DIN 32976 / Marburg Medium Vector Braille** | **2.5 mm** dot pitch (H & V), **6.0 mm** cell pitch, **10.0 mm** line pitch, **`>= 0.5 mm` (target `0.6–0.7 mm`)** raised reading height; optimal pre-swell dot diameter **`1.17–1.43 mm`** (`1.20 mm` = **`r = 0.60 mm`**) | Pure-TS MIT Grade-1 UEB + German *Basis-Braille* (`ä, ö, ü, ß`, numbers/capitals) renders every dot as a pure-black **`<circle r="0.60" fill="#000000">`** in exact millimeter coordinates — zero TTF font bugs, zero GPL `liblouis`! |

- **Locked Export Pipeline (2-Page A4 `210×297 mm`, 15 mm margins):**
  - Client-side **`svg2pdf.js` + `jsPDF >= 4.2.1`** (both MIT; zero server PDF bloat!) + always-available **Download Raw Vector `.svg`** (100% vector via browser Print-to-PDF).
  - **Hour-2 15-Minute Production-CSP Spike (Sat 14:00–16:00):** Because `svg2pdf.js` injects temporary `<style>` elements during PDF conversion [VERIFIED], test our zero-`patternTransform` `<pattern>` tiles AND `AudioWorklet` strictly on a **production `vite build` served by Fastify with production Helmet CSP enabled** (passing `styleNonce` or explicit `style-src-attr` if needed — NEVER testing only on `vite dev`!). If `<pattern>` drops in PDF, render Page 1's pure `#000000`/`#FFFFFF` hatch graphic at crisp **300-DPI 1-bit monochrome `<canvas>`** into `jsPDF` (`doc.addImage`) while keeping Page 2 **100% vector Marburg `<circle>` Braille dots** + keeping downloadable `.svg` 100% vector!

---

## 4. Aikido Security ("Most Secure Build") & Adversarial Hardening

| Aikido Scanner / Threat | Concrete Engineering Control Built From Commit 1 |
|---|---|
| **SCA CVEs & Licenses (~14 Production MIT / Apache-2.0 Runtime Deps)** | • Pin **`"jspdf": ">=4.2.1"`** (patches verified 2025–2026 CVEs: `CVE-2025-68428` CVSS 9.2 LFI, `CVE-2026-24737` Acroform JS injection, `CVE-2026-25535` GIF DoS, `CVE-2026-31938` XSS) and verify npm `optionalDependencies` (`canvg`/`html2canvas`/`dompurify`) via `npm ls` / `--omit=optional` or Vite `rollupOptions.external` during Scan #1.<br>• Pin **`"fast-xml-parser": ">=5.11.2"`** (`processEntities: false`, `preserveOrder: true` — patches `CVE-2026-26278`, `CVE-2026-33036`, `CVE-2026-33349`, `CVE-2026-41650`).<br>• Explicitly excluded: `vite-plugin-pwa`/Workbox, `pdfkit`, server `dompurify`/`linkedom`, `@resvg/resvg-js` (`MPL-2.0`), `sharp` (`LGPL-3.0`), `svg-to-pdfkit` (deprecated), `liblouis-js` (`GPL-3.0`). |
| **SAST (Opengrep/Semgrep) & SVG Adversarial DoS/XSS** | • **Zero `dangerouslySetInnerHTML`** (pure React 19 `SafeSvgRenderer` with complete `SVG_ATTR_TO_REACT` camelCase map; aligned PNG rendered via `<image opacity={sliderVal}>` inside `<svg>`).<br>• Hard AST/recursion limits (`<= 5,000` nodes, depth `<= 24`, `<use>` depth `<= 3`, max `64` `<use>`, cycle detection), 21-tag allowlist (`<marker>` included), and per-diagram `ft_<id>_` DOM `id`/`#ref` namespacing.<br>• Hardcoded partner origins + `redirect: "error"` (zero SSRF); `^[a-f0-9-]{8,64}$` ID regex + `path.resolve` containment check (zero Path Traversal); zero DB/SQL, zero `eval`/`child_process`. |
| **Container / IaC Hardening (Fly.io / Railway)** | • Multi-stage **`Dockerfile`** pinned to an exact digest (**`node:22.x.y-alpine@sha256:...`**), running **`apk upgrade --no-cache`**, **`COPY --chown=node:node`**, explicit **`USER node`**, `ENV NODE_ENV=production`, and an explicit **`HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`** (clears Aikido/Trivy `DS026` & Checkov `CKV_DOCKER_2`!).<br>• Strict **`.dockerignore`** excluding `.env*`, `.git`, `node_modules`, `research/`, `*.log`. |
| **SAST-Clean `trustProxy` CIDRs & Judge-Friendly Demo Gate** | • **NEVER use `Fastify({ trustProxy: true })` or numeric `trustProxy: 1`** (verified Semgrep/Aikido IP-spoofing rate-limit bypass SAST finding!). Configure **explicit private/loopback proxy CIDRs** (`trustProxy: ['127.0.0.1', '::1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7']`, or Fly.io edge CIDR / `Fly-Client-IP`, driven by `TRUST_PROXY_CIDRS`) + `bodyLimit: 1_048_576` + per-route `@fastify/rate-limit`: `POST /api/diagrams` (`6/min`), `POST /api/voice/token` (`10/min`), `POST /api/qa` (`20/min`), `POST /api/mirror/:sessionId/state` (`30/sec`), `GET /api/vault` (`120/min`).<br>• **Zero-Friction Judge & Stage Demo Gate:** Read-only Vault stays open (plus optional cached Tier-2 audio clips for unauthenticated visitors). Paid/mutating routes require `X-Demo-Key` OR `ft_demo` `HttpOnly` cookie verified via **`crypto.timingSafeEqual`** on equal-length SHA-256 digests! Handle `GET /?demo=<token>` in a Fastify `onRequest` hook BEFORE `@fastify/static`: verify with `timingSafeEqual`, set `Set-Cookie: ft_demo=<hmac>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200` (using a 10-line raw cookie parser — zero extra dep — or `@fastify/cookie` [MIT]), and return **`302 Found` → `Location: /`** (zero URL/history leak!). On `401`, display a crisp **1-tap Judge Unlock Passcode modal** (passcode shared in private submission portal + Booth QR `/?demo=<booth-token>`!). |
| **Multipart Uploads, CORS, Production CSP & Prompt Injection** | • `@fastify/multipart` strict caps: **`fileSize: 5_242_880` (5 MB), `files: 1`, `fields: 5`**, MIME allowlist + JPEG/PNG/WebP **magic-byte header verification**.<br>• `@fastify/cors` strict exact **`APP_ORIGIN`** allowlist (never `*` or `origin: true`).<br>• Production `@fastify/helmet` CSP: `default-src 'self'; script-src 'self'; worker-src 'self'; child-src 'self'; style-src 'self' 'nonce-<per-req>'` *(passing `styleNonce` to `svg2pdf.js`, or explicit `style-src-attr 'unsafe-inline'` if needed)*`; img-src 'self' data: blob:; connect-src 'self' wss://api.gradium.ai; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'` + `Permissions-Policy: camera=(self), microphone=(self)`.<br>• Wrap all Tavily snippets & camera/voice transcripts inside explicit **`<untrusted_data>`** delimiters in Gemini prompts + enforce **`^https://`** regex & `rel="noopener noreferrer"` on every rendered Tavily citation link. |
| **Secrets & Repo Hygiene** | All 4 partner keys + `DEMO_ACCESS_KEY` server-only (`process.env`); `.env` gitignored; cleaned `.env.example` (`TRUST_PROXY_CIDRS`, `DEMO_ACCESS_KEY`, default `ESPRESSO_BASE_URL`); Vault PNGs stored as separate binary `.png` files; pre-commit diff grep for provider API-key prefixes; check committed `research/` markdown for scanner false positives before Aikido Scan #1! |

### Locked Aikido Gates
- **Sat 14:00 (Gate 1):** Onboard `marlonka/fingertip` at `https://app.aikido.dev/` entering **`"Hackathon"`** in *"Where did you hear about Aikido?"*.
- **Sat 16:00 (Gate 2):** Run **Aikido Scan #1** (`npm ls`, `npm audit --omit=dev`, SAST + SCA + Dockerfile IaC) right after skeleton + deploy land.
- **Sun 08:00–10:30:** Remediate 100% of findings → push clean commit → wait for fresh Aikido scan → capture submission screenshots showing **repository name + 0 remaining vulnerabilities** for onsite verification!

---

## 5. Complete Implementation Blueprint, ~14-Dep Runtime Stack & Canonical Sprint Plan

### 5.1 Audited Direct Dependency Table (~14 Production MIT / Apache-2.0 Runtime Deps)

| Layer | Packages | Verified SPDX | Role & Version Pins |
|---|---|---|---|
| **Browser Runtime (2)** | `react`, `react-dom` | `MIT` | Mobile PWA UI + 15-line static `public/manifest.json` (zero Workbox deps!) |
| **Backend Server Runtime (7)** | `fastify`, `@fastify/helmet`, `@fastify/cors`, `@fastify/multipart`, `@fastify/rate-limit`, `@fastify/static`, `zod` | `MIT` | Persistent Node 22 server (explicit CIDR `trustProxy`), CSP, multipart magic-byte upload, per-route rate limits, `302` Demo Gate (10-line raw cookie parser — zero extra dep; or optional `@fastify/cookie` [MIT]; optional `@fastify/websocket` [MIT] only for Gradium WS proxy fallback) |
| **Partner SDKs (2)** | `@google/genai` (`>= 3.5.0`), `@tavily/core` | `Apache-2.0` · `MIT` | GA `v1` Interactions API (`gemini-4-hydrogen`, `gemini-4-neon`); parallel Tavily `search(chunksPerSource: 3)` + `2.0 s`-capped `extract([url])` |
| **SVG & Swell PDF Runtime (3)** | `fast-xml-parser` (`>= 5.11.2`), `svg2pdf.js`, `jspdf` (`>= 4.2.1`) | `MIT` | Hardened `preserveOrder: true` + `processEntities: false` XML sanitizer; client 3-layer DIN 32976 / BANA Swell PDF + raw `.svg` fallback |
| **Build & Dev Tooling (devDeps only — 6)** | `vite`, `tailwindcss`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `typescript`, `tsx` | `MIT` / `Apache-2.0` | Build/typecheck only — excluded from production container runtime layer via multi-stage `Dockerfile`! |
| **Zero-Dep Native Modules** | F13 Espresso (`fetch`), Gradium (`WebSocket`), Felzenszwalb 2D EDT, DIN 32976 Braille dots | Native / MIT | Zero transitive SCA bloat |

### 5.2 Persistent HTTPS Deployment & Repository Map

- **Primary Hosting (15-min setup Sat 14:00–16:00):** Hardened multi-stage **`Dockerfile` (`node:22.x.y-alpine@sha256:...`, `apk upgrade --no-cache`, `COPY --chown=node:node`, `USER node`, `HEALTHCHECK`)** deployed on **Fly.io or Railway** (stable HTTPS origin, zero serverless timeouts on 300s Espresso jobs, immune to venue Wi-Fi UDP/QUIC blocks). Local backup: named `cloudflared tunnel --protocol http2` + personal 5G hotspot.

```text
fingertip/
├── Dockerfile                                # Multi-stage digest-pinned node:22-alpine, apk upgrade, COPY --chown=node:node, USER node, HEALTHCHECK
├── .dockerignore                             # Excludes .env*, .git, node_modules, research/
├── .env.example                              # Cleaned (no Vonage/ClickHouse; adds DEMO_ACCESS_KEY, TRUST_PROXY_CIDRS & default ESPRESSO_BASE_URL)
├── GEMINI_MODELS.md                          # Live core-path Gemini 4 model registry (mirrored in README.md)
├── package.json                              # npm workspaces (Node 22 LTS, single lockfile, ~14 MIT/Apache-2.0 prod runtime deps)
├── packages/shared/src/
│   ├── constants.ts                          # SINGLE SOURCE OF TRUTH (TACTILE_CONSTANTS in mm/ms/px)
│   ├── types.ts                              # SafeSvgNode, TactileDiagramSpec, FlowPath, MirrorStatePacket
│   ├── languages.ts                          # Verified Espresso 55-lang allowlist + Gradium EN/DE flagship voice IDs
│   ├── braille.ts                            # Pure-TS Grade-1 UEB + German Basis-Braille → DIN 32976 r=0.60mm circles
│   └── swellSvgBuilder.ts                    # Pure-TS 3-layer DIN 32976 + BANA Swell SVG (fills → 6.0mm white halos → 1.0mm black contours)
├── apps/server/src/
│   ├── index.ts                              # Fastify({ trustProxy: CIDR_LIST, bodyLimit: 1_048_576 }), Helmet CSP (worker/child-src 'self'), exact CORS, 302 Demo Gate (timingSafeEqual)
│   ├── config.ts                             # Zod-validated env loader (fails fast on missing keys)
│   ├── routes/
│   │   ├── health.ts                         # GET /api/health (Espresso GET /models + Gradium credits; used by Dockerfile HEALTHCHECK)
│   │   ├── diagrams.ts                       # POST /api/diagrams, GET /:id, GET /:id/photo.png, SSE /:id/events (X-Accel-Buffering: no), GET /vault
│   │   ├── mirror.ts                         # POST /api/mirror/:sessionId/state (15–20 Hz, 30/s cap) + GET /api/mirror/:sessionId/stream SSE (X-Accel-Buffering: no)
│   │   └── voice.ts                          # POST /api/voice/token (Demo Gate) + POST /api/qa (streaming, per-turn system_instruction)
│   ├── services/
│   │   ├── espressoClient.ts                 # 300s timeout, 0 retries, 1 req/s token bucket, SHA-256 disk cache
│   │   ├── svgSanitizer.ts                   # preserveOrder:true, processEntities:false, 21-tag allowlist (<marker>), <use> caps, ft_<id>_ namespacing, CSS cascade fold
│   │   ├── svgClusterer.ts                   # Exclude nonRendered & >85% bg rects → 8–25 clusters (<15 KB [0..1000] JSON)
│   │   ├── geminiService.ts                  # GA v1 gemini-4-hydrogen (photo/prompt/Q&A) & gemini-4-neon (raw PNG + [0..1000] JSON / regex-guarded flowPaths)
│   │   ├── tavilyService.ts                  # Parallel 2-query search(chunksPerSource:3) + 2.0s-capped extract([url]) + ^https:// validator
│   │   └── jobManager.ts                     # Async job queue + SSE fanout + silent /mirror broadcaster
│   └── vault/                                # 4 real F13 assets (<id>.json AST/spec + separate binary <id>.png!)
└── apps/web/
    ├── public/
    │   ├── manifest.json                     # 15-line static PWA manifest (zero Workbox!)
    │   └── worklets/pcm48k-processor.js      # Static AudioWorklet (zero Vite <4KB inlining → CSP worker-src/child-src 'self' safe!)
    └── src/
        ├── App.tsx                           # Direct Tactile Mode + Accessible Region List Mode + 1-tap Judge Unlock Passcode modal on 401
        ├── components/
        │   ├── SafeSvgRenderer.tsx           # Pure React 19 renderer (full SVG_ATTR_TO_REACT + <marker>, <image opacity>, open-Bézier flowPaths + Sprint 150 BPM, viewBox zoom, live Tavily marker)
        │   ├── TactileCanvas.tsx             # getScreenCTM().inverse(), 500ms Android long-press suppression, 36px outer gutter Bezel Guard, Veil/X-Ray Reveal
        │   ├── AccessibleRegionList.tsx      # TalkBack/VoiceOver-native swipeable ARIA region list + Q&A trigger
        │   ├── SpectatorMirror.tsx           # /mirror SILENT visual-only Audience Sensory HUD (haptic oscilloscope, SDF magnet vector, barge-in meter, timer)
        │   ├── CameraCapture.tsx             # Rear-camera capture + client JPEG resize (<1 MB)
        │   ├── VoiceController.tsx           # Hold-to-Ask + audioSession playback↔play-and-record + Tavily Verified Sources strip
        │   └── SwellExportModal.tsx          # 3-layer DIN 32976 Swell SVG preview (SafeSvgRenderer/Blob img) + svg2pdf.js/jsPDF >=4.2.1 + raw .svg download
        └── engines/
            ├── spatialIndex.ts               # Uniform letterboxed 512x512 Uint8Array ID-Buffer (true painter's z-order, bounded <use>, 4mm overlay) + zoom-compensated Felzenszwalb SDF + x-sorted chart LUT
            ├── hapticAudioEngine.ts          # Single-Owner Android Haptic Arbiter (bpmScale-aware!) + iOS discrete-tap switch + Web Audio synth + bezel bump
            ├── gradiumTtsClient.ts           # 1 persistent TTS WS (json_config.padding_bonus & rewrite_rules, inFlightReqIds<=2, sentence Tier-3, LRU Tier-2 cache, 240s rotation)
            └── gradiumSttClient.ts           # Static AudioWorklet + dynamic audioContext.sampleRate negotiation + keyword boost + Semantic VAD flush
```

### 5.3 Canonical Sprint Schedule & 3-Gate Scope-Shedding Ladder (100% Synced Across `00`/`02`/`03`)

| Window (CET) | Eng A (Florian — Backend, AI, Tavily, Shared Swell, Aikido) | Eng B (Marlon — PWA, Spatial/Haptics, Gradium, True-Vector FX, HUD) | Milestone / Gate |
|---|---|---|---|
| **Sat 12:00–14:00** | **Hour-0 Sponsor Compliance Trio** (confirm `marlonka/fingertip` is **PUBLIC** for Gemini, **Join Gradium Discord** to claim 100k credits + read full challenge guide, check Tavily Berlin rubric) + Gemini Interactions API `image-understanding.md` check + **4 live Espresso probes** (`human_heart --photo`, `acoustic_guitar --labels --language de --photo`, `renewable_energy` `"line chart of ..."`, `Berlin map`). Inspect `<style>`/`<g>`/`<use>`/`<marker>`/`photo: true` & chart p95 latency! Clean `.env.example` (`TRUST_PROXY_CIDRS`, `DEMO_PASSCODE`). **Onboard Aikido (`"Hackathon"`).** | Verify **2-device stage kit** (primary Android LRA phone with `?mm=` ruler calibration + DND OFF + Airplane/Wi-Fi, plus secondary camera device for Beat 3), iPhone `audioSession.type = 'playback'`, Gradium `?token=` + `json_config.padding_bonus` + dynamic `sampleRate` STT + stream cap, and scaffold Vite 6 + React 19 + static `manifest.json` + static `public/worklets/pcm48k-processor.js`. | **GATE 1 (14:00):** Compliance trio, 4 probes & 2-device/voice kit verified live; Aikido onboarded! |
| **Sat 14:00–16:00** | Build hardened `svgSanitizer.ts` (21-tag `<marker>`, `preserveOrder: true`, `processEntities: false`, `<use>` caps, `ft_<id>_` namespacing, CSS cascade) + `svgClusterer.ts` (`[0..1000]` JSON + regex-guarded `flowPaths`) + `geminiService.ts` + hardened `Dockerfile` (`USER node`, `HEALTHCHECK`, digest pin, `apk upgrade`) + explicit CIDR `trustProxy` + `302` Demo Gate (`timingSafeEqual`) + **Fly.io/Railway HTTPS deploy** + **Aikido Scan #1** (`npm ls` checking `jspdf >= 4.2.1` + `research/` false-positive scan)! | Build `SafeSvgRenderer.tsx` (complete `SVG_ATTR_TO_REACT`, `<image opacity>` inside `<svg>`), `spatialIndex.ts` (letterboxed `512×512` painter's z-order + zoom-aware Felzenszwalb SDF + `getScreenCTM().inverse()`), `hapticAudioEngine.ts` (Haptic Arbiter + `500 ms` Android long-press guard + `34–38 px` outer gutter), and **15-min `svg2pdf.js` + `AudioWorklet` spike on production `vite build` + Fastify Helmet CSP**. | **GATE 2 (16:00):** Live HTTPS container deployed, Aikido Scan #1 clean, Heart touchable with SDF haptics, `svg2pdf.js` + `AudioWorklet` verified under production CSP! |
| **Sat 16:00–20:00** | Populate Vault `human_heart` + `renewable_energy_2026` (separate binary `.png`s) + `espressoClient.ts` (async `202` + SSE with `X-Accel-Buffering: no`) + `gemini-4-hydrogen` Camera/Q&A (per-turn `system_instruction`) + `tavilyService.ts` (parallel 2-query `search()` with `chunksPerSource: 3` + `2.0 s`-capped positional `extract([url])`). | Build **Mode 1 Hero**: Gradium TTS (`json_config.padding_bonus`, `inFlightReqIds <= 2`, `<5 ms` barge-in), regex-guarded open-Bézier blood-flow + infinite-crisp *"Isolate Aorta"* zoom, 20s Blindfold Challenge + Sonar, `<image opacity>` Veil-to-Reality X-Ray Reveal & Low-Vision Slider, and **1-tap Judge Unlock modal on `401`**. | **GATE 3 (20:00 — Scope Check #1):** Blindfolded teammate beats Heart Challenge + X-Ray Reveal end-to-end! |
| **Sat 20:00–23:30** | Implement `packages/shared/src/swellSvgBuilder.ts` (**3 global layers**: `<pattern>` fills → `6.0 mm` white knockouts → `1.0 mm` black contours + `r=0.60 mm` DIN 32976 Braille + `12 mm` notch), `mirror.ts` (`POST /state` + SSE `X-Accel-Buffering: no`), remaining 2 Vault assets (`volcano_cross_section`, `plant_cell`), and **Aikido Scan #2**. | Wire **Mode 2 Live Tavily Line Chart** (`x`-sorted LUT pitch trace + verified sources strip + live vector comparison marker), **"Simulate Sprinting (150 BPM)"** (~25 LOC), Hold-to-Ask STT, `CameraCapture`, `AccessibleRegionList`, `SwellExportModal` (Blob `<img>` / `SafeSvgRenderer` preview), and silent `/mirror` **Audience Sensory HUD**. | **GATE 4 (23:30 — FEATURE FREEZE):** Complete 2-mode + Camera + Swell + HUD demo works end-to-end! |
| **Sat 23:30–Sun 08:00** | **Mandatory Rest (~7.5h sleep)** — rested engineers don't ship 3 AM bugs! | **Mandatory Rest (~7.5h sleep)** | Recovery |
| **Sun 08:00–10:30** | Fix **100% of Aikido SAST/SCA/IaC/Secret findings**, push clean commit, run **final Aikido scan (0 vulns)**, finalize `GEMINI_MODELS.md` + synced `README.md` + `LICENSE` (confirm **PUBLIC** repo!). *(Tier-2 extras ONLY if 5 dry runs pass cleanly!)* | Polish haptic/audio feel, tune single-audio-master PA routing, rehearse 2-device Beat 2/3 split, run **5 timed `<= 170 s` stopwatch rehearsals** (including blindfold volunteer drill + scripted `2:05` live Q&A fallback run). | **GATE 5 (10:30):** 0-vuln Aikido scan confirmed + 5 clean `<= 170 s` rehearsals! |
| **Sun 10:30–12:00** | Capture final Aikido screenshots (repo name + 0 vulns), verify live Fly.io/Railway `HEALTHCHECK` + Espresso 48h key freshness, print private Judge Unlock Passcode + Booth QR card, submit portal links. | Lock primary Android handset (DND OFF + Airplane/Wi-Fi, battery 100%, `?mm=` calibrated) + secondary Beat 3 camera device, verify PA audio cable + silent `/mirror` HUD on projector. | **SUBMISSION & STAGE READY** |

#### Locked 3-Gate Scope-Shedding Ladder (Identical Across `00`/`02`/`03`)
- **Sat 20:00 Gate:** If Mode 1 Hero is behind, drop Tavily `extract()` (keep parallel 2-query `search()` with `chunksPerSource: 3`) and defer live Camera→Espresso UI wiring to Sun 08:00 (still keeping Vault + Hero + Mode 2 intact!).
- **Sat 23:30 Gate:** Lock Mode 2 to **cached F13 `renewable_energy_2026` line chart + 100% live Tavily verification & dynamic SVG comparison marker** (skipping live chart re-gen on stage) and ship **raw DIN 32976 `.svg` download + browser Print-to-PDF** if `svg2pdf.js` has edge-case glitches.
- **Sun 08:00 Gate:** Hard survival-floor freeze — ZERO new features! Put 100% effort into **(1) Blindfold Heart + Open-Bézier Flow / Sprint 150 BPM + Isolate Zoom + X-Ray Reveal**, **(2) Live Tavily Line Chart + Sonification**, **(3) 1 live Hold-to-Ask `gemini-4-hydrogen` spatial Q&A** *(keeps all 5 partners live in survival mode!)*, **(4) DIN 32976 Swell Export preview**, **(5) Single-Audio-Master PA check**, and **(6) Aikido 0-vuln screenshots**.

---

## 6. Ranked Technical Risk Matrix & Deterministic Fallbacks

| Rank | Technical Risk | Severity | Deterministic Mitigation & Fallback |
|---|---|---|---|
| **1** | **Espresso 30–300s latency or `photo: true` omitted on Heart / Beat 4 chart > 8s** | Critical | Verify Heart `photo: true` & chart p95 in Hour-1 Probes #1 & #3. If Heart omits `photo`, swap Hero to `volcano`; if chart > 8s, run honest pre-cached F13 chart + live parallel Tavily (`2.0 s`-capped `extract()`) & dynamic SVG marker while Beat 2 (`0:15→1:55`) + scripted `2:05` live Q&A pivot protects the 180s clock! |
| **2** | **SVG z-order scrambled, `<use>` DoS, `<marker>` arrowheads stripped, CSS lost, or React 19 drops SVG props** | Critical | `fast-xml-parser >= 5.11.2` with `preserveOrder: true` + `processEntities: false`, 21-tag allowlist (`<marker>`), `<use>` depth/instance caps + cycle check, `ft_<id>_` DOM namespacing, CSS cascade folder, complete `SVG_ATTR_TO_REACT`, and `nonRendered` exclusion in `spatialIndex.ts`. |
| **3** | **Production CSP blocks `svg2pdf.js` / `<img style>` / `AudioWorklet`, or `trustProxy` triggers Aikido SAST** | High | Render aligned PNG as `<image opacity>` inside `<svg>`; serve static `public/worklets/pcm48k-processor.js` under `worker-src 'self'; child-src 'self'`; pass `styleNonce` (test on `vite build` + Fastify CSP at Sat 14:00–16:00!); use explicit CIDR `trustProxy` + `302` Demo Gate (`timingSafeEqual` + 1-tap Judge Unlock modal). |
| **4** | **Android DND kills vibration, `500 ms` long-press hijacks `850 ms` dwell, OS Swipe-Back exits PWA, iOS `'play-and-record'` routes to earpiece, or `/mirror` echoes** | High | Stage checklist: Android **DND OFF + Airplane Mode ON + Wi-Fi ON**, `onContextMenu.preventDefault()`, `setPointerCapture`, `pointerup`/`pointercancel` vibration/audio kill, `36 px` outer gutter Bezel Guard; iOS defaults to `audioSession.type = 'playback'`; **strictly ONE audio master** (silent `/mirror` HUD with `X-Accel-Buffering: no`). |
| **5** | **TalkBack / VoiceOver blocks single-finger `pointermove` in mobile PWA** | High | Dedicated **Accessible Region List Mode** (`AccessibleRegionList.tsx`) alongside Direct Tactile Mode; thin native Direct-Touch + CoreHaptics wrapper cleanly scoped as Day-2 post-hackathon step. |
| **6** | **Gradium hits 2–5 stream cap, `padding_bonus` 422s, or 44.1 kHz hardware pitch-shifts STT** | Medium | Place `padding_bonus` & `rewrite_rules` inside `json_config`; cap `inFlightReqIds <= 2` + LRU Tier-2 cache + sentence-by-sentence Tier-3 + zero sockets on `/mirror`; negotiate `pcm_48000`/`pcm_44100`/`pcm_24000`/`pcm_16000` from runtime `audioContext.sampleRate`; Fastify WS proxy fallback if `?token=` has CORS quirks. |
| **7** | **Aikido flags `jspdf < 4.2.1`, `Dockerfile` root/missing `HEALTHCHECK`, or 3-layer `svg2pdf.js` `<pattern>` drop** | Medium | Pin `jspdf >= 4.2.1` + inspect `optionalDependencies` & `research/` false positives in Sat 16:00 Scan #1; digest-pinned `Dockerfile` (`apk upgrade`, `USER node`, `HEALTHCHECK`) + `.dockerignore`; 3-layer zero-`patternTransform` hatch tiles tested in production CSP spike (300-DPI 1-bit Page-1 + vector Braille Page-2 fallback + raw `.svg` Print-to-PDF). |
| **8** | **Closed organ path breaks `getPointAtLength()`, zoom breaks touch hits, or CSS `pxPerMm` shrinks tactile rails** | Medium | Regex-validated open cubic Bézier `flowPaths` + `x`-sorted 256-pt chart LUT; `svgEl.getScreenCTM()!.inverse()` + explicit `edgeRailSdfPx` zoom formula; uniform letterboxed `512×512` SDF + physical short-edge mm (`?mm=` ruler calibration). |

---

## Verification & Mandatory Hour-1 Empirical Probes (Sat 12:00–14:00)

1. **Hour-0 Compliance Trio & 4 Live Espresso Probes:** Confirm public `marlonka/fingertip` repo (Gemini), **join Gradium Discord** (100k credits + guide), check Tavily Berlin rubric, and run 4 probes (`the human heart, labelled --photo`, `an acoustic guitar --labels --language de --photo`, `line chart of Germany renewable electricity share: ...`, `map of Berlin with Brandenburg Gate, Alexanderplatz and Tempelhofer Feld marked`) → inspect `<style>`/`<g>`/`<use>`/`<marker>`/`<text>`, verify Heart `photo: true`, and measure chart p95 (`< 8 s` gate for Beat 4!).
2. **Gradium & Gemini Wire Checks:** Verify `GET /api/api-keys/token` JSON shape/TTL/CORS, `json_config.padding_bonus` + `rewrite_rules`, hackathon concurrent stream cap, dynamic `audioContext.sampleRate` STT on static `/worklets/pcm48k-processor.js`, and GA `v1` Gemini Interactions API `image-understanding.md` multimodal block syntax.
3. **Real Handset Audio, Long-Press, Haptics & Ruler Check:** Measure demo Android LRA phone short-edge mm (`?mm=`), verify Single-Owner Haptic Arbiter + `500 ms` long-press suppression + `36 px` outer gutter Bezel Guard + DND OFF/Airplane+Wi-Fi, and verify iPhone `navigator.audioSession.type = 'playback'` loudspeaker routing with physical silent switch ON + clean transition during Hold-to-Ask.
4. **Hour-2 15-Min Production-CSP Spike (Sat 14:00–16:00):** Test `svg2pdf.js + jsPDF >= 4.2.1` (3-layer zero-`patternTransform` `<pattern>` tiles, `6.0 mm` white knockouts, `r = 0.60 mm` DIN 32976 vector Braille) AND static `AudioWorklet` on a **production `vite build` served by Fastify with production Helmet CSP enabled**, then immediately run `npm ls` + **Aikido Scan #1** at Sat 16:00!
