import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, type ServerType } from '@hono/node-server';
import type { Hono } from 'hono';
import type { ReadyzResponse } from '@fingertip/shared';
import { createApp, type ServerAppDeps } from './app.js';
import { loadConfig, type ServerConfig } from './config.js';
import { ArtifactStore } from './db/artifactStore.js';
import { SqliteStore } from './db/sqlite.js';
import { createLogger, type Logger } from './lib/logger.js';
import { createRateLimitMiddleware } from './middleware/rateLimit.js';
import { EspressoService } from './services/espresso.js';

export interface BackendCoreRuntime {
  readonly config: ServerConfig;
  readonly logger: Logger;
  readonly sqliteStore: SqliteStore;
  readonly artifactStore: ArtifactStore;
  readonly espressoService: EspressoService;
  readonly app: Hono;
  readonly isDraining: () => boolean;
  readonly markDraining: () => void;
  readonly closeResources: () => void;
}

export interface CreateBackendCoreOptions extends Partial<ServerAppDeps> {
  readonly config?: ServerConfig;
  readonly getWsCounts?: () => { audience: number; stage: number };
}

export function createBackendCoreRuntime(
  options: CreateBackendCoreOptions = {}
): BackendCoreRuntime {
  const config = options.config ?? loadConfig();
  const logger = createLogger(config);
  const sqliteStore = new SqliteStore({ dbPath: config.dbPath });
  const artifactStore = new ArtifactStore(sqliteStore, config.photosDir);
  const espressoService = new EspressoService({
    baseUrl: config.espressoBaseUrl,
    apiKey: config.espressoApiKey,
    logger,
    allowHttpLocalhost: config.nodeEnv !== 'production',
  });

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
    const wsCounts = options.getWsCounts?.() ?? { audience: 0, stage: 0 };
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
    registerExploreRoutes: options.registerExploreRoutes,
    registerLensRoutes: options.registerLensRoutes,
    registerMapsRoutes: options.registerMapsRoutes,
    registerVoiceRoutes: options.registerVoiceRoutes,
    registerArtifactRoutes: options.registerArtifactRoutes,
    registerCommonsRoutes: options.registerCommonsRoutes,
    registerOgAndStaticRoutes: options.registerOgAndStaticRoutes,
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
  const { config, logger, app, espressoService } = runtime;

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
