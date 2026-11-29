# Fingertip — Google DeepMind Gemini 4 Model Registry

Canonical, source-verified registry of every Google DeepMind Gemini model, `@google/genai` client configuration, live API call site, Decisions API threshold, structured schema contract, and OWASP LLM security boundary in Fingertip.

---

## 1. Eight-Module Architecture (`apps/server/src/services/gemini/`)

All Gemini orchestration is organized into eight cohesive single-responsibility modules behind a backwards-compatible thin facade (`apps/server/src/services/gemini.ts:70-136`):

| Module | Exact Path | Responsibility |
| --- | --- | --- |
| **Thin Facade** | `apps/server/src/services/gemini.ts` | Exports `GeminiTriadService` (`:70-136`) and pure helper re-exports so route callers and test stubs stay decoupled from internal module layout. |
| **Shared Guards** | `apps/server/src/services/gemini/shared.ts` | Timeout constants (`GEMINI_TIMEOUTS_MS` `:5-10`), `MAX_CLUSTER_JSON_BYTES = 14_800` (`:3`), `SYSTEM_BOUNDARY_PREAMBLE` (`:19-23`), fixed-point `wrapUntrustedData` (`:33-47`), `safeJsonParse` (`:76-95`), `isNeonForbiddenError` (`:97-112`), and `buildRequestOptions` (`:114-122`). |
| **SDK Transport** | `apps/server/src/services/gemini/client.ts` | Owns cached `v1Client` (`:44-48`) and `betaClient` (`:49-53`) instances plus `runNeonWithHydrogenFallback` (`:60-122`). |
| **Decisions Gate** | `apps/server/src/services/gemini/decisionGate.ts` | Stage 0 `gemini-decision-1` 7-question forward pass (`:630-795`), pure confidence-gated resolver `resolveDecisionGateAnswers` (`:475-623`), bilingual coaching tips (`:154-183`), and ReDoS-safe subject extractors (`:210-284`). |
| **Camera Vision** | `apps/server/src/services/gemini/vision.ts` | Stage 1a 1:1 scene hazard polygon segmentation (`segmentScenePolygons` `:325-462`, `buildPolygonSceneSvg` `:221-318`) and high-resolution Picture-to-Braille OCR (`extractTextForBraille` `:470-666`). |
| **Espresso Compiler** | `apps/server/src/services/gemini/espressoPrompt.ts` | Stage 1b surgical F13 Espresso prompt compiler enforcing the Lane 3a reference-image vs. Lane 3b text-only split (`compileEspressoPrompt` `:81-250`) and single `422` auto-rephrase (`rephraseRejectedEspressoPrompt` `:255-310`). |
| **Living Aid Binder** | `apps/server/src/services/gemini/livingAid.ts` | Stage 1d zero-rasterizer `LivingAidSpec` binder (`bindLivingAidSpec` `:999-1074`), byte-safe cluster serializer (`buildCompactClusterJson` `:482-549`), and `[0..1000]`-to-`viewBox` projector (`sanitizeLivingAidFromModel` `:826-992`). |
| **Maps Grounding** | `apps/server/src/services/gemini/maps.ts` | Stage 2b native `google_maps` pre-walk cognitive map planner (`planPrewalkMap` `:175-275`) and `https://` `MapsGroundingChunk` extractor (`extractMapsGroundingChunks` `:89-167`). |
| **Voice Companion** | `apps/server/src/services/gemini/voiceCompanion.ts` | Lane 1 `< 1s` direct voice answer (`answerVoiceDirect` `:222-293`), stateful touch-anchored finger Q&A (`answerFingerQuery` `:301-505`), and stateful multi-turn conversational companion (`converseVoiceTurn` `:513-907`). |

---

## 2. SDK and `v1` / `v1beta` Client Split

| Setting | Verified Value | Exact Source |
| --- | --- | --- |
| **Official SDK** | `@google/genai` `^3.6.1` | `apps/server/package.json:13` |
| **Canonical Model IDs** | `GEMINI_MODELS = { DECISION: 'gemini-decision-1', NEON: 'gemini-4-neon', HYDROGEN: 'gemini-4-hydrogen' }` | `packages/shared/src/constants.ts:129-133` |
| **Interactions Client (`v1`)** | `new GoogleGenAI({ apiKey, apiVersion: 'v1', httpOptions: { timeout: 25_000 } })` | `apps/server/src/services/gemini/client.ts:32,44-48` |
| **Decisions Client (`v1beta`)** | `new GoogleGenAI({ apiKey, apiVersion: 'v1beta', httpOptions: { timeout: 6_000 } })` | `apps/server/src/services/gemini/client.ts:33,49-53` |
| **Cached Client Discipline** | `betaClient.decisions.create(...)` omits redundant per-request `api_version` overrides so `@google/genai` reuses the cached `v1beta` transport client without cache bypass. | `apps/server/src/services/gemini/decisionGate.ts:760-767` |
| **Automatic 403 Fallback** | `GeminiClientTransport.runNeonWithHydrogenFallback` dispatches `GEMINI_MODELS.NEON` (`:95-98`) and falls back transparently to `GEMINI_MODELS.HYDROGEN` (`:112-115`) on HTTP `403` / `PERMISSION_DENIED`. | `apps/server/src/services/gemini/client.ts:60-122` |

---

## 3. Complete Inventory of All 10 Live Model Call Sites

| # | Method | Model (Primary / Fallback) | Exact Call Site | `thinking_level` | Persistence (`store`) | Timeout (`ms`) | Native `response_format` Schema | Purpose |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `evaluateDecisionGate` | `gemini-decision-1` (`v1beta`) | `decisionGate.ts:760` (declared `:630`) | N/A (0 output tokens) | Stateless Decisions API | `5_000` | Native `Decisions` answers map | Single forward-pass 3-lane routing, framing quality, hazard check, live-web gate, and language detection |
| 2 | `segmentScenePolygons` | `gemini-4-neon` -> `gemini-4-hydrogen` (403) | `vision.ts:381` -> `client.ts:95,112` (declared `vision.ts:325`) | `low` | `store: false` | `30_000` | `POLYGON_RESPONSE_JSON_SCHEMA` (`vision.ts:124-193`) | 1:1 `[0..1000]` camera geometry segmentation (`resolution: 'medium'`) with `hazard_hot`, `hazard_spill`, and `touch_button` roles |
| 3 | `extractTextForBraille` | `gemini-4-neon` -> `gemini-4-hydrogen` (403) | `vision.ts:522` -> `client.ts:95,112` (declared `vision.ts:470`) | `low` | `store: false` | `30_000` | `BRAILLE_EXTRACT_JSON_SCHEMA` (`vision.ts:195-219`) | High-resolution (`resolution: 'high'`) multilingual OCR returning structured UTF-8 blocks for deterministic DIN 32976 / EN Braille compilation |
| 4 | `compileEspressoPrompt` | `gemini-4-neon` -> `gemini-4-hydrogen` (403) | `espressoPrompt.ts:210` -> `client.ts:95,112` (declared `:81`) | `low` | `store: false` | `30_000` | `COMPILED_PROMPT_JSON_SCHEMA` (`espressoPrompt.ts:51-60`) | Compiles blind-first raised-line prompts, strictly separating Lane 3a (`espresso_ref`) photo drawings from Lane 3b text-only diagrams/charts/maps |
| 5 | `bindLivingAidSpec` | `gemini-4-neon` -> `gemini-4-hydrogen` (403) | `livingAid.ts:1055` -> `client.ts:95,112` (declared `:999`) | `medium` | `store: false` | `30_000` | `LIVING_AID_JSON_SCHEMA` (`livingAid.ts:72-215`) | Zero-rasterizer semantic binder from `< 14.8 KB` cluster JSON + optional low-res PNG to regions, open-cubic `flowPaths`, `strings`, `chartLut`, and `comparisonMarkers` |
| 6 | `converseVoiceTurn` | `gemini-4-neon` -> `gemini-4-hydrogen` (403) | `voiceCompanion.ts:824` -> `client.ts:95,112` (declared `:513`) | `low` | Stateful (`previous_interaction_id`) | `12_000` | `VOICE_CONVERSE_JSON_SCHEMA` (`voiceCompanion.ts:127-150`) | Natural multi-turn voice companion routing 7 actions (`chat`, `draw`, `describe`, `tour`, `around_me`, `switch_language`, `ignore_ambient`) with ambient chatter filtering |
| 7 | `rephraseRejectedEspressoPrompt` | `gemini-4-hydrogen` | `espressoPrompt.ts:283` (declared `:255`) | `low` | `store: false` | `12_000` | Plain text subject phrase | Single-pass auto-rephrase when text-only Espresso returns `422 unsupported_request` |
| 8 | `answerVoiceDirect` | `gemini-4-hydrogen` | `voiceCompanion.ts:248` (declared `:222`) | `low` | `store: false` | `12_000` | Concise `<= 22`-word spoken reply | Lane 1 `< 1s` direct spoken answer with Braille layout offer when speech beats generating an SVG |
| 9 | `answerFingerQuery` | `gemini-4-hydrogen` | `voiceCompanion.ts:441` (declared `:301`) | `low` | Stateful (`previous_interaction_id`) | `12_000` | `FINGER_QUERY_JSON_SCHEMA` (`voiceCompanion.ts:95-107`) | Touch-anchored fingertip Q&A returning spoken `answer`, validated `highlightRegionIds`, `bpmOverride`, and `isolateRegionId` |
| 10 | `planPrewalkMap` | `gemini-4-hydrogen` + `google_maps` | `maps.ts:216` (declared `:175`) | `low` | `store: false` | `20_000` | `PREWALK_PLAN_JSON_SCHEMA` (`maps.ts:65-87`) | Native `tools: [{ type: 'google_maps', latitude, longitude }]` (`maps.ts:221-227`) pre-walk orientation plan with untranslated `"Google Maps"` attribution |

### Route-to-Model Orchestration Call Graph

| Route | Parallel / Sequential Gemini Steps | Fallback Behavior |
| --- | --- | --- |
| `POST /api/explore` (`routes/explore.ts:181-400`) | `evaluateDecisionGate` -> (Lane 1: `answerVoiceDirect`) OR (Lane 3b: `compileEspressoPrompt` -> Espresso [422 -> `rephraseRejectedEspressoPrompt`] -> `bindLivingAidSpec`) | Deterministic decision, prompt, and `LivingAidSpec` fallbacks preserve availability |
| `POST /api/explore/query` (`routes/explore.ts:483-534`) | Optional Tavily question context -> `answerFingerQuery` | Region/overview deterministic explanation fallback |
| `POST /api/lens/analyze` (`routes/lens.ts:220-516`) | `braille`: `Promise.all([evaluateDecisionGate, extractTextForBraille])`; `espresso_ref`: `Promise.all([evaluateDecisionGate, compileEspressoPrompt])` -> Espresso -> `bindLivingAidSpec`; `auto`/`polygons`: `evaluateDecisionGate` + `segmentScenePolygons` (or Braille if `lane_1_voice`) | `502` safe RFC 9457 Problem Details on vision schema/upstream errors; offline fallback when unconfigured |
| `POST /api/lens/upgrade` (`routes/lens.ts:518-652`) | `braille`: `extractTextForBraille`; `espresso_ref`/`espresso_diagram`: `compileEspressoPrompt` -> Espresso (422 -> `rephraseRejectedEspressoPrompt`) -> `bindLivingAidSpec` | Preserves opaque `captureId` across retries |
| `POST /api/maps/prewalk` (`routes/maps.ts:47-170`) | `Promise.all([planPrewalkMap, tavily.searchBerlinBvgAlerts])` -> text-only Espresso map -> `bindLivingAidSpec` | Static Berlin corridor prompt + landmark fallback |
| `POST /api/voice/converse` (`routes/voice.ts:274-330`) | `converseVoiceTurn` (stateful `previous_interaction_id`) | Bilingual heuristic companion fallback (`voiceCompanion.ts:524-757`) |

---

## 4. `gemini-decision-1` Matrix and Calibration Rules

`evaluateDecisionGate` (`decisionGate.ts:664-757`) evaluates up to 7 atomic questions in a single forward pass, resolved purely by `resolveDecisionGateAnswers` (`decisionGate.ts:475-623`):

1. **`utility_category` (`choice`):** `visual_object_or_art`, `textbook_diagram_chart_map`, `spatial_hazard_scene`, `text_visual_hybrid`, `pure_text_or_held_object`, plus explicit UTF-8 catch-all key `other`.
2. **`needs_tactile_svg` (`noul`):** Atomic positive spatial-value test with explicit `true_description` and `false_description`.
3. **`espresso_kind` (`choice`):** `drawing`, `diagram`, `chart`, `map`, `none`, plus catch-all `other`.
4. **`needs_live_web_context` (`noul`):** Gates parallel Tavily search/extract with explicit `true_description` and `false_description`.
5. **`user_language` (`choice`, conditional `:721-730`):** Included only when spoken or typed text is present (`hasSpokenPrompt === true`). On silent camera snapshots, omitting `user_language` prevents the English system prompt stub from overriding a German user's `fallbackLocale`.
6. **`has_spatial_hazard` (`noul`, camera-only `:733-743`):** Detects tabletops, hot vessels, liquid spills, and flat appliance touch panels requiring exact 1:1 geometry.
7. **`frame_quality` (`choice`, camera-only `:744-756`):** `good`, `blurry`, `too_close`, `too_dark`, `off_center`, plus catch-all `other`, driving bilingual camera coaching (`buildCoachingTip` `:154-183`).

**Calibrated Escalation Thresholds (`decisionGate.ts:36-41`):**
- **Primary routing (`utility_category`, `espresso_kind`):** `confidence < 0.75` or choice `other` triggers safe escalation (`lane_2_polygons` on camera frames; `lane_3b_text_espresso` on ambiguous text).
- **Secondary routing (`needs_tactile_svg`, `user_language`, `frame_quality`):** Requires `confidence >= 0.65`.
- **Geometry Truth hazard fail-safe:** Camera inputs escalate to `lane_2_polygons` whenever `has_spatial_hazard > 0.50` or `utility_category.probabilities['spatial_hazard_scene'] >= 0.30`.
- **Live web lookup:** Triggers strictly when `needs_live_web_context.noul >= 0.65` and `confidence >= 0.55`.
- **Explicit blind draw-intent guard (`routes/explore.ts:209-218`):** `isExplicitTactileFeelIntent` (`decisionGate.ts:271`) prevents explicit spoken drawing requests from dropping into text-only Lane 1 responses.

---

## 5. `v1` Protocol Invariants, Structured Outputs and Context Compaction

- **Interactions `v1` Multimodal `UserInputStep` Invariant:** Stable `v1` rejects bare `[text, image]` arrays (`HTTP 400`). Every multimodal call wraps content blocks inside `{ type: 'user_input', content: [...] }` (`vision.ts:382-395`, `vision.ts:523-536`, `espressoPrompt.ts:211`, `livingAid.ts:1056`).
- **Dual-Layer Structured Output Enforcement:** All 7 JSON-returning call sites attach native `response_format: { type: 'text', mime_type: 'application/json', schema }` at the API level AND re-parse every response through `safeJsonParse` (`shared.ts:76-95`) plus strict Zod schemas (`rawPolygonResponseSchema`, `rawBrailleExtractResponseSchema`, `compiledPromptSchema`, `livingAidSpecSchema`, `prewalkPlanModelSchema`, `fingerQueryModelSchema`, `converseModelSchema`).
- **Stateful Same-Plate Context Compaction:** Both `answerFingerQuery` (`voiceCompanion.ts:460-473`) and `converseVoiceTurn` (`voiceCompanion.ts:835-848`) re-pass `system_instruction`, `generation_config`, and `response_format` on `previous_interaction_id` chains while omitting the up-to-`14.8 KB` `plate_regions` JSON dump on same-plate follow-up turns when `plateChanged` is not `true`. If a stateful chain rejects or expires, both methods automatically retry once statelessly with full `plate_regions`.
- **Chart Sonification LUT Binding:** `LIVING_AID_JSON_SCHEMA` (`livingAid.ts:112-124`), `sanitizeLivingAidFromModel` (`:856-865, 948-957`), and `livingAidSpecSchema` (`packages/shared/src/schemas.ts:210`) validate, sort, and project `[0..1000]` `chartLut` points into true SVG `viewBox` space for continuous audio pitch tracking.

---

## 6. OWASP LLM01, LLM05 and LLM06 Security Boundaries

1. **Fixed-Point Prompt-Injection Isolation (LLM01):** `SYSTEM_BOUNDARY_PREAMBLE` (`shared.ts:19-23`) and fixed-point `wrapUntrustedData()` (`shared.ts:33-47`, looping until nested or reconstructed `</untrusted_data>` fragments disappear) wrap every untrusted user prompt, transcript, camera caption, Tavily snippet, SVG cluster JSON, plate title/summary, and `active_region` metadata (`voiceCompanion.ts:394-411, 792-818`). Untrusted text is never concatenated into `system_instruction`.
2. **Opaque Server-Side `capture_id` Boundary:** Camera uploads are magic-byte verified (`PNG`/`JPEG`/`WebP` `<= 5 MB`) and persisted server-side under `cap_<random>` (`artifactStore.ts:581-628`, `routes/lens.ts:258-262`), validated via `captureIdSchema` (`schemas.ts:71-76`). Raw base64 bytes never travel inside upgrade payloads or LLM JSON action fields.
3. **Strict Model Output Validation (LLM05 / LLM06):**
   - Generated SVGs pass through the 6-layer `saxes` XML allowlist sanitizer (`apps/server/src/security/svgSanitizer.ts:1290`) prior to storage or delivery.
   - Directional cardiac `flowPaths` pass linear-time ReDoS-safe `isValidOpenCubicFlowPath` (`schemas.ts:143-163`, enforced at `livingAid.ts:840`), rejecting closed `Z` paths and non-cubic commands.
   - All citations, `comparisonMarkers`, and `google_maps` place URIs pass `httpsUrlSchema` (`schemas.ts:78-92`, enforced at `maps.ts:99` and `livingAid.ts:771, 870`), blocking `http:`, `javascript:`, and `data:` schemes.
   - Extracted OCR blocks pass `brailleDocumentSchema` (`schemas.ts:225-229`, enforced at `vision.ts:614`).
   - Returned `highlightRegionIds` and `isolateRegionId` values are filtered against exact active plate region IDs (`voiceCompanion.ts:483-488, 858-861`).

---

## 7. Reference Guides and One-Line Compliance Verification

- Live voice protocol and Gemini 3.8 Live prompting guide: [docs/gemini-live-api-prompting-guide.md](./docs/gemini-live-api-prompting-guide.md)
- Model dictionary and Decisions API references: [docs/gemini-4-berlin-builder-guide.md](./docs/gemini-4-berlin-builder-guide.md), [docs/gemini-decisions-api.md](./docs/gemini-decisions-api.md)

Reproduce zero deprecated models, zero legacy SDK imports, and zero forbidden Gemini 4 parameters across all application and shared code:

```bash
git grep -nE "gemini-1\.5|gemini-2\.0|gemini-2\.5|@google/generative-ai|generateContent\(|thinking_budget|thinking_level['\"]?\s*:\s*['\"]minimal" apps/ packages/ || echo "PASS: 0 non-compliant Gemini references"
```
