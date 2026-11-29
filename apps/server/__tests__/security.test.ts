import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Hono } from 'hono';
import { SaxesParser } from 'saxes';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  GEMINI_MODELS,
  type TactilePlate,
  appLocaleSchema,
  decodeBase64ToBytes,
  detectImageMagicBytes,
  liveTokenRequestSchema,
  plateSlugSchema,
} from '@fingertip/shared';
import { isJudgeSessionAuthorized } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { ArtifactStore } from '../src/db/artifactStore.js';
import { SqliteStore } from '../src/db/sqlite.js';
import { createBackendCoreRuntime, type BackendCoreRuntime } from '../src/index.js';
import {
  createConcurrencyLimitMiddleware,
  createRateLimitMiddleware,
} from '../src/middleware/rateLimit.js';
import { buildSafeSlug } from '../src/routes/explore.js';
import { sanitizeSvg } from '../src/security/svgSanitizer.js';
import { GeminiTriadService } from '../src/services/gemini.js';
import { GeminiLiveTokenService } from '../src/services/geminiLive.js';
import { GradiumService } from '../src/services/gradium.js';
import { TavilyService } from '../src/services/tavily.js';
import { createExperienceHub } from '../src/ws/experienceHub.js';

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

    // Masks may be referenced from the drawing, but mask content may not reference further masks
    // or clip paths (exponential re-render in the browser)
    const nested = sanitizeSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs>
        <mask id="m1"><rect id="inner" width="10" height="10" fill="#ffffff" mask="url(#m2)" style="clip-path: url(#m2)"/></mask>
        <mask id="m2"><rect width="10" height="10" fill="#ffffff"/></mask>
      </defs><rect id="outer" width="10" height="10" mask="url(#m1)"/></svg>`,
      { diagramId: 'sec02' }
    );
    expect(nested.svg.match(/\s(?:mask|clip-path)="[^"]*"/g)).toEqual([' mask="url(#ft_sec02_m1)"']);

    // A whitespace-padded value is trimmed in linear time (a backtracking regex needs minutes here)
    const startedAt = performance.now();
    const padded = sanitizeSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="pad" width="5" height="5" fill="${' '.repeat(300_000)}#112233 !important"/></svg>`,
      { diagramId: 'sec03' }
    );
    expect(padded.svg).toContain('fill="#112233"');
    expect(performance.now() - startedAt).toBeLessThan(5_000);
  });

  it('2. shared schemas enforce PNG/JPEG/WebP magic bytes, safe slugs, English-only locale, and 2-model Gemini registry', () => {
    expect(Object.keys(GEMINI_MODELS)).toEqual(['NEON', 'LIVE']);
    expect(appLocaleSchema.safeParse('en').success).toBe(true);
    expect(appLocaleSchema.safeParse('de').success).toBe(false);

    // Valid PNG passes magic-byte verification; SVG payload & remote URL are strictly rejected
    const decodedPng = decodeBase64ToBytes(VALID_PNG_DATA_URL);
    expect(decodedPng).not.toBeNull();
    expect(detectImageMagicBytes(decodedPng!)).toBe('image/png');
    const decodedSvg = decodeBase64ToBytes(Buffer.from('<svg onload="alert(1)"/>').toString('base64'));
    expect(decodedSvg ? detectImageMagicBytes(decodedSvg) : null).toBeNull();
    expect(decodeBase64ToBytes('https://evil.example/image.png')).toBeNull();

    // Path traversal slugs rejected
    expect(plateSlugSchema.safeParse('human-heart').success).toBe(true);
    expect(plateSlugSchema.safeParse('../etc/passwd').success).toBe(false);

    // Bounded resumptionHandle on live token requests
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

  it('4. publish requires a judge session, never rewrites a public plate in place, and the login body is capped', async () => {
    const envInput: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      DB_PATH: ':memory:',
      APP_ORIGIN: 'https://fingertip.app',
      JUDGE_PASSCODE: 'berlin-sec-2026',
    };
    const rt = createBackendCoreRuntime({
      config: loadConfig(envInput),
      hydrateSeedPlates: false,
      geminiService: new GeminiTriadService({ apiKey: '' }),
      geminiLiveService: new GeminiLiveTokenService({ apiKey: '' }),
      tavilyService: new TavilyService({ apiKey: '' }),
      gradiumService: new GradiumService({ apiKey: '' }),
    });
    activeRuntimes.push(rt);

    const plate: TactilePlate = {
      id: 'pl_0123456789abcdef',
      slug: 'owner-plate-pl012345',
      title: 'Owner title',
      prompt: 'a lighthouse',
      kind: 'drawing',
      category: 'objects',
      language: 'en',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>',
      viewBox: { x: 0, y: 0, width: 10, height: 10 },
      photoUrl: null,
      livingAid: {
        mode: 'static',
        flowPaths: [],
        strings: [],
        chartLut: [],
        comparisonMarkers: [],
        regions: [],
        overviewSummary: 'A lighthouse.',
      },
      citations: [],
      isPublic: false,
      isSeeded: false,
      generationMs: 1,
      createdAt: new Date().toISOString(),
    };
    rt.artifactStore.savePlate(plate);

    const publish = (body: Record<string, unknown>, cookie?: string): Promise<Response> =>
      Promise.resolve(
        rt.app.request('https://fingertip.app/api/artifacts/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
          body: JSON.stringify(body),
        })
      );

    // Anonymous callers cannot flip visibility or rename a plate
    const anon = await publish({ plateId: plate.id, title: 'Defaced', isPublic: true });
    expect(anon.status).toBe(401);
    expect(rt.artifactStore.getPlateById(plate.id)).toMatchObject({
      title: 'Owner title',
      isPublic: false,
    });

    const unlock = await rt.app.request('https://fingertip.app/api/auth/judge-unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'berlin-sec-2026' }),
    });
    const cookie = (unlock.headers.get('set-cookie') ?? '').split(';').at(0) ?? '';

    // First publish of a private plate updates it in place
    const first = await publish({ plateId: plate.id, isPublic: true }, cookie);
    expect(first.status).toBe(200);
    expect(((await first.json()) as { id: string }).id).toBe(plate.id);

    // Once public, a rename or unpublish by slug or id lands on a copy and leaves the original intact
    const rename = await publish({ plateId: plate.slug, title: 'Defaced', isPublic: false }, cookie);
    expect(rename.status).toBe(200);
    const renamed = (await rename.json()) as { id: string; slug: string };
    expect(renamed.id).not.toBe(plate.id);
    // The private copy's slug is an address too, so it carries the full 64-bit random suffix
    expect(renamed.slug).toMatch(/-[0-9a-f]{16}$/);
    expect(rt.artifactStore.getPlateById(plate.id)).toMatchObject({
      title: 'Owner title',
      isPublic: true,
    });

    // Oversized unauthenticated login bodies are refused before being parsed
    const oversized = await rt.app.request('https://fingertip.app/api/auth/judge-unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'x', pad: 'p'.repeat(8 * 1024) }),
    });
    expect(oversized.status).toBe(413);
  });

  it('5. rate limiter buckets an IPv6 /64 as one client while keeping other prefixes separate', async () => {
    const app = new Hono();
    app.use('*', createRateLimitMiddleware({ windowMs: 60_000, maxRequests: 2, trustedProxyCidrs: [] }));
    app.get('/', (c) => c.text('ok'));
    const from = async (remoteAddress: string): Promise<number> =>
      (await app.request('http://localhost/', {}, { incoming: { socket: { remoteAddress } } })).status;

    expect(await from('2001:db8:aa:1::1')).toBe(200);
    expect(await from('2001:db8:aa:1::2')).toBe(200);
    expect(await from('2001:db8:aa:1:ffff::3')).toBe(429);
    expect(await from('2001:db8:aa:2::1')).toBe(200);
  });

  it('6. stage sockets that never authenticate cannot lock the real stage host out', async () => {
    const stageHostSecret = randomUUID();
    const hub = createExperienceHub({
      stageHostSecret,
      allowedOrigins: ['https://fingertip.app'],
      maxStageSockets: 2,
    });
    const server = createServer();
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `ws://127.0.0.1:${String((server.address() as AddressInfo).port)}/ws/stage`;
    const connect = (): WebSocket => new WebSocket(url, { origin: 'https://fingertip.app' });
    const opened = (ws: WebSocket): Promise<void> =>
      new Promise((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });

    try {
      // Fill every slot with sockets that stay silent
      const squatters = [connect(), connect()];
      await Promise.all(squatters.map(opened));

      const host = connect();
      const reply = new Promise<string>((resolve, reject) => {
        host.once('message', (data) => resolve(String(data)));
        host.once('error', reject);
      });
      await opened(host);
      host.send(JSON.stringify({ type: 'auth', token: stageHostSecret }));
      expect(JSON.parse(await reply)).toMatchObject({ type: 'auth_ok' });

      // Authenticated hosts are never evicted: with both slots authenticated the hub refuses
      const second = connect();
      const secondReply = new Promise<string>((resolve, reject) => {
        second.once('message', (data) => resolve(String(data)));
        second.once('error', reject);
      });
      await opened(second);
      second.send(JSON.stringify({ type: 'auth', token: stageHostSecret }));
      expect(JSON.parse(await secondReply)).toMatchObject({ type: 'auth_ok' });
      await expect(opened(connect())).rejects.toThrow(/503/);
      expect(hub.getStats().authenticatedStageCount).toBe(2);

      // An upgrade to any other path is answered and closed instead of being left open forever
      const unknownPath = new WebSocket(url.replace('/ws/stage', '/ws/unknown'), {
        origin: 'https://fingertip.app',
      });
      await expect(opened(unknownPath)).rejects.toThrow(/404/);
    } finally {
      await hub.closeAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('7. judge cookies expire server-side, cannot have their deadline extended, and are Secure off loopback', async () => {
    const passcode = 'berlin-sec-2026';
    const rt = createBackendCoreRuntime({
      // Deliberately not production: a public host must still get a Secure cookie.
      config: loadConfig({ NODE_ENV: 'development', DB_PATH: ':memory:', JUDGE_PASSCODE: passcode }),
      hydrateSeedPlates: false,
      geminiService: new GeminiTriadService({ apiKey: '' }),
      geminiLiveService: new GeminiLiveTokenService({ apiKey: '' }),
      tavilyService: new TavilyService({ apiKey: '' }),
      gradiumService: new GradiumService({ apiKey: '' }),
    });
    activeRuntimes.push(rt);

    const unlock = async (url: string): Promise<string> => {
      const res = await rt.app.request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      expect(res.status).toBe(200);
      return res.headers.get('set-cookie') ?? '';
    };

    const publicSetCookie = await unlock('https://demo.example/api/auth/judge-unlock');
    expect(publicSetCookie).toContain('; Secure');
    expect(await unlock('http://localhost:3000/api/auth/judge-unlock')).not.toContain('Secure');

    const cookie = publicSetCookie.split(';').at(0) ?? '';
    const twelveHoursMs = 12 * 60 * 60 * 1000;
    expect(isJudgeSessionAuthorized(cookie, passcode)).toBe(true);
    expect(isJudgeSessionAuthorized(cookie, passcode, Date.now() + twelveHoursMs - 60_000)).toBe(true);
    expect(isJudgeSessionAuthorized(cookie, passcode, Date.now() + twelveHoursMs + 60_000)).toBe(false);

    // Pushing the embedded deadline out without the signing key must not buy more time
    const [prefix, expiry, signature] = cookie.split('.');
    const extended = `${prefix ?? ''}.${String(Number(expiry) + 86_400)}.${signature ?? ''}`;
    expect(isJudgeSessionAuthorized(extended, passcode)).toBe(false);
  });

  it('8. unlisted storage is capped, published plates survive it, and oversized PNG canvases are refused', () => {
    const sqlite = new SqliteStore({ dbPath: ':memory:' });
    try {
      const store = new ArtifactStore(sqlite, {
        maxUnlistedPlates: 2,
        maxUnlistedPhotos: 1,
        orphanPhotoGraceMs: 0,
      });

      // Minimal PNG header: signature, IHDR length and type, width, height, then one distinct byte
      const png = (width: number, height: number, salt: number): Uint8Array => {
        const bytes = new Uint8Array(25);
        bytes.set(VALID_PNG_BYTES);
        new DataView(bytes.buffer).setUint32(16, width);
        new DataView(bytes.buffer).setUint32(20, height);
        bytes[24] = salt;
        return bytes;
      };
      const save = (n: number, isPublic: boolean): string => {
        const id = `pl_${String(n).padStart(16, '0')}`;
        const photo = store.savePhotoBytes(png(64, 64, n));
        store.savePlate(
          {
            id,
            slug: `retention-plate-${String(n)}`,
            title: `Plate ${String(n)}`,
            prompt: 'a lighthouse',
            kind: 'drawing',
            category: 'objects',
            language: 'en',
            svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>',
            viewBox: { x: 0, y: 0, width: 10, height: 10 },
            photoUrl: photo.photoUrl,
            livingAid: {
              mode: 'static',
              flowPaths: [],
              strings: [],
              chartLut: [],
              comparisonMarkers: [],
              regions: [],
              overviewSummary: 'A lighthouse.',
            },
            citations: [],
            isPublic,
            isSeeded: false,
            generationMs: 1,
            createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
          },
          { photoSha256: photo.sha256 }
        );
        return id;
      };

      const published = save(1, true);
      const [oldest, middle, newest] = [save(2, false), save(3, false), save(4, false)];

      // Only the two newest unlisted plates remain, and only the newest keeps its photo
      expect(store.getPlateById(oldest)).toBeNull();
      expect(store.getPlateById(middle)).toMatchObject({ photoUrl: null });
      expect(store.readPhotoByPlateIdOrSlug(middle)).toBeNull();
      expect(store.readPhotoByPlateIdOrSlug(newest)).not.toBeNull();

      // Published plates and their photos are outside the cap
      expect(store.getPlateById(published)).toMatchObject({ isPublic: true });
      expect(store.readPhotoByPlateIdOrSlug(published)).not.toBeNull();

      // Evicted photo bytes are really gone, not just unlinked
      const photoCount = sqlite.db.prepare('SELECT COUNT(*) AS n FROM photos').get() as { n: number };
      expect(photoCount.n).toBe(2);

      // A small file declaring a huge canvas, or no readable header, never reaches storage
      expect(() => store.savePhotoBytes(png(100_000, 100_000, 9))).toThrow();
      expect(() => store.savePhotoBytes(VALID_PNG_BYTES)).toThrow();
    } finally {
      sqlite.checkpointAndClose();
    }
  });

  it('9. concurrency cap sheds load while saturated and frees the slot afterwards', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = new Hono();
    app.use('*', createConcurrencyLimitMiddleware({ maxConcurrent: 1 }));
    app.get('/', async (c) => {
      await gate;
      return c.text('ok');
    });

    const first = app.request('http://localhost/');
    const shed = await app.request('http://localhost/');
    expect(shed.status).toBe(503);
    expect(shed.headers.get('retry-after')).not.toBeNull();

    release();
    expect((await first).status).toBe(200);
    expect((await app.request('http://localhost/')).status).toBe(200);
  });

  it('10. repeated wrong stage credentials lock that client out without affecting other clients', async () => {
    const stageHostSecret = randomUUID();
    const hub = createExperienceHub({
      stageHostSecret,
      allowedOrigins: ['https://fingertip.app'],
      maxStageAuthFailures: 2,
      resolveClientSubject: (req) => String(req.headers['x-test-client'] ?? 'unknown'),
    });
    const server = createServer();
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `ws://127.0.0.1:${String((server.address() as AddressInfo).port)}/ws/stage`;

    // Resolves with the first server frame type, or rejects when the upgrade itself is refused
    const attempt = (client: string, token: string): Promise<string> =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(url, {
          origin: 'https://fingertip.app',
          headers: { 'x-test-client': client },
        });
        ws.once('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
        ws.once('message', (data) => {
          resolve((JSON.parse(String(data)) as { type: string }).type);
          ws.close();
        });
        ws.once('error', reject);
      });

    try {
      expect(await attempt('guesser', 'wrong-1')).toBe('auth_error');
      expect(await attempt('guesser', 'wrong-2')).toBe('auth_error');

      // Out of guesses: the upgrade is refused before any credential is evaluated, even a correct one
      await expect(attempt('guesser', stageHostSecret)).rejects.toThrow(/429/);

      // The real host on another address is unaffected
      expect(await attempt('host', stageHostSecret)).toBe('auth_ok');
    } finally {
      await hub.closeAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('11. generated plate slugs carry the full id randomness even behind a long title', () => {
    const id = 'pl_0123456789abcdef';
    for (const title of ['A lighthouse', 'x'.repeat(200), '!!!']) {
      const slug = buildSafeSlug(title, id);
      expect(slug.endsWith('pl0123456789abcdef')).toBe(true);
      expect(plateSlugSchema.safeParse(slug).success).toBe(true);
    }
  });

  it('12. production refuses to start with a guessable judge passcode', () => {
    const load = (nodeEnv: string, passcode: string) => () =>
      loadConfig({ NODE_ENV: nodeEnv, DB_PATH: ':memory:', JUDGE_PASSCODE: passcode });

    expect(load('production', '123456')).toThrow(/JUDGE_PASSCODE/);
    expect(load('production', 'a'.repeat(12))()).toMatchObject({ judgePasscode: 'a'.repeat(12) });
    // Local development may use a throwaway passcode
    expect(load('development', '123456')()).toMatchObject({ judgePasscode: '123456' });
  });
});
