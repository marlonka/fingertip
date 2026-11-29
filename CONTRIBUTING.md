# Contributing to Fingertip

> **Hackathon Notice (Nov 28–30, 2026):** During the **Big Berlin Hackathon**, write access and commits are restricted to **Team Ship Happens** (`@marlonka` and `@flo-kohl`). Community pull requests open after November 30, 2026.

---

## 1. Local Environment Setup

1. Use **Node `26.13.1` LTS** (pinned in `.nvmrc`).
2. Activate the repository Git security hooks immediately after cloning:
   ```bash
   git config core.hooksPath .githooks
   ```
   `.githooks/pre-commit` and `.githooks/pre-push` run `gitleaks` and secret-file hygiene checks automatically. Never bypass hooks with `--no-verify`.
3. Create your local environment file with owner-only permissions (`0600`) and never commit it:
   ```bash
   install -m 600 .env.example .env
   ```
4. Install packages through **Aikido Safe Chain** (`npm ci` / `npm install`) and commit `package-lock.json` whenever dependencies change.

---

## 2. Trunk-Based Workflow and Conventional Commits

- Sync with `origin/main` before making edits (`git fetch origin --prune && git pull --rebase --autostash origin main`).
- Keep `main` green, buildable, and demo-ready at all times. Use short-lived feature branches or worktrees (`feat/<area>`, `fix/<area>`) for parallel work and delete merged branches immediately.
- Use scoped [Conventional Commits](https://www.conventionalcommits.org/):
  - `feat(web): add zoom-adaptive contour detail reveal`
  - `fix(server): harden IPv4-mapped IPv6 SSRF validation`
  - `docs: synchronize API reference with shipped routes`
  - `chore(ci): update pinned scanner binary digest`
- Follow F13 Swiss editorial standards across UI copy and documentation: clear, direct technical prose with zero emojis and zero exclamation marks.

---

## 3. Mandatory Verification Commands

Run the full verification pipeline before opening a pull request or pushing to `main`:

```bash
./scripts/check-env.sh --strict   # Env permissions, forbidden files, and gitleaks scan
npm run verify                    # tsc -b (TS 7.0.2), eslint --max-warnings=0, Vitest (14 high-signal tests), builds, npm audit
npm run test:security             # SVG sanitizer, shared schema, HTTP header/auth, and Live token/explore route suites
npm run test:e2e                  # Playwright smoke: `/` renders a sanitized plate; built bundles contain no secret names
```

---

## 4. Pre-Push Security and Quality Checklist

- [ ] `./scripts/check-env.sh --strict` passes with zero warnings or secret findings (no `.gitleaksignore` or `gitleaks:allow` suppressions)
- [ ] All partner credentials (`ESPRESSO_*`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, `STAGE_HOST_SECRET`, `JUDGE_PASSCODE`) remain strictly in `apps/server/`
- [ ] All generated or external SVGs pass through `apps/server/src/security/svgSanitizer.ts` and mount client-side via `DOMParser` (zero `dangerouslySetInnerHTML`)
- [ ] All HTTP, upload, and WebSocket payloads are bounded and validated with strict Zod schemas and image magic-byte checks
- [ ] All Gemini calls use `@google/genai@3.6.1`, `GEMINI_MODELS`, `v1` `UserInputStep` multimodal wrapping, fixed-point `wrapUntrustedData`, and zero deprecated models or forbidden parameters
- [ ] `npm run verify` and `npm run test:security` pass cleanly with zero ESLint warnings and zero `npm audit` vulnerabilities
