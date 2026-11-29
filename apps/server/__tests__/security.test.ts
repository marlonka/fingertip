import { randomUUID } from 'node:crypto';
import { SaxesParser } from 'saxes';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GEMINI_MODELS,
  appLocaleSchema,
  imageBase64InputSchema,
  lensAnalyzeRequestSchema,
  liveTokenRequestSchema,
  plateSlugSchema,
} from '@fingertip/shared';
import { loadConfig } from '../src/config.js';
import { createBackendCoreRuntime, type BackendCoreRuntime } from '../src/index.js';
import { sanitizeSvg } from '../src/security/svgSanitizer.js';
import { GeminiTriadService } from '../src/services/gemini.js';
import { GeminiLiveTokenService } from '../src/services/geminiLive.js';
import { GradiumService } from '../src/services/gradium.js';
import { TavilyService } from '../src/services/tavily.js';

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(VALID_PNG_BYTES).toString('base64')}`;

const activeRuntimes: BackendCoreRuntime[] = [];

afterEach(async () => {
  while (activeRuntimes.length > 0) {
    const rt = activeRuntimes.pop();
    if (rt) {
      await rt.experienceHub.closeAll();
      rt.closeResources();
    }
  }
});

describe('Security boundaries (SVG sanitizer, shared contracts, HTTP headers & auth)', () => {
  it('1. saxes SVG sanitizer strips XSS/XXE/SMIL/CSS/remote URIs, enforces limits, and passes valid Espresso SVGs', () => {
    const hostileSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" onload="alert(1)">
  <style>@import url("https://evil.example/leak.css"); rect { fill: #111111; }</style>
  <script>alert("xss")</script>
  <foreignObject width="100" height="100"><div>bad</div></foreignObject>
  <a href="javascript:alert(1)"><rect id="badLink" x="1" y="1" width="10" height="10"/></a>
  <image href="https://evil.example/p.png" width="10" height="10"/>
  <use href="#wall"/>
  <rect id="wall" x="20" y="20" width="360" height="360" style="stroke: #000000; background: url(javascript:alert(1));" onclick="evil()"/>
  <animate attributeName="x" from="0" to="100" dur="1s"/>
</svg>`;

    const result = sanitizeSvg(hostileSvg, { diagramId: 'sec01' });
    expect(result.svg).toContain('id="ft_sec01_wall"');
    expect(result.svg).not.toMatch(/<(?:script|foreignObject|style|a|image|use|animate)\b/i);
    expect(result.svg).not.toMatch(/\son[a-z]+=/i);
    expect(result.svg).not.toMatch(/\sstyle=/i);
    expect(result.svg).not.toContain('javascript:');
    expect(result.svg).not.toContain('evil.example');

    // Output must re-parse cleanly with zero XML errors
    const errors: Error[] = [];
    const parser = new SaxesParser({ xmlns: false });
    parser.on('error', (err) => errors.push(err));
    parser.write(result.svg).close();
    expect(errors).toEqual([]);

    // XXE DOCTYPE and deep nesting bomb must throw
    expect(() =>
      sanitizeSvg('<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg/>')
    ).toThrow();
    expect(() =>
      sanitizeSvg(`<svg viewBox="0 0 10 10">${'<g>'.repeat(40)}<rect/>${'</g>'.repeat(40)}</svg>`)
    ).toThrow();
  });

  it('2. shared schemas enforce PNG/JPEG/WebP magic bytes, safe slugs, English-only locale, and 2-model Gemini registry', () => {
    expect(Object.keys(GEMINI_MODELS)).toEqual(['NEON', 'LIVE']);
    expect(appLocaleSchema.safeParse('en').success).toBe(true);
    expect(appLocaleSchema.safeParse('de').success).toBe(false);

    // Valid PNG passes; SVG upload & remote URL are strictly rejected
    expect(imageBase64InputSchema.safeParse(VALID_PNG_DATA_URL).success).toBe(true);
    expect(
      imageBase64InputSchema.safeParse(
        `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`
      ).success
    ).toBe(false);
    expect(imageBase64InputSchema.safeParse('https://evil.example/image.png').success).toBe(false);

    // Path traversal slugs rejected
    expect(plateSlugSchema.safeParse('human-heart').success).toBe(true);
    expect(plateSlugSchema.safeParse('../etc/passwd').success).toBe(false);

    // Default floorplan mode & bounded resumptionHandle
    const parsedLens = lensAnalyzeRequestSchema.parse({ imageBase64: VALID_PNG_DATA_URL });
    expect(parsedLens.mode).toBe('floorplan');
    expect(liveTokenRequestSchema.safeParse({ resumptionHandle: 'h'.repeat(513) }).success).toBe(
      false
    );
  });

  it('3. HTTP layer enforces production CSP (incl. Gemini Live WSS), CORS allowlist, judge auth cookies, and rate limiting', async () => {
    const envInput: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      DB_PATH: ':memory:',
      APP_ORIGIN: 'https://fingertip.app',
      JUDGE_PASSCODE: 'berlin-sec-2026',
    };
    envInput['STAGE_HOST_SECRET'] = randomUUID();
    const config = loadConfig(envInput);
    const rt = createBackendCoreRuntime({
      config,
      hydrateSeedPlates: false,
      geminiService: new GeminiTriadService({ apiKey: '' }),
      geminiLiveService: new GeminiLiveTokenService({ apiKey: '' }),
      tavilyService: new TavilyService({ apiKey: '' }),
      gradiumService: new GradiumService({ apiKey: '' }),
    });
    activeRuntimes.push(rt);

    const health = await rt.app.request('https://fingertip.app/healthz', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(health.status).toBe(200);
    const csp = health.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain('wss://generativelanguage.googleapis.com');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    expect(health.headers.get('access-control-allow-origin')).toBeNull();

    // Judge unlock rejects wrong passcode and issues HttpOnly; SameSite=Strict; Secure cookie on match
    const badAuth = await rt.app.request('https://fingertip.app/api/auth/judge-unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'wrong' }),
    });
    expect(badAuth.status).toBe(401);

    const okAuth = await rt.app.request('https://fingertip.app/api/auth/judge-unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'berlin-sec-2026' }),
    });
    expect(okAuth.status).toBe(200);
    const setCookie = okAuth.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Secure');

    // Rate limiter trips 429 on /api/auth/judge-unlock after 15 attempts/min
    let hit429 = false;
    for (let i = 0; i < 16; i += 1) {
      const res = await rt.app.request('https://fingertip.app/api/auth/judge-unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: 'wrong' }),
      });
      if (res.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);
  });
});
