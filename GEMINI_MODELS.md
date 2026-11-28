# Fingertip — Google DeepMind Gemini 4 Model Registry

Canonical registry of every Google DeepMind Gemini model, SDK version, API surface, exact source-code call site, and security boundary in this repository.

## SDK & API Configuration

| Setting | Value | Source |
| --- | --- | --- |
| Official SDK | `@google/genai@3.6.1` (`^3.6.1`) | `apps/server/package.json` |
| Interactions API Client | `new GoogleGenAI({ apiKey, apiVersion: 'v1' })` | `apps/server/src/services/gemini.ts:1390` |
| Decisions API Client | `new GoogleGenAI({ apiKey, apiVersion: 'v1beta' })` | `apps/server/src/services/gemini.ts:1391` |
| Canonical Model IDs | `GEMINI_MODELS` constant (`DECISION`, `NEON`, `HYDROGEN`) | `packages/shared/src/constants.ts:136-140` |
| Google DeepMind Guides | Berlin builder guide & Decisions API reference | `docs/gemini-4-berlin-builder-guide.md`, `docs/gemini-decisions-api.md` |

---

## Active Gemini 4 Triad Call Sites

### 1. `gemini-decision-1` (`v1beta` Decisions API — 0 Output Tokens)

| Method | Exact Call Site | Purpose & Contract |
| --- | --- | --- |
| `GeminiTriadService.evaluateDecisionGate` & `resolveDecisionGateAnswers` | `apps/server/src/services/gemini.ts:708`, `:1467` -> `:1586` | Single forward-pass `betaClient.decisions.create({ api_version: 'v1beta', model: GEMINI_MODELS.DECISION, ... })` evaluating `utility_category`, `needs_tactile_svg`, `espresso_kind`, `needs_live_web_context`, `user_language`, and (on camera frames) atomic `has_spatial_hazard` + `frame_quality`. Uses explicit `other` catch-all keys, `true_description`/`false_description` criteria, and confidence-gated escalation (`< 0.75` or `has_spatial_hazard > 0.50` fails safe to 1:1 polygons on camera frames and Neon escalation on ambiguous text). |

### 2. `gemini-4-neon` (`v1` Interactions API — Vision, Polygons & Living Aid Binding)

| Method | Exact Call Site | Thinking Level & Purpose |
| --- | --- | --- |
| `GeminiTriadService.runNeonWithHydrogenFallback` | `apps/server/src/services/gemini.ts:1435` (declared `:1402`) | Primary `v1Client.interactions.create({ model: GEMINI_MODELS.NEON, ... })` dispatcher with automatic 403/paid-tier fallback to `gemini-4-hydrogen`. |
| `GeminiTriadService.segmentScenePolygons` | Declared `:1625` -> invokes helper `:1756` | `thinking_level: 'low'`. Wraps text+image in `v1` `{ type: 'user_input', content: [...] }` step; produces 1:1 true-geometry `[0..1000]` polygon SVGs with `hazard_hot`, `hazard_spill`, and `touch_button` tagging (no generative redrawing on tabletop/stove hazard scenes). |
| `GeminiTriadService.compileEspressoPrompt` | Declared `:1842` -> invokes helper `:1939` | `thinking_level: 'low'`. Wraps multimodal blocks in `v1` `user_input` step; enforces the F13 Espresso reference-image routing split: Lane 3a (`espresso_ref` drawing + short object caption) vs. Lane 3b (`espresso_diagram` text-only transcription for textbooks/charts/maps). |
| `GeminiTriadService.bindLivingAidSpec` | Declared `:2010` -> invokes helper `:2191` | `thinking_level: 'medium'`. Wraps cluster JSON + optional aligned `1024x1024` PNG in `v1` `user_input` step (never raw 1 MB SVG) to emit validated `LivingAidSpec`, open-cubic Bézier `flowPaths`, `strings`, and `comparisonMarkers`. |

### 3. `gemini-4-hydrogen` (`v1` Interactions API — Low-Latency Voice, Q&A, Tools & Maps)

| Method | Exact Call Site | Thinking Level & Purpose |
| --- | --- | --- |
| `GeminiTriadService.runNeonWithHydrogenFallback` (fallback) | `apps/server/src/services/gemini.ts:1451` | `thinking_level: 'low' \| 'medium'`. Automatic fallback when `gemini-4-neon` returns HTTP `403` / `PERMISSION_DENIED`. |
| `GeminiTriadService.rephraseRejectedEspressoPrompt` | `apps/server/src/services/gemini.ts:1984` (declared `:1976`) | `thinking_level: 'low'`. Single auto-rephrase retry when text-only F13 Espresso returns `422 unsupported_request`. |
| `GeminiTriadService.answerVoiceDirect` | `apps/server/src/services/gemini.ts:2239` (declared `:2212`) | `thinking_level: 'low'`. Lane 1 `<1s` direct spoken answer + Braille layout offer when pure speech beats generating an SVG. |
| `GeminiTriadService.answerFingerQuery` | `apps/server/src/services/gemini.ts:2377` (declared `:2287`) | `thinking_level: 'low'`. Touch-anchored Q&A with structured JSON output (`answer`, `highlightRegionIds`, `bpmOverride`, `isolateRegionId`), always re-passing `system_instruction` and `generation_config` (without `tools`) on `previous_interaction_id`. |
| `GeminiTriadService.streamFingerQuery` | `apps/server/src/services/gemini.ts:2448` (declared `:2430`) | `thinking_level: 'low'`, `stream: true`. Low-TTFT streaming text deltas for real-time Gradium TTS narration, re-passing `system_instruction` and `generation_config` (without `tools`). |
| `GeminiTriadService.routeVoiceTurn` | `apps/server/src/services/gemini.ts:2514` (declared `:2484`) | `thinking_level: 'low'`. 7-tool bilingual voice router (`VOICE_AGENT_TOOLS` at `:191-341`), re-passing `system_instruction`, `tools`, and `generation_config` on `previous_interaction_id`. |
| `GeminiTriadService.planPrewalkMap` | `apps/server/src/services/gemini.ts:2606` (declared `:2568`) | `thinking_level: 'low'`. Native `tools: [{ type: 'google_maps', latitude, longitude }]` grounding for pre-walk cognitive maps with validated `https://` `MapsGroundingChunk` citations and untranslated `"Google Maps"` attribution. |

---

## Security & Compliance Invariants (OWASP LLM01 / LLM05 / LLM06)

1. **Prompt-Injection Isolation (`<untrusted_data>`):**
   - `SYSTEM_BOUNDARY_PREAMBLE` (`apps/server/src/services/gemini.ts:414-418`) and `wrapUntrustedData()` (`:420-423`) isolate all untrusted user prompts, user-mutable plate titles, region labels, camera text, Tavily search snippets, SVG cluster metadata, and voice transcripts inside `<untrusted_data source="...">...</untrusted_data>` delimiters while stripping nested closing tags.
   - Untrusted text is never concatenated into `system_instruction`.
2. **Opaque `capture_id` Tool Boundary (Zero Raw Base64 in LLM Tool Args):**
   - Camera frames uploaded to `/api/lens/analyze` are magic-byte verified (`PNG`/`JPEG`/`WebP` `<= 5 MB`) and stored server-side under an opaque `cap_<random>` identifier (`apps/server/src/db/artifactStore.ts:470-519`).
   - All camera-capable tools in `VOICE_AGENT_TOOLS` (`apps/server/src/services/gemini.ts:191-341`) accept strictly `capture_id` (validated against `captureIdSchema` via `VOICE_TOOL_ARG_SCHEMAS` at `:343-412`, enforced at `:2533-2553`), never raw base64 image data.
3. **Strict Output Validation (Treat Model Output as Untrusted):**
   - All generated SVGs pass through the 6-layer `saxes` XML allowlist sanitizer (`apps/server/src/security/svgSanitizer.ts`) before storage or client delivery.
   - All `flowPaths` pass `isValidOpenCubicFlowPath` (`apps/server/src/services/gemini.ts:1188`, rejecting closed `Z` paths and non-cubic commands).
   - All citations, comparison markers, and `google_maps` place URLs pass `httpsUrlSchema` (`apps/server/src/services/gemini.ts:1147`, `:1279`), rejecting `http:`, `javascript:`, and `data:` schemes.
   - All tool calls emitted by `routeVoiceTurn` are checked against the closed 7-tool strict Zod schema allowlist (`VOICE_TOOL_ARG_SCHEMAS` at `:343-412`, enforced at `:2527-2554`).
4. **Zero Deprecated Models or Legacy SDK Calls:**
   - Zero occurrences of `@google/generative-ai`, `generateContent`, `gemini-1.5-*`, `gemini-2.0-*`, or `gemini-2.5-*`.
   - Zero forbidden Gemini 4 parameters (`temperature`, `top_p`, `top_k`, `thinking_budget`, or `thinking_level: "minimal"`).
   - All API keys (`GEMINI_API_KEY`, `ESPRESSO_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`) stay strictly server-side in `apps/server/`.
