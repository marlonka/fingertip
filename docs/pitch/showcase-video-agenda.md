# Fingertip — 2-Minute Showcase Video Rough Agenda

> **Focus:** Education-only live showcase (`Human Heart -> Brandenburg Gate`)  
> **Navigation Rule:** 100% voice-only navigation + single-finger touch (authentic blind-first UX; no two-finger pinch/pan shown)  
> **Target Length:** `2:00` (`~90–100s` live product capture + `~20–30s` open framing slots for Marlon's video pipeline)  
> **Build Target:** `main` (`abded93`+, Pixel 11 Pro APK / Cloud Run live build)

---

## `[VIDEO PIPELINE — Opening Hook]` *(~10–15s)*

- Open slot for Marlon's video pipeline: short education problem framing (*"Pixels are flat glass. Vectors have edges."*) transitioning straight into Fingertip opening on frame 0 onto the pure `#FFFFFF` menu-free **Human Heart**.

---

## Scene 1 — Instant Human Heart: Silent Paper, Haptics & Gradium *(~20s)*

- **Action:** Single finger glides across blank white space (100% silent), crosses the bold outer heart wall, and sweeps through interior chambers.
- **Live App Audio:**
  - Silent blank paper -> subtle wire-trace pitch + firm outer-wall LRA ridge pulse.
  - **Gradium:** *"Outer heart wall."* -> *"Right ventricle."* -> *"Aortic arch."*
- **Base VO:**
  > *"No menus fighting screen readers. Blank paper stays silent. Cross a bold outer contour and Pixel's accessibility haptics fire a firm ridge pulse—while Gradium names every part under your fingertip."*

---

## Scene 2 — Voice-Only `3×` Zoom & Shifting Focus While Zoomed In *(~20s)*

- **Action:** Pure voice navigation + single-finger exploration (zero pinch gestures). Zoom `3×` into the aortic arch, feel it, then **while still zoomed in**, shift the `3×` focus by voice directly to the left ventricle without zooming out.
- **Spoken Commands & Live App Audio:**
  1. **User:** *"Zoom in on the aortic arch."* -> snaps `3×` -> 1-finger touch -> **Gradium:** *"Aortic arch."*
  2. **User (still at `3×`):** *"Now zoom in on the left ventricle."* -> shifts `3×` viewport directly -> 1-finger touch -> **Gradium:** *"Left ventricle."*
  3. **User:** *"Zoom out."* -> returns to `1×` full overview.
- **Base VO:**
  > *"Because F13 Espresso builds native vectors instead of flat pixels, blind students zoom three-times and jump straight from part to part purely by voice—with razor-sharp geometry."*
- **`[VIDEO PIPELINE OPTIONAL]`:** Brief cutaway to `docs/images/raster-vs-vector-light.svg`.

---

## Scene 3 — Live Subject Switch: Brandenburg Gate + Non-Blocking Gemini Live *(~20s edited)*

- **Action:** Request the **Brandenburg Gate** by voice -> F13 grey-yellow bouncy loading stage starts -> ask an educational question *while it renders* (proving `Behavior.NON_BLOCKING` in Gemini 3.8 Live) -> arrival chime.
- **Spoken Commands & Live App Audio:**
  1. **User:** *"Draw the Brandenburg Gate."*
  2. **Gemini Live:** *"Drafting the Brandenburg Gate now."*
  3. **User (mid-render):** *"What sits on top of the Brandenburg Gate?"*
  4. **Gemini Live:** *"The Quadriga—a bronze chariot pulled by four horses."*
  5. *(Arrival chime)*
- **Base VO:**
  > *"Switch subjects—from biology to Berlin history and architecture. Gemini 3.8 Live calls F13 Espresso non-blocking, so the student keeps learning while Gemini 4 Neon compiles and binds a brand-new vector."*
- **`[VIDEO PIPELINE]`:** Speed up the middle of the loading stage (`~40s` real Espresso render -> `~5–6s`) with an honest real-time elapsed counter.

---

## Scene 4 — Fresh Brandenburg Gate: Touch + Voice `3×` Shift *(~22s)*

- **Action:** Newly generated **Brandenburg Gate** snaps onto `#FFFFFF` paper -> 1-finger sweep across the columns and up to the Quadriga -> voice-zoom **`3×`** onto the Quadriga, trace it, then shift **`3×`** straight down to the columns by voice while staying zoomed in.
- **Spoken Commands & Live App Audio:**
  1. **Gemini Live:** *(1–2 sentence clock-face orientation overview)*
  2. **1-finger touch -> Gradium:** *(speaks mapped landmarks, e.g., `"Quadriga"`, `"Columns"`)*
  3. **User:** *"Zoom in on the Quadriga."* -> snaps `3×` -> 1-finger touch.
  4. **User (still at `3×`):** *"Now zoom in on the columns."* *(match the exact part name Gradium just read)* -> shifts `3×` down -> 1-finger touch.
- **Base VO:**
  > *"Every contour is immediately touchable and anchored to clock-face bearings—with anti-echo gating so Gradium's touch labels and Gemini's tutor never talk over each other."*

---

## Scene 5 — Hands-Free Voice Close *(~6s)*

- **Action:** Speak the voice exit command so Android closes Fingertip cleanly on its own.
- **Live App Audio:**
  - **User:** *"Close the app."*
  - **Gemini Live:** *"Closing Fingertip. Goodbye."* *(app exits cleanly)*

---

## `[VIDEO PIPELINE — Vision / Stack / Outro]` *(~15–20s)*

- Open slot for Marlon's video pipeline (education vision, architecture/security strip, F13 end card).

---

## Film-Day Capture Notes & Reusable Repo Assets

- **Exact phrasing for voice zoom shifting:** Always say **"Now zoom in on [exact part name]"** while already at `3×` so `zoom_in(regionName)` re-centers cleanly via `findTargetRegion()` without needing to zoom out first.
- **Brandenburg Gate prompt fallback:** Start with *"Draw the Brandenburg Gate."* If you want extra explicit structure, say *"Draw the Brandenburg Gate showing the Quadriga statue on top and the tall columns."*
- **Existing SVG assets ready for Marlon's video pipeline:**
  - `docs/images/hero-tactile-explorer-light.svg`
  - `docs/images/raster-vs-vector-light.svg`
  - `docs/images/swell-paper-export-light.svg`
  - `docs/brand/fingertip-wordmark-light.svg` & `docs/brand/fingertip-mark-light.svg`
  - `docs/examples/` (`human-heart.svg`, `acoustic-guitar.svg`, `berlin-mitte.svg`, `renewable-chart.svg`)
