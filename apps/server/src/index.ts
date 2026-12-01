import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, type ServerType } from '@hono/node-server';
import type { Context, Hono } from 'hono';
import { plateSlugSchema, type ReadyzResponse, type TactilePlate } from '@fingertip/shared';
import { createApp, isJudgeSessionAuthorized, type ServerAppDeps } from './app.js';
import { loadConfig, type ServerConfig } from './config.js';
import { ArtifactStore } from './db/artifactStore.js';
import { SqliteStore } from './db/sqlite.js';
import { createLogger, type Logger } from './lib/logger.js';
import { BoundedTtlMap } from './lib/singleFlight.js';
import { registerOgAndStaticRoutes } from './middleware/ogMeta.js';
import { createClientSubjectResolver, createConcurrencyLimitMiddleware, createRateLimitMiddleware } from './middleware/rateLimit.js';
import { registerArtifactRoutes } from './routes/artifacts.js';
import { registerCommonsRoutes } from './routes/commons.js';
import { registerExploreRoutes, type EspressoGenerateRequest, type EspressoGenerateResult, type SanitizedSvgSummary } from './routes/explore.js';
import { registerVoiceRoutes } from './routes/voice.js';
import { sanitizeSvg } from './security/svgSanitizer.js';
import { EspressoService } from './services/espresso.js';
import { GeminiTriadService, type ClusterHint } from './services/gemini.js';
import { GeminiLiveTokenService } from './services/geminiLive.js';
import { GradiumService } from './services/gradium.js';
import { TavilyService } from './services/tavily.js';
import { createExperienceHub, type ExperienceHub, type UpgradeCapableHttpServer } from './ws/experienceHub.js';

export interface BackendCoreRuntime {
  readonly config: ServerConfig;
  readonly logger: Logger;
  readonly sqliteStore: SqliteStore;
  readonly artifactStore: ArtifactStore;
  readonly espressoService: EspressoService;
  readonly geminiService: GeminiTriadService;
  readonly geminiLiveService: GeminiLiveTokenService;
  readonly tavilyService: TavilyService;
  readonly gradiumService: GradiumService;
  readonly experienceHub: ExperienceHub;
  readonly app: Hono;
  readonly markDraining: () => void;
  readonly closeResources: () => void;
}

export interface CreateBackendCoreOptions extends Partial<ServerAppDeps> {
  readonly config?: ServerConfig;
  readonly espressoService?: EspressoService;
  readonly geminiService?: GeminiTriadService;
  readonly geminiLiveService?: GeminiLiveTokenService;
  readonly tavilyService?: TavilyService;
  readonly gradiumService?: GradiumService;
  readonly hydrateSeedPlates?: boolean;
}

export interface StartedServer {
  readonly runtime: BackendCoreRuntime;
  readonly server: ServerType;
  readonly shutdown: (signal?: string) => Promise<void>;
}

const EPHEMERAL_CACHE_MAX_ENTRIES = 256;
const EPHEMERAL_CACHE_TTL_MS = 15 * 60 * 1000;
const MIN_RECOMMENDED_STAGE_SECRET_LENGTH = 32;

// Closed compile-time seed plate allowlist; only hero plates with checked-in PNGs list photo assets.
const SEED_PLATE_SLUGS = [
  'human-heart', 'acoustic-guitar', 'berlin-mitte', 'renewable-chart',
  'brandenburg-gate', 'berlin-tv-tower', 'plant-cell', 'solar-system',
  'espresso-machine', 'dna-double-helix', 'water-cycle', 'germany-map',
] as const;
const HERO_PNG_SLUGS = new Set<string>(['human-heart', 'acoustic-guitar']);
const STATIC_SEED_PLATES = SEED_PLATE_SLUGS.map((slug) => ({
  slug,
  jsonUrls: [
    new URL(`../../web/dist/plates/${slug}.json`, import.meta.url),
    new URL(`../../web/public/plates/${slug}.json`, import.meta.url),
  ] as const,
  pngUrls: HERO_PNG_SLUGS.has(slug)
    ? ([
        new URL(`../../web/dist/plates/${slug}.png`, import.meta.url),
        new URL(`../../web/public/plates/${slug}.png`, import.meta.url),
      ] as const)
    : ([] as const),
}));

function firstExistingUrl(urls: readonly URL[]): URL | null {
  for (const url of urls) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
    if (existsSync(url)) return url;
  }
  return null;
}

function hydrateSeededPlatesFromDisk(artifactStore: ArtifactStore, logger: Logger): number {
  let loaded = 0;
  for (const asset of STATIC_SEED_PLATES) {
    if (artifactStore.getPlateBySlug(asset.slug)) continue;
    const jsonUrl = firstExistingUrl(asset.jsonUrls);
    if (!jsonUrl) continue;
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
      const parsed = JSON.parse(readFileSync(jsonUrl, 'utf8')) as TactilePlate;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.slug !== 'string' || !plateSlugSchema.safeParse(parsed.slug).success) continue;
      const sanitized = sanitizeSvg(parsed.svg, { diagramId: parsed.slug });
      let photoSha256: string | null = null;
      const pngUrl = firstExistingUrl(asset.pngUrls);
      if (pngUrl) {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
        const pngBuf = readFileSync(pngUrl);
        photoSha256 = artifactStore.savePhotoBytes(new Uint8Array(pngBuf.buffer, pngBuf.byteOffset, pngBuf.byteLength), parsed.id).sha256;
      }
      artifactStore.savePlate(
        { ...parsed, svg: sanitized.svg, viewBox: sanitized.viewBox, photoUrl: photoSha256 ? `/api/artifacts/${parsed.id}/photo` : parsed.photoUrl, isPublic: true, isSeeded: true },
        { photoSha256 }
      );
      loaded += 1;
    } catch (err) {
      logger.warn({ err, slug: asset.slug }, 'Skipped malformed seeded plate JSON');
    }
  }
  return loaded;
}

function adaptSanitizedSvg(
  rawSvg: string,
  options?: { readonly diagramId?: string; readonly allowInternalMarkers?: boolean }
): SanitizedSvgSummary {
  const result = sanitizeSvg(rawSvg, options);
  const { x: vx, y: vy, width: vw, height: vh } = result.viewBox;
  const round2 = (n: number): number => Math.round(n * 100) / 100;
  const clusters: ClusterHint[] = result.finalizedClusters.slice(0, 64).map((c) => {
    const [minX, minY, maxX, maxY] = [
      round2(vx + (c.bboxNorm.minX / 1000) * vw),
      round2(vy + (c.bboxNorm.minY / 1000) * vh),
      round2(vx + (c.bboxNorm.maxX / 1000) * vw),
      round2(vy + (c.bboxNorm.maxY / 1000) * vh),
    ];
    return {
      id: c.id, tag: c.tag, bbox: { minX, minY, maxX, maxY },
      centroid: { x: round2((minX + maxX) / 2), y: round2((minY + maxY) / 2) },
      pathIds: [c.id], nonRendered: false, closed: c.closed, outerHint: c.outerHint, clockPos: c.clockPos,
      ...(c.strokeWidth !== undefined ? { strokeWidth: c.strokeWidth } : {}),
    };
  });
  return {
    svg: result.svg, viewBox: result.viewBox, clusters,
    clusterSummaryJson: result.clusterSummaryJson,
    textLabels: result.texts.map((item) => item.text),
    elementCount: result.elementCount,
  };
}

export function createBackendCoreRuntime(options: CreateBackendCoreOptions = {}): BackendCoreRuntime {
  const config = options.config ?? loadConfig();
  const logger = createLogger(config);
  const sqliteStore = new SqliteStore({ dbPath: config.dbPath });
  const artifactStore = new ArtifactStore(sqliteStore);

  if (options.hydrateSeedPlates ?? true) {
    const hydrated = hydrateSeededPlatesFromDisk(artifactStore, logger);
    if (hydrated > 0) logger.info({ hydrated }, 'Hydrated pre-baked offline Commons plates into SQLite');
  }
  if (config.nodeEnv === 'production' && config.stageHostSecret !== undefined && config.stageHostSecret.length < MIN_RECOMMENDED_STAGE_SECRET_LENGTH) {
    logger.warn('STAGE_HOST_SECRET is shorter than 32 characters: use a long random value, throttling alone cannot protect a guessable secret');
  }
  if (config.nodeEnv === 'production' && !config.judgePasscode) {
    logger.warn('JUDGE_PASSCODE is not set: generation, voice, and publish routes are open to any caller (rate limits only)');
  }

  const espressoService = options.espressoService ?? new EspressoService({
    baseUrl: config.espressoBaseUrl, apiKey: config.espressoApiKey, logger, allowHttpLocalhost: config.nodeEnv !== 'production',
  });
  const geminiService = options.geminiService ?? new GeminiTriadService({ apiKey: config.geminiApiKey, logger });
  const geminiLiveService = options.geminiLiveService ?? new GeminiLiveTokenService({ apiKey: config.geminiApiKey, logger });
  const tavilyService = options.tavilyService ?? new TavilyService({ apiKey: config.tavilyApiKey, logger });
  const gradiumService = options.gradiumService ?? new GradiumService({ apiKey: config.gradiumApiKey, logger });

  const resolveUpgradeSubject = createClientSubjectResolver({ trustedProxyCidrs: config.trustProxyCidrs });
  const experienceHub = createExperienceHub({
    stageHostSecret: config.stageHostSecret ?? '',
    allowedOrigins: config.allowedOrigins,
    allowMissingOrigin: config.nodeEnv !== 'production',
    resolveClientSubject: (req) => {
      const headers = new Map(Object.entries(req.headers));
      return resolveUpgradeSubject(
        { header: (name) => { const v = headers.get(name.toLowerCase()); return Array.isArray(v) ? v.join(',') : v; } },
        req.socket.remoteAddress
      );
    },
    logger,
  });

  const pendingPhotoShaByPlateId = new BoundedTtlMap<string>(EPHEMERAL_CACHE_MAX_ENTRIES, EPHEMERAL_CACHE_TTL_MS);
  const isJudgeAuthorized = (c: Context): boolean => isJudgeSessionAuthorized(c.req.header('cookie'), config.judgePasscode);
  let draining = false;
  let closed = false;

  const registerDefaultRateLimiters = (app: Hono): void => {
    const rl = (method: 'GET' | 'POST', maxRequests: number, keyPrefix: string) =>
      createRateLimitMiddleware({ windowMs: 60_000, maxRequests, trustedProxyCidrs: config.trustProxyCidrs, keyPrefix, skip: (c) => c.req.method !== method });
    const genPost = rl('POST', 20, 'post-gen');
    const voicePost = rl('POST', 90, 'post-voice');
    const skipNonPost = (c: Context): boolean => c.req.method !== 'POST';

    app.use('/api/*', rl('GET', 400, 'get-api'));
    app.use('/api/explore', genPost);
    app.use('/api/live/*', genPost);
    app.use('/api/voice/*', voicePost);
    app.use('/api/voice/transcribe', createConcurrencyLimitMiddleware({ maxConcurrent: 16, skip: skipNonPost }));
    app.use('/api/voice/speak', createConcurrencyLimitMiddleware({ maxConcurrent: 32, skip: skipNonPost }));
    app.use('/api/explore/query', voicePost);
    app.use('/api/auth/judge-unlock', rl('POST', 15, 'post-judge-auth'));
    app.use('/api/artifacts/publish', rl('POST', 25, 'post-publish'));
  };

  const app = createApp({
    nodeEnv: config.nodeEnv,
    allowedOrigins: config.allowedOrigins,
    judgePasscode: config.judgePasscode,
    checkReadiness:
      options.checkReadiness ??
      ((): ReadyzResponse => {
        const dbOk = sqliteStore.ping();
        const hub = experienceHub.getStats();
        return {
          ok: dbOk && !draining, db: dbOk ? 'ok' : 'error', draining,
          espressoQueueDepth: espressoService.queueDepth, espressoKeyStatus: espressoService.lastKeyHealthStatus,
          wsAudienceCount: hub.audienceCount, wsStageCount: hub.stageCount,
        };
      }),
    onErrorLog:
      options.onErrorLog ??
      ((err, path, status) => {
        if (status >= 500) logger.error({ err, path, status }, 'Unhandled server error');
        else logger.warn({ path, status }, 'Client request error');
      }),
    registerRateLimiters: options.registerRateLimiters ?? registerDefaultRateLimiters,
    registerExploreRoutes:
      options.registerExploreRoutes ??
      ((targetApp) =>
        registerExploreRoutes(targetApp, {
          gemini: geminiService,
          tavily: tavilyService,
          generateEspresso: async (input: EspressoGenerateRequest): Promise<EspressoGenerateResult> => {
            const out = await espressoService.generate(input);
            return {
              svg: out.rawSvg, photoBytes: out.photoBytes, generationMs: out.durationMs,
              ...(out.photoWidth !== undefined ? { photoWidth: out.photoWidth } : {}),
              ...(out.photoHeight !== undefined ? { photoHeight: out.photoHeight } : {}),
            };
          },
          sanitizeSvg: adaptSanitizedSvg,
          savePlate: (plate) => {
            try { artifactStore.savePlate(plate, { photoSha256: pendingPhotoShaByPlateId.get(plate.id) ?? null }); }
            finally { pendingPhotoShaByPlateId.delete(plate.id); }
          },
          getPlateById: (id) => artifactStore.getPlateByIdOrSlug(id),
          savePhotoBytes: (bytes, plateId) => {
            try {
              const saved = artifactStore.savePhotoBytes(bytes, plateId);
              pendingPhotoShaByPlateId.set(plateId, saved.sha256);
              return saved.photoUrl;
            } catch (err) {
              logger.warn({ err, plateId }, 'Failed to persist generated photo bytes');
              return null;
            }
          },
          isJudgeAuthorized,
          logger,
        })),
    registerVoiceRoutes:
      options.registerVoiceRoutes ??
      ((targetApp) => registerVoiceRoutes(targetApp, { gradium: gradiumService, geminiLive: geminiLiveService, isJudgeAuthorized, logger })),
    registerArtifactRoutes:
      options.registerArtifactRoutes ??
      ((targetApp) =>
        registerArtifactRoutes(targetApp, {
          getPlateByIdOrSlug: (idOrSlug) => artifactStore.getPlateByIdOrSlug(idOrSlug),
          readPhotoByPlateIdOrSlug: (idOrSlug) => artifactStore.readPhotoByPlateIdOrSlug(idOrSlug),
          publishPlate: (input) =>
            artifactStore.publishPlate({
              plateId: input.plateId, isPublic: input.isPublic,
              ...(input.title ? { title: input.title } : {}),
              ...(input.dedication ? { dedication: input.dedication } : {}),
            }),
          appOrigin: config.appOrigin, isJudgeAuthorized, logger,
        })),
    registerCommonsRoutes:
      options.registerCommonsRoutes ??
      ((targetApp) =>
        registerCommonsRoutes(targetApp, {
          listPublicPlates: (filter) => artifactStore.listPublicPlates(filter),
          getPlateBySlug: (slug) => artifactStore.getPlateBySlug(slug),
        })),
    registerOgAndStaticRoutes:
      options.registerOgAndStaticRoutes ??
      ((targetApp) =>
        registerOgAndStaticRoutes(targetApp, {
          getPlateByIdOrSlug: (idOrSlug) => artifactStore.getPlateByIdOrSlug(idOrSlug),
          appOrigin: config.appOrigin, webDistDir: config.webDistDir,
        })),
  });

  const closeResources = (): void => {
    if (closed) return;
    closed = true;
    sqliteStore.checkpointAndClose();
    if (typeof logger.flush === 'function') logger.flush();
  };

  return {
    config, logger, sqliteStore, artifactStore, espressoService, geminiService,
    geminiLiveService, tavilyService, gradiumService, experienceHub, app,
    markDraining: () => { draining = true; },
    closeResources,
  };
}

export function startServer(
  runtime: BackendCoreRuntime = createBackendCoreRuntime(),
  onBeforeShutdown?: () => void | Promise<void>
): StartedServer {
  const { config, logger, app, espressoService, experienceHub } = runtime;
  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    logger.info({ host: info.address, port: info.port, nodeEnv: config.nodeEnv, espressoConfigured: espressoService.isConfigured }, 'Fingertip server listening');
  });
  experienceHub.attach(server as unknown as UpgradeCapableHttpServer);

  if (espressoService.isConfigured) {
    void espressoService.checkKeyHealth()
      .then((health) => { if (health.status !== 'ok') logger.warn({ health }, 'Espresso key health check returned non-ok status'); })
      .catch((err: unknown) => logger.warn({ err }, 'Startup Espresso key health check failed'));
  }

  let shutdownPromise: Promise<void> | null = null;
  const shutdown = (signal = 'SIGTERM'): Promise<void> =>
    (shutdownPromise ??= (async () => {
      runtime.markDraining();
      logger.info({ signal }, 'Graceful shutdown initiated');
      try { await onBeforeShutdown?.(); } catch (err) { logger.warn({ err }, 'Pre-shutdown hook failed'); }
      try { await experienceHub.closeAll(); } catch (err) { logger.warn({ err }, 'ExperienceHub drain failed'); }
      await new Promise<void>((resolveClose) => {
        const timer = setTimeout(() => { logger.warn('HTTP server drain timed out; forcing resource cleanup'); resolveClose(); }, 10_000);
        timer.unref();
        server.close(() => { clearTimeout(timer); resolveClose(); });
      });
      runtime.closeResources();
      logger.info('Fingertip server shutdown complete');
    })());

  const handleSignal = (signal: NodeJS.Signals): void => { void shutdown(signal).finally(() => process.exit(0)); };
  process.once('SIGTERM', handleSignal);
  process.once('SIGINT', handleSignal);
  return { runtime, server, shutdown };
}

const invokedPath = process.argv.at(1);
if (invokedPath && resolve(invokedPath) === resolve(fileURLToPath(import.meta.url))) startServer();
