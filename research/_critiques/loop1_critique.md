# Blind Audit #1 — Independent Judge, Staff Engineer & Research Synthesist Review

**Auditor:** `blind-critic-1` (Independent External Audit — Zero Prior Swarm Context)  
**Date:** 2026-11-28  
**Documents Audited:**
- `research/00_EXECUTIVE_SUMMARY.md`
- `research/01_MARKET_AND_OSS.md`
- `research/02_TECHNICAL_AND_F13_ARCHITECTURE.md`
- `research/03_IDEAS_F13_SHOWCASE_AND_EXECUTION.md`
- Cross-checked against challenge rules (`hackathon-context/SKILL.md`, `espresso-api/SKILL.md`, `README.md`) and live primary-source web verification.

---

## 1. Overall Judge-Readiness Scorecard

| Dimension | Score (0–100) | Verdict | Primary Diagnosis |
|---|---:|---|---|
| **1. F13 70/30 Strategy & Creativity Honesty** | **64** | Needs Sharpening | Rightly diagnoses the "Good Citizen Accessibility Trap" and spotlights Espresso's `photo: true` superpower, but self-scores with obvious confirmation bias (`92.9/100`), relies on rasterized `512×512` buffers + pre-baked vault assets (inviting the *"why not SAM + JPEG?"* judge attack), and cramps 3 modes into a chaotic 30-second blitz. |
| **2. 2-Person 24–36h Engineering Feasibility** | **46** | **FAIL / Over-Scoped** | Calls a ~80-hour 2-week sprint a "10.5-hour Saturday MVP." Contains 4 concrete code-level bombs (SVG `<style>`/`style` stripping, React 19 kebab-case SVG props, unworkable `gemini-4-neon` anonymous-`ftId`-to-PNG grounding + 1 MB map XML token bomb, and custom `PDFKit` hatch/transform/Braille engine) plus a stage double-audio echo trap. |
| **3. Platform, Accessibility & Blind-UX Rigor** | **62** | Mixed (Critical Bugs) | Strong HCI grasp (anti-chatter 3-tier disclosure, Palani & Giudice, Android DND trap), **but** prescribes `navigator.audioSession.type = 'play-and-record'` (routes iOS audio to quiet earpiece!), misses mobile TalkBack/VoiceOver touch-interception blocking PWAs for actual blind users, conflates APH `8%` Braille into `~92%` low-vision slider users, and misattributes ISO 17351 (pharma boxes) as a tactile graphics standard. |
| **4. Market, Legal & Competitive Evidence Quality** | **66** | Gaps & Overreach | Strong DACH/Berlin grounding (DBSV, blista, Zeune-Schule, KIT SZS) and verified AT hardware pricing, **but** completely omits major direct competitors (**iOS VoiceOver "Explore Image"**, **Vital**, **Feelif**, **Google Lookout**), overstates BFSG publisher obligations (omitting 2030 backlist transition & § 16/§ 17 exemptions), and pads source links with homepage URLs + an unsourced "75%–90% visual learning" claim. |
| **5. 5-Sponsor Synergy & Compliance Readiness** | **74** | Strong Core, Trim Risk | Genuinely load-bearing roles for F13, Gradium, Gemini, and Aikido (`"Hackathon"` onboarding captured cleanly). **However**, Tavily still feels peripheral with an unconfirmed rubric, `gemini-decision-1` adds risky `v1beta` latency/complexity, Gradium stream-concurrency limits & token shape are unverified, and heavy transitive deps (`pdfkit`, `vite-plugin-pwa`, `linkedom`) threaten Aikido's 0-vuln target. |
| **6. Captain Clarity, Consistency & Actionability** | **58** | Contradictory | Clean visual layout, **but** ~40% copy-pasted across `00`–`03`, contains **8 explicit cross-document contradictions** (including putting core stage-script features in the Tier 2 Stretch list!), hedges PDF engine choices, lacks a verified Android-hardware check, and omits a Saturday-night scope-shedding ladder. |
| **OVERALL JUDGE-READINESS SCORE** | **62 / 100** | **CONDITIONAL NO-GO** | **Strong strategic thesis, dangerously over-scoped and carrying fixable P0 technical/domain bombs.** Do **not** start coding this exact spec; prune 40% of surface area, fix all 8 P0 items below in Loop 2, and lock ONE crisp, vector-native flagship experience. |

---

## 2. Primary-Source Evidence Verification Audit (Research Synthesist Check)

Every high-stakes statistical, legal, standard, and technical claim across `00`–`03` was spot-checked against primary/authoritative sources:

| Claim in `00`–`03` | Verified Status | Evidence Finding & Required Correction |
|---|---|---|
| **DBSV Germany stats** (~1.2M WHO estimate, ~14,000 school students, ~27% mainstream inclusion) | **VERIFIED** | Matches DBSV *Zahlen & Fakten* and KMK comparison. Keep — cite DBSV directly. |
| **VoxLens (CHI '22):** +122% accuracy, -36% interaction time (Sharif et al.) | **VERIFIED** | Confirmed against CHI '22 / arXiv primary paper. Strong citation. |
| **Palani & Giudice:** functional equivalence; `1 mm` & `4 mm` thresholds; blindfolded sighted match BVI | **PARTIALLY OVERSTATED** | Functional equivalence & blindfolded cohort finding verified, **but** `1 mm` is for *simple detection*; **`4 mm` width** is recommended for **active line tracing** (matching fingertip pad size). `03` line 66's `4 px` (`~1.2 mm`) tracing corridor is far too thin! |
| **npm versions:** `fast-xml-parser 5.11.x`, `dompurify 3.4.x`, `pdfkit 0.20.x` | **VERIFIED** | Confirmed live on npm (`fast-xml-parser 5.11.2`, `dompurify 3.4.18`, `pdfkit 0.20.2`). Note: `fast-xml-parser` CVEs (e.g., entity-shadowing `<5.3.5`, `CVE-2026-26278`) require `processEntities: false` as well as v5.11+. |
| **APH `~8%` Braille → `"~92% of legally blind/VI learners"` for Low-Vision Photo Slider** (`00` L29, `03` L56, L239) | **FALSE CONFLATION** | APH Federal Quota Census breakdown is ~7.8% Braille, **~32–35% print/large print**, ~11–12% auditory, **~24–33% non-readers/symbolic** (largely students with severe multiple disabilities), ~16–21% pre-readers. Treating `100% - 8% = 92%` as visual low-vision photo-slider users is statistically invalid. Cite **~32%–35% print/large-print readers + 85%–90% in mainstream classrooms** instead. |
| **BFSG / EAA (June 28, 2025) "legally binds Cornelsen/Klett/Springer to multi-sensory accessibility"** (`00` L28, `01` L40, `03` L237) | **OVERSTATED / MISSING NUANCE** | Hard effective date (June 28, 2025) for *new* digital e-books/webshops is real, **but** omits (1) **§ 38 BFSG transition window until June 27, 2030** for pre-existing backlists, (2) **§ 16 (Fundamental Alteration)** & **§ 17 (Disproportional Burden)** exemptions actively used by *Verband Bildungsmedien* for complex visual schoolbooks, (3) Germany's existing *Zentralstelle für Anfragen nach Schulbuchdateien* (Friedberg), and (4) BFSG targets digital EPUB 3/WCAG 2.2 AA/PDF-UA, not physical swell paper. |
| **ISO 17351 Marburg Medium as a "tactile graphics standard" (`0.20 mm` height)** (`00` L16, `01` L58/63, `02` L275) | **MISATTRIBUTED STANDARD** | **ISO 17351** is specifically *Packaging — Braille on packaging for medicinal products* (pharma boxes; `0.20 mm` is the carton-embossing target, much lower than swell/paper Braille at `0.4–0.5 mm`). German tactile writing/legibility is governed by **DIN 32976** (2.5 mm dot pitch, 6.0 mm cell pitch, 1.5 mm finished dot base) alongside **BANA Guidelines for Tactile Graphics**. Pre-swell `1.1–1.4 mm` compensation IS supported in swell-paper literature — just cite **DIN 32976 + BANA** (with Marburg Medium pitch), NOT ISO 17351 pharma packaging! |
| **iOS `navigator.audioSession.type = 'play-and-record'` bypasses silent switch cleanly** (`00`–`03`) | **INCORRECT / DANGEROUS BUG** | On iOS Safari (16.4+), **`'playback'`** ignores the Ring/Silent switch AND routes cleanly to the **loud media loudspeaker**. **`'play-and-record'`** signals telephony/VoIP and frequently routes output to the **quiet top phone earpiece** (muffling your tactile synth!) and downgrades Bluetooth to 16 kHz HFP. |
| **"75%–90% of traditional classroom learning is visual"** (`01` L34, linked to WHO Fact Sheet) | **UNVERIFIED / MISATTRIBUTED** | WHO's Blindness Fact Sheet does **not** report "75%–90% of classroom learning is visual" — that figure is widely recycled pop-edtech folklore with no single rigorous primary origin. Drop it or replace with a verified study. |
| **Empty white-space quadrant on mobile touch-audio graphics** (`01` L176–200) | **INCOMPLETE MARKET AUDIT** | Omits **Apple iOS VoiceOver "Explore Image"** (free, built into every iPhone/iPad — drag finger on any photo to hear spatial object/text labels!), **Vital** (`vital.education`, Android vibro-audio STEM diagram tablets), **Feelif** (Android vibrotactile tablet + relief grid + sonification for blind students), and **Google Lookout**. |

---

## 3. P0 — Critical Flaws, Stage-Killers & Unproven Assumptions (MUST FIX!)

### P0-1. Severe 2-Developer Scope Explosion Disguised as a "10.5-Hour Saturday MVP"
- **Where:** `03` §4.1–4.2 (lines 164–212), `02` §5.5 (lines 441–455).
- **The Problem:** The plan claims 2 engineers will deliver **16 major subsystems** by Saturday 22:30 (10.5 hours from kickoff!) — including: Fastify proxy + strict AST sanitizer + 3 Gemini models across `v1` & `v1beta` + 3 Tavily workflows + async Espresso queue/SSE + 6 generated/tuned Vault assets + custom `PDFKit` transform-flattening/area-computing/anti-scorch-hatching/non-overlapping-Braille engine + pure-React SVG renderer + `512×512` alpha-threshold ID-Buffer + Felzenszwalb SDF + 6-profile haptic/Web Audio synth + persistent multiplexed Gradium TTS WS with LRU cache & 240s rotation + custom `AudioWorklet` Gradium STT with Semantic VAD & keyword boost + Camera capture + Veil/X-Ray Reveal + Low-Vision Slider + 20s Blindfold Challenge + Sonar Compass + Chart Pitch Sonification + Berlin Map Shorelining + `/mirror` Spectator Projector View + Aikido 0-vuln remediation.
- **Why It Kills You at 3 AM:** That is conservatively **75–100 engineering hours** of first-time integration work packed into ~40 net hackathon hours. Sensory products **live or die on tuning feel** (haptic crispness, audio balance, barge-in timing, demo pacing). Overbuilding guarantees 12 half-working features and zero time to make the Blindfold Heart feel transcendent.
- **Required Fix in Loop 2:** Cut Tier-1 MVP ruthlessly to **ONE deeply unforgettable flagship flow + ONE secondary F13 mode** (not 4 disparate tabs!). Demote Berlin Map shorelining, Guitar strings, `gemini-decision-1` quality badge, async Tavily citations, and custom `PDFKit` hatch clipping out of the Saturday 22:30 critical path — and add an explicit **Saturday 20:00 Scope-Shedding Ladder**.

### P0-2. `SafeSvgRenderer` & Strict Sanitizer Will Silently Break Real Espresso SVGs
- **Where:** `02` §4.1 (line 293), §5.3 (`SafeSvgNode`, line 384).
- **Three Concrete Code-Level Bugs:**
  1. **Stripping `<style>` and `style="..."` destroys SVG colors/strokes:** `02` rejects `<style>` tags AND forbids `style` attributes on `SafeSvgNode`. Vector generators frequently emit `<style>.cls-1{fill:#d9483b;stroke-width:2}</style>` or inline `style="fill:#d9483b"`. Stripping both without parsing safe CSS presentation properties (`fill`, `stroke`, `stroke-width`, `opacity`, `font-size`, `font-family`, `text-anchor`) into element attributes will render Espresso's diagrams as **broken black blobs**.
  2. **React 19 rejects raw XML kebab-case SVG attributes:** Verified against React 19 — passing raw XML attributes (`stroke-width`, `fill-rule`, `clip-path`, `stroke-linecap`, `stop-color`, `text-anchor`, `font-family`) into `<path {...node.attrs} />` triggers console warnings and **drops attributes**. `SafeSvgRenderer` MUST map allowlisted SVG XML attributes through an explicit camelCase lookup table (and drop/map `class` → `className`).
  3. **Allowlist omits `<use>`, `<mask>`, `<symbol>`:** If Espresso uses `<use href="#id"/>` or `<mask>`, stripping them silently deletes chunks of the diagram. (Verify in Hour 1, and allow internal `#`-only `<use>`/`<mask>` if Espresso emits them!)

### P0-3. The "Flat-SVG Grounding Gap" + 1 MB Map XML Token Bomb
- **Where:** `02` §1.3 (lines 77–105), §3.2 (line 252).
- **The Engineering Flaw:**
  1. **Anonymous `ftId`s cannot be grounded from an unannotated PNG:** Sending `gemini-4-neon` a clean `1024×1024` photorealistic PNG (which has **no `ftId` numbers drawn on it**) plus a JSON array of 300 overlapping `<path>` bounding boxes (`ft_1..ft_300`) will NOT reliably map overlapping shadows, highlights, walls, and interior fills to semantic regions (`elementIds`). Misassigned paths mean the judge's finger touches the Aorta and hears *"Left Ventricle."*
  2. **1 MB SVG XML token bomb on Charts/Maps:** Espresso's `photo: true` is **unsupported on charts and maps** (`espresso-api/SKILL.md` L78), and maps reach **~1 MB of raw SVG** (`SKILL.md` L95). Passing 1 MB of raw SVG XML (~250k+ tokens!) to `gemini-4-neon` violates the claimed `+2–4s` enrichment latency budget (`02` L64) and risks timeouts.
  3. **Canvas `idBuffer` Z-Order & Non-Path Bugs (`02` L104):** Drawing `new Path2D(d)` per region index fails on `<circle>`/`<rect>`/`<polygon>`/`<ellipse>`/`<polyline>`, ignores nested `<g transform="...">`, risks background `<rect width="1024" height="1024">` swallowing the canvas, and breaks painter's z-order (outer heart silhouette overwriting inner chambers!).
- **Required Fix in Loop 2:**
  - In Hour 1, inspect actual Espresso SVG DOMs BEFORE writing the grounder.
  - Group/cluster paths structurally first (by `<g>` hierarchy, contiguous geometry, and leader-line endpoints) into **8–25 candidate clusters** (NEVER 500 raw paths!), filter full-canvas background rects, draw **painter-ordered (or smallest-area-last)** shapes into `idBuffer`, and if multimodal LLM grounding is needed, render a lightweight **Set-of-Mark numbered cluster overlay** (e.g., via headless canvas or client-side preview) OR send a compact **<15 KB geometric summary JSON** (cluster centroids, areas, colors, `<text>` anchors — NEVER raw 1 MB SVG XML!).

### P0-4. Mobile Screen Readers (TalkBack / VoiceOver) Intercept Single-Finger `pointermove` in PWAs
- **Where:** `02` §2.2 (lines 159–161), `01` §2.4, `03` §6.
- **The Accessibility Bomb:** `02` adds `role="application"` and `touch-action: none` assuming blind users can drag one finger freely across the mobile web canvas. **Verified mobile accessibility truth:** Android **TalkBack** ignores `role="application"`, and iOS **VoiceOver** does **not** expose native `UIAccessibilityTraitAllowsDirectInteraction` ("Direct Touch") to web PWAs. When an actual blind student opens Fingertip with TalkBack or VoiceOver enabled, **the OS swallows single-finger drags for accessibility cursor navigation — the app literally breaks for its target user unless they suspend their screen reader!**
- **Why It Matters for Judges:** Works fine on stage for a blindfolded sighted judge (TalkBack OFF), **until** a sharp judge asks: *"How does Lina actually touch this if TalkBack or VoiceOver is running on her phone?"*
- **Required Fix in Loop 2:**
  1. Document this constraint honestly in `01`, `02`, `03`, and Q&A prep (never claim `role="application"` solves mobile screen-reader pass-through!).
  2. Include a **1-screen accessible region-list / TalkBack-friendly fallback mode** (standard swipeable ARIA buttons + audio trigger) alongside **"Direct Tactile Mode"** (explaining clearly that mobile browsers lack a web Direct-Touch API, making a thin native iOS/Android Direct-Touch + CoreHaptics wrapper the Day-2 post-hackathon step).

### P0-5. iOS `navigator.audioSession.type = 'play-and-record'` Routes Audio to the Quiet Earpiece!
- **Where:** `00` L85/97, `01` L20/124/246, `02` L18/131/152/465, `03` L17/76/175/250.
- **The Platform Bug:** All 4 documents instruct setting `navigator.audioSession.type = 'play-and-record'` inside the first tap to bypass the iPhone mute switch. **Verified WebKit behavior:**
  - `'playback'` ignores the Ring/Silent switch AND routes audio cleanly to the **loud bottom media loudspeaker**.
  - `'play-and-record'` triggers telephony routing — frequently forcing iOS audio out of the **tiny, nearly inaudible top call earpiece** and degrading Bluetooth quality to 16 kHz HFP!
- **Required Fix in Loop 2:** Switch all 4 docs to set `navigator.audioSession.type = 'playback'` by default on first tap, switching temporarily to `'play-and-record'` **only** while the user actively holds Hold-to-Ask (mic open), then restoring `'playback'` immediately on release (and test on a real iPhone in Hour 1!).

### P0-6. Stage Double-Audio Echo Trap + Unverified Android Hardware + Gradium Stream Cap
- **Where:** `03` §5 (line 230), `02` §2.3 (line 166), §3.1 (line 216).
- **Three Stage-Killers:**
  1. **Guaranteed Hall Echo (`03` L230):** `03` configures the judge's Android phone at **Media Volume = 100%** AND has the projector `/mirror` laptop **ALSO play synchronized Web Audio + Gradium TTS into the hall PA!** Network SSE jitter (`50–300 ms`) between phone and laptop will produce a garbled double-voice echo across the auditorium — AND the phone's mic during Hold-to-Ask will transcribe the PA's delayed TTS! **Fix:** Strictly ONE audio master on stage (either phone wired/Bluetooth to PA with silent visual `/mirror`, OR muted-audio/haptics-only phone with `/mirror` driving the PA!).
  2. **Unverified Team Hardware:** The entire primary haptic demo depends on a **"dedicated Android flagship with LRA motor"** (`Pixel`/`Galaxy`). Does either Florian or Marlon actually own and bring one to Berlin? If both use iPhones (or a mid-range ERM Android phone with mushy vibration), this plan breaks at Hour 0. Lock the exact physical phone model + backup BEFORE Saturday 12:00!
  3. **Gradium Concurrency Cap & Token Uncertainty:** Gradium's lower/hackathon tiers enforce tight **concurrent stream limits** (typically 2–5 simultaneous streams). Opening TTS + STT on the demo phone + `/mirror` + a backup phone risks hitting concurrent-stream rejections (`1008`) mid-demo! Additionally, `02` L216 admits `GET /api/api-keys/token` JSON shape & browser CORS behavior are unverified — budget a clean Fastify WS proxy fallback or verify in Hour 1!

### P0-7. The "Why Not SAM-2 + JPEG?" F13 Vulnerability (Self-Undermined Vector Thesis)
- **Where:** `00` L14–16, `02` §1.3, `03` §1.1 & §5.
- **The Lethal F13 Judge Question:** Look at the contradiction between your pitch and your architecture:
  - Your pitch claims: *"A raster JPEG has no semantic concept of boundaries — only F13's native vectors make Fingertip possible."*
  - Yet in your 3-minute demo, **80 seconds of core interaction run on pre-baked static vault assets**, your backend grounds regions using **Gemini Vision on a raster PNG**, and your client rasterizes the SVG into a **`512×512` pixel ID-buffer**!
  - A sharp F13 engineer will ask: *"Wait — if you rasterize it to 512×512 anyway and use Gemini Vision to find regions, couldn't you build this entire demo with Nano Banana / Flux + SAM-2 segmentation masks?"*
- **How to Bulletproof Your F13 Thesis (70% Creativity Upgrade!):** Make **true native vector properties visibly & physically undeniable on stage**:
  1. **Live Vector Geometry Dynamics (Impossible on Raster/SAM):** Animate glowing blood-flow particles marching along the exact SVG `<path>` via `getPointAtLength()`, OR **vector layer-peel / region isolation zoom** (pinch/say *"Zoom into the Aorta"* → crisp infinite-resolution vector isolation with zero pixel blur!), OR visually **vibrate/deflect vector Bézier curves** when the finger crosses a boundary or plucks a string!
  2. **Clean Text-Free Aligned `photo: true` Crossfade:** Highlight explicitly that Espresso separates `<text>` vector labels cleanly from the pixel-aligned 1024×1024 photorealistic PNG (no baked-in garbled raster text!) — **verify in Hour 1 that `"the human heart, labelled"` actually returns `generated_image.image` cleanly** (remember `photo: true` is *best-effort*!).
  3. **True 600-DPI Print Vector Swell-Paper Transform:** Show raw vector contour simplification (`#000000` `1.0 mm` strokes + crisp hatch fills + vector Braille dots) side-by-side with why edge-detecting a JPEG photo produces unusable scorched mush on a PIAF fuser.

### P0-8. Unverified `PDFKit` Anti-Scorch Hatch & Transform Flattening Complexity
- **Where:** `02` §3.4 (lines 267–281), `03` §4.1 (line 184).
- **The Trap:** `PDFKit` has **no built-in hatch patterns** (verified!), no full SVG `<g>`/`transform` renderer, and known quirks on complex elliptical SVG arcs. Computing true area in mm² of arbitrary curved `<path>` primitives, flattening nested SVG transforms, manually clipping 5 rotated hatch patterns via `doc.save().path(d).clip()`, drawing `2.0 mm` white knockout halos, AND placing non-overlapping Marburg Braille callouts is easily a **10–15 hour geometry project** by itself — yet `03` schedules it inside a **4.5-hour Saturday evening slot** alongside Gemini camera, Decision 1, Tavily, and 3 Vault assets!
- **Required Fix in Loop 2:** Simplify radically! Generate a clean **print-ready Swell SVG** (browser-native `<pattern>` hatches + `2 mm` white knockout strokes + `1.0 mm` black strokes + Marburg `<circle>` dots on Page 1 & a clean structured Braille legend table on Page 2) and convert to PDF via **ONE locked path**: either client-side **`svg2pdf.js + jsPDF`** (MIT — test `<pattern>` output in Hour 2!) OR a clean **minimal `PDFKit` vector export** (contours + orientation notch + Page-2 Marburg Braille legend — dropping complex per-path clipped polygon hatch triangulation from MVP if time-constrained, and keeping raw `/swell.svg` + browser Print-to-PDF as the zero-bug fallback!).

---

## 4. P1 — Major Research, Creativity, Scope & Architectural Gaps (High Leverage!)

### P1-1. Confirmation Bias in the Idea Scorecard & Unrealistic Feasibility Numbers
- **Where:** `00` §3, `03` §2.1.
- **Finding:** `Fingertip (Supercharged)` awards itself **9.2/10 Creativity** (+3.7 over Standard) while cutting **24–36h Feasibility by only 0.8 points (`9.0 → 8.2`)** despite tripling engineering complexity. Meanwhile, alternatives are strawmanned (e.g., no alternative was designed to hit *both* high Creativity and high Real Problem, such as a live interactive spatial circuit/anatomy lab or tactile STEM puzzle studio).
- **Action:** Recalibrate the scorecard honestly (a realistic trimmed `Fingertip: Focused 70/30 Edition` is ~`7.5` feasibility; the current bloated spec is `~4.8`!). State clearly *why* Fingertip wins **even after honest feasibility penalties**, and explicitly defend why the core Blindfold-to-X-Ray mechanic beats pure games on the 70/30 rubric.

### P1-2. Missing Direct Competitors Weakens Credibility (`iOS Explore Image`, `Vital`, `Feelif`, `Lookout`)
- **Where:** `01` §2.2 & §4.1.
- **Finding:** Any accessibility judge or iPhone-using mentor knows **Apple iOS VoiceOver "Explore Image"** already lets blind users drag a finger across a photo to hear spatial object/text descriptions for free. Educators also know **Vital** (`vital.education`) and **Feelif** (Android vibro-audio tactile tablets for blind STEM learning). Omitting all three makes the 2×2 white-space map look cherry-picked.
- **Action:** Add **Apple VoiceOver Explore Image**, **Vital**, **Feelif**, and **Google Lookout** to `01` §2.2 & §4.1, and sharpen Fingertip's true moat against them:
  - vs. **VoiceOver Explore Image:** Flat raster bounding boxes on everyday photos (no clean STEM diagram synthesis, no SDF boundary rails, no chart sonification, no swell-paper export).
  - vs. **Vital / Feelif:** Dedicated/proprietary hardware + static pre-authored curricula (cannot point camera at *any* textbook figure or generate live Tavily-grounded 2026 charts on demand!).

### P1-3. Overstated Legal (BFSG) & Statistical (APH "92%", "75–90% Visual") Claims
- **Where:** `00` L28–29, `01` L34–40, `03` L36/40/56/237–239.
- **Finding:**
  1. **APH `8%` Braille ≠ `92%` Low-Vision Visual Readers:** Fix to *"~32%–35% print/large-print visual readers (only ~8% primary Braille), with 85%–90% attending mainstream classrooms alongside sighted peers."*
  2. **BFSG / EAA Legal Accuracy:** Acknowledge the **2030 backlist transition (§ 38)** and **§ 16/§ 17 publisher exemptions**, and flip it into a **sharper B2B pitch**: *"Publishers currently invoke § 17 'disproportional burden' for complex textbook figures because manual conversion costs $5k–$6k/book. Fingertip collapses that cost to seconds."*
  3. **ISO 17351 → DIN 32976 + BANA:** Stop calling ISO 17351 (pharma packaging, `0.20 mm` height) a tactile graphics standard; cite **DIN 32976** (German tactile writing) + **BANA Guidelines for Tactile Graphics** (using Marburg Medium 2.5/6.0/10.0 mm spacing & `1.1–1.4 mm` pre-swell compensation).
  4. **Remove unsourced "75%–90% visual learning" myth** and replace homepage URLs in `01` (`aph.org`, `pubmed.ncbi.nlm.nih.gov`, `commission.europa.eu`) with exact report titles, publication years, and deep URLs/DOIs.

### P1-4. Frantic 30-Second "Superpower Blitz" (`1:30–2:00`) Dilutes Demo Impact & Leaves Tavily Under-Showcased
- **Where:** `03` §5 (line 240), `00` §8 (line 115).
- **Finding:** Trying to demonstrate **Voice STT + Tavily Renewable Energy Chart Sonification + Berlin Spree Map + DE/EN Bilingual Acoustic Guitar + String Plucking** in **30 seconds** (under 8 seconds per feature!) guarantees rushed, confusing stage theatrics. Worse, **Tavily** — one of the 5 target tracks, whose exact hackathon rubric is STILL TBD! — only gets a 7-second mention on a pre-baked chart!
- **Action:** Replace the 3-mode blitz with **TWO deeply polished beats** (max 3 total assets on stage!):
  - **Beat A (Hero):** Blindfold Challenge on **F13 Human Heart** → SDF rail + heartbeat + Gradium barge-in → **Aligned `photo: true` X-Ray Reveal** + Low-Vision Slider.
  - **Beat B (Live Tavily + Voice + Sonification):** Live **Hold-to-Ask** voice query (*"Show Germany's 2026 renewable electricity share"* or a **live judge-suggested stat!**) showing **Tavily live search results + source URLs** feeding into an audio-sonified F13 chart (with live DE ↔ EN toggle if desired) — giving Tavily a real, un-faked stage spotlight!
  - Keep Berlin Map & Guitar as **optional Q&A/booth extras**, NOT crammed into the 3-minute main pitch!

### P1-5. Overengineered Gemini 3-Model Split (`v1` + `v1beta`) & `AudioWorklet` Resampling Trap
- **Where:** `02` §3.1 (L233), §3.2 (L244–253), `03` §3 (L152).
- **Findings:**
  1. **`gemini-decision-1` (`v1beta`) adds extra latency & API surface for marginal MVP gain:** On every voice question, calling `gemini-decision-1` before `gemini-4-hydrogen` adds a serial network hop (`+150–400 ms` eating into the `900–1400 ms` voice Q&A budget!) and introduces a `v1beta` dependency. You already satisfy DeepMind's live-core-path rule cleanly with **`gemini-4-hydrogen` + `gemini-4-neon`**! Make `gemini-decision-1` a **strictly optional parallel/stretch enhancer** (or test its actual latency in Hour 1 before putting it in the serial voice critical path!).
  2. **Custom `AudioWorklet` 48 kHz → 24 kHz Resampling Is a Classic 3-Hour Trap:** `02` L233 notes Gradium STT accepts **native `pcm_48000`**. Verify in Hour 1 whether sending native 48 kHz Int16 PCM directly works cleanly across Android Chrome & iOS Safari so you avoid writing buggy DSP downsampling code!
  3. **Android Chrome `navigator.vibrate()` Haptic Arbiter Needed:** Verified: calling `navigator.vibrate()` rapidly during `pointermove` cancels running patterns and triggers Chromium IPC throttling/silent drops. Design an explicit **single-owner Haptic Arbiter** with strict priority (`edge_snap` interrupts `region_texture` and resets a `>=250 ms` cooldown; never fire on raw `pointermove` frames!).

### P1-6. Aikido SCA Bloat & Vault Base64 False-Positive Risks
- **Where:** `02` §4.1 & §5.1, `01` §3.3.
- **Findings:**
  1. **Transitive Dependency Bloat:** `pdfkit` (`fontkit`, `png-js`, `crypto-js`) + `vite-plugin-pwa` (`workbox-*`) + `dompurify` + `linkedom` pull in **hundreds of transitive npm packages** — multiplying Aikido CVE and license-flag surface!
     - You don't need `vite-plugin-pwa` for a hackathon PWA — a **15-line static `manifest.json`** + HTTPS gives full fullscreen Android Chrome PWA behavior with **zero Workbox deps**!
     - If `fast-xml-parser` (`processEntities: false`, strict 17-tag allowlist) emits a typed `SafeSvgNode` JSON AST rendered purely via React primitives, server-side `dompurify + linkedom` is redundant bloat (and `dompurify` is dual-licensed `Apache-2.0 / MPL-2.0`, which some SCA scanners flag!).
  2. **Vault Secrets False Positives:** Do **NOT** store raw base64 PNG strings inside JSON files in `apps/server/vault/` — high-entropy base64 blobs frequently trigger secret-scanner false positives and bloat Git! Store PNGs as separate binary `.png` files.
  3. **Aikido Target Clarified:** Remember the actual rule (`hackathon-context/SKILL.md` L70) — **fewest remaining security vulnerabilities**, NOT "zero MPL-2.0 transitive deps." Run `npm audit --omit=dev` and Aikido Scan #1 as early as **Saturday Hour 3–4**, right after installing core deps!

### P1-7. Missing Venue Network & Tunnel Resilience (`cloudflared` QUIC Trap)
- **Where:** `00` L81, `02` L16, `03` L162.
- **Finding:** Hackathon venue Wi-Fi networks frequently throttle/block UDP/QUIC (breaking default `cloudflared` quick tunnels!) and drop laptop Wi-Fi during presenter switches. Quick tunnels (`*.trycloudflare.com`) also change URLs on restart (breaking PWA shortcuts and mobile mic/camera permissions!).
- **Action:** Use a **persistent deployed HTTPS URL** (Fly.io / Railway — 15 minutes to set up Saturday afternoon, zero laptop-handoff risk!) OR run `cloudflared` strictly with a named tunnel + `--protocol http2` as local backup, plus test on mobile cellular hotspot!

---

## 5. P2 — Polish, Consistency & Presentation Upgrades

### P2-1. Eight Explicit Contradictions Across `00`–`03` (Must Resolve into One Single Source of Truth!)

| # | Contradiction | Location A | Location B | Required Resolution |
|---|---|---|---|---|
| **1** | **Stretch Features Inside Core Stage Script!** | `03` L168 & L240 put **DE↔EN Bilingual Guitar + Strummable Strings** in **Tier 1 MVP** & the **3-Min Stage Script**! | `03` L188–189 list BOTH **Strummable Guitar Strings** and **Live DE↔EN Flip** as **Tier 2 STRETCH GOALS (Sun 09:00 ONLY if MVP passes 5 dry runs)**! | Remove Guitar/DE-EN from the 3-min stage script OR promote cleanly and cut something else! |
| **2** | **Demo Vault Asset #6 Mismatch** | `02` L68: `hot_air_balloon` (Mystery Drawing + Photo) | `00` L59 & `03` L172: `plant_cell` (Biology Textbook Backup) | Lock one 4-asset (not 6-asset!) Vault list across all docs. |
| **3** | **SDF Edge-Rail & Dilated Stroke Math Mismatch** | `02` L105: `edgeDist <= 9 px` (~1.2 mm/side = 2.4 mm rail); open strokes `16–20 px` (~2.2–2.7 mm) | `03` L54: `14 px ≈ 3 mm` (math error for 70 mm phone!); `03` L66: `edgeDist <= 4 px ≈ 1.2 mm` (half width!) | Standardize to **physical millimeters** (`edgeRailMm = 1.5–2.0 mm`, `openStrokeMm = 3.0–4.0 mm` per Palani & Giudice!) converted dynamically from `canvas.getBoundingClientRect().width`! |
| **4** | **Dwell & Velocity Gate Thresholds** | `02` L117–118, L140: Tier-2 `150 ms`, Tier-3 `850 ms`, motion `>10 px/s` | `03` L30, L68, L80–81: Tier-2 `140 ms`, Tier-3 `900 ms`, motion `>8 px/s` | Define constants ONCE in `02` (`packages/shared/src/constants.ts`) and reference them everywhere else. |
| **5** | **Haptic Pattern Timings** | `02` L139–144: edge `20 ms`, heartbeat `[30, 75, 45]`, flow `[16, 28, 16, 28]`, solid `[42]` | `03` L66–73: edge `22 ms`, heartbeat `[28, 70, 42]`, flow `[15, 25, 15, 25]`, solid `[45]` | Single table in `02`; remove duplicated constants from `03`. |
| **6** | **Hour-1 Espresso Probe Count** | `00` L96 & `03` L206: **4 probes** | `02` L445: **5 probes** | Lock exact 4 probes (Heart+photo, Guitar DE+photo, Chart, Map). |
| **7** | **Aikido Onboarding Gate Time** | `02` L301 & L445: **Sat Hour 2 (14:00)** | `00` L99 & `03` L207: **Sat Hour 6 (18:00)** | Lock **Sat 14:00 onboarding + Sat 16:00 Scan #1** (earlier = zero surprises). |
| **8** | **Unresolved PDF Export Engine** | All 4 docs hedge: *"native `PDFKit` `doc.path()`/`doc.circle()` ... OR client-side `svg2pdf.js + jsPDF`"* | Never locks a single decision! | Commit to ONE primary engine + ONE explicitly labeled fallback after a 15-min Hour-2 spike. |

### P2-2. Eliminate ~40% Cross-Document Redundancy
- `00` should be a **1-page (<=75 line) Captain's Decision Sheet** (verdict, locked architecture, locked MVP scope, 4 gates, links to `01`/`02`/`03`) — stop copying full market tables, haptic params, and beat-by-beat demo scripts across 4 files so numbers can never drift again!
- Explicitly assign **Florian vs. Marlon** to Eng A / Eng B (or define the pairing contract) and list exact physical gear owners (Android phone model, backup phone, blindfold, printed textbook page, speaker/cable).

### P2-3. CSP vs. Vite Dev Mode & Dynamic Slider Mechanics
- Clarify in `02` §4.1 that `style-src 'self'` applies to **production Fastify serving built assets** (Vite HMR dev server injects `<style>` tags), and confirm that dynamic Low-Vision Slider opacity / neon fingertip cursor positioning use CSSOM or SVG attribute updates cleanly without raw inline `style="..."` HTML injection.

---

## 6. Specific Actionable Questions & Experiments for Loop 2 (and Hour-1 Kickoff)

Loop 2 MUST resolve these **10 concrete questions** before coding starts:

1. **Scope Pruning Decision (Captain Sign-Off):** Will we cut Tier-1 MVP down to **2 flagship modes** (**1. Heart/Textbook Diagram + Blindfold Challenge + Aligned `photo: true` X-Ray Reveal** and **2. Live Tavily-Grounded Sonified Chart**) + **Live Camera Capture** + **Swell-Paper Export**, moving Berlin Map & Playable Guitar strictly to Tier-2 post-MVP extras (and removing them from the 3-minute stage script)?
2. **True-Vector F13 Differentiator:** Which **1 visible vector-only interaction** (impossible on SAM-2 + raster PNG!) will we add to the Heart / Chart so F13 judges immediately see native vector geometry in action? *(Recommended: animated blood-flow dots tracing exact SVG `<path>` via `getPointAtLength()`, OR crisp infinite-resolution vector region isolation/zoom on voice command!)*
3. **Hardware Reality Check (Pre-Kickoff):** Which exact **Android flagship phone** (with LRA actuator) does the team physically possess for Saturday? If neither teammate has one, how do we adapt the stage tactile setup (borrow/rent an Android LRA phone vs. speaker-coupled Web Audio + tactile prop)?
4. **Hour-1 Empirical Espresso Probe (4 Real Calls):** Run `espresso_draw.py` on:
   - `"the human heart, labelled" --photo` (Verify: does `generated_image.image` actually return? Does the SVG have `<g>` groups, `<style>` classes, inline `style="..."`, `<use>`, or flat `<path>`s? What is the actual p50 latency?)
   - `"an acoustic guitar" --labels --language de --photo`
   - `"line chart of Germany renewable electricity share: ..."` (Verify path structure & size)
   - `"map of Berlin with Brandenburg Gate, Alexanderplatz and Tempelhofer Feld marked"` (Verify file size & path count — confirm we NEVER pass raw 1 MB SVG to Gemini!)
5. **Hour-1 SVG Grounding Design Validation:** Based on Probe #1's actual DOM, lock the exact grounding mechanism:
   - If Espresso emits clean `<g>` / leader-lines → deterministic clusterer + `gemini-4-neon` over a **<15 KB cluster summary** (or numbered Set-of-Mark preview).
   - Explicitly test how `idBuffer` preserves painter's z-order and handles `<circle>`/`<rect>`/`<polygon>` + nested transforms + background rects.
6. **Hour-1 Gradium Protocol & Concurrency Verification:**
   - Test `GET /api/api-keys/token` live: confirm exact JSON field name, TTL, CORS, and direct browser `wss://api.gradium.ai/api/speech/{tts|asr}?token=...` connection.
   - Check hackathon account **concurrent stream limit** and confirm native `pcm_48000` STT input works without custom `AudioWorklet` downsampling.
   - Lock the **single-audio-master stage routing** so phone + `/mirror` NEVER double-play audio!
7. **Hour-1 iOS + Android Audio/Haptic Verification:**
   - Test `navigator.audioSession.type = 'playback'` (NOT `'play-and-record'`) on an actual iPhone with the physical silent switch ON — verify audio plays loudly through the bottom speaker, then verify transitioning to `'play-and-record'` during Hold-to-Ask and back to `'playback'`.
   - Test Android Chrome `navigator.vibrate()` haptic arbiter under continuous 60 Hz finger dragging to confirm zero IPC throttling/dropping.
8. **Hour-0 Tavily Kickoff Rubric Check:** Ask Tavily's Berlin sponsor rep at kickoff for exact "Best Use of Tavily" judging criteria (e.g., do they reward `search`, `extract`, `crawl`, or visible cited live grounding?) and decide whether Tavily gets a dedicated 25-second live stage beat.
9. **Hour-2 Swell-Paper PDF Decision Spike (15 Min):** Run a quick prototype comparing client-side **`svg2pdf.js + jsPDF`** (testing `<pattern>` anti-scorch fills + Marburg `<circle>` dots) vs. stripped-down **`PDFKit`** (checking `npm audit` & transitive dep count for Aikido SCA!) and lock ONE canonical engine.
10. **TalkBack / VoiceOver Honesty & Fallback Spec:** Define the exact TalkBack/VoiceOver-compatible accessible region list inside `App.tsx` + crisp honest messaging for "Direct Tactile Explore Mode," and update `01`/`02`/`03` Q&A prep so no judge can catch the team claiming `role="application"` enables mobile raw touch pass-through.

---

### Bottom Line for Team Ship Happens
You have a **genuinely compelling winning concept**: the Blindfold-to-Aligned-`photo: true` X-Ray Reveal on F13 native vectors fused with Gradium <5 ms barge-in, Gemini 4 multimodal camera-to-vector compilation, and a physical Marburg/DIN-32976 swell-paper bridge hits the emotional heart AND the 70/30 F13 rubric harder than almost any hackathon pitch I've seen. **Don't sabotage a 95/100 idea by trying to build a 4-tab, 16-subsystem monster in 36 hours.** Cut the bloat, fix the 8 P0 engineering/platform/evidence traps above in Loop 2, and spend Sunday polishing the feel until judges literally fight to put on the blindfold.
