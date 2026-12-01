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
  readonly maxStageAuthFailures?: number;
  readonly stageAuthFailureWindowMs?: number;
  readonly resolveClientSubject?: (req: IncomingMessage) => string;
  readonly logger?: AppLogger;
}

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
  on(event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
  off?(event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
  removeListener?(event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
}

export interface ExperienceHub {
  attach(httpServer: UpgradeCapableHttpServer): void;
  getStats(): ExperienceHubStats;
  closeAll(): Promise<void>;
}

interface AudienceState {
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

interface StageState {
  readonly id: string;
  authenticated: boolean;
  authTimer: ReturnType<typeof setTimeout> | null;
  isAlive: boolean;
}

const HUB = {
  MIN_TOUCH_MS: Math.floor(1_000 / EXPERIENCE_WS_LIMITS.CLIENT_SEND_HZ),
  STAGE_TICK_MS: Math.floor(1_000 / EXPERIENCE_WS_LIMITS.STAGE_BROADCAST_HZ),
  RATE_WINDOW_MS: 1_000,
  MAX_FRAMES_PER_WINDOW: 30,
  MAX_INVALID_STRIKES: 5,
  MIN_JOIN_REPLY_MS: 1_000,
  STAGE_HEARTBEAT_MS: 1_000,
  COUNT_TICK_MS: 1_000,
  PING_MS: 25_000,
  CLOSE_DRAIN_MS: 1_500,
  MAX_STAGE_BUF: 256 * 1024,
  MAX_AUDIENCE_BUF: 64 * 1024,
  MAX_AUTH_TRACKED: 5_000,
} as const;
const FORBIDDEN_STAGE_QUERY_PARAMS = new Set(['token', 'secret', 'auth', 'key', 'password']);

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  if (socket.destroyed) return;
  socket.write(`HTTP/1.1 ${String(statusCode)} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function rawDataToUtf8(data: RawData): string | null {
  const maxBytes = EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES;
  if (typeof data === 'string') return Buffer.byteLength(data, 'utf8') <= maxBytes ? data : null;
  if (Buffer.isBuffer(data)) return data.byteLength <= maxBytes ? data.toString('utf8') : null;
  if (Array.isArray(data)) {
    let total = 0;
    for (const chunk of data) if ((total += chunk.byteLength) > maxBytes) return null;
    return Buffer.concat(data, total).toString('utf8');
  }
  return data.byteLength <= maxBytes ? Buffer.from(data).toString('utf8') : null;
}

const quantizeCoord = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 1_000) / 1_000;

function safeSendRaw(ws: WebSocket, payload: string, maxBuffered: number): void {
  if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > maxBuffered) return;
  try { ws.send(payload); } catch { /* close listener cleans up */ }
}

function clearAuthTimer(state: StageState): void {
  if (state.authTimer !== null) {
    clearTimeout(state.authTimer);
    state.authTimer = null;
  }
}

export function createExperienceHub(deps: ExperienceHubDeps): ExperienceHub {
  const expectedStageCredential = deps.stageHostSecret.trim();
  const allowedOriginSet = new Set(deps.allowedOrigins.map((o) => o.trim()));
  const allowMissingOrigin = deps.allowMissingOrigin === true;
  const maxAudienceSockets = deps.maxAudienceSockets ?? EXPERIENCE_WS_LIMITS.MAX_AUDIENCE_SOCKETS;
  const maxStageSockets = deps.maxStageSockets ?? EXPERIENCE_WS_LIMITS.MAX_STAGE_SOCKETS;
  const maxStageAuthFailures = Math.max(1, deps.maxStageAuthFailures ?? 10);
  const stageAuthFailureWindowMs = Math.max(1_000, deps.stageAuthFailureWindowMs ?? 60_000);
  const resolveClientSubject = deps.resolveClientSubject ?? ((req: IncomingMessage) => req.socket.remoteAddress ?? 'unknown');

  const stageAuthFailures = new Map<string, { count: number; resetAtMs: number }>();
  const audienceClients = new Map<WebSocket, AudienceState>();
  const stageClients = new Map<WebSocket, StageState>();
  const audienceWss = new WebSocketServer({ noServer: true, maxPayload: EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES });
  const stageWss = new WebSocketServer({ noServer: true, maxPayload: EXPERIENCE_WS_LIMITS.MAX_FRAME_BYTES });

  let currentPhase: ExperiencePhase = deps.initialPhase ?? 'lobby';
  let currentPlateSlug = deps.initialPlateSlug ?? 'human-heart';
  let currentBpm = deps.initialBpm ?? TACTILE_CONSTANTS.RESTING_BPM;
  let draining = false;
  let dirty = false;
  let countDirty = false;
  let lastStageBroadcastMs = 0;
  let attachedServer: UpgradeCapableHttpServer | null = null;
  let timers: Array<ReturnType<typeof setInterval>> = [];

  const sendAudience = (ws: WebSocket, msg: AudienceServerMessage): void => safeSendRaw(ws, JSON.stringify(msg), HUB.MAX_AUDIENCE_BUF);
  const sendStage = (ws: WebSocket, msg: StageServerMessage): void => safeSendRaw(ws, JSON.stringify(msg), HUB.MAX_STAGE_BUF);
  const buildWelcome = (participantId: string): AudienceServerMessage => ({
    type: 'welcome', participantId, phase: currentPhase, plateSlug: currentPlateSlug, participantCount: audienceClients.size, bpm: currentBpm,
  });
  const buildAuthOk = (): StageServerMessage => ({
    type: 'auth_ok', phase: currentPhase, plateSlug: currentPlateSlug, participantCount: audienceClients.size, bpm: currentBpm,
  });

  function isStageAuthThrottled(subject: string): boolean {
    const entry = stageAuthFailures.get(subject);
    if (!entry) return false;
    if (entry.resetAtMs <= Date.now()) { stageAuthFailures.delete(subject); return false; }
    return entry.count >= maxStageAuthFailures;
  }

  function recordStageAuthFailure(subject: string): void {
    const nowMs = Date.now();
    const entry = stageAuthFailures.get(subject);
    if (entry && entry.resetAtMs > nowMs) { entry.count += 1; return; }
    if (stageAuthFailures.size >= HUB.MAX_AUTH_TRACKED) {
      for (const [k, t] of stageAuthFailures) if (t.resetAtMs <= nowMs) stageAuthFailures.delete(k);
      if (stageAuthFailures.size >= HUB.MAX_AUTH_TRACKED) {
        const oldest = stageAuthFailures.keys().next().value;
        if (oldest !== undefined) stageAuthFailures.delete(oldest);
      }
    }
    stageAuthFailures.set(subject, { count: 1, resetAtMs: nowMs + stageAuthFailureWindowMs });
  }

  function computeSnapshot(): { hands: StageHandSample[]; activeTouchCount: number; dominantRegionId?: string } {
    const hands: StageHandSample[] = [];
    const regionCounts = new Map<string, number>();
    let activeTouchCount = 0;
    for (const c of audienceClients.values()) {
      if (!c.active) continue;
      activeTouchCount += 1;
      hands.push({
        id: c.participantId, x: c.x, y: c.y, active: true, velocity: c.velocity, hapticKind: c.hapticKind,
        ...(c.regionId !== undefined ? { regionId: c.regionId } : {}),
      });
      if (c.regionId) regionCounts.set(c.regionId, (regionCounts.get(c.regionId) ?? 0) + 1);
    }
    let dominantRegionId: string | undefined;
    let dominantCount = 0;
    for (const [rid, count] of regionCounts) {
      if (count > dominantCount || (count === dominantCount && dominantRegionId !== undefined && rid.localeCompare(dominantRegionId) < 0)) {
        dominantCount = count;
        dominantRegionId = rid;
      }
    }
    return { hands, activeTouchCount, ...(dominantRegionId !== undefined ? { dominantRegionId } : {}) };
  }

  function buildConstellationTick(nowMs: number): StageServerMessage {
    const snap = computeSnapshot();
    return {
      type: 'constellation_tick', serverTimeMs: nowMs, phase: currentPhase, plateSlug: currentPlateSlug,
      bpm: currentBpm, participantCount: audienceClients.size, activeTouchCount: snap.activeTouchCount,
      ...(snap.dominantRegionId !== undefined ? { dominantRegionId: snap.dominantRegionId } : {}),
      hands: snap.hands,
    };
  }

  function broadcastAudience(msg: AudienceServerMessage): void {
    if (audienceClients.size === 0) return;
    const raw = JSON.stringify(msg);
    for (const ws of audienceClients.keys()) safeSendRaw(ws, raw, HUB.MAX_AUDIENCE_BUF);
  }

  function flushStageConstellation(force: boolean): void {
    const now = Date.now();
    if (stageClients.size === 0 || (!force && !dirty && now - lastStageBroadcastMs < HUB.STAGE_HEARTBEAT_MS)) return;
    let hasOpenAuthed = false;
    for (const [ws, s] of stageClients) if (s.authenticated && ws.readyState === WebSocket.OPEN) { hasOpenAuthed = true; break; }
    if (!hasOpenAuthed) return;
    const raw = JSON.stringify(buildConstellationTick(now));
    for (const [ws, s] of stageClients) if (s.authenticated) safeSendRaw(ws, raw, HUB.MAX_STAGE_BUF);
    dirty = false;
    lastStageBroadcastMs = now;
  }

  function flushAudienceCounts(): void {
    if (!countDirty || audienceClients.size === 0) { countDirty = false; return; }
    let activeTouchCount = 0;
    for (const c of audienceClients.values()) if (c.active) activeTouchCount += 1;
    broadcastAudience({ type: 'count', participantCount: audienceClients.size, activeTouchCount });
    countDirty = false;
  }

  function sweepDeadSockets<T extends { isAlive: boolean }>(map: Map<WebSocket, T>, onDrop: (s: T) => void): void {
    for (const [ws, s] of map) {
      if (!s.isAlive) { onDrop(s); ws.terminate(); map.delete(ws); continue; }
      s.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
  }

  function onAudienceConnection(ws: WebSocket): void {
    const nowInit = Date.now();
    const state: AudienceState = {
      participantId: randomUUID().slice(0, 8), x: 0, y: 0, active: false, velocity: 0, hapticKind: 'none',
      lastAcceptedTouchMs: 0, lastJoinReplyMs: nowInit, rateWindowStartMs: nowInit, framesInWindow: 0, invalidStrikes: 0, isAlive: true,
    };
    audienceClients.set(ws, state);
    dirty = countDirty = true;
    sendAudience(ws, buildWelcome(state.participantId));

    const recordInvalid = (code: string, message: string): void => {
      state.invalidStrikes += 1;
      sendAudience(ws, { type: 'error', code, message });
      if (state.invalidStrikes >= HUB.MAX_INVALID_STRIKES) ws.close(1008, 'Too many invalid frames');
    };

    ws.on('pong', () => { state.isAlive = true; });
    ws.on('message', (data) => {
      state.isAlive = true;
      const now = Date.now();
      if (now - state.rateWindowStartMs >= HUB.RATE_WINDOW_MS) { state.rateWindowStartMs = now; state.framesInWindow = 0; }
      if ((state.framesInWindow += 1) > HUB.MAX_FRAMES_PER_WINDOW) {
        if ((state.invalidStrikes += 1) >= HUB.MAX_INVALID_STRIKES) ws.close(1008, 'Message rate limit exceeded');
        return;
      }
      const text = rawDataToUtf8(data);
      if (text === null) { ws.close(1009, 'Frame too large'); return; }
      let rawJson: unknown;
      try { rawJson = JSON.parse(text); } catch { recordInvalid('invalid_json', 'Frame must be valid JSON.'); return; }
      const parsed = audienceClientMessageSchema.safeParse(rawJson);
      if (!parsed.success) { recordInvalid('invalid_frame', 'Frame failed schema validation.'); return; }

      const msg = parsed.data;
      if (msg.type === 'join') {
        if (now - state.lastJoinReplyMs < HUB.MIN_JOIN_REPLY_MS) return;
        state.lastJoinReplyMs = now;
        sendAudience(ws, buildWelcome(state.participantId));
      } else if (msg.type === 'touch') {
        const isLift = !msg.active && state.active;
        if (!isLift && now - state.lastAcceptedTouchMs < HUB.MIN_TOUCH_MS) return;
        const wasActive = state.active;
        state.lastAcceptedTouchMs = now;
        state.x = quantizeCoord(msg.x);
        state.y = quantizeCoord(msg.y);
        state.active = msg.active;
        state.regionId = msg.active ? msg.regionId : undefined;
        state.velocity = msg.active ? Math.round((msg.velocity ?? 0) * 10) / 10 : 0;
        state.hapticKind = msg.active ? (msg.hapticKind ?? 'none') : 'none';
        dirty = true;
        if (wasActive !== state.active) countDirty = true;
      }
    });

    const cleanup = (): void => { if (audienceClients.delete(ws)) dirty = countDirty = true; };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  }

  function failStageAuth(ws: WebSocket, state: StageState, message: string): void {
    clearAuthTimer(state);
    sendStage(ws, { type: 'auth_error', message });
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(4001, 'Unauthorized');
  }

  // Map iteration is insertion-ordered, so the first unauthenticated socket is the oldest squatter.
  function evictOldestPendingStageClient(): boolean {
    for (const [ws, s] of stageClients) {
      if (s.authenticated) continue;
      clearAuthTimer(s);
      stageClients.delete(ws);
      ws.terminate();
      return true;
    }
    return false;
  }

  function onStageConnection(ws: WebSocket, clientSubject: string): void {
    const state: StageState = { id: randomUUID(), authenticated: false, authTimer: null, isAlive: true };
    state.authTimer = setTimeout(() => {
      if (!state.authenticated) {
        deps.logger?.warn?.({ stageClientId: state.id }, 'Stage WS auth timed out');
        failStageAuth(ws, state, 'Stage authentication timed out.');
      }
    }, EXPERIENCE_WS_LIMITS.STAGE_AUTH_TIMEOUT_MS);
    state.authTimer.unref();
    stageClients.set(ws, state);

    ws.on('pong', () => { state.isAlive = true; });
    ws.on('message', (data) => {
      state.isAlive = true;
      const text = rawDataToUtf8(data);
      if (text === null) {
        if (!state.authenticated) failStageAuth(ws, state, 'Authentication frame too large.');
        else ws.close(1009, 'Frame too large');
        return;
      }
      let rawJson: unknown;
      try { rawJson = JSON.parse(text); } catch {
        if (!state.authenticated) failStageAuth(ws, state, 'Authentication frame must be valid JSON.');
        return;
      }
      const parsed = stageHostMessageSchema.safeParse(rawJson);
      if (!parsed.success) {
        if (!state.authenticated) failStageAuth(ws, state, 'Invalid stage authentication frame.');
        return;
      }

      const msg = parsed.data;
      if (!state.authenticated) {
        if (msg.type !== 'auth') { failStageAuth(ws, state, 'First stage frame must be an auth message.'); return; }
        if (!expectedStageCredential || !constantTimeEquals(msg.token, expectedStageCredential)) {
          deps.logger?.warn?.({ stageClientId: state.id }, 'Rejected invalid stage WS credentials');
          recordStageAuthFailure(clientSubject);
          failStageAuth(ws, state, 'Invalid stage host credentials.');
          return;
        }
        stageAuthFailures.delete(clientSubject);
        clearAuthTimer(state);
        state.authenticated = true;
        sendStage(ws, buildAuthOk());
        sendStage(ws, buildConstellationTick(Date.now()));
        return;
      }

      if (msg.type === 'auth') sendStage(ws, buildAuthOk());
      else if (msg.type === 'set_phase') {
        currentPhase = msg.phase;
        if (msg.plateSlug !== undefined) currentPlateSlug = msg.plateSlug;
        dirty = true;
        broadcastAudience({ type: 'phase_change', phase: currentPhase, plateSlug: currentPlateSlug, serverTimeMs: Date.now() });
        flushStageConstellation(true);
      } else if (msg.type === 'set_bpm') {
        currentBpm = Math.round(msg.bpm);
        dirty = true;
        broadcastAudience({ type: 'bpm_change', bpm: currentBpm });
        flushStageConstellation(true);
      } else if (msg.type === 'broadcast_narration') {
        broadcastAudience({
          type: 'narration', text: msg.text,
          ...(msg.highlightRegionId !== undefined ? { highlightRegionId: msg.highlightRegionId } : {}),
        });
      }
    });

    const cleanup = (): void => { clearAuthTimer(state); stageClients.delete(ws); };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  }

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    let parsedUrl: URL;
    try { parsedUrl = new URL(req.url ?? '/', 'http://localhost'); } catch { rejectUpgrade(socket, 400, 'Bad Request'); return; }
    const { pathname } = parsedUrl;
    if (pathname !== '/ws/experience' && pathname !== '/ws/stage') { rejectUpgrade(socket, 404, 'Not Found'); return; }
    if (draining) { rejectUpgrade(socket, 503, 'Service Unavailable'); return; }

    const originHeader = req.headers.origin?.trim();
    if (!(originHeader ? allowedOriginSet.has(originHeader) : allowMissingOrigin)) {
      deps.logger?.warn?.({ pathname, origin: req.headers.origin ?? 'missing' }, 'Rejected WebSocket upgrade from disallowed origin');
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    if (pathname === '/ws/stage') {
      if (Array.from(parsedUrl.searchParams.keys()).some((k) => FORBIDDEN_STAGE_QUERY_PARAMS.has(k.toLowerCase()))) {
        deps.logger?.warn?.({ pathname }, 'Rejected /ws/stage upgrade carrying forbidden query-string credentials');
        rejectUpgrade(socket, 400, 'Bad Request');
        return;
      }
      const clientSubject = resolveClientSubject(req);
      if (isStageAuthThrottled(clientSubject)) {
        deps.logger?.warn?.({ pathname }, 'Rejected /ws/stage upgrade after repeated bad credentials');
        rejectUpgrade(socket, 429, 'Too Many Requests');
        return;
      }
      if (stageClients.size >= maxStageSockets && !evictOldestPendingStageClient()) { rejectUpgrade(socket, 503, 'Service Unavailable'); return; }
      stageWss.handleUpgrade(req, socket, head, (ws) => onStageConnection(ws, clientSubject));
      return;
    }

    if (audienceClients.size >= maxAudienceSockets) { rejectUpgrade(socket, 503, 'Service Unavailable'); return; }
    audienceWss.handleUpgrade(req, socket, head, onAudienceConnection);
  };

  const detachUpgrade = (): void => {
    if (!attachedServer) return;
    if (typeof attachedServer.off === 'function') attachedServer.off('upgrade', handleUpgrade);
    else if (typeof attachedServer.removeListener === 'function') attachedServer.removeListener('upgrade', handleUpgrade);
    attachedServer = null;
  };

  return {
    attach(httpServer: UpgradeCapableHttpServer): void {
      detachUpgrade();
      draining = false;
      attachedServer = httpServer;
      httpServer.on('upgrade', handleUpgrade);
      if (timers.length === 0) {
        const start = (fn: () => void, ms: number): ReturnType<typeof setInterval> => { const t = setInterval(fn, ms); t.unref(); return t; };
        timers = [
          start(() => flushStageConstellation(false), HUB.STAGE_TICK_MS),
          start(flushAudienceCounts, HUB.COUNT_TICK_MS),
          start(() => {
            sweepDeadSockets(audienceClients, () => { dirty = countDirty = true; });
            sweepDeadSockets(stageClients, clearAuthTimer);
          }, HUB.PING_MS),
        ];
      }
    },

    getStats(): ExperienceHubStats {
      const snap = computeSnapshot();
      let authenticatedStageCount = 0;
      for (const s of stageClients.values()) if (s.authenticated) authenticatedStageCount += 1;
      return {
        audienceCount: audienceClients.size, stageCount: stageClients.size, authenticatedStageCount,
        activeTouchCount: snap.activeTouchCount, phase: currentPhase, plateSlug: currentPlateSlug, bpm: currentBpm,
        ...(snap.dominantRegionId !== undefined ? { dominantRegionId: snap.dominantRegionId } : {}),
        draining,
      };
    },

    async closeAll(): Promise<void> {
      draining = true;
      for (const t of timers) clearInterval(t);
      timers = [];
      detachUpgrade();

      const closeSocket = (ws: WebSocket): void => {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(1001, 'Going Away');
      };
      for (const [ws, s] of stageClients) { clearAuthTimer(s); closeSocket(ws); }
      for (const ws of audienceClients.keys()) closeSocket(ws);

      const forceTimer = setTimeout(() => {
        for (const ws of stageClients.keys()) ws.terminate();
        for (const ws of audienceClients.keys()) ws.terminate();
      }, HUB.CLOSE_DRAIN_MS);
      forceTimer.unref();

      await Promise.all([new Promise<void>((r) => audienceWss.close(() => r())), new Promise<void>((r) => stageWss.close(() => r()))]);
      clearTimeout(forceTimer);
      audienceClients.clear();
      stageClients.clear();
    },
  };
}
