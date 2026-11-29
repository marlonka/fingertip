import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  EXPERIENCE_WS_LIMITS,
  TACTILE_CONSTANTS,
  audienceClientMessageSchema,
  stageHostMessageSchema,
  type AudienceServerMessage,
  type ExperiencePhase,
  type HapticTelemetryKind,
  type StageHandSample,
  type StageServerMessage,
} from '@fingertip/shared';
import { constantTimeEquals } from '../app.js';
import type { AppLogger } from '../lib/logger.js';

export interface ExperienceHubDeps {
  readonly stageHostSecret: string;
  readonly allowedOrigins: readonly string[];
  readonly allowMissingOrigin?: boolean;
  readonly initialPlateSlug?: string;
  readonly initialPhase?: ExperiencePhase;
  readonly initialBpm?: number;
  readonly maxAudienceSockets?: number;
  readonly maxStageSockets?: number;
  /** Wrong stage credentials tolerated per client within the window before upgrades are refused. */
  readonly maxStageAuthFailures?: number;
  readonly stageAuthFailureWindowMs?: number;
  /** Proxy-aware client identity for throttling; defaults to the socket's remote address. */
  readonly resolveClientSubject?: (req: IncomingMessage) => string;
  readonly logger?: AppLogger;
}

const DEFAULT_MAX_STAGE_AUTH_FAILURES = 10;
const DEFAULT_STAGE_AUTH_FAILURE_WINDOW_MS = 60_000;
const MAX_TRACKED_STAGE_AUTH_SUBJECTS = 5_000;

export interface ExperienceHubStats {
  readonly audienceCount: number;
  readonly stageCount: number;
  readonly authenticatedStageCount: number;
  readonly activeTouchCount: number;
  readonly phase: ExperiencePhase;
  readonly plateSlug: string;
  readonly bpm: number;
  readonly dominantRegionId?: string;
  readonly draining: boolean;
}

export interface UpgradeCapableHttpServer {
  on(
    event: 'upgrade',
    listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void
  ): unknown;
  off?(
    event: 'upgrade',
    listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void
  ): unknown;
  removeListener?(
    event: 'upgrade',
    listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void
  ): unknown;
}

export interface ExperienceHub {
  attach(httpServer: UpgradeCapableHttpServer): void;
  getStats(): ExperienceHubStats;
  closeAll(): Promise<void>;
}

interface AudienceClientState {
  readonly participantId: string;
  x: number;
  y: number;
  active: boolean;
  regionId?: string;
  velocity: number;
  hapticKind: HapticTelemetryKind;
  lastAcceptedTouchMs: number;
  lastJoinReplyMs: number;
  rateWindowStartMs: number;
  framesInWindow: number;
  invalidStrikes: number;
  isAlive: boolean;
}

interface StageClientState {
  readonly id: string;
  authenticated: boolean;
  authTimer: ReturnType<typeof setTimeout> | null;
  isAlive: boolean;
}

const MIN_TOUCH_INTERVAL_MS = Math.floor(1_000 / EXPERIENCE_WS_LIMITS.CLIENT_SEND_HZ); // 83ms (<= 12Hz)
const AUDIENCE_RATE_WINDOW_MS = 1_000;
const AUDIENCE_MAX_FRAMES_PER_WINDOW = 30;
const AUDIENCE_MAX_INVALID_STRIKES = 5;
const AUDIENCE_MIN_JOIN_REPLY_MS = 1_000;
const STAGE_BROADCAST_INTERVAL_MS = Math.floor(1_000 / EXPERIENCE_WS_LIMITS.STAGE_BROADCAST_HZ); // 33ms (<= 30Hz)
const STAGE_HEARTBEAT_MS = 1_000;
const AUDIENCE_COUNT_BROADCAST_MS = 1_000;
const PING_INTERVAL_MS = 25_000;
const CLOSE_DRAIN_TIMEOUT_MS = 1_500;
const MAX_STAGE_BUFFERED_BYTES = 256 * 1024;
const MAX_AUDIENCE_BUFFERED_BYTES = 64 * 1024;

const FORBIDDEN_STAGE_QUERY_PARAMS: ReadonlySet<string> = new Set([
  'token',
  'secret',
  'auth',
  'key',
  'password',
]);

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  if (!socket.destroyed) {
    socket.write(
      `HTTP/1.1 ${String(statusCode)} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`
    );
    socket.destroy();
  }
}

function rawDataToUtf8(data: RawData): string | null {
  if (typeof data === 'string') {
    return Buffer.byteLength(data, 'utf8') <= EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES ? data : null;
  }
  if (Buffer.isBuffer(data)) {
    return data.byteLength <= EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES ? data.toString('utf8') : null;
  }
  if (Array.isArray(data)) {
    let total = 0;
    for (const chunk of data) {
      total += chunk.byteLength;
      if (total > EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES) {
        return null;
      }
    }
    return Buffer.concat(data, total).toString('utf8');
  }
  if (data.byteLength > EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES) {
    return null;
  }
  return Buffer.from(data).toString('utf8');
}

function quantizeCoord(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 1_000) / 1_000;
}

function safeSendJson(
  ws: WebSocket,
  payload: string,
  maxBufferedBytes: number
): void {
  if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > maxBufferedBytes) {
    return;
  }
  try {
    ws.send(payload);
  } catch {
    // Socket closed mid-send; close listener handles cleanup
  }
}

function hasForbiddenStageQueryParam(searchParams: URLSearchParams): boolean {
  for (const paramName of searchParams.keys()) {
    if (FORBIDDEN_STAGE_QUERY_PARAMS.has(paramName.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export function createExperienceHub(deps: ExperienceHubDeps): ExperienceHub {
  const expectedStageCredential = deps.stageHostSecret.trim();
  const allowedOriginSet = new Set<string>(deps.allowedOrigins.map((origin) => origin.trim()));
  const allowMissingOrigin = deps.allowMissingOrigin === true;
  const maxAudienceSockets = deps.maxAudienceSockets ?? EXPERIENCE_WS_LIMITS.MAX_AUDIENCE_SOCKETS;
  const maxStageSockets = deps.maxStageSockets ?? EXPERIENCE_WS_LIMITS.MAX_STAGE_SOCKETS;
  const maxStageAuthFailures = Math.max(
    1,
    deps.maxStageAuthFailures ?? DEFAULT_MAX_STAGE_AUTH_FAILURES
  );
  const stageAuthFailureWindowMs = Math.max(
    1_000,
    deps.stageAuthFailureWindowMs ?? DEFAULT_STAGE_AUTH_FAILURE_WINDOW_MS
  );
  const resolveClientSubject =
    deps.resolveClientSubject ?? ((req: IncomingMessage) => req.socket.remoteAddress ?? 'unknown');
  // Wrong-credential counts per client, so the stage secret cannot be guessed at connection speed
  const stageAuthFailures = new Map<string, { count: number; resetAtMs: number }>();

  function isStageAuthThrottled(subject: string): boolean {
    const entry = stageAuthFailures.get(subject);
    if (!entry) {
      return false;
    }
    if (entry.resetAtMs <= Date.now()) {
      stageAuthFailures.delete(subject);
      return false;
    }
    return entry.count >= maxStageAuthFailures;
  }

  function recordStageAuthFailure(subject: string): void {
    const nowMs = Date.now();
    const entry = stageAuthFailures.get(subject);
    if (entry && entry.resetAtMs > nowMs) {
      entry.count += 1;
      return;
    }
    if (stageAuthFailures.size >= MAX_TRACKED_STAGE_AUTH_SUBJECTS) {
      for (const [key, tracked] of stageAuthFailures) {
        if (tracked.resetAtMs <= nowMs) {
          stageAuthFailures.delete(key);
        }
      }
      if (stageAuthFailures.size >= MAX_TRACKED_STAGE_AUTH_SUBJECTS) {
        const oldestKey = stageAuthFailures.keys().next().value;
        if (oldestKey !== undefined) {
          stageAuthFailures.delete(oldestKey);
        }
      }
    }
    stageAuthFailures.set(subject, { count: 1, resetAtMs: nowMs + stageAuthFailureWindowMs });
  }

  let currentPhase: ExperiencePhase = deps.initialPhase ?? 'lobby';
  let currentPlateSlug = deps.initialPlateSlug ?? 'human-heart';
  let currentBpm = deps.initialBpm ?? TACTILE_CONSTANTS.RESTING_BPM;
  let draining = false;
  let dirty = false;
  let countDirty = false;
  let lastStageBroadcastMs = 0;

  const audienceClients = new Map<WebSocket, AudienceClientState>();
  const stageClients = new Map<WebSocket, StageClientState>();

  const audienceWss = new WebSocketServer({
    noServer: true,
    maxPayload: EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES,
  });

  const stageWss = new WebSocketServer({
    noServer: true,
    maxPayload: EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES,
  });

  let attachedServer: UpgradeCapableHttpServer | null = null;
  let stageTickTimer: ReturnType<typeof setInterval> | null = null;
  let audienceCountTimer: ReturnType<typeof setInterval> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  function computeConstellationSnapshot(): {
    hands: StageHandSample[];
    activeTouchCount: number;
    dominantRegionId?: string;
  } {
    const hands: StageHandSample[] = [];
    const regionCounts = new Map<string, number>();
    let activeTouchCount = 0;

    for (const client of audienceClients.values()) {
      if (!client.active) {
        continue;
      }
      activeTouchCount += 1;
      hands.push({
        id: client.participantId,
        x: client.x,
        y: client.y,
        active: true,
        ...(client.regionId !== undefined ? { regionId: client.regionId } : {}),
        velocity: client.velocity,
        hapticKind: client.hapticKind,
      });

      if (client.regionId !== undefined && client.regionId.length > 0) {
        const nextCount = (regionCounts.get(client.regionId) ?? 0) + 1;
        regionCounts.set(client.regionId, nextCount);
      }
    }

    let dominantRegionId: string | undefined;
    let dominantCount = 0;
    for (const [regionId, count] of regionCounts.entries()) {
      if (
        count > dominantCount ||
        (count === dominantCount &&
          dominantRegionId !== undefined &&
          regionId.localeCompare(dominantRegionId) < 0)
      ) {
        dominantCount = count;
        dominantRegionId = regionId;
      }
    }

    return {
      hands,
      activeTouchCount,
      ...(dominantRegionId !== undefined ? { dominantRegionId } : {}),
    };
  }

  function buildConstellationTick(nowMs: number): StageServerMessage {
    const snapshot = computeConstellationSnapshot();
    return {
      type: 'constellation_tick',
      serverTimeMs: nowMs,
      phase: currentPhase,
      plateSlug: currentPlateSlug,
      bpm: currentBpm,
      participantCount: audienceClients.size,
      activeTouchCount: snapshot.activeTouchCount,
      ...(snapshot.dominantRegionId !== undefined
        ? { dominantRegionId: snapshot.dominantRegionId }
        : {}),
      hands: snapshot.hands,
    };
  }

  function countAuthenticatedStageClients(): number {
    let count = 0;
    for (const state of stageClients.values()) {
      if (state.authenticated) {
        count += 1;
      }
    }
    return count;
  }

  function broadcastAudienceMessage(message: AudienceServerMessage): void {
    if (audienceClients.size === 0) {
      return;
    }
    const serialized = JSON.stringify(message);
    for (const ws of audienceClients.keys()) {
      safeSendJson(ws, serialized, MAX_AUDIENCE_BUFFERED_BYTES);
    }
  }

  function flushStageConstellation(force: boolean): void {
    if (stageClients.size === 0) {
      return;
    }
    const now = Date.now();
    if (!force && !dirty && now - lastStageBroadcastMs < STAGE_HEARTBEAT_MS) {
      return;
    }

    let hasOpenAuthedStage = false;
    for (const [ws, state] of stageClients.entries()) {
      if (state.authenticated && ws.readyState === WebSocket.OPEN) {
        hasOpenAuthedStage = true;
        break;
      }
    }

    if (!hasOpenAuthedStage) {
      return;
    }

    const serialized = JSON.stringify(buildConstellationTick(now));
    for (const [ws, state] of stageClients.entries()) {
      if (state.authenticated) {
        safeSendJson(ws, serialized, MAX_STAGE_BUFFERED_BYTES);
      }
    }

    dirty = false;
    lastStageBroadcastMs = now;
  }

  function flushAudienceCounts(): void {
    if (!countDirty || audienceClients.size === 0) {
      countDirty = false;
      return;
    }
    let activeTouchCount = 0;
    for (const client of audienceClients.values()) {
      if (client.active) {
        activeTouchCount += 1;
      }
    }
    broadcastAudienceMessage({
      type: 'count',
      participantCount: audienceClients.size,
      activeTouchCount,
    });
    countDirty = false;
  }

  function startTimers(): void {
    if (stageTickTimer === null) {
      stageTickTimer = setInterval(() => {
        flushStageConstellation(false);
      }, STAGE_BROADCAST_INTERVAL_MS);
      stageTickTimer.unref();
    }

    if (audienceCountTimer === null) {
      audienceCountTimer = setInterval(() => {
        flushAudienceCounts();
      }, AUDIENCE_COUNT_BROADCAST_MS);
      audienceCountTimer.unref();
    }

    if (pingTimer === null) {
      pingTimer = setInterval(() => {
        for (const [ws, state] of audienceClients.entries()) {
          if (!state.isAlive) {
            ws.terminate();
            audienceClients.delete(ws);
            dirty = true;
            countDirty = true;
            continue;
          }
          state.isAlive = false;
          if (ws.readyState === WebSocket.OPEN) {
            ws.ping();
          }
        }
        for (const [ws, state] of stageClients.entries()) {
          if (!state.isAlive) {
            if (state.authTimer !== null) {
              clearTimeout(state.authTimer);
            }
            ws.terminate();
            stageClients.delete(ws);
            continue;
          }
          state.isAlive = false;
          if (ws.readyState === WebSocket.OPEN) {
            ws.ping();
          }
        }
      }, PING_INTERVAL_MS);
      pingTimer.unref();
    }
  }

  function stopTimers(): void {
    if (stageTickTimer !== null) {
      clearInterval(stageTickTimer);
      stageTickTimer = null;
    }
    if (audienceCountTimer !== null) {
      clearInterval(audienceCountTimer);
      audienceCountTimer = null;
    }
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function onAudienceConnection(ws: WebSocket): void {
    const nowInit = Date.now();
    const state: AudienceClientState = {
      participantId: randomUUID().slice(0, 8),
      x: 0,
      y: 0,
      active: false,
      velocity: 0,
      hapticKind: 'none',
      lastAcceptedTouchMs: 0,
      lastJoinReplyMs: nowInit,
      rateWindowStartMs: nowInit,
      framesInWindow: 0,
      invalidStrikes: 0,
      isAlive: true,
    };

    audienceClients.set(ws, state);
    dirty = true;
    countDirty = true;

    const welcome: AudienceServerMessage = {
      type: 'welcome',
      participantId: state.participantId,
      phase: currentPhase,
      plateSlug: currentPlateSlug,
      participantCount: audienceClients.size,
      bpm: currentBpm,
    };
    safeSendJson(ws, JSON.stringify(welcome), MAX_AUDIENCE_BUFFERED_BYTES);

    ws.on('pong', () => {
      state.isAlive = true;
    });

    ws.on('message', (data) => {
      state.isAlive = true;
      const now = Date.now();

      if (now - state.rateWindowStartMs >= AUDIENCE_RATE_WINDOW_MS) {
        state.rateWindowStartMs = now;
        state.framesInWindow = 0;
      }
      state.framesInWindow += 1;
      if (state.framesInWindow > AUDIENCE_MAX_FRAMES_PER_WINDOW) {
        state.invalidStrikes += 1;
        if (state.invalidStrikes >= AUDIENCE_MAX_INVALID_STRIKES) {
          ws.close(1008, 'Message rate limit exceeded');
        }
        return;
      }

      const text = rawDataToUtf8(data);
      if (text === null) {
        ws.close(1009, 'Frame too large');
        return;
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(text);
      } catch {
        state.invalidStrikes += 1;
        const errMsg: AudienceServerMessage = {
          type: 'error',
          code: 'invalid_json',
          message: 'Frame must be valid JSON.',
        };
        safeSendJson(ws, JSON.stringify(errMsg), MAX_AUDIENCE_BUFFERED_BYTES);
        if (state.invalidStrikes >= AUDIENCE_MAX_INVALID_STRIKES) {
          ws.close(1008, 'Too many invalid frames');
        }
        return;
      }

      const parsed = audienceClientMessageSchema.safeParse(rawJson);
      if (!parsed.success) {
        state.invalidStrikes += 1;
        const errMsg: AudienceServerMessage = {
          type: 'error',
          code: 'invalid_frame',
          message: 'Frame failed schema validation.',
        };
        safeSendJson(ws, JSON.stringify(errMsg), MAX_AUDIENCE_BUFFERED_BYTES);
        if (state.invalidStrikes >= AUDIENCE_MAX_INVALID_STRIKES) {
          ws.close(1008, 'Too many invalid frames');
        }
        return;
      }

      const msg = parsed.data;
      switch (msg.type) {
        case 'join': {
          if (now - state.lastJoinReplyMs < AUDIENCE_MIN_JOIN_REPLY_MS) {
            return;
          }
          state.lastJoinReplyMs = now;
          const syncWelcome: AudienceServerMessage = {
            type: 'welcome',
            participantId: state.participantId,
            phase: currentPhase,
            plateSlug: currentPlateSlug,
            participantCount: audienceClients.size,
            bpm: currentBpm,
          };
          safeSendJson(ws, JSON.stringify(syncWelcome), MAX_AUDIENCE_BUFFERED_BYTES);
          break;
        }
        case 'ready': {
          break;
        }
        case 'touch': {
          const isFingerLift = !msg.active && state.active;
          if (!isFingerLift && now - state.lastAcceptedTouchMs < MIN_TOUCH_INTERVAL_MS) {
            return;
          }
          const wasActive = state.active;
          state.lastAcceptedTouchMs = now;
          state.x = quantizeCoord(msg.x);
          state.y = quantizeCoord(msg.y);
          state.active = msg.active;
          state.regionId = msg.active ? msg.regionId : undefined;
          state.velocity = msg.active ? Math.round((msg.velocity ?? 0) * 10) / 10 : 0;
          state.hapticKind = msg.active ? (msg.hapticKind ?? 'none') : 'none';
          dirty = true;
          if (wasActive !== state.active) {
            countDirty = true;
          }
          break;
        }
      }
    });

    const cleanup = (): void => {
      if (audienceClients.delete(ws)) {
        dirty = true;
        countDirty = true;
      }
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  }

  function failStageAuth(ws: WebSocket, state: StageClientState, message: string): void {
    if (state.authTimer !== null) {
      clearTimeout(state.authTimer);
      state.authTimer = null;
    }
    const errMsg: StageServerMessage = {
      type: 'auth_error',
      message,
    };
    safeSendJson(ws, JSON.stringify(errMsg), MAX_STAGE_BUFFERED_BYTES);
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close(4001, 'Unauthorized');
    }
  }

  // Map iteration is insertion-ordered, so the first unauthenticated entry is the oldest one.
  function evictOldestPendingStageClient(): boolean {
    for (const [ws, state] of stageClients.entries()) {
      if (state.authenticated) {
        continue;
      }
      if (state.authTimer !== null) {
        clearTimeout(state.authTimer);
        state.authTimer = null;
      }
      stageClients.delete(ws);
      ws.terminate();
      return true;
    }
    return false;
  }

  function onStageConnection(ws: WebSocket, clientSubject: string): void {
    const state: StageClientState = {
      id: randomUUID(),
      authenticated: false,
      authTimer: null,
      isAlive: true,
    };

    state.authTimer = setTimeout(() => {
      if (!state.authenticated) {
        deps.logger?.warn?.({ stageClientId: state.id }, 'Stage WS auth timed out');
        failStageAuth(ws, state, 'Stage authentication timed out.');
      }
    }, EXPERIENCE_WS_LIMITS.STAGE_AUTH_TIMEOUT_MS);
    state.authTimer.unref();

    stageClients.set(ws, state);

    ws.on('pong', () => {
      state.isAlive = true;
    });

    ws.on('message', (data) => {
      state.isAlive = true;
      const text = rawDataToUtf8(data);
      if (text === null) {
        if (!state.authenticated) {
          failStageAuth(ws, state, 'Authentication frame too large.');
        } else {
          ws.close(1009, 'Frame too large');
        }
        return;
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(text);
      } catch {
        if (!state.authenticated) {
          failStageAuth(ws, state, 'Authentication frame must be valid JSON.');
        }
        return;
      }

      const parsed = stageHostMessageSchema.safeParse(rawJson);
      if (!parsed.success) {
        if (!state.authenticated) {
          failStageAuth(ws, state, 'Invalid stage authentication frame.');
        }
        return;
      }

      const msg = parsed.data;
      if (!state.authenticated) {
        if (msg.type !== 'auth') {
          failStageAuth(ws, state, 'First stage frame must be an auth message.');
          return;
        }
        if (
          expectedStageCredential.length === 0 ||
          !constantTimeEquals(msg.token, expectedStageCredential)
        ) {
          deps.logger?.warn?.({ stageClientId: state.id }, 'Rejected invalid stage WS credentials');
          recordStageAuthFailure(clientSubject);
          failStageAuth(ws, state, 'Invalid stage host credentials.');
          return;
        }
        stageAuthFailures.delete(clientSubject);

        if (state.authTimer !== null) {
          clearTimeout(state.authTimer);
          state.authTimer = null;
        }
        state.authenticated = true;

        const authOk: StageServerMessage = {
          type: 'auth_ok',
          phase: currentPhase,
          plateSlug: currentPlateSlug,
          participantCount: audienceClients.size,
          bpm: currentBpm,
        };
        safeSendJson(ws, JSON.stringify(authOk), MAX_STAGE_BUFFERED_BYTES);
        safeSendJson(
          ws,
          JSON.stringify(buildConstellationTick(Date.now())),
          MAX_STAGE_BUFFERED_BYTES
        );
        return;
      }

      switch (msg.type) {
        case 'auth': {
          const authOk: StageServerMessage = {
            type: 'auth_ok',
            phase: currentPhase,
            plateSlug: currentPlateSlug,
            participantCount: audienceClients.size,
            bpm: currentBpm,
          };
          safeSendJson(ws, JSON.stringify(authOk), MAX_STAGE_BUFFERED_BYTES);
          break;
        }
        case 'set_phase': {
          currentPhase = msg.phase;
          if (msg.plateSlug !== undefined) {
            currentPlateSlug = msg.plateSlug;
          }
          dirty = true;
          broadcastAudienceMessage({
            type: 'phase_change',
            phase: currentPhase,
            plateSlug: currentPlateSlug,
            serverTimeMs: Date.now(),
          });
          flushStageConstellation(true);
          break;
        }
        case 'set_bpm': {
          currentBpm = Math.round(msg.bpm);
          dirty = true;
          broadcastAudienceMessage({
            type: 'bpm_change',
            bpm: currentBpm,
          });
          flushStageConstellation(true);
          break;
        }
        case 'broadcast_narration': {
          broadcastAudienceMessage({
            type: 'narration',
            text: msg.text,
            ...(msg.highlightRegionId !== undefined
              ? { highlightRegionId: msg.highlightRegionId }
              : {}),
          });
          break;
        }
      }
    });

    const cleanup = (): void => {
      if (state.authTimer !== null) {
        clearTimeout(state.authTimer);
        state.authTimer = null;
      }
      stageClients.delete(ws);
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  }

  function isOriginAllowed(originHeader: string | undefined): boolean {
    if (!originHeader || originHeader.trim().length === 0) {
      return allowMissingOrigin;
    }
    return allowedOriginSet.has(originHeader.trim());
  }

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    const pathname = parsedUrl.pathname;
    if (pathname !== '/ws/experience' && pathname !== '/ws/stage') {
      // This hub is the server's only upgrade listener: an unanswered upgrade would stay open forever.
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }

    if (draining) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    if (!isOriginAllowed(req.headers.origin)) {
      deps.logger?.warn?.(
        { pathname, origin: req.headers.origin ?? 'missing' },
        'Rejected WebSocket upgrade from disallowed origin'
      );
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    if (pathname === '/ws/stage') {
      // Strictly forbid secrets in URL query parameters (prevent proxy/access-log leaks)
      if (hasForbiddenStageQueryParam(parsedUrl.searchParams)) {
        deps.logger?.warn?.(
          { pathname },
          'Rejected /ws/stage upgrade carrying forbidden query-string credentials'
        );
        rejectUpgrade(socket, 400, 'Bad Request');
        return;
      }

      const clientSubject = resolveClientSubject(req);
      if (isStageAuthThrottled(clientSubject)) {
        deps.logger?.warn?.({ pathname }, 'Rejected /ws/stage upgrade after repeated bad credentials');
        rejectUpgrade(socket, 429, 'Too Many Requests');
        return;
      }

      // Sockets that never authenticated must not be able to hold every slot and lock the real
      // stage host out: when full, drop the oldest pending one before refusing the upgrade.
      if (stageClients.size >= maxStageSockets && !evictOldestPendingStageClient()) {
        rejectUpgrade(socket, 503, 'Service Unavailable');
        return;
      }

      stageWss.handleUpgrade(req, socket, head, (ws) => {
        onStageConnection(ws, clientSubject);
      });
      return;
    }

    // /ws/experience
    if (audienceClients.size >= maxAudienceSockets) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    audienceWss.handleUpgrade(req, socket, head, (ws) => {
      onAudienceConnection(ws);
    });
  };

  return {
    attach(httpServer: UpgradeCapableHttpServer): void {
      if (attachedServer !== null) {
        if (typeof attachedServer.off === 'function') {
          attachedServer.off('upgrade', handleUpgrade);
        } else if (typeof attachedServer.removeListener === 'function') {
          attachedServer.removeListener('upgrade', handleUpgrade);
        }
      }
      draining = false;
      attachedServer = httpServer;
      httpServer.on('upgrade', handleUpgrade);
      startTimers();
    },

    getStats(): ExperienceHubStats {
      const snapshot = computeConstellationSnapshot();
      return {
        audienceCount: audienceClients.size,
        stageCount: stageClients.size,
        authenticatedStageCount: countAuthenticatedStageClients(),
        activeTouchCount: snapshot.activeTouchCount,
        phase: currentPhase,
        plateSlug: currentPlateSlug,
        bpm: currentBpm,
        ...(snapshot.dominantRegionId !== undefined
          ? { dominantRegionId: snapshot.dominantRegionId }
          : {}),
        draining,
      };
    },

    async closeAll(): Promise<void> {
      draining = true;
      stopTimers();

      if (attachedServer !== null) {
        if (typeof attachedServer.off === 'function') {
          attachedServer.off('upgrade', handleUpgrade);
        } else if (typeof attachedServer.removeListener === 'function') {
          attachedServer.removeListener('upgrade', handleUpgrade);
        }
        attachedServer = null;
      }

      for (const [ws, state] of stageClients.entries()) {
        if (state.authTimer !== null) {
          clearTimeout(state.authTimer);
          state.authTimer = null;
        }
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1001, 'Going Away');
        }
      }

      for (const ws of audienceClients.keys()) {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1001, 'Going Away');
        }
      }

      const forceCloseTimer = setTimeout(() => {
        for (const ws of stageClients.keys()) {
          ws.terminate();
        }
        for (const ws of audienceClients.keys()) {
          ws.terminate();
        }
      }, CLOSE_DRAIN_TIMEOUT_MS);
      forceCloseTimer.unref();

      await Promise.all([
        new Promise<void>((resolve) => {
          audienceWss.close(() => resolve());
        }),
        new Promise<void>((resolve) => {
          stageWss.close(() => resolve());
        }),
      ]);

      clearTimeout(forceCloseTimer);
      audienceClients.clear();
      stageClients.clear();
    },
  };
}
