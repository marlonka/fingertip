# Agent & Collaboration Guidelines — Fingertip

Read this file before writing or modifying code in this repository. Fingertip targets the **F13 Main Track**, **Aikido Security ("Most Secure Build")**, **Google DeepMind ("Best Use of Gemini")**, **Gradium**, and **Tavily** hackathon challenges.

## 1. Mandatory Git Sync Before Any Change (Team Ship Happens: `@marlonka` & `@flo-kohl`)

- **ALWAYS pull the latest `origin/main` BEFORE editing, creating, or deleting any file**, so both teammates and their agents stay in sync and avoid merge conflicts:
  ```bash
  git fetch origin main
  git status -sb
  git pull --rebase --autostash origin main
  ```
- If a rebase conflict occurs, **stop immediately and resolve or report it** before making further edits.
- Check `git log --oneline -n 5` after pulling to see what your teammate recently landed.
- Keep commits small, focused, and atomic using [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`), verify changes (`typecheck` / `lint` / `test` once scaffolded), and push promptly after committing when asked so the other teammate stays current.
- **Never commit `.env`, API keys, keystores, or personal secrets**, and never force-push `main`.
- **Stage only the exact files you intend to commit** (do not blindly `git add .` when untracked local files exist).

## 2. Canonical Project Specs (Read Before Implementing)

- Product, voice-camera UX, viral loops & keynote spec: `docs/MASTER-BUILD-BLUEPRINT.md`
- Stack, exact 18-package manifest, monorepo layout & Aikido security: `docs/ARCHITECTURE-AND-PACKAGES.md`
- 1:1 F13 Brand CI & UI laws (`0px` radius, `0.5px` hairlines, `Saans`/`Inter` 400/500 only, no emojis/uppercase/shadows/animation libs): `docs/f13-brand-ci-presentation.md` and `docs/f13-website-design.md`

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

- Before writing Gemini API code, consult the `geminiDocs` MCP server (`gemini_search_docs` / `gemini_get_doc`) or `https://aistudio.google.com/llms.txt` and follow the `gemini-api-dev` skill.
- Always use the current Google Gen AI SDK (`google-genai` for Python, `@google/genai` for TypeScript/JavaScript). Never use legacy SDKs (`google-generativeai` or `@google/generative-ai`).
- Use the **Interactions API** (`client.interactions.create`) for new features unless a specific capability requires `generateContent`.
- Use current recommended models (Gemini 4 Neon/Carbon/Hydrogen, Gemini 3.8 Flash, etc. — see `https://aistudio.google.com/docs/models`) and avoid deprecated models (`gemini-1.5-*`, `gemini-2.0-*`, `gemini-2.5-*`).
- **Prompt-injection & excessive-agency boundaries (OWASP LLM01/05/06):** Keep untrusted user prompts, camera text, and Tavily web snippets strictly inside user/data message boundaries — never concatenate untrusted input into system instructions. Treat all model output as untrusted before rendering or querying, and validate model-generated tool arguments against strict server-side schemas and allowlists.

## 5. F13 Espresso & Gradium Partner Constraints

- **F13 Espresso (`ESPRESSO_API_KEY`):** Call strictly server-side with `model: "espresso"`, explicit `300s` timeout, and `max_retries=0` (`maxRetries: 0`) so slow renders are never duplicated.
- **Gradium Realtime Voice (`GRADIUM_API_KEY`):** Authenticate server-side with header `x-api-key` against global host `api.gradium.ai` (never retired `eu.api.gradium.ai`). For browser/mobile WebSockets, mint short-lived single-use client tokens server-side (`POST https://api.gradium.ai/api/api-keys/token`) behind rate limiting — never send `GRADIUM_API_KEY` to the client.
