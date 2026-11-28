# Specialist Reviewer Rubrics & Calibration

Load this reference inside each read-only specialist reviewer and during Coordinator Phase 2 triage.

---

## 1. Universal Structured Finding Schema

Every specialist MUST report findings using this exact schema (or report `NONE` if zero findings meet the confidence floor):

```yaml
- id: "<SHORT_PREFIX>-01"           # RS-01, CT-01, PA-01, SC-01
  severity: "P0 | P1 | P2"
  confidence: 88                    # Integer 0-100
  file: "apps/server/src/..."
  lines: "42-58"
  category: "<short-tag>"           # e.g. silent-failure, cross-worker-dup, hot-path-rerender, xss-bypass
  evidence: |
    Exact concise quote of the offending code path (<= 8 lines).
  failure_mode: |
    Concrete bug, exploit, performance regression, spec violation, or maintenance cost.
  minimal_fix: |
    Smallest behavior-preserving simplification or exact targeted bug/security fix.
```

---

## 2. Confidence Calibration & Automatic Drop Rules

| Score | Meaning | Gate Action |
| :---: | --- | --- |
| **95–100** | Proven directly from code path + spec/tool output (reproducible exploit, definite crash/leak, exact duplicate helper, explicit `AGENTS.md` violation). | Always accept. |
| **80–94** | High-certainty defect, silent failure, architectural seam mismatch, or clear structural simplification with verifiable benefit. | Accept for `P0`/`P1` (`>= 85` for `P2`). |
| **75–79** | Plausible security/data-loss risk requiring Coordinator trace. | Accept **ONLY** for `P0` security/data-loss (**fail-open**); drop all others. |
| **< 75** | Speculative, stylistic, "might be cleaner", or theoretical edge case already guarded upstream. | **DROP — do not emit.** |

### Automatic Drop Rules (NEVER Report These)
- Formatting, import order, unused vars, or lint rules already enforced by `eslint.config.mjs`.
- Missing runtime null/type checks that TypeScript `strict: true` (`noUncheckedIndexedAccess`) or upstream Zod schemas (`packages/shared/src/schemas.ts`) already guarantee.
- "Extract a helper" for logic used once unless it untangles genuinely deep control flow (`>= 3` nesting levels or `> 60` lines doing distinct sub-steps).
- Refactors in files **not** touched in `<wave-base>..HEAD` (unless directly implicated in a `P0`/`P1` bug or cross-module contract break).
- Style preferences that contradict `AGENTS.md`, `docs/ARCHITECTURE-AND-PACKAGES.md`, or F13 Brand CI (`0px` radius, no shadows, `400/500` font weights).

---

## 3. Specialist 1 — `review-reuse-simplify` (Reuse, Quality, AI-Slop & Comment Hygiene)

### Multi-Agent AI-Slop & Duplication Hunt
1. **Cross-Worker Reinvention (Top Multi-Agent Failure Mode):** Search across `packages/shared/src/`, `apps/server/src/lib/`, and `apps/web/src/` before approving any new helper. Flag duplicate retry loops, fetch wrappers, error formatters, path normalizers, SSE/WS frame parsers, ID generators, or SVG helpers that parallel workers independently re-implemented.
2. **Verbosity Trap ("AST-Grep Slop"):** Flag manual accumulator loops where native `Map`/`Set`/array methods are clearer, single-use pass-through wrappers, pointless intermediate variables, or redundant defensive branches duplicating Zod validation.
3. **Control-Flow Clarity:**
   - Flatten nesting deeper than 2–3 levels using **guard clauses / early returns**.
   - **Ban nested ternary operators** — replace with explicit `if`/`else` chains or `switch` statements (or lookup `Record`/`Map`).
   - Flag redundant/derived React/Zustand state that can be computed cleanly instead of synced across effects.
4. **Dead Code, Phantom Exports & React Code Slop:** Flag unused exported functions/types/constants, commented-out blocks, unreachable branches, leftover Wave-0 stubs, `> 300`-line God-page components mixing fetch/mock/audio/JSX concerns, dynamic `key={index}` lists, and `useEffect` chains syncing derived state instead of computing inline (see [ai-slop-detection.md](./ai-slop-detection.md) §5).

### Simplification Balance Law (Anthropic `code-simplifier` Principles)
- **Preserve exact external behavior** on every `P2` suggestion.
- **Clarity over brevity:** Reject dense one-liners, clever bitwise/reduce tricks, or merging unrelated concerns just to lower line count.
- **Do NOT over-abstract:** Two or three clear lines of straightforward code beat a premature generic factory used in one place.

### Comment Analyzer Classification
- **`P1` (Misleading):** Comment/JSDoc contradicts current implementation, describes wrong units (`mm` vs `px`, `ms` vs `s`), or documents removed behavior.
- **`P2` (Noise Removal):** Line-by-line narration of obvious syntax (`// increment counter`), AI self-talk (`// Fixed per review`), or stale `TODO`s already done.
- **Keep:** Concise *why* comments documenting physical constants (DIN 32976, Palani & Giudice mm gates), security invariants, or browser/OS quirks (iOS `audioSession`, Android `DND`).

---

## 4. Specialist 2 — `review-correctness-types` (Silent Failures, Bugs, Types & Integration Seams)

### `silent-failure-hunter` Protocol (Strict Tiers)
Silent failures are unacceptable. Hunt aggressively for:
- **CRITICAL (`P0`):**
  - Empty `catch {}` or `catch { return null / [] / {} }` that masks a real partner outage, DB write failure, sanitizer error, or auth check failure behind a success-shaped response.
  - Missing `await` / fire-and-forget async calls without `.catch()` error handling in route handlers, WS message handlers, or `SIGTERM` drain paths.
  - Swallowing Espresso `413`/`422`/`429`, Gradium `422`, or SQLite write failures without surfacing RFC 9457 `application/problem+json` or structured `pino` error logs.
- **HIGH (`P1`):**
  - Overly broad `catch (err)` swallowing programmer bugs (`TypeError`, `RangeError`) alongside expected network timeouts.
  - Missing resource cleanup: `pointerup`/`pointercancel`/`pointerleave` failing to stop Web Audio + `nativeHaptics.stop()`, unclosed `ws` sockets, uncancelled `AbortController`/timers, or un-stopped mic media tracks after Hold-to-Ask release.
  - Race conditions: stale async responses overwriting newer plate selections, missing `singleFlight` dedup keys (must include prompt + flags + optional reference image digest), or non-atomic SQLite updates.

### `type-design-analyzer` 4-Axis Audit
Evaluate every new or changed type/interface/state machine on:
1. **Encapsulation:** Are internal fields/mutable buffers protected so callers cannot corrupt invariants?
2. **Invariant Expression:** Are domain states modeled as **discriminated unions** (making illegal states unrepresentable) rather than bags of optional booleans (`isLoading?`, `isError?`, `data?`)?
3. **Usefulness & Single Source of Truth:** Do server and web import canonical contracts from `@fingertip/shared` instead of re-declaring drifting local interfaces?
4. **Enforcement:** Flag every `as any`, `as unknown as T`, `@ts-ignore`, `@ts-expect-error` (without proof), or stringly-typed enum/event name that bypasses compiler guarantees.

### Cross-Wave Integration Seams & Hollow / Impostor UI
- Verify route paths, HTTP methods, SSE event names/payloads, WS frame schemas, and Zustand action signatures match end-to-end between `packages/shared`, `apps/server`, and `apps/web`.
- **Hollow / Impostor UI Slop ([ai-slop-detection.md](./ai-slop-detection.md) §4):** Flag dead controls (`onClick={() => {}}`, `console.log`, `href="#"`), un-wired toggles/filters/tabs, hardcoded fake metrics or fake progress bars pretending to be live server telemetry, and `useEffect` async fetches missing `AbortController` / cancellation guards.

---

## 5. Specialist 3 — `review-perf-architecture` (Efficiency, Hot-Path, F13 CI & Domain Invariants)

### Hot-Path vs Cold-Path & Tactile Engine (`apps/web/src/engine/`)
- **Zero React Re-Renders on 60–120Hz Path:** `pointermove` → `getScreenCTM()!.inverse()` → `TactileEdgeIndex` (max-power 2-tier outer/inner: 4 outer / 20 explicit outer / 8 inner) + `256×256` `TactileField` (`edgeDistGrid`, `majorEdgeDistGrid`, `fillMaskGrid`, `regionIdGrid`, `setIsolatedRegion`) → **silent open space** (zero hot-path pink-noise `updateFriction`, continuous abstract Fourier drone, or `fireRegionTexture`) + 2-tier edge audio (`playOuterEdgeContact` [boosted gains] / `playOuterRidgePulse` / `playInnerEdgeTap`) + Desmos-style Y-pitch/X-pan `updateRidgeTrace` (`120ms` stationary idle silence) + `playStepTransition` + `nativeHaptics` (`<= 15Hz`, `TactileEdgeTier = 'outer' | 'inner'`, Pixel 11 Pro `USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255 / `65ms` outer & `36ms` @ 255 / `3.6mm` glide vs. `26ms` @ `165–195` inner + `16px` `fireRidgeStitch`) → raycast shadow must run imperatively with zero React `setState` per frame. Zustand (`getState()`) receives ONLY discrete region-entry and phase changes.
- **Zoom, Auto-Framing & Mobile OS Safety:** Verify `semanticizer.build()` runs BEFORE `simplifySvgForTactileDisplay` + `autoFrameSvgViewBox`, preserve `baseViewBoxRef` during `setIsolatedRegion` (keep true coordinates — never clobber auto-framing), use `svgEl.getScreenCTM()!.inverse()`, `touch-action: none`, `setPointerCapture`, `onContextMenu` preventDefault, `36px`/`18px` bezel gutter, iOS `navigator.audioSession.type = 'playback'` default (switching to `'play-and-record'` ONLY while mic active and restoring `'playback'`), and static `apps/web/public/worklets/*.js` (never Vite inline data-URI breaking CSP).
- **Bundle & Startup Budget:** Critical-path JS `<= 110 KiB` gz; `three` imported strictly behind `React.lazy()`; Vite 8 uses `build.rolldownOptions` (no removed object-form `manualChunks`).

### Server, Async & Resource Efficiency (`apps/server/`)
- **Concurrency & I/O:** Flag sequential `await` loops that should use `Promise.all` (especially Tavily's 2 parallel `search()` queries), N+1 SQLite queries inside loops, or synchronous heavy work blocking the event loop.
- **Bounded Memory & Stream Hygiene:** Every in-memory cache/rate-limit map/WS client registry MUST have a hard size cap or TTL eviction (no unbounded `Map` growth). Verify SSE sets `Cache-Control: no-cache`, `Connection: keep-alive`, `X-Accel-Buffering: no`, and `5s` `: ping\n\n` heartbeats. Verify Gradium caps `inFlightReqIds <= 2`, LRU-caches short Tier-2 spoken labels, negotiates real `ctx.sampleRate`, and rotates TTS WS at `240s`.
- **Graceful Shutdown & Persistence:** `node:sqlite` uses `sqlite.Database ?? sqlite.DatabaseSync`, WAL mode, parameterized prepared statements, and `PRAGMA wal_checkpoint(TRUNCATE)` on `SIGTERM`.

### App UI/UX/Copy AI-Slop, F13 Brand CI, Blind-First A11y & DIN 32976 Physics (`apps/web/`)
- **App AI-Slop & Text-Density Audit ([ai-slop-detection.md](./ai-slop-detection.md) §1–§3 & `docs/f13-brand-voice.md`):**
  - **Text Bloat (`P1`):** Workspace screens (`Explore`, `Lens`, `Maps`, `Commons`) MUST open straight into the live tactile tool — **0** intro paragraphs, **0** marketing subtitles above the canvas, **0** helper blurbs explaining obvious controls; CTAs `<= 2 words`; empty states `<= 15 words`; errors `<= 18 words` (`Fact. Action.`); spoken TTS/Gemini front-loads the structure in words 1–3 (`<= 14–22 words`, zero chatbot preamble).
  - **Visual AI-Slop (`P1`):** Zero purple/indigo gradients, glow blobs (`blur-3xl`), glassmorphism (`backdrop-blur`), symmetrical 3-card SaaS feature grids, nested card-in-card cages, floating pill badges, pre-heading `ALL CAPS` eyebrows, fake pulsing `"LIVE"` dots, button walls (max 1 `#FFCF22` CTA cell per view), or `transition: all`.
  - **Voice & Blind-HCI Slop (`P1`):** Zero banned AI buzzwords (`seamless`, `elevate`, `empower`, `unlock`, `unleash`, `supercharge`, `cutting-edge`, `magic`, `delve`, `blazing-fast`, `pixel-perfect`, `Oops!`), zero sighted-default touch directions (`"Look at"` / `"See"`), zero pity/sight-cure framing, zero dummy placeholder prompts (`"cute cat"`).
- **F13 Brand CI (Overrides Generic UI Habits):** Locked `f13-signature` `#FFFFFF` light paper (`color-scheme: light` even under OS dark mode; only `/stage` uses localized `#222222` dark projector reveal), **H5** brand mark (`FingertipMark`, `favicon.svg`, Android adaptive icon), `border-radius: 0px`, `0.5px #8C8C8C` hairlines, `Saans`/`Inter` `400`/`500` weights ONLY, `box-shadow: none`, zero animation libs, zero emojis, zero exclamation marks, zero monospace, `#FFCF22 <= 5%`, `>= 48px` tap targets (`Menu` & drawer actions; zero bottom speech button on `/`), self-hosted fonts (zero Google Fonts CDN).
- **Blind-First A11y:** `/` keeps slim `44–52px` header + `Always-on microphone: On` toggle in `Menu` + `>88%` simplified canvas (`textCount === 0`) + razor-thin `4px` always-on voice status hairline (`<= 8px`; zero bottom Voice Agent bar, zero 4-tab dock, zero `#222222` narration strip, zero theme radios / screen curtain toggle in `Voice settings`); Accessible Region List Mode stays unclipped on `/feel/:id`; WCAG 2.2 AA/AAA contrast on pure F13 paper.
- **DIN 32976 Swell Paper (`swellPaperCompiler.ts` & `braille.ts`):** Exact 3 global paint layers (Layer 1 anti-scorch 3×3mm hatch with zero `patternTransform` → Layer 2 `6.0mm` `#FFFFFF` knockouts → Layer 3 `1.0mm` `#000000` contours + `12mm` top-right notch + `r = 0.60mm` pre-swell Braille dots).

---

## 6. Specialist 4 — `review-security-contracts` (Aikido 0-Vuln, Partner Wires & Test-Audit)

### Mandatory Aikido MCP Checks
1. Inspect Phase 0's **`aikido_scan_paths`** (and `aikido_oss_dependency_scan` if lockfile/manifests changed) results; re-run `aikido_scan_paths` on any touched file not yet covered. Every Aikido finding is **`P0` (`confidence: 95+`)**.
2. On **Mode C (Milestone / Pre-Ship)**, verify `aikido_deep_review` status/findings and confirm `0` unresolved findings across all 6 Aikido categories:
   - **SCA:** Strictly within the 18-package manifest (`ARCHITECTURE-AND-PACKAGES.md` §2), zero banned packages (`express`, `jsdom`, `axios`, `openai`, `framer-motion`, `lucide-react`, etc.), single root `package-lock.json`.
   - **SAST:** Parameterized `node:sqlite`, canonicalized `path.resolve` prefix checks, `timingSafeEqual(sha256, sha256)` on stage auth (in first WS frame within `3s`, never query string), `node:crypto` (no `Math.random()` on server/shared), zero `dangerouslySetInnerHTML`/`.innerHTML`/`eval`/`new Function`/`child_process`, linear regexes, Pino secret redaction, strict CSP (`worker-src 'self'; child-src 'self'`), locked CORS (`APP_ORIGIN`), explicit proxy CIDRs (never blind `trustProxy: true`).
   - **Secrets:** Zero server keys in `apps/web`, `VITE_*` (only `VITE_API_BASE_URL`), tests, fixtures, or `apps/web/dist`; no `.gitleaksignore` or `gitleaks:allow`; `docs/f13-espresso-api.md` and private URL never committed.
   - **GitHub Actions:** 40-char commit SHA pinning, `persist-credentials: false`, minimal `permissions:`, `timeout-minutes:`, `env:`-bound variables (zero `${{ github.event.* }}` inside `run:`), no `pull_request_target`.
   - **Docker:** Multi-stage Alpine with pinned digest, `USER node`, `--omit=dev --ignore-scripts`, native Node `HEALTHCHECK`, strict `.dockerignore`.
   - **Android / Mobile:** `usesCleartextTraffic="false"`, `allowBackup="false"`, `androidScheme: 'https'`, `webContentsDebuggingEnabled: false` in release, origin-checked `MainActivity.kt` `onPermissionRequest`, clamped Kotlin/Swift bridge inputs.

### SVG, Upload & OWASP LLM01/05/06 Boundaries
- **Server SVG (`saxes`):** Enforces 6 hard caps (`<= 1.5MB`, `<= 5,000` nodes, `<= 32` depth, `<= 32` attrs, `<= 100k` path chars, closed 21-tag allowlist), strips `<script>`/`<foreignObject>`/`<style>`/inline `style`/`<a>`/`<feImage>`/SMIL/`<use>`/`<image>`/`<object>`/`<embed>`/`<iframe>`/`<!DOCTYPE>`/`<!ENTITY>`/`on*`/bad URIs, prefixes IDs with `ft_<shortId>_`, tags non-rendered defs.
- **Client SVG:** Mounted strictly via `DOMParser('image/svg+xml')` allowlist cloner (never `dangerouslySetInnerHTML`).
- **Uploads & SSRF:** Magic-byte validation (`PNG`/`JPEG`/`WebP` `<= 5 MB`, rejecting SVG-as-image and remote `https://` URLs), `8 MB` `bodyLimit` only on image routes, `httpClient.ts` hardcoded host allowlist + `redirect: 'error'` + explicit `AbortSignal.timeout()`.
- **OWASP LLM01/05/06 & Partner Wires:**
  - **Gemini 4:** Official `@google/genai` (never legacy SDK), Interactions `v1` + Decisions `v1beta`, untrusted prompts/camera OCR/Tavily snippets wrapped in `<untrusted_data>` (never concatenated into `system_instruction`), re-sends `system_instruction`/`tools`/`generation_config` on `previous_interaction_id` turns, server-side `capture_id` (no raw base64 in tool args), strict schema validation on tool args, `GEMINI_MODELS.md` matches actual call sites.
  - **F13 Espresso:** Server-side via `ESPRESSO_BASE_URL`, `model: "espresso"`, `300s` timeout, `maxRetries: 0`, `>= 600ms` serialized queue + `Retry-After` on `429`, `<= 8,000` chars text, at most 1 base64 `image_url`, blind-first `TACTILE_SILHOUETTE_DIRECTIVE` / `applyTactileOutlinePromptStyle` (`labels: false` default unless opted in), **Drawing-only routing** when a reference image is attached (diagrams/charts/maps stay text-only), null-guarded `generated_image`.
  - **Gradium:** Global host `api.gradium.ai` (never `eu.api.gradium.ai`), `x-api-key` server-side only, short-lived single-use client WS tokens (`POST /api/voice/token`) + server-side REST proxy (`POST /api/voice/speak` 8 KB cap, `POST /api/voice/transcribe` 5 MB MIME-checked cap) behind rate limiting & judge-unlock auth, `padding_bonus`/`rewrite_rules` inside `json_config`, omit undefined `pronunciation_id`, `gradiumClient.ts` `WS -> REST WAV -> HTML5 Audio -> Web Speech` cascade with automatic `AudioContext.resume()`.
  - **Tavily:** Bounded `2.0s` `extract()` fallback, rendered citation URLs validated against `^https://` with `rel="noopener noreferrer"`.

### Test Quality & Anti-Tampering Gate
- Cross-check all added or modified `*.test.ts` / `*.spec.ts` files against [`.agents/skills/test-audit/SKILL.md`](../../test-audit/SKILL.md).
- Flag **`P0` (`test-tampering`)** if any commit deleted, `.skip`ped, or weakened a security/regression assertion instead of fixing broken production code.
- Flag **`P2` (`test-bloat`)** for mock-mirror tautologies, TS-compiler tests, or static-constant mirror tests that should be pruned or merged into `it.each(...)`.
