# Fingertip — Captain's Decision Sheet (Executive Summary)

**Event:** Big Berlin Hackathon (TECH EUROPE), 28–29 Nov 2026 · **Team Ship Happens:** Florian Kohlhase (Captain) & Marlon Kaulich
**Target Tracks:** **F13** (€2,500; 70% Creativity / 30% Real Problem) · **Aikido** (€1,000 cash) · **Gemini** ($3k/$1k/$500 per member) · **Gradium** (1M credits + $2k startup fast-track) · **Tavily** (Best Use)

---

## 1. Strategic Verdict: BUILD `Fingertip: Focused 70/30 Edition`

- **Why:** Plain tap-to-speak Fingertip loses F13's 70% Creativity rubric (**65.5/100**); the original 4-mode / 16-subsystem spec is unbuildable in 36h (**4.6/10 feasibility**). Pruning to **2 deeply polished flagship modes + 2-Device Live Camera + 3-Layer DIN 32976/BANA Swell Export + Accessible Region List Mode** hits conservative **89.5/100 F13** and **89.1/100 Multi-Track** at realistic **7.7/10 feasibility**.
- **True-Vector Moat (Defeating *"Why not SAM-2 + JPEG?"*):** Every stage beat drives native SVG geometry impossible on raster masks—**regex-guarded open-Bézier `flowPaths` blood flow**, **~25-LOC *"Simulate Sprinting (150 BPM)"*** accelerating vector beads + Android LRA heartbeat + audio together by `2.1×`, **infinite-crisp 500% *"Isolate Aorta"* zoom** (`getScreenCTM().inverse()`), **text-free pixel-aligned `<image opacity>` `photo: true` X-Ray reveal**, and **3-layer DIN 32976/BANA swell-paper vectors**.
- **Explicit Cuts (NOT Built This Weekend):** Berlin Map & Bilingual Guitar stay strictly **Tier-2 Booth Extras** (out of stage script!). Hard cut: user auth/DB (`timingSafeEqual` + server-`302` Demo Gate & 1-tap Judge Unlock modal only), native Capacitor/Swift app, `pdfkit`, `vite-plugin-pwa`/Workbox, server `dompurify+linkedom`, server image/SVG rasterizers, `gemini-decision-1` out of serial voice path, and Vonage/ClickHouse.

### Recalibrated Idea Scorecard (1–10 Scale · Exact F13 70/30 + Multi-Track EV)

| Candidate | F13 Creativity (70%) | F13 Real Problem (30%) | 24–36h Feasibility | **F13 Rubric (/100)** | **Multi-Track EV (/100)** |
|---|---:|---:|---:|---:|---:|
| **Fingertip: Focused 70/30 (RECOMMENDED)** | **8.8** | **9.3** | **7.7** | **89.5** | **89.1** |
| VoltField *(Interactive Vector Physics Lab — top rival)* | 8.4 | 8.5 | 5.8 | 84.3 | 79.4 |
| Fingertip *(Original 4-Mode Bloated Spec)* | 8.8 | 9.3 | **4.6** | 89.5 | 82.3 |
| X-Ray Atlas *(Live Vector Journalism)* | 7.4 | 7.8 | 6.8 | 75.2 | 80.2 |
| TraceCraft *(Asymmetric Blindfold Co-Op Game)* | 9.1 | 6.0 | 6.5 | 81.7 | 75.2 |
| Fingertip *(Plain Utility Baseline)* | 5.5 | 9.0 | 8.8 | 65.5 | 73.3 |

---

## 2. Locked MVP Architecture & 5-Sponsor Synergy

- **Runtime & Hosting:** **Vite 6 + React 19 (15-line static `manifest.json`) + Fastify 5 (Node 22 LTS, explicit private/loopback `TRUST_PROXY_CIDRS` — never `trustProxy: true`!)** — **`~14` production runtime MIT/Apache-2.0 deps (+ `6` build/dev packages)**, zero GPL/AGPL/LGPL/MPL. Deployed to **Fly.io / Railway HTTPS** via hardened **`Dockerfile` (`USER node`, `HEALTHCHECK`, pinned digest, `apk upgrade --no-cache`) + `.dockerignore`** (`X-Accel-Buffering: no` + 5s `: ping` on SSE; `cloudflared --protocol http2` + hotspot backup). Paid routes guarded by per-route rate limits + **`crypto.timingSafeEqual` server-`302` `HttpOnly` cookie Demo Gate** + **1-tap Judge Unlock Passcode modal & Booth QR** so judges never hit silent `401`s!
- **Zero-Rasterizer Grounding & `<0.2 ms` Tactile Engine:** Structural 8–25 clusterer emits `<15 KB` `[0..1000]` normalized JSON — paired with **raw untouched Espresso `1024×1024` PNG** for diagrams, or **JSON-only** for charts. Client builds uniform letterboxed, painter-ordered `512×512` ID-Buffer + Felzenszwalb SDF (`pxPerMm` ruler-calibrated `?mm=64`, `4.0 mm` active tracing per Palani & Giudice, **`BEZEL_DEAD_ZONE_GUTTER_X_PX = 36` (`Y = 18`)** outer bezel gutter + **Android `500 ms` long-press suppression**; exact constants in `packages/shared/src/constants.ts`). **2-Device Stage Split:** Judge holds PA-wired **Android LRA flagship** (`DND OFF + Airplane ON + Wi-Fi ON`, sole audio master!) while Florian triggers Beat 2 camera from Device #2 into silent **`/mirror` Audience Sensory HUD** (`POST /api/mirror/:sessionId/state` at `15–20 Hz`); iPhones default to **`navigator.audioSession.type = 'playback'`** (`'play-and-record'` ONLY during Hold-to-Ask), plus **Accessible Region List Mode** for TalkBack/VoiceOver.
- **Locked 4-Asset Vault** (separate binary `.png`s + optional cached Tier-2 clips): `human_heart`, `renewable_energy_2026` (strict `"line chart"`), `volcano_cross_section`, `plant_cell`.
- **Locked Swell-Paper Export:** Pure-TS 3-layer `packages/shared/src/swellSvgBuilder.ts` (Layer 1: zero-`patternTransform` 45° `<line>` hatches → Layer 2: **`6.0 mm` `#FFFFFF` knockouts** → Layer 3: `#000000` `1.0 mm` contours + notch + DIN 32976 `>= 0.5 mm` / **`r = 0.60 mm` (`1.2 mm` pre-swell)** pure-SVG Marburg Braille) → client **`svg2pdf.js + jsPDF >= 4.2.1`** (MIT, 4 CVEs patched!) + `.svg` download fallback.

| Sponsor | Load-Bearing Live Role | Winning Judging Hook |
|---|---|---|
| **F13 (Espresso)** | Native semantic SVG (text prompts `<= 8,000` chars or single base64 `image_url` reference image `PNG`/`JPEG`/`WebP` `<= 5 MB` for Drawings; `<= 8 MB` body) + text-free aligned `<image opacity>` `photo: true` PNG (`300s` timeout, `maxRetries: 0`, async SSE — see `docs/f13-espresso-api.md`). | Open-Bézier `Sprint 150 BPM` blood flow, infinite-crisp 500% zoom, millimeter X-Ray reveal & 3-layer swell vectors. |
| **Gradium** | Multiplexed `wss://api.gradium.ai/api/speech/tts` (Harper `4SZHfMpw-p46Ywgs`, `json_config: { padding_bonus: -1.0, rewrite_rules }`, `inFlightReqIds <= 2`, `<5 ms` barge-in) + static `public/worklets/pcm48k-processor.js` STT (dynamic `sampleRate` + Semantic VAD + keyword boost). | Eyes-free voice IS the UI; defeats the HCI "speech interruption wall" + Judge Unlock modal & **Hour-0 Gradium Discord 100k credits/guide**. |
| **DeepMind Gemini** | GA `v1` **`gemini-4-hydrogen`** (camera→text-prompt—mandatory for photographed textbook diagrams/charts/maps because Espresso reference images always force Drawing mode—plus `<2 s` preview & stateful Q&A re-sending `system_instruction` every turn; stays live even in Shedding Gate #3!) + **`gemini-4-neon`** (`[0..1000]` cluster & `flowPaths` grounding). | Two Gemini 4 models in live core path; **PUBLIC** repo + `GEMINI_MODELS.md` + `README.md` table. |
| **Tavily** | **Dedicated 30s Beat 4:** Parallel 2-query `search()` (`chunksPerSource: 3`) + `2.0 s`-capped positional `extract()` (`^https://` validated, `<untrusted_data>` delimited) dropping a **live glowing vector comparison marker** onto F13's line chart (or live regen *only* if Probe #3 `< 8 s` p95!). | Honest, zero-stall live web verification preventing hallucinated charts + Hour-0 Berlin rubric check. |
| **Aikido Security** | `fast-xml-parser >= 5.11.2` (`processEntities: false`, **`preserveOrder: true`**) + **21-tag `<marker>` allowlist** + `<use>` DoS caps + `ft_<id>_` namespacing → pure React 19 `SafeSvgRenderer` (zero `dangerouslySetInnerHTML`), `worker-src`/`child-src 'self'` CSP, `jspdf >= 4.2.1`, explicit proxy CIDRs, `USER node` + `HEALTHCHECK` Docker. | Structural XSS/DoS/SAST/IaC defense + `~14` lean prod deps + **Sat 14:00 `"Hackathon"` onboard / Sat 16:00 Scan #1 → 0 vulns**. |

---

## 3. Market & Scientific Proof Points (Primary-Source Verified)

- **Problem & BFSG Wedge:** **2.2B+** globally / **~1.2M** in Germany (**~14,000** school students per DBSV, anchored by **blista**, **KIT SZS**, Berlin's **Zeune-Schule**). Manual STEM books take **weeks–a semester ($5,000–$6,000+/book)**; hardware costs **$8k–$25k** (Monarch $15.5k, Dot Pad $8k–$12k, Feelif €2k–€3k). Under **BFSG / EAA** (effective June 28, 2025; § 38 legacy transition to 2030), publishers invoke **§ 17 "Disproportionate Burden"** because of manual cost—Fingertip collapses that barrier to seconds.
- **Science & Low-Vision Reality:** **Palani, Fink & Giudice (2020)** proved vibro-audio touchscreen *functional equivalence* to hardcopy graphics + blindfolded-sighted equivalence (validating our judge beat!). **VoxLens (CHI '22)** proved **+122% accuracy / -36% time**. APH Census: **~8% Braille**, **~32%–35% print/large-print visual readers**, **85%–90%** in mainstream classrooms (validating the `photo: true` Low-Vision crossfade!).

---

## 4. Captain Sign-Off, Canonical Schedule & 3-Gate Scope-Shedding Ladder

| Window (CET) | Mandatory Gates & Actions (Florian = Eng A Backend/AI/Aikido · Marlon = Eng B PWA/Tactile/Gradium) |
|---|---|
| **Pre-Kickoff (< Sat 12:00)** | **Sign-off #1 (2-Device Kit):** Lock Device #1 **Android LRA flagship** (+ AUX/PA cable & ruler) + Device #2 camera (or Plan B borrow/iPhone audio-tactile). **Sign-off #2:** Confirm Florian/Marlon split + Judge Unlock Passcode/Booth QR UX. |
| **Sat 12:00–14:00** | **Hour-0 Sponsor Compliance Quartet + Probes:** (1) Confirm `marlonka/fingertip` is **PUBLIC** (Gemini), (2) **Join Gradium Discord** (100k credits + guide), (3) Tavily Berlin rubric, (4) Clean `.env.example` + check `research/` scanner false positives + **onboard Aikido (`"Hackathon"`)**. Run 4 Espresso probes (`< 8 s` Probe #3 check!), ruler `?mm=`, Android long-press + iOS `'playback'` + Gradium `json_config`/`sampleRate`. |
| **Sat 14:00–16:00** | **Skeleton, Deploy, Prod-CSP Spike & Scan #1:** Deploy Fly.io/Railway HTTPS (explicit proxy CIDRs, `Dockerfile USER node` + `HEALTHCHECK`, `timingSafeEqual` `302` Demo Gate), run 15-min **`svg2pdf.js` + `AudioWorklet` spike on production `vite build` + Helmet CSP**, **Aikido Scan #1** (check `jspdf >= 4.2.1` `optionalDependencies`!). |
| **Sat 16:00–20:00** | **Mode 1 Hero:** Blindfold Heart + open-Bézier `flowPaths` + *"Isolate Aorta"* zoom + `<image opacity>` X-Ray + 1-tap Judge Unlock modal. *(**Shedding Gate #1 — Sat 20:00:** Drop Tavily `extract()` & defer Live Camera to Sun 08:00!)* |
| **Sat 20:00–23:30** | **Mode 2, Sprint 150 BPM, 3-Layer Swell & `/mirror` HUD → FEATURE FREEZE 23:30.** *(**Shedding Gate #2 — Sat 23:30:** Lock cached F13 chart + live Tavily marker & raw DIN 32976 `.svg` Print-to-PDF!)* |
| **Sat 23:30–Sun 08:00** | **Rest (~7.5h sleep).** |
| **Sun 08:00–10:30** | **Polish, Aikido Final & 5 Dry Runs (`<= 170 s`):** Sync `README.md` + `GEMINI_MODELS.md` + verify `LICENSE` *(**Shedding Gate #3 — Sun 08:00:** Hard freeze — MUST keep **1 live Hold-to-Ask `gemini-4-hydrogen` Q&A** so all 5 sponsors stay live!)* |
| **Sun 10:30–12:00** | **Final Push & Stage Prep:** Final Aikido screenshot (repo name + 0 findings), lock Device #1/`/?demo=` + Booth QR + PA check (**`<= 170 s` clock:** `0:00` Hook → `0:15` Device #2 Camera → `0:35` Hero Blindfold Heart + Isolate + *Sprint 150 BPM* + 4s X-Ray → `1:25` Live Tavily Chart → `1:55` Payoff / scripted `2:05` Q&A Pivot → `2:25` Swell PDF + Aikido → `2:50` finish!). |

---

## 5. Full Research Dossier

- **[01_MARKET_AND_OSS.md](./01_MARKET_AND_OSS.md)** — Primary-source WHO/DBSV/APH/BFSG legal & market analysis, full competitor matrix (Apple VoiceOver Explore Image, Vital, Feelif, Google Lookout), 3-layer DIN 32976/BANA tactile specs (`6.0 mm` halo, `r=0.60 mm`), HCI DOIs, and CVE-pinned MIT/Apache-2.0 OSS audit (`~14` prod + `6` build/dev).
- **[02_TECHNICAL_AND_F13_ARCHITECTURE.md](./02_TECHNICAL_AND_F13_ARCHITECTURE.md)** — Single Source of Truth for `packages/shared/src/constants.ts`, `preserveOrder: true` 21-tag `<marker>` sanitizer, `<use>` DoS & ID namespacing, zero-rasterizer `[0..1000]` grounding, uniform `512×512` SDF + zoom formula, open-Bézier `flowPaths` + `Sprint 150 BPM`, Android long-press fix, static `AudioWorklet`, explicit-CIDR/Docker `HEALTHCHECK`/Demo Gate security, and 3-layer `svg2pdf.js` swell export.
- **[03_IDEAS_F13_SHOWCASE_AND_EXECUTION.md](./03_IDEAS_F13_SHOWCASE_AND_EXECUTION.md)** — 70/30 F13 rubric strategy, recalibrated 6-concept scorecard (vs. VoltField/X-Ray Atlas/TraceCraft), 5-sponsor synergy hooks, canonical schedule & 3-gate Scope-Shedding Ladder, 2-device single-audio-master stage kit, `<= 170 s` script with `2:05` pivot, and 7 tough judge Q&As.
