# Security Policy

Fingertip is built with security-by-design practices and audited with **Aikido Security**.

## Security Principles

1. **Zero Exposed Secrets**
   - All API keys and runtime tokens (`ESPRESSO_API_KEY`, `GRADIUM_API_KEY`, `GEMINI_API_KEY`, `TAVILY_API_KEY`, `AIKIDO_TOKEN`, etc.) are loaded strictly from server-side environment variables and never prefixed with client-exposed prefixes (`NEXT_PUBLIC_*`, `VITE_*`, `EXPO_PUBLIC_*`, `REACT_APP_*`, `PUBLIC_*`).
   - Local `.env` files must use `0600` (owner-only) permissions (`install -m 600 .env.example .env`) and are excluded via `.gitignore`.
   - Client applications communicate only with our backend proxy endpoints (including rate-limited, judge-gated Gradium short-lived single-use WS token minting `POST /api/voice/token`, Gradium REST WAV TTS `POST /api/voice/speak` [8 KB cap], and Gradium REST STT `POST /api/voice/transcribe` [5 MB cap for `audio/wav|ogg|webm|pcm`]) — never directly with third-party model APIs using embedded credentials.
   - Defense-in-depth gates:
     - **Workstation supply-chain firewall:** [Aikido Safe Chain](https://github.com/AikidoSec/safe-chain) protects local `npm`/`pnpm`/`pip`/`uv` installs against malicious and <48h unvetted packages.
     - **Local Git gates:** `.githooks/pre-commit`, `.githooks/pre-push`, `.gitleaks.toml`, and `scripts/check-env.sh --strict` (activate with `git config core.hooksPath .githooks`).
     - **CI / Server-side gates:** `.github/workflows/secret-scan.yml` (SHA-256 verified `gitleaks`, forbidden-file & symlink enforcement, base-branch config check), `.github/workflows/security-gates.yml` (YAML AST workflow SHA-pinning & least-privilege policy, dynamic `shellcheck`, SHA-256 verified Aikido Safe Chain static binary, committed-lockfile enforcement, and SHA-256 verified Google OSV-Scanner), `.github/dependabot.yml`, `.github/CODEOWNERS`, and Aikido Security continuous scanning.
     - **Runtime protection (planned on backend scaffold):** [Zen by Aikido](https://github.com/AikidoSec/firewall-node) embedded in-app firewall (`@aikidosec/firewall` / `aikido-zen`) to block SSRF, injection, and traversal attacks at runtime.

2. **Strict SVG Sanitization (XSS & XXE Prevention)**
   - Because Fingertip renders dynamically generated vector graphics (`<svg>`), every SVG returned by external services is parsed and re-serialized **server-side** through our 6-layer `saxes` XML allowlist sanitizer (`apps/server/src/security/svgSanitizer.ts`, enforcing strict byte/node/depth/attr/path caps and `ft_<id>_` ID prefixing — never regex stripping) and mounted **client-side** via our `DOMParser('image/svg+xml')` allowlist cloner (`apps/web/src/engine/svgDomUtils.ts`, zero `dangerouslySetInnerHTML`), paired with a strict Content Security Policy (CSP).
   - `<script>`, `<foreignObject>`, `<style>`, inline `style="..."` attributes / CSS `url()`, `<a>`, `<feImage>`, SMIL `<animate>`/`<animateTransform>`/`<animateMotion>`/`<set>`, `<use>`, `<image>`, `<object>`, `<embed>`, `<iframe>`, XML `<!DOCTYPE>`/`<!ENTITY>`, inline event handlers (`on*`), and `javascript:` / `data:` / `vbscript:` / remote `href`/`xlink:href` URIs are stripped and rejected.

3. **Input Validation, LLM Prompt Boundaries & Rate Limiting**
   - All user prompts, uploaded images (validated by magic bytes for `PNG`/`JPEG`/`WebP` `<= 5 MB`, rejecting SVG uploads and remote `http(s)://` URLs so Espresso reference images are forwarded strictly as bounded base64 data URLs within the `8 MB` body cap), and API payloads are validated for type, size, and schema before processing.
   - Untrusted user inputs, camera descriptions, and live Tavily web snippets are strictly isolated in user/data message roles and never concatenated into system instructions; model outputs and tool arguments are validated server-side before execution or rendering.
   - Outbound calls to partner APIs enforce explicit timeouts and bounded retries (with zero automatic retries on slow Espresso renders), and proxy/token-minting routes enforce rate limiting and concurrency caps.

4. **Dependency & Code Hygiene**
   - Dependencies are kept minimal, pinned via committed lockfiles, installed through Aikido Safe Chain, and scanned with OSV-Scanner and Aikido Security for known CVEs, SAST findings, secrets, and misconfigurations.

## Secret Exposure Incident Response

Treat any API key ever committed, pushed, or pasted into a shared log/chat as immediately compromised:

1. **Revoke and rotate first** at the provider (Google AI Studio / GCP, Gradium, Tavily, F13 Espresso, Aikido Zen, Vonage, ClickHouse). Note that Git history rewrites cannot purge forks, PR refs, or GitHub caches, so provider rotation is mandatory.
2. **Purge from Git history** (e.g., `git filter-repo`) and force-push only after rotation is complete.
3. **Re-scan** with `./scripts/check-env.sh --strict` and Aikido Security to confirm zero remaining exposures.

## Reporting a Vulnerability

If you discover a security vulnerability in Fingertip:

1. **Do not** open a public GitHub issue containing exploit details or exposed secrets.
2. Report it privately using GitHub's **Security Advisories** ("Report a vulnerability" under the **Security** tab) or contact the maintainers directly.
3. Include a clear description, reproduction steps, and potential impact. We will acknowledge and remediate verified issues promptly.
