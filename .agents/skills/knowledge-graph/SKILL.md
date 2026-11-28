---
name: knowledge-graph
description: >-
  Use when building, refactoring, debugging, or merging across modules to map
  dependencies, compute blast radius, trace cross-boundary bugs (HTTP routes,
  WebSockets, env vars, assets, DB tables, partners), detect architectural or
  contract drift, and keep `docs/knowledge-graph/` synced as the repository's
  single source of truth.
---

# Dynamic Knowledge Graph — Single Source of Truth

Static docs rot during fast iteration, and raw `grep` loops miss indirect cross-boundary breakages (frontend `fetch` vs. Hono route, WebSocket channels, env/secret boundaries, lazy-bundle leaks, unwired modules). This skill maintains a **Blitzy-inspired two-layer dynamic knowledge graph** backed by a zero-extra-dependency TypeScript Compiler API extractor (`kg.mjs`):

- **Layer A — Machine-Extracted Structural Graph** (`docs/knowledge-graph/graph.json` + generated `docs/knowledge-graph/MAP.md`): Deterministically rebuilt from live AST + cross-boundary runtime edges. Never edit by hand.
- **Layer B — Curated Semantic Overlay** (`docs/knowledge-graph/contracts.json`): End-to-end execution flows and architectural invariants anchored to real module paths, symbols, and routes. `kg.mjs check` verifies every active anchor against Layer A so documentation cannot silently go stale.

> Existing repo policies (security rules, banned packages, F13 Brand CI, test quality gates) stay in `AGENTS.md`, `docs/ARCHITECTURE-AND-PACKAGES.md`, and `.agents/skills/test-audit/SKILL.md` — this skill enforces their *graph-checkable boundaries* without duplicating them.

---

## Quick Command Reference

Always invoke the bundled CLI via Node from the repository root:

```bash
# 1. Pre-flight blast radius before editing a file, symbol, route, or env var (add --depth 8 for deep trees, --json for machine output)
node .agents/skills/knowledge-graph/scripts/kg.mjs impact <file|symbol|route|env> [--depth <n>] [--json]

# 2. Trace root cause across static + runtime boundaries (or 1-hop neighborhood)
node .agents/skills/knowledge-graph/scripts/kg.mjs trace <from> [to] [--json]

# 3. Run automated bug, route-drift, secret-leak, cycle & contract diagnostics
node .agents/skills/knowledge-graph/scripts/kg.mjs check --ephemeral --strict [--json]

# 4. Query cross-boundary surfaces (routes|ws|env|partners|tables|assets|hubs|orphans|layers|<text>)
node .agents/skills/knowledge-graph/scripts/kg.mjs query <topic>

# 5. Inspect structural diff vs. committed graph.json (new edges, new diagnostics, targeted tests)
node .agents/skills/knowledge-graph/scripts/kg.mjs diff [--json]

# 6. Rebuild & sync committed Single Source of Truth on `main` (graph.json + MAP.md)
node .agents/skills/knowledge-graph/scripts/kg.mjs build [--strict]
```

---

## Workflow A: Pre-Flight Impact & Blast Radius (Before Editing)

Run this **before** modifying shared types/schemas (`packages/shared/*`), server routes/app wiring, WebSocket contracts, hot-path engine modules, or env config:

1. **Compute blast radius:** Run `kg.mjs impact <target>` (supports file path, suffix like `schemas.ts`, exported symbol like `exploreRequestSchema`, route like `/api/explore`, or env var).
   - Traversal is **symbol-aware through barrels** (changing `braille.ts` only flags consumers of `braille.ts` exports, not unrelated `@fingertip/shared` importers).
2. **Review the 4 outputs before writing code:**
   - **Risk Tier (`LOW` / `MEDIUM` / `HIGH` / `CRITICAL`)** and dependents by hop depth (`Depth 1`, `Depth 2`, `Depth 3+` across HTTP/WS/shared contracts).
   - **Affected Flows & Invariants** from `contracts.json`.
   - **Suggested Verify Command** — targeted Vitest files linked by `TESTS` edges (TDAD selection).
3. **Scope your edit plan** to update every broken direct dependent and companion cross-boundary caller/handler in the same slice so nothing drifts out of sync.

---

## Workflow B: Graph-Guided Debugging & Fast Bug Localization

When something breaks across layers (404/method mismatch, silent WS failure, missing AudioWorklet, bundle bloat, circular init bug, unwired route) or you need to orient quickly:

1. **Scan `docs/knowledge-graph/MAP.md`** (one read gives the live layer topology, module inventory, routes, env vars, flows, and active diagnostics).
2. **Run `kg.mjs check --ephemeral`** to surface instant structural bugs:
   - `BROKEN_ROUTE_CALL` — client/test calls an `/api/*` route with no matching server handler (or wrong HTTP method).
   - `UNWIRED_SERVER_MODULE` — server route, WS, or middleware module has 0 incoming imports (created but never wired into `app.ts`/`index.ts`).
   - `BOUNDARY_VIOLATION` / `HOT_PATH_REACT_IMPORT` / `LAZY_BUDGET_VIOLATION` — illegal cross-workspace import, React imported in 120Hz engine, or eager `three` / `ThreeReliefCanvas` import.
   - `SECRET_BOUNDARY_LEAK` / `SECURITY_SINK_DETECTED` / `BANNED_PACKAGE_IMPORT` — forbidden client env read, XSS/eval sink, or banned package.
   - `CIRCULAR_DEPENDENCY` — Tarjan SCC runtime import cycle.
   - `MISSING_STATIC_ASSET` — missing `/worklets/*.js` or `/plates/*` under `apps/web/public/`.
   - `STALE_CONTRACT_ANCHOR` / `CONTRACT_READY_TO_ACTIVATE` — `contracts.json` points to a moved/deleted active anchor, or a `planned` anchor now exists and should be flipped `active`.
3. **Trace causal hops:** Run `kg.mjs trace <symptom-module> <suspect-module>` to find the shortest multi-hop chain crossing both static imports and runtime routes/WS/env edges, or `kg.mjs trace <module>` for its exact incoming/outgoing neighborhood.
4. **Run `kg.mjs diff`** after a fix to confirm zero new diagnostics and run the suggested targeted tests.

---

## Workflow C: Decoupled Maintenance (Zero Blocking, Zero Swarm Conflicts)

`graph.json` and `MAP.md` are **100% deterministic** (sorted keys/arrays, content digest instead of timestamps — zero noisy diffs). Keep graph updates **strictly decoupled from feature development** so dev agents never block or collide on merge:

| Role | What to Run | Writes `docs/knowledge-graph/`? |
| --- | --- | --- |
| **Feature / bugfix / swarm dev agents (read-only consumers)** | Read `docs/knowledge-graph/MAP.md`; run `kg.mjs impact <target>`, `kg.mjs trace`, and `kg.mjs check --ephemeral` (`<1s`, zero writes). Never spend dev turns rebuilding or committing graph snapshots. | **NO** — strictly non-blocking and zero merge conflicts. |
| **Dedicated Periodic Refresher (separate agent every 30 min on `main`)** | Runs independently on a **30-minute sprint cadence** (e.g. `*/30 * * * *`, bounded to sprint end) — or right after a major Wave Merge Gate (e.g., landing `tactileField.ts` / `TactileEdgeIndex` / `/api/voice/speak` & `/api/voice/transcribe`) — strictly updating `docs/knowledge-graph/` to support dev agents. | **YES** — owns `docs/knowledge-graph/{contracts.json,graph.json,MAP.md}` exclusively. |

### Periodic 30-Minute Refresh Runbook (Standalone Agent on `main`)
Run this in a separate scheduled agent so normal development resources stay 100% unblocked and the refresher **only** touches `docs/knowledge-graph/`:

1. **Fast-path sync & diff:** `git fetch origin --prune && git pull --rebase --autostash origin main && node .agents/skills/knowledge-graph/scripts/kg.mjs diff --json`
   - If `stale === false` and no `CONTRACT_READY_TO_ACTIVATE` / `STALE_CONTRACT_ANCHOR` findings exist, stop immediately (no-op).
2. **Inspect diagnostics:** `node .agents/skills/knowledge-graph/scripts/kg.mjs check`
3. **Update `docs/knowledge-graph/contracts.json` only when needed:**
   - Flip any `CONTRACT_READY_TO_ACTIVATE` (`planned` -> `active`) anchors, fix renamed anchors (`STALE_CONTRACT_ANCHOR`), or declare intentional 404 fallback URLs in `ignoredFallbackRoutes`.
   - Keep entries concise (E2E flows & invariants only — never duplicate Layer A import lists).
4. **Rebuild & verify:** `node .agents/skills/knowledge-graph/scripts/kg.mjs build`
5. **Commit & push graph only:** If `docs/knowledge-graph/` changed, run `./scripts/check-env.sh --strict`, stage **only** `docs/knowledge-graph/` (`chore(kg): refresh living knowledge graph`), push `origin main`, and post a concise note of any `ERROR`/`WARN` diagnostics for dev agents — **never** modify app or shared code.

---

## Deep Reference

For the full `graph.json` & `contracts.json` schemas, edge taxonomy, diagnostic codes, and research foundations (Blitzy, RepoGraph, LocAgent, GitNexus, TDAD), read [references/schema-and-diagnostics.md](./references/schema-and-diagnostics.md).
