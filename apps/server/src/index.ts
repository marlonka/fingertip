import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, type ServerType } from '@hono/node-server';
import type { Context, Hono } from 'hono';
import {
  plateSlugSchema,
  type ReadyzResponse,
  type TactilePlate,
} from '@fingertip/shared';
import { createApp, isJudgeSessionAuthorized, type ServerAppDeps } from './app.js';
import { loadConfig, type ServerConfig } from './config.js';
import { ArtifactStore } from './db/artifactStore.js';
import { SqliteStore } from './db/sqlite.js';
import { createLogger, type Logger } from './lib/logger.js';
import { registerOgAndStaticRoutes } from './middleware/ogMeta.js';
import { createRateLimitMiddleware } from './middleware/rateLimit.js';
import { registerArtifactRoutes } from './routes/artifacts.js';
import { registerCommonsRoutes } from './routes/commons.js';
import {
  registerExploreRoutes,
  type EspressoGenerateRequest,
  type EspressoGenerateResult,
  type SanitizedSvgSummary,
} from './routes/explore.js';
import { registerLensRoutes } from './routes/lens.js';
import { registerMapsRoutes } from './routes/maps.js';
import { registerVoiceRoutes } from './routes/voice.js';
import { sanitizeSvg } from './security/svgSanitizer.js';
import { EspressoService } from './services/espresso.js';
import { GeminiTriadService, type ClusterHint } from './services/gemini.js';
import { GradiumService } from './services/gradium.js';
import { TavilyService } from './services/tavily.js';
import {
  createExperienceHub,
  type ExperienceHub,
  type UpgradeCapableHttpServer,
} from './ws/experienceHub.js';

export interface BackendCoreRuntime {
  readonly config: ServerConfig;
  readonly logger: Logger;
  readonly sqliteStore: SqliteStore;
  readonly artifactStore: ArtifactStore;
  readonly espressoService: EspressoService;
  readonly geminiService: GeminiTriadService;
  readonly tavilyService: TavilyService;
  readonly gradiumService: GradiumService;
  readonly experienceHub: ExperienceHub;
  readonly app: Hono;
  readonly isDraining: () => boolean;
  readonly markDraining: () => void;
  readonly closeResources: () => void;
}

export interface CreateBackendCoreOptions extends Partial<ServerAppDeps> {
  readonly config?: ServerConfig;
  readonly getWsCounts?: () => { audience: number; stage: number };
  readonly espressoService?: EspressoService;
  readonly geminiService?: GeminiTriadService;
  readonly tavilyService?: TavilyService;
  readonly gradiumService?: GradiumService;
  readonly hydrateSeedPlates?: boolean;
}

const EPHEMERAL_CACHE_MAX_ENTRIES = 256;
const EPHEMERAL_CACHE_TTL_MS = 15 * 60 * 1000;

interface ExpiringEntry<V> {
  readonly value: V;
  readonly expiresAtMs: number;
}

class BoundedTtlMap<V> {
  private readonly entries = new Map<string, ExpiringEntry<V>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = EPHEMERAL_CACHE_MAX_ENTRIES, ttlMs = EPHEMERAL_CACHE_TTL_MS) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAtMs <= nowMs) {
        this.entries.delete(key);
      }
    }
  }

  set(key: string, value: V): void {
    const nowMs = Date.now();
    this.pruneExpired(nowMs);
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, { value, expiresAtMs: nowMs + this.ttlMs });
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAtMs <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  delete(key: string): void {
    this.entries.delete(key);
  }
}

interface StaticSeedPlateAsset {
  readonly slug: string;
  readonly distJsonUrl: URL;
  readonly publicJsonUrl: URL;
  readonly distPngUrl: URL;
  readonly publicPngUrl: URL;
}

const STATIC_SEED_PLATES: readonly StaticSeedPlateAsset[] = [
  {
    slug: 'human-heart',
    distJsonUrl: new URL('../../web/dist/plates/human-heart.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/human-heart.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/human-heart.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/human-heart.png', import.meta.url),
  },
  {
    slug: 'acoustic-guitar',
    distJsonUrl: new URL('../../web/dist/plates/acoustic-guitar.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/acoustic-guitar.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/acoustic-guitar.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/acoustic-guitar.png', import.meta.url),
  },
  {
    slug: 'berlin-mitte',
    distJsonUrl: new URL('../../web/dist/plates/berlin-mitte.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/berlin-mitte.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/berlin-mitte.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/berlin-mitte.png', import.meta.url),
  },
  {
    slug: 'renewable-chart',
    distJsonUrl: new URL('../../web/dist/plates/renewable-chart.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/renewable-chart.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/renewable-chart.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/renewable-chart.png', import.meta.url),
  },
  {
    slug: 'brandenburg-gate',
    distJsonUrl: new URL('../../web/dist/plates/brandenburg-gate.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/brandenburg-gate.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/brandenburg-gate.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/brandenburg-gate.png', import.meta.url),
  },
  {
    slug: 'berlin-tv-tower',
    distJsonUrl: new URL('../../web/dist/plates/berlin-tv-tower.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/berlin-tv-tower.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/berlin-tv-tower.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/berlin-tv-tower.png', import.meta.url),
  },
  {
    slug: 'plant-cell',
    distJsonUrl: new URL('../../web/dist/plates/plant-cell.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/plant-cell.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/plant-cell.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/plant-cell.png', import.meta.url),
  },
  {
    slug: 'solar-system',
    distJsonUrl: new URL('../../web/dist/plates/solar-system.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/solar-system.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/solar-system.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/solar-system.png', import.meta.url),
  },
  {
    slug: 'espresso-machine',
    distJsonUrl: new URL('../../web/dist/plates/espresso-machine.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/espresso-machine.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/espresso-machine.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/espresso-machine.png', import.meta.url),
  },
  {
    slug: 'dna-double-helix',
    distJsonUrl: new URL('../../web/dist/plates/dna-double-helix.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/dna-double-helix.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/dna-double-helix.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/dna-double-helix.png', import.meta.url),
  },
  {
    slug: 'water-cycle',
    distJsonUrl: new URL('../../web/dist/plates/water-cycle.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/water-cycle.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/water-cycle.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/water-cycle.png', import.meta.url),
  },
  {
    slug: 'germany-map',
    distJsonUrl: new URL('../../web/dist/plates/germany-map.json', import.meta.url),
    publicJsonUrl: new URL('../../web/public/plates/germany-map.json', import.meta.url),
    distPngUrl: new URL('../../web/dist/plates/germany-map.png', import.meta.url),
    publicPngUrl: new URL('../../web/public/plates/germany-map.png', import.meta.url),
  },
];

function hydrateSeededPlatesFromDisk(artifactStore: ArtifactStore, logger: Logger): number {
  let loaded = 0;
  for (const asset of STATIC_SEED_PLATES) {
    if (artifactStore.getPlateBySlug(asset.slug)) {
      continue;
    }
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
    const hasDistJson = existsSync(asset.distJsonUrl);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
    const hasPublicJson = !hasDistJson && existsSync(asset.publicJsonUrl);
    const jsonUrl = hasDistJson ? asset.distJsonUrl : hasPublicJson ? asset.publicJsonUrl : null;
    if (!jsonUrl) {
      continue;
    }

    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
      const raw = readFileSync(jsonUrl, 'utf8');
      const parsed = JSON.parse(raw) as TactilePlate;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.slug !== 'string') {
        continue;
      }
      if (!plateSlugSchema.safeParse(parsed.slug).success) {
        continue;
      }

      const sanitized = sanitizeSvg(parsed.svg, { diagramId: parsed.slug });
      let photoSha256: string | null = null;
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
      const hasDistPng = existsSync(asset.distPngUrl);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
      const hasPublicPng = !hasDistPng && existsSync(asset.publicPngUrl);
      const pngUrl = hasDistPng ? asset.distPngUrl : hasPublicPng ? asset.publicPngUrl : null;
      if (pngUrl) {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time URL allowlist (STATIC_SEED_PLATES).
        const pngBuf = readFileSync(pngUrl);
        const pngBytes = new Uint8Array(pngBuf.buffer, pngBuf.byteOffset, pngBuf.byteLength);
        const savedPhoto = artifactStore.savePhotoBytes(pngBytes, parsed.id);
        photoSha256 = savedPhoto.sha256;
      }

      artifactStore.savePlate(
        {
          ...parsed,
          svg: sanitized.svg,
          viewBox: sanitized.viewBox,
          photoUrl: photoSha256 ? `/api/artifacts/${parsed.id}/photo` : parsed.photoUrl,
          isPublic: true,
          isSeeded: true,
        },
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
  const vb = result.viewBox;
  const toSvgX = (nx: number): number => Math.round((vb.x + (nx / 1000) * vb.width) * 100) / 100;
  const toSvgY = (ny: number): number => Math.round((vb.y + (ny / 1000) * vb.height) * 100) / 100;
  const clusters: ClusterHint[] = [];
  for (const elem of result.elements) {
    if (!elem.bboxNorm || !elem.id) {
      continue;
    }
    const minX = toSvgX(elem.bboxNorm.minX);
    const minY = toSvgY(elem.bboxNorm.minY);
    const maxX = toSvgX(elem.bboxNorm.maxX);
    const maxY = toSvgY(elem.bboxNorm.maxY);
    clusters.push({
      id: elem.id,
      tag: elem.tag,
      ...(elem.text ? { text: elem.text } : {}),
      bbox: { minX, minY, maxX, maxY },
      centroid: {
        x: Math.round(((minX + maxX) / 2) * 100) / 100,
        y: Math.round(((minY + maxY) / 2) * 100) / 100,
      },
      pathIds: [elem.id],
      nonRendered: elem.nonRendered,
    });
  }
  return {
    svg: result.svg,
    viewBox: result.viewBox,
    clusters,
    clusterSummaryJson: result.clusterSummaryJson,
    textLabels: result.texts.map((item) => item.text),
    elementCount: result.elementCount,
  };
}

export function createBackendCoreRuntime(
  options: CreateBackendCoreOptions = {}
): BackendCoreRuntime {
  const config = options.config ?? loadConfig();
  const logger = createLogger(config);
  const sqliteStore = new SqliteStore({ dbPath: config.dbPath });
  const artifactStore = new ArtifactStore(sqliteStore);

  if (options.hydrateSeedPlates ?? true) {
    const hydrated = hydrateSeededPlatesFromDisk(artifactStore, logger);
    if (hydrated > 0) {
      logger.info({ hydrated }, 'Hydrated pre-baked offline Commons plates into SQLite');
    }
  }

  const espressoService =
    options.espressoService ??
    new EspressoService({
      baseUrl: config.espressoBaseUrl,
      apiKey: config.espressoApiKey,
      logger,
      allowHttpLocalhost: config.nodeEnv !== 'production',
    });

  const geminiService =
    options.geminiService ??
    new GeminiTriadService({
      apiKey: config.geminiApiKey,
      logger,
    });

  const tavilyService =
    options.tavilyService ??
    new TavilyService({
      apiKey: config.tavilyApiKey,
      logger,
    });

  const gradiumService =
    options.gradiumService ??
    new GradiumService({
      apiKey: config.gradiumApiKey,
      logger,
    });

  const experienceHub = createExperienceHub({
    stageHostSecret: config.stageHostSecret ?? '',
    allowedOrigins: config.allowedOrigins,
    allowMissingOrigin: config.nodeEnv !== 'production',
    logger,
  });

  // Tracks photo SHA digests when savePhotoBytes runs right before savePlate (bounded + 15m TTL)
  const pendingPhotoShaByPlateId = new BoundedTtlMap<string>();
  const capturePromptById = new BoundedTtlMap<string>();

  const generateEspressoAdapter = async (
    input: EspressoGenerateRequest
  ): Promise<EspressoGenerateResult> => {
    const out = await espressoService.generate(input);
    return {
      svg: out.rawSvg,
      photoBytes: out.photoBytes,
      ...(out.photoWidth !== undefined ? { photoWidth: out.photoWidth } : {}),
      ...(out.photoHeight !== undefined ? { photoHeight: out.photoHeight } : {}),
      generationMs: out.durationMs,
    };
  };

  const savePhotoBytesAdapter = (bytes: Uint8Array, plateId: string): string | null => {
    try {
      const saved = artifactStore.savePhotoBytes(bytes, plateId);
      pendingPhotoShaByPlateId.set(plateId, saved.sha256);
      return saved.photoUrl;
    } catch (err) {
      logger.warn({ err, plateId }, 'Failed to persist generated photo bytes');
      return null;
    }
  };

  const savePlateAdapter = (plate: TactilePlate): void => {
    const photoSha256 = pendingPhotoShaByPlateId.get(plate.id) ?? null;
    try {
      artifactStore.savePlate(plate, { photoSha256 });
    } finally {
      pendingPhotoShaByPlateId.delete(plate.id);
    }
  };

  const isJudgeAuthorized = (c: Context): boolean =>
    isJudgeSessionAuthorized(c.req.header('cookie'), config.judgePasscode);

  let draining = false;
  let closed = false;

  const registerDefaultRateLimiters = (app: Hono): void => {
    // Venue-NAT burst limiter for 300 auditorium phones reading commons/artifacts
    const venueReadLimiter = createRateLimitMiddleware({
      windowMs: 60_000,
      maxRequests: 400,
      trustedProxyCidrs: config.trustProxyCidrs,
      keyPrefix: 'get-api',
      skip: (c) => c.req.method !== 'GET',
    });

    // Strict per-IP cap on billable AI / voice generation POST endpoints (12-25/min)
    const billablePostLimiter = createRateLimitMiddleware({
      windowMs: 60_000,
      maxRequests: 20,
      trustedProxyCidrs: config.trustProxyCidrs,
      keyPrefix: 'post-billable',
      skip: (c) => c.req.method !== 'POST',
    });

    // Brute-force protection on judge passcode unlock
    const judgeUnlockLimiter = createRateLimitMiddleware({
      windowMs: 60_000,
      maxRequests: 15,
      trustedProxyCidrs: config.trustProxyCidrs,
      keyPrefix: 'post-judge-auth',
      skip: (c) => c.req.method !== 'POST',
    });

    // Artifact publish limiter
    const publishLimiter = createRateLimitMiddleware({
      windowMs: 60_000,
      maxRequests: 25,
      trustedProxyCidrs: config.trustProxyCidrs,
      keyPrefix: 'post-publish',
      skip: (c) => c.req.method !== 'POST',
    });

    app.use('/api/*', venueReadLimiter);
    app.use('/api/explore', billablePostLimiter);
    app.use('/api/explore/*', billablePostLimiter);
    app.use('/api/lens/*', billablePostLimiter);
    app.use('/api/maps/*', billablePostLimiter);
    app.use('/api/voice/*', billablePostLimiter);
    app.use('/api/auth/judge-unlock', judgeUnlockLimiter);
    app.use('/api/artifacts/publish', publishLimiter);
  };

  const checkReadiness = (): ReadyzResponse => {
    const dbOk = sqliteStore.ping();
    const hubStats = experienceHub.getStats();
    const wsCounts = options.getWsCounts?.() ?? {
      audience: hubStats.audienceCount,
      stage: hubStats.stageCount,
    };
    return {
      ok: dbOk && !draining,
      db: dbOk ? 'ok' : 'error',
      draining,
      espressoQueueDepth: espressoService.queueDepth,
      espressoKeyStatus: espressoService.lastKeyHealthStatus,
      wsAudienceCount: wsCounts.audience,
      wsStageCount: wsCounts.stage,
    };
  };

  const app = createApp({
    nodeEnv: config.nodeEnv,
    allowedOrigins: config.allowedOrigins,
    judgePasscode: config.judgePasscode,
    checkReadiness: options.checkReadiness ?? checkReadiness,
    onErrorLog:
      options.onErrorLog ??
      ((err, path, status) => {
        if (status >= 500) {
          logger.error({ err, path, status }, 'Unhandled server error');
        } else {
          logger.warn({ path, status }, 'Client request error');
        }
      }),
    registerRateLimiters: options.registerRateLimiters ?? registerDefaultRateLimiters,
    registerExploreRoutes:
      options.registerExploreRoutes ??
      ((targetApp) => {
        registerExploreRoutes(targetApp, {
          gemini: geminiService,
          tavily: tavilyService,
          generateEspresso: generateEspressoAdapter,
          sanitizeSvg: adaptSanitizedSvg,
          savePlate: savePlateAdapter,
          getPlateById: (plateId) => artifactStore.getPlateByIdOrSlug(plateId),
          savePhotoBytes: savePhotoBytesAdapter,
          isJudgeAuthorized,
          logger,
        });
      }),
    registerLensRoutes:
      options.registerLensRoutes ??
      ((targetApp) => {
        registerLensRoutes(targetApp, {
          gemini: geminiService,
          generateEspresso: generateEspressoAdapter,
          sanitizeSvg: adaptSanitizedSvg,
          savePlate: savePlateAdapter,
          saveCapture: (input) => {
            const saved = artifactStore.saveCapture(input.bytes);
            if (input.prompt) {
              capturePromptById.set(saved.id, input.prompt);
            }
            return saved.id;
          },
          getCapture: (captureId) => {
            const record = artifactStore.getCapture(captureId);
            if (!record) {
              return null;
            }
            const prompt = capturePromptById.get(record.id);
            return {
              captureId: record.id,
              bytes: record.bytes,
              mimeType: record.mimeType,
              ...(prompt ? { prompt } : {}),
              createdAt: record.createdAt,
            };
          },
          savePhotoBytes: savePhotoBytesAdapter,
          isJudgeAuthorized,
          logger,
        });
      }),
    registerMapsRoutes:
      options.registerMapsRoutes ??
      ((targetApp) => {
        registerMapsRoutes(targetApp, {
          gemini: geminiService,
          tavily: tavilyService,
          generateEspresso: generateEspressoAdapter,
          sanitizeSvg: adaptSanitizedSvg,
          savePlate: savePlateAdapter,
          isJudgeAuthorized,
          logger,
        });
      }),
    registerVoiceRoutes:
      options.registerVoiceRoutes ??
      ((targetApp) => {
        registerVoiceRoutes(targetApp, {
          gradium: gradiumService,
          gemini: geminiService,
          isJudgeAuthorized,
          logger,
        });
      }),
    registerArtifactRoutes:
      options.registerArtifactRoutes ??
      ((targetApp) => {
        registerArtifactRoutes(targetApp, {
          getPlateByIdOrSlug: (idOrSlug) => artifactStore.getPlateByIdOrSlug(idOrSlug),
          readPhotoBytes: (idOrSlug, plate) =>
            artifactStore.readPhotoBytes(plate.id) ?? artifactStore.readPhotoBytes(idOrSlug),
          publishPlate: (input) =>
            artifactStore.publishPlate({
              plateId: input.plateId,
              ...(input.title ? { title: input.title } : {}),
              ...(input.dedication ? { dedication: input.dedication } : {}),
              isPublic: input.isPublic,
            }),
          appOrigin: config.appOrigin,
          logger,
        });
      }),
    registerCommonsRoutes:
      options.registerCommonsRoutes ??
      ((targetApp) => {
        registerCommonsRoutes(targetApp, {
          listPublicPlates: (filter) => artifactStore.listPublicPlates(filter),
          getPlateBySlug: (slug) => artifactStore.getPlateBySlug(slug),
        });
      }),
    registerOgAndStaticRoutes:
      options.registerOgAndStaticRoutes ??
      ((targetApp) => {
        registerOgAndStaticRoutes(targetApp, {
          getPlateByIdOrSlug: (idOrSlug) => artifactStore.getPlateByIdOrSlug(idOrSlug),
          appOrigin: config.appOrigin,
          webDistDir: config.webDistDir,
        });
      }),
  });

  const closeResources = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    sqliteStore.checkpointAndClose();
    if (typeof logger.flush === 'function') {
      logger.flush();
    }
  };

  return {
    config,
    logger,
    sqliteStore,
    artifactStore,
    espressoService,
    geminiService,
    tavilyService,
    gradiumService,
    experienceHub,
    app,
    isDraining: () => draining,
    markDraining: () => {
      draining = true;
    },
    closeResources,
  };
}

export interface StartedServer {
  readonly runtime: BackendCoreRuntime;
  readonly server: ServerType;
  readonly shutdown: (signal?: string) => Promise<void>;
}

export function startServer(
  runtime: BackendCoreRuntime = createBackendCoreRuntime(),
  onBeforeShutdown?: () => void | Promise<void>
): StartedServer {
  const { config, logger, app, espressoService, experienceHub } = runtime;

  const server = serve(
    {
      fetch: app.fetch,
      hostname: config.host,
      port: config.port,
    },
    (info) => {
      logger.info(
        {
          host: info.address,
          port: info.port,
          nodeEnv: config.nodeEnv,
          espressoConfigured: espressoService.isConfigured,
        },
        'Fingertip server listening'
      );
    }
  );

  // Attach /ws/experience (300-phone N->1) and /ws/stage (timingSafeEqual auth)
  experienceHub.attach(server as unknown as UpgradeCapableHttpServer);

  // Non-blocking startup Espresso 48h key expiry probe
  if (espressoService.isConfigured) {
    void espressoService
      .checkKeyHealth()
      .then((health) => {
        if (health.status !== 'ok') {
          logger.warn({ health }, 'Espresso key health check returned non-ok status');
        }
      })
      .catch((err: unknown) => {
        logger.warn({ err }, 'Startup Espresso key health check failed');
      });
  }

  let shutdownPromise: Promise<void> | null = null;

  const shutdown = (signal = 'SIGTERM'): Promise<void> => {
    if (shutdownPromise) {
      return shutdownPromise;
    }
    shutdownPromise = (async () => {
      runtime.markDraining();
      logger.info({ signal }, 'Graceful shutdown initiated');

      if (onBeforeShutdown) {
        try {
          await onBeforeShutdown();
        } catch (err) {
          logger.warn({ err }, 'Pre-shutdown hook failed');
        }
      }

      try {
        await experienceHub.closeAll();
      } catch (err) {
        logger.warn({ err }, 'ExperienceHub drain failed');
      }

      await new Promise<void>((resolveClose) => {
        const forceTimer = setTimeout(() => {
          logger.warn('HTTP server drain timed out; forcing resource cleanup');
          resolveClose();
        }, 10_000);
        forceTimer.unref();

        server.close(() => {
          clearTimeout(forceTimer);
          resolveClose();
        });
      });

      runtime.closeResources();
      logger.info('Fingertip server shutdown complete');
    })();
    return shutdownPromise;
  };

  const handleSignal = (signal: NodeJS.Signals): void => {
    void shutdown(signal).finally(() => {
      process.exit(0);
    });
  };

  process.once('SIGTERM', handleSignal);
  process.once('SIGINT', handleSignal);

  return { runtime, server, shutdown };
}

function isDirectEntrypoint(): boolean {
  const invoked = process.argv.at(1);
  if (!invoked) {
    return false;
  }
  return resolve(invoked) === resolve(fileURLToPath(import.meta.url));
}

if (isDirectEntrypoint()) {
  startServer();
}
