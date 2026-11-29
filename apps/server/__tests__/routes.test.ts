import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  type ExploreSseEvent,
  type LensAnalyzeResponse,
  type MapsPrewalkResponse,
  type PlateSummary,
  type ProblemDetails,
  type PublishArtifactResponse,
  type StageServerMessage,
  type TactilePlate,
  type VoiceTokenResponse,
} from '@fingertip/shared';
import { loadConfig } from '../src/config.js';
import { ArtifactStore, MAX_CAPTURES } from '../src/db/artifactStore.js';
import { SqliteStore } from '../src/db/sqlite.js';
import { createBackendCoreRuntime, type BackendCoreRuntime } from '../src/index.js';
import { AppError, unprocessableEntityError } from '../src/lib/errors.js';
import { EspressoQueue } from '../src/lib/espressoQueue.js';
import { SafeHttpClient } from '../src/lib/httpClient.js';
import { resolveClientIp } from '../src/middleware/rateLimit.js';
import {
  EspressoService,
  applyTactileOutlinePromptStyle,
  type EspressoGenerateInput,
  type EspressoGenerateOutput,
} from '../src/services/espresso.js';
import { GeminiTriadService } from '../src/services/gemini.js';
import { GradiumService } from '../src/services/gradium.js';
import { sanitizeSvg } from '../src/security/svgSanitizer.js';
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
  nodeEnv?: 'development' | 'production' | 'test';
  judgePasscode?: string;
  stageCredential?: string;
  hydrateSeedPlates?: boolean;
  geminiService?: GeminiTriadService;
  espressoHandler?: (input: EspressoGenerateInput) => Promise<EspressoGenerateOutput>;
} = {}): BackendCoreRuntime {
  const envInput: NodeJS.ProcessEnv = {
    NODE_ENV: overrides.nodeEnv ?? 'test',
    DB_PATH: ':memory:',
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
    hydrateSeedPlates: overrides.hydrateSeedPlates ?? false,
    espressoService,
    geminiService: overrides.geminiService ?? new GeminiTriadService({ apiKey: '' }),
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

    // Production CSP must derive explicit wss: origins and forbid bare ws:/wss: wildcards
    const prodRuntime = createTestRuntime({ nodeEnv: 'production' });
    const prodRes = await prodRuntime.app.request('http://localhost/api/commons', { method: 'GET' });
    const prodCsp = prodRes.headers.get('content-security-policy') ?? '';
    const connectDirective =
      prodCsp
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('connect-src ')) ?? '';
    const connectTokens = connectDirective.split(/\s+/);
    expect(connectTokens).toContain('wss://api.gradium.ai');
    expect(connectTokens).toContain('wss://fingertip.app');
    expect(connectTokens).not.toContain('ws:');
    expect(connectTokens).not.toContain('wss:');
  });

  it('enforces single-token deduction on POST /api/explore, isolates post-gen from post-voice buckets, and blocks spoofed Fly-Client-IP on Cloud Run', async () => {
    const { app } = createTestRuntime();
    const cloudRunProxyEnv = { incoming: { socket: { remoteAddress: '169.254.1.1' } } };

    // POST /api/explore must deduct exactly 1 token (not 2) from post-gen (20/min/IP),
    // and rotating Fly-Client-IP on Cloud Run (FLY_APP_NAME unset) must NOT bypass the bucket.
    let twentyFirstRes: Response | null = null;
    for (let i = 1; i <= 21; i += 1) {
      const res = await app.request(
        'http://localhost/api/explore',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': '203.0.113.42',
            'Fly-Client-IP': `198.51.100.${String(i)}`,
          },
          body: JSON.stringify({
            prompt: 'I want to feel a cat',
            language: 'en',
            appLocale: 'en',
            includeLiveWeb: false,
          }),
        },
        cloudRunProxyEnv
      );
      if (i === 1) {
        expect(res.headers.get('x-ratelimit-limit')).toBe('20');
        expect(res.headers.get('x-ratelimit-remaining')).toBe('19');
      } else if (i === 2) {
        expect(res.headers.get('x-ratelimit-remaining')).toBe('18');
      }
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

    // Interactive voice tier (90/min/IP) MUST NOT starve when post-gen is exhausted for the same IP
    const voiceSameIpRes = await app.request(
      'http://localhost/api/voice/token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.42',
        },
        body: JSON.stringify({ channel: 'tts', language: 'en' }),
      },
      cloudRunProxyEnv
    );
    expect(voiceSameIpRes.status).toBe(200);
    expect(voiceSameIpRes.headers.get('x-ratelimit-limit')).toBe('90');
    expect(voiceSameIpRes.headers.get('x-ratelimit-remaining')).toBe('89');

    // Distinct client IP remains unthrottled on post-gen
    const otherIpRes = await app.request(
      'http://localhost/api/explore',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.99',
        },
        body: JSON.stringify({
          prompt: 'I want to feel a cat',
          language: 'en',
          appLocale: 'en',
          includeLiveWeb: false,
        }),
      },
      cloudRunProxyEnv
    );
    expect(otherIpRes.status).toBe(200);
    expect(otherIpRes.headers.get('x-ratelimit-remaining')).toBe('19');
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
    // labels: true MUST propagate into compileEspressoPrompt (never emit contradictory "strictly zero text labels")
    expect(refCall?.labels).toBe(true);
    expect(refCall?.prompt?.toLowerCase()).not.toContain('strictly zero text labels');
    expect(refCall?.prompt).not.toMatch(/4 to [78]|2 to 4/i);

    // Lane 3b: espresso_diagram MUST send text-only (referenceImage undefined) and honor labels: true vs false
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
    expect(diagramCall?.labels).toBe(true);
    expect(diagramCall?.prompt?.toLowerCase()).not.toContain('strictly zero text labels');

    const unlabeledUpgrade = await app.request('http://localhost/api/lens/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        captureId: analyzed.captureId,
        mode: 'espresso_diagram',
        caption: 'plant cell diagram',
        language: 'en',
        appLocale: 'en',
        labels: false,
        photo: false,
      }),
    });
    expect(unlabeledUpgrade.status).toBe(200);
    const unlabeledCall = recordedCalls.at(2);
    expect(unlabeledCall?.labels).toBe(false);
    expect(unlabeledCall?.prompt?.toLowerCase()).toContain('strictly zero text labels');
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
    const runtime = createTestRuntime({ hydrateSeedPlates: true });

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
    expect(heart.viewBox).toEqual({ x: -189, y: -332, width: 387, height: 561 });
    expect(heart.photoUrl).toBe('/api/artifacts/plate-human-heart/photo');
    // Boot re-sanitization must stay idempotent (never double-prefix ft_human-heart_ft_human-heart_)
    expect(heart.svg).toContain('id="ft_human-heart_outer_0"');
    expect(heart.svg).toContain('stroke-width="7.5"');
    expect(heart.svg).toContain('stroke-width="3.4"');
    expect(heart.svg).not.toContain('<text');
    expect(heart.svg).not.toContain('ft_human-heart_ft_human-heart_');

    const guitarRes = await runtime.app.request('http://localhost/api/commons/acoustic-guitar', {
      method: 'GET',
    });
    expect(guitarRes.status).toBe(200);
    const guitar = (await guitarRes.json()) as TactilePlate;
    expect(guitar.livingAid.mode).toBe('strings');
    expect(guitar.livingAid.strings).toHaveLength(6);
    expect(guitar.viewBox).toEqual({ x: 0, y: 0, width: 360, height: 580 });
    expect(guitar.svg).toContain('id="ft_acoustic-guitar_outer_silhouette"');
    expect(guitar.svg).toContain('stroke-width="10"');
    expect(guitar.svg).toContain('stroke-width="3.5"');
    expect(guitar.svg).not.toContain('<text');
    expect(guitar.svg).not.toContain('ft_acoustic-guitar_ft_acoustic-guitar_');
  });

  it('defaults /api/explore SSE to zero-label outer-contour plates, matches /api/commons?q= by slug, and answers /api/explore/query via pointerNorm', async () => {
    const recordedCalls: EspressoGenerateInput[] = [];
    const runtime = createTestRuntime({
      hydrateSeedPlates: true,
      espressoHandler: async (input) => {
        recordedCalls.push(input);
        return {
          rawSvg: SAMPLE_SVG,
          photoBytes: null,
          model: 'espresso',
          durationMs: 14,
          hasReferenceImage: Boolean(input.referenceImage),
        };
      },
    });

    const exploreRes = await runtime.app.request('http://localhost/api/explore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'I want to feel a cat',
        language: 'en',
        appLocale: 'en',
        includeLiveWeb: false,
      }),
    });
    expect(exploreRes.status).toBe(200);
    const events = parseSseEvents(await exploreRes.text());
    const plateEvent = events.find((e) => e.type === 'plate_ready');
    expect(plateEvent).toBeDefined();
    if (plateEvent && plateEvent.type === 'plate_ready') {
      expect(plateEvent.plate.title).toBe('Cat');
      expect(plateEvent.plate.kind).toBe('drawing');
    }
    expect(recordedCalls).toHaveLength(1);
    expect(recordedCalls.at(0)?.labels).toBe(false);
    expect(recordedCalls.at(0)?.photo).toBe(false);
    expect(recordedCalls.at(0)?.prompt).toContain('9:16 vertical portrait');
    expect(recordedCalls.at(0)?.prompt).toContain('thick black outer outline contour');
    expect(recordedCalls.at(0)?.prompt).toContain('strictly zero text labels');

    // /api/commons?q=human-heart must match by slug in SQL (no SQL vs JS filter mismatch)
    const slugSearchRes = await runtime.app.request(
      'http://localhost/api/commons?q=human-heart',
      { method: 'GET' }
    );
    expect(slugSearchRes.status).toBe(200);
    const slugMatches = (await slugSearchRes.json()) as PlateSummary[];
    expect(slugMatches.some((p) => p.slug === 'human-heart')).toBe(true);

    // Touch-anchored query resolves the aorta arch on the 360x580 portrait heart plate from pointerNorm alone
    const queryRes = await runtime.app.request('http://localhost/api/explore/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plateId: 'plate-human-heart',
        question: 'What am I touching?',
        language: 'en',
        pointerNorm: { x: 0.56, y: 0.18 },
      }),
    });
    expect(queryRes.status).toBe(200);
    expect(queryRes.headers.get('x-ratelimit-limit')).toBe('90');
    const queryBody = (await queryRes.json()) as {
      answer: string;
      highlightRegionIds: string[];
    };
    expect(queryBody.highlightRegionIds).toContain('aorta_arch');
    expect(queryBody.answer.toLowerCase()).toContain('aortic arch');
  });

  it('clones seeded human-heart on publish without mutating it, blocks unpublishing seeded plates, and serves PNG photo bytes', async () => {
    const runtime = createTestRuntime({ hydrateSeedPlates: true });
    const seededBefore = runtime.artifactStore.getPlateBySlug('human-heart');
    expect(seededBefore).not.toBeNull();
    expect(seededBefore!.isSeeded).toBe(true);

    // Attach verified PNG bytes to the seeded plate so cloned postcards inherit photo_sha256
    runtime.artifactStore.savePhotoBytes(VALID_PNG_BYTES, seededBefore!.id);

    // Unpublishing a seeded Commons plate must be rejected with RFC 9457 403
    const unpublishRes = await runtime.app.request('http://localhost/api/artifacts/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plateId: 'human-heart',
        language: 'en',
        isPublic: false,
      }),
    });
    expect(unpublishRes.status).toBe(403);
    expect(unpublishRes.headers.get('content-type')).toContain('application/problem+json');
    const unpublishProblem = (await unpublishRes.json()) as ProblemDetails;
    expect(unpublishProblem.code).toBe('seeded_plate_immutable');

    // Publishing from a seeded plate must clone into a new pl_<16hex> postcard row
    const publishRes = await runtime.app.request('http://localhost/api/artifacts/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plateId: 'human-heart',
        title: 'Heart for Ada',
        dedicationText: 'Trace the aortic arch first.',
        senderName: 'Marlon',
        language: 'en',
        isPublic: true,
      }),
    });
    expect(publishRes.status).toBe(200);
    const published = (await publishRes.json()) as PublishArtifactResponse;
    expect(published.id).toMatch(/^pl_[a-f0-9]{16}$/);
    expect(published.id).not.toBe(seededBefore!.id);
    expect(published.slug).not.toBe('human-heart');

    // Seeded Commons plate must remain untouched
    const seededAfterRes = await runtime.app.request('http://localhost/api/commons/human-heart', {
      method: 'GET',
    });
    expect(seededAfterRes.status).toBe(200);
    const seededAfter = (await seededAfterRes.json()) as TactilePlate;
    expect(seededAfter.id).toBe(seededBefore!.id);
    expect(seededAfter.isSeeded).toBe(true);
    expect(seededAfter.isPublic).toBe(true);
    expect(seededAfter.title).toBe(seededBefore!.title);
    expect(seededAfter.dedication).toBeUndefined();

    // Cloned postcard must carry dedication, non-seeded flag, and working PNG photo route
    const clonedRes = await runtime.app.request(`http://localhost/api/artifacts/${published.id}`, {
      method: 'GET',
    });
    expect(clonedRes.status).toBe(200);
    const cloned = (await clonedRes.json()) as TactilePlate;
    expect(cloned.isSeeded).toBe(false);
    expect(cloned.title).toBe('Heart for Ada');
    expect(cloned.dedication?.text).toBe('Trace the aortic arch first.');
    expect(cloned.photoUrl).toBe(`/api/artifacts/${published.id}/photo`);

    const photoRes = await runtime.app.request(
      `http://localhost/api/artifacts/${published.id}/photo`,
      { method: 'GET' }
    );
    expect(photoRes.status).toBe(200);
    expect(photoRes.headers.get('content-type')).toBe('image/png');
    expect(photoRes.headers.get('x-content-type-options')).toBe('nosniff');
    const photoBytes = new Uint8Array(await photoRes.arrayBuffer());
    expect(Array.from(photoBytes)).toEqual(Array.from(VALID_PNG_BYTES));

    // Re-publishing an already-dedicated public postcard must also clone rather than overwrite it
    const secondPublishRes = await runtime.app.request('http://localhost/api/artifacts/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plateId: published.id,
        dedicationText: 'Second recipient note.',
        language: 'en',
        isPublic: true,
      }),
    });
    expect(secondPublishRes.status).toBe(200);
    const secondPublished = (await secondPublishRes.json()) as PublishArtifactResponse;
    expect(secondPublished.id).not.toBe(published.id);
    const firstCardAfter = runtime.artifactStore.getPlateById(published.id);
    expect(firstCardAfter?.dedication?.text).toBe('Trace the aortic arch first.');
  });

  it('gates /api/maps/prewalk behind Judge Unlock, enforces text-only Espresso, and keeps <= 18-word Google Maps safety notice', async () => {
    const recordedCalls: EspressoGenerateInput[] = [];
    const { app } = createTestRuntime({
      judgePasscode: 'berlin-judge-2026',
      espressoHandler: async (input) => {
        recordedCalls.push(input);
        return {
          rawSvg: SAMPLE_SVG,
          photoBytes: null,
          model: 'espresso',
          durationMs: 14,
          hasReferenceImage: Boolean(input.referenceImage),
        };
      },
    });

    const unauthRes = await app.request('http://localhost/api/maps/prewalk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destination: 'Brandenburg Gate',
        language: 'en',
        appLocale: 'en',
        includeLiveAlerts: false,
      }),
    });
    expect(unauthRes.status).toBe(401);
    expect(recordedCalls).toHaveLength(0);

    const unlockRes = await app.request('http://localhost/api/auth/judge-unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'berlin-judge-2026' }),
    });
    expect(unlockRes.status).toBe(200);
    const cookiePair = (unlockRes.headers.get('set-cookie') ?? '').split(';').at(0) ?? '';

    for (const locale of ['en', 'de'] as const) {
      const res = await app.request('http://localhost/api/maps/prewalk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
        },
        body: JSON.stringify({
          destination: 'Alexanderplatz',
          language: locale,
          appLocale: locale,
          includeLiveAlerts: false,
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as MapsPrewalkResponse;
      const wordCount = body.safetyNotice.trim().split(/\s+/).length;
      expect(wordCount).toBeLessThanOrEqual(18);
      expect(body.safetyNotice).toContain('Google Maps');
    }

    expect(recordedCalls).toHaveLength(2);
    for (const call of recordedCalls) {
      expect(call.referenceImage).toBeUndefined();
      expect(call.photo).toBe(false);
    }
  });

  it('blocks disallowed hosts, private metadata IPs, and HTTP redirects in SafeHttpClient (SSRF guard)', async () => {
    let observedRedirectMode: RequestRedirect | undefined;
    let fetchCount = 0;
    const redirectStub: typeof fetch = async (_url, init) => {
      fetchCount += 1;
      observedRedirectMode = init?.redirect;
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://169.254.169.254/latest/meta-data/' },
      });
    };

    const client = new SafeHttpClient({
      allowedHosts: ['api.gradium.ai'],
      fetchImpl: redirectStub,
    });

    await expect(client.fetchRaw('https://evil.example/exfil')).rejects.toMatchObject({
      code: 'ssrf_host_blocked',
    });
    await expect(client.fetchRaw('http://api.gradium.ai/insecure')).rejects.toMatchObject({
      code: 'ssrf_protocol_blocked',
    });
    expect(fetchCount).toBe(0);

    const metadataClient = new SafeHttpClient({
      allowedHosts: [
        '169.254.169.254',
        '[::ffff:7f00:1]',
        '[::ffff:a9fe:a9fe]',
        '[::ffff:ac10:1]',
        '[::ffff:6440:1]',
        '[::ffff:0:1]',
      ],
      fetchImpl: redirectStub,
    });
    for (const privateUrl of [
      'https://169.254.169.254/latest/meta-data/',
      'https://[::ffff:127.0.0.1]/admin',
      'https://[::ffff:7f00:1]/admin',
      'https://[::ffff:169.254.169.254]/latest/meta-data/',
      'https://[::ffff:a9fe:a9fe]/latest/meta-data/',
      'https://[::ffff:172.16.0.1]/internal',
      'https://[::ffff:100.64.0.1]/cgnat',
      'https://[::ffff:0.0.0.1]/zero',
    ]) {
      await expect(metadataClient.fetchRaw(privateUrl)).rejects.toMatchObject({
        code: 'ssrf_private_ip_blocked',
      });
    }
    expect(fetchCount).toBe(0);

    let redirectErr: unknown;
    try {
      await client.fetchRaw('https://api.gradium.ai/api/redirect');
    } catch (err) {
      redirectErr = err;
    }
    expect(observedRedirectMode).toBe('error');
    expect(redirectErr).toBeInstanceOf(AppError);
    expect((redirectErr as AppError).status).toBe(502);
    expect((redirectErr as AppError).code).toBe('upstream_redirect_blocked');
  });

  it('rejects spoofed Fly-Client-IP on Cloud Run and fails closed without remoteAddress while honoring Fly 6PN when trustFlyClientIp is true', () => {
    const spoofedFlyOnly = new Request('http://localhost/api/voice/token', {
      headers: {
        'Fly-Client-IP': '203.0.113.55',
      },
    });
    const spoofedBoth = new Request('http://localhost/api/voice/token', {
      headers: {
        'Fly-Client-IP': '203.0.113.55',
        'X-Forwarded-For': '198.51.100.88',
      },
    });

    // Absent remoteAddress fails closed to 'unknown' (never trusts spoofable headers)
    expect(resolveClientIp(spoofedBoth, undefined, undefined)).toBe('unknown');
    // Direct untrusted sockets ignore all proxy headers even if trustFlyClientIp is true
    expect(resolveClientIp(spoofedBoth, undefined, '198.51.100.7', { trustFlyClientIp: true })).toBe(
      '198.51.100.7'
    );
    expect(resolveClientIp(spoofedBoth, undefined, '2001:db8::99', { trustFlyClientIp: true })).toBe(
      '2001:db8::99'
    );
    // Cloud Run GFE internal socket (trustFlyClientIp: false) ignores Fly-Client-IP and uses X-Forwarded-For / socket IP
    expect(resolveClientIp(spoofedBoth, undefined, '169.254.1.1', { trustFlyClientIp: false })).toBe(
      '198.51.100.88'
    );
    expect(resolveClientIp(spoofedFlyOnly, undefined, '169.254.1.1', { trustFlyClientIp: false })).toBe(
      '169.254.1.1'
    );
    // Fly.io IPv6 6PN socket (fdaa::/16 via fc00::/7) honors Fly-Client-IP when trustFlyClientIp: true
    expect(
      resolveClientIp(spoofedFlyOnly, undefined, 'fdaa:0:1234:a7b:89::2', {
        trustFlyClientIp: true,
      })
    ).toBe('203.0.113.55');
  });

  it('decouples EspressoQueue >= 600ms dispatch pacing from slow HTTP round-trips and enforces maxConcurrency + FIFO capture caps', async () => {
    let fakeNowMs = 1_000;
    const sleepCalls: number[] = [];
    const queue = new EspressoQueue({
      minSpacingMs: 600,
      maxConcurrency: 3,
      now: () => fakeNowMs,
      sleep: async (ms) => {
        sleepCalls.push(ms);
        fakeNowMs += ms;
      },
    });

    const dispatchTimes: number[] = [];
    let inFlight = 0;
    let peakInFlight = 0;
    const resolvers: Array<() => void> = [];

    const runSlowTask = (id: number) =>
      queue.enqueue(async () => {
        dispatchTimes.push(fakeNowMs);
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
        });
        inFlight -= 1;
        return id;
      });

    // Launch 4 slow renders with maxConcurrency=3: first 3 must overlap in-flight, spaced >= 600ms apart
    const p1 = runSlowTask(1);
    const p2 = runSlowTask(2);
    const p3 = runSlowTask(3);
    const p4 = runSlowTask(4);

    // Drain microtask queue cleanly until first 3 tasks are concurrently in-flight
    await new Promise((r) => setImmediate(r));
    expect(dispatchTimes).toEqual([1_000, 1_600, 2_200]);
    expect(peakInFlight).toBe(3);
    expect(sleepCalls).toEqual([600, 600]);

    // Trigger 429 Retry-After backoff before releasing task 1 so task 4 pauses cleanly
    queue.backoffUntil(2);
    resolvers.shift()?.();
    await new Promise((r) => setImmediate(r));
    expect(dispatchTimes).toEqual([1_000, 1_600, 2_200, 4_200]);

    while (resolvers.length > 0) {
      resolvers.shift()?.();
    }
    expect(await Promise.all([p1, p2, p3, p4])).toEqual([1, 2, 3, 4]);
    expect(queue.depth).toBe(0);

    // Cloud Run /tmp OOM guard: ArtifactStore.saveCapture enforces FIFO MAX_CAPTURES cap
    const storeRuntime = createTestRuntime();
    const ids: string[] = [];
    for (let i = 0; i < MAX_CAPTURES + 3; i += 1) {
      ids.push(storeRuntime.artifactStore.saveCapture(VALID_PNG_BYTES).id);
    }
    expect(storeRuntime.artifactStore.getCapture(ids[0]!)).toBeNull();
    expect(storeRuntime.artifactStore.getCapture(ids[2]!)).toBeNull();
    expect(storeRuntime.artifactStore.getCapture(ids[3]!)).not.toBeNull();
    expect(storeRuntime.artifactStore.getCapture(ids.at(-1)!)).not.toBeNull();
  });

  it('prefixes /api/lens/analyze region pathIds to match SVG IDs and propagates 502 errors when configured Gemini fails', async () => {
    const offlineRuntime = createTestRuntime();
    const okRes = await offlineRuntime.app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: VALID_PNG_DATA_URL,
        prompt: 'hot mug on desk',
        language: 'en',
        appLocale: 'en',
      }),
    });
    expect(okRes.status).toBe(200);
    const analyzed = (await okRes.json()) as LensAnalyzeResponse;
    const expectedPrefix = `ft_${analyzed.plate.id.slice(0, 16)}_`;
    expect(analyzed.plate.livingAid.regions.length).toBeGreaterThan(0);
    for (const region of analyzed.plate.livingAid.regions) {
      expect(region.pathIds.length).toBeGreaterThan(0);
      for (const pathId of region.pathIds) {
        expect(pathId.startsWith(expectedPrefix)).toBe(true);
        expect(pathId.startsWith(`${expectedPrefix}${expectedPrefix}`)).toBe(false);
        expect(analyzed.plate.svg).toContain(`id="${pathId}"`);
      }
    }

    // Configured Gemini whose v1 interactions call fails MUST propagate 502 (never silent fake hasHazard: false)
    const failingGemini = new GeminiTriadService({ apiKey: 'test-configured-key' });
    const internalGemini = failingGemini as unknown as {
      v1Client: { interactions: { create: () => Promise<never> } };
      betaClient: { decisions: { create: () => Promise<{ answers: Record<string, never> }> } };
    };
    internalGemini.v1Client = {
      interactions: {
        create: async () => {
          throw new Error('upstream gemini outage');
        },
      },
    };
    internalGemini.betaClient = {
      decisions: {
        create: async () => ({ answers: {} }),
      },
    };

    const failingRuntime = createTestRuntime({ geminiService: failingGemini });
    const lensFailRes = await failingRuntime.app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: VALID_PNG_DATA_URL,
        prompt: 'stove burner check',
        language: 'en',
        appLocale: 'en',
      }),
    });
    expect(lensFailRes.status).toBe(502);
    expect(lensFailRes.headers.get('content-type')).toContain('application/problem+json');
    const lensProblem = (await lensFailRes.json()) as ProblemDetails;
    expect(lensProblem.status).toBe(502);
    expect(lensProblem.code).toBe('gemini_segmentation_failed');

    // Configured Gemini failing in Lane 1 voice direct MUST emit SSE error event with 502 (never silent fallback)
    const voiceFailRes = await failingRuntime.app.request('http://localhost/api/explore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'read this receipt aloud',
        language: 'en',
        appLocale: 'en',
        labels: false,
        photo: false,
        includeLiveWeb: false,
      }),
    });
    expect(voiceFailRes.status).toBe(200);
    const sseEvents = parseSseEvents(await voiceFailRes.text());
    const errEvent = sseEvents.find((e) => e.type === 'error');
    expect(errEvent).toBeDefined();
    if (errEvent && errEvent.type === 'error') {
      expect(errEvent.problem.status).toBe(502);
      expect(errEvent.problem.code).toBe('gemini_voice_failed');
    }
    expect(sseEvents.some((e) => e.type === 'voice_answer')).toBe(false);
    expect(sseEvents.some((e) => e.type === 'done')).toBe(true);
  });

  it('handles /api/voice/converse conversationally without drawing literal UI chatter and extracts clean visual draw subjects', async () => {
    const runtime = createTestRuntime();

    // Conversational chatter ("we should improve the UI") MUST stay dialogue, never trigger a literal drawing
    const chatterRes = await runtime.app.request('http://localhost/api/voice/converse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript: 'Hey we should improve the UI and make the button cleaner',
        language: 'en',
        plateTitle: 'Human heart anatomical plate',
      }),
    });
    expect(chatterRes.status).toBe(200);
    const chatterBody = (await chatterRes.json()) as {
      action: string;
      spokenReply: string;
      drawPrompt?: string;
    };
    expect(chatterBody.action).toBe('chat');
    expect(chatterBody.drawPrompt).toBeUndefined();
    expect(chatterBody.spokenReply.length).toBeGreaterThan(10);

    // Explicit concrete draw request extracts a clean visual subject
    const drawRes = await runtime.app.request('http://localhost/api/voice/converse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript: 'Can you draw a butterfly please?',
        language: 'en',
      }),
    });
    expect(drawRes.status).toBe(200);
    const drawBody = (await drawRes.json()) as {
      action: string;
      drawSubject?: string;
      drawPrompt?: string;
    };
    expect(drawBody.action).toBe('draw');
    expect(drawBody.drawSubject?.toLowerCase()).toContain('butterfly');
  });

  it('supports Picture-to-Braille via mode="braille", Auto pure-text routing, and /api/lens/upgrade mode="braille" without calling Espresso', async () => {
    const recordedEspressoCalls: EspressoGenerateInput[] = [];
    const neonCalls: Array<{
      model?: string;
      input?: unknown;
      system_instruction?: string;
    }> = [];

    let decisionMode: 'pure_text' | 'hybrid_scene' = 'pure_text';
    let extractPayload: Record<string, unknown> = {
      headline: 'Ibuprofen 400 mg Packungsbeilage erkannt.',
      language: 'de',
      fullText: 'Ibuprofen 400 mg\nStraße 12',
      overviewSummary: 'Medicine package text in German with dosage and street address.',
      overviewSummaryDe: 'Medikamententext auf Deutsch mit Dosierung und Straßenadresse.',
      blocks: [
        {
          id: 'dosage_1',
          label: 'Dosage',
          labelDe: 'Dosierung',
          text: 'Ibuprofen 400 mg',
          clockBearing: "12 o'clock",
        },
        {
          id: 'addr_2',
          label: 'Address',
          labelDe: 'Adresse',
          text: 'Straße 12',
          clockBearing: "6 o'clock",
        },
      ],
    };

    const mockGemini = new GeminiTriadService({ apiKey: 'test-configured-key' });
    const internalGemini = mockGemini as unknown as {
      v1Client: {
        interactions: {
          create: (req: {
            model?: string;
            input?: unknown;
            system_instruction?: string;
            response_format?: { schema?: { properties?: Record<string, unknown> } };
          }) => Promise<{ id: string; output_text: string }>;
        };
      };
      betaClient: {
        decisions: {
          create: () => Promise<{ answers: Record<string, unknown> }>;
        };
      };
    };

    internalGemini.v1Client = {
      interactions: {
        create: async (req) => {
          neonCalls.push(req);
          const props = req.response_format?.schema?.properties ?? {};
          if ('fullText' in props) {
            return { id: 'int_braille_1', output_text: JSON.stringify(extractPayload) };
          }
          // Hybrid polygon segmentation response containing a text region + hot hazard
          return {
            id: 'int_poly_1',
            output_text: JSON.stringify({
              headline: 'Hot mug beside printed menu.',
              overviewSummary: 'Tabletop with a hot coffee mug and a printed cafe menu.',
              overviewSummaryDe: 'Tisch mit heißer Kaffeetasse und gedruckter Speisekarte.',
              suggestedUpgradeMode: 'none',
              objectCaption: 'cafe tabletop',
              regions: [
                {
                  id: 'r_hot',
                  label: 'Hot Mug',
                  description: 'Steaming coffee mug at 2 o-clock.',
                  role: 'hazard_hot',
                  material: 'hazard',
                  hazardLevel: 'hot',
                  points: [
                    { x: 620, y: 180 },
                    { x: 820, y: 180 },
                    { x: 820, y: 420 },
                    { x: 620, y: 420 },
                  ],
                },
                {
                  id: 'r_menu_text',
                  label: 'Menu Text',
                  description: 'Printed cafe menu with prices.',
                  role: 'text',
                  material: 'paper',
                  hazardLevel: 'none',
                  points: [
                    { x: 120, y: 480 },
                    { x: 520, y: 480 },
                    { x: 520, y: 860 },
                    { x: 120, y: 860 },
                  ],
                },
              ],
            }),
          };
        },
      },
    };

    internalGemini.betaClient = {
      decisions: {
        create: async () => {
          if (decisionMode === 'pure_text') {
            return {
              answers: {
                utility_category: {
                  type: 'choice',
                  choice: 'pure_text_or_held_object',
                  confidence: 0.94,
                  probabilities: { pure_text_or_held_object: 0.94, spatial_hazard_scene: 0.02, other: 0.04 },
                },
                has_spatial_hazard: { type: 'noul', noul: 0.04, confidence: 0.96 },
                needs_tactile_svg: { type: 'noul', noul: 0.12, confidence: 0.88 },
                espresso_kind: {
                  type: 'choice',
                  choice: 'none',
                  confidence: 0.95,
                  probabilities: { none: 0.95, other: 0.05 },
                },
                frame_quality: {
                  type: 'choice',
                  choice: 'good',
                  confidence: 0.92,
                  probabilities: { good: 0.92, other: 0.08 },
                },
              },
            };
          }
          return {
            answers: {
              utility_category: {
                type: 'choice',
                choice: 'spatial_hazard_scene',
                confidence: 0.93,
                probabilities: { spatial_hazard_scene: 0.93, other: 0.07 },
              },
              has_spatial_hazard: { type: 'noul', noul: 0.91, confidence: 0.91 },
              needs_tactile_svg: { type: 'noul', noul: 0.95, confidence: 0.95 },
              espresso_kind: {
                type: 'choice',
                choice: 'none',
                confidence: 0.95,
                probabilities: { none: 0.95, other: 0.05 },
              },
              frame_quality: {
                type: 'choice',
                choice: 'good',
                confidence: 0.9,
                probabilities: { good: 0.9, other: 0.1 },
              },
            },
          };
        },
      },
    };

    const runtime = createTestRuntime({
      geminiService: mockGemini,
      espressoHandler: async (input) => {
        recordedEspressoCalls.push(input);
        return {
          rawSvg: SAMPLE_SVG,
          photoBytes: null,
          model: 'espresso',
          durationMs: 10,
          hasReferenceImage: Boolean(input.referenceImage),
        };
      },
    });

    // 1. Explicit mode: 'braille' returns a DIN 32976 German Braille plate with sanitized data-role attrs & prefixed pathIds
    const brailleRes = await runtime.app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: VALID_PNG_DATA_URL,
        prompt: 'Read dosage',
        language: 'de',
        appLocale: 'de',
        mode: 'braille',
      }),
    });
    expect(brailleRes.status).toBe(200);
    const brailleBody = (await brailleRes.json()) as LensAnalyzeResponse;
    expect(brailleBody.lane).toBe('lane_1_voice');
    expect(brailleBody.hasReadableText).toBe(true);
    expect(brailleBody.canUpgradeToEspresso).toBe(false);
    expect(brailleBody.suggestedUpgradeMode).toBe('none');
    expect(brailleBody.plate.kind).toBe('braille');
    expect(brailleBody.plate.category).toBe('lens');
    expect(brailleBody.plate.livingAid.mode).toBe('braille');
    expect(brailleBody.brailleDocument?.language).toBe('de');
    expect(brailleBody.brailleDocument?.fullText).toBe('Ibuprofen 400 mg\nStraße 12');
    expect(brailleBody.brailleDocument?.blocks).toHaveLength(2);
    expect(brailleBody.plate.brailleDocument).toEqual(brailleBody.brailleDocument);

    // German DIN 32976 capital sign (dots 4-6) must be compiled for leading uppercase 'I'
    const firstRegion = brailleBody.plate.livingAid.regions.at(0);
    expect(firstRegion?.labelDe).toContain('Punkte 4, 6');
    const expectedPrefix = `ft_${brailleBody.plate.id.slice(0, 16)}_`;
    expect(firstRegion?.pathIds.length).toBe(2);
    for (const pid of firstRegion?.pathIds ?? []) {
      expect(pid.startsWith(expectedPrefix)).toBe(true);
      expect(brailleBody.plate.svg).toContain(`id="${pid}"`);
    }
    expect(brailleBody.plate.svg).toContain('data-role="braille-dot"');
    expect(brailleBody.plate.svg).toContain('data-role="braille-socket"');
    expect(brailleBody.plate.svg).toContain('data-role="braille-cell"');
    expect(brailleBody.plate.svg).not.toContain('<text');

    // 2. Auto mode routes pure-text (lane_1_voice, no hazard) directly to an English Braille plate
    extractPayload = {
      headline: 'Receipt total 4.50 EUR.',
      language: 'en',
      fullText: 'Total: 4.50 EUR',
      overviewSummary: 'English cafe receipt showing total price.',
      overviewSummaryDe: 'Englischer Kassenbon mit Gesamtpreis.',
      blocks: [
        {
          id: 'total_1',
          label: 'Total',
          labelDe: 'Summe',
          text: 'Total: 4.50 EUR',
        },
      ],
    };
    const autoPureTextRes = await runtime.app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: VALID_PNG_DATA_URL,
        language: 'en',
        appLocale: 'en',
        mode: 'auto',
      }),
    });
    expect(autoPureTextRes.status).toBe(200);
    const autoPureText = (await autoPureTextRes.json()) as LensAnalyzeResponse;
    expect(autoPureText.lane).toBe('lane_1_voice');
    expect(autoPureText.plate.kind).toBe('braille');
    expect(autoPureText.plate.livingAid.mode).toBe('braille');
    expect(autoPureText.hasReadableText).toBe(true);
    expect(autoPureText.brailleDocument?.language).toBe('en');
    // English capital sign uses dot 6 only (distinct from German dots 4-6)
    expect(autoPureText.plate.livingAid.regions.at(0)?.label).toContain('dot 6');

    // 3. Auto mode with hazard + text region preserves 1:1 scene_polygons AND sets hasReadableText=true;
    //    POST /api/lens/upgrade mode="braille" then compiles Braille from stored opaque captureId
    decisionMode = 'hybrid_scene';
    const hybridRes = await runtime.app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: VALID_PNG_DATA_URL,
        language: 'en',
        appLocale: 'en',
        mode: 'auto',
      }),
    });
    expect(hybridRes.status).toBe(200);
    const hybridBody = (await hybridRes.json()) as LensAnalyzeResponse;
    expect(hybridBody.lane).toBe('lane_2_polygons');
    expect(hybridBody.plate.kind).toBe('scene_polygons');
    expect(hybridBody.hasReadableText).toBe(true);
    expect(hybridBody.canUpgradeToEspresso).toBe(false);

    const upgradeBrailleRes = await runtime.app.request('http://localhost/api/lens/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        captureId: hybridBody.captureId,
        mode: 'braille',
        caption: 'Menu prices',
        language: 'en',
        appLocale: 'en',
        labels: false,
        photo: false,
      }),
    });
    expect(upgradeBrailleRes.status).toBe(200);
    const upgraded = (await upgradeBrailleRes.json()) as { plate: TactilePlate };
    expect(upgraded.plate.kind).toBe('braille');
    expect(upgraded.plate.livingAid.mode).toBe('braille');
    expect(upgraded.plate.brailleDocument?.fullText).toBe('Total: 4.50 EUR');
    expect(upgraded.plate.svg).toContain('data-role="braille-dot"');

    // F13 Espresso MUST NEVER be invoked by Braille extraction or upgrade
    expect(recordedEspressoCalls).toHaveLength(0);
    expect(neonCalls.length).toBeGreaterThanOrEqual(4);

    // 4. SQLite round-trip: GET /api/artifacts/:id restores full brailleDocument verbatim
    const fetchedRes = await runtime.app.request(
      `http://localhost/api/artifacts/${brailleBody.plate.id}`,
      { method: 'GET' }
    );
    expect(fetchedRes.status).toBe(200);
    const fetchedPlate = (await fetchedRes.json()) as TactilePlate;
    expect(fetchedPlate.kind).toBe('braille');
    expect(fetchedPlate.brailleDocument).toEqual(brailleBody.brailleDocument);

    // Invalid braille_document_json in SQLite fails closed (omitted cleanly via brailleDocumentSchema)
    runtime.sqliteStore.db
      .prepare('UPDATE plates SET braille_document_json = ? WHERE id = ?')
      .run(JSON.stringify({ fullText: 'ok', language: 'fr', blocks: [] }), brailleBody.plate.id);
    const invalidDocPlate = runtime.artifactStore.getPlateById(brailleBody.plate.id);
    expect(invalidDocPlate).not.toBeNull();
    expect(invalidDocPlate?.brailleDocument).toBeUndefined();
  });

  it('migrates legacy SQLite plates tables lacking braille_document_json idempotently and round-trips brailleDocument', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'fingertip-braille-migrate-'));
    const dbPath = join(tempDir, 'legacy.sqlite');
    let migratedA: SqliteStore | null = null;
    let migratedB: SqliteStore | null = null;

    try {
      // Simulate a pre-migration database file without braille_document_json
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE plates (
          id TEXT PRIMARY KEY,
          slug TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          title_de TEXT,
          prompt TEXT NOT NULL,
          kind TEXT NOT NULL,
          category TEXT NOT NULL,
          language TEXT NOT NULL,
          svg TEXT NOT NULL,
          view_box_json TEXT NOT NULL,
          photo_url TEXT,
          photo_sha256 TEXT,
          photo_width INTEGER,
          photo_height INTEGER,
          living_aid_json TEXT NOT NULL,
          citations_json TEXT NOT NULL,
          transit_alerts_json TEXT,
          dedication_json TEXT,
          is_public INTEGER NOT NULL DEFAULT 0,
          is_seeded INTEGER NOT NULL DEFAULT 0,
          generation_ms INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
      `);
      legacyDb.close();

      // Opening SqliteStore twice must add braille_document_json once without failing on second open
      migratedA = new SqliteStore({ dbPath });
      const storeA = new ArtifactStore(migratedA);
      const braillePlate: TactilePlate = {
        id: 'pl_a1b2c3d4e5f60708',
        slug: 'legacy-braille-doc',
        title: 'Legacy Migrated Braille',
        prompt: 'Picture to Braille',
        kind: 'braille',
        category: 'lens',
        language: 'de',
        svg: SAMPLE_SVG,
        viewBox: { x: 0, y: 0, width: 1000, height: 1000 },
        photoUrl: null,
        livingAid: {
          mode: 'braille',
          flowPaths: [],
          strings: [],
          chartLut: [],
          comparisonMarkers: [],
          regions: [],
          overviewSummary: 'German street sign in Braille.',
        },
        brailleDocument: {
          fullText: 'Friedrichstraße 12',
          language: 'de',
          blocks: [
            {
              id: 'street_1',
              label: 'Street Sign',
              labelDe: 'Straßenschild',
              text: 'Friedrichstraße 12',
            },
          ],
        },
        citations: [],
        isPublic: false,
        isSeeded: false,
        generationMs: 5,
        createdAt: '2026-11-28T23:00:00.000Z',
      };
      storeA.savePlate(braillePlate);
      migratedA.checkpointAndClose();
      migratedA = null;

      migratedB = new SqliteStore({ dbPath });
      const storeB = new ArtifactStore(migratedB);
      const reloaded = storeB.getPlateById(braillePlate.id);
      expect(reloaded?.brailleDocument).toEqual(braillePlate.brailleDocument);
    } finally {
      migratedA?.checkpointAndClose();
      migratedB?.checkpointAndClose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('preserves safe data-role Braille attributes in svgSanitizer while stripping scripts and unsafe data-role values', () => {
    const rawSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">',
      '  <script>alert(1)</script>',
      '  <line id="braille_divider" data-role="braille-divider" x1="500" y1="90" x2="500" y2="910" stroke="#8C8C8C" stroke-width="2" />',
      '  <g id="braille_cell_0" data-role="braille-cell" onclick="alert(2)">',
      '    <circle id="braille_c0_d1" data-role="braille-dot" cx="310" cy="210" r="76" fill="#000000" stroke="#000000" stroke-width="6" />',
      '    <circle id="braille_c0_s2" data-role="braille-socket" cx="310" cy="500" r="55" fill="none" stroke="#C8C8C8" stroke-width="3" stroke-dasharray="10 10" />',
      '    <circle id="bad_role" data-role="javascript:alert(1)" cx="690" cy="210" r="10" fill="#000000" />',
      '  </g>',
      '</svg>',
    ].join('\n');

    const result = sanitizeSvg(rawSvg, { diagramId: 'brl1' });
    expect(result.svg).not.toContain('<script');
    expect(result.svg).not.toContain('onclick');
    expect(result.svg).not.toContain('javascript:');
    expect(result.svg).toContain('data-role="braille-dot"');
    expect(result.svg).toContain('data-role="braille-socket"');
    expect(result.svg).toContain('data-role="braille-divider"');
    expect(result.svg).toContain('data-role="braille-cell"');
    expect(result.svg).toContain('id="ft_brl1_braille_c0_d1"');
    expect(result.svg).not.toContain('data-role="javascript');
  });

  it('propagates RFC 9457 502 from /api/lens/analyze mode="braille" when configured Gemini extraction fails', async () => {
    const failingGemini = new GeminiTriadService({ apiKey: 'test-configured-key' });
    const internal = failingGemini as unknown as {
      v1Client: { interactions: { create: () => Promise<never> } };
      betaClient: { decisions: { create: () => Promise<{ answers: Record<string, never> }> } };
    };
    internal.v1Client = {
      interactions: {
        create: async () => {
          throw new Error('upstream neon outage');
        },
      },
    };
    internal.betaClient = {
      decisions: {
        create: async () => ({ answers: {} }),
      },
    };

    const runtime = createTestRuntime({ geminiService: failingGemini });
    const failRes = await runtime.app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: VALID_PNG_DATA_URL,
        language: 'en',
        appLocale: 'en',
        mode: 'braille',
      }),
    });
    expect(failRes.status).toBe(502);
    expect(failRes.headers.get('content-type')).toContain('application/problem+json');
    const problem = (await failRes.json()) as ProblemDetails;
    expect(problem.status).toBe(502);
    expect(problem.code).toBe('gemini_braille_extract_failed');
  });

  it('runs 1-step direct Espresso reference-image drawing on /api/lens/analyze mode=espresso_ref and preserves fine-detail prompt styling without line caps', async () => {
    const recordedCalls: EspressoGenerateInput[] = [];
    const unsafePortraitSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500">',
      '  <script>alert(1)</script>',
      '  <path id="face_outer" d="M 100 60 C 200 20 300 60 300 220" fill="none" stroke="#000000" stroke-width="6" />',
      '  <circle id="left_eye" cx="155" cy="180" r="14" fill="none" stroke="#000000" stroke-width="2" />',
      '</svg>',
    ].join('\n');

    const { app } = createTestRuntime({
      espressoHandler: async (input) => {
        recordedCalls.push(input);
        return {
          rawSvg: unsafePortraitSvg,
          photoBytes: VALID_PNG_BYTES,
          photoWidth: 400,
          photoHeight: 500,
          model: 'espresso',
          durationMs: 24,
          hasReferenceImage: Boolean(input.referenceImage),
        };
      },
    });

    const res = await app.request('http://localhost/api/lens/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: VALID_PNG_DATA_URL,
        prompt: 'portrait of grandmother with glasses',
        language: 'en',
        appLocale: 'en',
        mode: 'espresso_ref',
      }),
    });

    expect(res.status).toBe(200);
    const analyzed = (await res.json()) as LensAnalyzeResponse;
    expect(analyzed.captureId.startsWith('cap_')).toBe(true);
    expect(analyzed.lane).toBe('lane_3a_ref_drawing');
    expect(analyzed.canUpgradeToEspresso).toBe(false);
    expect(analyzed.suggestedUpgradeMode).toBe('none');
    expect(analyzed.plate.kind).toBe('drawing');
    expect(analyzed.plate.svg).toContain('id="ft_');
    expect(analyzed.plate.svg).not.toContain('<script');
    expect(analyzed.plate.photoUrl).toBe(`/api/artifacts/${analyzed.plate.id}/photo`);

    const photoRes = await app.request(`http://localhost${analyzed.plate.photoUrl!}`, {
      method: 'GET',
    });
    expect(photoRes.status).toBe(200);
    expect(Array.from(new Uint8Array(await photoRes.arrayBuffer()))).toEqual(
      Array.from(VALID_PNG_BYTES)
    );

    expect(recordedCalls).toHaveLength(1);
    const call = recordedCalls.at(0);
    expect(call?.labels).toBe(false);
    expect(call?.photo).toBe(true);
    expect(call?.referenceImage?.mimeType).toBe('image/png');
    expect(Array.from(call?.referenceImage?.bytes ?? [])).toEqual(Array.from(VALID_PNG_BYTES));
    expect(call?.prompt).toContain('thick black outer silhouette contour');
    expect(call?.prompt).toContain('facial contours');
    expect(call?.prompt).toContain('strictly zero text labels');
    expect(call?.prompt).not.toMatch(/4 to [78]|2 to 4/i);

    // Wire-level check on real EspressoService: empty prompt + referenceImage still attaches
    // the fine-detail tactile directive alongside image_url and respects labels=false vs labels=true
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchStub: typeof fetch = async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          model: 'espresso',
          choices: [{ message: { content: SAMPLE_SVG } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const espressoSvc = new EspressoService({
      baseUrl: 'https://espresso.example/v1',
      apiKey: 'test-key',
      httpClient: new SafeHttpClient({
        allowedHosts: ['espresso.example'],
        fetchImpl: fetchStub,
      }),
    });

    await espressoSvc.generate({
      prompt: '   ',
      referenceImage: { bytes: VALID_PNG_BYTES, mimeType: 'image/png' },
    });
    await espressoSvc.generate({
      prompt: '',
      labels: true,
      referenceImage: { bytes: VALID_PNG_BYTES, mimeType: 'image/png' },
    });

    expect(capturedBodies).toHaveLength(2);
    const unlabeledWire = capturedBodies.at(0)!;
    expect(unlabeledWire['labels']).toBe(false);
    const unlabeledContent = (
      unlabeledWire['messages'] as Array<{
        content: Array<{ type: string; text?: string; image_url?: { url: string } }>;
      }>
    ).at(0)?.content;
    expect(unlabeledContent).toHaveLength(2);
    expect(unlabeledContent?.at(0)?.type).toBe('text');
    expect(unlabeledContent?.at(0)?.text).toContain('thick black outer silhouette contour');
    expect(unlabeledContent?.at(0)?.text).toContain('strictly zero text labels');
    expect(unlabeledContent?.at(0)?.text).not.toMatch(/4 to [78]|2 to 4/i);
    expect(unlabeledContent?.at(1)).toEqual({
      type: 'image_url',
      image_url: { url: VALID_PNG_DATA_URL },
    });

    const labeledWire = capturedBodies.at(1)!;
    expect(labeledWire['labels']).toBe(true);
    const labeledText = (
      labeledWire['messages'] as Array<{ content: Array<{ type: string; text?: string }> }>
    )
      .at(0)
      ?.content.at(0)?.text;
    expect(labeledText).toContain('thick black outer silhouette contour');
    expect(labeledText).not.toContain('strictly zero text labels');
    expect(labeledText).not.toMatch(/4 to [78]|2 to 4/i);

    // Text-only prompt style remains unchanged (retains 9:16 portrait + 3.5x thick-vs-thin hierarchy)
    const textOnlyStyled = applyTactileOutlinePromptStyle('a cat', { labels: false });
    expect(textOnlyStyled).toContain('9:16 vertical portrait');
    expect(textOnlyStyled).toContain('3.5x thicker than interior lines');
    expect(textOnlyStyled).toContain('4 to 7 crisp noticeably thinner black interior structural lines');
    expect(textOnlyStyled).toContain('strictly zero text labels');
  });
});
