# Fingertip — Masterpiece README Guidelines & Authoring Playbook

> **Purpose of this file:** A complete, actionable engineering guide for humans and coding agents in this repository on how to craft our final, jury-stopping [`README.md`](./README.md) before the **Big Berlin Hackathon 2026 submission deadline (Sunday, 29 Nov 2026, 14:00 CET)**.
>
> Every structural pattern, visual rule, accessibility constraint, and copywriting standard below is distilled from high-converting open-source flagship repositories and tuned specifically for our target track (**F13 — 70% Creativity / 30% Real Problem**), our core partner stack, and the required repository deliverables in [`HACKATHON.md`](./HACKATHON.md).

---

## 1. Core Philosophy: Designing for Fatigued Hackathon Judges

At a 350+ builder hackathon, judges spend **2 to 3 minutes** per repository across dozens of submissions. Great technical READMEs win **without** flashy gimmicks, rainbow badge walls, or vague AI buzzwords. They convert skeptical engineers through **five non-negotiable disciplines**:

1. **Instant Visual Authority Above the Fold:** Show unmistakable product proof *before* the very first `##` heading — never bury the payoff under 40 lines of prose.
2. **Three Zoom Levels of Scannability:** Reward every reading depth without forcing anyone through walls of bullets:
   - **5-second scan:** Centered hero + full-width visual proof + 4-column value strip.
   - **45-second scan:** 3-step live demo storyboard + illustrated side-by-side proof + real output gallery.
   - **2-minute technical deep dive:** Trust-boundary architecture diagram + partner constraint matrix + security table + reproducible setup commands.
3. **Zero Core Information Hidden in Collapsibles:** Reserve `<details>` strictly for secondary reference tables (such as `.env.example` variable lists or optional post-hackathon extensions). Never hide features, demo steps, or partner integrations inside collapsed toggles.
4. **Empirical Proof Over Adjectives:** Replace words like *"blazing fast"*, *"seamless"*, or *"revolutionary"* with concrete measurements, real generated artifacts, and inspectable files (e.g., actual latency figures once measured, real sanitized `.svg` outputs committed in-repo, exact Aikido scan counts).
5. **Radical Engineering Honesty:** Clearly distinguish what works live today from future roadmap items. Judges immediately cross-check README claims against `src/` — one fabricated command or fake live link destroys credibility across the entire submission.

### The Judge Scanning Model

| Time Window | What Judges Verify | Judging Lenses Fired | Failure Modes to Eliminate |
| --- | --- | --- | --- |
| **0–10 s** *(Hook Gate)* | What Fingertip does, who it helps, unmistakable visual proof above the fold, and instant F13 track fit. | Main Track + **F13 Track** | Walls of text before any visual; rainbow badge clutter; light-only images invisible on GitHub Dark Mode (`#0d1117`). |
| **10–45 s** *(Differentiator Gate)* | Why native vector graphics are *structurally required* (impossible with JPEG/PNG raster models), why every partner API earns its place, and what the unforgettable live demo moment is. | **F13** + **Gemini** + **Gradium** + **Tavily** | "Sponsor soup" logo dumps; generic one-liners; burying the blindfolded demo mid-page; failing to name exact models/APIs used. |
| **45–120 s** *(Engineering & Trust Gate)* | Real architecture & security boundary, exact API/framework docs, reproducible local setup, zero leaked keys, and real-world impact beyond a weekend gimmick. | **Aikido Security** + Senior Technical Judges | Vaporware commands that fail; unverified benchmarks; missing Aikido scan proof; inaccessible markup on an accessibility project. |

---

## 2. The 12-Slot Final `README.md` Blueprint

Aim for **260–360 lines** total — dense, crisp, and visual. Push verbose troubleshooting or deep reference notes out to separate `docs/` files rather than bloating `README.md`.

| Slot | Section | Goal & `HACKATHON.md` Alignment |
| :---: | --- | --- |
| **01** | **Centered Hero Stack** | `128×128` icon → centered `<h1>Fingertip</h1>` → bold two-beat tagline → 2-row harmonized `flat-square` badges → 1 primary `for-the-badge` CTA (2-minute demo video / live app) → `·`-separated jump-nav bar. |
| **02** | **Hero Visual Proof** *(before first `##`)* | Bare GitHub-native MP4 demo video (`12–25 s` of fingertip tracing + voice readout) OR full-width dark/light `<picture>` hero showcase + `<sub>` caption. |
| **03** | **4-Column Value Strip** | Instant 5-second overview of the 4 core pillars: **Instant Semantic SVG**, **Contour & Texture Haptics**, **Fingertip-Synced Voice**, **Swell-Paper Print Export**. |
| **04** | **The 30-Second Blindfolded Demo** | Elevated right under the hero as a 3-column storyboard (`01 · Capture or Ask` → `02 · Trace Blindfolded` → `03 · Feel & Hear in Sync`) with `<kbd>` gesture cues and optional 3-frame real tester strip. |
| **05** | **Why Native Vector Graphics Are Essential** | **F13 Track centerpiece (70% Creativity / 30% Problem):** Side-by-side Raster PNG/JPEG vs. Native Semantic SVG visual + 4-row technical proof table covering hit-testing, 55-language `<text>` labels, all 4 modalities + reference-image-to-SVG + `photo: true` alignment, and printability. |
| **06** | **Generated by Fingertip (2×2 Output Gallery)** | Self-proving bento gallery of **4 real sanitized SVGs** produced by our running app (e.g., *Human Heart*, *55-Language Drawing*, *Berlin Landmarks Map*, *Tavily-Grounded Chart*), each linking directly to the raw `.svg` file in `docs/examples/` so judges can inspect actual `<path>` and `<text>` markup. |
| **07** | **Architecture & Data Flow** | Clean Mermaid `flowchart LR` with an explicit **`Server-Side Security Boundary (API Proxy + SVG Allowlist Sanitizer)`** subgraph and zero crossed connector lines. |
| **08** | **Partner Technologies & APIs** | Satisfies the **minimum 4 partner technologies** rule and **full API/framework documentation** requirement. Frame every implemented partner by the exact *engineering constraint* it solves, naming exact models/endpoints (`F13 Espresso`, exact `Gemini` model IDs in the live core path, `Gradium` realtime STT/TTS + Semantic VAD, `Tavily`, `Aikido Security`, plus `Vonage`/`ClickHouse` *only if implemented*). |
| **09** | **From Phone Screen to Physical Tactile Paper** | Real-world viability proof for schools & universities: before/after Swell-Paper visual + concise specs (BANA simplification, pure `#000000` carbon ink for **PIAF** / **ZyFuse** heaters, distinct tactile hatching patterns, A4 / US Letter). |
| **10** | **Security & Privacy by Design (Aikido)** | 4-row `Threat → Fingertip Control → Aikido / Verification Layer` matrix, links to [`SECURITY.md`](./SECURITY.md) and [`CONTRIBUTING.md`](./CONTRIBUTING.md), plus our **final Aikido Security Report screenshot** for the *Most Secure Build* challenge. |
| **11** | **Status, Local Setup & Environment** | Honest `> [!IMPORTANT]` status block + `✅ / 🚧 / ⬜` capability table, exact verified install & run commands (never untested placeholders!), and a collapsible `<details>` table documenting `.env.example`. |
| **12** | **Team, License & Centered Colophon** | Team Ship Happens (`@flo-kohl` Captain, `@marlonka`), Big Berlin Hackathon 2026 credit, [`MIT License`](./LICENSE), and a minimal centered `28px` dark/light emblem sign-off. |

---

## 3. Above-the-Fold Hero Engineering

### Layout Rules
- **Avoid double-brand stutter:** Open directly with the centered `128×128` icon followed by `<h1 align="center">Fingertip</h1>`. Only place a parent organization wordmark above an app icon if the repo is one child app inside a larger multi-app suite.
- **Two-beat tagline rhythm:**
  1. **Beat 1 (Bold outcome):** `Feel diagrams, images, and maps with your fingertips.`
  2. **Beat 2 (Concrete scope + track thesis):** *"Visualize anything — even when you can't see it."* Name the real artifacts and audience (tactile vector graphics, haptic textures, fingertip-anchored realtime voice, blind and visually impaired learners).
- **Harmonized two-row `flat-square` badge system (never rainbow walls):**
  - Lock to **1 primary brand accent** (`#2563eb` cobalt), **1 contrast-verified secondary accent** (`#b45309` amber-700 — passes WCAG AA at **5.02:1**, whereas `#d97706` fails at 3.19:1), and **calm neutral `#555555`** pills.
  - **Row 1 (Identity & Track):** Event, Track, Status, License.
  - **Row 2 (Dedicated Trust & Stack Strip):** Security / Aikido badge linking to `./SECURITY.md` + Core Stack summary linking to the Partner table.
  - **Primary CTA Button:** Reserve `style=for-the-badge` (`height="38"` or `height="40"`) for **one** high-contrast CTA (e.g., *Watch the 2-Minute Demo* or *Try Fingertip Live*).
- **Middle-dot (`·`) jump-nav bar:** Place 6–8 anchor links centered directly above the hero visual so judges can jump straight to *Demo*, *Why Native SVG*, *Architecture*, *Partner Stack*, *Security*, or *Setup*.

> **Brand Note:** While the generic GitHub README template below shows a cobalt/amber palette example, Fingertip's shipped visual identity follows **1:1 F13 Brand CI** (`docs/f13-brand-ci-presentation.md`, `docs/f13-website-design.md`, `docs/f13-brand-voice.md`): pure `#FFFFFF` light paper (`f13-signature`), `#000000` ink, `<= 5%` `#FFCF22` Signal Yellow, zero emojis, zero exclamation marks, and the shipped **H5** Fingertip mark (`apps/web/public/favicon.svg`, `FingertipMark`).

### Copy-Pasteable Hero Template

```html
<p align="center">
  <img src="docs/brand/fingertip-icon.svg" width="128" height="128" alt="Fingertip app icon: geometric tactile fingerprint ridges morphing into an SVG Bezier curve with control handles and a warm-amber touch-point ripple on a cobalt tile">
</p>

<h1 align="center">Fingertip</h1>

<p align="center">
  <b>Feel diagrams, images, and maps with your fingertips.</b><br>
  <i>"Visualize anything — even when you can't see it."</i> Interactive tactile vector graphics, distinct haptic textures, and fingertip-anchored realtime voice for blind and visually impaired learners.<br>
  <i>Built by Team Ship Happens for the Big Berlin Hackathon 2026 — F13 Track Challenge.</i>
</p>

<p align="center">
  <img alt="Big Berlin Hack 2026" src="https://img.shields.io/badge/Big%20Berlin%20Hack-2026-2563eb?style=flat-square">
  <img alt="F13 Track — Visualize Anything" src="https://img.shields.io/badge/F13%20Track-Visualize%20Anything-b45309?style=flat-square">
  <img alt="Status: Hackathon Build" src="https://img.shields.io/badge/Status-Hackathon%20Build-555555?style=flat-square">
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-555555?style=flat-square"></a>
  <br>
  <a href="./SECURITY.md"><img alt="Security: Audited with Aikido" src="https://img.shields.io/badge/Security-Aikido%20Audited-2563eb?style=flat-square"></a>
  <a href="#partner-technologies--apis"><img alt="Core Stack: F13, Gradium, Gemini, Tavily" src="https://img.shields.io/badge/Core%20Stack-F13%20%C2%B7%20Gradium%20%C2%B7%20Gemini%20%C2%B7%20Tavily-555555?style=flat-square"></a>
</p>

<p align="center">
  <a href="REPLACE_WITH_2MIN_DEMO_VIDEO_OR_LIVE_URL"><img alt="Watch the 2-minute Fingertip demo video" src="https://img.shields.io/badge/Watch%20the%202--Minute%20Demo-2563eb?style=for-the-badge" height="38"></a>
</p>

<p align="center">
  <a href="#the-30-second-blindfolded-demo">Blindfolded Demo</a> ·
  <a href="#why-native-vector-graphics-are-essential">Why Native SVG</a> ·
  <a href="#generated-by-fingertip">Real SVG Outputs</a> ·
  <a href="#architecture--data-flow">Architecture</a> ·
  <a href="#partner-technologies--apis">Partner Stack</a> ·
  <a href="#from-phone-screen-to-physical-tactile-paper">Swell-Paper</a> ·
  <a href="#security--privacy-by-design">Security</a> ·
  <a href="#local-setup">Setup</a>
</p>
```

> [!TIP]
> **Shields.io escaping:** Always double literal hyphens (`--`) inside badge labels (e.g., `2--Minute`, `Aikido--Ready`), encode spaces as `%20`, and encode middle dots `·` as `%C2%B7`. Always verify every badge URL returns `HTTP 200`.

---

## 4. Visual Media, Video & Theme Engineering

### A. Native GitHub Hero Video (Inline HTML5 Player)
GitHub strips raw `<video>` tags in Markdown, **but** renders a native inline HTML5 video player when you embed a bare `user-attachments` URL:

1. Record a tight **12–25 second H.264 MP4** (`720p` or `1080p`, `<10 MB`, silent-safe with visible on-screen voice captions) showing a real fingertip tracing a generated heart SVG → visible contour highlight / touch ripple → live Gradium readout.
2. Drag-and-drop the `.mp4` into any scratch GitHub Issue comment on this repo to mint `https://github.com/user-attachments/assets/<uuid>` (you do not even need to submit the comment once the upload finishes, though keeping a media-tracking issue avoids garbage collection).
3. Paste the **bare URL on its own line surrounded by blank lines** directly below the hero jump-nav, followed by a centered link to the full **2-minute Loom/YouTube hackathon submission video**:

```markdown
https://github.com/user-attachments/assets/<uuid>

<p align="center">
  <a href="REPLACE_WITH_FULL_2MIN_DEMO_URL"><b>Watch the full 2-minute walkthrough with audio</b></a>
</p>
```

### B. Animated Feature Loops Inside Tables
For short UI loops (e.g., *Camera Capture → Live SVG Redraw* or *1-Click Swell-Paper Export*), prefer **animated WebP** (`~800 px` wide, `<4 MB` — sharper and ~40% smaller than GIF) or compact GIFs wrapped in clickable thumbnails:

```html
<a href="docs/images/camera-to-svg.webp">
  <img src="docs/images/camera-to-svg.webp" width="260" alt="Animated capture: pointing a phone camera at a printed diagram triggers Gemini analysis and renders a labeled interactive SVG on screen">
</a>
```

### C. In-Repo Static Assets & Screenshot Standards
- **Commit all static visuals locally** under `docs/brand/`, `docs/images/`, and `docs/examples/` so READMEs never suffer dead external image hosts.
- **Standardized framing:** Capture desktop/landscape screenshots at **8:5 (`1200×750` or `1600×1000`)**, strip EXIF metadata, optimize to **JPEG/WebP `<150 KB`** (use PNG/SVG for crisp vector/UI diagrams), and avoid messy OS window chrome.
- **Iconic subject matter only:** Always showcase rich, meaningful subjects (*Human Heart anatomy*, *Berlin Landmarks tactile map*, *live science diagrams*) rather than dummy boxes or placeholder text.
- **Provenance:** If any public-domain reference photos or diagrams appear inside screenshots, log their source and license in `docs/images/SOURCES.md`.

### D. Dual-Theme `<picture>` Contract (GitHub Dark + Light)
Never ship transparent SVGs with dark-only strokes (`#000000` disappears on GitHub Dark `#0d1117`). Always ship explicit `-dark.svg` and `-light.svg` pairs using **both** `<source>` media queries (required so GitHub's manual theme switcher reliably overrides OS preferences):

```html
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/example-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/example-light.svg">
    <img src="docs/images/example-light.svg" width="100%" alt="Detailed spatial description of what the diagram depicts...">
  </picture>
  <br>
  <sub><b>Short bold title.</b> One concise sentence explaining what the reader is looking at and why it matters.</sub>
</p>
```

**Calibrated Palette Tokens:**
- **Dark theme (`#0d1117` GitHub canvas):** Surface `#111318` / `#161b22`, border `#2b313a`, primary ink `#f2f1ee` (warm archival off-white — easier on the eyes than harsh `#ffffff`), secondary ink `#9ca3af`, cobalt `#60a5fa`, amber `#f59e0b`, emerald `#34d399`.
- **Light theme (`#ffffff` GitHub canvas):** Surface `#faf9f7` / `#f2f1ee`, border `#d8d5ce`, primary ink `#101014`, secondary ink `#4b5563`, cobalt `#2563eb`, amber `#b45309`, emerald `#059669`.

### E. Optional Bonus: `1200×630` GitHub Social Preview Card
Before submission, upload a custom `1200×630` PNG social preview card in **GitHub → Repo Settings → Social preview**: obsidian `#111217` base, 8 px cobalt `#2563eb` top accent bar, Fingertip icon + title on the left, framed hero diagram/screenshot on the right. Every time a judge pastes our GitHub link into Discord or Slack, it renders like a flagship release.

---

## 5. Reusable GitHub-Safe Layout Primitives

Pure HTML layout tables give magazine-grade rhythm inside GitHub Flavored Markdown when used cleanly (never put raw Markdown syntax inside HTML `<td>` cells — use `<b>`, `<i>`, `<code>`, `<kbd>`, `<a>`, `<br>`, and `<sub>`):

### 1. 4-Column Value-Prop Strip (Directly Under Hero)
Use `<p><b>` (not `<h3>`) if placed above the first `##` heading so the document maintains strict `H1 → H2 → H3` accessibility order:

```html
<table>
  <tr>
    <td width="25%" valign="top">
      <p><b>⚡ Instant Semantic SVG</b></p>
      F13 Espresso redraws camera figures or spoken prompts as clean, labeled vector regions in seconds.
    </td>
    <td width="25%" valign="top">
      <p><b>📳 Contour &amp; Texture Haptics</b></p>
      Crisp boundary vibrations fire on vector paths while distinct region textures build a mental map by touch.
    </td>
    <td width="25%" valign="top">
      <p><b>🎙️ Fingertip-Synced Voice</b></p>
      Gradium streaming TTS names what sits under your finger while listening for hands-free follow-ups.
    </td>
    <td width="25%" valign="top">
      <p><b>🖨️ Swell-Paper Print Export</b></p>
      The exact same sanitized vectors export to pure <code>#000000</code> sheets for PIAF and ZyFuse printers.
    </td>
  </tr>
</table>
```

### 2. 3-Column Storyboard Row (Blindfolded Demo Beat)
Use numbered eyebrows (`01 ·`, `02 ·`, `03 ·`) and `<kbd>` gesture tags to make the physical interaction tangible:

```html
<table>
  <tr>
    <td width="33%" valign="top">
      <h3>01 · Capture or Ask</h3>
      Point the camera at a diagram or <kbd>Ask Aloud</kbd>: <i>"Show me the human heart."</i>
    </td>
    <td width="33%" valign="top">
      <h3>02 · Trace Blindfolded</h3>
      Put on a blindfold and <kbd>Glide</kbd> across the glass — vector paths trigger crisp edge ticks and chamber textures.
    </td>
    <td width="33%" valign="top">
      <h3>03 · Feel &amp; Hear in Sync</h3>
      Cross into the aorta and hear live narration immediately; <kbd>Double-Tap</kbd> or ask follow-up questions hands-free.
    </td>
  </tr>
</table>
```

### 3. Mixed Bento Output Gallery (`50%` Pairs + `colspan="2"` Hero Row)
Ideal for **"Generated by Fingertip"** — combine 2-column output comparisons with full-width showcase rows, and make every visual clickable to inspect the real raw `.svg`:

```html
<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/examples/human-heart.svg"><img src="docs/examples/human-heart.svg" width="100%" alt="Generated native SVG: labeled human heart anatomy diagram"></a>
      <p align="center"><sub><b>Textbook Diagram.</b> Human heart — <a href="docs/examples/human-heart.svg">inspect raw SVG paths</a>.</sub></p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/examples/berlin-map.svg"><img src="docs/examples/berlin-map.svg" width="100%" alt="Generated native SVG: simplified Berlin landmarks tactile map"></a>
      <p align="center"><sub><b>Tactile Map.</b> Berlin landmarks — <a href="docs/examples/berlin-map.svg">inspect raw SVG paths</a>.</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <a href="docs/examples/swell-sheet.svg"><img src="docs/examples/swell-sheet.svg" width="100%" alt="Converted pure-black A4 swell-paper tactile sheet ready for thermal printing"></a>
      <p align="center"><sub><b>Swell-Paper Export.</b> Pure <code>#000000</code> raised-line print sheet exported from the same vector scene.</sub></p>
    </td>
  </tr>
</table>
```

### 4. Aspect-Matched Asymmetric Split (`34% / 66%`)
When pairing a **portrait phone UI screenshot** next to a **landscape diagram, SVG inspector, or Swell-Paper sheet**, avoid squishing either image by splitting columns `width="34%"` and `width="66%"` instead of `50% / 50%`.

### 5. Compact `·`-Delimited Spec Grid (Anti-Bullet-Wall)
If listing 20+ supported features, gestures, or API capabilities, group them into a 3-column HTML table (`width="33%" valign="top"`) with middle-dot (`·`) inline lists rather than a 60-line vertical bullet list.

---

## 6. Copywriting Voice, Technical Proof & Partner Discipline

### Tone & Voice
- **Engineer-to-engineer, terse, concrete:** Lead with what the system *does* and *why*, not marketing fluff.
- **Benefit-driven headings:** Prefer *"Why Native Vector Graphics Are Essential"* or *"From Phone Screen to Physical Tactile Paper"* over generic *"Overview"* or *"Misc Features"*.
- **Numbers over adjectives:** Quote real measured figures when available (e.g., actual sanitizer pass rate, exact SVG region counts, measured round-trip times). When quoting a partner's published spec rather than our own telemetry (such as Gradium's published P50 time-to-first-audio), **label it explicitly as published API spec**.

### Zero Sponsor Soup (Fulfilling `HACKATHON.md`)
Our final README must document **every API, model, framework, and partner tool** clearly so judges for both the Main Track and Side Challenges can verify our integration in seconds:

- **F13 (Espresso):** Explain the *structural* impossibility of building tactile contour haptics on raster JPEG/PNGs, and document how we call Espresso (stateless server-side generation via `ESPRESSO_BASE_URL` across drawings — from words or a base64 `image_url` reference image `PNG`/`JPEG`/`WebP` `<= 5 MB` within the `8 MB` body cap — textbook diagrams, charts, and maps; 55-language labels; optional `photo: true` reference alignment; `max_retries=0` / `429 Retry-After` respect).
- **Google DeepMind (Gemini):** Name the **exact Gemini model ID(s)** running in the live core path (camera figure interpretation, tactile prompt synthesis, region-by-region Q&A) and highlight our clean commit history and zero exposed keys.
- **Gradium:** Document the live bidirectional voice pipeline (streaming WebSocket TTS keeping narration synced to fingertip coordinates + streaming STT with Semantic VAD for hands-free follow-ups).
- **Tavily:** Show where live web search grounds current facts, landmarks, and educational accuracy *before* SVG generation and narration.
- **Aikido Security:** Document our 4-layer threat/control matrix, link [`SECURITY.md`](./SECURITY.md), and embed our **final Aikido Security Report screenshot** showing remaining vulnerability counts.
- **Conditional Partners (`Vonage` 2FA / `ClickHouse`):** Promote into the main Partner table **only if implemented and working in code** before submission; otherwise keep them out of core claims (or clearly labeled as optional post-hackathon hooks in a collapsed `<details>`).

### Radical Honesty Status Block
Keep an explicit `> [!IMPORTANT]` summary + compact status table (`✅` Working · `🚧` Partial · `⬜` Planned) synced with the real repo at every stage, updating every completed module to `✅` right before submission:

```markdown
> [!IMPORTANT]
> **Project Status:** Built during the Big Berlin Hackathon (Nov 28–29, 2026). Every checked module below is runnable from this repository; planned items remain clearly marked.
```

---

## 7. Accessibility Gold Standard (Mandatory for Fingertip)

A repository for a **blind and visually impaired accessibility product** will rightly be judged on whether its own documentation practices accessibility:

1. **Rich Spatial `alt` Text:** Every informative screenshot, SVG diagram, and animation must carry a vivid, descriptive `alt` attribute describing the actual layout and content (20–40+ words for complex visuals). Purely decorative tiny icons use `alt=""`.
2. **Zero ASCII-Art or Box-Drawing Diagrams:** Screen readers announce Unicode box-drawing characters (`─┐│┤`) as unreadable gibberish. Always use **Mermaid** diagrams or **accessible SVGs** with `role="img"`, `aria-labelledby="svg-title svg-desc"`, `<title id="svg-title">`, and `<desc id="svg-desc">`.
3. **Strict Heading Hierarchy:** Never skip heading levels (`H1 → H2 → H3` only; never jump `H1 → H3` inside intro tables).
4. **Descriptive Link Labels:** Write `[Security Policy (SECURITY.md)](./SECURITY.md)` — never `[click here](./SECURITY.md)`.
5. **WCAG 2.1 AA Contrast (≥ 4.5:1 text, ≥ 3:1 controls/badges):** Verify every badge color and SVG text/background pair on **both** `#ffffff` (GitHub Light) and `#0d1117` (GitHub Dark). Avoid low-contrast yellow/orange fills with white text (use `#b45309` instead of `#d97706`).
6. **Readable SVG Typography at GitHub Column Width (~830 px):** Keep `1200 px`-wide SVG micro-labels at ≥ `10–11 px` SVG units so they remain legible when GitHub scales images down to desktop and mobile widths.

---

## 8. Security & Aikido Compliance Rules for Docs & SVGs

Our README and visual assets are scanned alongside source code:

1. **Zero Realistic Secret Patterns in Docs:** Never place realistic API key prefixes (`sk-`, `AIza`, `tvly-`, `AKIA`, `ghp_`, `Bearer ...`) or private internal service URLs in `README.md`, code snippets, comments, or SVG metadata. Use strictly inert placeholders matching [`.env.example`](./.env.example) (`replace_with_your_...`).
2. **100% Self-Contained, XSS-Safe SVGs:** Every `.svg` committed to `docs/` must practice our own [`SECURITY.md`](./SECURITY.md) sanitization contract:
   - **Forbidden:** `<script>`, `<foreignObject>`, inline event handlers (`on*`), `javascript:` URIs, `data:text/html`, CSS `@import`, and external `http://`/`https://` URLs (except the standard `xmlns="http://www.w3.org/2000/svg"` namespace).
   - **Fonts:** System font stacks only (`-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif` and `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`) so GitHub's image proxy renders identical metrics everywhere.
3. **Clean Mermaid Trust-Boundary Layout:** In the architecture `flowchart LR`, group `Backend API Proxy` and `SVG Allowlist Sanitizer` inside an explicit `subgraph SEC["Server-Side Security Boundary (Zero Client Secrets)"]` and place `PROXY --> F13 --> SAN` cleanly at the top edge so connector lines never pierce across sibling partner boxes.
4. **GFM `<details>` Formatting:** Always leave a blank line immediately after `</summary>` and before `</details>` so Markdown tables and lists inside collapsible blocks parse properly on GitHub.

---

## 9. Sunday Finalization Checklist (Before 14:00 CET)

Run this exact sequence during the final 30 minutes before submitting to turn [`README.md`](./README.md) into our finished masterpiece:

### Content & Media Assembly
- [ ] **Record & Embed Hero Clip (12–25 s MP4):** Drag into a scratch GitHub issue to mint `https://github.com/user-attachments/assets/<uuid>` and place the bare URL above the fold.
- [ ] **Link Full 2-Minute Demo Video:** Update the single `for-the-badge` CTA button with our final Loom / YouTube walkthrough URL (required by `HACKATHON.md`).
- [ ] **Commit 4 Real Sanitized F13 Outputs (`docs/examples/`):** Populate the *"Generated by Fingertip"* 2×2 bento gallery with real outputs produced by our live app (anatomy diagram, 55-language drawing, Berlin map, Tavily-grounded chart) linking to the raw `.svg` files.
- [ ] **Add Blindfolded Demo Proof:** Drop in a 3-frame horizontal tester photo strip (or capture it inside the hero clip).
- [ ] **Embed Aikido Security Report Screenshot:** Add our final Aikido scan screenshot inside `## Security & Privacy by Design` (and attach it to the hackathon submission form for the Aikido side challenge).
- [ ] **Document Exact Models, Frameworks & APIs:** List the exact Gemini model ID(s), Espresso mode/parameters, Gradium endpoints, Tavily workflow, frontend/backend stack, and any completed optional integrations (`Vonage` / `ClickHouse`).
- [ ] **Verify Setup Commands End-to-End:** Test every single command in `## Local Setup` from a clean clone (clone → `cp .env.example .env` → install → run → demo URL).
- [ ] **Flip Status Badges & Table:** Update `Status` badge and `## Sprint Status & Roadmap` rows to match final reality cleanly.
- [ ] **Upload `1200×630` Social Preview:** Set in GitHub Repo Settings → Social preview.

### Automated Pre-Commit Verification Gate
Before pushing the final `README.md`, run these checks:
- [ ] **File & Asset Integrity:** Every relative path (`./SECURITY.md`, `./CONTRIBUTING.md`, `./LICENSE`, `./.env.example`, `docs/...`) exists on disk.
- [ ] **GitHub Anchor Slugs:** Every internal `#anchor` matches GitHub's exact slugger (`&` and `—` collapse to `--`, e.g., `## Architecture & Data Flow` → `#architecture--data-flow`).
- [ ] **Live Badges:** Every `img.shields.io` URL returns `HTTP 200` and meets WCAG AA ≥ 4.5:1 contrast.
- [ ] **SVG Safety & Accessibility:** Every committed `.svg` parses as valid XML, contains `viewBox`, `role="img"`, `aria-labelledby`, `<title>`, and `<desc>`, and has zero forbidden tags or external URLs.
- [ ] **Secret Hygiene:** Zero matches for real key prefixes (`sk-`, `AIza`, `tvly-`, `AKIA`, `ghp_`) or private endpoints anywhere in Markdown or SVGs.
- [ ] **Dual-Theme Visual Check:** Preview the rendered `README.md` on GitHub in **both Dark Mode and Light Mode** (and on mobile width) to verify zero invisible text, zero clipped labels, and clean Mermaid routing.
