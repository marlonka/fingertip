# Fingertip — API, Realtime Protocol and Tactile Physics Reference

Source-verified specification of every HTTP/SSE endpoint, WebSocket channel, upstream partner contract, SQLite persistence table, tactile physics invariant, and environment variable shipped in `apps/server/`, `apps/web/`, and `packages/shared/`.

All JSON error responses use **RFC 9457 Problem Details** (`Content-Type: application/problem+json; charset=utf-8`) with stable `type`, `title`, `status`, `detail`, `instance`, `code`, and optional `retryAfterSeconds` (`Retry-After` header) fields (`apps/server/src/app.ts:115-125`). Every rate-limited response emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` (`apps/server/src/middleware/rateLimit.ts:350-352`).

---

## 1. Complete HTTP and SSE API (15 Endpoints)

> Note: Obsolete draft route `/api/explore/draft` was removed; all text and voice generation streams through `POST /api/explore`.

| # | Method & Path | Body Cap | Rate Tier (per min/IP) | Judge Gate | Contract, Response & Status Codes | Source |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `GET /healthz` | — | Unlimited | No | Liveness probe returning `{ ok: true, uptimeSeconds }` (`200`). | `apps/server/src/app.ts:176` |
| 2 | `GET /readyz` | — | Unlimited | No | Readiness probe returning `{ ok, db, draining, espressoQueueDepth, espressoKeyStatus, wsAudienceCount, wsStageCount }` (`200` / `503`). | `apps/server/src/app.ts:184` |
| 3 | `GET /api/auth/judge-status` | — | `get-api` (400) | No | Returns `{ unlocked: boolean, required: boolean }` (`200`). | `apps/server/src/app.ts:203` |
| 4 | `POST /api/auth/judge-unlock` | `4 KB` | `post-judge-auth` (15) | No | Accepts `{ passcode }`, validates via `timingSafeEqual(sha256)`, sets `ft_judge` (`HttpOnly; SameSite=Strict; Max-Age=43200`; `Secure` on every host except plain-http loopback dev) holding an HMAC-signed token with a server-enforced 12h deadline (per-process key, so a restart ends all judge sessions), returns `{ unlocked, required, expiresAt? }` (`200` / `400` / `401` / `413` / `429`). | `apps/server/src/app.ts:210` |
| 5 | `POST /api/explore` | `64 KB` | `post-gen` (20) | Yes | **SSE (`text/event-stream`, 5s `: ping`, `X-Accel-Buffering: no`)**. Accepts `{ prompt, language, appLocale, labels=true, photo=true, includeLiveWeb=true, previousInteractionId? }` (the voice-first client sends `labels: false`). Runs optional Tavily context -> `compileEspressoPrompt` -> F13 Espresso + `saxes` -> `bindLivingAidSpec` -> `plate_ready` (`200` stream / `400` / `401` / `413` / `429`). | `apps/server/src/routes/explore.ts:418` |
| 6 | `POST /api/explore/query` | `32 KB` | `post-voice` (90) | Yes | Finger-anchored Q&A (`{ plateId, question, language, activeRegionId?, pointerNorm?, previousInteractionId? }`). Optional Tavily lookup -> `gemini-4-neon` returning `{ answer, highlightRegionIds, bpmOverride?, isolateRegionId?, citations, interactionId? }` (`200` / `400` / `401` / `404` / `413` / `429`). | `apps/server/src/routes/explore.ts:433` |
| 7 | `POST /api/live/token` | `8 KB` | `post-gen` (20) | Yes | Mints a single-use, server-locked Gemini 3.8 Live token for `{ plateTitle?, plateSummary?, resumptionHandle? }`; returns `{ token, wsUrl, model, expiresAt, newSessionExpiresAt, voiceName }` with `Cache-Control: no-store` (`200` / `400` / `401` / `413` / `429` / `502` / `503` / `504`). | `apps/server/src/routes/voice.ts:87` |
| 8 | `POST /api/voice/token` | `8 KB` | `post-voice` (90) | Yes | Mints short-lived single-use Gradium WS token for `{ channel: 'asr'\|'tts', language: 'en' }`; returns `{ token, wsUrl, voiceId, expiresInSeconds, mode: 'direct' }` with `Cache-Control: no-store` (`200` / `400` / `401` / `429` / `502` / `503`). | `apps/server/src/routes/voice.ts:132` |
| 9 | `POST /api/voice/speak` | `8 KB` | `post-voice` (90) | Yes | Server-side Gradium REST WAV TTS proxy (`{ text [1..600], language, speechRate [0.8..2.5]? }`); streams raw 48 kHz mono `audio/wav` (`Cache-Control: no-store`, `nosniff`) (`200` / `400` / `401` / `413` / `429` / `502` / `503` / `504`). | `apps/server/src/routes/voice.ts:169` |
| 10 | `POST /api/voice/transcribe` | `5 MB` | `post-voice` (90) | Yes | Server-side Gradium REST STT proxy (no first-party client caller today) accepting binary `audio/wav`, `audio/ogg`, `audio/webm`, or `audio/pcm` with `?language=en`; returns `{ transcript }` (`Cache-Control: no-store`) (`200` / `400` / `401` / `413` / `415` / `429` / `502` / `503` / `504`). | `apps/server/src/routes/voice.ts:212` |
| 11 | `GET /api/artifacts/:id` | — | `get-api` (400) | No | Returns persisted `TactilePlate` by ID or slug at zero upstream calls (`public, max-age=300` if public, else `private, no-store`) (`200` / `400` / `404`). | `apps/server/src/routes/artifacts.ts:95` |
| 12 | `GET /api/artifacts/:id/photo` | — | `get-api` (400) | No | Single-JOIN zero-copy PNG stream from SQLite `photos` BLOB table with PNG magic-byte check (`public, max-age=86400, immutable`, `nosniff`) (`200` / `400` / `404` / `500`). | `apps/server/src/routes/artifacts.ts:49` |
| 13 | `POST /api/artifacts/publish` | `16 KB` | `post-publish` (25) | Yes | Publishes `{ plateId, title?, dedicationText?, senderName?, language, isPublic=true }`. A private plate is updated in place; seeded and already-public plates are immutable and are cloned instead (copy-on-write), so the returned `id`/`slug` may differ from the request; returns `{ id, slug, shareUrl }` (`200` / `400` / `401` / `403` / `404` / `413` / `429`). | `apps/server/src/routes/artifacts.ts:125` |
| 14 | `GET /api/commons` | — | `get-api` (400) | No | Lists public seeded and user-published `PlateSummary[]` (`?category=&language=&q=&limit=1..100`, `X-Total-Count`, `public, max-age=120`) (`200` / `400`). | `apps/server/src/routes/commons.ts:68` |
| 15 | `GET /api/commons/:slug` | — | `get-api` (400) | No | Returns full public `TactilePlate` by lowercase hyphenated slug (`public, max-age=300`) (`200` / `400` / `404`). | `apps/server/src/routes/commons.ts:96` |

**SSR Open Graph and SPA Shell Routes (`apps/server/src/middleware/ogMeta.ts`):**
- `GET /feel/:id` (`apps/server/src/middleware/ogMeta.ts:323`) serves the SPA HTML with HTML-escaped anti-spoiler Open Graph tags (`senderName` + `dedication`, never leaking `plate.title`, `prompt`, or `overviewSummary`).
- Exact SPA shell routes (`/`, `/explore`, `/maps`, `/commons`, `/commons/:slug`, `/experience`, `/stage`, `/download`) and traversal-guarded static asset serving. The shipped client renders the single voice-first `ExplorePage` for every one of these paths.

### `POST /api/explore` SSE Stream Contract

Response headers lock proxy buffering off (`Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`). Frames emit `event: <type>` + JSON `data:` interleaved with `: ping` comments every `5,000 ms`:

```text
event: stage
data: {"type":"stage","stage":"analyze","elapsedMs":4,"detail":"..."}

event: plate_ready
data: {"type":"plate_ready","plate":{"id":"pl_...","slug":"human-heart-...","kind":"diagram","svg":"<svg ...>","livingAid":{"mode":"cardiac","regions":[...]}}}

event: done
data: {"type":"done","elapsedMs":18420}
```

### Key Wire Payload Examples

```json
// RFC 9457 Error -> 429 Too Many Requests (Content-Type: application/problem+json; charset=utf-8)
{
  "type": "https://fingertip.app/problems/rate_limit_exceeded",
  "title": "Too Many Requests",
  "status": 429,
  "detail": "Rate limit exceeded. Retry after 42 seconds.",
  "instance": "/api/explore",
  "code": "rate_limit_exceeded",
  "retryAfterSeconds": 42
}
```

---

## 2. WebSocket Channels (`apps/server/src/ws/experienceHub.ts`)

Both channels enforce `Origin` validation on HTTP upgrade (`allowedOrigins`), `4,096`-byte max frame payload (`EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES`), `25s` ping/pong liveness checks, and strict Zod frame schemas (`audienceClientMessageSchema`, `stageHostMessageSchema` in `packages/shared/src/schemas.ts`). The shipped voice-first client does not open either channel.

| Channel | Capacity & Auth | Client -> Server Frames | Server -> Client Frames | Throttles & Close Codes |
| --- | --- | --- | --- | --- |
| `WS /ws/experience` | Max `500` audience sockets; public join with origin allowlist check | `join` (`sessionId`, `clientName?`), `ready`, `touch` (`x`, `y` quantized to 3 decimals in `[0,1]`, `active`, `regionId?`, `velocity?`, `hapticKind?`) | `welcome`, `count`, `phase_change`, `bpm_change`, `narration`, `error` | Touch throttled `<= 12 Hz` (`83 ms` floor, finger-lift exempt), `30 frames/s` window, `5` invalid-frame strikes -> `1008`; oversized -> `1009`; `64 KB` backpressure drop |
| `WS /ws/stage` | Max `16` stage sockets; forbids query-string secrets (`400`); first frame must be `{ type: 'auth', token }` within `3,000 ms` checked via `timingSafeEqual` | `auth` (`token`), `set_phase` (`phase`, `plateSlug?`), `set_bpm` (`bpm` `40..220`), `broadcast_narration` (`text`, `highlightRegionId?`) | `auth_ok`, `auth_error`, `constellation_tick` (`hands`, `activeTouchCount`, `dominantRegionId`, `phase`, `plateSlug`, `bpm`) | Broadcast capped at `<= 30 Hz` (`33 ms` tick + `1,000 ms` heartbeat); auth failure/timeout -> `4001`; `256 KB` backpressure drop |

---

## 3. Upstream Partner Wire Contracts and SQLite Persistence

| Partner | Endpoint(s) & Auth | Timeouts, Pacing & Limits | Resilience & Fallbacks |
| --- | --- | --- | --- |
| **F13 Espresso** (`apps/server/src/services/espresso.ts`) | `POST ${ESPRESSO_BASE_URL}/chat/completions`, `GET /models` (`Authorization: Bearer`) | `model: "espresso"`, `300s` timeout, `maxRetries: 0`, `EspressoQueue` (`>= 600 ms` dispatch spacing, `4` concurrent slots, max depth `24`), `<= 8,000` chars text, `<= 5 MB` base64 ref image, `<= 8 MB` JSON body | SHA-256 `SingleFlight` deduplication; `429` honors `Retry-After` queue backoff; single Gemini `422` auto-rephrase on text-only calls; non-blocking startup `/models` key probe |
| **Google DeepMind Gemini 4** (`apps/server/src/services/gemini/*`) | `@google/genai@3.6.1`: `v1` Interactions (`25s` client) for `gemini-4-neon`; `v1beta` `authTokens.create` for `gemini-3.8-live` tokens | Per-operation timeouts: Voice `12s`, Vision `30s`; `< 14.8 KB` cluster JSON budget; `store: false` on stateless calls | Deterministic local Living Aid fallback; stateless retry on expired `previous_interaction_id` |
| **Gradium Voice** (`apps/server/src/services/gradium.ts`) | Global host `api.gradium.ai` (`x-api-key`): `GET /api/api-keys/token`, `POST /api/post/speech/tts`, `POST /api/post/speech/asr` | Token `8s`, REST TTS `15s` (`1..600` chars, `12 MB` max WAV), REST ASR `15s` (`5 MB` max input, `2 MB` NDJSON response); `speechRate` `[0.8..2.5]` mapped to `padding_bonus` `[-2.0..+0.8]` | 4-tier client TTS cascade (`WS -> REST WAV -> HTML5 Audio -> Web Speech`); 240s TTS WS rotation |
| **Tavily Grounding** (`apps/server/src/services/tavily.ts`) | `https://api.tavily.com/search`, `https://api.tavily.com/extract` (`Authorization: Bearer`) | `search` `4.5s` (`search_depth: 'fast'`, `max_results: 5`), `extract` `1.7s` server / `2.0s` client (`extract_depth: 'basic'`, `1,400` chars max), `SafeHttpClient` host lock | Dual parallel `Promise.allSettled` queries; `SingleFlight` + TTL cache (`2 min` search); degrades cleanly to search chunks on extract timeout |

**SQLite Schema (`apps/server/src/db/sqlite.ts:15-67`, `apps/server/src/db/artifactStore.ts:137-140,241-346`):**
- `plates` — Persists sanitized SVG, `view_box_json`, `living_aid_json`, `citations_json`, `transit_alerts_json`, `dedication_json`, `photo_sha256`, and `is_public`/`is_seeded` flags using cached prepared statements.
- `photos` — Content-addressed PNG BLOB store keyed by `sha256`, served via single-JOIN streaming at `GET /api/artifacts/:id/photo`.
- **Retention:** unlisted (not public, not seeded) plates are capped at the newest `1,000`; only the newest `64` keep a photo; photos no plate references are deleted after `30 min`. Public and seeded plates are never pruned.
- **Concurrency caps:** `POST /api/voice/transcribe` allows `16` and `POST /api/voice/speak` `32` requests in flight across all clients (`503 concurrency_limit_exceeded` with `Retry-After` beyond that). WebSocket upgrades to any path other than `/ws/experience` or `/ws/stage` get `404` and are closed.

---

## 4. Tactile Physics, Zoom-LOD, TalkBack and DIN 32976 Braille Specifications

| Subsystem | Verified Parameters & Source |
| --- | --- |
| **Weber-Fechner Ridge Haptics** (`apps/web/src/engine/hapticScheduler.ts:24-92`) | `proximity^1.65` power curve (`< 0.08` returns `null` silent open paper); outer crest `0.96 / 48 ms` (spacing `3.0–6.8 mm`); inner crest `0.78 / 30 ms` (spacing `3.6–7.4 mm`); native bridge cap `<= 15 Hz` and `>= 65 ms` lockout (`TACTILE_CONSTANTS`). |
| **Pixel 11 Pro LRA Waveforms** (`apps/web/android/app/src/main/java/app/fingertip/mobile/TactileHapticsPlugin.kt:123-263`) | Routed via `VibrationAttributes.USAGE_ACCESSIBILITY`; outer wall crossing `[0, 62, 16, 48]` at amplitude `255`; outer glide crest `245..255` (`36..54 ms`); inner crest `195..225` (`24..34 ms`); triple-beat Talk-button dock seam (`PRIMITIVE_QUICK_RISE` -> `CLICK` -> `TICK` or `[0, 18, 24, 18, 24, 28]` @ `210/210/255`). |
| **Distance Field & Zoom-LOD** (`apps/web/src/engine/tactileField.ts:9`, `apps/web/src/engine/svgDomUtils.ts:580-582`, `apps/web/src/engine/svgPath2dExtractor.ts:120-126`, `apps/web/src/engine/TactileSessionController.ts:119`) | `256x256` O(1) distance/region grid; `1x` contour budget: `4` outer (`20` explicit outer) + `8` inner contours; pinch-to-zoom clamped `[1x, 8x]` at 120Hz; `>= 1.6x` reveals up to `64` progressive detail contours; `>= 2.0x` switches touch queries to infinite-resolution exact vector distance. |
| **TalkBack Direct-Touch Bridge** (`apps/web/android/app/src/main/java/app/fingertip/mobile/TalkBackBridgePlugin.kt:172-267`, `apps/web/src/platform/a11yAnnouncer.ts:60-87`) | Intercepts Android `ACTION_HOVER_ENTER/MOVE/EXIT` (`12 ms` move throttle) strictly inside active normalized canvas bounds while leaving the header and everything outside the canvas native to TalkBack. `a11yAnnouncer.ts` enforces mic-silence, canvas single-voice, and chrome anti-double-speak (`400 ms` dedupe). |
| **DIN 32976 Braille & Swell-Paper** (`packages/shared/src/constants.ts:18-27`, `packages/shared/src/braille.ts:14-77`) | German DIN 32976 Basisschrift (dots 4-6 capital, umlauts `ä`/`ö`/`ü`/`ß`, dot 3 period, dots 2-6 question mark) and English Grade 1; macro 1-cell and 2-cell SVG with `data-role="braille-dot"` solid domes vs `data-role="braille-socket"` hollow rings; print physics `r = 0.60 mm` pre-swell dot (`1.5 mm` nominal raised), `2.5 mm` dot pitch, `6.0 mm` cell pitch, `10.0 mm` line pitch, `1.0 mm` stroke + `6.0 mm` white knockout (`2.5 mm` BANA gap/side), `12.0 mm` top-right orientation notch. |

---

## 5. Environment Variables Reference

Synchronized 1:1 with `apps/server/src/config.ts:6-23,163-216`:

| Variable | Scope | Default | Purpose & Validation |
| --- | --- | --- | --- |
| `NODE_ENV` | Server | `development` | `development`, `production`, or `test`. Controls HSTS, `Secure` cookie flag, dev CORS origins, and HTTP localhost Espresso allowance. |
| `PORT` | Server | `3000` | Integer `1..65535`. HTTP and WebSocket bind port. |
| `HOST` | Server | `0.0.0.0` | Network interface bind address. |
| `APP_ORIGIN` | Server | `http://localhost:${PORT}` | Canonical public origin (`https://` in production) used for CORS allowlist, CSP `wss://`, share URLs, and Open Graph tags. |
| `EXTRA_ALLOWED_ORIGINS` | Server | *(empty)* | Comma-separated additional allowed `https://`/`http://`/`capacitor://` CORS and WebSocket origins. |
| `DB_PATH` | Server | `./data/fingertip.sqlite` | SQLite database file path or `:memory:` (set `/tmp/fingertip.sqlite` on Google Cloud Run). Stores `plates` and `photos` BLOBs. |
| `WEB_DIST_DIR` | Server | `./apps/web/dist` | Built SPA asset directory served by `ogMeta.ts` with dotfile and traversal guards. |
| `TRUST_PROXY_CIDRS` | Server | Loopback + RFC1918 + `169.254/16` + `fc00::/7` | Comma-separated trusted reverse-proxy CIDRs for right-to-left `X-Forwarded-For` resolution. |
| `LOG_LEVEL` | Server | `info` (`silent` in `test`) | Pino log verbosity (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`). |
| `STAGE_HOST_SECRET` | Server Secret | *(unset)* | Shared secret required by `/ws/stage` first-frame `{ type: 'auth', token }` (never in query strings). Use a random value of at least 32 characters; wrong guesses are throttled per client (`10` per `60s`). |
| `JUDGE_PASSCODE` | Server Secret | *(unset)* | Optional passcode gating billable AI/voice POST endpoints via `ft_judge` `HttpOnly` cookie. Must be at least 12 characters in production or the server refuses to start; unlock attempts are limited to `15/min` per IP. |
| `ESPRESSO_BASE_URL` | Server Private | *(unset)* | Private F13 Espresso API base URL (`https://` required in production; zero embedded credentials; never committed). |
| `ESPRESSO_API_KEY` | Server Secret | *(unset)* | Bearer key for F13 Espresso `/chat/completions` and `/models`. |
| `GEMINI_API_KEY` | Server Secret | *(unset)* | API key for Google DeepMind `v1` Interactions (`gemini-4-neon`) and `gemini-3.8-live` token minting. |
| `GRADIUM_API_KEY` | Server Secret | *(unset)* | `x-api-key` credential for global `api.gradium.ai` token minting and REST TTS/STT proxies. |
| `TAVILY_API_KEY` | Server Secret | *(unset)* | Bearer key for `api.tavily.com/search` and `/extract`. |
| `FLY_APP_NAME` | Platform Env | *(unset)* | Automatically set on Fly.io; enables `Fly-Client-IP` header trust in `rateLimit.ts` (disabled on Cloud Run). |
| `VITE_API_BASE_URL` | Client Build-Time | *(same-origin)* | Optional backend origin baked into Capacitor native builds (the only permitted `VITE_*` variable). |
