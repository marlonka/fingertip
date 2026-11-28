---
name: test-audit
description: >-
  Gatekeeps test creation and audits existing tests so the repository keeps only
  high-signal, bug-catching tests and deletes test bloat. Use BEFORE writing or
  modifying any tests during feature/bugfix work, and whenever asked to audit,
  review, prune, tighten, or evaluate test quality or coverage.
---

# Test Audit — Useful Tests Only

Every test in this repository is production code we must maintain. Tests exist solely to catch realistic bugs, security regressions, or broken external contracts — **never** to inflate test count, chase coverage percentages, or mirror implementation code.

Adding **zero new tests** is the right decision for pure wiring, type definitions, static constants, or simple presentational markup already guarded by `tsc -b`, ESLint, and E2E smoke tests.

---

## The 3-Gate Keep Test

Every test — new or existing — must pass **all three gates**. If it fails any gate, do not write it (or delete/merge it during an audit).

1. **Real Bug Gate:** State in one sentence the concrete, realistic bug or security regression this test catches that `tsc -b`, `eslint --max-warnings=0`, or another existing test does **not** already catch. If you cannot name a real failure mode, drop the test.
2. **Mutation & Refactor Gate:**
   - **Mutation-sensitive:** Intentionally breaking the production invariant (flipping a branch, dropping a sanitizer rule, off-by-one on a cap, bypassing auth/rate-limit) **must make this test fail**.
   - **Refactor-resilient:** Rewriting internal helpers while keeping external behavior identical **must keep this test green**.
3. **Signal-to-Cost ROI Gate:** Tests through the lowest *faithful* boundary (real `saxes` parser, Hono `app.request()`, `:memory:` `node:sqlite`, pure TS math) without mocking away the logic under test, duplicating another test's coverage, or depending on flaky sleeps or live paid APIs.

---

## Automatic Reject & Delete Triggers

Reject before writing — or **DELETE** on sight during an audit — any test that does any of the following:

- **Tests the TypeScript compiler:** Checks property presence, return shapes, or argument types already guaranteed by `strict: true` (`noUncheckedIndexedAccess`, etc.).
- **Tests third-party libraries:** Verifies that Zod rejects a number for `z.string()`, Hono returns 404 for unknown routes, React renders static text, or Zustand `set()` updates state.
- **Asserts static constants or config mirrors:** E.g., checking that `brandTokens.ts` hex colors or `TACTILE_CONSTANTS` equal their own hardcoded values.
- **Mock-mirror / tautology tests:** Mocks a dependency to return fake data, calls a thin wrapper, and asserts `expect(mock).toHaveBeenCalledWith(...)` or `expect(result).toEqual(fakeData)`.
- **Couples to implementation details:** Asserts private helper call order/counts, exact error message prose, CSS/Tailwind class names, or large brittle `toMatchSnapshot()` blobs.
- **Weak "smoke-nothing" assertions:** Only asserts `toBeDefined()`, `toBeTruthy()`, or `not.toThrow()` without checking the actual security or behavioral guarantee.
- **Fragmented repetition:** Five separate `it(...)` blocks testing slight variations of the same rule instead of one concise parameterized `it.each(...)` table.
- **Dead weight:** `.skip`, `.todo`, or commented-out tests left behind after refactors.

For concrete before/after rewrites, see [references/examples.md](./references/examples.md).

---

## Workflow A: Pre-Write Gate (Before Adding Tests)

Run this loop before creating or editing any `*.test.ts` / `*.spec.ts` file:

1. **Identify real risks in your change:** Security boundaries, untrusted input parsing, auth/rate-limiting, stateful transitions, concurrency/dedup queues, tricky math/geometry, or a specific bug being fixed.
2. **Filter through the 3-Gate Keep Test:** Discard every candidate that only verifies wiring, types, libraries, or already-covered behavior.
3. **Choose the sharpest boundary:** Prefer pure unit tests for deterministic algorithms/sanitizers, in-memory `app.request()` + `:memory:` `node:sqlite` for HTTP/security/persistence contracts, and Playwright + `axe-core` for cross-layer UI/a11y smoke.
4. **Consolidate equivalence classes:** Use a single `it.each(...)` table for boundary matrices (e.g., XSS payload vectors, upload magic bytes, invalid IDs) instead of copy-pasted blocks.
5. **Mental mutation check:** For each test you wrote, verify: *"If I delete the guard or break the math in production code, does this exact assertion fail?"* If not, tighten or delete it.

---

## Workflow B: Auditing & Pruning Existing Tests

Run this procedure when auditing a test file, PR diff, or the whole suite:

1. **Map tests to contracts:** Read each test file alongside the production module it targets. Identify what observable contract (if any) each `it(...)` actually protects.
2. **Assign one of four verdicts to every test case:**
   - **`KEEP`** — Passes all 3 gates. Guards a real security boundary, contract invariant, tricky algorithm, state machine, or regression.
   - **`MERGE`** — Real signal, but fragmented across repetitive cases; collapse into one parameterized `it.each(...)` table or fold into an existing behavioral test.
   - **`TIGHTEN`** — Targets a real risk, but assertions are weak (`toBeDefined`) or coupled to mocks/internals. Rewrite to assert the observable contract; if nothing real remains once mocks are stripped, downgrade to `DELETE`.
   - **`DELETE`** — Fails the 3-Gate Keep Test or hits an Automatic Reject Trigger. Remove it cleanly (never comment out or `.skip`).
3. **Protect non-negotiable gates:** Never delete or weaken working security, Aikido 0-vuln, WCAG accessibility, or regression-fix tests — tighten them if assertions are weak.
4. **Apply edits & verify:** Execute the deletions, merges, and rewrites, then run the applicable checks (`npm test`, `npm run test:security`, `npm run typecheck`, `npm run lint` when configured) and confirm the leaner suite is 100% green.
5. **Report a concise Audit Summary:**
   - Counts: `Kept / Merged / Tightened / Deleted` (plus test count before -> after).
   - Brief bullet list of what was deleted/merged and why (one line per group).
   - **Critical Gaps (only if any exist):** List ONLY genuine P0 untested risks (e.g., missing XSS vector, unchecked auth bypass, broken rate-limit boundary). Never suggest padding tests for low-risk code.

---

## Fingertip High-Signal Calibration

| Always Worth Testing & Keeping | Do Not Write or Keep Tests For |
| --- | --- |
| **`saxes` SVG Sanitizer:** XSS/XXE/SMIL/CSS `url()`/entity/size/node/depth bombs, `ft_<id>_` ID prefixing, valid Espresso SVG pass-through. | Testing that `saxes` itself parses basic valid XML tags. |
| **Upload & Input Security Boundaries:** Magic-byte PNG/JPEG/WebP enforcement rejecting SVG-as-image & remote `https://` URLs, path traversal (`../`, null bytes), `<= 8,000` char prompt & `<= 5 MB` / `<= 8 MB` body caps. | Testing that Zod rejects a number for a string or enforces `.min(1)` on every trivial DTO field individually. |
| **Auth, Headers, Rate Limits & SSR:** `timingSafeEqual` stage/judge auth, `HttpOnly; Secure; SameSite` cookies, CSP/CORS allowlists, Venue-NAT `429` limits, Gradium REST `/api/voice/speak` (8 KB) & `/api/voice/transcribe` (5 MB MIME-checked) auth/caps, `/feel/:id` HTML escaping & anti-spoiler invariant, `httpClient.ts` host allowlist (SSRF). | Testing Hono's default 404 handler or verifying static JSON health payload key names without probing real behavior. |
| **Partner Wire & Concurrency Guards:** Single-flight dedup, serialized `>= 600ms` Espresso queue, `applyTactileOutlinePromptStyle` (`labels: false` default), `422` auto-rewrite, Drawing-only routing when a reference image is attached, Gradium `json_config` & `inFlightReqIds <= 2` / `240s` rotation, Gemini `<untrusted_data>` wrapping, `extractDrawableSubject` / `isExplicitTactileFeelIntent`, & `flowPaths` regex. | Mock-only wrapper tests that stub `fetch` and assert `fetch` received the same object the test constructed. |
| **Deterministic Physics, Math & Geometry:** `braille.ts` (DIN 32976 / ISO 17351 dot/cell/line geometry, EN+DE `ä/ö/ü/ß`), `fourier.ts` (FFT accuracy / Parseval), `swellPaperCompiler.ts` (3-layer order, `6.0mm` knockout, anti-scorch hatch), `tactileField.ts` (`256×256` true-ink distance field, silent background, multi-element gaps, shared-`pathId` disambiguation, 0-ID live Espresso SVGs, `setIsolatedRegion` Single-Part Stencil), `TactileEdgeIndex` 2-tier contours, zoom-proof `getScreenCTM()` / edge-rail / velocity-gate state transitions. | Asserting `brandTokens.ts` or `TACTILE_CONSTANTS` literal values equal themselves. |
| **Core E2E Smoke & WCAG Gate:** Playwright + `@axe-core/playwright` across core routes, F13 `0px` / no-shadow / zero-emoji invariants, pure `f13-signature` `#FFFFFF` light-paper lock even under OS dark mode, always-on voice-first `/` invariants (slim `44–52px` header + `Always-on microphone: On` in `Menu` + `>88%` stage + `4px` voice hairline `<= 8px` + zero bottom speech button + `textCount === 0` simplified SVG + 0 theme radios / 0 screen curtain button in Voice settings), and `/feel/human-heart` Register B tray & Region list. | Unit-testing React JSX layout, Tailwind utility classes, static copy, or trivial Zustand store setters. |
