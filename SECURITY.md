# Security Policy

Fingertip is built with security-by-design practices and audited with **Aikido Security**.

## Security Principles

1. **Zero Exposed Secrets**
   - All API keys (`ESPRESSO_API_KEY`, `GRADIUM_API_KEY`, `GEMINI_API_KEY`, `TAVILY_API_KEY`, etc.) are loaded strictly from environment variables on the server side.
   - Real `.env` files, keys, certificates, and service-account files are excluded via `.gitignore`.
   - Client applications communicate only with our backend proxy endpoints — never directly with third-party model APIs using embedded credentials.

2. **Strict SVG Sanitization (XSS Prevention)**
   - Because Fingertip renders dynamically generated vector graphics (`<svg>`), every SVG returned by external services must be parsed and sanitized server-side and/or with a strict allowlist sanitizer before DOM injection.
   - `<script>`, `<foreignObject>`, inline event handlers (`on*`), `javascript:` URIs, and external resource references (`xlink:href` / `href` to remote origins) are stripped and rejected.

3. **Input Validation & Rate Limiting**
   - All user prompts, uploaded images, and API payloads are validated for type, size, and schema before processing.
   - Outbound calls to partner APIs enforce explicit timeouts and bounded retries.

4. **Dependency & Code Hygiene**
   - Dependencies are kept minimal, pinned via lockfiles, and scanned with Aikido Security for known CVEs, SAST findings, secrets, and misconfigurations.

## Reporting a Vulnerability

If you discover a security vulnerability in Fingertip:

1. **Do not** open a public GitHub issue containing exploit details or exposed secrets.
2. Report it privately using GitHub's **Security Advisories** ("Report a vulnerability" under the **Security** tab) or contact the maintainers directly.
3. Include a clear description, reproduction steps, and potential impact. We will acknowledge and remediate verified issues promptly.
