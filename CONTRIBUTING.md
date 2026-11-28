# Contributing to Fingertip

> **Hackathon Notice (Nov 28–30, 2026):** During the **Big Berlin Hackathon**, write access and commits are strictly restricted to **Team Ship Happens** (`@marlonka` and `@flo-kohl`). External pull requests will not be accepted until **after November 30, 2026**, when the repository opens to community contributions.

Welcome, Team **Ship Happens**!

## Workflow

1. **Never commit secrets.** Copy `.env.example` to `.env` locally and double-check `git status` and `git diff` before committing.
2. **Use small, focused commits** with clear [Conventional Commit](https://www.conventionalcommits.org/) messages:
   - `feat: add haptic boundary feedback for SVG regions`
   - `fix: sanitize generated SVG paths before DOM render`
   - `docs: document Gradium voice streaming flow`
   - `chore: configure Aikido security checks`
3. **Keep the `main` branch clean and demo-ready.** Use short-lived feature branches (`feat/...`, `fix/...`) when working in parallel.

## Pre-Push Security Checklist (Aikido)

Before pushing changes:

- [ ] No hardcoded API keys, tokens, or private endpoints in source files, tests, or docs
- [ ] All third-party API calls routed through server-side code only
- [ ] Generated SVGs sanitized against XSS (`<script>`, `on*`, `javascript:`)
- [ ] User inputs validated and bounded (length, file size, MIME type)
- [ ] Lockfiles updated cleanly without vulnerable dependencies
