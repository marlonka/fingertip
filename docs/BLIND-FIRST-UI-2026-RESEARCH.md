# Fingertip — Late-2026 Blind-First UI Best Practices & Google Standards Playbook

> **Document Purpose:** Standalone reference & post-wave UI improvement backlog combining late-2026 Google platform & web accessibility standards (**Android 16 API 36 / QPR2 / 26Q4**, **Android 17 API 37**, **TalkBack 17.1**, **Material 3 Expressive**, **Google Lookout / Guided Frame / Guided Vision**, **Chrome Baseline 2026**, **Modern Web Guidance**) with **2025–2026 Blind-HCI literature** (*IEEE VIS 2026*, *ACM ASSETS 2025–2026*, *IEEE TVCG 2026*), tailored directly to **Fingertip** without violating **F13 Brand CI**.
>
> **Companion Specs:** [MASTER-BUILD-BLUEPRINT.md](./MASTER-BUILD-BLUEPRINT.md) · [ARCHITECTURE-AND-PACKAGES.md](./ARCHITECTURE-AND-PACKAGES.md) · [f13-website-design.md](./f13-website-design.md) · [f13-brand-ci-presentation.md](./f13-brand-ci-presentation.md) · [f13-brand-voice.md](./f13-brand-voice.md) · [brandTokens.ts](../packages/shared/src/brandTokens.ts)
>
> **Verification Date:** Verified live on **November 28, 2026** from official Google documentation (`developer.android.com`, `m3.material.io`, `design.google`, `web.dev`, `developer.chrome.com`, `support.google.com`), Chrome `modern-web-guidance`, W3C specifications, and peer-reviewed HCI publications.

---

## Executive Thesis: Sensory-First Craft Over Checkbox Compliance

In late 2026, the gap between a WCAG-compliant app and an **absurdly good blind-first app** is defined by treating **sound, haptics, spatial geometry, voice rhythm, and residual-sight clarity as first-class design materials** rather than post-hoc screen-reader patches:

> *"People who rely on accessibility apps deserve a user experience that goes beyond mere functionality; they deserve something user-centered, learnable, and even delightful... Graphic design is dominant in UX. We tend to prioritize the visual experience, with sound and haptics considered later in the design process, if ever. But for blind and low-vision users, we can craft beautiful design across sensory experiences."* — **Google Design (`Lookout`)**

Fingertip already leads with native vector edges (`F13 Espresso`), **silent open paper + max-power 2-tier outer-line LRA haptics (`USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255 outer / `26ms` @ 165–195 inner) + `256×256` true-ink raised-wire trace (`220–660 Hz` Y-pitch / X-pan)**, always-on hands-free bilingual Gradium voice (`WS -> REST WAV -> HTML5 Audio -> Web Speech`), `>88%` (~95%) full-viewport `/` canvas with a razor-thin `4px` voice hairline, pure F13 `#FFFFFF` light-paper clarity, and DIN 32976 swell-paper export. This playbook captures **12 late-2026 platform/HCI standards & backlog items** and **10 UI design commandments** aligned with F13 Brand CI (`0px` corners, `0.5px` hairlines, monochrome + `<= 5%` `#FFCF22`, `Saans`/`Inter` `400`/`500`, zero shadows, zero emojis).

> [!IMPORTANT]
> **Shipped Reality vs. Late-2026 Research Backlog (`77e4429` + Raised-Ink Engine):**
> - **Shipped Live:** Pure `f13-signature` `#FFFFFF` light-paper lock (`color-scheme: light` across all app views, white Android system bars + `systemBars | displayCutout | ime` insets in `MainActivity.kt`), **H5** brand mark, slim `44px` header + `Menu` drawer (including `Always-on microphone: On/Off`) + `>88%` (~95%) full-viewport tactile canvas (`textCount === 0`, zero bottom speech button) + razor-thin `4px` always-on voice status hairline (`data-voice-agent-indicator="true"`) on `/` (replacing the old 4-tab bottom dock, `#222222` narration strip, and `80px` bottom voice button on `/`), native `<dialog>` drawers (`AccessibilityDrawer` exposing Language / Verbosity / Speech Rate only — zero theme radios, zero screen curtain toggle), `ariaNotify()` + `#ft-live-polite`/`#ft-live-assertive`, silent open space + max-power 2-tier outer-line LRA haptics + `256×256` `TactileField` & Single-Part Stencil isolation.
> - **Deferred Post-Hackathon Roadmap (Do NOT assert in current E2E tests or UI):** Multi-theme dark switcher (`obsidian-gold-aaa` / `amber-night` / `f13-high-contrast-aaa`), in-app OLED Screen Curtain toggle (blind eyes-closed privacy currently uses OS-native TalkBack/VoiceOver Screen Curtain; `/stage` stays localized `#222222` projector mode), Android 16 QPR2 auto-dark theme switching, and Android 16 `BasicEnvelopeBuilder` continuous texture envelopes.

```mermaid
flowchart TB
    G["Google Late-2026 Standards\nAndroid 16/17 · TalkBack 17.1 · M3 Expressive\nLookout / Guided Frame · Chrome Baseline 2026"] --> S["Fingertip Sensory-First UI Stack"]
    H["2025-2026 Blind-HCI Frontier\nIEEE VIS 2026 CTDI · ASSETS '25/'26\nIEEE TVCG 2026 Tactile Measurement"] --> S
    F["F13 Brand CI Authority\n0px Swiss Orthogons · Hairlines · 95/5 Budget\nPure #FFFFFF Paper Lock · H5 Mark"] --> S
    S --> U1["Totally Blind\nAlways-On Voice >88% Canvas · Max-Power 2-Tier & Raised-Ink\nariaNotify · OS Screen Curtain · Hardware Keys"]
    S --> U2["Low Vision (~85% Residual Sight)\n21:1 #000 on #FFF · Bold Outer Contours\nrem + min-block-size · Lossless 1x-8x Zoom"]
    S --> U3["Sighted Co-Explorers\nRaycasted photo:true · Swiss Plaster 3D\nEyes-Closed /experience & /stage Finale"]
```

---

## 1. Google Late-2026 Platform & Design Principles

### 1.1 Android 16 (API 36 / QPR2 / 26Q4), Android 17 (API 37) & TalkBack 17.1

Fingertip's Capacitor 8 Android target is already **API 36 (Android 16)** ([ARCHITECTURE-AND-PACKAGES.md](./ARCHITECTURE-AND-PACKAGES.md)). That unlocks Google's newest 2025–2026 platform capabilities and introduces critical platform behavior changes to handle cleanly:

| Late-2026 Google Platform Capability | Verified Platform Change (Nov 2026) | Direct Impact & Action for Fingertip |
| :--- | :--- | :--- |
| **1. `VibrationEffect.Builder` & Envelope Haptics (Android 16 / 26Q4)** | Android 16 (API 36) added `BasicEnvelopeBuilder` & `WaveformEnvelopeBuilder` for **continuous amplitude + frequency curves** normalized across actuators (guaranteeing `> 10 dB SL` perceptual floor). In **26Q4**, **`VibrationEffect.Builder`** superseded `VibrationEffect.Composition` with timeline-anchored mixed preset + envelope sequences, `setRepeatingEffect()`, and automatic fallback. | **Upgrade `TactileHapticsPlugin.kt`:** When `SDK_INT >= 36 && vibrator.areEnvelopeEffectsSupported()`, use `BasicEnvelopeBuilder` for continuous velocity-coupled surface textures and `VibrationEffect.Builder` for 72↔150 BPM lub-dub & hazard envelopes, falling back cleanly to `VibrationEffect.startComposition()` on API 30–35. *(Note: `BasicEnvelopeBuilder` must end on a `0` intensity control point or it throws `IllegalStateException`.)* |
| **2. Deprecation of `announceForAccessibility()` (Android 16 & I/O 2026)** | Android 16 deprecated `View.announceForAccessibility()` and `TYPE_ANNOUNCEMENT`. At **Google I/O 2026**, Google confirmed TalkBack is sunsetting support for disruptive manual announcements (TalkBack Developer Settings highlights them in **red** in the Speech Output Overlay). | Never dispatch imperative `TYPE_ANNOUNCEMENT` calls from native Android plugins. Express state semantically (`setStateDescription`, `setSupplementalDescription`, `setAccessibilityPaneTitle`, `aria-expanded`, `aria-pressed`) and use **`Element.ariaNotify()`** (Baseline Sept 2026) + centralized polite/assertive live regions on web. |
| **3. Android 16 QPR2 Expanded Dark Theme** | Android 16 QPR2 introduced **Expanded Dark Theme**, which algorithmically force-inverts light-only apps for low-vision and photosensitive users — warning that auto-inversion corrupts brand colors and readability unless native dark support is implemented. | **Critical Fix:** Hardcoding `:root { color-scheme: light }` on Android lets QPR2 force-invert `#FFFFFF` and `#FFCF22`. Auto-initialize `a11yStore` to **`obsidian-gold-aaa`** when `@media (prefers-color-scheme: dark)` matches on mobile/APK (unless user explicitly chooses `f13-signature` or `oled-screen-curtain`) and declare `color-scheme: dark` on dark themes. |
| **4. Android 16 Outline Text (Replaces High Contrast Text)** | Android 16 replaced High Contrast Text with **Outline Text**, drawing a larger contrasting halo around glyphs for users with reduced contrast sensitivity, plus `AccessibilityManager` listeners for custom renderers. | Mirror Outline Text on Fingertip's SVG `<text>` labels in Low-Vision / `photo: true` overlay modes via CSS **`paint-order: stroke fill`** + high-contrast outline stroke so labels remain razor-sharp over photographs and dense hatching. |
| **5. `setSystemGestureExclusionRects()` (Android Gesture Nav)** | Official `View` API preventing Android edge **Swipe-Back** from hijacking horizontal finger drags across custom touch surfaces. | In `MainActivity.kt`, call `webView.setSystemGestureExclusionRects(...)` along the vertical band of `TactileSvgCanvas` (within Android's 200dp per-edge cap) to double-shield our `36px` horizontal bezel gutter. |
| **6. TalkBack 17.0 / 17.1 (Nov 2026)** | TalkBack 17.1 introduces: (a) logical dynamic web announcements (urgent alerts interrupt; polite queue cleanly), (b) **two-finger double-tap** voice dictation, (c) **Smart Browse Mode & 100+ physical keyboard shortcuts** with seamless touch-to-keyboard focus handoff, (d) customizable **HID Braille display** commands + toast routing, and (e) **Gemini 2.5 Flash Lite** built-in "Describe Screen / Ask Gemini". | 1. Guarantee full **Bluetooth keyboard + HID Braille parity** (`Tab`, Arrows, `Enter`/`Space`, `Esc`, concise `<= 3–5` word accessible names that fit 20–40 cell Braille displays without truncation).<br>2. Differentiate clearly from built-in TalkBack Gemini raster prose by centering **direct fingertip edge physics, velocity-coupled acoustics, live vector dynamics, and swell-paper/`.stl` fabrication**. |
| **7. Android 17 (API 37) Large-Screen Adaptivity & Background Audio Hardening** | Android 17 removes `screenOrientation` / `resizeableActivity=false` opt-outs on `sw >= 600dp` (tablets, foldables, desktop mode) and blocks disruptive background audio when not visible or in a foreground service. | Never lock portrait orientation; dynamically recalculate `pxPerMm` via `ResizeObserver` so tablets/foldables unlock larger physical tactile plates. Immediately tear down `AudioWorklet`, Gradium TTS, and `nativeHaptics.stop()` on `visibilitychange` (`hidden`) and Capacitor `appStateChange` (`!isActive`). |

---

### 1.2 Material 3 Expressive (2025–2026) Reconciled With F13 Brand CI

Google's **Material 3 Expressive** (validated across **46 studies and 18,000+ participants**) established *"expression as usability, expression as accessibility"*: strong visual containment, unmistakable primary action prominence, generous touch targets, and interaction-coupled haptics measurably improve task speed for low-vision, motor-impaired, and older users.

Fingertip adopts the **usability science** of Material 3 Expressive while enforcing **F13 Brand CI** as the visual authority:

| Material 3 Expressive Principle | Adopt? | Exact 1:1 F13 Swiss Drafting Expression |
| :--- | :---: | :--- |
| **High-Contrast Visual Containment** | **Adopt** | `0.5px` `#8C8C8C` hairlines (stepping to `1.5px–2px` `#000000`/`#FFCF22` in AAA themes) + 4 corner fiducial dots carve unambiguous control boundaries with zero shadow blur. |
| **Unmistakable Primary Action Prominence** | **Adopt** | Strict `<= 5%` Signal Yellow (`#FFCF22` + `#000000` ink = `14.20:1` AAA) limited to **1 primary CTA per visual group**. |
| **Generous Touch Targets (`>= 48×48 dp` / `7–10 mm` physical)** | **Adopt** | Enforce `min-w-[48px] min-h-[48px]` on every mobile interactive target (`>= 48×44px` `Menu` trigger & `min-h-[48px]` drawer actions; `/` drops bottom tap chrome in favor of hands-free always-on voice + `4px` status hairline). Expand F13 marketing's `26px`/`40px` buttons to `>= 48px` inside the app shell. |
| **Importance-Scaled Haptics (`USAGE_ACCESSIBILITY` + envelopes)** | **Adopt** | Keep blank paper silent, outer silhouette impacts full-power (`USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255 / `65ms` + `36ms` @ 255 glide every `3.6mm`), inner structural lines ~2.5× lighter (`26ms` @ `165–195` amp, `0.44` intensity), and critical state changes (hazards, capture lock, Espresso ready) unmistakable. |
| **Contrast Tiers (Standard / Medium / High) + Role-Paired Tokens** | **Deferred** *(Post-Hackathon)* | Shipped `c50c8f2` locks live app routes to `f13-signature` (`#000000` on `#FFFFFF`, `21:1` AAA); reference tokens (`f13-high-contrast-aaa` / `obsidian-gold-aaa` / `amber-night` / `oled-screen-curtain`) remain deferred roadmap items in `brandTokens.ts`. |
| **Bouncy Springs & 35 Rounded/Organic Shapes** | **Reject (F13 Override)** | Keep **100% `border-radius: 0px`** rectangular geometry and **strictly monotonic easing** (`cubic-bezier(0.16, 1, 0.3, 1)`, zero overshoot). |

---

### 1.3 Google Lookout, Guided Frame & Guided Vision: 5 Eyes-Free Camera & Voice Patterns

1. **Physical Hardware Keys as Eyes-Free Triggers:** Google *Guided Frame* binds **Volume Up / Volume Down** to manual capture so blind users never hunt for an on-screen shutter while stabilizing the phone. Bridge `KEYCODE_VOLUME_UP` / `KEYCODE_VOLUME_DOWN` in `MainActivity.kt` (`dispatchKeyEvent`) to trigger **Capture** on `/lens` and **Hold-to-Ask** on `/explore`.
2. **Maximum Viewfinder Area & Steady-Lock Auto-Shutter:** *Lookout*'s blind-user redesign maximized camera viewfinder size and collapsed mode switching into a single bottom bar. Pair `gemini-decision-1` 3–5 word framing cues (*"Pull back slightly." -> "Hold steady. Capturing."*) with ascending proximity pitch, a haptic lock tick, and automatic capture after `700ms` of steady framing.
3. **Speech Clarity at `2×–4×` Experienced Blind Listening Rates:** Experienced TalkBack/VoiceOver users routinely listen at 2×–4× speed. Expose a persistent **Speech Rate (`0.8×–2.5×`)** control and **Verbosity (`Concise` / `Detailed`)** toggle in `AccessibilityDrawer` (wired to Gradium `padding_bonus` / client playback rate).
4. **Lookout-Grade Low-Vision Reading Tools + Word-Synced Captions:** Mirror Gradium's word-level `start_s`/`stop_s` SVG highlight sync inside the **`#222222` Live Narration Strip** (subtle `#FFCF22` active-word tracking, respecting `prefers-reduced-motion`) and let low-vision users scale text cleanly in `rem`.
5. **Non-Gesture Alternatives for Every Custom Gesture:** Per Google's Android Accessibility Principles (*Custom Accessibility Actions*), every swipe/drag/multi-finger gesture (Vector↔Photo split slider, `1×–8×` zoom, 3-finger Screen Curtain toggle, direct canvas tracing) must expose an equivalent single-tap button, keyboard shortcut, and voice command.

---

## 2. Google Chrome & Web Platform Late-2026 Standards (`Modern Web Guidance` + Baseline 2026)

### 2.1 `Element.ariaNotify()` & `Document.ariaNotify()` (Baseline Sept 2026 · W3C `ARIA27`)

`ariaNotify()` reached **Baseline 2026 Newly Available** in September 2026 (Chrome 141, Firefox 150, Safari 27) and is documented in W3C WCAG 2.2 Technique `ARIA27`:

- **Decoupled From DOM Mutations:** Fire screen-reader announcements directly from imperative hot-path engines (`TactileSessionController.ts`) with zero React re-renders or hidden live-region timing hacks.
- **Automatic Bilingual `lang` Inheritance:** Calling `el.ariaNotify(msg)` resolves the screen-reader voice from the element's nearest `lang` ancestor (`lang="de"` speaks German; `lang="en"` speaks English).
- **Single-Channel Progressive Fallback:** Wrap `ariaNotify()` in one centralized utility with a fallback to a single `#ft-live-polite` / `#ft-live-assertive` live-region pair (never fire both, because `aria-live` preempts `ariaNotify()`).
- **Anti-Double-Speak Law:** When Fingertip's **Gradium TTS** is actively narrating direct touch exploration, suppress redundant `ariaNotify()` calls for the same phrase so TalkBack/VoiceOver and Gradium never talk over each other. Reserve `ariaNotify()` for **system/UI state transitions** (mode switches, Espresso ready, errors, Region List selection).

```ts
// Recommended helper: apps/web/src/platform/a11yAnnouncer.ts
export function announceToAT(
  message: string,
  priority: 'normal' | 'high' = 'normal',
  sourceEl?: Element | null,
): void {
  const target = sourceEl ?? document;
  if ('ariaNotify' in target && typeof (target as unknown as { ariaNotify?: unknown }).ariaNotify === 'function') {
    (target as unknown as { ariaNotify: (msg: string, opts: { priority: 'normal' | 'high' }) => void })
      .ariaNotify(message, { priority });
    return;
  }
  const region = document.getElementById(priority === 'high' ? 'ft-live-assertive' : 'ft-live-polite');
  if (!region) return;
  region.textContent = '';
  window.setTimeout(() => { region.textContent = message; }, 40);
}
```

### 2.2 Late-2026 CSS & HTML Accessibility Primitives

| Web Platform Feature | Support Status (Nov 2026) | Concrete Fingertip Pattern & Fallback |
| :--- | :--- | :--- |
| **CSS `contrast-color()`** | **Baseline Newly Available** (Apr 2026: Chrome 147, Edge 147, FF 146, Safari 26) | Ensures black/white ink legibility on dynamic surfaces/badges, paired with Relative Color Syntax `color(from var(--bg) xyz-d65 ...)` fallback for older WebViews. |
| **CSS `reading-flow` & `reading-order`** | **Chrome 137+ / Android WebView** (additive progressive enhancement) | Apply `reading-flow: grid-rows` on the 3-zone Desktop Drafting Workbench and `reading-flow: flex-visual` on mobile docks so Tab and screen-reader swipe order match visual layout with zero positive `tabindex`. |
| **Native `<dialog>.showModal()` + Invoker Commands (`command`/`commandfor`)** | `<dialog>` Widely Available; `commandfor` **Baseline Dec 2025** (Chrome 135, FF 144, Safari 26.2) | Build `AccessibilityDrawer` and `ShareFabricateModal` on native `<dialog>.showModal()`. Background DOM becomes `inert` natively (no brittle JS focus traps) and focus returns to the trigger on `Esc`/close. Always keep centralized live regions outside `inert` subtrees, and set explicit `type="button"` on command buttons inside forms. |
| **`hidden="until-found"` + `beforematch`** | Chrome 102+, Edge 102+, **Firefox 148 (Feb 2026)**; Safari fallback via `'onbeforematch' in HTMLElement.prototype` | Enable browser `Find in page` inside collapsed rows of the **Semantic Regions Accordion** (`01 - Aorta` .. `08 - Septum`), syncing `aria-expanded="true"` in the `beforematch` handler. |
| **`:user-invalid` ↔ `aria-invalid` Sync** | **Baseline Widely Available** | Initialize inputs with `aria-invalid="false"` (prevents Firefox/Safari from announcing empty `required` fields as invalid on load) and attach `aria-describedby` to the error ID only while `:user-invalid` matches. |
| **OS Media Preference Stack** | **Widely Available** | Support `@media (forced-colors: active)` (`CanvasText`/`Highlight`/`ButtonText`), `@media (prefers-contrast: more)`, `@media (prefers-color-scheme: dark)`, `@media (prefers-reduced-transparency: reduce)`, and **opt IN** to motion inside `@media (prefers-reduced-motion: no-preference)` (never global `0.01ms !important`!). |
| **CSS `content: "glyph" / ""`** | **Baseline Since July 2024** | Silence decorative CSS pseudo-element punctuation (`+`, `→`) with `content: " +" / ""` (preceded by single-value fallback) so screen readers never read decorative marks aloud. |

### 2.3 WCAG 2.2 AA/AAA Today vs. WCAG 3.0 Working Draft (Sept 10, 2026)

- **Target Today:** **WCAG 2.2 Level AA** (EU EAA / German BFSG legal floor) and **Level AAA** on contrast (`>= 7:1` body, `10.9:1–21:1` low-vision themes), touch targets (`>= 48px`), and focus appearance (`2px #000` outer + `2px #FFCF22` inner, `0px` radius).
- **WCAG 3.0 Working Draft (Sept 10, 2026; Recommendation ~2029):** Not enforceable yet, but highlights three shifts Fingertip should adopt proactively: (1) cross-platform web + native app scope, (2) **size- and weight-aware perceptual contrast** (reinforcing bumping regular `400`-weight body text from `12px` -> `14px`/`0.875rem`), and (3) **user-adjustable text blocks** (`rem` scaling to `200%` + WCAG 1.4.12 Text Spacing with zero clipping via `min-block-size`).

---

## 3. Frontier 2025–2026 Blind-HCI Research Mapped to Fingertip

1. **`Select -> Confirm -> Ask -> Verify` Grounding Loop** *(Reinders et al., IEEE VIS 2026, arXiv:2607.14588 — Conversational Tactile Data Interfaces)*:
   - Blind co-designers used **touch as the primary spatial channel**, reserved the **conversational AI for calculation/analysis touch could not resolve**, and **re-touched the graphic to verify AI claims**.
   - **Fingertip Pattern:** Pressing **Hold-to-Ask** (or Volume key) after touching a region locks a `6×6px` `#FFCF22` coordinate pin at `(x, y)` with a confirmation chime (`Confirm`) so lifting the finger to speak never loses spatial context; Gemini answers relative to that exact pin (`Ask`), and Fingertip pulses the named region so the user can physically trace and confirm (`Verify`).
2. **Progressive 3-Layer Tactile Scaffolding** *(IEEE VIS 2026 CTDI + Jiao et al., ASSETS '25 Honorable Mention, DOI `10.1145/3663547.3746338` — Tactile Data Comics)*:
   - Dumping every path onto glass simultaneously causes spatial overload. Offer a 3-level tactile depth control (and voice command):
     - **`01 - Frame`:** Outer silhouette + axes + frame-knock boundaries (rapid global mental map).
     - **`02 - Regions` *(Default)*:** Primary structural contours + labeled regions + traceable curves.
     - **`03 - Flow`:** Adds animated physiological `flowPaths` (72↔150 BPM), live Tavily markers, and fine annotations.
3. **Distinct User-Initiated vs. Agent-Initiated Sensory Grammar** *(IEEE VIS 2026 CTDI)*:
   - **User-Initiated Physics (Passive):** Dry, crisp, mechanical clicks & filtered surface friction (`PRIMITIVE_CLICK` + woodblock notch) — feels like **physical geometry under skin**.
   - **Agent-Initiated Signals (Active):** Pitched, harmonic, rhythmic cues (marimba beacon, rising envelope pulse, Sonoice compass sonar, urgent hazard double-pulse) — unmistakably **communicative guidance**.
4. **Perceptually Congruent Semantic Trees & Relative Measurement Landmarks** *(Mei et al., ASSETS '25 "Benthic"; Khalaila et al., IEEE TVCG 2026, DOI `10.1109/TVCG.2025.3633881`; Moore, Giudice & Gorlewicz, ASSETS '26 "Scattered but Not Lost")*:
   - Sort the **Accessible Region List** in **perceptual / functional order** (blood-flow sequence for anatomy, monotonic left-to-right `x` for charts, clockwise/top-down for tabletop scenes, route order for pre-walk maps) — never raw SVG paint order — paired with clock-face neighbor cues (*"Left ventricle · 5 o'clock of Aorta"*).
   - Provide **tactile ruler ticks** along chart axes (subtle tick detents + distinct origin/min/max earcons) and announce relative proportions in speech.
5. **Warmth + Competence Trust Calibration** *(Zhang et al., ASSETS '26)*:
   - Empirical studies with blind users show **high competence + calm, grounded warmth** builds trust in voice agents while sycophantic chatbot filler destroys credibility — independently confirming [f13-brand-voice.md](./f13-brand-voice.md).

---

## 4. Audit of Current Fingertip Specs: 12 Concrete Post-Wave Upgrades

### Already Strong (Shipped in `77e4429` + Raised-Ink Engine — Keep Intact)
- **Always-On Hands-Free `/` Canvas & Pure F13 Light Paper Lock:** Slim `44px` header (`H5` mark + `Menu` drawer with `Always-on microphone: On/Off`), `>88%` (~95%) full-viewport simplified tactile stage (`textCount === 0`, zero bottom speech button), razor-thin `4px` always-on voice status hairline (`data-voice-agent-indicator="true"`), locked `f13-signature` `#FFFFFF` paper (`color-scheme: light` + white Android system bars & `systemBars | displayCutout | ime` insets), plus `/feel/:id` Register B specimen tray and `/stage` localized dark projector reveal.
- **Silent Open Space + Max-Power 2-Tier Outer-Line Haptics + `256×256` Raised-Ink Field:** Zero fuzzy pink-noise friction or continuous abstract drone on blank paper; unmistakable Pixel 11 Pro `USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255 outer wall & `36ms` @ 255 / `3.6mm` glide vs. `26ms` @ `165–195` inner contours, `updateRidgeTrace` (`220–660 Hz` Y-pitch / X-pan + shoulder roll-off + `120ms` idle silence), `playStepTransition`, `fireRidgeStitch` (`16px`), and `setIsolatedRegion` Single-Part Stencil at true `viewBox` coordinates.
- **Prompt Velocity-Gated Anti-Chatter:** `>360 px/s` fast sweep = physics only, `<=300 px/s` at `55ms` debounce = prompt 1–3 word label (harmonized with `320ms`/`1,800ms` landmark cooldowns and `geom-*` skip), `<120 px/s` `800ms` steady dwell / double-tap = full detail, plus `<5ms` Gradium barge-in and `WS -> REST WAV -> HTML5 Audio -> Web Speech` fallback.
- **Dual-Mode Accessible Region List** on `/feel/:id` alongside Direct Tactile Mode.
- **Physical `mm`-calibrated corridors + `svgEl.getScreenCTM()!.inverse()`** zoom-proof hit-testing.
- **F13 Brand Voice & Dignity Rules** (front-loaded nouns, clock-face bearings, `Fact. Action.` errors, zero pity, radical safety honesty).

### 12 Late-2026 Standards & Backlog Reference Items *(Note: Item #02 auto-dark switcher is intentionally deferred post-hackathon in favor of `c50c8f2`'s pure `f13-signature` light-paper lock)*

| # | Current Spec / Gap | Late-2026 Standard Violated or Missed | Surgical Upgrade (100% F13-Compliant) | Target Files |
| :---: | :--- | :--- | :--- | :--- |
| **01** | `text-[12px]`, fixed `h-[40px]`/`h-[48px]`/`h-[56px]`, `minBodyFontPx: 12` in `f13-signature` | Chrome `typography` guide + WCAG 1.4.4 / 1.4.10 / 1.4.12 (`px` breaks `sp`/`rem` scaling; fixed heights clip at 200% zoom) | Move app UI sizes to **`rem`** (`0.875rem` / `14px` default app body floor; `1rem` / `16px` in AAA/Low-Vision). Replace fixed heights on text containers with **`min-h-[48px]` / `min-h-[56px]`** (`min-block-size`) and unitless line-heights (`1.35`–`1.5`). | `apps/web/src/styles/f13.css`, `packages/shared/src/brandTokens.ts` |
| **02** *(Deferred post-hackathon)* | `:root { color-scheme: light }` locked to `f13-signature` (`c50c8f2`) | **Android 16 QPR2 Expanded Dark Theme** (reference research only) | Intentionally deferred post-hackathon to preserve pure `#FFFFFF` F13 light paper across all live app routes (eyes-closed privacy uses OS TalkBack/VoiceOver Screen Curtain). Revisit multi-theme dark opt-in only post-hackathon. | `apps/web/src/styles/f13.css`, `apps/web/src/state/a11yStore.ts` |
| **03** | `#8C8C8C` interactive borders on `#F0F0F0` / `#F5F5F5` surfaces | **WCAG 1.4.11 Non-text Contrast (`>= 3:1`):** `#8C8C8C` on `#F0F0F0` is `~2.95:1` (fails `3:1`) | Keep `#8C8C8C` on `#FFFFFF` and decorative hairlines; step **interactive control borders on `#F0F0F0`/`#F5F5F5`** to **`#595959`** (`>= 6.1:1`, already in F13's palette). | `packages/shared/src/brandTokens.ts`, `apps/web/src/styles/f13.css` |
| **04** | `TactileHapticsPlugin.kt` uses API 30 `VibrationEffect.startComposition()` only | **Android 16 (API 36 / 26Q4)** `VibrationEffect.Builder` + `BasicEnvelopeBuilder` (`>10 dB SL` normalized continuous envelopes) | Branch on `SDK_INT >= 36 && vibrator.areEnvelopeEffectsSupported()` to drive continuous textures via `BasicEnvelopeBuilder` (ending on `0` intensity) and heartbeat/hazard sequences via `VibrationEffect.Builder`, keeping API 30 `startComposition()` fallback. | `apps/web/android/.../TactileHapticsPlugin.kt` |
| **05** | No Android `setSystemGestureExclusionRects()` or Volume-key hardware shutter | Edge Swipe-Back fights wide tracing; glass shutter forces two-hand camera holds (*Google Guided Frame*) | Register `setSystemGestureExclusionRects()` along the canvas vertical band in `MainActivity.kt` AND bridge `KEYCODE_VOLUME_UP`/`DOWN` to **Capture (`/lens`)** and **Hold-to-Ask (`/explore`)**. | `apps/web/android/.../MainActivity.kt`, `apps/web/src/platform/` |
| **06** | Announcements rely solely on DOM `aria-live` | **`Element.ariaNotify()`** is **Baseline 2026 (Sept 2026)** with bilingual `lang` voice selection & zero DOM churn | Add `apps/web/src/platform/a11yAnnouncer.ts` preferring `ariaNotify()` with single centralized `#ft-live-polite`/`#ft-live-assertive` fallback; gate strictly against live Gradium speech so the two never talk over each other. | `apps/web/src/platform/a11yAnnouncer.ts` |
| **07** | Custom React modal/drawer overlays with manual JS focus traps | Modern Web Guidance (`accessibility` + `declarative-dialog-popover-control`): native `<dialog>.showModal()` handles `inert` & focus return | Build `AccessibilityDrawer` and `ShareFabricateModal` on native **`<dialog>.showModal()`** (optionally paired with `commandfor`/`command` + feature-detected fallback), keeping live regions outside `inert` background DOM. | `apps/web/src/components/AccessibilityDrawer.tsx`, `ShareFabricateModal.tsx` |
| **08** | Reduced motion applies `transition-duration: 0.01ms !important` | Chrome `motion` guide warns `0.01ms` causes jarring artifacts and breaks `transitionend` | Default to static final states and opt IN to `.cap-draw`/`.cap-pop`/accordion transitions strictly inside `@media (prefers-reduced-motion: no-preference)`. | `apps/web/src/styles/f13.css` |
| **09** | Regions accordion lacks `Find in page` expansion and perceptual ordering | Modern Web Guidance (`search-hidden-content`) + *Benthic* (ASSETS '25) | Pair `hidden="until-found"` + `beforematch` (with Safari feature-detect fallback) on collapsed rows, and sort `svgSemanticizer.ts` regions in **perceptually congruent order** with clock-face neighbor cues. | `apps/web/src/engine/svgSemanticizer.ts`, `ExplorePage.tsx` |
| **10** | Single flat tactile layer & unpinned voice Q&A | **IEEE VIS 2026 (`CTDI`)** + **ASSETS '25 (`Tactile Data Comics`)** | Add **3-Layer Tactile Depth (`Frame` / `Regions` / `Flow`)**, pin the last touched `(x, y)` coordinate with a `6×6px` `#FFCF22` anchor + confirmation chime during Hold-to-Ask (`Select -> Confirm -> Ask -> Verify`), and separate dry user-touch ticks from pitched agent guidance. | `apps/web/src/engine/TactileSessionController.ts`, `tactileAudio.ts` |
| **11** | No Speech Rate / Verbosity controls or Low-Vision SVG label halo | **Google Lookout Design Study** + **Android 16 Outline Text** | Add **Speech Rate (`0.8×–2.5×`)** and **Verbosity (`Concise`/`Detailed`)** in `AccessibilityDrawer`; add `paint-order: stroke fill` halo strokes on SVG `<text>` labels over `photo: true`; mirror active Gradium spoken-word highlight inside the `#222222` Live Narration Strip. | `apps/web/src/components/AccessibilityDrawer.tsx`, `TactileSvgCanvas.tsx` |
| **12** | Multi-zone grids lack `reading-flow`, `:user-invalid` sync, & `clip-path` focus safety | **Chrome 137+ `reading-flow`**, `accessible-error-announcement`, `motion` (`clip-path` clips outlines) | Add `reading-flow: grid-rows` / `flex-visual`; initialize inputs at `aria-invalid="false"` synced to `:user-invalid`; enforce `min-w-[48px] min-h-[48px]` on coarse pointers; keep `:focus-visible` outlines outside `clip-path` elements (especially the Vector↔Photo split slider). | `apps/web/src/components/AppShell.tsx`, `ExplorePage.tsx`, `f13.css` |

---

## 5. The 10 Commandments of Absurdly Good Blind-First UI for Fingertip

1. **Physical Edges Are Landmarks:** Lock the primary `/` layout to physical screen edges — slim `44px` top bar (`Fingertip` H5 mark left, `Menu` `>= 48×44px` right), `>88%` (~95%) full-viewport tactile canvas with zero bottom buttons, and flush `4px` always-on voice status hairline (`systemBars | displayCutout | ime` insets on Android) so blind muscle memory stabilizes immediately with zero dock clutter.
2. **Silence Is a First-Class Design Material:** Blank paper background is **100% silent** (zero pink-noise friction or continuous abstract drone). Fast sweeping (`>360 px/s`) emits **physics only** (2-tier contour haptics + Y-pitched raised-wire trace) — zero speech chatter. Front-load the noun in words 1–2 for `<5ms` barge-in.
3. **Never Make the AI and Screen Reader Fight:** Gradium owns continuous tactile exploration narration (`WS -> REST WAV -> HTML5 Audio -> Web Speech`); `ariaNotify()` / live regions own discrete UI state transitions. Never double-speak.
4. **Separate Physical Truth From Agent Guidance:** User fingertip crossings feel crisp and grounded (`USAGE_ACCESSIBILITY` double-impact outer wall / `26ms` inner tap + woodblock/cello knock + calm Y-pitched raised-wire trace); AI guidance, beacons, hazards, and optional heartbeats sound harmonic and rhythmic.
5. **Every Touch Gesture Has a 1-Tap, Keyboard & Braille Twin:** Pair Direct Tactile Mode with perceptually sorted **Accessible Region List Mode** (`/feel/:id`), full keyboard navigation (`ArrowRight`, `o`, `w`, `?`), concise `<= 3–5` word HID Braille labels, and hardware Volume-key triggers.
6. **Honor OS Accessibility Signals Without Breaking Pure F13 Paper Clarity:** Preserve `f13-signature` `#FFFFFF` light paper (`21:1` primary contrast, `color-scheme: light`) across app routes (relying on OS-native TalkBack/VoiceOver Screen Curtain for eyes-closed privacy while deferring multi-theme dark switchers post-hackathon), and honor `forced-colors: active`, `prefers-reduced-motion: reduce`, and `200%` `rem` scaling cleanly.
7. **Scaffold Complexity in Layers:** Simplify tactile display (`simplifySvgForTactileDisplay` + `autoFrameSvgViewBox`, `textCount === 0` on `/`), differentiate bold outer silhouettes from subtle inner dividers, and support Single-Part Stencil isolation (`setIsolatedRegion`) + `Select -> Confirm -> Ask -> Verify` touch pinning.
8. **Treat Residual Sight (~85% of VI Users) as Equal Craft:** Pure `21:1` `#000000` on `#FFFFFF` paper, bold outer silhouette contours, lossless `1×–8×` vector zoom, double-contrast `0px` focus rings (`2px #000` + `2px #FFCF22`), `rem` typography, and `min-block-size` reflow safety.
9. **Design Eyes-Free Camera Capture Like Pixel Guided Frame:** Maximize viewfinder area, give calm 3–5 word framing cues, pair audio+haptic lock with steady-hold auto-capture, and bind physical Volume keys as shutter triggers.
10. **Verify Like a Blind Power User:** Pair Playwright + `@axe-core/playwright` with:
    - **TalkBack 17.1 Developer Settings -> Speech Output Overlay** (confirm zero red deprecated `TYPE_ANNOUNCEMENT` flashes)
    - **Android Accessibility Scanner** (`48dp` targets, contrast, clean labels)
    - **Chrome DevTools Rendering Emulation** (`forced-colors: active`, `prefers-color-scheme: dark` verifying `f13-signature` stays crisp `#FFFFFF`, `prefers-reduced-motion: reduce`, `200%` text zoom at `320px` width)
    - **Real Eyes-Closed Pixel 11 Pro Handset Test** (OS TalkBack Screen Curtain or eyes closed, DND OFF, Airplane Mode ON + Wi-Fi ON, verifying max-power `USAGE_ACCESSIBILITY` double-impact outer wall vs. `26ms` inner divider haptics and `setSystemGestureExclusionRects` / bezel gutters).

---

## 6. Primary Sources & Verification Index (Verified Nov 28, 2026)

- **Google Android 16 & 17 Platform Docs:**
  - Android 16 Features & Accessibility APIs: [developer.android.com/about/versions/16/features](https://developer.android.com/about/versions/16/features) · [developer.android.com/about/versions/16/summary](https://developer.android.com/about/versions/16/summary)
  - Android 16 QPR2 Expanded Dark Theme: [developer.android.com/blog/posts/android-16-qpr-2-is-released](https://developer.android.com/blog/posts/android-16-qpr-2-is-released)
  - Android 16 (26Q4) Haptics APIs (`VibrationEffect.Builder`, `BasicEnvelopeBuilder`, `WaveformEnvelopeBuilder`) & Principles: [developer.android.com/develop/ui/views/haptics/haptics-apis](https://developer.android.com/develop/ui/views/haptics/haptics-apis) · [developer.android.com/develop/ui/views/haptics/haptics-principles](https://developer.android.com/develop/ui/views/haptics/haptics-principles) · [developer.android.com/reference/android/os/VibrationEffect.BasicEnvelopeBuilder](https://developer.android.com/reference/android/os/VibrationEffect.BasicEnvelopeBuilder)
  - Android 17 Release & Accessibility Behavior Changes: [developer.android.com/blog/posts/android-17-is-here](https://developer.android.com/blog/posts/android-17-is-here) · [developer.android.com/about/versions/17/summary](https://developer.android.com/about/versions/17/summary) · [developer.android.com/about/versions/17/behavior-changes-17](https://developer.android.com/about/versions/17/behavior-changes-17)
  - Android Accessibility Principles & Mobile Foundations: [developer.android.com/guide/topics/ui/accessibility/principles](https://developer.android.com/guide/topics/ui/accessibility/principles) · [developer.android.com/design/ui/mobile/guides/foundations/accessibility](https://developer.android.com/design/ui/mobile/guides/foundations/accessibility)
- **Google TalkBack 16/17, Lookout, Guided Frame & Material 3 Expressive:**
  - Google I/O 2026 *"Android accessibility updates"* & TalkBack 17.0 / 17.1: [io.google/2026/explore/technical-session-5](https://io.google/2026/explore/technical-session-5) · [support.google.com/accessibility/android/answer/17069786](https://support.google.com/accessibility/android/answer/17069786?hl=en) · [support.google.com/accessibility/android/answer/16294093](https://support.google.com/accessibility/android/answer/16294093?hl=en)
  - Google Lookout Design & Guided Frame / Guided Vision: [design.google/library/google-lookout-design-accessibility](https://design.google/library/google-lookout-design-accessibility) · [support.google.com/accessibility/android/answer/14110054](https://support.google.com/accessibility/android/answer/14110054?hl=en) · [support.google.com/accessibility/android/answer/18365638](https://support.google.com/accessibility/android/answer/18365638?hl=en-GB)
  - Material 3 Expressive Research & Accessibility: [design.google/library/expressive-material-design-google-research](https://design.google/library/expressive-material-design-google-research) · [m3.material.io/foundations/designing/structure](https://m3.material.io/foundations/designing/structure)
- **Google Chrome Web Platform & W3C Standards (2025–2026):**
  - `ariaNotify()` (Baseline Sept 2026) & W3C Technique `ARIA27`: [developer.mozilla.org/en-US/docs/Web/API/Element/ariaNotify](https://developer.mozilla.org/en-US/docs/Web/API/Element/ariaNotify) · [w3.org/WAI/WCAG22/Techniques/aria/ARIA27](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA27)
  - `contrast-color()` (Baseline Apr 2026), `reading-flow` (Chrome 137+), `command`/`commandfor` (Baseline Dec 2025): [web.dev/blog/web-platform-04-2026](https://web.dev/blog/web-platform-04-2026) · [developer.chrome.com/blog/reading-flow](https://developer.chrome.com/blog/reading-flow) · [developer.chrome.com/blog/command-and-commandfor](https://developer.chrome.com/blog/command-and-commandfor)
  - Chrome Modern Web Guidance: [developer.chrome.com/docs/modern-web-guidance/guides/accessibility/accessibility](https://developer.chrome.com/docs/modern-web-guidance/guides/accessibility/accessibility)
  - W3C WCAG 3.0 Working Draft (Sept 10, 2026): [w3.org/TR/wcag-3.0](https://www.w3.org/TR/wcag-3.0)
- **2025–2026 Blind-HCI Academic Frontier:**
  - Reinders et al. (IEEE VIS 2026 / arXiv:2607.14588): *Conversational Tactile Data Interfaces* — [arxiv.org/abs/2607.14588](https://arxiv.org/abs/2607.14588)
  - Moore, Giudice, Gorlewicz et al. (ASSETS 2026) · Hassan et al. (ASSETS 2026, `10.1145/3797867.3829030`) · Zhang et al. (ASSETS 2026): [assets26.sigaccess.org/accepted_papers.html](https://assets26.sigaccess.org/accepted_papers.html)
  - Ramôa & Müller (ASSETS 2025, `10.1145/3663547.3746398`) · Jiao et al. (ASSETS 2025, `10.1145/3663547.3746338`) · Mei et al. *Benthic* (ASSETS 2025) · Tsutsui et al. *Touch and Talk* (ASSETS 2025) · Zhang et al. *VizXpress* (ASSETS 2025): [assets25.sigaccess.org/accepted_papers.html](https://assets25.sigaccess.org/accepted_papers.html)
  - Khalaila, Harrison, Kim & Cashman (IEEE TVCG 2026, `10.1109/TVCG.2025.3633881`): *"They Aren't Built for Me"*
