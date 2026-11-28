# Fingertip — Multi-Agent Swarm Execution Playbook (Gemini 4 Neon XHigh)

> **Purpose:** Turn parallel Antigravity agent swarms of **Gemini 4 Neon (XHigh)** workers into a disciplined, zero-conflict engineering factory that builds **Fingertip** from an empty scaffold to a 0-vulnerability, 1:1 F13 Brand CI, stage-ready masterpiece.
> **Canonical Inputs:** [AGENTS.md](../AGENTS.md) · [MASTER-BUILD-BLUEPRINT.md](./MASTER-BUILD-BLUEPRINT.md) · [ARCHITECTURE-AND-PACKAGES.md](./ARCHITECTURE-AND-PACKAGES.md) · [f13-brand-ci-presentation.md](./f13-brand-ci-presentation.md) · [f13-website-design.md](./f13-website-design.md) · [f13-brand-voice.md](./f13-brand-voice.md) · Local-only `docs/f13-espresso-api.md` (gitignored).

---

## 1. The 6 Golden Laws of High-Throughput Agent Swarms

1. **Contract-First Before Parallelism (Never Fan Out on Day 0):** Never spawn parallel authors before `packages/shared`, root `package-lock.json`, `tsconfig*.json`, `eslint.config.mjs`, and stubbed route/app entrypoints are locked and green on `main`.
2. **Disjoint File Ownership (Zero Overlapping Globs):** Every source file has **exactly one** writing owner per wave. Workers **never** touch `package.json`, `package-lock.json`, `tsconfig*.json`, `eslint.config.mjs`, `packages/shared/`, or `tools/`. If a worker needs a new shared type or dependency, it messages `@coordinator` — only the Coordinator patches shared contracts on `main` and triggers a rebase.
3. **Workspace Isolation by Role:**
   - **Authors / Builders:** Always spawn with `workspace: "share"` (isolated working copy sharing `.git` objects — zero file clobbering, zero duplicate repo storage).
   - **Critics / Auditors / Verifiers:** Run with `workspace: "inherit"` (read-only verification against merged `main`).
4. **Right-Sized High-Leverage Slices for Neon XHigh:** Give each **Gemini 4 Neon (XHigh)** worker a deep, cohesive vertical slice (`4–10` owned files, `300–1,200` LOC) where deep reasoning pays off (XML sanitizer security, Web Audio DSP, Gemini 4 Triad orchestration, 3D relief + DIN 32976 swell physics, Capacitor 8 Kotlin/Swift bridges, F13 Swiss UI). Never waste XHigh workers on 20-line trivia or split tightly coupled files across two agents.
5. **Short-Lived Branches & Continuous Trunk Integration (`< 45 min` per slice):** Land each finished worker onto `main` immediately after `rebase origin/main` → `npm run verify` → fast-forward/clean merge → `git push origin main` → kill worker & delete branch/worktree immediately (`AGENTS.md` §1C). `main` stays green and demo-ready at every minute.
6. **Mandatory Adversarial Polish Wave (What Separates "Working" From "Masterpiece"):** Never ship straight out of feature builders. Always run a final parallel wave of **3 independent Critics** (Aikido Security, Visual F13 + WCAG AAA, and `test-audit` + Live Partner QA) with authority to reject weak code, prune test bloat, and enforce 0 findings.

---

## 2. Four-Wave Build DAG (Scratch → Masterpiece)

```mermaid
flowchart TD
    W0["Wave 0 — Foundation Lock (Coordinator Only, ~15 min)\nMonorepo + 18 pkgs + Single Lockfile + packages/shared\n+ security-gates.yml Workspace Fix + Green verify"]
    W0 --> W1A["Wave 1A: backend-core\n(Hono core, saxes, SQLite, Espresso)"]
    W0 --> W1B["Wave 1B: ai-orchestrator\n(Gemini 4 Triad, Tavily, Gradium)"]
    W0 --> W1C["Wave 1C: commons-ws\n(Artifacts, Commons, OG SSR, 300-phone WS)"]
    W0 --> W1D["Wave 1D: tactile-engine\n(AudioWorklet, RBush, FFT, Gradium WS, Stores)"]
    W0 --> W1E["Wave 1E: mobile-native-ci\n(Capacitor 8, Kotlin/Swift, Docker, Fly, GH Actions)"]

    W1A & W1B & W1C & W1D & W1E --> M1["Merge Gate 1 (Coordinator)\nWire server index.ts + verify green on main"]

    M1 --> W2A["Wave 2A: visual-3d-export\n(Raycast, ThreeRelief, DIN 32976 Swell, STL)"]
    M1 --> W2B["Wave 2B: app-pages-core\n(F13 CSS, AppShell, Explore, Lens, Maps, Commons)"]
    M1 --> W2C["Wave 2C: viral-stage-pages\n(Wonder Reel, /feel/:id, /experience, /stage, /download)"]
    M1 --> W2D["Wave 2D: vault-seeder\n(scripts/seedPlates.ts, 12 Commons plates, GEMINI_MODELS.md)"]

    W2A & W2B & W2C & W2D --> M2["Merge Gate 2 (Coordinator)\nWire App.tsx routes + full build + Playwright boot"]

    M2 --> W3A["Wave 3A: critic-security-aikido\n(6-Cat Aikido Scan, XSS/Zod/Route Fuzz, 0 Vulns)"]
    M2 --> W3B["Wave 3B: critic-visual-a11y\n(Desktop + 390x844 Visual Audit, F13 CI, axe-core AAA)"]
    M2 --> W3C["Wave 3C: critic-test-qa\n(test-audit Prune, Live Core-5 Smoke, Demo Rehearsal)"]

    W3A & W3B & W3C --> SHIP["Final Ship Gate\n0 Aikido Vulns · 100% Green CI · Live APK · Cloud Run Live"]
```

### Why 2 Build Waves (5 + 4) Beat Dumping All 9 Agents Simultaneously
* **Wave 1 (5 parallel Neon XHigh workers)** builds the entire backend, hot-path audio/tactile engine, Zustand stores, and Capacitor 8 / Docker / CI layer against locked `packages/shared` contracts — **zero inter-worker dependencies**.
* **Wave 2 (4 parallel Neon XHigh workers)** builds all UI pages, 3D relief, exports, and seeded plates against the **real, merged backend endpoints and real `TactileSessionController`** on `main` — eliminating mock drift and last-minute integration bugs.
* **Wave 3 (3 parallel Neon XHigh critics)** adversarially audits security, visual craft, accessibility, test quality, and live partner calls before deployment.

---

## 3. Wave-by-Wave Roster, File Ownership & Mandatory Skills

### Wave 0 — Foundation Gate (Coordinator on `main`, Serial, ~15 min)
* **Owned Files:**
  * Root: `package.json`, `package-lock.json`, `.nvmrc` (`26.13.1`), `tsconfig.base.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`.
  * Shared: `packages/shared/package.json`, `packages/shared/tsconfig.json`, `packages/shared/src/{index,types,schemas,constants,brandTokens,braille,fourier}.ts`.
  * Skeletons: `apps/server/package.json`, `apps/server/tsconfig.json`, `apps/server/src/app.ts` (typed route-registration hooks), `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/src/engine/nativeHapticsTypes.ts` (locked JS bridge interface).
  * CI Unblockers (`ARCHITECTURE-AND-PACKAGES.md#8.7`): Update `.github/workflows/security-gates.yml` L248–252 so workspace `package.json` files covered by root `package-lock.json` pass cleanly, and align L64–66 for `build-apk.yml`'s isolated release job (or artifact distribution).
* **Exact Stack Pins:** `Node 26.13.1`, `Capacitor 8` (`^8.6.3` / `camera@^8.2.7` / `app@^8.1.2`), `Vite 8` (`^8.4.0` + `@vitejs/plugin-react@^6.3.0`), `React 19.3.1`, `Tailwind 4.3.5`, `Hono 4.13.23`, `@google/genai@^3.6.1`, `saxes@^6.0.0`, `typescript@^5.9.3`, `eslint@^9.39.5` (install via `npm` through Aikido Safe Chain — **never** `--legacy-peer-deps`).
* **Exit Gate:** `npm run typecheck && npm run lint && npm run build --workspace=@fingertip/shared` green + pushed to `origin/main`.

---

### Wave 1 — Core Engine, Backend & Native (5 Parallel Neon XHigh Workers, `workspace: "share"`)

| Worker Name | Exclusive Write Ownership (Zero Overlap) | Mandatory Skills & Docs to Read FIRST | Done Verification |
| --- | --- | --- | --- |
| **`backend-core`** | `apps/server/src/{index,config}.ts`, `lib/{logger,httpClient,errors,singleFlight,espressoQueue}.ts`, `middleware/rateLimit.ts`, `security/svgSanitizer.ts`, `db/{sqlite,artifactStore}.ts`, `services/espresso.ts`, `apps/server/__tests__/svgSanitizer.test.ts` | `AGENTS.md` §3 & §5 · `ARCHITECTURE-AND-PACKAGES.md` §1, §4, §8.3, §8.5 · local `docs/f13-espresso-api.md` *(NOT older global skill)* · `.agents/skills/test-audit/SKILL.md` | `tsc -b`, `eslint`, `vitest run svgSanitizer.test.ts` (18+ XSS/XXE/DoS payloads + golden pass-through + `ft_<id>_` prefixing) |
| **`ai-orchestrator`** | `apps/server/src/services/{gemini,tavily,gradium}.ts`, `apps/server/src/routes/{explore,lens,maps,voice}.ts` | `gemini-api-dev` skill + `gemini_search_docs` MCP · `gradium-api` / `gradium-speech-to-text` / `gradium-text-to-speech` · `tavily-sdk` · `MASTER-BUILD-BLUEPRINT.md` §3 · `ARCHITECTURE-AND-PACKAGES.md` §8.3, §8.7 | `tsc -b`, `eslint`, verify Interactions `v1` + Decisions `v1beta`, `<untrusted_data>` wrapping, `extractDrawableSubject`/`isExplicitTactileFeelIntent`, `VOICE_AGENT_TOOLS` (`labels: false` default), `google_maps` grounding, server-side `capture_id`, Gradium `api.gradium.ai` WS token broker + REST `/api/voice/speak` (8 KB) & `/api/voice/transcribe` (5 MB) proxy |
| **`commons-ws`** | `apps/server/src/routes/{artifacts,commons}.ts`, `apps/server/src/middleware/ogMeta.ts`, `apps/server/src/ws/experienceHub.ts` | `AGENTS.md` §3 · `MASTER-BUILD-BLUEPRINT.md` §1, §5 · `ARCHITECTURE-AND-PACKAGES.md` §1, §4, §8.5 | `tsc -b`, `eslint`, verify `timingSafeEqual(sha256, sha256)` stage WS auth (in-frame within 3s, never query string), HTML-escaped SSR OG, 300-phone `N→1` 12Hz→30Hz throttle |
| **`tactile-engine`** | `apps/web/public/worklets/tactile-friction.js`, `apps/web/src/platform/{apiClient,cameraBridge}.ts`, `apps/web/src/state/{plateStore,a11yStore,voiceStore}.ts`, `apps/web/src/engine/{TactileSessionController,svgSemanticizer,tactileField,svgPath2dExtractor,svgDomUtils,tactileAudio,hapticScheduler,fourierTimbre,orientationAids,gradiumClient}.ts` | `modern-web-guidance` · `gradium-api` · `MASTER-BUILD-BLUEPRINT.md` §5, §8.2 · `ARCHITECTURE-AND-PACKAGES.md` §1, §8.1–§8.3 | `tsc -b`, `eslint`, zero React re-renders in 120Hz hot path, `svgEl.getScreenCTM()!.inverse()`, silent open paper + `TactileEdgeIndex` 2-tier outer/inner contours + `256×256` `TactileField` + `updateRidgeTrace` / `playStepTransition` / `fireRidgeStitch` / `setIsolatedRegion`, Gradium `WS -> REST WAV -> HTML5 Audio -> Web Speech` cascade |
| **`mobile-native-ci`** | `apps/web/capacitor.config.ts`, `apps/web/android/**`, `apps/web/ios/**`, `apps/web/src/engine/{nativeHaptics,nativeHapticsWeb}.ts`, `.github/workflows/{ci,build-apk,build-ios}.yml`, `Dockerfile`, `.dockerignore`, `fly.toml` | `android-cli` skill · `AGENTS.md` §3 · `MASTER-BUILD-BLUEPRINT.md` §2 · `ARCHITECTURE-AND-PACKAGES.md` §4–§6 | `tsc -b`, `eslint`, Capacitor 8 (`API 36`, `JDK 21`, iOS SPM), origin-checked `MainActivity.kt` with white system bars + `systemBars \| displayCutout \| ime` insets, H5 adaptive icon, Pixel 11 Pro max-power 2-tier LRA `TactileHapticsPlugin.kt` (`USAGE_ACCESSIBILITY` double-impact `[0, 62, 16, 48]` @ 255 outer / `26ms` @ 165–195 inner), 40-char SHA-pinned Actions, non-root Alpine Docker |

**Coordinator Merge Gate 1:** Rebase & merge all 5 Wave-1 branches onto `main`, wire the 4 route groups + `experienceHub` into `apps/server/src/app.ts`, run `npm run typecheck && npm run lint && npm test`, and push green `origin/main` before starting Wave 2.

---

### Wave 2 — Visuals, F13 UI, Viral Stage & Seeding (4 Parallel Neon XHigh Workers, `workspace: "share"`)

| Worker Name | Exclusive Write Ownership (Zero Overlap) | Mandatory Skills & Docs to Read FIRST | Done Verification |
| --- | --- | --- | --- |
| **`visual-3d-export`** | `apps/web/src/engine/{raycastShadow.ts,ThreeReliefCanvas.tsx}`, `apps/web/src/export/{swellPaperCompiler,stlExporter}.ts`, `packages/shared/__tests__/brailleAndFourier.test.ts` | `ARCHITECTURE-AND-PACKAGES.md` §8.1, §8.4 · `MARKET-HCI-AND-RESEARCH.md` §5 · `f13-brand-ci-presentation.md` · `.agents/skills/test-audit/SKILL.md` | `tsc -b`, `eslint`, `vitest run brailleAndFourier.test.ts` (DIN 32976 `r=0.60mm`, 3-layer order, `6.0mm` white knockout, zero `patternTransform`, `React.lazy` Three.js, Register B plaster palette) |
| **`app-pages-core`** | `apps/web/vite.config.ts`, `apps/web/index.html`, `apps/web/public/{favicon.svg,fonts/*}`, `apps/web/src/styles/f13.css`, `apps/web/src/App.tsx`, `apps/web/src/components/{F13Icons,AppShell,TactileSvgCanvas,AccessibilityDrawer}.tsx`, `apps/web/src/pages/{ExplorePage,LensPage,MapsPage,CommonsPage}.tsx` | `.agents/skills/gemini-frontend-design/SKILL.md` + `docs/f13-brand-ci-presentation.md`, `docs/f13-website-design.md`, `docs/f13-brand-voice.md` *(F13 CI overrides)* · `modern-web-guidance` · `MASTER-BUILD-BLUEPRINT.md` §4–§5, §8.2 | `npm run build --workspace=@fingertip/web`, Vite 8 `rolldownOptions`, `0px` radius, `0.5px #8C8C8C` hairlines, `400/500` wt only, zero emojis/exclamation marks, pure `f13-signature` `#FFFFFF` light-paper lock (no dark switcher or screen curtain toggle), H5 brand mark, slim `44px` header + `Menu` drawer (`Always-on microphone: On/Off`) + `>88%` `/` canvas + `4px` always-on voice hairline (zero bottom speech button), `DOMParser` SVG mount (zero `dangerouslySetInnerHTML`) |
| **`viral-stage-pages`** | `apps/web/src/export/replayExporter.ts`, `apps/web/src/components/ShareFabricateModal.tsx`, `apps/web/src/pages/{FeelPostcardPage,ExperiencePhonePage,ExperienceStagePage,DownloadApkPage}.tsx` | `.agents/skills/gemini-frontend-design/SKILL.md` + `docs/f13-*.md` · `modern-web-guidance` · `MASTER-BUILD-BLUEPRINT.md` §1, §4, §6, §8.4–§8.5 | `tsc -b`, `eslint`, Register B 4-dot specimen trays on `/feel/:id` (+ Accessible Region List), `#222222` CAD `/stage` + WWDC19 haptic oscilloscope strip, silent haptics-only `/experience`, MP4-first Wonder Reel + `<120ms` PNG fallback, sharp `0px` `uqr` QR on `/download` |
| **`vault-seeder`** | `scripts/seedPlates.ts`, `apps/web/public/plates/*`, `docs/examples/*`, `GEMINI_MODELS.md`, `README.md` (model/API section sync) | `docs/f13-espresso-api.md` (local) · `ARCHITECTURE-AND-PACKAGES.md` §8.3, §8.7 · `MASTER-BUILD-BLUEPRINT.md` §1, §6 | Pre-bake deterministic offline plates (incl. real Espresso `human-heart` [8 regions, `-189 -332 387 561`] & 9:16 `acoustic-guitar` [6 regions], `berlin-mitte`, `renewable-chart`), `--smoke` key probe (`GET /models` + `saxes` `<style>`/`<marker>` probe), exact file:line model registry in `GEMINI_MODELS.md` |

**Coordinator Merge Gate 2:** Rebase & merge all 4 Wave-2 branches onto `main`, confirm `apps/web/src/App.tsx` mounts all 8 routes (`Explore`, `Lens`, `Maps`, `Commons`, `/feel/:id`, `/experience`, `/stage`, `/download`), run `npm run verify`, and push green `origin/main`.

---

### Wave 3 — Adversarial Masterpiece Verification (3 Parallel Neon XHigh Critics, `workspace: "inherit"`)

| Critic Name | Mandate & Tools | Pass Gate (Blocks Ship Until Green) |
| --- | --- | --- |
| **`critic-security-aikido`** | Run `aikido_full_scan` / `aikido_issues_list` MCP, write/run `apps/server/__tests__/routes.test.ts` + `packages/shared/__tests__/schemas.test.ts`, audit all 6 Aikido categories (`SCA`, `SAST`, `Secrets`, `GH Actions`, `Docker`, `Android`), grep `apps/web/dist` for any server key names, run `check-env.sh --strict`. | **0 Aikido vulnerabilities**, 0 leaked keys in client bundle, 100% pass on SVG XSS, magic-byte upload, SSRF allowlist, `timingSafeEqual`, Venue-NAT `429`, Gradium REST `/speak` & `/transcribe` caps/auth, and `security-gates.yml` YAML policy. |
| **`critic-visual-a11y`** | Boot real server + built `apps/web/dist`, write & run `tests/e2e/smoke.spec.ts` (Playwright + `@axe-core/playwright`), capture & visually inspect desktop (`1440×900`) and mobile (`390×844`) screenshots across `/`, `/lens`, `/maps`, `/commons`, `/feel/human-heart`, `/experience`, `/stage`, `/download`. | **0 `console.error`/`pageerror`**, **0 critical/serious axe WCAG 2.2 violations**, pure `f13-signature` `#FFFFFF` light-paper lock even under OS dark mode, always-on voice-first `/` invariants (slim `44–52px` header + `Always-on microphone: On` in `Menu` + `>88%` stage + `4px` voice hairline `<= 8px` + zero bottom speech button + `textCount === 0` SVG + 0 theme radios / 0 screen curtain button), `/feel/human-heart` Region list, verified `borderRadius === '0px'`, `boxShadow === 'none'`, zero emojis/exclamation marks, zero horizontal overflow. |
| **`critic-test-qa`** | Execute `.agents/skills/test-audit/SKILL.md` Workflow B across every `*.test.ts` / `*.spec.ts`, prune any mock-mirror/tautology/type-checker bloat, verify all 5 sponsor integrations live (`F13 Espresso`, `Gemini 4 Triad`, `Gradium`, `Tavily`, `Aikido`), and confirm critical-path JS `<= 110 KB` gz. | Lean, mutation-sensitive test suite (`npm run verify` + `npm run test:e2e` 100% green), `<= 110 KB` critical JS budget met, all 5 sponsors verified live. |

*(Any P0/P1 findings from Wave 3 are routed by Coordinator to a focused fix pass, re-verified once, and pushed to `main`.)*

---

## 4. Mandatory 7-Part Worker Brief Template

Because swarm workers start fresh with **zero** Coordinator conversation history, paste this exact structure into every `swarm add` brief:

```markdown
You own `<slice-name>` on Fingertip.

1. OWNED FILES (write ONLY these paths):
   - <exact paths>
   FORBIDDEN FILES (never edit): package.json, package-lock.json, tsconfig*.json, eslint.config.mjs, packages/shared/**, tools/**, docs/f13-espresso-api.md.

2. READ FIRST (mandatory before writing code):
   - AGENTS.md (§1, §3, §4, §5)
   - <exact skills: e.g. gemini-api-dev, modern-web-guidance, .agents/skills/gemini-frontend-design/SKILL.md, .agents/skills/test-audit/SKILL.md>
   - <exact spec sections: e.g. docs/ARCHITECTURE-AND-PACKAGES.md §1, §4, §8.3>

3. ARCHITECTURE & SECURITY INVARIANTS:
   - Stack: Node 26.13.1, Hono 4, node:sqlite, saxes, Vite 8 (rolldownOptions), React 19, Tailwind v4, Capacitor 8 (API 36 / JDK 21 / iOS SPM).
   - Zero client secrets, zero dangerouslySetInnerHTML/innerHTML/eval, zero banned packages (express, jsdom, axios, openai, framer-motion, lucide-react, etc.).
   - F13 Brand CI (UI): 0px radius, 0.5px #8C8C8C hairlines, Saans/Inter 400/500 only, no box-shadow, no emojis, no exclamation marks, #FFCF22 <= 5%.

4. CONTRACTS TO IMPORT / EXPORT:
   - Import shared types/schemas from `@fingertip/shared`.
   - Export <exact module signatures expected by Coordinator merge>.

5. WINDOWS / REPO GOTCHAS:
   - Run shell scripts via Git Bash (`C:\Program Files\Git\bin\bash.exe`), never broken WSL `bash`.
   - Prepend `C:\Users\Marlon\AppData\Local\Microsoft\WinGet\Packages\Gitleaks.Gitleaks_Microsoft.Winget.Source_8wekyb3d8bbwe` to PATH if running `check-env.sh` or committing.
   - Never bypass git hooks (`--no-verify`) and never stage unrelated files.

6. ESCALATION RULE:
   - If you need a new package or shared type/schema edit, STOP and @coordinator with the exact diff needed.

7. DEFINITION OF DONE:
   - Run `npm run typecheck && npm run lint` (and your slice tests if applicable).
   - Report back to @coordinator with: changed files, verification output, and any contract notes.
```

---

## 5. How to Launch This Swarm in Antigravity

### Recommended Slash Commands
* **Start the full build swarm:** Use **`/teamwork`** (or `/swarm`) in a fresh or compacted session to spawn the Coordinator + **Gemini 4 Neon (XHigh)** worker swarm with live board coordination and isolated `workspace: "share"` working copies.
* **Deep Wave-0 lock or Wave-3 critique:** Use **`/boost`** if you want extra-rigorous single-coordinator planning or deep multi-perspective verification.
* **Keep context crisp across waves:** Use **`/compact`** between Wave 1, Wave 2, and Wave 3 so the Coordinator's context stays razor-sharp.

### Ready-to-Paste Kickoff Prompt (Use Right After `/teamwork` or `/swarm`)

> Follow `docs/SWARM-EXECUTION-PLAYBOOK.md`, `AGENTS.md`, `docs/ARCHITECTURE-AND-PACKAGES.md`, and `docs/MASTER-BUILD-BLUEPRINT.md` strictly.
>
> 1. **Wave 0 (Coordinator solo on synced `main`):** Scaffold the `npm workspaces` monorepo (`Node 26.13.1`, `Capacitor 8.6.3`, `Vite 8.4.0`, `React 19.3.1`, `Hono 4.13.23`, `@google/genai@^3.6.1`, `saxes@^6.0.0`, `typescript@^5.9.3`, `eslint@^9.39.5`), lock `packages/shared`, fix `.github/workflows/security-gates.yml` for root workspace lockfiles, install once through Aikido Safe Chain, verify green (`typecheck`, `lint`, `shared` build), and push to `origin/main`.
> 2. **Wave 1 (5 parallel Gemini 4 Neon XHigh workers in `workspace: "share"`):** Spawn `backend-core`, `ai-orchestrator`, `commons-ws`, `tactile-engine`, and `mobile-native-ci` using the 7-part brief template and exact disjoint file ownership in `docs/SWARM-EXECUTION-PLAYBOOK.md`. Merge each verified slice onto `main`, wire `apps/server/src/app.ts`, verify green, kill finished workers, and push `origin/main`.
> 3. **Wave 2 (4 parallel Gemini 4 Neon XHigh workers in `workspace: "share"`):** Spawn `visual-3d-export`, `app-pages-core`, `viral-stage-pages`, and `vault-seeder`. Merge onto `main`, wire all routes in `App.tsx`, run `npm run verify`, kill finished workers, and push `origin/main`.
> 4. **Wave 3 (3 parallel Gemini 4 Neon XHigh critics in `workspace: "inherit"`):** Spawn `critic-security-aikido`, `critic-visual-a11y`, and `critic-test-qa`. Fix every P0/P1 finding until Aikido reports 0 vulnerabilities, Playwright + axe-core + F13 visual inspection pass on desktop & `390×844` mobile, and `npm run verify && npm run test:e2e` is 100% green.

---

## 6. Hackathon Time-Box Safeguard (Protecting Sun 14:00 CET)

* If Wave 1 + Wave 2 run past **Saturday 20:00 CET**, the Coordinator enforces **Gate A** (`ARCHITECTURE-AND-PACKAGES.md#8.6`): prioritize Hero Heart (`72 ↔ 150 BPM` + Gradium word-sync + `photo: true` 3D relief), Acoustic Guitar strum, live `~2.5s` Lens polygon demo, Tavily chart marker, and DIN 32976 Swell-Paper `.svg` before extra Commons plates or secondary `/experience` polish.
* Never cut **Wave 3's `critic-security-aikido`** or the **5 live sponsor integrations** — zero Aikido vulnerabilities and 5/5 working partners are non-negotiable for winning.
