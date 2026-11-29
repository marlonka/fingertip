# Fingertip — Google DeepMind Gemini Model Registry

Source-verified registry of every Gemini model, `@google/genai` client configuration, call site, and OWASP LLM security boundary in Fingertip. Fingertip uses exactly two models: `gemini-3.8-live` for the always-on voice session and `gemini-4-neon` for background prompt compilation, region binding, and touch-anchored answers.

---

## 1. Module Layout (`apps/server/src/services/`)

| Module | Path | Responsibility |
| --- | --- | --- |
| **Thin facade** | `gemini.ts` | Exports `GeminiTriadService`, the single object routes depend on. |
| **Shared guards** | `gemini/shared.ts` | `GEMINI_TIMEOUTS_MS`, `SYSTEM_BOUNDARY_PREAMBLE`, fixed-point `wrapUntrustedData()`, `safeJsonParse()`, `extractDrawableSubject()`. |
| **SDK transport** | `gemini/client.ts` | Owns the cached `v1` client and `runNeon()`, the only path to the Interactions API. |
| **Espresso compiler** | `gemini/espressoPrompt.ts` | `compileEspressoPrompt()` and `rephraseRejectedEspressoPrompt()`. |
| **Living Aid binder** | `gemini/livingAid.ts` | `bindLivingAidSpec()` binds sanitized SVG clusters to spoken regions, with a deterministic fallback. |
| **Voice companion** | `gemini/voiceCompanion.ts` | `answerFingerQuery()` for touch-anchored questions. |
| **Live token broker** | `geminiLive.ts` | `GeminiLiveTokenService` mints single-use, server-locked Gemini Live tokens. |

---

## 2. SDK and Client Configuration

| Setting | Value | Source |
| --- | --- | --- |
| **Official SDK** | `@google/genai` `^3.6.1` | `apps/server/package.json` |
| **Canonical model IDs** | `GEMINI_MODELS = { NEON: 'gemini-4-neon', LIVE: 'gemini-3.8-live' }` | `packages/shared/src/constants.ts` |
| **Interactions client (`v1`)** | `new GoogleGenAI({ apiKey, apiVersion: 'v1', httpOptions: { timeout: 25_000 } })` | `gemini/client.ts` |
| **Live token client (`v1beta`)** | `new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta', timeout } })` used only for `authTokens.create` | `geminiLive.ts` |
| **Per-call timeouts** | `GEMINI_TIMEOUTS_MS = { VOICE: 12_000, VISION: 30_000 }` | `gemini/shared.ts` |

---

## 3. Model Call Sites

| # | Method | Model | `thinking_level` | Persistence | Timeout | Triggered by |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `compileEspressoPrompt` | `gemini-4-neon` | `low` | `store: false` | `30_000` | `POST /api/explore` |
| 2 | `rephraseRejectedEspressoPrompt` | `gemini-4-neon` | `medium` | `store: false` | `12_000` | `POST /api/explore` after an Espresso rejection |
| 3 | `bindLivingAidSpec` | `gemini-4-neon` | `low` | `store: false` | `30_000` | `POST /api/explore` |
| 4 | `answerFingerQuery` | `gemini-4-neon` | `medium` | Stateful via `previous_interaction_id` on the same plate | `12_000` | `POST /api/explore/query` |
| 5 | Live session | `gemini-3.8-live` | — | Session resumption handle | — | Client WebSocket, authorized by `POST /api/live/token` |

### Route-to-Model Flow

| Route | Steps |
| --- | --- |
| `POST /api/explore` | Optional Tavily context -> `compileEspressoPrompt` -> F13 Espresso SVG (one `rephraseRejectedEspressoPrompt` retry on rejection) -> `saxes` sanitizer -> `bindLivingAidSpec`. |
| `POST /api/explore/query` | Optional Tavily question context -> `answerFingerQuery`. |
| `POST /api/live/token` | `authTokens.create` returns a single-use token; the client then connects directly to Gemini Live. |

---

## 4. Gemini 3.8 Live Token Constraints

The browser never sees `GEMINI_API_KEY`. `POST /api/live/token` (judge-gated and rate limited) returns a token that is locked server-side through `liveConnectConstraints`:

- `uses: 1`, `30`-minute session expiry, `2`-minute window to open a new session.
- Model pinned to `gemini-3.8-live` on the constrained endpoint (`BidiGenerateContentConstrained`).
- Audio-only responses with the `Aoede` voice, English input transcription with a plate-aware custom vocabulary, and context window compression.
- `NO_INTERRUPTION` activity handling with tuned automatic activity detection so speakerphone playback cannot cut the model off.
- Exactly six function declarations: `draw_illustration`, `zoom_in`, `zoom_out`, `describe_current_plate`, `stop_voice_session`, `close_app`.

---

## 5. `v1` Protocol Invariants

- Multimodal and text input is always wrapped in a `UserInputStep` (`input: [{ type: 'user_input', content: [...] }]`); bare content arrays are rejected by stable `v1`.
- Structured outputs are parsed with `safeJsonParse()` and validated against Zod schemas (`livingAidSpecSchema`, the finger-query response schema) before use.
- SVG cluster context sent to the model is capped at `MAX_CLUSTER_JSON_BYTES` (`14_800`).

---

## 6. OWASP LLM01, LLM05 and LLM06 Security Boundaries

1. **Fixed-point prompt-injection isolation (LLM01):** `SYSTEM_BOUNDARY_PREAMBLE` and fixed-point `wrapUntrustedData()` (looping until nested or reconstructed `</untrusted_data>` fragments disappear) wrap every untrusted user prompt, Tavily snippet, SVG cluster JSON, plate title, and active-region value. Untrusted text never enters system instructions.
2. **Strict model output validation (LLM05 / LLM06):**
   - Generated SVGs pass through the 6-layer `saxes` XML allowlist sanitizer (`apps/server/src/security/svgSanitizer.ts`) before storage or delivery.
   - Directional `flowPaths` pass the linear-time, ReDoS-safe `isValidOpenCubicFlowPath` check, rejecting closed `Z` paths and non-cubic commands.
   - Citation URLs pass `httpsUrlSchema`, blocking `http:`, `javascript:`, and `data:` schemes.
   - Returned `highlightRegionIds` are filtered against the exact region IDs of the active plate.
3. **Bounded agency:** The Live model can only call the six declared tools, and the server never executes model output; it validates and returns data.

---

## 7. Reference Guides

- Live voice protocol and Gemini 3.8 Live prompting guide: [docs/gemini-live-api-prompting-guide.md](./docs/gemini-live-api-prompting-guide.md)
- Model dictionary: [docs/gemini-4-berlin-builder-guide.md](./docs/gemini-4-berlin-builder-guide.md)
