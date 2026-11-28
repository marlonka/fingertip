# Agent & Collaboration Guidelines — Fingertip

## Mandatory Git Sync Before Any Change (Team Ship Happens: `@marlonka` & `@flo-kohl`)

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

## Canonical Project Specs (Read Before Implementing)

- Product, voice-camera UX, viral loops & keynote spec: `docs/MASTER-BUILD-BLUEPRINT.md`
- Stack, exact 18-package manifest, monorepo layout & Aikido security: `docs/ARCHITECTURE-AND-PACKAGES.md`
- 1:1 F13 Brand CI & UI laws (`0px` radius, `0.5px` hairlines, `Saans`/`Inter` 400/500 only, no emojis/uppercase/shadows/animation libs): `docs/f13-brand-ci-presentation.md` and `docs/f13-website-design.md`

## Gemini API Guidelines

- Before writing Gemini API code, consult the `geminiDocs` MCP server (`gemini_search_docs` / `gemini_get_doc`) or `https://aistudio.google.com/llms.txt`.
- Always use the current Google Gen AI SDK (`google-genai` for Python, `@google/genai` for TypeScript/JavaScript). Never use legacy SDKs (`google-generativeai` or `@google/generative-ai`).
- Use the Interactions API (`client.interactions.create`) for new applications unless a specific feature requires `generateContent`.
- Use current recommended models (see https://aistudio.google.com/docs/models) and avoid deprecated models.

## Security & Aikido 0-Vulnerability Rules

- Keep all partner API keys (`ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, `STAGE_HOST_SECRET`) strictly server-side — never in `apps/web`, `VITE_*` (only `VITE_API_BASE_URL` is allowed), or APK bundles.
- Never use `dangerouslySetInnerHTML`, `.innerHTML`, `eval`, or `new Function`. Sanitize all SVGs server-side through our strict `saxes` allowlist re-serializer and mount on client via `DOMParser('image/svg+xml')`.
- Use parameterized queries on `node:sqlite`, strict Zod validation on all inputs/WS frames, and pinned commit SHAs + minimal `permissions:` on GitHub Actions workflows.
