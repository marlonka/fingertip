# Security Policy

Fingertip is engineered with security-by-design practices for the **Aikido Security ("Most Secure Build")** challenge track, maintaining zero leaked secrets, zero `npm audit` vulnerabilities, zero Aikido MCP SAST/OSS findings, and deterministic defense-in-depth across HTTP headers, authentication, rate limiting, outbound SSRF protection, XML/SVG sanitization, SQLite storage, WebSockets, LLM boundaries, CI/CD pipelines, container builds, and Android WebView permissions.

---

## 1. Shipped Defense-in-Depth Matrix

| Layer | Shipped Control | Verified Source |
| --- | --- | --- |
| **HTTP Headers, CSP & CORS** | Strict `secureHeaders` CSP (`default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `worker-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, zero `'unsafe-inline'`/`'unsafe-eval'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, HSTS `max-age=63072000; includeSubDomains` in production; strict origin allowlist on `/api/*` (never `*` with credentials). | `apps/server/src/app.ts:91-113,138-173` |
| **Judge Passcode Auth** | Optional `JUDGE_PASSCODE` gate compares SHA-256 digests with `crypto.timingSafeEqual` (`constantTimeEquals`), mints an HMAC-signed `ft_judge` cookie with a server-enforced 12h deadline (`HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`; `; Secure` on every host except plain-http loopback dev; per-process signing key, never derived from the passcode), gating all billable AI and voice routes. | `apps/server/src/app.ts:41-120,234-313`, `apps/server/src/lib/routeHelpers.ts:20-38` |
| **Proxy-Aware Rate Limiting** | Split per-IP cost tiers (`get-api`: 400/min, `post-gen`: 20/min, `post-voice`: 90/min, `post-publish`: 25/min, `post-judge-auth`: 15/min) with right-to-left `X-Forwarded-For` trusted-CIDR walking and Cloud Run `Fly-Client-IP` anti-spoofing (`FLY_APP_NAME` gate). | `apps/server/src/middleware/rateLimit.ts:223-274,296-369`, `apps/server/src/index.ts:367-421` |
| **Outbound SSRF Guard** | `SafeHttpClient` enforces exact hostname allowlists, `https:` protocol, zero URL credentials, `redirect: 'error'`, explicit timeouts, streaming `16 MiB` response cap, and private/metadata IPv4 + IPv6 (including canonical hex/dotted IPv4-mapped IPv6) blocking. | `apps/server/src/lib/httpClient.ts:38-70,148-205,294-396` |
| **SVG Sanitization** | 6-layer server-side `saxes` XML allowlist re-serializer (21 tags, strict byte/node/depth/attr/path caps, `ft_<id>_` prefixing) + client `DOMParser('image/svg+xml')` allowlist cloner (zero `dangerouslySetInnerHTML`). Verified by the adversarial sanitizer test in `apps/server/__tests__/security.test.ts`. | `apps/server/src/security/svgSanitizer.ts:53-276,604-616,1290-1595`, `apps/web/src/engine/svgDomUtils.ts:5-120` |
| **SQLite & `/tmp` OOM Bounds** | Exclusively prepared, parameterized `node:sqlite` statements with WAL mode, and content-addressed `photos` BLOB storage. Anonymous generation is bounded: only the newest `1,000` unlisted plates are kept, only the newest `64` of them keep a photo, unreferenced photos are deleted after `30 min`, and photos must be PNG `<= 5 MB` and `<= 8192 px` per side (public and seeded plates are never pruned). | `apps/server/src/db/sqlite.ts`, `apps/server/src/db/artifactStore.ts` |
| **WebSocket Hardening** | Upgrade Origin allowlist, `4,096`-byte max payload, Zod frame schemas, `/ws/stage` forbidden query-string secrets and `3s` in-frame `timingSafeEqual` auth, `/ws/experience` `30 frames/s` rate window and `5`-strike disconnect. | `apps/server/src/ws/experienceHub.ts:87-106,444-493,564-651,715-781` |
| **Path & Log Hygiene** | Traversal/dotfile/encoded-segment rejection (`pathGuards.ts`, `ogMeta.ts`), HTML-escaped anti-spoiler Open Graph tags, and 16-path Pino log redaction (`logger.ts`). | `apps/server/src/lib/pathGuards.ts:3-45`, `apps/server/src/middleware/ogMeta.ts:236-277`, `apps/server/src/lib/logger.ts:13-38` |
| **OWASP LLM Boundaries** | Fixed-point `<untrusted_data>` wrapping, Zod output validation, `isValidOpenCubicFlowPath`, `httpsUrlSchema`, and region ID allowlisting. | [GEMINI_MODELS.md](./GEMINI_MODELS.md#6-owasp-llm01-llm05-and-llm06-security-boundaries) |
| **Android WebView Guard** | Strict `https://localhost` origin verification (no port, no userinfo) and an audio-capture-only (`RESOURCE_AUDIO_CAPTURE`) resource allowlist on `onPermissionRequest`. | `apps/web/android/app/src/main/java/app/fingertip/mobile/MainActivity.kt` |

---

## 2. Six-Layer `saxes` SVG Sanitizer and Client `DOMParser`

Every dynamic SVG (F13 Espresso outputs and seeded plates) passes through `sanitizeSvg` (`apps/server/src/security/svgSanitizer.ts:1290`) before storage or client delivery:

1. **Pre-Parse Size and XML Bomb Gate:** Rejects payloads exceeding `1,500,000` bytes (`HTTP 413`), XML document-type/entity declarations (`DOCTYPE`, `ENTITY`, `ELEMENT`, `ATTLIST`), and `xml-stylesheet` processing instructions (`HTTP 422`).
2. **Streaming XML AST Construction (`saxes`):** Parses strict XML without regex stripping, enforcing hard limits of `5,000` elements, `32` nesting depth, `32` attributes per element, and `100,000` characters per `d` or `points` attribute (`packages/shared/src/constants.ts:102-108`).
3. **21-Tag Structural Allowlist:** Retains strictly 20 base SVG tags (`svg`, `g`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `text`, `tspan`, `title`, `desc`, `defs`, `clipPath`, `mask`, `linearGradient`, `radialGradient`, `stop`, `pattern`) plus optional internal `marker`. Strips `script`, `foreignObject`, `style`, `a`, `use`, `image`, `feImage`, `iframe`, `object`, `embed`, SMIL (`animate`, `animateTransform`, `animateMotion`, `set`), and CDATA smuggling.
4. **CSS Cascade Inlining and Presentation Allowlist:** Resolves safe simple selectors (`#id`, `.class`, `tag`) into explicit allowlisted presentation attributes while discarding `@import`, `expression()`, `-moz-binding`, `javascript:`, `vbscript:`, `data:`, `http://`, `https://`, and inline `style="..."` attributes.
5. **Deterministic ID Isolation:** Prefixes every surviving `id` and internal `url(#...)` / paint-definition `#ref` with `ft_<diagramId>_` (`svgSanitizer.ts:1320,1593`) so plates never collide with host DOM IDs.
6. **Client-Side `DOMParser` Allowlist Mount:** `apps/web/src/engine/svgDomUtils.ts:5-120` parses SVG markup strictly with `DOMParser('image/svg+xml')` and clones only allowlisted tags/attributes into the live DOM with zero `dangerouslySetInnerHTML`, `.innerHTML`, `eval`, or `new Function`. Covered by the adversarial XSS/XXE/SMIL/CSS/nesting-bomb sanitizer test in `apps/server/__tests__/security.test.ts`.

---

## 3. Proxy, Rate Limiting, SSRF and WebSocket Controls

- **Cloud Run Anti-Spoofing (`middleware/rateLimit.ts:223-274`):** `Fly-Client-IP` is honored solely when `FLY_APP_NAME` is explicitly configured; on Google Cloud Run it is ignored so clients cannot forge rate-limit identities. When direct socket `remoteAddress` matches `TRUST_PROXY_CIDRS`, `X-Forwarded-For` is walked right-to-left stripping trusted hops only; absent socket addresses fail closed to `'unknown'`.
- **Cost-Tiered Rate Limiting (`index.ts:367-421`):** Separates high-cost AI/Espresso routes (`post-gen`: `20/min`) from interactive voice and finger Q&A (`post-voice`: `90/min`), artifact publishing (`post-publish`: `25/min`), judge passcode attempts (`post-judge-auth`: `15/min`), and 300-phone auditorium reads (`get-api`: `400/min`). Every bucket bounds tracked keys (`maxTrackedKeys = 10_000`) to prevent memory DoS.
- **SSRF IPv4 and IPv6 Defense (`lib/httpClient.ts:50-70,148-205,294-396`):** Outbound requests to F13 Espresso, Gradium (`api.gradium.ai`), and Tavily (`api.tavily.com`) route exclusively through `SafeHttpClient`, blocking loopback (`127/8`, `::1`), RFC1918 (`10/8`, `172.16/12`, `192.168/16`), link-local and cloud metadata (`169.254/16`, `fe80::/10`), CGNAT (`100.64/10`), unspecified (`0/8`, `::`), unique local (`fc00::/7`), NAT64 (`64:ff9b::/96`), and IPv4-mapped IPv6 (`::ffff:0:0/96`) in both dotted and canonical hex encodings (`[::ffff:7f00:1]`, `[::ffff:a9fe:a9fe]`), with `redirect: 'error'` and a `16 MiB` streaming cap.
- **WebSocket Protocol Isolation (`ws/experienceHub.ts:87-106,444-651,715-781`):** Both `/ws/experience` and `/ws/stage` verify `Origin` against `allowedOrigins`. `/ws/stage` rejects any query parameter named `token`, `secret`, `auth`, `key`, or `password` (`HTTP 400`) to prevent access-log leaks, and requires a first-frame `{ type: 'auth', token }` within `3,000 ms` checked via `constantTimeEquals` (`4001` close on failure). `/ws/experience` drops invalid frames with a 5-strike disconnect (`1008`) and caps frames at `30/s` and `4,096` bytes.

---

## 4. Secrets Hygiene, Supply Chain and Container Hardening

- **Zero Client Secrets:** Partner keys (`ESPRESSO_API_KEY`, `GEMINI_API_KEY`, `GRADIUM_API_KEY`, `TAVILY_API_KEY`, `STAGE_HOST_SECRET`, `JUDGE_PASSCODE`) and private endpoints (`ESPRESSO_BASE_URL`) reside strictly in `apps/server/`. Only `VITE_API_BASE_URL` is permitted in client builds; `.github/workflows/ci.yml` greps `apps/web/dist` for the five partner key and stage secret names on every push.
- **Local Git Gates:** `.githooks/pre-commit`, `.githooks/pre-push`, `.gitleaks.toml`, and `./scripts/check-env.sh --strict` enforce `0600` `.env` permissions and zero secret leaks without `--no-verify` or `.gitleaksignore` suppressions.
- **CI Security Workflows (40-Char SHA-Pinned Actions, `persist-credentials: false`, Minimal Permissions):**
  - `.github/workflows/secret-scan.yml` — SHA-256 verified `gitleaks 8.30.1` across full Git history (`--ignore-gitleaks-allow` plus fail-closed base-branch `.gitleaks.toml` anti-weakening verification on pull requests), forbidden secret-file checks, and unsafe symlink blocking.
  - `.github/workflows/security-gates.yml` — Python YAML AST policy audit across all workflows (40-char SHA pinning, least-privilege `permissions:`, explicit `timeout-minutes:`, zero `pull_request_target`/`workflow_run`, zero `${{ ... }}` interpolation in `run:`), dynamic `shellcheck`, SHA-256 verified **Aikido Safe Chain `1.5.30`**, committed-lockfile enforcement, and SHA-256 verified **Google OSV-Scanner `v2.7.1`**.
  - `.github/workflows/ci.yml` — Full `npm run verify` (`tsc -b`, `eslint --max-warnings=0`, 14 high-signal Vitest tests, production builds, `npm audit`) plus a built-bundle secret grep. The Playwright smoke suite (`npm run test:e2e`) runs locally.
- **Hardened Container Image (`Dockerfile`):** Multi-stage build digest-pinned to `node:26.13-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5`, runs `apk upgrade --no-cache`, installs production dependencies with `--ignore-scripts`, runs strictly as non-root `USER node`, and configures a `/healthz` `HEALTHCHECK`.

---

## 5. Secret Exposure Incident Response

Treat any API key ever committed, pushed, or pasted into a shared log as immediately compromised:

1. **Revoke and rotate first** at the provider (Google AI Studio / GCP, F13 Espresso, Gradium, Tavily, GitHub). Git history rewrites cannot purge forks, PR refs, or remote caches, so provider rotation is mandatory.
2. **Purge from Git history** (for example via `git filter-repo`) only after provider rotation is verified.
3. **Re-verify** with `./scripts/check-env.sh --strict`, `gitleaks git --redact --ignore-gitleaks-allow --config .gitleaks.toml .`, and Aikido Security to confirm zero remaining exposures.

---

## 6. Reporting a Vulnerability

If you discover a security vulnerability in Fingertip:

1. Do not open a public GitHub issue containing exploit details or exposed secrets.
2. Report it privately via GitHub **Security Advisories** ("Report a vulnerability" under the repository **Security** tab) or contact Team Ship Happens maintainers (`@flo-kohl`, `@marlonka`) directly.
3. Include reproduction steps, affected endpoints or files, and potential impact. Verified reports are acknowledged and remediated promptly.
