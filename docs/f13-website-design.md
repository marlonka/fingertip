# F13 Website & Application Design System — 1:1 Engineering Specification

> **Document Purpose:** Production-ready UI, layout, CSS, Tailwind v4, SVG, motion, and application architecture blueprint for building an **on-brand F13 marketing website** AND an **on-brand F13 web/mobile application (Fingertip)** with **1:1 visual, typographic, geometric, and kinetic parity** to `https://www.f13.com/`.  
> **Companion Executive Deck & Voice Playbook:** [`docs/f13-brand-ci-presentation.md`](./f13-brand-ci-presentation.md) · [`docs/f13-brand-voice.md`](./f13-brand-voice.md)  
> **Forensic Verification Base:** 100% extracted from live `f13.com` production bundles (`1enxv0jk69qjo.css`, all 16 Turbopack JS chunks, binary `Saans` v4.004 WOFF2 OpenType tables, all 8 sitemap routes, all 14 live SVG assets) and pixel-verified against the 6-slide `F13 Precision Graphics` deck.

---

## Table of Contents

1. [Architecture & Core Design Tokens (CSS + Tailwind v4)](#1-architecture--core-design-tokens-css--tailwind-v4)
2. [Typography Implementation & Optical Centering](#2-typography-implementation--optical-centering)
3. [Verbatim SVG Asset Kit (Logos, Chevrons, Fiducials, Telemetry)](#3-verbatim-svg-asset-kit-logos-chevrons-fiducials-telemetry)
4. [Layout Grid, Breakpoints, Containers & Z-Index Stack](#4-layout-grid-breakpoints-containers--z-index-stack)
5. [Website Blueprints: Page-by-Page 1:1 Specifications](#5-website-blueprints-page-by-page-11-specifications)
6. [UI Component Library (Exact Dimensions, States & Tailwind Recipes)](#6-ui-component-library-exact-dimensions-states--tailwind-recipes)
7. [Motion Design, Grid Engine & Micro-Interactions (`f13-motion.ts`)](#7-motion-design-grid-engine--micro-interactions-f13-motionts)
8. [1:1 On-Brand Application UI Architecture (Desktop + Mobile Fingertip Shell)](#8-11-on-brand-application-ui-architecture-desktop--mobile-fingertip-shell)
9. [Accessibility, High-Contrast Tactile Mode & Pre-F13 Migration](#9-accessibility-high-contrast-tactile-mode--pre-f13-migration)
10. [1:1 Brand Parity QA Checklist](#10-11-brand-parity-qa-checklist)

---

## 1. Architecture & Core Design Tokens (CSS + Tailwind v4)

### 1.1 Exact Stack Philosophy
`f13.com` runs on **Next.js App Router + React 19 + Tailwind CSS v4** with **zero third-party animation libraries** (no Framer Motion, GSAP, Lenis, Lottie, or Canvas 2D), **zero elevation drop shadows**, **zero rounded rectangular corners (`border-radius: 0px`)**, and explicit `color-scheme: light`.

### 1.2 Drop-In `globals.css` (1:1 `:root` Tokens + Tailwind CSS v4 `@theme` + Keyframes)

Copy this verbatim into your Next.js / Vite Tailwind v4 stylesheet (`src/app/globals.css`). It preserves every single live token from `f13.com` (`1enxv0jk69qjo.css`) alongside the verified Editorial Deck tokens and the WCAG AAA `#595959` app-text calibration:

```css
@import "tailwindcss";

/* ==========================================================================
   1. F13 CORE DESIGN TOKENS (Verbatim from f13.com + Dual-Register Deck)
   ========================================================================== */
:root {
  color-scheme: light;

  /* --- Register A: Live Digital Swiss (Website & App UI) --- */
  --background: #ffffff;
  --foreground: #000000;
  --muted: #8c8c8c;               /* Hairlines, grid ticks, non-critical marketing meta */
  --hairline: #8c8c8c;            /* Universal 0.5px structural border */
  --surface-active: #f0f0f0;      /* Capabilities stage canvas, active dropdown option */
  --surface-inset: #f5f5f5;       /* Solutions dot-matrix, hover fills, Bézier anchors */
  --surface-espresso: #222222;    /* Localized dark telemetry panels (NO global dark mode) */
  --accent: #ffcf22;              /* Signal Yellow — primary CTAs & focal highlights */
  --accent-hover: #ffdc5e;        /* Primary CTA hover tint */
  --disabled: #d9d9d9;            /* Disabled CTA, dot-matrix dots, progress track */
  --alert: #ff1f17;               /* Inline error & validation text (role="alert") */
  --success: #0abc39;             /* Completion confirmation green */

  /* --- Technical Drafting & App AAA Calibration --- */
  --ink-secondary-aaa: #595959;   /* 7.0:1 AAA readable secondary app text & drafting lines */
  --ink-slate: #020617;           /* Diagram ink & 50%-opacity survey radio labels */
  --rule-light: #bfbfbf;          /* Survey header divider & chart hairlines */
  --scrim: rgba(0, 0, 0, 0.3);    /* Modal backdrop (bg-black/30) */
  --grid-line: rgba(140, 140, 140, 0.16); /* Hero 96x80px architectural grid */

  /* --- Register B: Editorial Presentation Deck & Print Specimens --- */
  --deck-canvas: #f8f9f7;
  --deck-tray: #eff0ed;
  --deck-paper: #fbfcfa;
  --deck-plate: #f4f5f2;
  --deck-ink: #20231f;
  --deck-muted: #434843;
  --deck-rule: #d7dad5;
  --deck-rule-toc: #d4d9d2;
  --deck-prompt-bar: #222521;
  --deck-accent: #f6c537;
  --deck-handle: #f2c65a;
  --deck-handle-stroke: #a6844a;

  /* --- Motion Easing Tokens (Strictly Monotonic — Zero Overshoot) --- */
  --ease-expo-out: cubic-bezier(0.16, 1, 0.3, 1);   /* Signature F13 glide */
  --ease-cubic-out: cubic-bezier(0.33, 1, 0.68, 1); /* Measurement lines & counters */
  --ease-ui: cubic-bezier(0.4, 0, 0.2, 1);          /* Utility hovers & crossfades */
  --ease-out: cubic-bezier(0, 0, 0.2, 1);           /* Field fades & pop-ins */
  --ease-in: cubic-bezier(0.4, 0, 1, 1);            /* Magnetic capture */

  /* --- Motion Duration Scale --- */
  --dur-instant: 0ms;
  --dur-fast: 150ms;
  --dur-field: 200ms;
  --dur-base: 300ms;
  --dur-pop: 320ms;
  --dur-fade: 500ms;
  --dur-ticker: 600ms;
  --dur-accordion: 700ms;
  --dur-count: 800ms;
  --dur-draw: 900ms;
  --dur-chain: 1200ms;
  --dur-trail-hold: 2000ms;
  --dur-dwell-hero: 3000ms;
  --dur-dwell-tab: 4000ms;
}

/* ==========================================================================
   2. TAILWIND CSS V4 THEME BINDING
   ========================================================================== */
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-muted: var(--muted);
  --color-hairline: var(--hairline);
  --color-surface-active: var(--surface-active);
  --color-surface-inset: var(--surface-inset);
  --color-surface-espresso: var(--surface-espresso);
  --color-accent: var(--accent);
  --color-accent-hover: var(--accent-hover);
  --color-disabled: var(--disabled);
  --color-alert: var(--alert);
  --color-success: var(--success);
  --color-ink-secondary: var(--ink-secondary-aaa);

  /* Enforce 0px corners as default across rectangular components */
  --radius-none: 0px;

  --font-sans: var(--font-saans), "Helvetica Neue", Helvetica, Arial, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

/* ==========================================================================
   3. BASE RENDERING, FOCUS & HAIRLINE DEFAULTS
   ========================================================================== */
@layer base {
  html {
    height: 100%;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }

  @media (prefers-reduced-motion: no-preference) {
    html { scroll-behavior: smooth; }
  }

  body {
    background: var(--background);
    color: var(--foreground);
    font-family: var(--font-saans), "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-weight: 400;
  }

  button:not(:disabled),
  [role="button"]:not(:disabled) {
    cursor: pointer;
  }

  /* Verbatim f13.com focus discipline (sharp 0px outline) */
  :focus-visible {
    outline: 1px solid var(--foreground);
    outline-offset: 1px;
  }

  /* Inputs swap their 0.5px border to #000000 instead of double-outlining */
  input:focus-visible,
  textarea:focus-visible {
    outline: none;
  }

  ::placeholder {
    overflow: visible;
    color: var(--muted);
  }
}

/* ==========================================================================
   4. F13 VERBATIM KEYFRAMES & SURFACE UTILITIES
   ========================================================================== */
@keyframes cap-pop  { 0% { opacity: 0; } to { opacity: 1; } }
@keyframes cap-fade { 0% { opacity: 0; } to { opacity: 1; } }
@keyframes fade-in  { 0% { opacity: 0; } to { opacity: 1; } }
@keyframes cap-draw {
  0% { stroke-dasharray: 1; stroke-dashoffset: 1px; }
  to { stroke-dasharray: 1; stroke-dashoffset: 0; }
}

.cap-pop  { animation-name: cap-pop; }
.cap-draw { animation-name: cap-draw; }
.cap-fade { animation-name: cap-fade; }

/* Architectural 96x80px Hero Drafting Grid */
.f13-drafting-grid {
  background-size: 96px 80px;
  background-image:
    linear-gradient(to right, var(--grid-line) 0.5px, transparent 0.5px),
    linear-gradient(to bottom, var(--grid-line) 0.5px, transparent 0.5px);
}

/* Solutions Dot-Matrix Stage Surface */
.f13-dot-stage {
  background-color: var(--surface-inset);
  background-image: radial-gradient(circle, var(--disabled) 1px, transparent 1.3px);
  background-size: 17.4px 17.4px;
}
@media (min-width: 48rem) {
  .f13-dot-stage {
    background-size: calc(100% / 56) calc(100% * 974 / 547 / 56);
  }
}

/* Zero-JS Height Accordion (700ms expo-out) */
.f13-accordion-body {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows var(--dur-accordion) var(--ease-expo-out);
}
.f13-accordion-body[data-open="true"] {
  grid-template-rows: 1fr;
}
.f13-accordion-body > div {
  overflow: hidden;
}

/* Reduced-Motion Overrides (1:1 parity) */
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  .cap-pop, .cap-draw, .cap-fade { animation: none !important; }
  .f13-accordion-body { transition-duration: 0.01ms !important; }
}
```

---

## 2. Typography Implementation & Optical Centering

### 2.1 Verbatim `Saans` Font Setup (Commercial License Path)
F13 loads **only 2 static WOFF2 weights** (`Saans-Regular` `400` and `Saans-Medium` `500`, v4.004 by Displaay Type Foundry) and applies a critical **`descent-override: 11.5%`** (trimming Saans' native `-290/1000` descender) so text aligns optically dead-center inside `24px`, `26px`, and `40px` hairline-bordered boxes:

```css
@font-face {
  font-family: "saans";
  src: url("/fonts/Saans-Regular.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  ascent-override: 101%;
  descent-override: 11.5%;
  line-gap-override: 0%;
}

@font-face {
  font-family: "saans";
  src: url("/fonts/Saans-Medium.woff2") format("woff2");
  font-weight: 500;
  font-style: normal;
  font-display: swap;
  ascent-override: 101%;
  descent-override: 11.5%;
  line-gap-override: 0%;
}

@font-face {
  font-family: "saans Fallback";
  src: local("Arial");
  ascent-override: 101.04%;
  descent-override: 29.01%;
  line-gap-override: 0%;
  size-adjust: 99.96%;
}

:root {
  --font-saans: "saans", "saans Fallback";
}
```

### 2.2 Open-Source / Hackathon Fallback Path (If `Saans` License Is Not Available)
If you do not hold a commercial `Saans` webfont license for your open-source hackathon repository, load **Inter** (`400`, `500` only) or **Geist Sans** (`400`, `500` only) via `next/font/google` and apply an equivalent metric-adjusted fallback + identical tracking:

```ts
// src/app/layout.tsx — Open-source optically calibrated fallback when Saans is unavailable
import { Inter } from "next/font/google";

const f13Sans = Inter({
  subsets: ["latin"],
  weight: ["400", "500"], // STRICTLY 400 and 500 only — never 600/700/800
  variable: "--font-saans",
  display: "swap",
});
```

### 2.3 Complete Tailwind v4 Utility Recipes for Every Type Token

| Semantic Type Role | Exact Tailwind v4 Class Recipe | Notes |
| :--- | :--- | :--- |
| **Landing Display H1 / Section H2** | `text-[20px] sm:text-[24px] leading-[1.13] sm:leading-[1.2] tracking-normal sm:tracking-[0.24px] font-normal` | Sentence case WITH terminal period (`Visualize anything.`). |
| **Editorial Page H1 (Blog / Jobs / Legal)** | `text-[20px] md:text-[24px] leading-[1.2] tracking-[0.4px] md:tracking-[0.24px] font-normal` | Sentence case, NO terminal period. |
| **Editorial Section H2** | `text-[20px] leading-[1.2] tracking-[0.4px] font-normal` | Used on blog sub-bands and numbered legal clauses. |
| **Hero Prompt Ticker / Modal H2** | `text-[16px] leading-[1.2] tracking-[0.32px] font-normal` | Stacked prompts scale inactive rows via `scale-75` (`12px`). |
| **Hero / Contact Subhead** | `text-[14px] sm:text-[12px] leading-[1.2] sm:leading-[1.28] sm:tracking-[0.24px] text-muted` | Use `text-ink-secondary` (`#595959`) inside app UI for AAA. |
| **Standard UI / Nav / CTA / Body** | `text-[12px] leading-[1.28] tracking-[0.24px] font-normal` | Default across 90% of controls. |
| **Inline Subheading (`h3`)** | `text-[12px] leading-[1.28] tracking-[0.24px] font-medium` | Only place weight `500` is used on standard light screens. |
| **Cookie / Dropdown UI** | `text-[12px] leading-[1.28] tracking-[0.34px] font-normal` | Slightly wider tracking for tight `26px` buttons. |
| **Footer Utility Links** | `text-[10px] leading-[1.2] tracking-[0.88px] font-normal` | Wide tracking replaces uppercase styling. |
| **Metadata / Tag / Form Label** | `text-[10px] leading-[1.2] tracking-[0.2px] text-muted` | `#announcements`, timestamps, input hints. |
| **Scroll Cue / Survey Step (Mob)** | `text-[8px] leading-[1.2] tracking-[0.88px] text-muted` | Static `Scroll Down`. |
| **CAD / Telemetry Micro-Readout** | `text-[6px] leading-[1.2] tracking-[0.12px] tabular-nums` | `done`, `60`, `Measuring 72 cm`, `Anchor S`. |
| **Nav Micro-Index / Blueprint** | `text-[4px] leading-[1.2] tracking-[0.08px] text-muted` | `(01)`, `(02)` inside desktop nav cells. |
| **Numbered Feature Prefix** | `inline-block w-[2.1ch] tabular-nums` | Locks `01`–`04` alignment across accordion headers. |

---

## 3. Verbatim SVG Asset Kit (Logos, Chevrons, Fiducials, Telemetry)

### 3.1 Primary F13 Mark (`/f13-mark.svg` — Aspect `15.0645 : 9.25862`)
```xml
<svg width="22" height="13.57" viewBox="0 0 15.0645 9.25862" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M15.0645 0V2.88701H0V0H15.0645Z" fill="currentColor"/>
  <path d="M5.91308 3.61928C2.64953 3.61928 0 6.15277 0 9.25862H3.02804C3.02804 8.0045 3.9785 6.50629 5.79533 6.50629H15.0645V3.61928H5.91308Z" fill="currentColor"/>
</svg>
```

### 3.2 Giant Watermark Lockup (`viewBox="0 2 980 229"` — Footer & Easter Egg)
```xml
<svg viewBox="0 2 980 229" class="h-auto w-full overflow-visible" aria-hidden="true">
  <defs>
    <linearGradient id="f13-mark-fade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="227.421">
      <stop offset="0" stop-color="#000" stop-opacity="0.035"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.1"/>
    </linearGradient>
    <linearGradient id="f13-letters-fade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="231">
      <stop offset="0" stop-color="#000" stop-opacity="0.035"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.1"/>
    </linearGradient>
  </defs>
  <path transform="translate(0 1.79)" fill="url(#f13-mark-fade)" d="M369.803 0V70.9141H0.0197848V0H369.803Z"/>
  <path transform="translate(0 1.79)" fill="url(#f13-mark-fade)" d="M145.167 88.901C65.0571 88.901 0.0197848 151.132 0.0197848 227.421H74.3481C74.3481 196.616 97.679 159.815 142.276 159.815H369.803V88.901H145.167Z"/>
  <path transform="translate(553.17 0)" fill="url(#f13-letters-fade)" d="M0 2.50747H142.516V25.7015H25.6843V99.3582H121.217V122.552H25.6843V228.493H0V2.50747Z"/>
  <path transform="translate(553.17 0)" fill="url(#f13-letters-fade)" d="M202.944 61.1194H155.021V41.0597C169.429 40.8507 180.287 39.7015 187.596 37.6119C194.904 35.5224 200.125 31.8657 203.257 26.6418C206.598 21.209 208.477 13.1642 208.895 2.50747H228.941V228.493H202.944V61.1194Z"/>
  <path transform="translate(553.17 0)" fill="url(#f13-letters-fade)" d="M347.983 231C332.113 231 318.122 228.179 306.011 222.537C293.9 216.687 284.399 208.537 277.508 198.09C270.826 187.433 267.485 175 267.485 160.791H294.109C294.109 169.985 296.301 178.134 300.686 185.239C305.072 192.343 311.336 197.881 319.48 201.851C327.624 205.821 337.02 207.806 347.67 207.806C358.111 207.806 367.403 206.03 375.547 202.478C383.69 198.925 389.955 194.015 394.34 187.746C398.725 181.478 400.918 174.269 400.918 166.119C400.918 156.925 398.516 149.194 393.714 142.925C389.12 136.448 382.542 131.642 373.98 128.507C365.628 125.373 356.022 123.806 345.164 123.806C336.185 123.806 329.398 123.91 324.805 124.119V102.493C330.234 102.493 335.559 102.597 340.779 102.806C350.384 102.806 359.05 100.821 366.776 96.8508C374.711 92.8806 380.871 87.5522 385.257 80.8657C389.642 74.1791 391.834 67.2836 391.834 60.1791C391.834 49.3134 387.553 40.4328 378.992 33.5373C370.639 26.6418 359.885 23.194 346.73 23.194C337.751 23.194 329.607 25.1791 322.299 29.1493C314.99 32.9104 309.248 38.1343 305.071 44.8209C300.895 51.2985 298.911 58.5075 299.12 66.4478H273.436C273.436 53.4925 276.464 42 282.519 31.9701C288.575 21.9403 297.137 14.1045 308.204 8.46269C319.48 2.8209 332.322 0 346.73 0C360.721 0 373.145 2.50746 384.004 7.52238C394.862 12.3284 403.215 19.2239 409.061 28.2089C415.117 37.194 418.145 47.4328 418.145 58.9254C418.145 71.6716 413.864 83.1642 405.303 93.403C396.741 103.433 386.092 109.597 373.354 111.896C389.433 112.522 402.379 117.955 412.194 128.194C422.217 138.224 427.228 151.075 427.228 166.746C427.228 179.284 423.887 190.463 417.205 200.284C410.523 209.896 401.231 217.418 389.328 222.851C377.426 228.284 363.644 231 347.983 231Z"/>
</svg>
```

### 3.3 Dark `#222222` Espresso Telemetry Schematic (`299 × 169`)
```xml
<svg viewBox="0 0 299 169" class="block h-full w-full bg-[#222222]" aria-hidden="true">
  <defs>
    <linearGradient id="fast-name" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#8c8c8c"/>
      <stop offset="1" stop-color="#8c8c8c" stop-opacity="0.5"/>
    </linearGradient>
  </defs>
  <line x1="105" y1="0" x2="105" y2="169" stroke="#595959" stroke-width="0.5" pathLength="1" class="cap-draw" style="animation-duration:900ms;animation-timing-function:cubic-bezier(0.16,1,0.3,1);animation-delay:0ms;animation-fill-mode:both"/>
  <line x1="195" y1="0" x2="195" y2="169" stroke="#595959" stroke-width="0.5" pathLength="1" class="cap-draw" style="animation-duration:900ms;animation-timing-function:cubic-bezier(0.16,1,0.3,1);animation-delay:120ms;animation-fill-mode:both"/>
  <line x1="1" y1="76.5" x2="299" y2="76.5" stroke="#595959" stroke-width="0.5" pathLength="1" class="cap-draw" style="animation-duration:900ms;animation-timing-function:cubic-bezier(0.16,1,0.3,1);animation-delay:240ms;animation-fill-mode:both"/>
  <line x1="1" y1="93.5" x2="299" y2="93.5" stroke="#595959" stroke-width="0.5" pathLength="1" class="cap-draw" style="animation-duration:900ms;animation-timing-function:cubic-bezier(0.16,1,0.3,1);animation-delay:360ms;animation-fill-mode:both"/>
  <text x="149.5" y="92.5" text-anchor="middle" font-size="22.17" letter-spacing="0.44" fill="url(#fast-name)" opacity="0.7">Espresso</text>
  <text x="107" y="34" font-size="4" letter-spacing="0.08" fill="#595959">y001</text>
  <text x="199" y="136" font-size="4" letter-spacing="0.08" fill="#595959">y002</text>
  <text x="82" y="116" font-size="4" letter-spacing="0.08" fill="#595959">++</text>
  <text x="228" y="45" font-size="4" letter-spacing="0.08" fill="#595959">++</text>
  <text x="67" y="73" font-size="4" letter-spacing="0.08" fill="#595959">x001</text>
  <text x="233" y="99" font-size="4" letter-spacing="0.08" fill="#595959">x003</text>
  <rect x="69" y="76" width="2" height="2" fill="#595959"/>
  <rect x="104" y="32" width="2" height="2" fill="#595959"/>
  <rect x="194" y="134" width="2" height="2" fill="#595959"/>
  <rect x="235" y="92" width="2" height="2" fill="#595959"/>
</svg>
```

### 3.4 UI Chevrons & Text-Glyph Controls
> **Rule:** Capabilities `(+)` / `(-)`, Survey `+` / `-`, Section corner `+` markers, Blog row `+`, and Modal close `×` are **plain text characters rendered in `Saans`**, NEVER custom SVGs.

```xml
<!-- Scroll Down & Select Dropdown Chevron (17x13) -->
<svg width="17" height="13" viewBox="0 0 17 13" fill="none" aria-hidden="true">
  <path d="M4 4L8.63 9L13 4" stroke="currentColor"/>
</svg>

<!-- Compact Version/Select Chevron (9x5, rotate-180 on open, 150ms) -->
<svg viewBox="0 0 9 5" class="h-[5px] w-[9px] transition-transform duration-150" fill="none" stroke="currentColor" aria-hidden="true">
  <path d="M0.5 0.5l4 3.5 4-3.5"/>
</svg>
```

---

## 4. Layout Grid, Breakpoints, Containers & Z-Index Stack

### 4.1 Breakpoint Architecture
| Breakpoint | Width | Key Layout Shift on `f13.com` |
| :--- | :--- | :--- |
| **Base (Mobile)** | `< 640px` | Split left/right mobile navbar (`Logo` \| `CTA + Menu`), `8px` outer gutters, `20px` display H1, stacked 1:1 Solutions cards. |
| **`sm:`** | `≥ 640px` | Centered floating 4-cell segmented navbar (`top-[33px]`), `24px` display H1, `12px` hero subhead, `20px` outer padding. |
| **`md:`** | `≥ 768px` | Primary desktop switch: 2-column editorial grids (`373px / 598px`), side-by-side Capabilities light+dark stages, auto-advancing 3-tab Solutions stage, `977px` editorial frame. |
| **`xl:`** | `≥ 1280px` | Landing padding narrows `86px → 20px` inside `max-w-[1013px]`, Capabilities left column widens `238px → 307px`, Espresso dark panel widens `266px → 299px`, `FooterLogo` locks to `229px` height. |

### 4.2 Canonical Container Archetypes
| Archetype | Tailwind v4 Classes | Effective Content Width | Structural Framing |
| :--- | :--- | :--- | :--- |
| **Landing Sections** | `mx-auto w-full max-w-[1013px] px-[8px] sm:px-5 md:px-[86px] xl:px-5` | `973px` at `xl:` | Full-bleed `border-b-[0.5px] border-hairline` between sections |
| **Editorial / Docs / Legal** | `px-[8px] md:mx-auto md:w-[977px] md:max-w-[calc(100%-40px)] md:px-0` | `977px` | `/blog` adds `md:border-x-[0.5px] md:border-hairline` full-height rails |
| **Survey / Blueprint Overlay** | `mx-auto w-full max-w-[776px] px-[16.666%] md:px-0` | `776px` | Full-height vertical rails at `calc(50% ± 388px)` desktop / `16.666%` mob |

### 4.3 Exact CSS Grid Templates
- **Capabilities Accordion Header:** `grid-cols-[191px_1fr_auto] md:grid-cols-[238px_1fr_auto] xl:grid-cols-[307px_1fr_auto]`
- **Capabilities Accordion Footer:** `grid-cols-[127px_1fr] md:grid-cols-[238px_1fr] xl:grid-cols-[307px_1fr]`
- **Solutions Desktop Tabs:** `grid-cols-3` (`pr-[36px]` per column)
- **Blog / Legal / Job Detail (2-Col Manifesto Ledger):** `md:grid-cols-[373px_598px]` (left title/meta/sticky kicker, right prose)
- **Blog Featured Row:** `md:grid-cols-[481px_253px_226px]` (`470×266` image \| title \| excerpt)
- **Blog Article Index Row:** `grid-cols-[32px_1fr_auto] md:grid-cols-[115px_555px_1fr_auto]`
- **Jobs Index Page / Row:** Page `md:grid-cols-[308px_666px]`; Row `md:grid-cols-[369px_87px_1fr_auto]`

### 4.4 Z-Index Layer Stack
| Layer | Class | Elements |
| :--- | :--- | :--- |
| `-10` | `-z-10` | Hero architectural `96×80px` grid, `+` crosshairs, stray `8×8px` yellow square |
| `-1` | `z-[-1]` | Background blueprint wireframe watermark |
| `1` | `z-[1]` | Hero central 4-dot SVG stage, prompt conveyor, inline waitlist bar |
| `2` | `z-[2]` | Hero `<h1>` and subtitle above the `1103×862` radial white grid mask |
| `20` | `z-20` | Fixed top `<nav>` (`SiteHeader`), dropdown menus (`VersionMenu`), easter-egg plotter overlay |
| `50` | `z-50` | `CookieConsent` (`fixed bottom-4 right-4`), `WaitlistModal` (`bg-black/30`), full-screen Survey |

---

## 5. Website Blueprints: Page-by-Page 1:1 Specifications

### 5.1 Homepage (`/`) — Exact Vertical Cadence
```text
[ Fixed Floating Nav: top 33px, z-20, 40px tall, 0.5px #8C8C8C border ]
===========================================================================
SECTION 1: #top (Hero — min-h-svh, border-b 0.5px #8C8C8C)
  BG (-z-10): 96x80px grid + proximity '+' field + 8x8px #FFCF22 square
  Halo:       1103x862px radial-gradient(closest-side, #fff 55%, transparent)
  Header:     24px "Visualize anything." + 12px #8C8C8C 2-line subhead
  Stage:      1:1 square (clamp(254px, 100svh-530px, 529px)) 0.5px #8C8C8C
              + 4 outer #000 dots (9px desktop, offset -24px X / -18px,-17px Y)
  Ticker:     5-slot stacked prompt conveyor (16px active -> 12px @ 0.6 -> 0.2)
  #join:      [ name@company.com (298x40) | Join waitlist (#FFCF22, 40h) ]
  Bottom:     Static 8px "Scroll Down" + 17x13 chevron (score "(N)" right)
---------------------------------------------------------------------------
SECTION 2: #capabilities (scroll-mt 81px, border-b 0.5px #8C8C8C)
  Header:     2-col: Left ("Capabilities" #8C8C8C + "Clean, true-to-spec visuals.")
                     Right (12px prose)
  Accordion:  4 rows (01-Fast, 02-Accurate, 03-On brand, 04-Editable), 0.5px rules
              Expanded row:
                Left:  aspect-[667/376] #F0F0F0 interactive SVG stage
                Right: aspect-[667/376] 299px #222222 live SVG telemetry panel
                Foot:  [+]  24px statement copy                         [+]
  Bottom:     Row of 4 '+' architectural crosshairs aligned to grid rails
---------------------------------------------------------------------------
SECTION 3: #solutions (scroll-mt 81px, border-b 0.5px #8C8C8C)
  Header:     2-col: Left ("Solutions" #8C8C8C + "Where information meets design.")
                     Right (12px prose)
  Stage:      Desktop aspect-[974/547] dot-matrix #F5F5F5 + 4 black dots
              + 1.5px bottom progress track (#D9D9D9 track / #000 active bar)
  Tabs:       3-col clickable selector (auto-advances every 4000ms)
              (Mobile < md: vertical stack of 3 static 1:1 square cards)
---------------------------------------------------------------------------
SECTION 4: #contact (pt 70px, pb 86px)
  Header:     Centered 24px "Get in touch." + 12px #8C8C8C subtitle
  Form Box:   528x141px 0.5px #8C8C8C box:
              Top: flex-1 textarea ("Type your message here...")
              Bot: 40px row [ email input (10px) | Send (#FFCF22) ]
---------------------------------------------------------------------------
SECTION 5: <footer>
  Band 1:     Full-bleed border-y 0.5px; 3 internal horizontal hairlines
              (30.88%, 38.73%, 69.7%); giant 980x229 interactive FooterLogo
  Band 2:     mt 15px border-t 0.5px, h 59px:
              Left: 15x9.26 mark | Right: 10px links + 10x10 X/LI/IG icons
===========================================================================
```

### 5.2 Editorial Manifesto / Blog Article Layout (`/blog/[slug]`, `/jobs/[slug]`, `/privacy`, `/terms`)
- Full-bleed **`0.5px solid #8C8C8C` horizontal rules** partition every thematic section into a Swiss newspaper ledger.
- Inside each band, content locks to the `977px` container with **`md:grid-cols-[373px_598px]`**:
  - **Left Column (`373px`):** Section heading (`Announcing F13`, `Why vector graphics`, `What's coming` at `20px`–`24px`) OR muted `10px` tag (`#announcements`) OR legal `VersionMenu` dropdown (`Version 0.1`).
  - **Right Column (`598px`):** Band 1 carries the `24px` muted `#8C8C8C` lead deck; subsequent bands carry crisp `12px` `#000000` prose paragraphs (`leading-[1.28] tracking-[0.24px]`).
- Blog Index (`/blog`) adds continuous **`md:border-x-[0.5px] md:border-hairline`** vertical rails down the `977px` frame, a `24px`-tall hairline search/sort utility strip (`1 Article | Search | Sort by`), and numbered rows (`01 | Title | #announcements | +`).

---

## 6. UI Component Library (Exact Dimensions, States & Tailwind Recipes)

### 6.1 Floating Segmented Top Navigation Bar (`SiteHeader`)
- **Desktop (`sm:flex justify-center`):** Fixed `top-[33px] z-20`, single `h-[40px]` strip (`border-[0.5px] border-hairline bg-background`, `0px` corners).
  - Logo cell: `flex w-[50px] items-center justify-center border-r-[0.5px] border-hairline` (no hover bg).
  - Link cells (`Blog`, `Contact us`): `flex w-[120px] items-center justify-between border-r-[0.5px] border-hairline pl-[8px] pr-[9px] text-[12px] tracking-[0.24px] transition-colors duration-150 hover:bg-surface-inset`, with right-aligned **`4px` micro-index** `<span className="text-[4px] leading-[1.2] tracking-[0.08px] text-muted">(01)</span>`.
  - Primary Yellow CTA: `flex h-full items-center bg-accent px-[16px] text-[12px] tracking-[0.24px] text-foreground hover:bg-accent-hover` (**`0ms` instant hover snap** — intentionally omits `transition-colors`!).
- **Mobile (`sm:hidden`):** `top-[8px] px-[8px] flex justify-between`. Left `50×40px` logo cell; right joined `[ CTA (#FFCF22) | Menu (75×40px #FFF) ]`. Clicking `Menu` mounts a `0ms` vertical dropdown stack (`40px` cells) directly beneath.

### 6.2 Joined Inline Input + Yellow CTA (`#join` / Prompt Bar)
```html
<form class="inline-flex h-[40px] items-stretch">
  <input
    type="email"
    placeholder="name@company.com"
    class="h-full w-[187px] md:w-[298px] rounded-none border-[0.5px] border-r-0 border-hairline bg-background px-[10px] text-[12px] leading-[40px] tracking-[0.24px] text-foreground placeholder:text-muted focus:border-foreground"
  />
  <button
    type="submit"
    class="grid h-full shrink-0 place-items-center rounded-none border-[0.5px] border-hairline bg-accent px-[16px] text-[12px] tracking-[0.24px] text-foreground hover:bg-accent-hover disabled:bg-disabled"
  >
    <!-- Zero-layout-shift width reservation trick from f13.com -->
    <span class="invisible col-start-1 row-start-1" aria-hidden="true">Join waitlist</span>
    <span class="col-start-1 row-start-1">Join waitlist</span>
  </button>
</form>
```

### 6.3 4-Dot Framed Specimen Stage (Hero Lightbox vs. Deck Specimen Tray)
```html
<!-- Website / App Interactive Stage (Outer Black Registration Dots) -->
<div class="relative mx-auto aspect-square w-[min(529px,100vw-60px)] md:w-[clamp(254px,100svh-530px,529px)] border-[0.5px] border-hairline bg-background">
  <span aria-hidden="true" class="pointer-events-none absolute -left-[24px] -top-[18px] size-[6px] md:size-[9px] rounded-full bg-foreground" />
  <span aria-hidden="true" class="pointer-events-none absolute -right-[24px] -top-[18px] size-[6px] md:size-[9px] rounded-full bg-foreground" />
  <span aria-hidden="true" class="pointer-events-none absolute -left-[24px] -bottom-[17px] size-[6px] md:size-[9px] rounded-full bg-foreground" />
  <span aria-hidden="true" class="pointer-events-none absolute -right-[24px] -bottom-[17px] size-[6px] md:size-[9px] rounded-full bg-foreground" />
  <!-- Sanitized SVG Viewport -->
</div>
```

### 6.4 Capabilities Accordion (`01 - Fast` .. `04 - Editable`)
- Row button: `grid w-full min-h-[36px] grid-cols-[191px_1fr_auto] md:grid-cols-[238px_1fr_auto] xl:grid-cols-[307px_1fr_auto] items-baseline py-[10px] text-left border-b-[0.5px] border-hairline`.
- Index + Title: `text-[20px] md:text-[24px] leading-[1.2] tracking-[0.24px]` with `<span className="inline-block w-[2.1ch] tabular-nums">01</span> - Fast`.
- Collapsed Tagline: `text-[12px] text-muted transition-opacity duration-300` (`opacity-0` when open, `opacity-100` when closed).
- Toggle Indicator: Plain Saans text `(-)` / `(+)` at `12px`, **`0ms` instant swap**.
- Expandable Body: `.f13-accordion-body` (`grid-template-rows: 0fr → 1fr`, `700ms cubic-bezier(0.16, 1, 0.3, 1)`), holding the side-by-side `#F0F0F0` primary stage (`aspect-[667/376] flex-1`) + `#222222` dark Espresso telemetry panel (`aspect-[667/376] md:w-[266px] xl:w-[299px]`), `gap-[8px] md:gap-[16px]`.

### 6.5 Cookie Consent Dialog (`fixed bottom-4 right-4 z-50`)
- Sharp `w-[min(315px,calc(100vw-2rem))] bg-background`, **`0ms` instant mount/unmount**.
- Header: `flex h-6 items-center justify-between border-[0.5px] border-hairline pl-2 pr-2` — `Cookie settings` (`12px` `#000`) + `Customize` / `Back` (`10px` `#8C8C8C`, `transition-opacity duration-150 hover:opacity-40`).
- Body: `border-x-[0.5px] border-hairline py-4 pl-2 pr-6 text-[12px] leading-[1.28] tracking-[0.34px] text-muted`.
- Footer (50/50 split, `h-[26px]`, zero gap):
  - Left: `bg-foreground text-background transition-opacity duration-150 hover:opacity-80` (`Reject All`).
  - Right: `bg-accent text-foreground transition-colors duration-150 hover:bg-accent-hover` (`Accept All` / `Save settings`).

### 6.6 Dual-Modality Vector / Photo Split-Comparison Slider (Deck → App Component)
Modeled pixel-for-pixel on F13 Deck Slides `02/06` and `03/06` for apps using Espresso's `photo: true` (`generated_image` aligned PNG):
- **Top-Right Prompt Bar:** Sharp `0px`-radius `#222222` (app) / `#222521` (deck) bar, `h-[29px] px-[14px] text-[12px] text-white`, positioned directly above the top-right edge of the artboard.
- **Full-Height Vertical Seam:** `1px solid #000000` (app) / `#677B76` (deck) running top-to-bottom across the artboard (`clip-path: inset(0 ${100 - pct}% 0 0)` on the aligned photo layer over the exact same SVG bounding box).
- **Drag Handle:** Sharp `0px`-radius square (`12×12px` desktop / `28×28px` touch hitbox) centered vertically on the seam, filled **`#FFCF22`** (`#F2C65A` in deck), `0.5px solid #000000` stroke, `cursor-ew-resize`, `touch-action: none`, keyboard `ArrowLeft`/`ArrowRight` accessible (`role="slider"`).

### 6.7 Full-Screen 5-Step Datum-Rail Survey / Onboarding Flow
- Triggered on waitlist submit (`max-w-[776px]`, vertical `0.5px` framing rails at `calc(50% ± 388px)`).
- Shifts the entire step stack via `margin-top: calc(var(--anchor) - activeIdx * var(--row-h))` (`--anchor: 272px` mob / `414px` desk; `--row-h: 29.33px` mob / `55px` desk; `transition: margin-top 300ms cubic-bezier(0.4, 0, 0.2, 1)`) so the active prompt stays locked to a single horizontal eye-line!
- Marks active row with a `12px` solid `#000000` circle centered on the left vertical rail; turns completion heading `#0ABC39`.

### 6.8 Complete Interactive States Table
| Element | Rest | Hover | Focus | Active / Disabled / Error |
| :--- | :--- | :--- | :--- | :--- |
| **Primary CTA (`#FFCF22`)** | `bg-accent text-foreground` | `bg-accent-hover` (`#FFDC5E`, `0ms` nav / `150ms` cookie) | `1px solid #000`, `offset 1px` | Disabled: `bg-disabled` (`#D9D9D9`), no press scale |
| **Secondary / Nav Cell** | `bg-background border-[0.5px] border-hairline` | `bg-surface-inset` (`#F5F5F5`, `150ms`) | `1px solid #000`, `offset 1px` | Active dropdown item: `bg-surface-active` (`#F0F0F0`) |
| **Dark Action (`Reject All`)** | `bg-foreground text-background` | `opacity-80` (`150ms`) | `1px solid #000`, `offset 1px` | Zero border-radius |
| **Text Input / Textarea** | `border-[0.5px] border-hairline` | — | `outline-none border-foreground` (`#000`) | Error message below in `text-alert` (`#FF1F17`, `role="alert"`) |
| **Radio / Checkbox** | `12px`, `0.5px #8C8C8C` | — | `1px solid #000` | Checked: solid `#000000` fill (`accent-foreground`) |
| **Bézier Handle** | `6×6px` `#F5F5F5`, `0.5px #595959` | `cursor-grab` (`16–24px` hitbox) | `1px solid #000` | Dragging: `cursor-grabbing`, `touch-action: none` |

---

## 7. Motion Design, Grid Engine & Micro-Interactions (`f13-motion.ts`)

### 7.1 Drop-In Motion & Math Module (`src/lib/f13-motion.ts`)
Contains F13's exact easing tuples, duration scale, `useSyncExternalStore` reduced-motion hook, smoothstep radial falloff, top-to-bottom spatial scanline stagger, and inverse-cubic line arrival math — verbatim from `f13.com`'s live bundles:

```ts
import { useSyncExternalStore } from "react";

export const F13_EASE = {
  /** Signature Swiss drafting glide (accordion, prompt conveyor, font drum, schematic draw) */
  expoOut: [0.16, 1, 0.3, 1] as const,
  /** Technical dimension line & numeric counter deceleration */
  cubicOut: [0.33, 1, 0.68, 1] as const,
  /** Standard utility hover, crossfades, survey datum shift, chevron rotate */
  ui: [0.4, 0, 0.2, 1] as const,
  /** Field fade-out, element pop-in */
  out: [0, 0, 0.2, 1] as const,
  /** Magnetic capture suction */
  in: [0.4, 0, 1, 1] as const,
} as const;

export const F13_DURATION = {
  instant: 0,
  fast: 0.15,      // Nav cell hover, cookie buttons, social icons, chevron
  field: 0.2,      // Grid crosshairs, anchor reveal, yellow square spawn
  base: 0.3,       // Hero/Solutions SVG crossfade, tagline fade, survey step
  pop: 0.32,       // Vector primitive pop-in
  fade: 0.5,       // Specimen fade
  ticker: 0.6,     // Prompt conveyor slide, width line draw, grid zoom
  accordion: 0.7,  // Capabilities CSS grid-template-rows expand/collapse
  count: 0.8,      // Numeric measurement count-up
  draw: 0.9,       // Dark Espresso schematic crosshair draw, font drum travel
  chain: 1.2,      // Vertical dimension chain draw, woofer pulse
  trailHold: 2.0,  // Crosshair hover departure ghost-trail delay
  dwellHero: 3.0,  // Hero auto-advance dwell
  dwellTab: 4.0,   // Solutions auto-advance dwell
} as const;

/** Optional Framer Motion presets (strictly monotonic, zero overshoot) */
export const F13_TRANSITIONS = {
  uiSnap:        { duration: F13_DURATION.fast,      ease: F13_EASE.ui },
  crossfade:     { duration: F13_DURATION.base,      ease: F13_EASE.ui },
  tickerShift:   { duration: F13_DURATION.ticker,    ease: F13_EASE.expoOut },
  accordion:     { duration: F13_DURATION.accordion, ease: F13_EASE.expoOut },
  schematicDraw: { duration: F13_DURATION.draw,      ease: F13_EASE.expoOut },
  dimensionDraw: { duration: F13_DURATION.chain,     ease: F13_EASE.cubicOut },
  /** Critically damped spring for interruptible gesture drawers/sliders */
  gestureSpring: { type: "spring" as const, stiffness: 220, damping: 32, mass: 1 },
} as const;

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
const subscribeReduced = (cb: () => void) => {
  const mql = window.matchMedia(REDUCED_QUERY);
  mql.addEventListener("change", cb);
  return () => mql.removeEventListener("change", cb);
};

export function useF13ReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED_QUERY).matches,
    () => false
  );
}

/** Exact f13.com smoothstep radial falloff (Crosshairs: core=0, R=246; FooterLogo: core=8, R=90) */
export function f13SmoothstepFalloff(dist: number, core: number, radius: number): number {
  if (dist <= core) return 1;
  if (dist >= radius) return 0;
  const t = (dist - core) / (radius - core);
  return 1 - t * t * (3 - 2 * t);
}

/** Exact f13.com cubic ease-out curve (2.03 s stopwatch & cm readouts) */
export const f13EaseOutCubic = (p: number): number =>
  1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);

/** Inverse-cubic arrival timestamp so dimension callouts trigger the exact frame a line reaches them */
export const f13CubicLineArrivalMs = (
  chainDelayMs: number,
  chainDurationMs: number,
  fractionAlongLine: number
): number =>
  chainDelayMs + chainDurationMs * (1 - Math.pow(1 - fractionAlongLine, 1 / 3));

/** Top-to-bottom spatial scanline stagger for SVG vector primitive assembly */
export function f13SpatialStagger(
  tops: number[],
  artboardHeight: number,
  { baseDelay = 200, sweepMs = 1100, minStepMs = 28 } = {}
): number[] {
  const delays: number[] = [];
  let prev = -Infinity;
  for (const { i, top } of tops
    .map((top, i) => ({ i, top }))
    .sort((a, b) => a.top - b.top)) {
    prev = Math.max(baseDelay + (Math.max(0, top) / artboardHeight) * sweepMs, prev + minStepMs);
    delays[i] = prev;
  }
  return delays;
}
```

### 7.2 Interactive Architectural Background Grid & Ghost-Trail Recipe
To reproduce `f13.com`'s iconic living drafting background at 1:1 fidelity (pure DOM + CSS, zero Canvas 2D overhead):
1. **Grid Plane:** Full-bleed `absolute inset-[-50%] f13-drafting-grid` (`96×80px` cells, `0.5px`, `rgba(140,140,140,0.16)`), anchored to `(width - 1728) / 2` via `backgroundPosition`.
2. **Intersection Crosshairs (`<span>+</span>`, `12px`, `#8C8C8C`, `transition: opacity 200ms ease-out`):**
   - Compute base zone opacity around hero content boxes (`zone = 0.25 + 0.75 * min(1, distToBox / 110)`).
   - On passive `mousemove` (1 rAF/frame), evaluate `s = f13SmoothstepFalloff(hypot(x - mx, y - my), 0, 246)`:
     - When `s > 0`: set `transitionDelay = "0ms"`; **pre-placed visible `+` fade OUT** (`zone * (1 - s)`), **hidden `+` fade IN** (`zone * s`) — creating F13's signature XOR optical inversion field.
     - When `s === 0` after being hot: set **`transitionDelay = "2000ms"`** and restore resting opacity (`plus ? zone : 0`), leaving a clean 2-second architectural ghost trail!
3. **Optional Stray Yellow Square (`8×8px` `#FFCF22`):** Pin to a lower-left grid intersection; optional magnetic capture (`R = 96px`, `180ms ease-in` toward cursor with `scale(0.3)` + `opacity: 0`).

### 7.3 Prompt Conveyor, Solutions Progress & Smooth Wheel Specs
- **Hero Prompt Conveyor (`600ms cubic-bezier(0.16, 1, 0.3, 1)`):** Measure tallest prompt height `m` in hidden CSS grid cell `(1,1)` via `ResizeObserver`. Position 5 relative slots (`-1` exiting `y: -44, op: 0`; `0` active `y: 0, scale: 1, op: 1`; `+1` `y: m+15, scale: 0.75, op: 0.6`; `+2` `y: 1.75m+30, scale: 0.75, op: 0.2`; `+3` entering `y: 2.5m+99, scale: 0.75, op: 0`). Dwell `3000ms`; crossfade SVG `300ms`.
- **Solutions Progress Carousel:** `requestAnimationFrame` advances `progress += dt / 4000` (`1.5px` `#000` bar inside `#D9D9D9` 33.33% track), pausing on offscreen (`IntersectionObserver`), pointer hover, or reduced motion; clicking a tab resets `progress = 0` with a **`1500ms` pause hold**.
- **Desktop Smooth Scroll & Capabilities Lock (Optional on Marketing Site; Disable inside App Workspace):** Lerp wheel delta at `y += (target - y) * 0.22` (snap `< 0.5px`; disabled on coarse pointer & reduced motion). Lock Capabilities within `±20%` viewport center (`150px` delta threshold, `500ms` cooldown, `900px` inertia absorber, `800ms` release tail; one-time release after item `04`).

---

## 8. 1:1 On-Brand Application UI Architecture (Desktop + Mobile Fingertip Shell)

When extending F13 from a marketing site into a **full interactive application** — specifically **Fingertip** (*"Feel diagrams, images, and maps with your fingertips"* powered by F13 Espresso + Gradium Voice + Gemini + Tavily) — apply F13's drafting workbench grammar directly to every app surface.

### 8.1 Brand Mark (`H5`), Co-Branding Lockup & Verbal Adaptation
- **Shipped Fingertip H5 Brand Mark:** Rendered across `FingertipMark` (`apps/web/src/components/F13Icons.tsx`), `apps/web/public/favicon.svg`, and Android adaptive launcher icons (`ic_launcher_foreground.xml` / `ic_launcher*.xml`) — an Espresso hand rotated `-18deg` touching a `#FFCF22` Signal Yellow contact orb (`r="5.6"`) and tactile sonar arc (`#111111` / `currentColor` ink on `#FFFFFF`). Never mutate or tint F13's dual-bar mark; separate partner marks with a `0.5px solid #8C8C8C` vertical divider where co-branded.
- **Hero Statement (F13 Voice):** `Feel any diagram.` / `Tactile vector graphics, contour haptics, and fingertip-synced voice powered by F13 Espresso.`
- **Feature Taxonomy (Zero Emojis):** `01 - Capture` · `02 - Trace` · `03 - Listen` · `04 - Print`.

### 8.2 Desktop & Reference Workbench Pattern (Secondary Routes & Full-Chrome Views)
> [!NOTE]
> **Shipped Primary `/` Shell vs. Reference Workbench:** Starting in `77e4429`, Fingertip's primary `/` Explore route ships the ultra-minimal **Always-On Hands-Free Full-Viewport Shell (§8.3)** (`44px` slim header + `Menu` drawer with `Always-on microphone: On/Off` + `>88%` [~95%] full-height tactile canvas + razor-thin `4px` always-on voice status hairline — zero bottom speech button, zero 4-tab bottom dock, zero inline prompt bar, zero `#222222` narration strip, zero control chrome clutter). The 3-zone workbench diagram below remains the reference layout for full-chrome secondary routes (`/feel/:id` Register B specimen tray + Region list, `/lens`, `/maps`, `/commons`, and `/stage` localized dark projector).

```text
+------------------------------------------------------------------------------+
| [ H5 Mark | Fingertip                                               | Menu ] |  <- Slim 44px 0.5px bar (primary `/` shell)
+-----------------------------------------------------+------------------------+
|  ● (-24,-18)                           ● (+24,-18)  | ESPRESSO ENGINE [#222] |
|  +-----------------------------------------------+  | model: espresso        |
|  |         [ How does blood move...? ] (#222)    |  | paths: 22 · regions: 8 |
|  |                                               |  | haptic: 2-tier + ink   |
|  |       SANITIZED F13 ESPRESSO SVG CANVAS       |  | voice: gradium ws/rest |
|  |         Vector  |■ #FFCF22|  Aligned Photo    |  | [ 1px live waveform ]  |
|  |                                               |  +------------------------+
|  |  The human heart in frontal section           |  | REGIONS      (01) / 08 |
|  |  Blood low in oxygen comes in on the right... |  | ---------------------- |
|  +-----------------------------------------------+  | 01 - Aortic arch   (-) |
|  ● (-24,-17)                           ● (+24,-17)  | Carries oxygen-rich    |
|                                                     | blood from the left    |
|  ============= 4px always-on voice hairline ======  | ventricle.             |
+-----------------------------------------------------+------------------------+
```

- **Primary Specimen Canvas (Secondary Views & `/feel/:id`):** `#F0F0F0` tray or `#FFFFFF` hairline box framed by 4 `#000000` corner registration dots (`9px`, or Register B `#EFF0ED` tray + 4 inner `#20231F` dots on `/feel/:id`), displaying the sanitized Espresso SVG + optional `#FFCF22`-handled Vector/Photo split slider (`photo: true`).
  - **Active Touched Region Highlight:** Replace soft blurs with crisp `3px` **`#FFCF22`** active contour stroke + `0.5px` `#000000` outline + **exposed square Bézier anchor nodes** (`6×6px` `#F5F5F5`, `0.5px #595959`) + a hairline coordinate crosshair (`x 412 · y 208`).
- **Right Utility Rail (Secondary Views / Postcards):** Optional dark `#222222` telemetry panel (localized on `/stage` or supporting cards) and Semantic Regions Accordion / Accessible Region List (`#FFFFFF`, `700ms expo-out`).

### 8.3 Shipped Primary `/` Always-On Voice-First Tactile Shell (`77e4429` — Mobile & Desktop)
Blind and visually impaired users orient by **physical screen edges** and need zero visual clutter competing with fingertip geometry — F13's flush `0px`-radius minimalism delivers maximum touch real estate:

1. **Slim Top Bar (`44px`, `border-b-[0.5px] border-hairline`, pure `#FFFFFF`):** Left `[H5 Mark + Fingertip]` home link (`1 <svg>`), right `[Menu]` button (`>= 48×44px`). Opening `Menu` presents a native `<dialog>` drawer consolidating `Type what to feel`, 7 workspace links (`Explore`, `Lens`, `Maps`, `Commons`, `Stage`, `Tactile postcard`, `Download APK`), Language (`EN` / `DE`), `Voice settings` (`AccessibilityDrawer`: Language, Speech Verbosity `concise`/`detailed`, Speech Rate `0.8×–2.5×` — zero theme radios, zero screen curtain toggle), `Always-on microphone: On/Off`, `Mute voice`, `Export DIN 32976 / STL`, and `Unlock live generation`.
2. **Full-Viewport Tactile SVG Stage (`> 88%` [~95%] viewport height, `fillHeight`, `showControls={false}`, `touch-action: none`):** Pure `#FFFFFF` paper canvas (`[data-ft-plate-stage="true"]`) running `simplifySvgForTactileDisplay` + `autoFrameSvgViewBox` so rendered SVGs on `/` have bold outer contours, crisp interior structural dividers, and **`textCount === 0`** (no `<text>`/`<tspan>` clutter, zero bottom speech button, zero depth radiogroup, zero photo slider, zero inline Region list).
3. **Razor-Thin `4px` Always-On Voice Hairline (`h-[4px]`, `<= 8px`, flush to bottom, `data-voice-agent-indicator="true"`, `aria-hidden="true"`):** Pure visual status cue (`#FFCF22` armed/listening/speaking, `#111111` busy, hairline paused) with zero tap chrome — hands-free microphone auto-arms after first user gesture / session voice onboarding via Gradium STT/TTS (`WS -> REST WAV -> HTML5 Audio -> Web Speech` cascade, anti-echo guard, PCM RMS silence turn end) and conversational Gemini 4 `VOICE_AGENT_TOOLS` routing (`extractDrawableSubject` / `isExplicitTactileFeelIntent`). Zero bottom speech button, zero 4-tab bottom dock, and zero visible `#222222` narration strip on `/`.
4. **Pixel 11 Pro / Android 16 System Bars (`MainActivity.kt`):** Pure white (`#FFFFFF`) status & navigation bars with dark system icons (`isAppearanceLightStatusBars = true`, `isAppearanceLightNavigationBars = true`) and `systemBars | displayCutout | ime` window insets so the WebView never clips beneath the camera cutout or gesture bar.

### 8.4 Honest Async UX for Non-Streaming Espresso Generation
Because Espresso is stateless and **non-streaming** (`stream: true` returns HTTP `400`, drawings can take `3–45+ s`, timeout budget `300 s`, rate limit `2 req/s`), **never** render generic spinners or fake progress bars:
- **Drafting Canvas State:** Display `#F5F5F5` mat with animating `0.5px` `.cap-draw` construction axes, sparse `+` markers, and a live 60fps tabular stopwatch bottom-left: **`0.00 s` → `3.84 s` → `4.12 s done`** (`#0ABC39`).
- **4-Stage Hairline Pipeline Strip:** `01 - Analyze` *(Gemini)* → `02 - Ground` *(Tavily)* → `03 - Espresso` *(SVG)* → `04 - Sanitize` *(allowlist + regions)*. Active stage shows a crisp `4×4px` `#FFCF22` indicator square; completed stages show `(+)`; pending stages stay `#8C8C8C`.
- **Blind-First Espresso Defaults (`applyTactileOutlinePromptStyle`):** Tactile prompts default to `labels: false` (`TACTILE_SILHOUETTE_DIRECTIVE`: tall 9:16 vertical raised-line drawing on pure white with bold unbroken outer outline, 4–8 crisp thinner interior structural landmark lines, and zero text clutter); callers can opt into `labels: true`, `language` (55 languages), `photo: true`, or a single base64 `image_url` reference image (`<= 5 MB`, Drawing mode).
- **F13-Voice Error Boxes (`border-[0.5px] border-alert text-alert px-[10px] py-[8px] text-[12px]`):**
  - `400`: `Invalid request or reference image. Use a PNG, JPEG, or WebP file up to 5 MB.`
  - `413`: `Request exceeds 8 MB limit. Capture or upload a smaller image.`
  - `422`: `Cannot draw this request. Name a concrete object, diagram, chart, or map.`
  - `429`: `Rate limit reached. Retrying in 2 s.`
  - `502`/`504`: `Generation did not complete. Retry.` + sharp `#FFCF22` `Retry` cell.
- **Swell-Paper A4 Thermal Export View:** Exact A4 / US Letter aspect frame mounted in the 4-dot `#F0F0F0` tray showing pure `#000000` carbon strokes + geometric hatches on `#FFFFFF`, corner crop marks, bottom-left Swiss spec block (`The human heart · A4 · 300 DPI · DIN 32976 Marburg Medium · F13 Espresso`), and `[ A4 ] [ Letter ] | [ Download SVG ] [ Print Swell-Paper (#FFCF22) ]`.

---

## 9. Accessibility, Pure Light-Paper Lock & Pre-F13 Migration

### 9.1 Bridging `f13.com` Minimalism to WCAG AAA Accessibility (Shipped `f13-signature` Lock)
`f13.com`'s `#8C8C8C` on `#FFFFFF` has a `3.37 : 1` contrast ratio (passes non-text UI hairlines, fails AA `4.5 : 1` body text). Apply these calibrations inside the app so it looks **100% F13** while meeting **WCAG AAA**:
1. **Pure `f13-signature` Light-Paper Lock (`c50c8f2` Shipped State):** All Fingertip app routes lock strictly to `f13-signature` (`#FFFFFF` canvas, `color-scheme: light`, `rgb(255, 255, 255)` even under OS dark mode) in `a11yStore.ts`, `AccessibilityDrawer.tsx`, and `f13.css`. Multi-theme dark switchers (`obsidian-gold-aaa`, `amber-night`) and in-app OLED Screen Curtain toggles were intentionally removed from the shipped UI so visual contrast, Android system bars, and tactile contours stay 100% crisp F13 paper (eyes-closed privacy uses OS-native TalkBack/VoiceOver Screen Curtain; `/stage` retains localized `#222222` projector dark mode).
2. **Readable Secondary Text Token (`--ink-secondary-aaa: #595959`):** Already native to F13's own codebase (`FooterLogo` & Espresso panels), delivering **`7.0 : 1` AAA** on `#FFFFFF`. Keep `#8C8C8C` strictly for decorative `0.5px` hairlines and grid `+` marks (`aria-hidden="true"`).
3. **Low-Vision Focus Ring (App Override):** Upgrade `:focus-visible` inside interactive app controls to a sharp `0px`-radius **`2px solid #000000`** outer outline with a **`2px` `#FFCF22` inner ring** — unmistakable and 100% faithful to F13 geometry.
4. **Reference / Post-Hackathon High-Contrast CSS Pattern (`data-contrast="high"` — not exposed as a live toggle in `c50c8f2`):**
   ```css
   [data-contrast="high"] {
     --muted: #000000;
     --hairline: #000000;
     --surface-active: #ffffff;
     --surface-inset: #ffffff;
     --ink-secondary-aaa: #000000;
   }
   [data-contrast="high"] * {
     font-weight: 500;
   }
   /* Collapses UI strictly to #000000 / #FFFFFF / #FFCF22, bumps borders to 2px,
      enforces >= 16px body size, hides background grid, disables decorative motion */
   ```

### 9.2 Refactoring Pre-F13 Fingertip Draft Assets to 1:1 F13 CI
| Legacy Draft Asset (`docs/brand/*`, `README-masterpiece.md`) | Required 1:1 F13 Replacement |
| :--- | :--- |
| Cobalt `#2563EB` + Amber `#D97706` gradient palette | Pure `#FFFFFF` / `#F0F0F0` / `#222222` / `#000000` + surgical `#FFCF22` |
| Rounded `rx="20"` / `rx="52"` glassmorphic cards & icon tiles | Sharp `0px` frames with `0.5px #8C8C8C` hairlines & 4 `#000000` corner dots |
| Soft radial amber fingertip ripple glow | Crisp `3px #FFCF22` path stroke + exposed `6×6px` square Bézier nodes + `0.5px` crosshair |
| Emoji section headers (`⚡`, `📳`, `🎙️`, `🖨️`) | Zero emojis; numbered `01 - Capture`, `02 - Trace`, `03 - Listen`, `04 - Print` |
| Wide-tracked all-caps wordmark (`FINGERTIP`) | Sentence-case `Saans` Medium 500 (`Fingertip`), `tracking-[0.24px]` |

---

## 10. 1:1 Brand Parity QA Checklist

Run this sign-off check before shipping any marketing page or application screen:

- [ ] **Zero Rounded Rectangles:** Every button, input, nav bar, card, modal, dropdown, prompt bar, and split handle has `border-radius: 0px` (only `6px`/`9px`/`12px` registration dots & `12px` radios are circular).
- [ ] **Zero Drop Shadows & Zero Glassmorphism:** No `box-shadow`, no `drop-shadow`, no `backdrop-blur`, no colorful background gradients.
- [ ] **Exact Hairline Discipline:** All structural dividers are `0.5px solid #8C8C8C` (`#000000` on focused inputs), with collapsed shared seams (`border-r-0` / `-ml-[0.5px]`).
- [ ] **Strict Signal-Yellow Budget:** `#FFCF22` (hover `#FFDC5E`) covers `<= 5%` of UI chrome, paired exclusively with `#000000` ink (`14.5:1`) — never white text on yellow.
- [ ] **Localized Dark Contrast Only:** `color-scheme: light` locked to `f13-signature` (`#FFFFFF` paper) globally across app routes; `#222222` used strictly for localized `/stage` projector reveal, Espresso/telemetry panels, prompt bars, and `Reject All` / active mic states.
- [ ] **Two-Weight, Sentence-Case Typography:** `Saans` (or calibrated fallback) at `400` (and rare `500`), `descent-override: 11.5%` optical centering, zero `text-transform: uppercase`, `tabular-nums` on indices & timers.
- [ ] **Exact Punctuation & Micro-Indices:** Terminal periods on web hero/section declaratives (`Feel any diagram.`); zero exclamation marks; zero emojis; `01 - Label` + `(+)`/`(-)` accordions; `4px` `(01)`/`(02)` nav counters; `2.03 s done` telemetry format.
- [ ] **Monotonic Plotter Motion:** Zero spring overshoot/bounce; `0ms` CTA snap; `150ms` neutral hover; `700ms cubic-bezier(0.16, 1, 0.3, 1)` accordions; `prefers-reduced-motion` pauses all autonomous loops while preserving direct touch/pointer manipulation.
- [ ] **4-Dot Specimen Framing & Minimal `/` Canvas:** Secondary specimen views sit inside a `0.5px` white box with 4 outer black registration dots (or a `#EFF0ED` deck tray with 4 inner dots on `/feel/:id`); primary `/` opens directly into a `>88%` (~95%) simplified pure-white tactile canvas (`textCount === 0`, zero bottom speech button) + razor-thin `4px` always-on voice status hairline (`<= 8px`) + slim `44px` header (`H5` mark + `Menu` drawer with `Always-on microphone: On/Off`).
- [ ] **AAA Accessibility Compliance (App):** Readable secondary copy uses `#595959` (`7.0:1`), decorative grid marks carry `aria-hidden="true"`, keyboard focus uses sharp `0px` double-contrast outlines, and `Voice settings` stays uncluttered (Language, Verbosity, Speech Rate — zero removed theme radios or screen curtain toggles).
