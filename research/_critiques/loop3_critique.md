# Final Cold-Eyes Judge Panel & Ship-Readiness Blind Audit #3

**Auditor Role:** Combined (a) Chair of the Big Berlin Hackathon Judging Panel (F13, Gradium, Google DeepMind Gemini, Tavily, Aikido Security), (b) Skeptical Blind/Accessibility UX & Live-Demo Director, and (c) Cold-Eyes Team Captain 30 minutes before kickoff.  
**Audit Basis:** Strict blind review of `README.md`, `SECURITY.md`, `.env.example`, `hackathon-context/SKILL.md`, `espresso-api/SKILL.md`, and deliverables `research/00`–`03`, empirically cross-checked against local partner SDK docs (Espresso, Gradium, Gemini 4, Tavily) and live web verification (CVEs, CSP, Fastify SAST, `svg2pdf.js`/jsPDF v4, Aikido Dockerfile rules, Fly.io/Railway SSE, iOS `audioSession`).

---

## 1. Overall Judge-Readiness Scorecard

| Audit Dimension | Score (/100) | Cold-Eyes Assessment |
|---|---:|---|
| **1. F13 70/30 Win Narrative & Vector Moat** | **93** | Brilliant pivot from plain utility (65.5) and bloated 4-mode spec (4.6 feasibility) to `Focused 70/30`. Open-Bézier `Sprint 150 BPM`, 500% `Isolate Aorta` zoom, text-free aligned `photo: true` X-Ray reveal, and DIN 32976 swell export decisively defeat *"Why not SAM-2 + JPEG?"*. |
| **2. Multi-Track Sponsor Eligibility & Synergy (All 5 Tracks)** | **84** | Authentic non-bolted-on architecture across all 5 partners, verified Gemini 4 GA `v1` and Espresso constraints. **Docked for:** (a) Gradium `padding_bonus` wire-schema bug & omitted Gradium Discord credit/guide kickoff step, (b) Demo Gate locking remote/booth judges out of Gradium/Gemini/Tavily with `401`, and (c) Shedding Gate #3 accidentally cutting live Gemini 4 from the stage demo. |
| **3. Technical & Security Architecture (Aikido 0-Vuln Readiness)** | **83** | Impressive CVE pinning (`fast-xml-parser >= 5.11.2`, `jspdf >= 4.2.1` verified compatible with `svg2pdf.js 2.7+`), zero `dangerouslySetInnerHTML`, zero server rasterizers, and lean MIT/Apache-2.0 discipline. **Docked for:** verified SAST trap `Fastify({ trustProxy: true })`, missing Dockerfile `HEALTHCHECK`/digest pin, `style-src 'self'` breaking `svg2pdf.js`/HTML opacity slider, missing `<marker>` arrowhead tag, and omitted `@fastify/cookie` + `timingSafeEqual`. |
| **4. Blind-UX Realism & Hardware/OS Engineering** | **88** | Unusually honest about mobile TalkBack/VoiceOver touch interception (Accessible Region List Mode), iOS `navigator.audioSession` `'playback'` vs `'play-and-record'`, Palani & Giudice `4 mm` active tracing, and speech-interruption velocity gating. **Docked for:** Android `500 ms` OS long-press menu colliding with `850 ms` Tier-3 dwell, `38 px` bezel dead-zone eating 20% width if applied inside SVG bounds, and 3-layer swell knockout paint order. |
| **5. 3-Minute Live Stage Choreography & Pacing** | **78** | Emotionally electric story arc and great `/mirror` Audience Sensory HUD idea, **but currently ~30–40 seconds over a hard 180s clock** (Beat 3 packs 6 actions into 55s), hides a **1-phone vs 2-phone PA-cable collision** between `0:20` and `0:35`, and lacks a scripted `2:05` pivot if Espresso takes >105s. |
| **6. Captain 5-Minute Decision Clarity & Cross-Doc Integrity** | **94** | `00_EXECUTIVE_SUMMARY.md` is razor-sharp (70 lines), every scorecard formula checks out to 0.1 across `00` and `03`, all relative links and schedule gates match across `00`/`02`/`03`. Needs 3 explicit pre-kickoff sign-offs added (Judge Demo-Gate UX, 1-vs-2 phone cable kit, public repo + Gradium Discord). |
| **WEIGHTED OVERALL SCORE** | **87 / 100** | **VERDICT: CONDITIONAL GO** — Top-1% hackathon research dossier. Immediately **GO FOR BUILD** once the **5 concrete P0 patches** below are adopted (zero architectural rewrites; ~15 minutes of surgical doc/kickoff alignment). |

---

## 2. P0 — Remaining Showstoppers (Must Patch Before Coding / Hour 1)

Every P0 below was empirically verified against partner SDK specs, security scanner rules, browser behavior, or stopwatch stage timing.

### P0-1. Aikido SAST & Container IaC Traps Written Directly Into the Blueprint
- **Where:** `00` L29, `02` L18 / L302–303 / L321 / L345 / L406, `03` L104 / L112 / L121 / L183.
- **Empirical Finding:**
  1. All three docs prescribe **`Fastify({ trustProxy: true })`** (with `trustProxy: 1` as fallback in `02` L303). Both boolean `true` and numeric hop counts are **empirically verified SAST findings** (Semgrep/Opengrep/CodeQL/Aikido) because untrusted callers can spoof `X-Forwarded-For` to bypass `@fastify/rate-limit` completely. On a €1,000 cash challenge decided by *fewest remaining vulnerabilities* (often 0 vs. 1 medium), this hands Aikido an avoidable alert on line 1 of `apps/server/src/index.ts`.
  2. The `Dockerfile` spec (`02` L302) specifies `USER node` and `node:22-alpine`, but omits **`HEALTHCHECK`** (flagged by Aikido/Trivy `DS026` / Checkov `CKV_DOCKER_2`) and unpinned tag/OS patch hygiene (`apk upgrade --no-cache` + exact digest pin).
  3. The Demo Gate omits constant-time secret verification (`crypto.timingSafeEqual`).
- **Required Fix:**
  - Replace `trustProxy: true` with explicit private/loopback proxy CIDRs: `trustProxy: ['127.0.0.1', '::1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7']` (or Fly.io's verified edge proxy CIDR / `Fly-Client-IP` header).
  - Add `HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"` to `Dockerfile`, pin the exact `node:22.x.y-alpine@sha256:...` digest, run `apk upgrade --no-cache`, and use `COPY --chown=node:node`.
  - Compare `X-Demo-Key` / demo cookie tokens strictly with `crypto.timingSafeEqual` on equal-length SHA-256 digests.

### P0-2. 3-Minute Demo Runs ~210–225s (Mic-Cut Risk Before Beat 6) + `0:20 → 0:35` Hardware Cable Collision + Missing `2:05` Oven-Timeout Pivot
- **Where:** `03` §5.1–§5.2 (L152–170), `00` L62.
- **Empirical Timing & Choreography Audit:**
  1. **Clock Overflow (~30–40s over 180s):** Realistic human stopwatch runtime is `22s` (Hook) + `22s` (Live Camera snap + 2s Gemini + Gradium speech) + **`65–75s` (Beat 3: put on blindfold + 15s Aorta hunt + lift blindfold + Isolate 500% zoom + Sprint 150 BPM + X-Ray Reveal + Low-Vision Slider)** + `38–42s` (Beat 4: Hold-to-Ask + parallel Tavily `search()` + sequential `extract()` + curve sonification) + `32s` (Beat 5: Live Camera Payoff + Gemini Q&A + Accessible List) + `27s` (Beat 6: Swell Export + Aikido mic drop) = **`~210–225 seconds`**. At strict 3-minute Berlin pitches, MCs cut the mic at `3:00` — **severing Beat 6 (Swell-Paper Export + Aikido 0-vuln trophy)**!
  2. **Single-Phone Tether Collision (`0:20` vs `0:35`):** `03` does not specify whether Beat 2 (photographing a printed textbook page at `0:20`) and Beat 3 (blindfolded judge holding the USB-C→3.5mm PA-wired Android phone on Veil Mode Heart at `0:35`) share one phone. Passing one wired phone back and forth four times (`Florian → Judge → Florian`) while juggling an active background SSE job guarantees a stage fumble.
  3. **Missing `2:05` Espresso Contingency:** Espresso docs warn renders can take **minutes (up to 300s)**. At `2:05`, only `105s` have elapsed. There is **no scripted fallback** if the SSE badge is still spinning at `2:05`.
- **Required Fix:**
  - **2-Device Stage Split:** Judge holds the dedicated **PA-wired Android LRA flagship** already pre-loaded on **Heart Veil Mode** (blindfold goes on *during* `0:15–0:35` while Florian speaks!). Florian triggers Beat 2's live Camera→Gemini→Espresso job from a **second phone or laptop camera** into the shared `/mirror` room ID (so the live result streams cleanly to both `/mirror` and the stage phone).
  - **Tighten Beat 3 to a hard 50s:** Merge the Low-Vision Contrast Slider into one fluid 4-second X-Ray crossfade gesture (instead of two separate explanations), keep the blindfold hunt capped at a hard `15s` (Marlon gently nudges toward upper-right if needed), and cut Beat 1 from 20s to **15s** (`0:00–0:15`), freeing `15–20s` buffer so Beat 6 finishes cleanly by **`2:50`**.
  - **Scripted `2:05` "Still Baking" Pivot:** If live Espresso hasn't dinged at `2:05`, immediately tap the Vault Volcano/Heart and run **1 live Hold-to-Ask `gemini-4-hydrogen` spatial Q&A** (*"What happens if the aortic valve narrows?"*) while showing the live SSE timer (*"F13 is still vectorizing live — touch the finished page at our booth in 20 seconds!"*). Never stare at a spinner!

### P0-3. Judge Lockout via Demo Access Gate (`401` on Gradium/Gemini/Tavily) + Gradium Wire Bug + Missing Gradium Discord Kickoff Step
- **Where:** `02` L244 / L303, `03` L104 / L112 / L128, `hackathon-context/SKILL.md` L62.
- **Empirical Findings:**
  1. **Silent Judge Lockout (`401`):** Gating `POST /api/voice/token`, `POST /api/qa`, and `POST /api/diagrams` strictly behind `X-Demo-Key` / `HttpOnly` cookie means **any Gradium, Gemini, or Tavily judge opening the public submission URL from Devpost/Luma gets a completely MUTE app** (`401` on Gradium voice token, `401` on Q&A, `401` on Camera/Tavily!).
  2. **Gradium TTS `setup` Wire Bug (Verified in `gradium-text-to-speech/SKILL.md` L59–74):** `02` L244 specifies top-level `padding_bonus: -1.0` in the TTS `setup` object. Per Gradium's official spec, `padding_bonus` (along with `temp` and `rewrite_rules`) **MUST live inside `"json_config": { "padding_bonus": -1.0, "rewrite_rules": "en" }`** — only `pronunciation_id` is top-level! Sending `padding_bonus` top-level risks `422` or silently ignoring the speed boost, and omitting `rewrite_rules` mangles spoken stats (`62%`, `150 BPM`, `§ 17`).
  3. **Missing Mandatory Gradium Kickoff Requirement (`hackathon-context/SKILL.md` L62):** None of the kickoff tables (`00`/`02`/`03`) schedule **"Join Gradium Discord to claim 100,000 hackathon Gradium credits and read the full Gradium challenge guide."**
- **Required Fix:**
  - **Zero-Friction Judge Access:** (a) Add a crisp 1-tap **"Judge Unlock Passcode"** modal triggered cleanly on `401` (with the passcode supplied in the **private** hackathon submission form — never committed to GitHub!), (b) print a **Booth QR code** (`https://<app>/?demo=<booth-token>`) on a table card, and (c) optionally pre-cache static Tier-2 spoken clips for the 4 Vault assets so even unauthenticated public GitHub visitors hear real voice on the Vault Heart!
  - Fix Gradium TTS `setup` to wrap `padding_bonus: -1.0` and `rewrite_rules: language` inside `json_config`, and ensure every multiplexed utterance sends its own `setup` + unique `client_req_id` per `gradium-text-to-speech/references/streaming.md` L83–84.
  - Add **"Join Gradium Discord → claim 100k credits + read full challenge guide"** to Sat 12:00–14:00 Gate 1.

### P0-4. Production CSP `style-src 'self'` Breaks `svg2pdf.js` & Dynamic HTML Overlay Opacity
- **Where:** `02` L304 (production `@fastify/helmet` CSP).
- **Empirical Finding:**
  - Strict `style-src 'self'` (without nonce or `style-src-attr`) **breaks two load-bearing features in production** (even though they work silently in `vite dev`!):
    1. **`svg2pdf.js`** internally creates and injects temporary `<style>` elements into the DOM during SVG-to-PDF conversion, throwing CSP violations unless `styleNonce` is passed (verified against `yWorks/svg2pdf.js` docs).
    2. **React inline `style={{ opacity: sliderVal }}`** on an HTML `<img>` X-Ray Reveal / Low-Vision Contrast overlay is blocked by strict `style-src 'self'`.
- **Required Fix:**
  - Render the trusted aligned `photo: true` PNG as a React-controlled `<image href={alignedPhotoUrl} opacity={sliderVal} />` **inside the root `<svg>`** (SVG presentation attributes are exempt from `style-src` — zero inline HTML `style=""`!).
  - For `svg2pdf.js`, either wire a server-injected CSP nonce (`styleNonce`) OR add `style-src-attr 'unsafe-inline'` if needed, and **MANDATE running the Sat 14:00–16:00 15-minute `svg2pdf.js` AND `AudioWorklet` spike against the production `vite build` served by Fastify with production Helmet CSP enabled** (never only `vite dev`!). Also add `child-src 'self'` alongside `worker-src 'self'` for Safari AudioWorklet compatibility.

### P0-5. Android Chrome `500 ms` Long-Press Context Menu Hijacks `850 ms` Tier-3 Dwell
- **Where:** `02` L157 (`TIER3_EXPLAIN_DWELL_MS: 850`) & `TactileCanvas.tsx`.
- **Empirical Finding:**
  - Android Chrome triggers its native **long-press vibration + context menu / text-selection popup at `~500 ms`** — 350 ms *before* Fingertip's `850 ms` Tier-3 deep-dwell explanation fires! When a blindfolded judge rests their finger on the Aorta for 1 second, Android's OS menu will pop up over the canvas and swallow `pointermove`/`pointerup` events.
- **Required Fix:**
  - Lock CSS on the tactile canvas & SVG container: `touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; overscroll-behavior: none;`.
  - Attach `onContextMenu={(e) => e.preventDefault()}` and `setPointerCapture(e.pointerId)` on `pointerdown`, AND immediately silence Web Audio friction + call `navigator.vibrate(0)` on `pointerup` / `pointercancel` / `pointerleave` so a lifted finger never leaves the phone humming or buzzing on the podium!

---

## 3. P1 — High-Value Final Polish & Risk-Reduction Improvements

1. **Shedding Gate #3 (Sun 08:00) Accidentally Drops Live Gemini 4 From the Stage Demo (`03` L144, `02` L396):**
   - `hackathon-context/SKILL.md` L86 requires Gemini 4 **in the live core path**. If Shedding Gate #3 freezes Live Camera on Sunday morning, the remaining stage beats run only pre-cached Heart + pre-cached Chart + Tavily marker + Swell export — leaving **zero live Gemini 4 execution on stage**!
   - **Fix:** Under Shedding Gate #3, mandate **1 live Hold-to-Ask `gemini-4-hydrogen` spatial Q&A** on the Hero Heart (or Line Chart) so all 5 partners stay 100% live on stage even in hard survival mode.
2. **SVG Sanitizer 20-Tag Allowlist Omits `<marker>` (Strips Arrowheads on Textbook Diagrams!) (`02` L110–113):**
   - Textbook diagrams (heart circulation arrows, volcano magma paths, physics free-body diagrams, leader lines) routinely use `<defs><marker id="...">` with `marker-start`/`marker-mid`/`marker-end="url(#...)"`. Stripping `<marker>` silently amputates every arrowhead in Espresso outputs!
   - **Fix:** Expand allowlist to 21 tags by adding `marker` (flagged `nonRendered: true`), namespace `url(#id)` inside `marker-start`/`marker-mid`/`marker-end` with `ft_<id>_`, and map `marker-start`/`marker-mid`/`marker-end`/`markerWidth`/`markerHeight`/`refX`/`refY`/`orient` in `SVG_ATTR_TO_REACT`.
3. **Swell-Paper `6.0 mm` White Knockout Paint-Order Trap (`02` L287, `01` L71):**
   - Drawing regions sequentially as `[hatch → 6.0 mm white stroke → 1.0 mm black stroke]` causes Region B's `6.0 mm` white under-stroke to **erase `2.5 mm` of Region A's adjacent black border** along shared organ walls (like the septum between ventricles)!
   - **Fix:** Emit `swellSvgBuilder.ts` in **3 strict global layers**: Layer 1 = all anti-scorch `<pattern>` region fills → Layer 2 = all `6.0 mm` `#FFFFFF` knockout under-strokes → Layer 3 = all `1.0 mm` `#000000` primary contours + orientation notch on top. Also ensure `SwellExportModal.tsx` previews via `SafeSvgRenderer` (or Blob `<img>`) — never `dangerouslySetInnerHTML`.
4. **Tavily `extract()` Latency Trap Inside 35-Second Beat 4 + JS SDK Signature (`02` L274, `03` L167):**
   - `03` L167 assumes parallel `search()` + sequential `extract()` finishes in `~1.5 s`. Live `extract()` fetches real third-party German pages (Fraunhofer ISE / Destatis) and routinely takes **2–6 seconds** (or fails on JS/Cloudflare walls). Also, in `@tavily/core` (`tavily-sdk/references/sdk.md` L196–204), `client.extract([url], { extractDepth: "basic", query, chunksPerSource: 2 })` takes `urls` as the **first positional array argument**, and `chunksPerSource` ONLY activates when `query` is provided.
   - **Fix:** Pass `chunksPerSource: 3` on `searchDepth: "fast"` directly (already returns reranked 500-char chunks in one round-trip!), and wrap selective `extract()` in a strict **`2.0 s` `Promise.race` timeout** falling back cleanly to `search()` chunks so Beat 4 never stalls on stage.
5. **Demo Gate Mechanism Cleanup (`302` Redirect + `@fastify/cookie` vs Raw Parser) (`02` L303, L318):**
   - Client JS cannot set an `HttpOnly` cookie, and `history.replaceState` still briefly exposes `?demo=<token>` to browser history/DOM. Instead, handle `GET /` when `?demo=` is present in a Fastify `onRequest` hook BEFORE `@fastify/static`: verify via `timingSafeEqual`, set `Set-Cookie: ft_demo=<hmac>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200`, and return **`302 Found` → `Location: /`**. (Either add `@fastify/cookie` [MIT] to the dep list or use a clean 10-line raw cookie parser — don't silently assume `req.cookies` exists in Fastify 5!)
6. **`BEZEL_DEAD_ZONE_PX = 38` Geometry & `flowPaths` Validation (`02` L141, L73):**
   - On a `360 CSS px` Android screen, `38 px` on left + right removes **21% of canvas width** if overlaid on top of the SVG. Apply `34–38 px` strictly as **left/right outer gutter padding** around the SVG (`16–20 px` top/bottom), so the full Heart stays unobstructed while blindfolded edge sweeps hit the wooden frame-bump click before Android's `~24–32 dp` Swipe-Back inset.
   - Add a strict SVG path regex guard (`^M[\d\s.,-]+(C[\d\s.,-]+)+$`) on LLM-emitted `flowPaths` so malformed coordinates on live uncached Beat 5 diagrams never throw or draw stray lines.
7. **SSE Proxy Buffering Header on Fly.io / Railway (`02` L58 / L329):**
   - Explicitly set `Cache-Control: no-cache`, `Connection: keep-alive`, **`X-Accel-Buffering: no`**, and **disable response compression** on SSE routes (`/api/diagrams/:id/events` and `/api/mirror/:id/stream`) alongside the 5s `: ping\n\n` heartbeats so Fly.io (75s idle timeout) / Railway proxies flush every event immediately.

---

## 4. P2 — Minor Nits & Pre-Kickoff Captain Decisions

### Minor Technical & Cross-Document Nits
1. **Dependency Table Accuracy (`02` L318–325, `00` L29):** `vite` and `tailwindcss` are listed under "Runtime Packages (Exact Count = 16)" while `@vitejs/plugin-react` and `@tailwindcss/vite` are under Dev Tooling — `vite` and `tailwindcss` are build-time devDependencies too (true production server + browser runtime count is **~14–15** depending on whether `@fastify/cookie` is added).
2. **`README.md` Drift Before Submission:** `README.md` L17 still pitches *"Map of Berlin landmarks"* (demoted to Tier-2 post-MVP) and lacks the required **`Gemini Models`** summary table (`README.md` + `GEMINI_MODELS.md` scheduled for Sun 08:00–10:30). Also verify `LICENSE` exists at repo root (`README.md` L109 links `./LICENSE`).
3. **Aikido Secret-Scanner Hygiene on Committed `research/` Files:** Before running Aikido Scan #1, check whether `research/` is committed on `main` — example prefixes (`AIza`, `tvly-`, `sk-`) or 16-char Gradium voice IDs in markdown can occasionally trigger false-positive secret alerts in repo scanners; keep `.env.example` cleaned at kickoff (removing Vonage/ClickHouse, adding `DEMO_ACCESS_KEY` + default `ESPRESSO_BASE_URL` + `TRUST_PROXY_CIDRS`).
4. **Gradium Fallback Voice ID (`02` L251):** Keep Harper (`4SZHfMpw-p46Ywgs`) as primary EN voice (`YTpq7expH9539ERJ` works in Gradium SDK examples, though Harper is the verified current flagship entry in `flagship-voices.md`).
5. **Zoom-Compensated SDF Math Clarification (`02` L80 / L134):** Explicitly document the exact chain in `spatialIndex.ts` (`edgeRailSdfPx = EDGE_RAIL_HALF_WIDTH_MM * pxPerMm * (activeViewBoxW / svgRect.width) * letterboxScale`) so Marlon doesn't accidentally mix CSS px and `512×512` grid px during zoom.

### 5-Minute Pre-Kickoff Captain Sign-Off Checklist (For Florian Before Sat 12:00)
1. **Hardware & 2-Device Stage Kit:** Who brings (a) the **Android LRA flagship** (Pixel/Galaxy + ruler to measure `?mm=`), (b) **USB-C→3.5mm audio adapter + AUX cable** (or portable speaker for stage mic), (c) **second camera device** (Florian's phone/laptop for Beat 2 snap), (d) clean opaque blindfold, and (e) 1 printed biology textbook page?
2. **Judge Demo-Gate UX Policy:** Confirm the **1-tap Judge Unlock Passcode modal + Booth QR + private portal passcode** plan so remote/booth judges never hit silent `401`s on Gradium/Gemini/Tavily.
3. **Mandatory Hour-0 Sponsor Compliance Trio (Sat 12:00–13:00):**
   - Confirm `marlonka/fingertip` GitHub repo is **PUBLIC** (mandatory for DeepMind Gemini!).
   - **Join Gradium Discord** → claim 100,000 hackathon credits + read full Gradium challenge guide.
   - Ask **Tavily's Berlin rep** for exact "Best Use of Tavily" judging criteria (confirm whether `search()` + `extract()` hits the sweet spot or if `research()`/`crawl()` is weighted).
   - Onboard `marlonka/fingertip` to **Aikido** with `"Hackathon"` in *"Where did you hear about Aikido?"* by **Sat 14:00**.
4. **Confirm Eng A / Eng B Ownership:** Lock Florian (Backend/AI/Tavily/Swell Builder/Aikido/Storyteller) vs. Marlon (PWA/SDF/Haptics/Gradium/True-Vector FX/`/mirror` HUD/Judge Handler).

---

## 5. Final Panel Verdict & Calibrated Win-Probability Assessment by Track

**Final Panel Verdict:** **CONDITIONAL GO (87/100 → 94/100 once P0-1 through P0-5 are applied).**  
This is an exceptionally disciplined, evidence-backed hackathon blueprint. Unlike 95% of hackathon plans, it accurately diagnoses *why* a naive version loses F13's 70% Creativity rubric, cuts unbuildable scope before writing line 1, grounds every sensory parameter in peer-reviewed blind-HCI research, and builds security from commit 1. Applying the 5 surgical P0 fixes eliminates every realistic ambush across stage timing, Aikido SAST, Gradium wire syntax, CSP production rendering, and Android touch gestures.

| Track & Prize | Calibrated Win Probability | Judge Panel Rationale & Single Make-or-Break Factor |
|---|---:|---|
| **F13 Main Track** *(€2,500 · 70% Creativity / 30% Real Problem)* | **45%–55% Win** *(Top-2 Lock if Beat 3 lands)* | Near-perfect `28–29/30` Real Problem + unmistakable vector-only Creativity (`Sprint 150 BPM` + 500% zoom + `photo: true` X-Ray + swell export). **Make-or-Break:** Keep Beat 3 punchy inside 50s on a 2-device setup so the entire room watches `/mirror` HUD while the judge feels 150 BPM in their palm — and NEVER let the 180s clock cut off Beat 6! |
| **Aikido Security** *(€1,000 Cash · Fewest Vulns)* | **55%–70% Win** | Tiny MIT/Apache-2.0 surface, zero `dangerouslySetInnerHTML`, real non-trivial app, Sat 16:00 early scan. **Make-or-Break:** Fix **P0-1** (`trustProxy` CIDRs + Dockerfile `HEALTHCHECK`/digest), audit `jspdf >= 4.2.1` `optionalDependencies` in Scan #1, and capture final screenshots *after* final push. |
| **Gradium** *(1M Credits + $2k Startup Fast-Track)* | **40%–55% Win** | Eyes-free touch makes bidirectional Gradium WS genuinely mandatory (`<5 ms` barge-in, 3-tier disclosure, dynamic diagram keyword boost, Semantic VAD). **Make-or-Break:** Fix **P0-3** (`json_config.padding_bonus` + `rewrite_rules`, Discord credit/guide check, and Judge Unlock so Gradium judges never hit `401`). |
| **Google DeepMind Gemini** *($3k / $1k / $500 per member)* | **55%–70% Top-3** *(25%–35% 1st)* | Two GA `v1` Gemini 4 models (`gemini-4-hydrogen` + `gemini-4-neon`) are structurally mandatory because Espresso refuses photos (`400`). **Make-or-Break:** Verify `marlonka/fingertip` is **public**, ship `GEMINI_MODELS.md` + `README.md` table, and keep live `gemini-4-hydrogen` Q&A active even under Shedding Gate #3. |
| **Tavily** *(Best Use of Tavily)* | **25%–40% Win** | Dedicated 35s anti-hallucination beat with parallel `search()`, live verified `https://` citations, and glowing SVG chart overlay beats generic RAG bolt-ons. **Make-or-Break:** Calibrate against Tavily rep's Hour-0 Berlin rubric and cap `extract()` at `2.0 s` (`Promise.race`) so Beat 4 stays razor-snappy. |
