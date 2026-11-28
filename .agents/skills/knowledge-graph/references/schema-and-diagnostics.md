# Knowledge Graph — Schema, Diagnostics & Research Reference

Read this reference when extending `docs/knowledge-graph/contracts.json`, inspecting `docs/knowledge-graph/graph.json` programmatically, or adding new diagnostic rules to `scripts/kg.mjs`.

---

## 1. Design Foundations (Why This Architecture Works)

Synthesized from Blitzy's Dynamic Knowledge Graph and 2025–2026 repository-graph research (**RepoGraph**, **LocAgent**, **KGCompass**, **GitNexus**, **code-review-graph**, **TDAD**):

1. **Deterministic Extraction Eliminates Graph Rot (Blitzy + RepoGraph):** Hand-written markdown architecture maps go stale within minutes during multi-agent sprints. Extracting Layer A via the TypeScript Compiler API (`ts.createSourceFile`) guarantees structural accuracy in `< 1s` with zero extra npm dependencies.
2. **Cross-Boundary Virtual Nodes Catch Real Bugs (Blitzy + GitNexus):** Pure file-import graphs miss 80% of production bugs: HTTP URL/method drift, WebSocket channel mismatches, forbidden client env reads, missing static worklet files, and unwired route handlers. Modeling `endpoint`, `ws_channel`, `env_var`, `partner`, `db_table`, and `asset` as first-class graph nodes closes these blind spots.
3. **Symbol-Aware Barrel Traversal Prevents False-Positive Blast Radius:** Monorepo barrels (`packages/shared/src/index.ts`) otherwise collapse every consumer into one giant clique. `kg.mjs` maps barrel re-exports to their origin module (`barrelOrigins`) and filters reverse traversal by imported symbol names.
4. **Validated Semantic Overlay Prevents Hybrid Staleness:** Curated intent (`contracts.json`) captures end-to-end flows and invariants that ASTs alone cannot infer. Cross-checking every active anchor against `graph.json` (`STALE_CONTRACT_ANCHOR`) turns documentation drift into a deterministic failure.
5. **Graph-Guided Test Selection (TDAD) & Multi-Hop Localization (LocAgent):** Linking tests to production modules (both via imports and `app.request('/api/...')` route calls) enables `kg.mjs impact` to emit the exact minimal `vitest run ...` command for any edit.

---

## 2. Layer A Schema (`docs/knowledge-graph/graph.json`)

Top-level object:

```json
{
  "schemaVersion": "1.0.0",
  "graphDigest": "<16-char sha256 over canonical nodes+edges>",
  "counts": {
    "modules": 0, "endpoints": 0, "wsChannels": 0, "envVars": 0,
    "partners": 0, "dbTables": 0, "assets": 0, "edges": 0,
    "errors": 0, "warnings": 0
  },
  "workspaces": [{ "name": "@fingertip/shared", "dirRel": "packages/shared", "entryRel": "packages/shared/src/index.ts" }],
  "barrelOrigins": { "packages/shared/src/index.ts": { "exploreRequestSchema": "packages/shared/src/schemas.ts" } },
  "nodes": [],
  "edges": [],
  "diagnostics": []
}
```

### Node Kinds & ID Conventions

| Kind | ID Format | Key Fields |
| --- | --- | --- |
| `module` | POSIX repo-relative path (`apps/server/src/app.ts`) | `workspace`, `layer`, `isEntrypoint`, `sha256`, `loc`, `exports[]`, `externalPackages[]` |
| `endpoint` | `route:<METHOD> <normalizedPath>` (e.g. `route:POST /api/explore`, `route:GET /api/artifacts/:param`) | `method`, `path`, `rawPaths[]`, `registered` |
| `ws_channel` | `ws:<pathOrUrl>` (e.g. `ws:/ws/experience`, `ws:wss://api.gradium.ai`) | `channel` |
| `env_var` | `env:<NAME>` | `name`, `classification` (`public-client` \| `server-secret` \| `server-config` \| `client-unapproved`) |
| `partner` | `partner:<espresso\|gemini\|gradium\|tavily>` | `name`, `details[]` (model IDs, hosts, env signals) |
| `db_table` | `table:<tableName>` | `name` |
| `asset` | `asset:</worklets/...\|/plates/...>` | `path`, `exists` (checked against `apps/web/public/`) |

### Edge Kinds

| Edge Kind | Direction | Meaning |
| --- | --- | --- |
| `IMPORTS` | `module -> module` | Runtime value import (includes `symbols[]` & `line`) |
| `IMPORTS_TYPE` | `module -> module` | Type-only import (excluded from runtime cycle errors) |
| `RE_EXPORTS` | `module -> module` | Barrel re-export (`export * from` / `export { ... } from`) |
| `DYNAMIC_IMPORTS` | `module -> module` | Lazy `import(...)` / `React.lazy()` edge |
| `REGISTERS_ROUTE` | `server module -> endpoint` | Hono route registration (`app.get/post/...`) |
| `CALLS_ROUTE` | `web/test module -> endpoint` | `fetch`, `EventSource`, `apiClient.*`, or `app.request` call |
| `HANDLES_WS` / `CONNECTS_WS` | `module -> ws_channel` | Server WS handler or client WS connection |
| `READS_ENV` | `module -> env_var` | `process.env.*` or `import.meta.env.*` access |
| `CALLS_PARTNER` | `module -> partner` | Partner SDK/host/model/env integration |
| `TOUCHES_TABLE` | `module -> db_table` | SQL `CREATE` / `SELECT` / `INSERT` / `UPDATE` / `DELETE` |
| `LOADS_ASSET` | `module -> asset` | `audioWorklet.addModule` or `/plates/*` reference |
| `TESTS` | `test module -> prod module` | Direct import or `app.request()` route-backed coverage |

---

## 3. Layer B Schema (`docs/knowledge-graph/contracts.json`)

```json
{
  "schemaVersion": "1.0.0",
  "ignoredFallbackRoutes": ["POST /api/explore/stream"],
  "flows": [
    {
      "id": "judge-unlock",
      "name": "Judge Passcode Auth Gate",
      "description": "Constant-time SHA-256 verification issuing HttpOnly SameSite=Strict cookie.",
      "steps": [
        { "module": "packages/shared/src/schemas.ts", "symbol": "judgeUnlockRequestSchema", "status": "active" },
        { "route": "POST /api/auth/judge-unlock", "status": "active" },
        { "module": "apps/server/src/app.ts", "symbol": "constantTimeEquals", "status": "active" }
      ]
    }
  ],
  "invariants": [
    {
      "id": "hot-path-zero-react",
      "status": "active",
      "rule": "120Hz imperative tactile engine modules never import react or react-dom.",
      "anchors": ["apps/web/src/engine/nativeHapticsTypes.ts"]
    }
  ]
}
```

- Set `"status": "planned"` on steps/invariants belonging to waves not yet merged onto `main`.
- Flip `"status": "active"` at the Merge Gate once the module/route lands; from that moment onward `kg.mjs check --strict` guards it against silent drift.

---

## 4. Diagnostic Codes (`kg.mjs check`)

| Code | Severity | What It Catches |
| --- | :---: | --- |
| `BOUNDARY_VIOLATION` | `ERROR` | `packages/shared` importing `apps/*`, `apps/web` importing `apps/server`, or `apps/server` importing `apps/web`. |
| `HOT_PATH_REACT_IMPORT` | `ERROR` | Any module in `apps/web/src/engine/*` (except `ThreeReliefCanvas.tsx`) importing `react`/`react-dom`. |
| `LAZY_BUDGET_VIOLATION` | `ERROR` | Static import of `ThreeReliefCanvas.tsx`, or eager `three` import in critical-path web modules. |
| `SECRET_BOUNDARY_LEAK` | `ERROR` | `apps/web` reading `process.env` or any `import.meta.env.*` outside `VITE_API_BASE_URL` and Vite built-ins. |
| `BANNED_PACKAGE_IMPORT` | `ERROR` | Importing a package prohibited by `docs/ARCHITECTURE-AND-PACKAGES.md` / `eslint.config.mjs`. |
| `SECURITY_SINK_DETECTED` | `ERROR` | `dangerouslySetInnerHTML`, `.innerHTML`/`.outerHTML`/`insertAdjacentHTML`, `eval()`, `new Function()`, or runtime `child_process`. |
| `CIRCULAR_DEPENDENCY` | `ERROR` | Tarjan strongly-connected component across runtime `IMPORTS`/`RE_EXPORTS` edges. |
| `BROKEN_ROUTE_CALL` | `ERROR` | Client or test calls an `/api/*` route that has no matching registered server method + normalized path. |
| `MISSING_STATIC_ASSET` | `ERROR` | Referenced `/worklets/*.js` or `/plates/*` asset missing from `apps/web/public/`. |
| `STALE_CONTRACT_ANCHOR` | `ERROR` | Active entry in `docs/knowledge-graph/contracts.json` references a missing module, exported symbol, or route. |
| `UNWIRED_SERVER_MODULE` | `WARN` | Module in `apps/server/src/routes/*`, `ws/*`, or `middleware/*` has 0 incoming imports. |
| `STALE_GRAPH_SNAPSHOT` | `WARN` | Committed `docs/knowledge-graph/graph.json` digest differs from live working tree (omitted under `--ephemeral`). |
| `CONTRACT_READY_TO_ACTIVATE` | `INFO` | Planned entry in `docs/knowledge-graph/contracts.json` now exists in the codebase and is ready to flip to `"active"`. |
| `UNTESTED_CRITICAL_NODE` | `INFO` | Core security/bootstrap/route/WS module currently has 0 incoming `TESTS` edges. |
