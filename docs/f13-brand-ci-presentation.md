> **`F13 Precision Graphics`** &nbsp;·&nbsp; Brand Corporate Identity & Visual Design System &nbsp;·&nbsp; **`(01) / 16`**

---

# F13 — Precision Graphics

### Brand Corporate Identity & Visual Design System

```text
+---------------------------------------------------------------------------------+
| [F13] F13 Precision Graphics                                          (01) / 16 |
| ------------------------------------------------------------------------------- |
|                                                                                 |
| +-----------------------------+   --------------------------------------------- |
| |  ███████                    |   01  Brand essence         precision over hype |
| |  ███████  (F13 Monolith)    |   --------------------------------------------- |
| |  ██                         |   02  Logo & geometry      dual-bar vector mark |
| |                             |   --------------------------------------------- |
| |       #F6C537 / #FFCF22     |   03  Color architecture    dual-register truth |
| |                             |   --------------------------------------------- |
| |                             |   04  Typography              Saans 12 / 24 art |
| |  Precise images             |   --------------------------------------------- |
| |  drawn to order             |   05  Grid & framing       hairlines & fiducial |
| +-----------------------------+   --------------------------------------------- |
+---------------------------------------------------------------------------------+
```

| Index | Chapter | Focus | Slides |
| :--- | :--- | :--- | :--- |
| **`01`** | **Identity & Thesis** | Brand positioning, company DNA & the 5 core design pillars | `(02)` – `(03)` |
| **`02`** | **Mark & Construction** | Primary F13 glyph, giant vector lockup, clearspace & misuse | `(04)` – `(05)` |
| **`03`** | **Color Architecture** | Dual-register palette (Digital Swiss vs. Editorial Deck), WCAG & rules | `(06)` – `(07)` |
| **`04`** | **Typography System** | `Saans` WOFF2 metrics, `11.5%` optical-centering trick & 2-tier scale | `(08)` – `(09)` |
| **`05`** | **Grid, Framing & Deck** | `0.5px` hairlines, `0px` corners, inverted fiducials & 3 slide archetypes | `(10)` – `(11)` |
| **`06`** | **Vector & Data Language** | Illustration grammar, split slider, Bézier celebration & diagram ramps | `(12)` – `(13)` |
| **`07`** | **Motion & Voice** | Plotter kinetics, exact curves, editorial copy & hard guardrails | `(14)` – `(15)` |
| **`08`** | **Application Bridge** | Translating F13 1:1 into websites & apps (Fingertip + `f13-website-design.md`) | `(16)` |

> [!NOTE]
> **Verification Standard:** Every hex value, SVG coordinate, OpenType font table metric, layout dimension, easing curve, and copy rule in this deck is forensically verified against live `https://www.f13.com/` production bundles (`1enxv0jk69qjo.css`, Turbopack chunks, binary `Saans` WOFF2 files, all 8 public routes, and all 14 live SVGs) and pixel-audited across all 13 F13 presentation slides and web captures. For full production CSS, Tailwind v4 tokens, interactive JS/React recipes, and page/app UI blueprints, see the companion engineering manual: **[`f13-website-design.md`](./f13-website-design.md)**.

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Brand Essence & Thesis &nbsp;·&nbsp; **`(02) / 16`**

## Brand essence
### Precision is a first-class citizen

F13 (**F13 GmbH**, Brunnenstr. 43, Berlin-Mitte — housed in a former art gallery) is a foundational AI lab founded by **Grzegorz (Gregory) Janik** and **Ingimar Tomasson** ($5M pre-seed led by Point Nine and Credo Ventures) training frontier models (**Espresso**) to natively generate **production-grade, editable vector graphics**.

> *"A graphic is made up of individual elements with positions, dimensions and relationships that can be inspected, changed and reasoned over. That makes vectors a natural medium for models that need to understand not only what something should look like, but how it should be constructed, with an arbitrary level of precision."*
> — **Announcing F13** (`f13.com/blog/announcing-f13`)

### Product & Capability Architecture

```mermaid
flowchart LR
    P["Natural-Language Brief\n(No type dropdowns)"] --> E["F13 Espresso\nNative Vector Model"]
    R["Reference Image (<= 5 MB)\nPNG/JPEG/WebP base64 -> Drawing"] --> E
    E --> K1["01 Freeform Drawing\nWords or ref photo · 55-lang labels"]
    E --> K2["02 Technical Illustration\nEvery part named (text)"]
    E --> K3["03 Data Visualisation\nFlows to distributions (text)"]
    E --> K4["04 Geospatial\nReal coordinates (text)"]
    E --> M["Dual Modality (photo: true)\nPixel-aligned 1024×1024 PNG"]
```

| Pillar | Live Tagline | Engineering Promise |
| :--- | :--- | :--- |
| **`01 - Fast`** | `Arrives in seconds.` | `Responses arrive in seconds, not minutes.` |
| **`02 - Accurate`** | `Grounded in real information.` | `Outputs are faithful to data and specifications — grounded in information from you and the real world.` |
| **`03 - On brand`** | `True to your design specs.` | `Feed in your design system and get back on-brand material.` |
| **`04 - Editable`** | `Clean, controllable vectors under the hood.` | `Every result is a clean SVG you can use and rework anywhere.` |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; The Five Design Pillars &nbsp;·&nbsp; **`(03) / 16`**

## Design philosophy
### The interface is a technical drawing

F13's own production codebase (`TempLanding`, chunk `0mgjzxxkdk72h.js`) embeds its internal drafting notes directly in the UI margins at `4px`:

```text
F13 mark 365 x 230  ·  ghost fill 5% black  ·  column 463 - 1239  ·  rule 0.5px #8C8C8C
anchor 4px #D9D9D9  ·  origin 25% +31       ·  baseline 230       ·  dot 12px #000
accent #FFCF22      ·  Saans 12 / 24        ·  tracking +0.24     ·  cell 72 x 72
band 42px mail row  ·  rev 0.1 waitlist
```

Everything in F13's visual identity flows from **five non-negotiable pillars**:

| # | Pillar | Visual Expression |
| :--- | :--- | :--- |
| **`01`** | **Swiss Architectural Drafting Sheet** | Exposed `0.5px solid #8C8C8C` hairlines, modular `96×80px` grid cells, sparse `+` crosshairs, and 4-dot corner fiducials turn every screen into a calibrated drafting table. |
| **`02`** | **Dieter Rams Reduction (*Weniger, aber besser*)** | **Zero** drop shadows, **zero** rounded corners (`0px` strict), **zero** decorative gradients, **zero** glassmorphism, and virtually **one weight (`400`)** across two canonical type sizes (`12px` / `24px`). |
| **`03`** | **Surgical Signal-Yellow Budget** | Monochrome white, paper gray, slate, and pure black carry **95%+** of every screen. Signal yellow (`#FFCF22` / `#F6C537`) is rationed strictly for the single primary CTA, active focal data highlight, drag handle, or cover monolith. |
| **`04`** | **Celebration of Native Vector Math** | Rather than hiding construction, F13 proudly exposes cubic Bézier anchor squares, tangent handle arms, dimension chains (`35.8 cm`), CAD coordinate ticks (`60`), and live latency telemetry (`2.03 s done`). |
| **`05`** | **Gallery-Grade Editorial Calm** | Every generated graphic is mounted like a museum specimen inside a matte gray tray (`#EFF0ED` / `#F0F0F0`) or hairline lightbox framed by 4 black registration dots, letting structured information own the stage. |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Primary Logo Mark & Geometry &nbsp;·&nbsp; **`(04) / 16`**

## The F13 mark
### Dual-bar architectural precision

The primary F13 mark consists of **two stark geometric paths** with an exact aspect ratio of **`15.0645 : 9.25862` (`1.627 : 1`)**:
1. **Upper Horizontal Bar:** Full-width rectangle spanning `x: 0 → 15.0645`, height `2.88701` (`31.2%` of mark height).
2. **Lower Sweeping Terminal:** Separated by an exact horizontal channel of `0.73227` units (`7.9%` of height), entering flush right at `y = 3.61928` (`height = 2.88701`, matching the top bar!) and curving gracefully downward to form a sharp foot at `x: 0 → 3.02804, y = 9.25862` — reading simultaneously as an abstracted **`F`**, a drafting caliper, and a vector curve sweeping off a horizontal datum.

```text
  x=0                     x=5.91                      x=15.0645
  +----------------------------------------------------------+  y=0.00
  |██████████████████████████████████████████████████████████|  bar h = 2.89
  +----------------------------------------------------------+  y=2.89
  . . . . . . . . . . . . gap = 0.73 . . . . . . . . . . . . .  y=3.62
                 .--------███████████████████████████████████+
             .███████████████████████████████████████████████|  bar h = 2.89
          .██████████████+-----------------------------------+  y=6.51
        .██████████/
       |█████████/
       +--------+                                               y=9.26
       x=0     x=3.03
```

### Verbatim Primary Mark SVG (`/f13-mark.svg`)

```xml
<svg width="15.0645" height="9.25862" viewBox="0 0 15.0645 9.25862" fill="none" xmlns="http://www.w3.org/2000/svg">
  <g id="Logo">
    <path d="M15.0645 0V2.88701H0V0H15.0645Z" fill="black"/>
    <path d="M5.91308 3.61928C2.64953 3.61928 0 6.15277 0 9.25862H3.02804C3.02804 8.0045 3.9785 6.50629 5.79533 6.50629H15.0645V3.61928H5.91308Z" fill="black"/>
  </g>
</svg>
```

### Verified Sizing Matrix

| Surface | Rendered Dimensions | Container / Framing | Fill Color |
| :--- | :--- | :--- | :--- |
| **Web Floating Nav (`SiteHeader`)** | `22 × 13.57 px` | Centered inside `50 × 40 px` cell (`0.5px #8C8C8C` border) | `#000000` |
| **Web Utility Footer** | `15 × 9.26 px` (`20 × 12.34` mob) | Flush-left aligned on desktop utility bar | `#000000` |
| **Waitlist Survey / Blueprint Cell** | `35 × 21.5 px` (`21px` mob) | Centered inside `72 × 73 px` cell (`0.5px` border) | `#000000` |
| **Presentation Running Header** | `16 × 9 px` (`30 × 17` @ 1080p) | Left-aligned beside `F13 Precision Graphics` (`6 px` gap) | `#20231F` |
| **Presentation Cover Monolith** | `132 × 79 px` (`248 × 148` @ 1080p) | Inset `24 px` top-left inside `#F6C537` monolith block | `#20231F` |
| **Giant Interactive Footer Lockup** | `980 × 229` viewBox (full-width) | 5-path mark + `F13` wordmark, vertical black fade `3.5% → 10%` | `url(#f13-mark-fade)` |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Lockups, Clearspace & Mark Misuse &nbsp;·&nbsp; **`(05) / 16`**

## Logo governance
### Lockups, clearspace & forbidden treatments

### Approved Lockups
1. **Standalone Mark (Primary UI):** Always housed cleanly inside a `0px`-radius cell (`50×40px` or `72×72px`) or anchored top-left inside a `#F6C537` cover monolith.
2. **Editorial Descriptor Lockup (Deck & OG):** `[Mark] F13 Precision Graphics` — mark height optically aligned to cap-height of `Saans` Regular; `F13` in `#000000`/`#20231F`, optional muted `#8C8C8C` descriptor (`Precision Graphics`).
3. **Architectural Watermark Lockup (Footer / Easter Egg):** Full `980×229` geometric lockup (Mark at `x: 0..370`, gap `183`, custom geometric `F13` wordmark at `x: 553..980`), rendered at `3.5%–10%` black opacity intersected by 3 horizontal `0.5px` construction rules (`30.88%`, `38.73%`, `69.7%`) and 39 exposed `6×6px` `#F5F5F5` Bézier anchor squares (`#595959` `0.4px` stroke).

### Clearspace & Minimum Size
- **Minimum Clearspace:** Equal to the **height of the upper bar (`1u = 2.89` units / `~31%` of mark height)** on all four sides in open layouts, or centered within an architectural hairline cell (`≥ 14px` horizontal padding in `50×40px` nav).
- **Minimum Digital Width:** `15 px` (`9.26 px` tall) — never shrink below `15px` width where the `0.73`-unit inner channel collapses.
- **Approved Mark Colors:** Strictly **`#000000`** (web), **`#20231F`** (deck/print), **`#FFFFFF`** (on `#000000` or `#222222` Espresso dark panels), or **watermark black `3.5%–10%`**.

### Strictly Forbidden Mark Misuse

| Violation | Rule |
| :--- | :--- |
| **Never fill the mark in Yellow (`#FFCF22`)** | Yellow is the *ground* (monolith card) or *signal accent* — the mark itself stays black/charcoal or white. |
| **Never place inside a circle or rounded badge** | Zero `border-radius` containers around the mark; only sharp `0px` architectural cells or open space. |
| **Never stretch, skew, rotate, or add shadows** | Lock aspect ratio strictly to `1.627 : 1` (`preserveAspectRatio="xMidYMid meet"` outside calibrated containers). |
| **Never fuse with partner marks** | Co-branded apps (e.g., Fingertip) must separate partner marks with a crisp `0.5px solid #8C8C8C` vertical divider. |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Dual-Register Color Architecture &nbsp;·&nbsp; **`(06) / 16`**

## Color architecture
### Two calibrated registers: Digital Swiss vs. Editorial Deck

Forensic verification of `f13.com`'s live `:root` stylesheet alongside programmatic pixel sampling of the `F13 Precision Graphics` deck reveals a **deliberate Dual-Register Color System**. Never blindly mix the two registers on the same surface:

| Semantic Role | Register A: **Live Web & App UI** (`f13.com`) | RGB | Register B: **Presentation Deck & Print** | RGB | Intent & Usage Rule |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Primary Canvas** | **`#FFFFFF`** (`--background`) | `255, 255, 255` | **`#F8F9F7`** *(Mineral Off-White)* | `248, 249, 247` | Clinical pure white for screens & interactive UI; whisper-sage stone off-white for projection/print glare control. |
| **Specimen Stage / Tray** | **`#F0F0F0`** (`--surface-active`) | `240, 240, 240` | **`#EFF0ED`** *(Mineral Tray)* | `239, 240, 237` | Capabilities interactive stages & slide specimen mounts. |
| **Inset / Paper Surface** | **`#F5F5F5`** (`--surface-inset`) | `245, 245, 245` | **`#FBFCFA`** *(Paper)* / **`#F4F5F2`** *(Plate)* | `251,252,250` | Web hover fills, Solutions dot-matrix stage, Bézier anchor fills; deck nested gallery paper mats. |
| **Primary Ink** | **`#000000`** (`--foreground`) | `0, 0, 0` | **`#20231F`** *(Obsidian Pine)* | `32, 35, 31` | Headlines, mark, registration dots, active controls (`#000` on web; softened pine-charcoal in slides). |
| **Secondary / Muted Ink** | **`#8C8C8C`** (`--muted`) | `140, 140, 140` | **`#434843`** *(Mineral Slate-Olive)* | `67, 72, 67` | Web eyebrows, captions & placeholders (*step to `#595959` for AAA app body*); deck TOC indices & descriptors. |
| **Structural Hairlines** | **`#8C8C8C`** (`--hairline`, `0.5px`) | `140, 140, 140` | **`#D7DAD5`** *(Header)* / **`#D4D9D2`** *(TOC)* | `212–217` | Zero shadows anywhere; structure is carved strictly by hairline rules. |
| **Signature Brand Yellow** | **`#FFCF22`** (`--accent`) | `255, 207, 34` | **`#F6C537`** *(Monolith)* / **`#F2C65A`** *(Handle)* | `246, 197, 55` | Max-chroma Signal Yellow for web CTAs & hero focal graphics; slightly warmer editorial ochre-gold for large monoliths. |
| **Accent Hover** | **`#FFDC5E`** (`--accent-hover`) | `255, 220, 94` | *N/A (static deck)* | — | Crisp lighter yellow hover state on all primary web/app CTAs. |
| **Espresso Dark Surface** | **`#222222`** *(Localized panel)* | `34, 34, 34` | **`#222521`** *(Prompt Bar)* | `34, 37, 33` | **No global dark mode** (`color-scheme: light`); dark charcoal is reserved strictly for Espresso telemetry panels & prompt bars. |
| **Disabled / Dot Track** | **`#D9D9D9`** (`--disabled`) | `217, 217, 217` | *N/A* | — | Disabled buttons, Solutions dot-matrix dots, progress track, inactive survey titles. |
| **Alert / Error** | **`#FF1F17`** (`--alert`) | `255, 31, 23` | *N/A* | — | Inline form errors (`role="alert"`), failed generation messages. |
| **Completion Success** | **`#0ABC39`** *(Survey finish)* | `10, 188, 57` | *N/A* | — | Reserved strictly for completion states (`Thanks for supporting our journey`, `done`). |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Color Ratio, Contrast & Accessibility &nbsp;·&nbsp; **`(07) / 16`**

## Color governance
### The 95 / 5 budget & WCAG AAA calibration

### Chromatic Proportion Budget (Web & App UI)

```text
[ ██████████████████████████████████████████████████████████ ]  ~78%  Canvas & Light Surfaces (#FFFFFF, #F5F5F5, #F0F0F0)
[ ████████████                                               ]  ~14%  Ink, Hairlines & Espresso Panels (#000000, #8C8C8C, #595959, #222222)
[ ███                                                        ]  <= 5% Signal Yellow (#FFCF22 / #FFDC5E) — CTA + single focal highlight
[ █                                                          ]  <= 3% Functional States (#D9D9D9, #FF1F17, #0ABC39)
```

> [!IMPORTANT]
> **Hard Color Laws:**
> 1. **`#FFCF22` is NEVER used with white text.** Always pair `#FFCF22` with `#000000` (`14.5 : 1` WCAG AAA).
> 2. **Maximum ONE `#FFCF22` primary CTA per visual group.** Secondary actions use `#FFFFFF` with `0.5px #8C8C8C` border (hover `#F5F5F5`) or stark `#000000` with `#FFFFFF` text (e.g., `Reject All`).
> 3. **Zero global dark mode on marketing surfaces.** `color-scheme: light` is explicit; `#222222` is a *precision instrument viewport* nested inside light drafting space.

### Verified WCAG Contrast Matrix (Including App Calibration)

| Pairing | Hex Values | Contrast Ratio | WCAG 2.2 Grade | Governance Rule |
| :--- | :--- | :--- | :--- | :--- |
| Primary Ink on White | `#000000` on `#FFFFFF` | **`21.0 : 1`** | **AAA Pass** | Default everywhere on web/app. |
| Deck Obsidian on Canvas | `#20231F` on `#F8F9F7` | **`15.4 : 1`** | **AAA Pass** | Default slide typography & mark. |
| Ink on Signal Yellow CTA | `#000000` on `#FFCF22` | **`14.5 : 1`** | **AAA Pass** | Primary CTAs, monolith cover, active callouts. |
| White on Espresso Panel | `#FFFFFF` on `#222222` | **`15.9 : 1`** | **AAA Pass** | Dark telemetry panel headings & crosshairs. |
| Yellow on Espresso Panel | `#FFCF22` on `#222222` | **`11.0 : 1`** | **AAA Pass** | Active telemetry readouts & live traces in apps. |
| **App Readable Secondary** | **`#595959` on `#FFFFFF`** | **`7.0 : 1`** | **AAA Pass** | **Mandatory upgrade for readable app body/captions** (already in F13's palette!). |
| Web Muted Hairline/Label | `#8C8C8C` on `#FFFFFF` | **`3.37 : 1`** | Fails AA body | Keep `#8C8C8C` strictly for `0.5px` hairlines, grid marks, decorative micro-indices, and non-critical marketing metadata. |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Typography & OpenType Craft &nbsp;·&nbsp; **`(08) / 16`**

## Typography
### Exclusive typeface: Saans by Displaay Type Foundry

F13 uses **one single commercial Neo-Grotesque family** across its entire ecosystem — **Saans** (Version `4.004`, designed by **Martin Vácha**, Displaay Type Foundry s.r.o.), self-hosted as **two static WOFF2 weights** (`400` Regular and `500` Medium; **not** a variable font). Even technical numbers (`01`, `2.03 s`, `x001`, `Anchor S`) are set in **Saans**, never monospace!

### The Signature Optical-Centering Override (Forensic Discovery)
Saans natively ships with `unitsPerEm = 1000`, `sCapHeight = 721`, `sxHeight = 519`, `sTypoAscender = 1010`, and a deep `sTypoDescender = -290`. In standard CSS boxes (`24px`, `26px`, `40px`), that descender pushes capital letters visually upward. F13 solves this surgically in `@font-face`:

```css
@font-face {
  font-family: "saans";
  src: url("/fonts/Saans_Regular.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  ascent-override: 101%;
  descent-override: 11.5%;   /* Trims native 29% descender → dead-center optical alignment */
  line-gap-override: 0%;
}
```

### Type Rendering & OpenType Standards
- **Antialiasing:** Global `-webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;`.
- **Weight Discipline:** **`400` Regular carries ~99% of the entire brand** (headlines, nav, CTAs, body, captions, indices). **`500` Medium** is rationed strictly for inline subsection `<h3>` labels (and high-contrast accessibility mode). Never use `600`, `700`, `800`, or `900` display weights!
- **Case Discipline:** **Zero `text-transform: uppercase`** anywhere in F13's compiled stylesheet. Hierarchy comes exclusively from scale, monochrome ink contrast, and calibrated positive tracking.
- **Tabular Numerals:** Apply `font-variant-numeric: tabular-nums` (`tnum` OpenType feature, built into Saans) on all numbered index columns (`01`–`05`), live stopwatches (`2.03 s`), and coordinate readouts (`x 463,4`).
- **Fallback Stack (When Licensing Saans Is Unavailable):** Match optical metrics with `'Helvetica Neue', Helvetica, Arial, sans-serif` (or open-source **Inter** / **Geist** at `400`/`500` with `size-adjust: 99.96%` and `descent-override: 14%`).

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; The Two-Tier Typographic Scale &nbsp;·&nbsp; **`(09) / 16`**

## Typographic scale
### Two primary sizes on web; monumental contrast in decks

F13's web typography obeys radical Swiss economy: almost every element snaps to **`24px`** or **`12px`** on desktop (`20px` / `12px` on mobile), punctuated by microscopic drafting indices (`10px`, `8px`, `6px`, `4px`).

### Register A — Live Website & Application Scale (`f13.com`)

| Role | Mobile | Desktop | Weight | Leading | Tracking | Live Application |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Display H1 / Section H2** | `20px` | `24px` | `400` | `1.13 → 1.2` | `0 → +0.24px` | `Visualize anything.`, `Clean, true-to-spec visuals.`, `01 - Fast` |
| **Editorial Section H2** | `20px` | `20px` | `400` | `1.2` | `+0.4px` (`+0.02em`) | Blog `Why vector graphics`, Legal numbered sections |
| **Prompt Ticker / Modal H2** | `16px` | `16px` | `400` | `1.2` | `+0.32px` (`+0.02em`) | Hero active prompt (inactive rows `scale(0.75)` = `12px`), Modal title |
| **UI / Nav / CTA / Body** | `12px` *(14px hero sub)* | `12px` | `400` | `1.28` *(40px input)* | `+0.24px` (`+0.02em`) | Nav, buttons, inputs, accordions, body prose, Cookie UI (`+0.34px`) |
| **Inline Subheading (`h3`)** | `12px` | `12px` | **`500`** | `1.28` | `+0.24px` | Career listing subheaders (`What you'll do`) |
| **Footer & Meta Labels** | `10px` | `10px` | `400` | `1.2` | `+0.88px` *(footer)* / `+0.2px` *(meta)* | Footer links, `# announcements`, dates, form labels |
| **Scroll Cue / Mobile Step** | `8px` | `8px` | `400` | `1.2` | `+0.88px` (`+0.11em`) | `Scroll Down`, Survey mobile step counters |
| **CAD / Telemetry Micro** | `6px` | `6px` | `400` | `1.2` | `+0.08px` / `+0.12px` | Job row indices, `60` CAD ticks, `done`, `Measuring 72 cm` |
| **Blueprint Micro-Index** | `4px` | `4px` | `400` | `1.2` | `+0.08px` | Nav `(01)` / `(02)`, Espresso `x001`/`y001`/`++` markers |

### Register B — Presentation Deck Scale (`16:9` at `1920 × 1080`)

| Deck Element | Normalized Size (`1080p`) | Weight | Leading | Tracking | Color |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Cover & Slide Display Headline** | **`84 – 96 px`** (`45–51px` @ 1024w) | `400` | **`0.98 – 1.05`** | **`-0.03em` to `-0.04em`** | `#20231F` |
| **TOC Chapter Titles & Descriptors** | **`34 – 38 px`** | `400` | `1.15` | `-0.02em` | `#20231F` / `#434843` |
| **External Specimen Captions** | **`26 – 28 px`** | `400` | `1.2` | `-0.015em` | `#20231F` |
| **Figure Title (inside `#FBFCFA` card)** | **`22 – 28 px`** | `400` | `1.2` | `-0.015em` | `#20231F` |
| **Running Header (`F13 Precision Graphics`)** | **`18 – 20 px`** | `400` | `1.0` | `0` | `#20231F` (`tabular-nums`) |
| **Figure Body Caption & Callout Labels** | **`13 – 16 px`** | `400` | `1.35` | `0` | `#4E534E` / `#4D524D` |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Spatial Grid, Hairlines & Fiducials &nbsp;·&nbsp; **`(10) / 16`**

## Grid & framing
### Hairlines, zero radius & the inverted fiducial system

### The Four Immutable Geometry Laws
1. **`border-radius: 0px` across 100% of rectangular UI.** Nav bars, buttons, inputs, modals, cookie banners, specimen cards, split handles, and prompt bars are razor-sharp `90°` orthogons. *Only pure circular registration dots (`6px`/`9px`/`12px`), `12px` survey radios, and the invisible `1103×862` radial white halo are round.*
2. **`0.5px solid #8C8C8C` universal structural border.** Contiguous cells share single hairlines (`border-r-0` / `-ml-[0.5px]`) so doubled `1px` seams never appear.
3. **`box-shadow: none` everywhere.** Elevation is created purely via tonal stepping (`#FFFFFF` → `#F5F5F5` → `#F0F0F0` → `#222222`), hairlines, and `bg-black/30` modal scrims.
4. **Architectural Modularity:** Landing content locks to `max-w-[1013px]` (`973px` inner); editorial/legal subpages lock to `977px` (with full-height `0.5px` vertical framing rails on `/blog`); interactive blueprints/surveys lock to `776px` (`16.666%` 6-col mobile grid). Hero background sits on a centered `96×80px` (`0.5px`, `rgba(140,140,140,0.16)`) drafting grid anchored to a `1728px` artboard.

### The Inverted Corner Fiducial System (Web vs. Deck)

```text
  WEBSITE HERO LIGHTBOX (Outer Fiducials)           SLIDE SPECIMEN TRAY (Inner Fiducials)
  ● (-24px, -18px)             ● (+24px, -18px)     +-----------------------------------+
      +-------------------+                         | ● (inset 3-4px)   ● (inset 3-4px) |
      | 0.5px #8C8C8C     |                         |   +---------------------------+   |
      | #FFFFFF SVG Stage |                         |   |  #FBFCFA Paper Artboard   |   |
      | (1:1 aspect)      |                         |   |  [#F4F5F2 Diagram Plate]  |   |
      +-------------------+                         |   +---------------------------+   |
  ● (-24px, -17px)             ● (+24px, -17px)     | ● #EFF0ED Tray              ●     |
                                                    +-----------------------------------+
```

| Framing Property | Website Hero & App Canvas | Presentation Slide Specimen |
| :--- | :--- | :--- |
| **Container Fill & Border** | `#FFFFFF` with `0.5px solid #8C8C8C` | Borderless `#EFF0ED` tray containing `#FBFCFA` card |
| **Fiducial Placement** | **OUTSIDE** frame (`±24px` X, `-18px`/`-17px` Y) | **INSIDE** tray (`3–4px` inset from corners) |
| **Dot Size & Ink** | `6px` mobile / `9px` desktop · `#000000` | `3×3px` (@ 1024w) / `6×6px` (@ 1080p) · `#20231F` |
| **Visual Metaphor** | Floating architectural viewport pinned to grid | Mounted lithographic specimen plate |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Presentation Deck System &nbsp;·&nbsp; **`(11) / 16`**

## Slide deck system
### Three immutable `16:9` Swiss archetypes

Every slide in an F13 presentation locks to a **`16:9` master grid** (`#F8F9F7` canvas, **`3.81%`** symmetric L/R margins, **`92.38%`** active width, **`#D7DAD5`** running header rule at **`9.38% H`** with `[Mark] F13 Precision Graphics` flush-left and `(01) / 06` flush-right; content locked vertically between `13.9% H` and `93.75% H`).

### Archetype A — Cover & Ruled Index (`Slide 01`)
- **Left (`39.5% W × 80% H`):** Solid **`#F6C537`** monolith (`0px` radius, zero border). Oversized `#20231F` mark (`35.3%` of monolith width) inset `24px` top-left; 2-line display claim (`Precise images / drawn to order`) anchored bottom-left.
- **Right (`56.2% W`, `4.1%` gutter):** 5 equal rows bounded by **6 `#D4D9D2` hairlines** aligned flush with the monolith's top and bottom edges. 3 columns per row: zero-padded index (`01`–`05`, `#434843`), chapter title (`#20231F`), and flush-right lowercase descriptor (`two modalities`, `#434843`).

### Archetype B — Asymmetric `1/3 – 2/3` Split Showcase (`Slides 02–04`)
- **Left (`33.8% W`):** Monumental 3–4 line tight-tracked headline (`#20231F`, `-0.04em` tracking, `~1.0` leading) flush-top, followed by pure negative space. Zero bullets, zero subcopy.
- **Right (`66.2% W × 80% H`):** Single `#EFF0ED` specimen tray with 4 inner `#20231F` corner dots, housing a centered `#FBFCFA` paper artboard sized optically to the figure (portrait heart, wide polar bear, or top-captioned geospatial map).

### Archetype C — Dual `50 / 50` Side-by-Side Showcase (`Slides 05–06`)
- **Top:** Full-width single-line display headline (`Technical illustration every part named`).
- **Middle:** Two equal **`49.2% W`** `#EFF0ED` specimen trays separated by a crisp **`1.48%` (`14px` @ 1024w)** `#F8F9F7` gutter — 4 inner fiducials per tray, nested `#FBFCFA` paper cards with recessed `#F4F5F2` figure plates.
- **Bottom:** Flush-left external specimen captions (`A pressurised water reactor` | `The field of a solenoid`) anchored `16px` below each tray.

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Vector Illustration & Annotation Grammar &nbsp;·&nbsp; **`(12) / 16`**

## Vector visual language
### Encyclopedia-grade clarity & exposed Bézier math

F13 illustrations reject generic "AI art" smoothness in favor of **transparent, editorial-grade vector craftsmanship**:

### 1. Strict Annotation Grammar (Zero Ambiguity)
- **Orthographic `0°` Horizontal Leader Lines Only:** `1px` solid `#62706A` / `#858C87` (deck) or `#000000` (web). Never bent elbows or diagonal leader webs.
- **Solid Filled Dot Terminators (`3×3px`):** Every callout line lands on a named structure with a solid dot (`#5A6560` / `#20231F`), **never** an arrowhead.
- **Directional Arrowheads Reserved Exclusively for Physics & Flow:** Open chevrons or micro triangles denote physical motion only (blood circulation, steam/coolant flow, magnetic field/current direction).
- **Editorial Legend Pair:** Every figure carries a declarative 1-line title (`The human heart in frontal section`) plus a 1–2 sentence factual explanation (`#4E534E`), turning every illustration into a self-contained textbook plate.

### 2. Celebrating Vector Construction
- **Exposed Bézier Nodes vs. Callout Targets:** In vector-reveal states (Polar Bear Slide 03, `04 - Editable`, `FooterLogo`), **Bézier vertices are hollow `#FAFBF9` / `#F5F5F5` nodes with `#7F7B6D` / `#595959` strokes and `1px` tangent handle arms**, visually distinct from **solid dark callout anchor dots**.
- **CAD Orthographic Telemetry:** In technical demos (`01 - Fast`), dual elevation views sit inside `0.5px` `#8C8C8C` construction axes with `4×4px` black square corners, micro dimension markers (`60`), and live tabular timing (`2.03 s done`).

### 3. Dual-Modality Split-Comparison Widget (Vector ↔ Photo)
- **Divider:** Full-card-height `1px` vertical rule (`#677B76` deck / `#000000` web) slicing cleanly across both artwork and caption to prove pixel-exact silhouette registration.
- **Drag Handle:** Sharp **`9×9px` (`0px` radius) square** filled `#F2C65A` (deck) / `#FFCF22` (app), bordered `1px` `#A6844A` / `#000000`, centered vertically on the divider.
- **Prompt Bar:** Sharp `0px`-radius `#222521` / `#222222` rectangle anchored above top-right of the paper card carrying crisp `#FAFBF9` / `#FFFFFF` text (`How does blood move through the heart?`).

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Diagram & Data-Visualisation Palettes &nbsp;·&nbsp; **`(13) / 16`**

## Diagram & chart palettes
### Restrained mineral-sage editorial vs. binary Swiss web

F13 **never** uses rainbow categorical palettes. Every chart and technical illustration uses **one restrained monochrome or mineral-sage value ramp** plus **at most one warm gold/yellow focal highlight**.

### Register A — Web Scientific Graphics (`f13.com/hero/*.svg`)
7 of 8 live Hero SVGs use strictly **`#FFFFFF` / `#FCFCFC` / `#F5F5F5` / `#F0F0F0` / `#D9D9D9` / `#BFBFBF` / `#8C8C8C` / `#595959` / `#020617` / `#000000`** + **`#FFCF22`** solely on the active data focal point (`Mandible`/`Humerus`/`Pelvis` bones, `Sin θ` curve + projection point, `Łódź` city title + map pin, `09/09` highlighted candlestick). Pure instrument readouts (`96.2%` radial gauge) drop yellow altogether for 100% monochrome.

### Register B — Editorial Deck Diagrams (Slides `02`–`06`)

| Diagram Archetype | Base Structural Ramp | Strokes & Axes | Single Focal Accent |
| :--- | :--- | :--- | :--- |
| **Anatomical Vector (Heart)** | `#D3D9D3` celadon fill · `#DCE0DB` / `#AFB7AE` tints | `#62706A` contour · `#858C87` leaders | **`#E7B742`** *(ascending aorta)* |
| **Freeform Subject (Polar Bear)** | `#E9D6A6` arctic sand · `#E2CC9A` shading | `#7F7B6D` path · `#2A2820` features | Hollow `#FAFBF9` Bézier nodes |
| **Geospatial Map (NYC → London)** | `#E2E9E8` sea · `#F6F8F4` landmasses | `#BDC7C4` coastlines | **`#566860`** *(great-circle arc & dots)* |
| **Engineering Schematic (PWR)** | `#AFBBB6` concrete · `#DBE3DF` water · `#F0F2EE` cavity · `#828384` fuel | `#59615D` heavy outline | **`#DCBF77`** *(control rods, stroke `#8C7E5D`)* |
| **Physics Diagram (Solenoid)** | Open `#F4F5F2` plate | `#63736C` / `#707F79` coil & wires | **`#B28C46`** *(primary magnetic loop)* |
| **Sankey Flow Diagram** | 4-step translucent sage ribbons: `#B2BBB5` · `#B6BEB8` · `#BBC2BD` · `#C3CAC5` | `#29332D` forest-charcoal node bars | Width & opacity encode magnitude |
| **Ridgeline Distribution Plot** | 5-step mineral ramp: `#45504C` · `#6B6B69` · `#859089` · `#C2CBC6` · `#C5D0CA` | `#DADFDB` / `#B4BFB9` grid axes | Deep pine `#45504C` anchors focus row |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Motion Identity & Kinetic Principles &nbsp;·&nbsp; **`(14) / 16`**

## Motion identity
### Precision drafting plotter, never playful consumer bounce

Forensic de-minification of all 16 `f13.com` production JS chunks proves F13 uses **zero external animation libraries** (no Framer Motion, GSAP, Lenis, Lottie, or Canvas 2D) — every motion is engineered directly in native CSS transitions, 4 `@keyframes` (`cap-pop`, `cap-draw`, `cap-fade`, `fade-in`), `requestAnimationFrame`, and SVG pointer math.

### The Four Kinetic Laws of F13
1. **Strict Monotonicity (Zero Overshoot / Zero Bounce):** Every curve decelerates smoothly to rest — never spring bounce, never rubber-band scale, never bobbing scroll chevrons (`Scroll Down` on `f13.com` is intentionally **100% static**).
2. **Mechanical Cuts vs. Architectural Glides:** Utility UI states snap crisply at **`0ms`** (yellow CTA hover, modals, cookie banner, `(+)/(-)` swap) or **`150ms`** (neutral nav cell hover `#FFF → #F5F5F5`, chevron rotation), while spatial rearrangements glide on F13's signature **`cubic-bezier(0.16, 1, 0.3, 1)`** exponential-out curve over **`600ms – 900ms`**.
3. **Mathematical Synchronization:** Vector primitives assemble top-to-bottom via spatial scanline stagger (`delay_k = max(200 + (y/H)*1100, prev + 28)` ms); dimension ticks trigger at the exact millisecond an eased stroke arrives via inverse-cubic math; mouse hover paints a `246px` smoothstep crosshair inversion field with a **`2000ms` ghost-trail hold**.
4. **Honest Reduced-Motion Parity:** Under `(prefers-reduced-motion: reduce)`, all autonomous loops (smooth wheel lerp, `3000ms` hero carousel, `4000ms` tab progress, bass pulse, font drum) stop cleanly, while direct user manipulation (dragging Bézier handles, manual tab switching) remains 100% live.

### Master Kinetic Token Summary

| Motion Role | Curve / Formula | Duration | Verified Live Usage |
| :--- | :--- | :--- | :--- |
| **Instant Cut** | — | **`0ms`** | Primary yellow CTA hover, modal/cookie mount, `(+)/(-)` toggle |
| **UI Utility Snap** | `cubic-bezier(0.4, 0, 0.2, 1)` | **`150ms`** | Nav cell hover, cookie actions, social opacity, `VersionMenu` chevron |
| **Proximity Field** | `ease-out` + smoothstep $u^2(3-2u)$ | **`200ms`** *(+`2000ms` exit delay)* | Hero `+` crosshair hover inversion (`R=246px`) & ghost trail |
| **Media Crossfade** | `cubic-bezier(0.4, 0, 0.2, 1)` | **`300ms`** | Hero (`3s` dwell) & Solutions (`4s` dwell) SVG swaps, Survey datum shift |
| **Architectural Glide** | **`cubic-bezier(0.16, 1, 0.3, 1)`** | **`600ms – 900ms`** | Prompt conveyor (`600ms`), Accordion (`700ms`), Font drum & Espresso draw (`900ms`) |
| **Drafting Measurement** | `cubic-bezier(0.33, 1, 0.68, 1)` | **`600ms – 1200ms`** | Dimension chains + `1-(1-p)³` live `2.03 s` / `cm` counters |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; Verbal Identity & Hard Guardrails &nbsp;·&nbsp; **`(15) / 16`**

## Verbal identity & guardrails
### Dry, declarative, spec-true — zero exclamation marks

F13 speaks like a **senior Berlin design-engineer presenting a precision instrument**: calm, clipped, factual, and grounded in concrete geometric nouns (*positions, dimensions, relationships, proportions, coordinates, editable SVG*).

### Exact Punctuation, Numbering & Metadata Grammar

| Element | Strict F13 Rule | Canonical Examples |
| :--- | :--- | :--- |
| **Web Hero & Section Headlines** | Sentence case **WITH terminal period** | `Visualize anything.` · `Clean, true-to-spec visuals.` · `Get in touch.` |
| **Deck Slide Headings & Blog H1s** | Sentence case, **NO period, NO colons** | `Precise images drawn to order` · `Announcing F13` |
| **Feature / Accordion Rows** | Zero-padded 2-digit + ` - ` + label + `(+)`/`(-)` | `01 - Fast (-)` · `02 - Accurate (+)` · `03 - On brand (+)` |
| **Nav & Deck Counters** | Parenthesized zero-padded numerals | `Blog (01)` · `Contact us (02)` · `(01) / 06` · `01-05` |
| **Tags & Telemetry** | Lowercase `#tag`; 2-decimal SI figure + state | `#announcements` · `2.03 s done` · `Measuring 72 cm` |
| **Buttons & CTAs** | Sentence case, `<= 2 words`, imperative *(Cookie uses `Reject All`/`Accept All`)* | `Join waitlist` · `Contact us` · `Send` · `Apply` · `Visualize` |
| **Exclamation Marks & Emojis** | **STRICTLY ZERO (`0`)** | Never `!`, never `✨`, `⚡`, `🚀`, `🎯` anywhere in UI or brand copy. |

### Brand Guardrails: IS vs. NEVER

| Dimension | F13 **IS** (Mandatory) | F13 **NEVER DOES** (Instant Disqualification) |
| :--- | :--- | :--- |
| **Corners & Borders** | `0px` corners + `0.5px solid #8C8C8C` hairlines | Rounded pill buttons, `12px–24px` bento cards, thick colored strokes |
| **Color & Surface** | Monochrome + `<= 5%` `#FFCF22` + localized `#222222` | Gradients, aurora/mesh glows, purple/cobalt "AI SaaS" themes, white on yellow |
| **Depth & Chrome** | Flat tonal mats + 4 corner fiducial dots | Drop shadows, glassmorphism (`backdrop-blur`), decorative badges |
| **Typography** | `Saans` `400` (and rare `500`), sentence case, `tnum` | Heavy `700–900` headers, ALL-CAPS UI chrome, decorative serifs |
| **Voice & Feedback** | Factual prose, real `0.00 s` timers, honest errors | Hype copy (*"AI magic!"*), fake shimmer bars, bouncy spinners, emojis |

---

> **`F13 Precision Graphics`** &nbsp;·&nbsp; 1:1 Website & Application Bridge &nbsp;·&nbsp; **`(16) / 16`**

## Building 1:1 on F13
### From brand deck to live website & Fingertip application

To make an external website or product (**Fingertip** — tactile vector graphics, contour haptics, and Gradium voice powered by F13 Espresso) feel **indistinguishable from a native F13 product**:

```mermaid
flowchart TB
    CI["F13 Brand CI Deck\n(f13-brand-ci-presentation.md)"] --> W["On-Brand Marketing Website\n(Floating Nav · 96×80 Grid · 4-Dot Hero · Capabilities Accordion · Solutions)"]
    CI --> A["On-Brand Web & Mobile App\n(3-Zone Drafting Workbench · #222222 Telemetry · 01-Region Accordion · Split Slider)"]
    W --> SPEC["Production Engineering Spec\nf13-website-design.md"]
    A --> SPEC
```

### Executive Checklist for Fingertip 1:1 Alignment
1. **Retire Pre-F13 Rounded Cobalt/Amber Drafts:** Replace all `rx="20"`/`rx="52"` tiles, `#2563EB` gradients, amber radial glows, and emoji headers (`⚡`, `📳`, `🎙️`, `🖨️`) with `0px` `#FFFFFF` / `#F0F0F0` / `#222222` drafting surfaces, sharp square Bézier handles, and `01 - Capture` .. `04 - Print` taxonomy.
2. **Shipped Fingertip H5 Brand Mark & Co-Branding Separation:** Fingertip's shipped emblem across `FingertipMark` (`apps/web/src/components/F13Icons.tsx`), `apps/web/public/favicon.svg`, and Android adaptive launcher icons (`ic_launcher_foreground.xml` / `ic_launcher*.xml`) is the **H5** mark — an Espresso hand rotated `-18deg` touching a `#FFCF22` Signal Yellow contact orb and tactile sonar arc (`#111111` / `currentColor` ink on pure `#FFFFFF`). Keep partner marks cleanly separated by a `0.5px #8C8C8C` vertical divider and never recolor or mutate F13's dual-bar mark.
3. **Pure `#FFFFFF` Light-Paper Lock (`f13-signature`) & Always-On Voice-First `/` Canvas:** Shipped Fingertip app routes enforce F13's `color-scheme: light` (`f13-signature`: `#FFFFFF` paper, `#000000` primary ink, `#595959` `7.0:1` AAA secondary ink, `<= 5%` `#FFCF22` paired strictly with `#000000` at `14.5:1`, sharp `0px` double-contrast focus rings `2px #000` + `2px #FFCF22`, white Android system bars in `MainActivity.kt`). Multi-theme dark switchers and in-app OLED Screen Curtain toggles were removed in `c50c8f2` (leaving `/stage` as the sole localized `#222222` projector dark surface, and Register B `#EFF0ED` 4-dot specimen trays for `/feel/:id` & `/commons`). On `/`, visual chrome collapses to a slim `44px` header (`Fingertip` H5 mark + `Menu` drawer with `Always-on microphone: On/Off`), a `>88%` (~95%) full-viewport simplified tactile canvas (`textCount === 0`, zero bottom speech button), and a razor-thin `4px` always-on voice status hairline (`data-voice-agent-indicator="true"`).
4. **Honest Non-Streaming Espresso UX:** Because Espresso returns a single complete SVG (`stream: true` returns `400`), use F13's `cap-draw` drafting grid + live tabular stopwatch (`0.00 s` → `4.12 s done`) + hairline pipeline strip (`01 - Analyze` → `02 - Ground` → `03 - Espresso` → `04 - Sanitize`).

> [!TIP]
> **Ready to implement?** Open **[`docs/f13-website-design.md`](./f13-website-design.md)** for drop-in `:root` CSS, Tailwind v4 `@theme` config, verbatim SVG asset markup, every website & app component spec, interactive grid/motion code, and the 1:1 QA parity checklist. For the full corpus-backed F13 verbal audit, Fingertip copywriting playbook, ear-first Gradium speech grammar, Gemini voice prompt rules, and EN/DE parity tables, see **[`docs/f13-brand-voice.md`](./f13-brand-voice.md)**.
