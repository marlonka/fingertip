# App AI-Slop Detection & "What NOT To Do" Guide

Use this reference during **Phase 0 deterministic scans**, **Specialist 1 (Code/React Slop)**, **Specialist 3 (UI/UX/Copy/Impostor Slop)**, and **Phase 3 Fix & Simplify execution**.

LLMs default to statistically average "vibe-coded SaaS" patterns: walls of explanatory text, boxed card grids, glowing gradients, decorative pills, hype adjectives, and fake controls. On **Fingertip**, UI slop is doubly destructive—it violates F13 Swiss restraint AND creates **audio clutter** for blind screen-reader and Gradium voice users.

---

## 1. Text & Copy Bloat ("Putting Too Much Text on the App") — Primary Defect

LLMs are text generators first and instinctively fill whitespace with prose. **An interactive tool is an instrument, not an essay or marketing brochure.**

### Hard Surface Word Budgets (Flag Violations as `P1` or `P2`)

| App Surface | Hard Budget | Instant AI-Slop Violations (DELETE or CUT) |
| --- | --- | --- |
| **Primary `/` Explore Screen (`77e4429` Always-On Voice Lock)** | Slim `44px` header (`H5` mark + `Menu` with `Always-on microphone: On/Off`), `>88%` (~95%) full-viewport simplified tactile canvas (`textCount === 0`, `fillHeight`, `showControls={false}`), and razor-thin `4px` always-on voice status hairline (`data-voice-agent-indicator="true"`, `<= 8px`, zero bottom speech button). **0** bottom Voice Agent bar, **0** 4-tab bottom dock, **0** `#222222` narration strip, **0** depth radiogroup/photo slider/Region list/inline prompt bar on `/`. | Re-introducing a bottom speech button, chrome, control strips, region accordions, or intro paragraphs onto `/` instead of keeping secondary tools inside the `Menu` drawer. |
| **Secondary Workspace Screens (`Lens`, `Maps`, `Commons`)** | Open directly into live canvas/controls. **0 intro paragraphs**, **0 marketing subtitles**, **0 helper blurbs** under obvious buttons/inputs. | Multi-sentence descriptions above the canvas (*"Welcome to Explore! Here you can describe any diagram and our AI will..."*); explanatory captions repeating what a button label already says. |
| **Menu Navigation Links** | Crisp 1–2 word labels (`Explore`, `Lens`, `Maps`, `Commons`, `Stage`, `Tactile postcard`, `Download APK`). | Two-line nav items with subtitles or tiny micro-descriptions. |
| **Buttons & CTAs** | **`<= 2 words`**, sentence case, imperative (`Visualize`, `Capture`, `Export`, `Retry`, `Menu`) plus drawer toggle `Always-on microphone: On/Off`. **Max 1 `#FFCF22` cell per view.** | Wordy CTAs (*"Generate Tactile Diagram Now →"*), cute verbs (*"Let's go!"*), or clusters of 3+ competing bordered buttons. |
| **Empty Canvas / Empty List** | **`<= 15 words` total** (`Canvas ready.` + 1 crisp imperative line). | 3-sentence onboarding essays, bulleted "How it works" tutorials, or decorative empty-state cards. |
| **Error Messages** | **`<= 18 words` total**, strict 2-beat **`Fact. Action.`** | Apologetic/chatty prose (*"Oops! Something went wrong while trying to process your request. Please try again later!"*). |
| **Safety / Mode Notice (`Maps` / `Lens`)** | **1 calm sentence (`<= 18 words`)**. | Multi-sentence legal disclaimers, warning callout boxes with icons + paragraphs. |
| **Landing / Postcard (`/download`, `/feel/:id`)** | H1 **`<= 5 words`** with terminal period; supporting subhead **`<= 25 words`**; **0** KPI/stat footer strips. | Hero paragraphs `> 30` words, 50/50 split SaaS heroes, multi-paragraph "Why Fingertip?" blocks, 3-card feature walls. |
| **Modals & Drawers (`AccessibilityDrawer` / `Voice settings`, `ShareFabricateModal`)** | Crisp section label + direct controls (Language, Speech Verbosity, Speech Rate — zero removed theme radios or screen curtain toggle); **`<= 1` short phrase** only if non-obvious. | Paragraph explanations under controls or re-adding removed dark-theme / OLED Screen Curtain toggles. |
| **Spoken TTS & Gemini Prompts** | Front-load structure name in **words 1–3**; Tier-2 `1–3 words`; Tier-3 / Q&A **`<= 14–22 words`**. | Chatbot preamble (*"Sure! Great question! Based on the diagram, you are currently touching..."*), markdown/bullets/URLs in TTS strings. |

### Surgical Text-Cutting Surgery (Before → After)
- **Slop:** `"Explore tactile graphics by describing any object, scientific diagram, chart, or map below. Our system turns your words into real vector edges you can feel."` *(26 words cluttering the workspace)*
- **F13 Instrument:** Input placeholder only: `Describe a diagram, chart, object or map` + button `Visualize`. *(Zero prose above the canvas.)*
- **Slop:** `"Oops! We couldn't generate that image right now. Make sure your prompt describes something concrete and try again!"`
- **F13 Instrument:** `Cannot draw this request. Name a concrete object, diagram, chart or map.` + `Try again`.

---

## 2. Visual & Layout AI-Slop ("Vibe-Coded SaaS Tells")

Flag any occurrence in `apps/web/src/` as **`P1`** (direct F13 Brand CI + anti-slop breach):

| Slop Pattern | Exact Tell in Code / CSS / Screenshots | Required Replacement |
| --- | --- | --- |
| **Rounded / Pill Chrome** | `rounded-*` (`border-radius > 0px`), pill chips/badges, floating tags above headings | `border-radius: 0px` everywhere; metadata as plain typographic hierarchy separated by `0.5px #8C8C8C` hairlines |
| **Neon / Gradient / Glow / Glass** | `bg-gradient-*`, purple/indigo/violet/cyan glows, `blur-3xl` blobs, `backdrop-blur-*`, `shadow-*` / `box-shadow`, global dark mode (`bg-black`/`bg-slate-950` outside localized `/stage` projector reveal or `#222222` telemetry panels) | Locked `f13-signature` Register A `#FFFFFF` / `#F5F5F5` / `#000000` or Register B `#EFF0ED` trays; `box-shadow: none`; zero decorative gradients |
| **Card-in-Card & 3-Card Grids** | Symmetrical 3-card or 4-card SaaS feature grids (tinted icon box + bold title + 2-line filler), bordered cards nested inside bordered cards | Asymmetric Swiss drafting grid with collapsed `0.5px` hairlines and real live content |
| **Decorative Badges & Eyebrows** | Pre-heading `ALL CAPS` kickers (`uppercase tracking-widest`), decorative non-interactive pills/chips (`✨ AI POWERED`), fake pulsing `"LIVE"` dots (`animate-pulse`), arbitrary `→` arrows on every button | Start directly with `<h1>`/`<h2>` in sentence case; use F13 `01 - Label` ONLY for genuine numbered sequences |
| **Button Walls & Fake Telemetry** | Multiple competing buttons for mode/filter switches; fake KPI strips (`"99.9% Accuracy"`, `"10x Faster"`, `"50ms"`); placeholder testimonials (`"Sarah Chen"`) | Connected segmented toggle / tabs / radios for mode choices; max 1 `#FFCF22` CTA per view; ONLY real measured metrics (`41.20 s done`) |
| **Typography & Motion Slop** | Font weights outside `400`/`500` (`font-bold`/`700`, `font-light`/`300`), `< 13px` text above the fold, `font-mono` (use `tabular-nums` on `Saans`/`Inter`), `transition: all` / `transition-all`, bouncy/spring animations, `framer-motion`/`gsap`/`lucide-react` | `Saans`/`Inter` `400`/`500` only, explicit transition properties (`transform`/`opacity`), monotonic F13 easings, honor `prefers-reduced-motion` |

---

## 3. Copywriting, Tone & Blind-HCI AI-Slop (`docs/f13-brand-voice.md`)

1. **Banned AI Lexicon (`P1` anywhere in UI, ARIA, TTS, or user-facing strings):**
   - **Verbs:** `unleash`, `supercharge`, `revolutionize`, `elevate`, `transform`, `empower`, `unlock`, `delight`, `reimagine`, `delve`, `harness`, `streamline`, `effortlessly craft`.
   - **Adjectives / Nouns:** `seamless`, `stunning`, `breathtaking`, `blazing-fast`, `cutting-edge`, `next-gen`, `game-changer`, `mind-blowing`, `robust`, `magic`, `magical`, `synergy`, `paradigm`, `superpowers`, `AI-powered experience`, `pixel-perfect`.
   - **Punctuation & Symbols:** **ZERO emojis** (`✨`, `⚡`, `🎙️`, `🚀`, `❤️`, etc.), **ZERO exclamation marks (`!`)**, zero `"Oops"` / `"Uh-oh"` / `"Awesome"`, zero stacked em-dashes, zero `"It's not just X — it's Y"` cliché framing.
2. **Blind-HCI Dignity & Tactile-Lexicon Violations (`P1`):**
   - **Never use sighted-only touch directions:** Ban `"Look at the..."`, `"See the chart"`, `"Watch the highlight"` inside touch exploration — use `Trace`, `Follow`, `Feel the ridge`, `At 2 o'clock`.
   - **Never use pity/charity/sight-cure framing:** Ban `"helps blind people see"`, `"overcome blindness"`, `"Blind Mode"`, `"Handicap Mode"` — blame flat glass, name the capability (`Voice settings`, `Mute voice`, `Region list`).
   - **Never use dummy placeholder prompts:** Ban `"Draw a cute cat"`, `"My sales chart"`, `"Lorem ipsum"` — use real concrete subjects (`human heart`, `Germany's 2026 renewable electricity share`, `Brandenburg Gate`).

---

## 4. Hollow / Impostor UI Slop ("Vibe-Coded Facade") — `P0` / `P1`

Flag immediately whenever UI looks complete on the surface but is dead underneath:
- **Dead interactive elements (`P0` if primary flow, `P1` otherwise):** Buttons, tabs, filters, switches, or `<a href="#">` links with empty `onClick={() => {}}`, `console.log(...)`, or `TODO` handlers.
- **Fake live telemetry (`P1`):** Hardcoded progress percentages, synthetic countdown timers not bound to real SSE/fetch progress, or static mock arrays rendered as live server data without explicit offline-plate labeling.
- **Happy-path-only UI (`P1`):** Missing real loading state (honest tabular stopwatch), missing `Fact. Action.` error state, or missing offline fallback (`Offline. 12 tactile plates remain active on device.`).

---

## 5. Frontend / React & Code-Level AI-Slop

- **God-Page Components (`P2` / `P1` if untestable):** A single `Page.tsx` (`> 300` lines) stuffing API fetches, mock data, audio/haptic logic, and sprawling JSX together instead of separating platform/engine modules and focused components.
- **React Anti-Patterns (`P1`):** Dynamic lists keyed by array index (`key={index}`), `useEffect` chains mirroring props/state into redundant `useState` instead of deriving inline, `useEffect` async fetches without `AbortController` / cancellation guard, or React `setState` invoked inside the `60–120Hz` pointer loop.
- **Multi-Agent Code Slop (`P1`/`P2`):** Cross-worker duplicate utilities, manual loops reinventing native array/Map ops, single-use pass-through wrappers, nested ternaries, redundant Zod-duplicating checks, and syntax-narrating comments.

---

## 6. Fast Phase-0 Deterministic AI-Slop Scan (Run on Touched `apps/web/src/` Files)

Before spawning specialists, run this lightweight read-only PowerShell scan against touched `apps/web/src/**/*.{ts,tsx,css}` files (report hits to Specialists 1 & 3 — verify context in code before escalating):

```powershell
$files = git diff --name-only <wave-base>..HEAD -- 'apps/web/src/*.ts' 'apps/web/src/*.tsx' 'apps/web/src/*.css' 'apps/web/src/**/*.ts' 'apps/web/src/**/*.tsx' 'apps/web/src/**/*.css' | Where-Object { Test-Path $_ }
if ($files) {
  Select-String -Path $files -Pattern '(?i)\b(seamless|supercharge|revolutionize|elevate|empower|unlock|unleash|delve|cutting-edge|next-gen|game-changer|blazing-fast|pixel-perfect|oops|uh-oh|awesome)\b'
  Select-String -Path $files -Pattern '(rounded-(sm|md|lg|xl|2xl|3xl|full)|shadow-(sm|md|lg|xl|2xl)|bg-gradient-|backdrop-blur|transition-all|animate-pulse|animate-bounce|uppercase\s+tracking)'
  Select-String -Path $files -Pattern '(href=["'']#["'']|onClick=\{\(\)\s*=>\s*\{\s*\}\}|key=\{(i|idx|index)\})'
  Select-String -Path $files -Pattern '[\u2600-\u27BF]|[\uD83C-\uDBFF][\uDC00-\uDFFF]'
}
```

Also inspect every `<p>`, `<small>`, and subtitle JSX block in touched pages: if a workspace page (`ExplorePage`, `LensPage`, `MapsPage`, `CommonsPage`) renders explanatory paragraphs (`> 18` words) or helper blurbs under controls, flag as **`P1` (`ui-text-bloat`)** with an explicit cut/deletion fix.
