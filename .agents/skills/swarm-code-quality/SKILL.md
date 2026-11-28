---
name: swarm-code-quality
description: >-
  Orchestrates a multi-agent code simplification, adversarial code review,
  app AI-slop detection (UI text bloat, generic SaaS chrome, hollow controls,
  AI copy clichés, React/multi-agent code slop), and quality-hardening round
  using Google Antigravity's native /swarm (or solo subagents outside /swarm).
  Combines deterministic gates, 4 parallel read-only specialist reviewers,
  confidence-gated adversarial triage (>= 80), disjoint fix-and-simplify
  execution, and strict 2-loop convergence. Use after every swarm feature wave
  or merge round, before shipping a milestone, or whenever asked to simplify,
  review, detect/remove AI slop, cut app text bloat, or harden code quality.
---

# Swarm Code Quality — Adversarial Review, AI-Slop Detection & Simplification Round

Turns every post-wave merge or pre-ship checkpoint into a fast, zero-noise, multi-agent quality gate. Eliminates both **code-level AI slop** (cross-worker duplication, silent failures, type erosion, verbosity bloat, hot-path leaks, security/spec drift) AND **app-level UI/UX/copy AI slop** (walls of explanatory text, verbose helper blurbs, rounded/gradient SaaS clichés, decorative badges, buzzword copy, dead/impostor controls) without causing refactor thrashing or test tampering.

## Core Operating Laws

1. **Machine Before LLM (Deterministic Baseline First):** Never burn specialist review context hunting syntax, type, lint, secret, or static-SAST errors. Run `typecheck`, `lint`, `test`, `check-env.sh --strict`, and Aikido MCP first; attach exact outputs to the review round.
2. **Read-Only Parallel Critique → Disjoint Scoped Fixes:** Reviewers ALWAYS run read-only (`workspace: "inherit"`) in parallel against the merged snapshot. Only verified findings proceed to disjoint writing fixers (`workspace: "share"`), preserving `AGENTS.md` §1B and `docs/SWARM-EXECUTION-PLAYBOOK.md` Golden Laws #1–#2.
3. **Confidence-Gated Adversarial Disproof (Sub-1% False Positives):** Every candidate finding carries a `0–100` confidence score and concrete code evidence. Coordinator actively tries to **disprove** every finding before accepting it. Drop stylistic nits and speculative noise.
4. **Clarity Over Brevity & Behavior Preservation:** Simplifications (`P2`) MUST preserve exact observable behavior — never compress readable code into clever one-liners or nested ternaries, and never collapse distinct concerns. Only `P0`/`P1` bug or security fixes alter behavior.
5. **Zero Test Tampering:** Fixers are strictly forbidden from deleting, skipping, or weakening existing assertions to turn tests green. Test pruning happens exclusively under [`.agents/skills/test-audit/SKILL.md`](../test-audit/SKILL.md) rules.
6. **Hard 2-Loop Convergence:** Maximum **2 review–fix loops** per round. Never oscillate on cosmetic diffs. If a dispute or `< 2%` churn loop remains after Loop 2, stop and escalate concisely to the user.

---

## Choose Operating Mode

| Mode | When to Use | Diff Scope | Reviewers | Mandatory Extra Gates |
| --- | --- | --- | --- | --- |
| **A. Post-Wave Round *(Default)*** | Right after merging Wave 1, Wave 2, or any multi-worker wave onto `main` | `git diff <wave-base>..HEAD` (all wave files) | All **4 parallel specialists** via `/swarm` (`workspace: "inherit"`) | `npm run verify` + `check-env.sh --strict` + `aikido_scan_paths` |
| **B. Pre-Merge Slice** | Fast cleanup of a single feature branch before merging to `main` | `git diff origin/main..HEAD` | Condensed pass (1–2 reviewers or solo/subagent outside `/swarm`) | `npm run typecheck && npm run lint` + slice tests + `aikido_scan_paths` |
| **C. Milestone / Pre-Ship** | Wave 3 / feature freeze / final judging hardening | Full touched codebase (`packages/`, `apps/`, `.github/`, `Dockerfile`) | All **4 parallel specialists** + visual/a11y browser check | Mode A gates **+** `aikido_deep_review` + `npm run test:e2e` + `test-audit` full prune + `<= 110 KB` gz critical JS check |

---

## 6-Phase Round Execution Protocol

### Phase 0 — Scope Lock & Deterministic Baseline (Coordinator)

1. Sync and lock the exact review snapshot (`git status -sb`, `git log --oneline -n 10`). Record `<wave-base>` and capture the exact changed file list:
   ```powershell
   git diff --name-only <wave-base>..HEAD
   git diff --stat <wave-base>..HEAD
   ```
2. Run deterministic verification gates BEFORE spawning reviewers:
   - `npm run typecheck` (`tsc -b`)
   - `npm run lint` (`eslint . --max-warnings=0`)
   - `npm test` (Vitest)
   - Secret & hook hygiene via Git Bash (never broken WSL `bash`):
     ```powershell
     & "C:\Program Files\Git\bin\bash.exe" -lc 'export PATH="/c/Users/Marlon/AppData/Local/Microsoft/WinGet/Packages/Gitleaks.Gitleaks_Microsoft.Winget.Source_8wekyb3d8bbwe:$PATH"; ./scripts/check-env.sh --strict'
     ```
   - Call Aikido MCP **`aikido_scan_paths`** with `root` set to the repo root and `paths` listing all added/modified source, config, workflow, Docker, and mobile files (files only, never directories). If `package.json` or `package-lock.json` changed, also call **`aikido_oss_dependency_scan`**.
   - If `apps/web/src/` files changed, run the fast deterministic **AI-Slop Grep Scan** in [references/ai-slop-detection.md](./references/ai-slop-detection.md) §6 (flags banned AI buzzwords, emojis, rounded/shadow/gradient/blur/pulse classes, `transition-all`, dead `href="#"` / empty `onClick`, and `key={index}`) and attach hits to Phase 1 briefs.
3. If deterministic checks fail on obvious build/lint errors, fix those mechanical breakages first so specialists analyze clean, compiling code.

---

### Phase 1 — Parallel Adversarial Review Swarm (Read-Only)

Read [references/specialist-rubrics.md](./references/specialist-rubrics.md), [references/ai-slop-detection.md](./references/ai-slop-detection.md), and [references/swarm-briefs.md](./references/swarm-briefs.md).

- **Inside an active `/swarm` (or when asked to run a swarm quality round):** Spawn all **4 orthogonal read-only specialists** simultaneously via `swarm` (`action: "add"`, `workspace: "inherit"`, Coordinator's model) using the exact brief templates in [references/swarm-briefs.md](./references/swarm-briefs.md), pasting `<wave-base>..HEAD`, the changed file list, and Phase 0's Aikido/verify/slop-grep summary.
- **Outside `/swarm` (Mode B quick slice):** Run the same 4 orthogonal lenses sequentially or via `invoke_subagent` (`TypeName: "research"` for read-only critique, then apply verified fixes).

| Roster Name | Workspace | Orthogonal Mandate | Primary References |
| --- | :---: | --- | --- |
| **`review-reuse-simplify`** | `inherit` | Cross-worker duplication, code/React AI-slop (verbosity, God components, `key={index}`, derived-state `useEffect`), deep nesting / nested ternaries, dead exports, clarity-over-brevity simplification, comment drift | `references/specialist-rubrics.md` §3 · `references/ai-slop-detection.md` §5 · `AGENTS.md` §2 |
| **`review-correctness-types`** | `inherit` | Behavioral bugs, silent failures / swallowed errors / resource leaks, type-design invariants (`as any` / illegal states), hollow/impostor dead controls (`onClick={() => {}}`, fake metrics), cross-wave integration seams | `references/specialist-rubrics.md` §4 · `references/ai-slop-detection.md` §4 · `packages/shared/src/{types,schemas}.ts` |
| **`review-perf-architecture`** | `inherit` | 120Hz hot-path zero-React-rerender (`TactileEdgeIndex` + `256×256` `TactileField` + silent open paper + max-power 2-tier/raised-ink trace), async parallelism, memory/WS/SSE lifecycle, bundle size (`<= 110 KiB` gz / lazy `three`), **App UI/UX/Copy AI-Slop detection (text bloat budgets, `/` `>88%` always-on voice-first minimalism, pure `f13-signature` light-paper lock, SaaS chrome clichés, AI buzzwords, F13 Brand CI & Voice)**, blind-first A11y, DIN 32976 swell physics | `references/specialist-rubrics.md` §5 · `references/ai-slop-detection.md` §1–§3 · `docs/ARCHITECTURE-AND-PACKAGES.md` §1, §8 · `docs/f13-brand-voice.md` |
| **`review-security-contracts`** | `inherit` | All 6 Aikido categories (`SCA`/`SAST`/`Secrets`/`Actions`/`Docker`/`Android`), `saxes` + `DOMParser`, OWASP LLM01/05/06, Core 5 partner wire guards, `test-audit` bloat & anti-tampering | `references/specialist-rubrics.md` §6 · `AGENTS.md` §3–§5 · `.agents/skills/test-audit/SKILL.md` |

Wait for all 4 specialists to report structured findings on the board. Do NOT spawn fixers before Phase 2 triage completes.

---

### Phase 2 — Coordinator Adversarial Triage & Disproof Gate

Aggregate all 4 specialist reports into one deduplicated ledger and filter ruthlessly:

1. **Deduplicate & Merge:** Collapse overlapping findings on the same symbol/block into a single canonical issue keeping the highest severity and combined evidence.
2. **Apply Strict Confidence Thresholds:**
   - **`P0` (Blocker — security vuln, data loss, crash, broken contract, test tampering):** Keep if `confidence >= 75` (**fail-open for security** — never silently drop a plausible exploit; inspect the actual code path to confirm or disprove).
   - **`P1` (High — real logic bug, silent failure, perf/hot-path regression, cross-worker duplicate utility, spec/F13/partner-wire violation):** Keep if `confidence >= 80`.
   - **`P2` (Simplification — dead code, readability refactor, comment rot, local complexity reduction):** Keep ONLY if `confidence >= 85` AND strictly inside files touched in `<wave-base>..HEAD`.
   - **Drop immediately:** Any finding below threshold, any purely stylistic preference already governed by `eslint.config.mjs`, or any speculative "what-if" lacking a concrete failure mode.
3. **Adversarial Disproof Check:** For every surviving finding, verify directly against the source file:
   - Does TypeScript `strict` (`noUncheckedIndexedAccess`, etc.), Zod (`packages/shared/src/schemas.ts`), or Hono middleware ALREADY prevent this?
   - Is this an intentional documented constraint in `AGENTS.md` or `docs/ARCHITECTURE-AND-PACKAGES.md`?
   - Would the proposed "simplification" reduce clarity, hide an invariant, or widen scope unnecessarily?
   If disproved, reject it with a 1-line rationale in the triage log.
4. **Kill Read-Only Reviewers Immediately** (`swarm kill` on all 4 `review-*` workers once their reports are harvested) to keep the roster clean.

---

### Phase 3 — Disjoint Fix & Simplify Pass (`workspace: "share"`)

If `0` verified findings remain, skip directly to Phase 5!

1. **Shared Contract Changes First:** If any verified `P0`/`P1` requires editing `packages/shared/`, root config, or `package.json`, the Coordinator applies, verifies (`tsc -b && eslint`), and commits it on `main` BEFORE spawning fixers.
2. **Dispatch Disjoint Fixers (Zero File Overlap):**
   - **`<= 5` files in one workspace:** Apply directly via a single focused fixer (`fix-round`, `workspace: "share"`) or Coordinator.
   - **Multi-workspace fixes:** Partition strictly by non-overlapping file paths (e.g., `fix-server`, `fix-web`, `fix-native-ci`), each in `workspace: "share"`, using the Fixer Brief in [references/swarm-briefs.md](./references/swarm-briefs.md) listing ONLY the verified finding IDs and exact owned files.
3. **Mandatory Fixer Constraints:**
   - Apply ONLY the approved finding IDs — zero drive-by refactors outside scope.
   - For every `P0`/`P1` bug or security fix, add/tighten a targeted regression test ONLY if it passes the 3-Gate Keep Test in [`.agents/skills/test-audit/SKILL.md`](../test-audit/SKILL.md).
   - For every `P2` simplification, preserve identical external behavior and existing passing tests without weakening a single assertion.
   - Re-run `npm run typecheck && npm run lint` and relevant Vitest suites before reporting back.

---

### Phase 4 — Verification, Loop-2 Check & Stopping Criteria

1. Rebase and merge verified fixer branch(es) cleanly onto `main` (resolving zero-conflict disjoint slices).
2. Run full deterministic verification on `main`:
   - `npm run verify` (`typecheck && lint && test && build && audit:deps`)
   - `scripts/check-env.sh --strict` (Git Bash + Gitleaks PATH)
   - `aikido_scan_paths` on every file modified during Phase 3 (must return **0 findings**).
   - **Mode C (Milestone / Pre-Ship) ONLY:**
     - Run `aikido_deep_review` (then poll `aikido_deep_review_status` until complete — never call `aikido_deep_review` twice for the same scan).
     - Run `npm run test:e2e` (Playwright + `@axe-core/playwright`) and visually inspect desktop (`1440×900`) & mobile (`390×844`) screenshots specifically for **App AI-Slop & text density** (zero walls of text, zero SaaS card/badge/gradient clichés, calm Swiss drafting-instrument density).
     - Verify `apps/web/dist` contains zero server secret key names and critical-path JS stays `<= 110 KB` gz.
3. **Targeted Loop-2 Re-Verification (ONLY if Phase 3 edited `> 100` LOC or touched `P0` security/concurrency code):**
   - Spawn a single read-only verifier (`verify-round-fixes`, `workspace: "inherit"`) scoped strictly to the Phase 3 fix diff (`git diff <pre-fix-sha>..HEAD`) to confirm every `P0`/`P1` is truly resolved and zero regressions were introduced.
   - If Loop 2 uncovers a genuine `P0`/`P1` regression, apply ONE final surgical fix and re-run deterministic checks.
4. **Hard Convergence Stop (Max 2 Loops):**
   - **PASS & STOP** when: `0` open P0/P1, `npm run verify` green, `check-env.sh --strict` green, `aikido_scan_paths` = `0` findings (plus Mode C gates when in Mode C).
   - **ESCALATE & STOP** if after Loop 2 any P0/P1 remains disputed or edits exhibit `< 2%` semantic churn (cosmetic flip-flopping). Present the exact unresolved finding to the user — never enter Loop 3 automatically.

---

### Phase 5 — Trunk Land & Zero-Clutter Cleanup

1. Stage only intended files, commit cleanly on `main` using scoped Conventional Commits (e.g., `refactor(server): simplify espresso queue and close silent catch gaps` / `fix(security): harden upload validation from Wave 1 quality round`), and push `origin main`.
2. Immediately kill every remaining review/fix/verify worker (`swarm kill`), delete merged local branches (`git branch -d`), and prune worktrees (`git worktree prune`) so `git branch -a` and `git worktree list` stay spotless (`AGENTS.md` §1C).
3. Emit the concise **Round Quality Scorecard**:
   - **Scope & Mode:** `<mode>`, `<wave-base>..HEAD`, files reviewed.
   - **Findings Funnel:** `Raw → Disproved/Dropped → Verified (P0 / P1 / P2) → Fixed`.
   - **Key Improvements:** 3–7 crisp bullets grouped by Security, Correctness, Performance/Architecture, App AI-Slop/UI Restraint, and Simplification (with `file:line`).
   - **App AI-Slop & Text-Density Verdict:** Confirm `0` workspace prose walls, `0` banned AI clichés/emojis/`!`, `0` SaaS visual clichés (rounded/shadow/gradient/card-in-card), and `0` hollow/dead controls.
   - **Gate Proof:** Exact pass status of `npm run verify`, `check-env.sh --strict`, Aikido MCP (`0` findings), and Mode C checks (if run).
   - **Escalations (only if any):** Concrete unresolved tradeoffs needing human judgment.
