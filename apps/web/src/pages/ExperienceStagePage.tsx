import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { encode as encodeQr } from 'uqr';
import {
  F13_BRAND_SEED,
  TACTILE_CONSTANTS,
  type AppLocale,
  type ExperiencePhase,
  type HapticTelemetryKind,
  type StageHandSample,
  type StageHostMessage,
  type StageServerMessage,
  type TactilePlate,
} from '@fingertip/shared';
import { fetchPlateBySlug, getWsUrl, resolveAssetUrl } from '../platform/apiClient';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { F13FiducialDots, F13Mark } from '../components/F13Icons';

const ThreeReliefCanvas = lazy(() => import('../engine/ThreeReliefCanvas'));

interface StageSvgPrimitive {
  path: Path2D;
  regionId: string | null;
  anchors: Array<{ x: number; y: number }>;
}

interface InterpolatedHand {
  id: string;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  active: boolean;
  regionId?: string;
  velocity: number;
  hapticKind: HapticTelemetryKind;
  lastSeenMs: number;
}

const STAGE_PLATE_PRESETS = [
  { slug: 'human-heart', label: 'Human heart' },
  { slug: 'acoustic-guitar', label: 'Acoustic guitar' },
  { slug: 'berlin-mitte', label: 'Berlin Mitte' },
  { slug: 'renewable-chart', label: 'Renewable energy' },
] as const;

const PHASE_LIST: readonly ExperiencePhase[] = [
  'lobby',
  'dark_explore',
  'reveal_reality',
  'complete',
];

const PHASE_LABELS: Record<AppLocale, Record<ExperiencePhase, string>> = {
  en: {
    lobby: 'Lobby',
    dark_explore: 'Dark explore',
    reveal_reality: 'Reveal',
    complete: 'Complete',
  },
  de: {
    lobby: 'Lobby',
    dark_explore: 'Dunkel erkunden',
    reveal_reality: 'Enthüllung',
    complete: 'Abgeschlossen',
  },
};

function getStageCopy(locale: AppLocale) {
  if (locale === 'de') {
    return {
      hostSecretLabel: 'Host-Schlüssel',
      hostSecretPlaceholder: 'Host-Schlüssel',
      hostSecretRejected: 'Host-Schlüssel abgelehnt.',
      hostSecretRetry: 'Prüfe den Host-Schlüssel und verbinde erneut.',
      socketOpenError:
        'Stage-Verbindung konnte nicht geöffnet werden. Verbindung prüfen und erneut versuchen.',
      socketInterrupted:
        'Stage-WebSocket unterbrochen. Mit dem Host-Schlüssel erneut verbinden.',
      phaseHeaderLabel: 'Phase',
      phaseAriaLabel: 'Bühnenphase',
    };
  }
  return {
    hostSecretLabel: 'Host secret',
    hostSecretPlaceholder: 'Host secret',
    hostSecretRejected: 'Host secret rejected.',
    hostSecretRetry: 'Verify the host secret and reconnect.',
    socketOpenError: 'Stage socket could not open. Check the server connection and retry.',
    socketInterrupted: 'Stage WebSocket interrupted. Reconnect with your host secret.',
    phaseHeaderLabel: 'Phase',
    phaseAriaLabel: 'Stage phase',
  };
}

const NARRATION_PRESETS = [
  'Scan the plate. Keep your phone silent. Tap Ready and close your eyes for twenty seconds.',
  'Hands in this room are tracing the exact same arch of the aorta — without seeing a single pixel.',
  'Now open your eyes. Every line you felt is a real editable vector.',
] as const;

const NON_RENDERED_TAGS = new Set([
  'defs',
  'clippath',
  'mask',
  'pattern',
  'symbol',
  'marker',
  'title',
  'desc',
  'metadata',
]);

function parseStageServerMessage(raw: string): StageServerMessage | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) {
      return null;
    }
    return parsed as StageServerMessage;
  } catch {
    return null;
  }
}

function isHiddenNode(el: Element): boolean {
  let curr: Element | null = el;
  while (curr) {
    if (NON_RENDERED_TAGS.has(curr.localName.toLowerCase())) {
      return true;
    }
    if (curr.getAttribute('display') === 'none' || curr.getAttribute('visibility') === 'hidden') {
      return true;
    }
    curr = curr.parentElement;
  }
  return false;
}

function parseCoords(raw: string): Array<{ x: number; y: number }> {
  const values: number[] = [];
  const len = Math.min(raw.length, 4_096);
  let i = 0;
  while (i < len && values.length < 128) {
    const ch = raw.charCodeAt(i);
    const isStart = (ch >= 48 && ch <= 57) || ch === 45 || ch === 43 || ch === 46;
    if (!isStart) {
      i += 1;
      continue;
    }
    const start = i;
    i += 1;
    let seenDot = ch === 46;
    let seenExp = false;
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        i += 1;
      } else if (c === 46 && !seenDot && !seenExp) {
        seenDot = true;
        i += 1;
      } else if ((c === 101 || c === 69) && !seenExp) {
        seenExp = true;
        i += 1;
        if (i < len) {
          const next = raw.charCodeAt(i);
          if (next === 43 || next === 45) {
            i += 1;
          }
        }
      } else {
        break;
      }
    }
    const num = Number(raw.slice(start, i));
    if (Number.isFinite(num)) {
      values.push(num);
    }
  }
  const out: Array<{ x: number; y: number }> = [];
  for (let j = 0; j + 1 < values.length; j += 2) {
    const x = values[j];
    const y = values[j + 1];
    if (x !== undefined && y !== undefined) {
      out.push({ x, y });
    }
  }
  return out;
}

function extractStagePrimitives(plate: TactilePlate): StageSvgPrimitive[] {
  const out: StageSvgPrimitive[] = [];
  if (typeof DOMParser === 'undefined' || typeof Path2D === 'undefined') {
    return out;
  }
  try {
    const doc = new DOMParser().parseFromString(plate.svg, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root || root.localName.toLowerCase() !== 'svg') {
      return out;
    }
    const nodes = root.querySelectorAll('path, line, rect, circle, ellipse, polygon, polyline');
    const limit = Math.min(nodes.length, 360);
    for (let i = 0; i < limit; i += 1) {
      const node = nodes.item(i);
      if (!node || isHiddenNode(node)) {
        continue;
      }
      const tag = node.localName.toLowerCase();
      const regionId =
        node.getAttribute('data-region-id') ??
        node.closest('[data-region-id]')?.getAttribute('data-region-id') ??
        node.getAttribute('id');

      if (tag === 'path') {
        const d = node.getAttribute('d');
        if (!d) {
          continue;
        }
        try {
          const pts = parseCoords(d);
          const step = Math.max(1, Math.floor(pts.length / 5));
          const anchors: Array<{ x: number; y: number }> = [];
          for (let j = 0; j < pts.length && anchors.length < 5; j += step) {
            const pt = pts[j];
            if (pt) {
              anchors.push(pt);
            }
          }
          out.push({ path: new Path2D(d), regionId, anchors });
        } catch {
          // Ignore invalid SVG path data
        }
      } else if (tag === 'line') {
        const x1 = Number(node.getAttribute('x1') ?? '0');
        const y1 = Number(node.getAttribute('y1') ?? '0');
        const x2 = Number(node.getAttribute('x2') ?? '0');
        const y2 = Number(node.getAttribute('y2') ?? '0');
        if ([x1, y1, x2, y2].every(Number.isFinite)) {
          const path = new Path2D();
          path.moveTo(x1, y1);
          path.lineTo(x2, y2);
          out.push({
            path,
            regionId,
            anchors: [
              { x: x1, y: y1 },
              { x: x2, y: y2 },
            ],
          });
        }
      } else if (tag === 'rect') {
        const x = Number(node.getAttribute('x') ?? '0');
        const y = Number(node.getAttribute('y') ?? '0');
        const w = Number(node.getAttribute('width') ?? '0');
        const h = Number(node.getAttribute('height') ?? '0');
        if ([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) {
          const path = new Path2D();
          path.rect(x, y, w, h);
          out.push({
            path,
            regionId,
            anchors: [
              { x, y },
              { x: x + w, y },
              { x: x + w, y: y + h },
              { x, y: y + h },
            ],
          });
        }
      } else if (tag === 'circle') {
        const cx = Number(node.getAttribute('cx') ?? '0');
        const cy = Number(node.getAttribute('cy') ?? '0');
        const r = Number(node.getAttribute('r') ?? '0');
        if ([cx, cy, r].every(Number.isFinite) && r > 0) {
          const path = new Path2D();
          path.arc(cx, cy, r, 0, Math.PI * 2);
          out.push({
            path,
            regionId,
            anchors: [
              { x: cx + r, y: cy },
              { x: cx - r, y: cy },
            ],
          });
        }
      } else if (tag === 'ellipse') {
        const cx = Number(node.getAttribute('cx') ?? '0');
        const cy = Number(node.getAttribute('cy') ?? '0');
        const rx = Number(node.getAttribute('rx') ?? '0');
        const ry = Number(node.getAttribute('ry') ?? '0');
        if ([cx, cy, rx, ry].every(Number.isFinite) && rx > 0 && ry > 0) {
          const path = new Path2D();
          path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          out.push({
            path,
            regionId,
            anchors: [
              { x: cx + rx, y: cy },
              { x: cx, y: cy - ry },
              { x: cx - rx, y: cy },
              { x: cx, y: cy + ry },
            ],
          });
        }
      } else if (tag === 'polygon' || tag === 'polyline') {
        const pts = parseCoords(node.getAttribute('points') ?? '');
        const first = pts[0];
        if (first && pts.length >= 2) {
          const path = new Path2D();
          path.moveTo(first.x, first.y);
          for (let j = 1; j < pts.length; j += 1) {
            const pt = pts[j];
            if (pt) {
              path.lineTo(pt.x, pt.y);
            }
          }
          if (tag === 'polygon') {
            path.closePath();
          }
          out.push({ path, regionId, anchors: pts.slice(0, 5) });
        }
      }
    }
  } catch {
    return out;
  }
  return out;
}

function StageQrCode({ url }: { url: string }) {
  const qr = useMemo(() => encodeQr(url, { ecc: 'M', border: 2 }), [url]);

  const cells = useMemo(() => {
    const out: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < qr.data.length; y += 1) {
      const row = qr.data[y];
      if (!row) {
        continue;
      }
      for (let x = 0; x < row.length; x += 1) {
        if (row[x]) {
          out.push({ x, y });
        }
      }
    }
    return out;
  }, [qr]);

  return (
    <svg
      role="img"
      aria-label={`Audience join QR code for ${url}`}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      shapeRendering="crispEdges"
      className="block h-[min(46vh,360px)] w-[min(46vh,360px)] bg-[#FBFCFA]"
    >
      <rect x={0} y={0} width={qr.size} height={qr.size} fill="#FBFCFA" />
      {cells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x}
          y={cell.y}
          width={1}
          height={1}
          fill="#20231F"
        />
      ))}
    </svg>
  );
}

export function ExperienceStagePage() {
  const locale = useA11yStore((state) => state.locale);
  const reducedMotion = useA11yStore((state) => state.reducedMotion);
  const phaseLabels = PHASE_LABELS[locale];
  const stageCopy = useMemo(() => getStageCopy(locale), [locale]);
  const tokenInputId = useId();
  const plateSelectId = useId();
  const narrationInputId = useId();

  const [hostSecret, setHostSecret] = useState<string>('');
  const [authStatus, setAuthStatus] = useState<'disconnected' | 'connecting' | 'authenticated'>(
    'disconnected'
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [phase, setPhase] = useState<ExperiencePhase>('lobby');
  const [plateSlug, setPlateSlug] = useState<string>('human-heart');
  const [plate, setPlate] = useState<TactilePlate>(() =>
    usePlateStore.getState().getFallbackPlate('human-heart')
  );
  const [bpm, setBpm] = useState<number>(TACTILE_CONSTANTS.RESTING_BPM);
  const [participantCount, setParticipantCount] = useState<number>(0);
  const [activeTouchCount, setActiveTouchCount] = useState<number>(0);
  const [dominantRegionId, setDominantRegionId] = useState<string | undefined>(undefined);
  const [narrationInput, setNarrationInput] = useState<string>(NARRATION_PRESETS[0]);
  const [liveBannerText, setLiveBannerText] = useState<string>('');
  const [showQrOverlay, setShowQrOverlay] = useState<boolean>(true);
  const [revealDarkVariant, setRevealDarkVariant] = useState<boolean>(false);
  const [controlsCollapsed, setControlsCollapsed] = useState<boolean>(false);

  const wsRef = useRef<WebSocket | null>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const handsMapRef = useRef<Map<string, InterpolatedHand>>(new Map());
  const transientHistoryRef = useRef<number[]>(new Array<number>(180).fill(0));
  const continuousHistoryRef = useRef<number[]>(new Array<number>(180).fill(0));
  const pendingSpikeRef = useRef<number>(0);
  const activeCountRef = useRef<number>(0);
  const dominantRegionRef = useRef<string | undefined>(undefined);
  const bpmRef = useRef<number>(bpm);
  const renderSingleFrameRef = useRef<(() => void) | null>(null);

  bpmRef.current = bpm;
  dominantRegionRef.current = dominantRegionId;
  activeCountRef.current = activeTouchCount;

  const experienceUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}/experience`;
    }
    return 'https://fingertip.app/experience';
  }, []);

  const stagePrimitives = useMemo(() => extractStagePrimitives(plate), [plate]);

  // Load plate whenever slug updates
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const loaded = await fetchPlateBySlug(plateSlug);
        if (!cancelled) {
          setPlate(loaded);
        }
      } catch {
        if (!cancelled) {
          setPlate(usePlateStore.getState().getFallbackPlate(plateSlug));
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [plateSlug]);

  const sendHostCommand = useCallback((msg: StageHostMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const handleDisconnect = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    setAuthStatus('disconnected');
  }, []);

  const handleHostConnect = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const token = hostSecret.trim();
      if (token.length === 0) {
        return;
      }

      wsRef.current?.close();
      setAuthError(null);
      setAuthStatus('connecting');

      // Security invariant: NEVER pass token in URL query string; send strictly inside first WS frame.
      let ws: WebSocket;
      try {
        ws = new WebSocket(getWsUrl('/ws/stage'));
      } catch {
        setAuthStatus('disconnected');
        setAuthError(stageCopy.socketOpenError);
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        const authFrame: StageHostMessage = { type: 'auth', token };
        ws.send(JSON.stringify(authFrame));
      };

      ws.onmessage = (msgEvent: MessageEvent<string>) => {
        if (typeof msgEvent.data !== 'string') {
          return;
        }
        const parsed = parseStageServerMessage(msgEvent.data);
        if (!parsed) {
          return;
        }

        if (parsed.type === 'auth_ok') {
          setAuthStatus('authenticated');
          setAuthError(null);
          setPhase(parsed.phase);
          setPlateSlug(parsed.plateSlug);
          setParticipantCount(parsed.participantCount);
          setBpm(parsed.bpm);
          setHostSecret('');
        } else if (parsed.type === 'auth_error') {
          setAuthStatus('disconnected');
          setAuthError(
            `${parsed.message || stageCopy.hostSecretRejected} ${stageCopy.hostSecretRetry}`
          );
          ws.close();
        } else if (parsed.type === 'constellation_tick') {
          setPhase(parsed.phase);
          setPlateSlug(parsed.plateSlug);
          setBpm(parsed.bpm);
          setParticipantCount(parsed.participantCount);
          setActiveTouchCount(parsed.activeTouchCount);
          setDominantRegionId(parsed.dominantRegionId);

          const now = performance.now();
          const map = handsMapRef.current;
          const incomingIds = new Set<string>();
          let spikeImpulse = 0;

          for (const sample of parsed.hands as readonly StageHandSample[]) {
            incomingIds.add(sample.id);
            const existing = map.get(sample.id);
            if (existing) {
              existing.targetX = sample.x;
              existing.targetY = sample.y;
              existing.active = sample.active;
              existing.regionId = sample.regionId;
              existing.velocity = sample.velocity;
              existing.hapticKind = sample.hapticKind;
              existing.lastSeenMs = now;
            } else {
              map.set(sample.id, {
                id: sample.id,
                x: sample.x,
                y: sample.y,
                targetX: sample.x,
                targetY: sample.y,
                active: sample.active,
                regionId: sample.regionId,
                velocity: sample.velocity,
                hapticKind: sample.hapticKind,
                lastSeenMs: now,
              });
            }

            if (sample.active && (sample.hapticKind === 'edge' || sample.hapticKind === 'hazard')) {
              spikeImpulse = Math.max(spikeImpulse, sample.hapticKind === 'hazard' ? 1.0 : 0.78);
            }
          }

          // Mark absent hands inactive and prune stale entries
          for (const [id, hand] of map.entries()) {
            if (!incomingIds.has(id)) {
              hand.active = false;
              if (now - hand.lastSeenMs > 4_000) {
                map.delete(id);
              }
            }
          }

          if (spikeImpulse > 0) {
            pendingSpikeRef.current = Math.max(pendingSpikeRef.current, spikeImpulse);
          }

          bpmRef.current = parsed.bpm;
          dominantRegionRef.current = parsed.dominantRegionId;
          activeCountRef.current = parsed.activeTouchCount;
          renderSingleFrameRef.current?.();
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          setAuthStatus('disconnected');
        }
      };

      ws.onerror = () => {
        setAuthError(stageCopy.socketInterrupted);
      };
    },
    [
      hostSecret,
      stageCopy.hostSecretRejected,
      stageCopy.hostSecretRetry,
      stageCopy.socketInterrupted,
      stageCopy.socketOpenError,
    ]
  );

  useEffect(() => {
    return () => {
      wsRef.current?.close();
      wsRef.current = null;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleSelectPhase = useCallback(
    (nextPhase: ExperiencePhase) => {
      setPhase(nextPhase);
      if (nextPhase === 'dark_explore') {
        setShowQrOverlay(false);
      }
      sendHostCommand({ type: 'set_phase', phase: nextPhase, plateSlug });
    },
    [plateSlug, sendHostCommand]
  );

  const handleSelectPlate = useCallback(
    (nextSlug: string) => {
      setPlateSlug(nextSlug);
      sendHostCommand({ type: 'set_phase', phase, plateSlug: nextSlug });
    },
    [phase, sendHostCommand]
  );

  const handleToggleBpm = useCallback(
    (nextBpm: number) => {
      bpmRef.current = nextBpm;
      setBpm(nextBpm);
      usePlateStore.getState().setActiveBpm(nextBpm);
      sendHostCommand({ type: 'set_bpm', bpm: nextBpm });
      renderSingleFrameRef.current?.();
    },
    [sendHostCommand]
  );

  const handleBroadcastNarration = useCallback(
    (textToSend?: string) => {
      const cleaned = (textToSend ?? narrationInput).trim();
      if (cleaned.length === 0) {
        return;
      }
      setLiveBannerText(cleaned);
      sendHostCommand({
        type: 'broadcast_narration',
        text: cleaned,
        highlightRegionId: dominantRegionId,
      });

      // Venue PA speech master fallback via browser speech synthesis when available
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(cleaned);
          utterance.lang = 'en-US';
          utterance.rate = 0.96;
          window.speechSynthesis.speak(utterance);
        } catch {
          // Caption banner remains visible even when TTS is unavailable
        }
      }
    },
    [narrationInput, dominantRegionId, sendHostCommand]
  );

  // 60fps 100-Hand CAD Constellation Renderer + WWDC19 Session 207 Haptic Oscilloscope
  useEffect(() => {
    let rafId: number | null = null;

    const renderFrame = (nowMs: number) => {
      // 1. Render CAD 100-Hand Constellation Canvas when not in reveal_reality
      const stageCanvas = stageCanvasRef.current;
      if (stageCanvas && phase !== 'reveal_reality') {
        const rect = stageCanvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(320, Math.round(rect.width * dpr));
        const h = Math.max(240, Math.round(rect.height * dpr));
        if (stageCanvas.width !== w || stageCanvas.height !== h) {
          stageCanvas.width = w;
          stageCanvas.height = h;
        }
        const ctx = stageCanvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          const cw = rect.width;
          const ch = rect.height;

          ctx.fillStyle = F13_BRAND_SEED.registerA.surfaceEspresso;
          ctx.fillRect(0, 0, cw, ch);

          // 96x80 CAD drafting grid
          ctx.strokeStyle = 'rgba(140, 140, 140, 0.16)';
          ctx.lineWidth = 0.5;
          for (let gx = 0; gx < cw; gx += 96) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, ch);
            ctx.stroke();
          }
          for (let gy = 0; gy < ch; gy += 80) {
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.lineTo(cw, gy);
            ctx.stroke();
          }

          // Centered square projection viewport
          const stageSize = Math.min(cw - 120, ch - 84);
          const stageX = (cw - stageSize) / 2;
          const stageY = (ch - stageSize) / 2;

          // CAD x001 / y001 datum axes
          ctx.strokeStyle = '#595959';
          ctx.lineWidth = 0.5;
          ctx.strokeRect(stageX, stageY, stageSize, stageSize);

          ctx.beginPath();
          ctx.moveTo(0, stageY);
          ctx.lineTo(cw, stageY);
          ctx.moveTo(0, stageY + stageSize);
          ctx.lineTo(cw, stageY + stageSize);
          ctx.moveTo(stageX, 0);
          ctx.lineTo(stageX, ch);
          ctx.moveTo(stageX + stageSize, 0);
          ctx.lineTo(stageX + stageSize, ch);
          ctx.stroke();

          ctx.fillStyle = '#8C8C8C';
          ctx.font = '400 10px "saans", "Inter", sans-serif';
          ctx.fillText('x001', stageX + 6, stageY - 8);
          ctx.fillText('x002', stageX + stageSize - 28, stageY - 8);
          ctx.fillText('y001', stageX - 30, stageY + 12);
          ctx.fillText('y002', stageX - 30, stageY + stageSize - 4);
          ctx.fillText('++', stageX - 22, stageY - 8);
          ctx.fillText('++', stageX + stageSize + 10, stageY + stageSize + 14);

          // Map SVG viewBox into stage square
          const vb = plate.viewBox;
          const vbW = Math.max(1, vb.width);
          const vbH = Math.max(1, vb.height);
          const pad = 28;
          const scale = Math.min((stageSize - pad * 2) / vbW, (stageSize - pad * 2) / vbH);
          const ox = stageX + (stageSize - vbW * scale) / 2 - vb.x * scale;
          const oy = stageY + (stageSize - vbH * scale) / 2 - vb.y * scale;

          // Collect active hands with smooth 60fps lerp
          const activeHands: InterpolatedHand[] = [];
          const lerpFactor = reducedMotion ? 1 : 0.28;
          for (const hand of handsMapRef.current.values()) {
            hand.x += (hand.targetX - hand.x) * lerpFactor;
            hand.y += (hand.targetY - hand.y) * lerpFactor;
            if (hand.active) {
              activeHands.push(hand);
            }
          }

          // Pass 1: Base blueprint contours
          ctx.save();
          ctx.beginPath();
          ctx.rect(stageX, stageY, stageSize, stageSize);
          ctx.clip();

          ctx.save();
          ctx.translate(ox, oy);
          ctx.scale(scale, scale);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
          ctx.lineWidth = 1.2 / scale;
          for (const prim of stagePrimitives) {
            ctx.stroke(prim.path);
          }

          // Pass 2: Signal-yellow illumination for dominant region or hand-touched regions
          const touchedRegions = new Set<string>();
          if (dominantRegionRef.current) {
            touchedRegions.add(dominantRegionRef.current);
          }
          for (const hand of activeHands) {
            if (hand.regionId) {
              touchedRegions.add(hand.regionId);
            }
          }

          const hotAnchors: Array<{ x: number; y: number }> = [];
          ctx.strokeStyle = F13_BRAND_SEED.registerA.accent;
          ctx.lineWidth = 2.8 / scale;
          for (const prim of stagePrimitives) {
            const isTouched =
              (prim.regionId !== null && touchedRegions.has(prim.regionId)) ||
              activeHands.some((hand) => {
                const hx = ((stageX + hand.x * stageSize) - ox) / scale;
                const hy = ((stageY + hand.y * stageSize) - oy) / scale;
                return prim.anchors.some(
                  (anchor) => Math.hypot(anchor.x - hx, anchor.y - hy) <= 68 / scale
                );
              });
            if (isTouched) {
              ctx.stroke(prim.path);
              for (const anchor of prim.anchors) {
                if (hotAnchors.length < 48) {
                  hotAnchors.push(anchor);
                }
              }
            }
          }
          ctx.restore();

          // Hollow 6x6px Bezier anchor nodes along illuminated vectors
          for (const anchor of hotAnchors) {
            const ax = ox + anchor.x * scale;
            const ay = oy + anchor.y * scale;
            ctx.fillStyle = '#F5F5F5';
            ctx.fillRect(ax - 3, ay - 3, 6, 6);
            ctx.strokeStyle = '#595959';
            ctx.lineWidth = 0.75;
            ctx.strokeRect(ax - 3, ay - 3, 6, 6);
          }

          // Render 100-hand sharp 6x6px fingertip constellation squares
          for (const hand of activeHands) {
            const hx = stageX + hand.x * stageSize;
            const hy = stageY + hand.y * stageSize;

            // Hairline coordinate tick on edge events
            if (hand.hapticKind === 'edge' || hand.hapticKind === 'hazard') {
              ctx.strokeStyle = 'rgba(255, 207, 34, 0.45)';
              ctx.lineWidth = 0.75;
              ctx.beginPath();
              ctx.moveTo(hx - 14, hy);
              ctx.lineTo(hx + 14, hy);
              ctx.moveTo(hx, hy - 14);
              ctx.lineTo(hx, hy + 14);
              ctx.stroke();
            }

            ctx.fillStyle =
              hand.hapticKind === 'edge' || hand.hapticKind === 'hazard'
                ? F13_BRAND_SEED.registerA.accent
                : '#FFFFFF';
            ctx.fillRect(hx - 3, hy - 3, 6, 6);
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 0.75;
            ctx.strokeRect(hx - 3, hy - 3, 6, 6);
          }

          ctx.restore();
          ctx.restore();
        }
      }

      // 2. Render WWDC19 Session 207 Live Haptic Oscilloscope Strip
      const scopeCanvas = scopeCanvasRef.current;
      if (scopeCanvas) {
        const rect = scopeCanvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(300, Math.round(rect.width * dpr));
        const h = Math.max(64, Math.round(rect.height * dpr));
        if (scopeCanvas.width !== w || scopeCanvas.height !== h) {
          scopeCanvas.width = w;
          scopeCanvas.height = h;
        }
        const ctx = scopeCanvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          const sw = rect.width;
          const sh = rect.height;

          ctx.fillStyle = '#191919';
          ctx.fillRect(0, 0, sw, sh);

          // Centerline datum
          const midY = sh * 0.54;
          ctx.strokeStyle = '#3A3A3A';
          ctx.lineWidth = 0.5;
          ctx.beginPath();
          ctx.moveTo(0, midY);
          ctx.lineTo(sw, midY);
          ctx.stroke();

          // Compute cardiac lub-dub continuous envelope synced to current BPM
          const beatPeriodMs = 60_000 / Math.max(40, bpmRef.current);
          const beatPhase = (nowMs % beatPeriodMs) / beatPeriodMs;
          const lub = Math.exp(-Math.pow((beatPhase - 0.12) / 0.035, 2));
          const dub = 0.62 * Math.exp(-Math.pow((beatPhase - 0.27) / 0.042, 2));
          const touchLift = Math.min(0.28, activeCountRef.current * 0.02);
          const contSample = Math.min(1, (lub + dub) * 0.78 + touchLift);

          // Push latest sample into ring buffers (60fps normally, or one stepped sample per tick under reducedMotion)
          const trans = transientHistoryRef.current;
          trans.shift();
          const spike = pendingSpikeRef.current;
          trans.push(spike);
          pendingSpikeRef.current = reducedMotion ? 0 : spike * 0.45;

          const cont = continuousHistoryRef.current;
          cont.shift();
          cont.push(contSample);

          const contArr = continuousHistoryRef.current;
          const transArr = transientHistoryRef.current;
          const stepX = sw / Math.max(1, contArr.length - 1);
          const wavePhase = reducedMotion ? 0 : nowMs * 0.01;

          // Continuous waveform (#FFFFFF 1px line)
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          for (let i = 0; i < contArr.length; i += 1) {
            const amp = contArr[i] ?? 0;
            const x = i * stepX;
            const y = midY - amp * (sh * 0.36) * Math.sin(i * 0.45 + wavePhase);
            if (i === 0) {
              ctx.moveTo(x, y);
            } else {
              ctx.lineTo(x, y);
            }
          }
          ctx.stroke();

          // Transient edge spikes (#FFCF22 razor-sharp impulse needles)
          ctx.strokeStyle = F13_BRAND_SEED.registerA.accent;
          ctx.lineWidth = 1.5;
          for (let i = 0; i < transArr.length; i += 1) {
            const amp = transArr[i] ?? 0;
            if (amp > 0.05) {
              const x = i * stepX;
              const spikeH = amp * (sh * 0.42);
              ctx.beginPath();
              ctx.moveTo(x, midY - spikeH);
              ctx.lineTo(x, midY + spikeH * 0.35);
              ctx.stroke();
            }
          }

          // Micro labels inside oscilloscope
          ctx.fillStyle = '#BFBFBF';
          ctx.font = '400 10px "saans", "Inter", sans-serif';
          ctx.fillText('Haptic telemetry · Transient (#FFCF22) · Continuous cardiac', 12, 16);

          ctx.restore();
        }
      }
    };

    if (reducedMotion) {
      const scheduleSingleFrame = () => {
        if (rafId !== null) {
          return;
        }
        rafId = requestAnimationFrame((ts) => {
          rafId = null;
          renderFrame(ts);
        });
      };
      renderSingleFrameRef.current = scheduleSingleFrame;
      scheduleSingleFrame();
    } else {
      renderSingleFrameRef.current = null;
      const tick = (ts: number) => {
        renderFrame(ts);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      renderSingleFrameRef.current = null;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
  }, [plate, stagePrimitives, phase, reducedMotion]);

  const dominantRegionLabel = useMemo(() => {
    if (!dominantRegionId) {
      return 'All contours';
    }
    return (
      plate.livingAid.regions.find((r) => r.id === dominantRegionId)?.label ?? dominantRegionId
    );
  }, [dominantRegionId, plate.livingAid.regions]);

  const isReveal = phase === 'reveal_reality';
  const resolvedPhotoUrl = resolveAssetUrl(plate.photoUrl);

  return (
    <div
      className={`flex h-dvh w-full flex-col overflow-hidden transition-[background-color,color] duration-[600ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
        isReveal ? 'bg-[#F8F9F7] text-[#20231F]' : 'bg-[#222222] text-[#FFFFFF]'
      }`}
    >
      {/* Top 4K Instrument Telemetry Header */}
      <header
        className={`flex h-[56px] shrink-0 items-center justify-between border-b-[0.5px] px-6 ${
          isReveal
            ? 'border-[#D7DAD5] bg-[#F8F9F7]'
            : 'border-[#595959] bg-[#222222]'
        }`}
      >
        <div className="flex items-center gap-3">
          <F13Mark className={`h-auto w-[24px] ${isReveal ? 'text-[#20231F]' : 'text-[#FFFFFF]'}`} />
          <span className="text-[16px] font-normal tracking-[0.24px]">Fingertip</span>
          <span
            aria-hidden="true"
            className={`h-4 w-[0.5px] ${isReveal ? 'bg-[#D7DAD5]' : 'bg-[#595959]'}`}
          />
          <span className={`text-[13px] ${isReveal ? 'text-[#434843]' : 'text-[#BFBFBF]'}`}>
            {plate.title}
          </span>
        </div>

        <div className="flex items-center gap-6 text-[13px] tabular-nums">
          <span>
            <span className={isReveal ? 'text-[#434843]' : 'text-[#8C8C8C]'}>
              {stageCopy.phaseHeaderLabel}{' '}
            </span>
            <span className={isReveal ? 'text-[#20231F]' : 'text-[#FFCF22]'}>
              {phaseLabels[phase]}
            </span>
          </span>
          <span>
            <span className={isReveal ? 'text-[#434843]' : 'text-[#8C8C8C]'}>Hands </span>
            <span>
              {activeTouchCount} / {participantCount}
            </span>
          </span>
          <span>
            <span className={isReveal ? 'text-[#434843]' : 'text-[#8C8C8C]'}>Pulse </span>
            <span>{bpm} BPM</span>
          </span>
          <span className="hidden md:inline">
            <span className={isReveal ? 'text-[#434843]' : 'text-[#8C8C8C]'}>Focus </span>
            <span className={isReveal ? 'text-[#20231F]' : 'text-[#FFCF22]'}>
              {dominantRegionLabel}
            </span>
          </span>
        </div>
      </header>

      {/* Main Projection Viewport */}
      <main className="relative flex-1 overflow-hidden">
        {!isReveal ? (
          <canvas
            ref={stageCanvasRef}
            role="img"
            aria-label={`Live constellation of ${activeTouchCount} active hands tracing ${plate.title}`}
            className="block h-full w-full"
          />
        ) : (
          /* Register B Specimen Reveal + Lazy ThreeReliefCanvas */
          <div className="grid h-full w-full grid-cols-1 gap-6 p-6 md:grid-cols-[36%_1fr] md:p-10">
            <div className="flex flex-col justify-between">
              <div>
                <h1 className="text-[36px] font-normal leading-[1.04] tracking-[-0.03em] text-[#20231F] lg:text-[54px]">
                  {plate.title}
                </h1>
                <p className="mt-5 max-w-[40ch] text-[16px] leading-[1.45] text-[#434843]">
                  {plate.livingAid.overviewSummary}
                </p>
              </div>

              <div className="space-y-3 border-t-[0.5px] border-[#D7DAD5] pt-4">
                <p className="text-[14px] text-[#20231F]">
                  Every line is a real vector. Every boundary has a feel.
                </p>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setRevealDarkVariant((prev) => !prev)}
                    className="min-h-[40px] border-[0.5px] border-[#8C8C8C] bg-[#FFFFFF] px-3 text-[12px] text-[#000000] transition-colors duration-150 hover:bg-[#F5F5F5]"
                  >
                    {revealDarkVariant ? 'Register B plaster' : 'Stage dark relief'}
                  </button>
                  <span className="text-[12px] tabular-nums text-[#434843]">
                    {participantCount} hands · {bpm} BPM
                  </span>
                </div>
              </div>
            </div>

            {/* Borderless #EFF0ED Specimen Tray with 4 inner #20231F dots */}
            <div className="relative flex flex-col bg-[#EFF0ED] p-6">
              <F13FiducialDots variant="inner" />

              <div className="mb-2 flex justify-end">
                <div className="bg-[#222521] px-3.5 py-1.5 text-[12px] text-[#FAFBF9]">
                  {plate.prompt}
                </div>
              </div>

              <div className="relative flex-1 bg-[#FBFCFA] p-4">
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center bg-[#F4F5F2] text-[13px] text-[#434843]">
                      Preparing 3D sculptural relief
                    </div>
                  }
                >
                  <ThreeReliefCanvas
                    svgMarkup={plate.svg}
                    photoUrl={resolvedPhotoUrl}
                    activeRegionId={dominantRegionId ?? null}
                    variant={revealDarkVariant ? 'stage-dark' : 'register-b'}
                    className="h-full w-full"
                  />
                </Suspense>
              </div>
            </div>
          </div>
        )}

        {/* Live Venue PA Narration Strip */}
        {liveBannerText.length > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute bottom-4 left-6 right-6 border-[0.5px] border-[#595959] bg-[#222222]/95 px-5 py-3 text-[18px] font-normal leading-[1.35] text-[#FFFFFF]"
          >
            {liveBannerText}
          </div>
        )}

        {/* Giant Sharp 0px Audience Join QR Overlay */}
        {showQrOverlay && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/75 p-6">
            <div className="relative flex flex-col items-center bg-[#EFF0ED] p-8 md:p-10">
              <F13FiducialDots variant="inner" />

              <div className="border-[0.5px] border-[#8C8C8C] bg-[#FBFCFA] p-5">
                <StageQrCode url={experienceUrl} />
              </div>

              <p className="mt-5 text-[24px] font-normal tracking-[-0.01em] text-[#20231F]">
                fingertip.app/experience
              </p>
              <p className="mt-1 text-[13px] text-[#434843]">
                Scan the plate. Keep your phone silent. Tap Ready.
              </p>
              <div className="mt-5 flex items-center gap-4">
                <span className="text-[13px] tabular-nums text-[#20231F]">
                  {participantCount} phones connected
                </span>
                <button
                  type="button"
                  onClick={() => setShowQrOverlay(false)}
                  className="min-h-[44px] border-[0.5px] border-[#000000] bg-[#FFCF22] px-4 text-[12px] text-[#000000] hover:bg-[#FFDC5E]"
                >
                  Hide QR
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* WWDC19 Session 207 Live Haptic Oscilloscope Strip */}
      <section
        aria-label="Haptic oscilloscope"
        className="h-[88px] shrink-0 border-t-[0.5px] border-[#595959] bg-[#191919]"
      >
        <canvas
          ref={scopeCanvasRef}
          role="img"
          aria-label={`Haptic oscilloscope at ${bpm} BPM with ${activeTouchCount} active touches`}
          className="block h-full w-full"
        />
      </section>

      {/* Stage Host Control Bar */}
      <footer className="shrink-0 border-t-[0.5px] border-[#595959] bg-[#222222] text-[#FFFFFF]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* Host Auth Form (first WS frame only) */}
            {authStatus !== 'authenticated' ? (
              <form onSubmit={handleHostConnect} className="flex items-stretch">
                <label htmlFor={tokenInputId} className="sr-only">
                  {stageCopy.hostSecretLabel}
                </label>
                <input
                  id={tokenInputId}
                  type="password"
                  value={hostSecret}
                  onChange={(e) => setHostSecret(e.target.value)}
                  placeholder={stageCopy.hostSecretPlaceholder}
                  className="h-[38px] w-[180px] rounded-none border-[0.5px] border-r-0 border-[#595959] bg-[#191919] px-2.5 text-[12px] text-[#FFFFFF] placeholder:text-[#8C8C8C] focus:border-[#FFCF22]"
                />
                <button
                  type="submit"
                  disabled={authStatus === 'connecting' || hostSecret.trim().length === 0}
                  className="h-[38px] rounded-none border-[0.5px] border-[#FFCF22] bg-[#FFCF22] px-3 text-[12px] text-[#000000] hover:bg-[#FFDC5E] disabled:bg-[#595959] disabled:text-[#BFBFBF]"
                >
                  {authStatus === 'connecting' ? 'Connecting' : 'Connect'}
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#2CE65C]">Host authenticated</span>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="h-[34px] border-[0.5px] border-[#595959] px-2.5 text-[11px] text-[#BFBFBF] hover:bg-[#2F2F2F]"
                >
                  Disconnect
                </button>
              </div>
            )}

            {/* Phase Selector */}
            <div
              role="radiogroup"
              aria-label={stageCopy.phaseAriaLabel}
              className="inline-flex border-[0.5px] border-[#595959]"
            >
              {PHASE_LIST.map((item, index) => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={phase === item}
                  onClick={() => handleSelectPhase(item)}
                  className={`h-[38px] px-3 text-[11px] transition-colors duration-150 ${
                    index > 0 ? 'border-l-[0.5px] border-[#595959]' : ''
                  } ${
                    phase === item
                      ? 'bg-[#FFFFFF] text-[#000000]'
                      : 'bg-[#222222] text-[#FFFFFF] hover:bg-[#303030]'
                  }`}
                >
                  {phaseLabels[item]}
                </button>
              ))}
            </div>

            {/* Plate Selector */}
            <label htmlFor={plateSelectId} className="sr-only">
              Active tactile plate
            </label>
            <select
              id={plateSelectId}
              value={plateSlug}
              onChange={(e) => handleSelectPlate(e.target.value)}
              className="h-[38px] rounded-none border-[0.5px] border-[#595959] bg-[#191919] px-2.5 text-[12px] text-[#FFFFFF]"
            >
              {STAGE_PLATE_PRESETS.map((preset) => (
                <option key={preset.slug} value={preset.slug}>
                  {preset.label}
                </option>
              ))}
            </select>

            {/* BPM 72 <-> 150 Toggle */}
            <div role="radiogroup" aria-label="Heartbeat BPM" className="inline-flex border-[0.5px] border-[#595959]">
              {[TACTILE_CONSTANTS.RESTING_BPM, TACTILE_CONSTANTS.SPRINT_BPM].map((val, idx) => (
                <button
                  key={val}
                  type="button"
                  role="radio"
                  aria-checked={bpm === val}
                  onClick={() => handleToggleBpm(val)}
                  className={`h-[38px] px-2.5 text-[11px] tabular-nums ${
                    idx > 0 ? 'border-l-[0.5px] border-[#595959]' : ''
                  } ${bpm === val ? 'bg-[#FFFFFF] text-[#000000]' : 'bg-[#222222] text-[#BFBFBF]'}`}
                >
                  {val} BPM
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowQrOverlay((prev) => !prev)}
              className="h-[38px] border-[0.5px] border-[#595959] bg-[#191919] px-3 text-[12px] text-[#FFFFFF] hover:bg-[#303030]"
            >
              {showQrOverlay ? 'Hide QR' : 'Show QR'}
            </button>
            <button
              type="button"
              onClick={() => setControlsCollapsed((prev) => !prev)}
              className="h-[38px] border-[0.5px] border-[#595959] bg-[#191919] px-3 text-[12px] text-[#BFBFBF] hover:bg-[#303030]"
            >
              {controlsCollapsed ? 'Narration (+)' : 'Narration (-)'}
            </button>
          </div>
        </div>

        {authError && (
          <p role="alert" className="border-t-[0.5px] border-[#FF1F17] px-4 py-1.5 text-[12px] text-[#FF7A7A]">
            {authError}
          </p>
        )}

        {!controlsCollapsed && (
          <div className="flex flex-wrap items-center gap-2 border-t-[0.5px] border-[#3A3A3A] px-4 py-2">
            <label htmlFor={narrationInputId} className="sr-only">
              Venue narration text
            </label>
            <input
              id={narrationInputId}
              type="text"
              maxLength={400}
              value={narrationInput}
              onChange={(e) => setNarrationInput(e.target.value)}
              className="h-[38px] min-w-[260px] flex-1 rounded-none border-[0.5px] border-[#595959] bg-[#191919] px-3 text-[12px] text-[#FFFFFF]"
            />
            <button
              type="button"
              onClick={() => handleBroadcastNarration()}
              className="h-[38px] border-[0.5px] border-[#FFFFFF] bg-[#FFFFFF] px-4 text-[12px] text-[#000000] hover:bg-[#F0F0F0]"
            >
              Broadcast
            </button>
            {NARRATION_PRESETS.map((preset, index) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setNarrationInput(preset);
                  handleBroadcastNarration(preset);
                }}
                className="h-[38px] border-[0.5px] border-[#595959] bg-[#222222] px-2.5 text-[11px] tabular-nums text-[#BFBFBF] hover:bg-[#303030]"
              >
                Cue 0{index + 1}
              </button>
            ))}
          </div>
        )}
      </footer>
    </div>
  );
}

export default ExperienceStagePage;
