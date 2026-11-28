import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  type ExploreSseEvent,
  type LensAnalyzeResponse,
  type PlateSummary,
  type ProblemDetails,
  type StageServerMessage,
  type TactilePlate,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import { loadConfig } from '../src/config.js';
import { createBackendCoreRuntime, type BackendCoreRuntime } from '../src/index.js';
import { unprocessableEntityError } from '../src/lib/errors.js';
import type {
  EspressoGenerateInput,
  EspressoGenerateOutput,
  EspressoService,
} from '../src/services/espresso.js';
import { GeminiTriadService } from '../src/services/gemini.js';
import { GradiumService } from '../src/services/gradium.js';
import { TavilyService } from '../src/services/tavily.js';
import type { UpgradeCapableHttpServer } from '../src/ws/experienceHub.js';

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(VALID_PNG_BYTES).toString('base64')}`;

const SAMPLE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">',
  '  <circle id="core_ring" cx="100" cy="100" r="64" fill="#EFF0ED" stroke="#000000" stroke-width="4" />',
  '  <text id="core_lbl" x="76" y="106" font-size="18" fill="#000000">Core</text>',
  '</svg>',
].join('\n');

const activeRuntimes: BackendCoreRuntime[] = [];
const tempDirs: string[] = [];

function createTempPhotosDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ft-routes-test-'));
  tempDirs.push(dir);
  return dir;
}

function createStubEspressoService(
  handler: (input: EspressoGenerateInput) => Promise<EspressoGenerateOutput>
): EspressoService {
  return {
    isConfigured: true,
    queueDepth: 0,
    lastKeyHealthStatus: 'ok',
    generate: handler,
  } as unknown as EspressoService;
}

function createStubGradiumService(): GradiumService {
  const fetchStub: typeof fetch = async () =>
    new Response(JSON.stringify({ token: 'gr_test_ephemeral_token', expires_in: 120 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  return new GradiumService({ apiKey: randomUUID(), fetchImpl: fetchStub });
}

function createTestRuntime(overrides: {
  judgePasscode?: string;
  stageCredential?: string;
  espressoHandler?: (input: EspressoGenerateInput) => Promise<EspressoGenerateOutput>;
} = {}): BackendCoreRuntime {
  const photosDir = createTempPhotosDir();
  const envInput: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    DB_PATH: ':memory:',
    PHOTOS_DIR: photosDir,
    APP_ORIGIN: 'https://fingertip.app',
  };
  envInput['STAGE_HOST_SECRET'] = overrides.stageCredential ?? randomUUID();
  if (overrides.judgePasscode) {
    envInput['JUDGE_PASSCODE'] = overrides.judgePasscode;
  }
  const config = loadConfig(envInput);

  const espressoService = createStubEspressoService(
    overrides.espressoHandler ??
      (async (input) => ({
        rawSvg: SAMPLE_SVG,
        photoBytes: null,
        model: 'espresso',
        durationMs: 12,
        hasReferenceImage: Boolean(input.referenceImage),
      }))
  );

  const runtime = createBackendCoreRuntime({
    config,
    seedPlatesDir: null,
    espressoService,
    geminiService: new GeminiTriadService({ apiKey: '' }),
    tavilyService: new TavilyService({ apiKey: '' }),
    gradiumService: createStubGradiumService(),
  });
  activeRuntimes.push(runtime);
  return runtime;
}

function parseSseEvents(rawBody: string): ExploreSseEvent[] {
  const events: ExploreSseEvent[] = [];
  for (const block of rawBody.split(/\r?\n\r?\n/)) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) {
      continue;
    }
    const payload = dataLines.join('\n').trim();
    if (payload.length > 0) {
      events.push(JSON.parse(payload) as ExploreSseEvent);
    }
  }
  return events;
}

function waitForJsonMessage<T>(
  ws: WebSocket,
  predicate: (msg: T) => boolean,
  timeoutMs = 2_000
): Promise<T> {
  return new Promise<T>((resolveMsg, rejectMsg) => {
    const timer = setTimeout(() => {
      cleanup();
      rejectMsg(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData): void => {
      const text = typeof raw === 'string' ? raw : Buffer.from(raw as Buffer).toString('utf8');
      const parsed = JSON.parse(text) as T;
      if (predicate(parsed)) {
        cleanup();
        resolveMsg(parsed);
      }
    };
    const onClose = (code: number): void => {
      cleanup();
      rejectMsg(new Error(`WebSocket closed early with code ${String(code)}`));
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      ws.off('message', onMessage);
      ws.off('close', onClose);
    };

    ws.on('message', onMessage);
    ws.on('close', onClose);
  });
}

afterEach(async () => {
  while (activeRuntimes.length > 0) {
    const rt = activeRuntimes.pop();
    if (rt) {
      await rt.experienceHub.closeAll();
      rt.closeResources();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('server routes, security headers, auth, SSR OG, and WebSocket hub', () => {
  it('enforces strict CSP, security headers, and strict CORS allowlist (allows https://localhost, rejects evil origin)', async () => {
    const { app } = createTestRuntime();

    const allowedRes = await app.request('http://localhost/api/commons', {
      method: 'GET',
      headers: { Origin: 'https://localhost' },
    });
    expect(allowedRes.status).toBe(200);

    const csp = allowedRes.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(allowedRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(allowedRes.headers.get('x-frame-options')).toBe('DENY');
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe('https://localhost');
    expect(allowedRes.headers.get('access-control-allow-credentials')).toBe('true');

    const evilRes = await app.request('http://localhost/api/commons', {
      method: 'GET',
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilRes.status).toBe(200);
    const evilAcao = evilRes.headers.get('access-control-allow-origin');
    expect(evilAcao).not.toBe('https://evil.example');
    expect(evilAcao).not.toBe('*');
  });

  it('enforces Venue-NAT per-IP rate limiting with 429, Retry-After, and RFC 9457 problem+json without blocking other IPs', async () => {
    const { app } = createTestRuntime();

    // billablePostLimiter allows 20 POST/min per Fly-Client-IP on /api/voice/*; request #21 must return 429
    let twentyFirstRes: Response | null = null;
    for (let i = 1; i <= 21; i += 1) {
      const res = await app.request('http://localhost/api/voice/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Fly-Client-IP': '203.0.113.42',
        },
        body: JSON.stringify({ channel: 'tts', language: 'en' }),
      });
      if (i <= 20) {
        expect(res.status).toBe(200);
      } else {
        twentyFirstRes = res;
      }
    }

    expect(twentyFirstRes).not.toBeNull();
    expect(twentyFirstRes!.status).toBe(429);
    expect(twentyFirstRes!.headers.get('content-type')).toContain('application/problem+json');
    const retryAfter = Number(twentyFirstRes!.headers.get('retry-after'));
    expect(Number.isInteger(retryAfter) && retryAfter >= 1).toBe(true);

    const problem = (await twentyFirstRes!.json()) as ProblemDetails;
    expect(problem.status).toBe(429);
    expect(problem.code).toBe('rate_limit_exceeded');
    expect(problem.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // Distinct client IP remains unthrottled
    const otherIpRes = await app.request('http://localhost/api/voice/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Fly-Client-IP': '203.0.113.99',
      },
      body: JSON.stringify({ channel: 'tts', language: 'en' }),
    });
    expect(otherIpRes.status).toBe(200);
  });

  it('gates /api/voice/token behind constant-time Judge Unlock HttpOnly SameSite=Strict cookie', async () => {
    const { app } = createTestRuntime({ judgePasscode: 'berlin-judge-2026' });

    // Without cookie -> 401
    const unauthRes = await app.request('http://localhost/api/voice/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'tts', language: 'de' }),
    });
    expect(unauthRes.status).toBe(401);
    const unauthProblem = (await unauthRes.json()) as ProblemDetails;
    expect(unauthProblem.code).toBe('judge_unlock_required');

    // Wrong passcode -> 401
    const wrongRes = await app.request('http://localhost/api/auth/judge-unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'not-the-code' }),
    });
    expect(wrongRes.status).toBe(401);

    // Correct passcode -> 200 + HttpOnly; SameSite=Strict cookie
    const unlockRes = await app.request('http://localhost/api/auth/judge-unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'berlin-judge-2026' }),
    });
    expect(unlockRes.status).toBe(200);
    const setCookie = unlockRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('ft_judge=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');

    const cookiePair = setCookie.split(';').at(0) ?? '';

    // With valid cookie -> 200 + Cache-Control: no-store
    const tokenRes = await app.request('http://localhost/api/voice/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({ channel: 'tts', language: 'de' }),
    });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get('cache-control')).toBe('no-store');
    const tokenBody = (await tokenRes.json()) as VoiceTokenResponse;
    expect(tokenBody.token).toBe('gr_test_ephemeral_token');
    expect(tokenBody.wsUrl).toBe('wss://api.gradium.ai/api/speech/tts');
  });

  it('sets proxy-safe SSE headers on /api/explore and auto-rephrases once on Espresso 422 unsupported_request', async () => {
    const observedPrompts: string[] = [];
    const { app } = createTestRuntime({
      espressoHandler: async (input) => {
        observedPrompts.push(input.prompt ?? '');
        if (observedPrompts.length === 1) {
          throw unprocessableEntityError('Words name nothing concrete to draw.', 'unsupported_request');
        }
        return {
          rawSvg: SAMPLE_SVG,
          photoBytes: null,
          model: 'espresso',
          durationMs: 18,
          hasReferenceImage: false,
        };
      },
    });

    const res = await app.request('http://localhost/api/explore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'abstract feeling of photosynthesis',
        language: 'en',
        appLocale: 'en',
        labels: true,
        photo: false,
        includeLiveWeb: false,
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    expect(res.headers.get('x-accel-buffering')).toBe('no');

    const rawStream = await res.text();
    const events = parseSseEvents(rawStream);

    expect(observedPrompts).toHaveLength(2);
    expect(observedPrompts.at(1)).not.toBe(observedPrompts.at(0));

    const plateEvent = events.find((e) => e.type === 'plate_ready');
    expect(plateEvent).toBeDefined();
    if (plateEvent && plateEvent.type === 'plate_ready') {
      expect(plateEvent.plate.svg).toContain('id="ft_');
    }
    expect(events.some((e) => e.type === 'done')).toBe(true);
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });

  it('rejects disguised SVG and remote URLs on /api/lens/analyze and enforces reference-image vs text-only routing on /api/lens/upgrade', async () => {
    const recordedCalls: EspressoGenerateInput[] = [];
    const { app } = createTestRuntime({
      espressoHandler: async (input) => {
        recordedCalls.push(input);
        return {
          rawSvg: SAMPLE_SVG,
          photoBytes: null,
          model: 'espresso',
          durationMs: 10,
          hasReferenceImage: Boolean(input.referenceImage),
        };
      },
    });

    const disguisedSvg = `data:image/png;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8').toString('base64')}`;
    const svgRes = await app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: disguisedSvg, language: 'en', appLocale: 'en' }),
    });
    expect(svgRes.status).toBe(400);

    const urlRes = await app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: 'https://evil.example/mug.png',
        language: 'en',
        appLocale: 'en',
      }),
    });
    expect(urlRes.status).toBe(400);

    const okRes = await app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: VALID_PNG_DATA_URL,
        prompt: 'ceramic mug',
        language: 'en',
        appLocale: 'en',
      }),
    });
    expect(okRes.status).toBe(200);
    const analyzed = (await okRes.json()) as LensAnalyzeResponse;
    expect(analyzed.captureId.startsWith('cap_')).toBe(true);

    // Lane 3a: espresso_ref MUST forward validated referenceImage bytes
    const refUpgrade = await app.request('http://localhost/api/lens/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        captureId: analyzed.captureId,
        mode: 'espresso_ref',
        caption: 'ceramic coffee mug',
        language: 'en',
        appLocale: 'en',
        labels: true,
        photo: true,
      }),
    });
    expect(refUpgrade.status).toBe(200);
    const refCall = recordedCalls.at(0);
    expect(refCall?.referenceImage).toBeDefined();
    expect(refCall?.referenceImage?.mimeType).toBe('image/png');
    expect(Array.from(refCall?.referenceImage?.bytes ?? [])).toEqual(Array.from(VALID_PNG_BYTES));

    // Lane 3b: espresso_diagram MUST send text-only (referenceImage undefined)
    const diagramUpgrade = await app.request('http://localhost/api/lens/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        captureId: analyzed.captureId,
        mode: 'espresso_diagram',
        caption: 'labelled plant cell diagram',
        language: 'en',
        appLocale: 'en',
        labels: true,
        photo: true,
      }),
    });
    expect(diagramUpgrade.status).toBe(200);
    const diagramCall = recordedCalls.at(1);
    expect(diagramCall?.referenceImage).toBeUndefined();
  });

  it('HTML-escapes senderName/dedication on /feel/:id SSR OG tags and enforces the anti-spoiler invariant', async () => {
    const runtime = createTestRuntime();
    const plate: TactilePlate = {
      id: 'plate-secret-sub',
      slug: 'secret-sub-card',
      title: 'Classified Yellow Submarine Cutaway',
      titleDe: 'Geheimes Gelbes U-Boot',
      prompt: 'draw a detailed cutaway of a yellow submarine with periscope',
      kind: 'drawing',
      category: 'postcard',
      language: 'en',
      svg: SAMPLE_SVG,
      viewBox: { x: 0, y: 0, width: 200, height: 200 },
      photoUrl: null,
      livingAid: {
        mode: 'static',
        flowPaths: [],
        strings: [],
        chartLut: [],
        comparisonMarkers: [],
        regions: [],
        overviewSummary: 'Cutaway submarine hull with periscope.',
      },
      citations: [],
      dedication: {
        senderName: '<script>alert(1)</script>',
        text: 'Trace this "<img src=x onerror=alert(2)>" carefully.',
        language: 'en',
      },
      isPublic: true,
      isSeeded: false,
      generationMs: 0,
      createdAt: '2026-11-28T12:00:00.000Z',
    };
    runtime.artifactStore.savePlate(plate);

    const res = await runtime.app.request('http://localhost/feel/secret-sub-card', { method: 'GET' });
    expect(res.status).toBe(200);
    const html = await res.text();

    // XSS payload must be strictly HTML-escaped
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x onerror=alert(2)>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');

    // Anti-spoiler invariant: plate title, prompt, and summary never leak into OG metadata
    expect(html).not.toContain('Classified Yellow Submarine Cutaway');
    expect(html).not.toContain('yellow submarine');
    expect(html).not.toContain('periscope');
  });

  it('enforces ExperienceHub WS stage query-token ban, 4001 wrong-auth close, valid auth_ok, and <= 12Hz audience touch throttle', async () => {
    const stageCredential = randomUUID();
    const runtime = createTestRuntime({ stageCredential });

    const httpServer: HttpServer = createServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    runtime.experienceHub.attach(httpServer as unknown as UpgradeCapableHttpServer);

    await new Promise<void>((resolveListen) => {
      httpServer.listen(0, '127.0.0.1', () => resolveListen());
    });

    const { port } = httpServer.address() as AddressInfo;
    const baseWs = `ws://127.0.0.1:${String(port)}`;
    const socketsToClose: WebSocket[] = [];

    try {
      // 1. Rejects /ws/stage?token=... query-string credentials with HTTP 400
      const queryRejectStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
        const ws = new WebSocket(`${baseWs}/ws/stage?token=${stageCredential}`, {
          headers: { Origin: 'https://localhost' },
        });
        socketsToClose.push(ws);
        ws.once('unexpected-response', (_req, res) => {
          resolveStatus(res.statusCode ?? 0);
          res.resume();
        });
        ws.once('open', () => rejectStatus(new Error('Expected query-token stage upgrade to fail')));
        ws.once('error', () => {
          // Handled via unexpected-response
        });
      });
      expect(queryRejectStatus).toBe(400);

      // 2. Rejects wrong first-frame auth with close code 4001
      const wrongAuthCloseCode = await new Promise<number>((resolveCode, rejectCode) => {
        const ws = new WebSocket(`${baseWs}/ws/stage`, {
          headers: { Origin: 'https://localhost' },
        });
        socketsToClose.push(ws);
        ws.once('open', () => {
          ws.send(JSON.stringify({ type: 'auth', token: randomUUID() }));
        });
        ws.once('close', (code) => resolveCode(code));
        ws.once('error', rejectCode);
      });
      expect(wrongAuthCloseCode).toBe(4001);

      // 3. Accepts valid first-frame auth with auth_ok
      const stageWs = new WebSocket(`${baseWs}/ws/stage`, {
        headers: { Origin: 'https://localhost' },
      });
      socketsToClose.push(stageWs);
      const authOkPromise = waitForJsonMessage<StageServerMessage>(
        stageWs,
        (msg) => msg.type === 'auth_ok'
      );
      await new Promise<void>((resolveOpen, rejectOpen) => {
        stageWs.once('open', () => resolveOpen());
        stageWs.once('error', rejectOpen);
      });
      stageWs.send(JSON.stringify({ type: 'auth', token: stageCredential }));
      const authOk = await authOkPromise;
      expect(authOk.type).toBe('auth_ok');

      // 4. Audience touch throttle (<= 12Hz / 83ms lockout) + constellation_tick broadcast
      const audienceWs = new WebSocket(`${baseWs}/ws/experience`, {
        headers: { Origin: 'https://localhost' },
      });
      socketsToClose.push(audienceWs);
      const welcomePromise = waitForJsonMessage<{ type: string }>(
        audienceWs,
        (msg) => msg.type === 'welcome'
      );
      await new Promise<void>((resolveOpen, rejectOpen) => {
        audienceWs.once('open', () => resolveOpen());
        audienceWs.once('error', rejectOpen);
      });
      await welcomePromise;

      const firstTickPromise = waitForJsonMessage<StageServerMessage>(
        stageWs,
        (msg) => msg.type === 'constellation_tick' && msg.activeTouchCount === 1
      );

      // Send two touches immediately back-to-back (< 5ms apart): second MUST be dropped by <= 12Hz throttle
      audienceWs.send(
        JSON.stringify({
          type: 'touch',
          x: 0.25,
          y: 0.35,
          active: true,
          regionId: 'aorta',
          velocity: 60,
          hapticKind: 'edge',
        })
      );
      audienceWs.send(
        JSON.stringify({
          type: 'touch',
          x: 0.95,
          y: 0.95,
          active: true,
          regionId: 'dropped-fast-burst',
          velocity: 80,
          hapticKind: 'region',
        })
      );

      const firstTick = await firstTickPromise;
      expect(firstTick.type).toBe('constellation_tick');
      if (firstTick.type === 'constellation_tick') {
        expect(firstTick.hands).toHaveLength(1);
        expect(firstTick.hands.at(0)?.x).toBe(0.25);
        expect(firstTick.hands.at(0)?.y).toBe(0.35);
        expect(firstTick.hands.at(0)?.regionId).toBe('aorta');
      }

      // After > 95ms (> 83ms 12Hz window), next touch is accepted and broadcast
      await new Promise((r) => setTimeout(r, 100));
      const secondTickPromise = waitForJsonMessage<StageServerMessage>(
        stageWs,
        (msg) =>
          msg.type === 'constellation_tick' &&
          msg.hands.some((h) => h.regionId === 'left-ventricle')
      );
      audienceWs.send(
        JSON.stringify({
          type: 'touch',
          x: 0.6,
          y: 0.7,
          active: true,
          regionId: 'left-ventricle',
          velocity: 45,
          hapticKind: 'region',
        })
      );
      const secondTick = await secondTickPromise;
      if (secondTick.type === 'constellation_tick') {
        expect(secondTick.hands.at(0)?.x).toBe(0.6);
        expect(secondTick.hands.at(0)?.y).toBe(0.7);
        expect(secondTick.hands.at(0)?.regionId).toBe('left-ventricle');
      }
    } finally {
      for (const ws of socketsToClose) {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.terminate();
        }
      }
      await runtime.experienceHub.closeAll();
      await new Promise<void>((resolveClose) => httpServer.close(() => resolveClose()));
    }
  });

  it('hydrates all 12 pre-baked offline Commons plates from disk with idempotent SVG IDs', async () => {
    const platesDir = resolve(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      '..',
      'web',
      'public',
      'plates'
    );
    const photosDir = createTempPhotosDir();
    const config = loadConfig({
      NODE_ENV: 'test',
      DB_PATH: ':memory:',
      PHOTOS_DIR: photosDir,
      APP_ORIGIN: 'https://fingertip.app',
    });

    const runtime = createBackendCoreRuntime({
      config,
      seedPlatesDir: platesDir,
      geminiService: new GeminiTriadService({ apiKey: '' }),
      tavilyService: new TavilyService({ apiKey: '' }),
      gradiumService: createStubGradiumService(),
    });
    activeRuntimes.push(runtime);

    const listRes = await runtime.app.request('http://localhost/api/commons', { method: 'GET' });
    expect(listRes.status).toBe(200);
    const summaries = (await listRes.json()) as PlateSummary[];
    expect(summaries).toHaveLength(12);

    const heartRes = await runtime.app.request('http://localhost/api/commons/human-heart', {
      method: 'GET',
    });
    expect(heartRes.status).toBe(200);
    const heart = (await heartRes.json()) as TactilePlate;
    expect(heart.livingAid.mode).toBe('cardiac');
    expect(heart.livingAid.flowPaths).toHaveLength(3);
    // Boot re-sanitization must stay idempotent (never double-prefix ft_human-heart_ft_human-heart_)
    expect(heart.svg).toContain('id="ft_human-heart_aorta_arch"');
    expect(heart.svg).not.toContain('ft_human-heart_ft_human-heart_');
  });
});
