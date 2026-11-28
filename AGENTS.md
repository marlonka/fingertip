# Agent & Collaboration Guidelines — Fingertip

Read this file before writing or modifying code in this repository. Fingertip targets the **F13 Main Track**, **Aikido Security ("Most Secure Build")**, **Google DeepMind ("Best Use of Gemini")**, **Gradium**, and **Tavily** hackathon challenges.

## 1. Trunk-Based Collaboration & Anti-Drift Protocol (Team Ship Happens: `@marlonka` & `@flo-kohl`)

Both teammates and all AI agents MUST advance **`main`** in **one unified direction** — no competing implementations, no silent drift, and **zero abandoned trash branches or orphan worktrees**.

### A. Mandatory Sync & Awareness Before Any Change
- **ALWAYS sync with `origin/main` and inspect recent team activity BEFORE editing, creating, or deleting any file:**
  ```bash
  git fetch origin --prune
  git status -sb
  git pull --rebase --autostash origin main
  git log --oneline -n 10
  git branch -a
  ```
- If a rebase conflict occurs, **stop immediately and resolve or report it** before making further edits.
- Check recent commits (and Florian's `tools/` live commit tracker) so you never duplicate work your teammate just started or landed.

### B. Clear Territory & Shared-Contract Discipline
- **Shared foundation (`packages/shared/`, root `package.json`, `package-lock.json`):** Change in small, atomic commits and push to `main` **first** so both teammates and all agents build against the exact same types, schemas, brand tokens, and lockfile.
- **Disjoint working areas:** Respect active ownership so two people/agents never edit the same file at once (e.g., `tools/` is Florian's live collaboration tooling; `apps/server/` and `apps/web/` split cleanly by module/page; `docs/pitch/` stays isolated from app code).
- **No silent architecture pivots:** If a contract, model, or design choice must change, update `docs/` or `packages/shared/` on `main` first instead of coding in a conflicting direction.

### C. Advance `main` Cleanly — Short-Lived Worktrees & Zero Trash Branches
- **`main` is the single source of truth and must ALWAYS stay green, buildable, and demo-ready.**
- **Small, focused changes** (docs, config, single-owner fixes): Commit directly on synced `main` with scoped [Conventional Commits](https://www.conventionalcommits.org/) (`feat(web):`, `feat(server):`, `feat(tools):`, `fix(security):`, `docs:`, `chore:`) so the `tools/` tracker stays crystal-clear, verify checks, and push promptly.
- **Parallel features & agent swarm worktrees:** Use **short-lived** branches/worktrees (`feat/<area>`, `fix/<area>`) aimed at landing within **< 60 minutes** — never let branches diverge for hours.
- **Merge to `main` as soon as a slice is verified and green:**
  1. Rebase onto latest `origin/main` (`git fetch origin --prune && git rebase origin/main`).
  2. Run verification (`typecheck` / `lint` / `test` / secret checks once scaffolded).
  3. Fast-forward or cleanly merge into `main` and push `origin main`.
- **PR & merge ownership (zero racing):** Whoever opens and owns an active PR finishes committing, waits for green CI gates, merges it into `main`, deletes the branch immediately, and pings the teammate to `git pull` — never merge or edit a teammate's active PR mid-flight unless they explicitly hand it off. Automated Dependabot PRs may be merged by either teammate once CI is green.
- **Delete merged branches & worktrees IMMEDIATELY (zero clutter):**
  ```bash
  git branch -d <branch>
  git worktree remove <path>   # if a worktree was used
  git worktree prune
  git push origin --delete <branch>  # if the branch was pushed
  ```
- Keep `git branch -a` and `git worktree list` clean at all times — only `main` plus actively running work. Never leave stale WIP, backup, or experiment branches behind.
- **Safe staging & history hygiene:** Stage only the exact files you intend to commit (never blind `git add .` when untracked local files exist), never commit `.env`/keys/keystores, and never force-push `main`.

## 2. Canonical Project Specs (Read Before Implementing)

- Product, voice-camera UX, viral loops & keynote spec: `docs/MASTER-BUILD-BLUEPRINT.md`
- Stack, exact 18-package manifest, monorepo layout & Aikido security: `docs/ARCHITECTURE-AND-PACKAGES.md`
- 1:1 F13 Brand CI & UI laws (`0px` radius, `0.5px` hairlines, `Saans`/`Inter` 400/500 only, no emojis/uppercase/shadows/animation libs): `docs/f13-brand-ci-presentation.md` and `docs/f13-website-design.md`
- **Frontend & landing page craft:** When building or redesigning web pages or landing pages, load and follow `.agents/skills/gemini-frontend-design/SKILL.md` while keeping Fingertip's F13 Brand CI rules (`docs/f13-brand-ci-presentation.md` and `docs/f13-website-design.md`) as the overriding visual authority.
- **Testing discipline (useful tests only):** Before writing, editing, or reviewing tests, load and follow `.agents/skills/test-audit/SKILL.md` — write and keep only high-signal behavioral, security, and invariant tests (never tests for tests' sake).
- **Swarm code review, simplification & AI-slop rounds:** After every wave merge and before ship, load and follow `.agents/skills/swarm-code-quality/SKILL.md` (deterministic gates, 4-specialist adversarial review, app UI/text-bloat AI-slop detection, Aikido MCP scans, and bounded 2-loop simplification).
- **Dynamic knowledge graph & impact analysis:** Before refactoring shared contracts/routes/core modules, debugging cross-layer bugs, or closing a merge gate, load and follow `.agents/skills/knowledge-graph/SKILL.md` (`node .agents/skills/knowledge-graph/scripts/kg.mjs`) to compute blast radius, catch cross-boundary drift, and keep `docs/knowledge-graph/` synced as the single source of truth.
- **Local-only partner API guidelines:** Keep F13's unreleased Espresso API guide (`docs/f13-espresso-api.md`, gitignored) and its raw private endpoint URL strictly local — **never** commit them to the public repository; always configure the endpoint via `ESPRESSO_BASE_URL` in `.env`.

## 3. Aikido Security-by-Design Rules (Zero-Vulnerability Target)

- **Server-side secrets only:** Keep all partner and runtime keys (`ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, `STAGE_HOST_SECRET`, `VONAGE_*`, `CLICKHOUSE_*`, `AIKIDO_TOKEN`) strictly server-side — never in `apps/web`, `VITE_*` (only `VITE_API_BASE_URL` is allowed), `NEXT_PUBLIC_*`, `EXPO_PUBLIC_*`, `REACT_APP_*`, `PUBLIC_*`, or APK bundles.
- **No committed secrets or scanner bypasses:** Never commit `.env` or real credentials. Ensure local hooks are active (`git config core.hooksPath .githooks`) and run `./scripts/check-env.sh --strict` before committing. Never bypass hooks with `--no-verify`, never add `.gitleaksignore` / `.osv-scanner.toml` suppressions, and never insert `gitleaks:allow` comments.
- **Strict SVG sanitization (XSS & XXE prevention):** Never use `dangerouslySetInnerHTML`, `.innerHTML`, `eval`, or `new Function`. Sanitize all SVGs server-side through our strict `saxes` allowlist re-serializer (and enforce a max byte/node limit; never regex-based stripping) and mount on the client via `DOMParser('image/svg+xml')` paired with a strict CSP (no `'unsafe-inline'` or `'unsafe-eval'` in `script-src`). Strip and reject `<script>`, `<foreignObject>`, `<style>`, inline `style="..."` attributes / CSS `url()`, `<a>`, `<feImage>`, SMIL `<animate>`/`<animateTransform>`/`<animateMotion>`/`<set>`, `<use>`, `<image>`, `<object>`, `<embed>`, `<iframe>`, XML `<!DOCTYPE>`/`<!ENTITY>`, `on*` event attributes, and `javascript:` / `data:` / `vbscript:` / remote `href`/`xlink:href` URIs.
- **HTTP security headers, cookies & CORS:** Set a strict Content Security Policy (CSP), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` / `frame-ancestors 'none'`, `HttpOnly; Secure; SameSite=Lax` on session cookies, and lock CORS origins to `APP_ORIGIN` (never `*` with credentials).
- **Auth & rate limiting on proxy/token endpoints:** Enforce rate limiting, concurrency caps, and session/auth gating on expensive or credit-bearing routes (especially Gradium WebSocket token minting, F13 Espresso 300s renders, Gemini, and Tavily proxy endpoints).
- **Runtime firewall (Zen by Aikido):** When scaffolding the backend, wire Zen by Aikido (`@aikidosec/firewall` / `aikido-zen`) at process startup for runtime protection against SSRF, SQLi, path traversal, and command injection.
- **Safe dependency installation:** Install packages through **Aikido Safe Chain** (`npm`, `pnpm`, `pip`, `uv`), keep dependencies minimal, and commit lockfiles so CI OSV-Scanner and Aikido SCA scan exact resolved versions.
- **Zero-SAST-finding habits:**
  - Use parameterized queries exclusively on `node:sqlite` (and any ClickHouse queries) and strict Zod/Pydantic validation on all HTTP inputs, uploads, and WebSocket frames (verify image uploads by magic bytes, reject SVG uploads as images, randomize stored filenames).
  - Never use `eval()`, `new Function()`, `innerHTML`, `dangerouslySetInnerHTML`, `child_process.exec()` with interpolated strings, Python `shell=True`, `pickle.loads` on untrusted data, or TLS bypass flags (`rejectUnauthorized: false`, `verify=False`).
  - Never log API keys, auth headers, or raw `.env` values, and never return stack traces in HTTP error responses.
  - Enforce explicit timeouts and strict URL/host allowlists on all outbound HTTP calls (prevent SSRF).
- **CI/CD hygiene:** Pin every third-party GitHub Action to a full 40-character commit SHA (`persist-credentials: false` on checkout), declare minimal `permissions:` and `timeout-minutes:`, never use `pull_request_target` or `${{ ... }}` directly inside `run:`, and verify SHA-256 digests on downloaded binaries (never unverified `curl | sh`).

## 4. Google DeepMind Gemini API Guidelines

- **Canonical Google DeepMind references:** Read `docs/gemini-4-berlin-builder-guide.md` (November 2026 model dictionary, `v1` vs `v1beta` client split, thinking levels, Managed Agents, agentic video understanding) and `docs/gemini-decisions-api.md` (full Decisions API spec, `noul`/`choice`/`score` semantics, limits, and best practices).
- Before writing Gemini API code, consult the `geminiDocs` MCP server (`gemini_search_docs` / `gemini_get_doc`) or `https://aistudio.google.com/llms.txt` and follow the `gemini-api-dev` skill.
- Always use the current Google Gen AI SDK (`google-genai>=3.2.0` for Python, `@google/genai@latest` for TypeScript/JavaScript). Never use legacy SDKs (`google-generativeai` or `@google/generative-ai`).
- Use the **Interactions API** (`client.interactions.create` on stable `v1`) for stateful multi-turn model calls unless a specific capability requires `generateContent`, and use a separate `v1beta` client (`apiVersion: 'v1beta'` / `http_options={"api_version": "v1beta"}`) for the **Decisions API** (`gemini-decision-1`), **Managed Agents** (`antigravity-preview-09-2026`, `deep-research-preview-04-2026`), and **Environments**.
- **Interactions `v1` multimodal input invariant (empirically verified):** On stable `v1`, `interactions.create({ input })` rejects bare `[{ type: 'text', ... }, { type: 'image', ... }]` arrays (HTTP 400 — `v1beta`-only). Always wrap multimodal content arrays in a `UserInputStep`: `input: [{ type: 'user_input', content: [{ type: 'text', text }, { type: 'image', data, mime_type, resolution }] }]`.
- **Primary Hackathon Cloud Target (Google Cloud Run):** Deploy the existing `Dockerfile` to **Google Cloud Run** (`europe-west3`, project `<redacted-gcp-project>`) locked to `--min-instances=1 --max-instances=1 --no-cpu-throttling --concurrency=600 --timeout=360` with `DB_PATH=/tmp/fingertip.sqlite` (single warm container keeps the 300-phone `/ws/stage`↔`/ws/experience` hub and SQLite state unified; keep `fly.toml` as post-hackathon NVMe fallback). Point GitHub Actions `vars.API_BASE_URL` at the deployed Cloud Run HTTPS URL for `build-apk.yml`.
- Import verified model strings from one central module (see `docs/gemini-4-berlin-builder-guide.md` and `packages/shared/src/constants.ts`: `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-decision-1`, `gemini-3.5-flash-lite`, `gemini-3.8-live`, `gemini-3.8-flash-tts`, etc.) and avoid deprecated models (`gemini-1.5-*`, `gemini-2.0-*`, `gemini-2.5-*`).
- **Decisions API (`gemini-decision-1`) discipline:** Keep questions atomic and positively phrased, write full questions in `instructions` (the model never sees question keys), add `true_description`/`false_description` criteria on ambiguous `noul` checks (probabilities always fall in `[0.01, 0.99]`), remember `choice` keys sort alphabetically in UTF-8 order so always use an explicit catch-all key named `other` (never positional labels like `none_of_the_above`), and check `confidence` in code to escalate low-certainty or safety-critical cases.
- **Prompt-injection & excessive-agency boundaries (OWASP LLM01/05/06):** Keep untrusted user prompts, camera text, and Tavily web snippets strictly inside user/data message boundaries — never concatenate untrusted input into system instructions. Treat all model output as untrusted before rendering or querying, and validate model-generated tool arguments against strict server-side schemas and allowlists.

## 5. F13 Espresso & Gradium Partner Constraints

- **F13 Espresso (`ESPRESSO_BASE_URL`, `ESPRESSO_API_KEY` — keep official API guide local/gitignored):** Call strictly server-side with `model: "espresso"`, explicit `300s` timeout, `max_retries=0` (`maxRetries: 0`), `<= 2 req/s` per email (`Retry-After` on `429`), stateless last `user` message (`<= 8,000` chars text, `<= 8 MB` total JSON body). Supports at most **one** reference image per request as an OpenAI `image_url` **base64 data URL** (`PNG`/`JPEG`/`WebP` `<= 5 MB`; remote `https://` links are never fetched and return `400`). A request with a reference image **always** returns a **drawing** of that picture (never a diagram, chart, or map, regardless of text); words are optional and `labels`/`language`/`photo: true` all apply. Validate image magic bytes server-side (reject SVG uploads and remote URLs) and never pass raw base64 inside LLM agent tool arguments (use an opaque `capture_id`/`image_path` resolved server-side).
- **Gradium Realtime Voice (`GRADIUM_API_KEY`):** Authenticate server-side with header `x-api-key` against global host `api.gradium.ai` (never retired `eu.api.gradium.ai`). For browser/mobile WebSockets, mint short-lived single-use client tokens server-side (`GET https://api.gradium.ai/api/api-keys/token`) behind rate limiting — never send `GRADIUM_API_KEY` to the client.
