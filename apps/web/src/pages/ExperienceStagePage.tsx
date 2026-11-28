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
import {
  EXPERIENCE_WS_LIMITS,
  F13_BRAND_SEED,
  FLOW_PATH_REGEX,
  PLATE_SLUG_REGEX,
  TACTILE_CONSTANTS,
  type AppLocale,
  type ExperiencePhase,
  type FlowPathSpec,
  type HapticTelemetryKind,
  type StageHandSample,
  type StageHostMessage,
  type StageServerMessage,
  type TactilePlate,
} from '@fingertip/shared';
import { extractSvgPath2dPrimitives } from '../engine/svgPath2dExtractor';
import { announceToAT } from '../platform/a11yAnnouncer';
import {
  fetchPlateBySlug,
  getWsUrl,
  resolveAssetUrl,
  resolveSafeShareUrl,
} from '../platform/apiClient';
import { isEditableTarget } from '../platform/hardwareKeys';
import { useA11yStore } from '../state/a11yStore';
import { usePlateStore } from '../state/plateStore';
import { F13FiducialDots, FingertipMark } from '../components/F13Icons';
import { SharpQrCode } from '../components/SharpQrCode';

const ThreeReliefCanvas = lazy(() => import('../engine/ThreeReliefCanvas'));

const DARK_EXPLORE_COUNTDOWN_MS = 20_000;
const MAX_XRAY_ANCHOR_NODES = 180;
const MAX_STAGE_HANDS = EXPERIENCE_WS_LIMITS.MAX_AUDIENCE_SOCKETS;
const MAX_STAGE_WS_MESSAGE_CHARS = 262_144;
const FLOW_SAMPLES_PER_CUBIC = 24;
const STATIC_FLOW_MARKER_FRACS = [0.22, 0.5, 0.78] as const;
const ANIMATED_FLOW_BEAD_OFFSETS = [0, 1 / 3, 2 / 3] as const;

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

interface FlowSamplePoint {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly dist: number;
}

interface ParsedFlowPath {
  readonly id: string;
  readonly baseBpm: number;
  readonly strokeColor: string;
  readonly path2d: Path2D;
  readonly samples: readonly FlowSamplePoint[];
  readonly totalLength: number;
}

const STAGE_PLATE_PRESETS = [
  { slug: 'human-heart', label: 'Human heart', labelDe: 'Menschliches Herz' },
  { slug: 'acoustic-guitar', label: 'Acoustic guitar', labelDe: 'Akustikgitarre' },
  { slug: 'berlin-mitte', label: 'Berlin Mitte', labelDe: 'Berlin Mitte' },
  { slug: 'renewable-chart', label: 'Renewable energy', labelDe: 'Erneuerbare Energie' },
] as const;

const PHASE_LIST: readonly ExperiencePhase[] = [
  'lobby',
  'dark_explore',
  'reveal_reality',
  'complete',
];

const VALID_STAGE_PHASES: ReadonlySet<ExperiencePhase> = new Set(PHASE_LIST);
const VALID_HAPTIC_KINDS: ReadonlySet<HapticTelemetryKind> = new Set([
  'edge',
  'region',
  'heartbeat',
  'hazard',
  'none',
]);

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
      stageTitlePrefix: 'Fingertip Bühne',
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
      timerHeaderLabel: 'Beat',
      handsHeaderLabel: 'Hände',
      pulseHeaderLabel: 'Puls',
      focusHeaderLabel: 'Fokus',
      allContours: 'Alle Konturen',
      revealReady: 'Enthüllung bereit',
      revealReadyAnnounce: 'Zwanzig Sekunden erreicht. Enthüllung bereit.',
      vectorXrayLabel: 'Vektor-Röntgen',
      vectorXrayOn: 'Vektor-Röntgen aktiviert.',
      vectorXrayOff: 'Vektor-Röntgen deaktiviert.',
      xrayPathsUnit: 'Pfade',
      xrayAnchorsUnit: 'Anker',
      xrayRegionsUnit: 'Bereiche',
      xrayNativeSvg: 'Natives SVG',
      oscilloscopeAriaLabel: 'Haptik-Oszilloskop',
      oscilloscopeLegend: 'Haptik-Telemetrie · Transiente Kante · Kontinuierlicher Herzschlag',
      revealTagline: 'Jede Linie ist ein echter Vektor. Jede Kante ist fühlbar.',
      reliefLightLabel: 'Register-B-Gips',
      reliefDarkLabel: 'Dunkles Bühnenrelief',
      handsLower: 'Hände',
      reliefFallback: '3D-Relief wird vorbereitet',
      qrLabelPrefix: 'Publikums-QR-Code für',
      qrInstruction: 'Code scannen. Telefon stumm lassen. Bereit tippen.',
      phonesConnected: 'Telefone verbunden',
      hideQr: 'QR ausblenden',
      showQr: 'QR zeigen',
      connectCta: 'Verbinden',
      connectingCta: 'Verbinde',
      hostAuthenticated: 'Host verbunden',
      disconnectCta: 'Trennen',
      activePlateLabel: 'Aktive Tastgrafik',
      heartbeatBpmLabel: 'Herzschlag BPM',
      narrationExpand: 'Ansage (+)',
      narrationCollapse: 'Ansage (-)',
      narrationInputLabel: 'Saal-Ansagetext',
      broadcastCta: 'Senden',
      cuePrefix: 'Hinweis',
      hotkeyHint: 'Tasten: 1-4 Phase · B Puls · Q QR · X Röntgen',
      phaseAnnouncePrefix: 'Bühnenphase',
      plateAnnouncePrefix: 'Aktive Platte',
      bpmAnnouncePrefix: 'Herzschlag',
    };
  }
  return {
    stageTitlePrefix: 'Fingertip Keynote Stage',
    hostSecretLabel: 'Host secret',
    hostSecretPlaceholder: 'Host secret',
    hostSecretRejected: 'Host secret rejected.',
    hostSecretRetry: 'Verify the host secret and reconnect.',
    socketOpenError: 'Stage socket could not open. Check the server connection and retry.',
    socketInterrupted: 'Stage WebSocket interrupted. Reconnect with your host secret.',
    phaseHeaderLabel: 'Phase',
    phaseAriaLabel: 'Stage phase',
    timerHeaderLabel: 'Beat',
    handsHeaderLabel: 'Hands',
    pulseHeaderLabel: 'Pulse',
    focusHeaderLabel: 'Focus',
    allContours: 'All contours',
    revealReady: 'Reveal ready',
    revealReadyAnnounce: 'Twenty seconds reached. Reveal ready.',
    vectorXrayLabel: 'Vector X-Ray',
    vectorXrayOn: 'Vector X-Ray enabled.',
    vectorXrayOff: 'Vector X-Ray disabled.',
    xrayPathsUnit: 'paths',
    xrayAnchorsUnit: 'anchors',
    xrayRegionsUnit: 'regions',
    xrayNativeSvg: 'Native SVG',
    oscilloscopeAriaLabel: 'Haptic oscilloscope',
    oscilloscopeLegend: 'Haptic telemetry · Transient edge · Continuous cardiac',
    revealTagline: 'Every line is a real vector. Every boundary has a feel.',
    reliefLightLabel: 'Register B plaster',
    reliefDarkLabel: 'Stage dark relief',
    handsLower: 'hands',
    reliefFallback: 'Preparing 3D sculptural relief',
    qrLabelPrefix: 'Audience join QR code for',
    qrInstruction: 'Scan the plate. Keep your phone silent. Tap Ready.',
    phonesConnected: 'phones connected',
    hideQr: 'Hide QR',
    showQr: 'Show QR',
    connectCta: 'Connect',
    connectingCta: 'Connecting',
    hostAuthenticated: 'Host authenticated',
    disconnectCta: 'Disconnect',
    activePlateLabel: 'Active tactile plate',
    heartbeatBpmLabel: 'Heartbeat BPM',
    narrationExpand: 'Narration (+)',
    narrationCollapse: 'Narration (-)',
    narrationInputLabel: 'Venue narration text',
    broadcastCta: 'Broadcast',
    cuePrefix: 'Cue',
    hotkeyHint: 'Keys: 1-4 phase · B pulse · Q QR · X X-Ray',
    phaseAnnouncePrefix: 'Stage phase',
    plateAnnouncePrefix: 'Active plate',
    bpmAnnouncePrefix: 'Pulse set to',
  };
}

const NARRATION_PRESETS_BY_LOCALE: Record<AppLocale, readonly [string, string, string]> = {
  en: [
    'Scan the plate. Keep your phone silent. Tap Ready and close your eyes for twenty seconds.',
    'Hands in this room are tracing the exact same arch of the aorta — without seeing a single pixel.',
    'Now open your eyes. Every line you felt is a real editable vector.',
  ],
  de: [
    'Code scannen. Telefon stumm lassen. Bereit tippen und zwanzig Sekunden die Augen schließen.',
    'Hände in diesem Raum ertasten gerade denselben Aortenbogen — ohne einen einzigen Pixel zu sehen.',
    'Jetzt die Augen öffnen. Jede Linie, die du gespürt hast, ist ein echter editierbarer Vektor.',
  ],
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStagePhase(value: unknown): value is ExperiencePhase {
  return typeof value === 'string' && VALID_STAGE_PHASES.has(value as ExperiencePhase);
}

function isHapticKind(value: unknown): value is HapticTelemetryKind {
  return typeof value === 'string' && VALID_HAPTIC_KINDS.has(value as HapticTelemetryKind);
}

function isBoundedString(value: unknown, minLen: number, maxLen: number): value is string {
  return typeof value === 'string' && value.length >= minLen && value.length <= maxLen;
}

function isValidPlateSlug(value: unknown): value is string {
  return typeof value === 'string' && PLATE_SLUG_REGEX.test(value);
}

function isFiniteNumberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function parseStageHandSample(raw: unknown): StageHandSample | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    !isBoundedString(raw.id, 1, 128) ||
    !isFiniteNumberInRange(raw.x, 0, 1) ||
    !isFiniteNumberInRange(raw.y, 0, 1) ||
    typeof raw.active !== 'boolean' ||
    !isFiniteNumberInRange(raw.velocity, 0, 5_000) ||
    !isHapticKind(raw.hapticKind)
  ) {
    return null;
  }
  if (raw.regionId !== undefined && !isBoundedString(raw.regionId, 1, 120)) {
    return null;
  }
  return {
    id: raw.id,
    x: raw.x,
    y: raw.y,
    active: raw.active,
    ...(typeof raw.regionId === 'string' ? { regionId: raw.regionId } : {}),
    velocity: raw.velocity,
    hapticKind: raw.hapticKind,
  };
}

function parseStageServerMessage(raw: string): StageServerMessage | null {
  if (raw.length === 0 || raw.length > MAX_STAGE_WS_MESSAGE_CHARS) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainRecord(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  switch (parsed.type) {
    case 'auth_ok': {
      if (
        !isStagePhase(parsed.phase) ||
        !isValidPlateSlug(parsed.plateSlug) ||
        !isFiniteNumberInRange(parsed.participantCount, 0, 10_000) ||
        !isFiniteNumberInRange(parsed.bpm, 40, 220)
      ) {
        return null;
      }
      return {
        type: 'auth_ok',
        phase: parsed.phase,
        plateSlug: parsed.plateSlug,
        participantCount: Math.round(parsed.participantCount),
        bpm: Math.round(parsed.bpm),
      };
    }

    case 'auth_error': {
      if (!isBoundedString(parsed.message, 0, 400)) {
        return null;
      }
      return {
        type: 'auth_error',
        message: parsed.message,
      };
    }

    case 'constellation_tick': {
      if (
        !isFiniteNumberInRange(parsed.serverTimeMs, 0, Number.MAX_SAFE_INTEGER) ||
        !isStagePhase(parsed.phase) ||
        !isValidPlateSlug(parsed.plateSlug) ||
        !isFiniteNumberInRange(parsed.bpm, 40, 220) ||
        !isFiniteNumberInRange(parsed.participantCount, 0, 10_000) ||
        !isFiniteNumberInRange(parsed.activeTouchCount, 0, 10_000) ||
        !Array.isArray(parsed.hands)
      ) {
        return null;
      }
      if (
        parsed.dominantRegionId !== undefined &&
        !isBoundedString(parsed.dominantRegionId, 1, 120)
      ) {
        return null;
      }

      const hands: StageHandSample[] = [];
      const limit = Math.min(parsed.hands.length, MAX_STAGE_HANDS);
      for (let i = 0; i < limit; i += 1) {
        const sample = parseStageHandSample(parsed.hands[i]);
        if (sample) {
          hands.push(sample);
        }
      }

      return {
        type: 'constellation_tick',
        serverTimeMs: parsed.serverTimeMs,
        phase: parsed.phase,
        plateSlug: parsed.plateSlug,
        bpm: Math.round(parsed.bpm),
        participantCount: Math.round(parsed.participantCount),
        activeTouchCount: Math.round(parsed.activeTouchCount),
        ...(typeof parsed.dominantRegionId === 'string'
          ? { dominantRegionId: parsed.dominantRegionId }
          : {}),
        hands,
      };
    }

    default:
      return null;
  }
}

function extractLinearPathNumbers(raw: string, maxNumbers = 128): number[] {
  const out: number[] = [];
  const len = Math.min(raw.length, 2_048);
  let i = 0;

  while (i < len && out.length < maxNumbers) {
    const ch = raw.charCodeAt(i);
    const isStart = (ch >= 48 && ch <= 57) || ch === 45 || ch === 46;
    if (!isStart) {
      i += 1;
      continue;
    }

    const start = i;
    i += 1;
    let seenDot = ch === 46;

    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        i += 1;
      } else if (c === 46 && !seenDot) {
        seenDot = true;
        i += 1;
      } else {
        break;
      }
    }

    const num = Number(raw.slice(start, i));
    if (Number.isFinite(num)) {
      out.push(num);
    }
  }

  return out;
}

function resolveDarkCanvasFlowStroke(color?: string): string {
  if (!color) {
    return 'rgba(255, 207, 34, 0.72)';
  }
  const normalized = color.trim().toLowerCase();
  if (normalized === '#ffcf22' || normalized === '#f6c537') {
    return '#FFCF22';
  }
  if (normalized === '#20231f' || normalized === '#000000' || normalized === '#000') {
    return 'rgba(255, 255, 255, 0.62)';
  }
  return 'rgba(255, 207, 34, 0.58)';
}

function parseValidatedFlowPaths(flowPaths: readonly FlowPathSpec[]): ParsedFlowPath[] {
  if (typeof Path2D === 'undefined') {
    return [];
  }

  const parsed: ParsedFlowPath[] = [];

  for (const fp of flowPaths) {
    const trimmed = fp.d.trim();
    if (!FLOW_PATH_REGEX.test(trimmed)) {
      continue;
    }

    const firstCurveIdx = trimmed.indexOf('C');
    if (firstCurveIdx <= 1) {
      continue;
    }

    const moveNums = extractLinearPathNumbers(trimmed.slice(1, firstCurveIdx), 4);
    if (moveNums.length < 2) {
      continue;
    }

    const curveNums = extractLinearPathNumbers(trimmed.slice(firstCurveIdx + 1), 120);
    if (curveNums.length < 6) {
      continue;
    }

    let path2d: Path2D;
    try {
      path2d = new Path2D(trimmed);
    } catch {
      continue;
    }

    let p0x = moveNums[0] ?? 0;
    let p0y = moveNums[1] ?? 0;
    const samples: FlowSamplePoint[] = [];
    let cumulativeDist = 0;

    for (let i = 0; i + 5 < curveNums.length; i += 6) {
      const x1 = curveNums[i] ?? p0x;
      const y1 = curveNums[i + 1] ?? p0y;
      const x2 = curveNums[i + 2] ?? p0x;
      const y2 = curveNums[i + 3] ?? p0y;
      const x3 = curveNums[i + 4] ?? p0x;
      const y3 = curveNums[i + 5] ?? p0y;

      for (let step = i === 0 ? 0 : 1; step <= FLOW_SAMPLES_PER_CUBIC; step += 1) {
        const t = step / FLOW_SAMPLES_PER_CUBIC;
        const mt = 1 - t;
        const mt2 = mt * mt;
        const t2 = t * t;

        const x = mt2 * mt * p0x + 3 * mt2 * t * x1 + 3 * mt * t2 * x2 + t2 * t * x3;
        const y = mt2 * mt * p0y + 3 * mt2 * t * y1 + 3 * mt * t2 * y2 + t2 * t * y3;

        const dx = 3 * mt2 * (x1 - p0x) + 6 * mt * t * (x2 - x1) + 3 * t2 * (x3 - x2);
        const dy = 3 * mt2 * (y1 - p0y) + 6 * mt * t * (y2 - y1) + 3 * t2 * (y3 - y2);
        const angle = Math.atan2(dy, dx);

        const prev = samples[samples.length - 1];
        if (prev) {
          cumulativeDist += Math.hypot(x - prev.x, y - prev.y);
        }

        samples.push({ x, y, angle, dist: cumulativeDist });
      }

      p0x = x3;
      p0y = y3;
    }

    if (samples.length >= 2 && cumulativeDist > 0.5) {
      parsed.push({
        id: fp.id,
        baseBpm: Math.max(30, fp.baseBpm || TACTILE_CONSTANTS.RESTING_BPM),
        strokeColor: resolveDarkCanvasFlowStroke(fp.color),
        path2d,
        samples,
        totalLength: cumulativeDist,
      });
    }
  }

  return parsed;
}

function sampleFlowPathAtFraction(
  flow: ParsedFlowPath,
  fraction: number
): { x: number; y: number; angle: number } {
  const clamped = Math.min(1, Math.max(0, fraction));
  const targetDist = clamped * flow.totalLength;
  const { samples } = flow;

  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    const midSample = samples[mid];
    if (midSample && midSample.dist < targetDist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = samples[lo] ?? samples[0];
  const b = samples[hi] ?? a;
  if (!a || !b) {
    return { x: 0, y: 0, angle: 0 };
  }
  const span = b.dist - a.dist;
  const alpha = span > 1e-6 ? Math.min(1, Math.max(0, (targetDist - a.dist) / span)) : 0;
  return {
    x: a.x + (b.x - a.x) * alpha,
    y: a.y + (b.y - a.y) * alpha,
    angle: b.angle,
  };
}

function drawDirectionalFlowMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  isStatic: boolean
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  ctx.beginPath();
  if (isStatic) {
    // Crisp directional chevron marker for reduced-motion mode
    ctx.moveTo(5, 0);
    ctx.lineTo(-4, -4);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fillStyle = F13_BRAND_SEED.registerA.surfaceEspresso;
    ctx.fill();
    ctx.strokeStyle = F13_BRAND_SEED.registerA.accent;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  } else {
    // High-contrast signal-yellow directional bead aligned to flow tangent
    ctx.moveTo(6, 0);
    ctx.lineTo(-4, -4);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fillStyle = F13_BRAND_SEED.registerA.accent;
    ctx.fill();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 0.85;
    ctx.stroke();
  }

  ctx.restore();
}

export function ExperienceStagePage() {
  const locale = useA11yStore((state) => state.locale);
  const reducedMotion = useA11yStore((state) => state.reducedMotion);
  const phaseLabels = PHASE_LABELS[locale];
  const stageCopy = useMemo(() => getStageCopy(locale), [locale]);
  const narrationPresets = NARRATION_PRESETS_BY_LOCALE[locale];
  const tokenInputId = useId();
  const authErrorId = useId();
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
  const [narrationInput, setNarrationInput] = useState<string>(
    () => NARRATION_PRESETS_BY_LOCALE[useA11yStore.getState().locale][0]
  );
  const [liveBannerText, setLiveBannerText] = useState<string>('');
  const [showQrOverlay, setShowQrOverlay] = useState<boolean>(true);
  const [vectorXray, setVectorXray] = useState<boolean>(false);
  const [darkExploreRemainingMs, setDarkExploreRemainingMs] = useState<number>(
    DARK_EXPLORE_COUNTDOWN_MS
  );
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
  const vectorXrayRef = useRef<boolean>(vectorXray);
  const stageCopyRef = useRef(stageCopy);
  const renderSingleFrameRef = useRef<(() => void) | null>(null);

  bpmRef.current = bpm;
  dominantRegionRef.current = dominantRegionId;
  activeCountRef.current = activeTouchCount;
  vectorXrayRef.current = vectorXray;
  stageCopyRef.current = stageCopy;

  // Keep preset narration cue synchronized when switching UI locale
  useEffect(() => {
    setNarrationInput((current) => {
      const otherLocale: AppLocale = locale === 'en' ? 'de' : 'en';
      const idx = NARRATION_PRESETS_BY_LOCALE[otherLocale].indexOf(current);
      if (idx >= 0) {
        return NARRATION_PRESETS_BY_LOCALE[locale][idx] ?? current;
      }
      return current;
    });
  }, [locale]);

  const experienceUrl = useMemo(() => resolveSafeShareUrl(undefined, '/experience'), []);
  const displayExperienceUrl = useMemo(
    () => experienceUrl.replace(/^https?:\/\//, ''),
    [experienceUrl]
  );

  const stagePrimitives = useMemo(
    () =>
      extractSvgPath2dPrimitives(plate.svg, plate.livingAid.regions, {
        maxPrimitives: 360,
        maxAnchorsPerPrimitive: 5,
      }),
    [plate]
  );

  const xrayAnchorSummary = useMemo(() => {
    const allAnchors: Array<{ x: number; y: number }> = [];
    for (const prim of stagePrimitives) {
      for (const anchor of prim.anchors) {
        allAnchors.push(anchor);
      }
    }

    const totalAnchors = allAnchors.length;
    if (totalAnchors <= MAX_XRAY_ANCHOR_NODES) {
      return { points: allAnchors, totalAnchors };
    }

    const sampled: Array<{ x: number; y: number }> = [];
    const step = totalAnchors / MAX_XRAY_ANCHOR_NODES;
    for (let i = 0; i < MAX_XRAY_ANCHOR_NODES; i += 1) {
      const candidate = allAnchors[Math.floor(i * step)];
      if (candidate) {
        sampled.push(candidate);
      }
    }
    return { points: sampled, totalAnchors };
  }, [stagePrimitives]);

  const parsedFlowPaths = useMemo(
    () => parseValidatedFlowPaths(plate.livingAid.flowPaths),
    [plate.livingAid.flowPaths]
  );

  // Repaint single-frame reduced-motion canvas immediately when Vector X-Ray toggles
  useEffect(() => {
    renderSingleFrameRef.current?.();
  }, [vectorXray]);

  // 20-second Dark Explore countdown beat timer (100ms interval, clears cleanly on exit/unmount)
  useEffect(() => {
    if (phase !== 'dark_explore') {
      setDarkExploreRemainingMs(DARK_EXPLORE_COUNTDOWN_MS);
      return;
    }

    const startedAt = Date.now();
    setDarkExploreRemainingMs(DARK_EXPLORE_COUNTDOWN_MS);
    let announcedReady = false;

    const intervalId = window.setInterval(() => {
      const remaining = Math.max(0, DARK_EXPLORE_COUNTDOWN_MS - (Date.now() - startedAt));
      setDarkExploreRemainingMs(remaining);
      if (remaining === 0) {
        window.clearInterval(intervalId);
        if (!announcedReady) {
          announcedReady = true;
          announceToAT(stageCopyRef.current.revealReadyAnnounce, 'normal', undefined, {
            allowDuringGradiumSpeech: true,
          });
        }
      }
    }, 100);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [phase]);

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

          for (const sample of parsed.hands) {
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
        if (wsRef.current !== ws) {
          return;
        }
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
      if (nextPhase !== 'lobby') {
        setShowQrOverlay(false);
      }
      sendHostCommand({ type: 'set_phase', phase: nextPhase, plateSlug });
      announceToAT(
        `${stageCopy.phaseAnnouncePrefix}: ${phaseLabels[nextPhase]}`,
        'normal',
        undefined,
        { allowDuringGradiumSpeech: true }
      );
    },
    [phaseLabels, plateSlug, sendHostCommand, stageCopy.phaseAnnouncePrefix]
  );

  const handleSelectPlate = useCallback(
    (nextSlug: string) => {
      setPlateSlug(nextSlug);
      sendHostCommand({ type: 'set_phase', phase, plateSlug: nextSlug });
      const preset = STAGE_PLATE_PRESETS.find((item) => item.slug === nextSlug);
      const presetLabel = preset ? (locale === 'de' ? preset.labelDe : preset.label) : nextSlug;
      announceToAT(
        `${stageCopy.plateAnnouncePrefix}: ${presetLabel}`,
        'normal',
        undefined,
        { allowDuringGradiumSpeech: true }
      );
    },
    [locale, phase, sendHostCommand, stageCopy.plateAnnouncePrefix]
  );

  const handleToggleBpm = useCallback(
    (nextBpm: number) => {
      bpmRef.current = nextBpm;
      setBpm(nextBpm);
      usePlateStore.getState().setActiveBpm(nextBpm);
      sendHostCommand({ type: 'set_bpm', bpm: nextBpm });
      renderSingleFrameRef.current?.();
      announceToAT(`${stageCopy.bpmAnnouncePrefix} ${nextBpm} BPM`, 'normal', undefined, {
        allowDuringGradiumSpeech: true,
      });
    },
    [sendHostCommand, stageCopy.bpmAnnouncePrefix]
  );

  const handleToggleVectorXray = useCallback(() => {
    setVectorXray((prev) => {
      const next = !prev;
      vectorXrayRef.current = next;
      announceToAT(
        next ? stageCopy.vectorXrayOn : stageCopy.vectorXrayOff,
        'normal',
        undefined,
        { allowDuringGradiumSpeech: true }
      );
      return next;
    });
  }, [stageCopy.vectorXrayOff, stageCopy.vectorXrayOn]);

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
          utterance.lang = locale === 'de' ? 'de-DE' : 'en-US';
          utterance.rate = 0.96;
          window.speechSynthesis.speak(utterance);
        } catch {
          // Caption banner remains visible even when TTS is unavailable
        }
      }
    },
    [narrationInput, dominantRegionId, locale, sendHostCommand]
  );

  // Stage Director Hotkeys: 1-4 phase, B pulse (72 <-> 150), Q QR, X Vector X-Ray
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      if (document.querySelector('dialog[open]') !== null) {
        return;
      }
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === '1') {
        event.preventDefault();
        handleSelectPhase('lobby');
      } else if (key === '2') {
        event.preventDefault();
        handleSelectPhase('dark_explore');
      } else if (key === '3') {
        event.preventDefault();
        handleSelectPhase('reveal_reality');
      } else if (key === '4') {
        event.preventDefault();
        handleSelectPhase('complete');
      } else if (key === 'b') {
        event.preventDefault();
        const nextBpm =
          bpmRef.current === TACTILE_CONSTANTS.RESTING_BPM
            ? TACTILE_CONSTANTS.SPRINT_BPM
            : TACTILE_CONSTANTS.RESTING_BPM;
        handleToggleBpm(nextBpm);
      } else if (key === 'q') {
        event.preventDefault();
        setShowQrOverlay((prev) => !prev);
      } else if (key === 'x') {
        event.preventDefault();
        handleToggleVectorXray();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [handleSelectPhase, handleToggleBpm, handleToggleVectorXray]);

  // 60fps 100-Hand CAD Constellation Renderer + Vector X-Ray + WWDC19 Session 207 Haptic Oscilloscope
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
          const stageSize = Math.max(120, Math.min(cw - 120, ch - 84));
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
          ctx.font = '400 10px "f13-saans", "f13-inter", sans-serif';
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

          const isXrayActive = vectorXrayRef.current;

          // Clipped stage projection viewport
          ctx.save();
          ctx.beginPath();
          ctx.rect(stageX, stageY, stageSize, stageSize);
          ctx.clip();

          // Pass 1: Base blueprint contours (+ Vector X-Ray wireframe overlay when enabled)
          ctx.save();
          ctx.translate(ox, oy);
          ctx.scale(scale, scale);

          ctx.strokeStyle = isXrayActive
            ? 'rgba(255, 255, 255, 0.42)'
            : 'rgba(255, 255, 255, 0.2)';
          ctx.lineWidth = (isXrayActive ? 1.1 : 1.2) / scale;
          for (const prim of stagePrimitives) {
            ctx.stroke(prim.path);
          }

          if (isXrayActive) {
            // Subtle signal-yellow CAD wireframe contour pass
            ctx.strokeStyle = 'rgba(255, 207, 34, 0.35)';
            ctx.lineWidth = 1.6 / scale;
            ctx.setLineDash([4 / scale, 4 / scale]);
            for (const prim of stagePrimitives) {
              ctx.stroke(prim.path);
            }
            ctx.setLineDash([]);

            // Validated directional flowPaths splines synced to cardiac/fluid layer
            for (const flow of parsedFlowPaths) {
              ctx.strokeStyle = flow.strokeColor;
              ctx.lineWidth = 2.0 / scale;
              ctx.setLineDash([5 / scale, 4 / scale]);
              ctx.stroke(flow.path2d);
            }
            ctx.setLineDash([]);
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
                const hx = (stageX + hand.x * stageSize - ox) / scale;
                const hy = (stageY + hand.y * stageSize - oy) / scale;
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

          // Vector X-Ray: hollow 6x6px #FFCF22 Bezier anchor nodes (capped at 180) + directional flow beads
          if (isXrayActive) {
            ctx.fillStyle = F13_BRAND_SEED.registerA.surfaceEspresso;
            ctx.strokeStyle = F13_BRAND_SEED.registerA.accent;
            ctx.lineWidth = 1.25;
            for (const anchor of xrayAnchorSummary.points) {
              const ax = ox + anchor.x * scale;
              const ay = oy + anchor.y * scale;
              ctx.fillRect(ax - 3, ay - 3, 6, 6);
              ctx.strokeRect(ax - 3, ay - 3, 6, 6);
            }

            const elapsedSec = nowMs / 1000;
            const liveBpm = Math.max(40, bpmRef.current);
            for (const flow of parsedFlowPaths) {
              if (reducedMotion) {
                for (const frac of STATIC_FLOW_MARKER_FRACS) {
                  const pt = sampleFlowPathAtFraction(flow, frac);
                  drawDirectionalFlowMarker(ctx, ox + pt.x * scale, oy + pt.y * scale, pt.angle, true);
                }
              } else {
                const speedCyclesPerSec = (liveBpm / flow.baseBpm) * 0.45;
                const baseFrac = (elapsedSec * speedCyclesPerSec) % 1;
                for (const offset of ANIMATED_FLOW_BEAD_OFFSETS) {
                  const frac = (baseFrac + offset) % 1;
                  const pt = sampleFlowPathAtFraction(flow, frac);
                  drawDirectionalFlowMarker(
                    ctx,
                    ox + pt.x * scale,
                    oy + pt.y * scale,
                    pt.angle,
                    false
                  );
                }
              }
            }
          }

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

          // Vector X-Ray single-row bottom-left CAD telemetry readout painted cleanly on canvas
          if (isXrayActive) {
            const copy = stageCopyRef.current;
            const telemetry = `${copy.vectorXrayLabel} · ${stagePrimitives.length} ${copy.xrayPathsUnit} · ${xrayAnchorSummary.totalAnchors} ${copy.xrayAnchorsUnit} · ${plate.livingAid.regions.length} ${copy.xrayRegionsUnit} · ${copy.xrayNativeSvg}`;
            ctx.font = '400 11px "f13-saans", "f13-inter", sans-serif';
            const measuredW = ctx.measureText(telemetry).width;
            const boxX = 16;
            const boxH = 26;
            const boxY = Math.max(14, ch - boxH - 12);
            const boxW = Math.min(cw - 32, Math.ceil(measuredW) + 30);

            ctx.save();
            ctx.fillStyle = 'rgba(25, 25, 25, 0.94)';
            ctx.fillRect(boxX, boxY, boxW, boxH);
            ctx.strokeStyle = F13_BRAND_SEED.registerA.accent;
            ctx.lineWidth = 0.75;
            ctx.strokeRect(boxX, boxY, boxW, boxH);

            ctx.beginPath();
            ctx.rect(boxX + 1, boxY + 1, Math.max(0, boxW - 2), boxH - 2);
            ctx.clip();

            // 6x6px hollow #FFCF22 indicator square
            ctx.fillStyle = F13_BRAND_SEED.registerA.surfaceEspresso;
            ctx.fillRect(boxX + 9, boxY + 10, 6, 6);
            ctx.strokeStyle = F13_BRAND_SEED.registerA.accent;
            ctx.lineWidth = 1.1;
            ctx.strokeRect(boxX + 9, boxY + 10, 6, 6);

            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(telemetry, boxX + 22, boxY + 17);
            ctx.restore();
          }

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
  }, [plate, stagePrimitives, xrayAnchorSummary, parsedFlowPaths, phase, reducedMotion]);

  const plateTitle = locale === 'de' && plate.titleDe ? plate.titleDe : plate.title;
  const plateSummary =
    locale === 'de' && plate.livingAid.overviewSummaryDe
      ? plate.livingAid.overviewSummaryDe
      : plate.livingAid.overviewSummary;

  const dominantRegionLabel = useMemo(() => {
    if (!dominantRegionId) {
      return stageCopy.allContours;
    }
    const found = plate.livingAid.regions.find((r) => r.id === dominantRegionId);
    if (!found) {
      return dominantRegionId;
    }
    return locale === 'de' && found.labelDe ? found.labelDe : found.label;
  }, [dominantRegionId, locale, plate.livingAid.regions, stageCopy.allContours]);

  const isReveal = phase === 'reveal_reality';
  const resolvedPhotoUrl = resolveAssetUrl(plate.photoUrl);
  const darkExploreSeconds = (darkExploreRemainingMs / 1000).toFixed(1);

  return (
    <div
      className={`flex h-dvh w-full flex-col overflow-hidden motion-safe:transition-[background-color,color] motion-safe:duration-[600ms] motion-safe:ease-[cubic-bezier(0.16,1,0.3,1)] ${
        isReveal ? 'bg-[#F8F9F7] text-[#20231F]' : 'bg-[#222222] text-[#FFFFFF]'
      }`}
    >
      {/* Top 4K Instrument Telemetry Header */}
      <header
        className={`flex min-h-[56px] shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b-[length:var(--ft-hairline-width)] px-4 py-2 sm:px-6 ${
          isReveal
            ? 'border-[#D7DAD5] bg-[#F8F9F7]'
            : 'border-[#595959] bg-[#222222]'
        }`}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <FingertipMark className={`h-[26px] w-auto shrink-0 ${isReveal ? 'text-[#20231F]' : 'text-[#FFFFFF]'}`} />
          <span className="text-[1rem] font-normal tracking-[0.24px]">Fingertip</span>
          <span
            aria-hidden="true"
            className={`h-4 w-[var(--ft-hairline-width)] ${isReveal ? 'bg-[#D7DAD5]' : 'bg-[#595959]'}`}
          />
          <span className={`text-[0.8125rem] ${isReveal ? 'text-[#434843]' : 'text-[var(--ft-espresso-meta)]'}`}>
            {plateTitle}
          </span>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 text-[0.8125rem] tabular-nums">
          <span>
            <span className={isReveal ? 'text-[#434843]' : 'text-[var(--ft-espresso-meta)]'}>
              {stageCopy.phaseHeaderLabel}{' '}
            </span>
            <span className={isReveal ? 'text-[#20231F]' : 'text-[#FFCF22]'}>
              {phaseLabels[phase]}
            </span>
          </span>
          {phase === 'dark_explore' && (
            <span className="tabular-nums">
              <span className="text-[var(--ft-espresso-meta)]">{stageCopy.timerHeaderLabel} </span>
              <span
                className={
                  darkExploreRemainingMs === 0 ? 'font-medium text-[#2CE65C]' : 'text-[#FFCF22]'
                }
              >
                {darkExploreRemainingMs === 0
                  ? `0.0 s · ${stageCopy.revealReady}`
                  : `${darkExploreSeconds} s`}
              </span>
            </span>
          )}
          <span>
            <span className={isReveal ? 'text-[#434843]' : 'text-[var(--ft-espresso-meta)]'}>
              {stageCopy.handsHeaderLabel}{' '}
            </span>
            <span>
              {activeTouchCount} / {participantCount}
            </span>
          </span>
          <span>
            <span className={isReveal ? 'text-[#434843]' : 'text-[var(--ft-espresso-meta)]'}>
              {stageCopy.pulseHeaderLabel}{' '}
            </span>
            <span>{bpm} BPM</span>
          </span>
          <span className="hidden md:inline">
            <span className={isReveal ? 'text-[#434843]' : 'text-[var(--ft-espresso-meta)]'}>
              {stageCopy.focusHeaderLabel}{' '}
            </span>
            <span className={isReveal ? 'text-[#20231F]' : 'text-[#FFCF22]'}>
              {dominantRegionLabel}
            </span>
          </span>
        </div>
      </header>

      {/* Main Projection Viewport */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        {!isReveal ? (
          <>
            <h1 className="sr-only">
              {stageCopy.stageTitlePrefix} · {plateTitle}
            </h1>
            <canvas
              ref={stageCanvasRef}
              role="img"
              aria-label={
                locale === 'de'
                  ? `Live-Konstellation mit ${activeTouchCount} aktiven Händen auf ${plateTitle}${vectorXray ? ' mit aktivem Vektor-Röntgen' : ''}`
                  : `Live constellation of ${activeTouchCount} active hands tracing ${plateTitle}${vectorXray ? ' with Vector X-Ray active' : ''}`
              }
              className="block h-full w-full"
            />
          </>
        ) : (
          /* Register B Specimen Reveal + Lazy ThreeReliefCanvas */
          <div className="grid h-full min-h-0 w-full grid-cols-1 gap-6 overflow-y-auto p-6 md:grid-cols-[36%_1fr] md:p-10">
            <div className="flex min-w-0 flex-col justify-between gap-4">
              <div>
                <h1 className="break-words text-[2.25rem] font-normal leading-[1.04] tracking-[-0.03em] text-[#20231F] lg:text-[3.375rem]">
                  {plateTitle}
                </h1>
                <p className="mt-5 max-w-[40ch] text-[1rem] leading-[1.45] text-[#434843]">
                  {plateSummary}
                </p>
              </div>

              <div className="space-y-3 border-t-[length:var(--ft-hairline-width)] border-[#D7DAD5] pt-4">
                <p className="text-[0.875rem] text-[#20231F]">{stageCopy.revealTagline}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    aria-pressed={revealDarkVariant}
                    onClick={() => setRevealDarkVariant((prev) => !prev)}
                    className={`min-h-[48px] border-[length:var(--ft-hairline-width)] px-4 text-[0.8125rem] transition-colors duration-150 ${
                      revealDarkVariant
                        ? 'border-[var(--ft-deck-ink)] bg-[var(--ft-deck-ink)] text-[var(--ft-deck-paper)] hover:opacity-90'
                        : 'border-[#595959] bg-[#FFFFFF] text-[#000000] hover:bg-[#F5F5F5]'
                    }`}
                  >
                    {revealDarkVariant ? stageCopy.reliefLightLabel : stageCopy.reliefDarkLabel}
                  </button>
                  <span className="text-[0.8125rem] tabular-nums text-[#434843]">
                    {participantCount} {stageCopy.handsLower} · {bpm} BPM
                  </span>
                </div>
              </div>
            </div>

            {/* Borderless #EFF0ED Specimen Tray with 4 inner #20231F dots */}
            <div className="relative flex min-h-[260px] flex-col bg-[#EFF0ED] p-6 md:min-h-0">
              <F13FiducialDots variant="inner" />

              <div className="mb-2 flex justify-end">
                <div className="bg-[#222521] px-3.5 py-1.5 text-[0.75rem] text-[#FAFBF9]">
                  {plate.prompt}
                </div>
              </div>

              <div className="relative min-h-[220px] flex-1 bg-[#FBFCFA] p-4 md:min-h-0">
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center bg-[#F4F5F2] text-[0.8125rem] text-[#434843]">
                      {stageCopy.reliefFallback}
                    </div>
                  }
                >
                  <ThreeReliefCanvas
                    svgMarkup={plate.svg}
                    regions={plate.livingAid.regions}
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
            className="pointer-events-none absolute bottom-4 left-4 right-4 border-[length:var(--ft-hairline-width)] border-[#595959] bg-[#222222]/95 px-5 py-3 text-[1.125rem] font-normal leading-[1.35] text-[#FFFFFF] sm:left-6 sm:right-6"
          >
            {liveBannerText}
          </div>
        )}

        {/* Giant Sharp 0px Audience Join QR Overlay */}
        {showQrOverlay && (
          <div className="absolute inset-0 z-10 flex items-center justify-center overflow-y-auto bg-black/75 p-4 sm:p-6">
            <div className="relative flex max-w-full flex-col items-center bg-[#EFF0ED] p-6 sm:p-8 md:p-10">
              <F13FiducialDots variant="inner" />

              <div
                data-curtain-hide="true"
                className="max-w-full border-[length:var(--ft-hairline-width)] border-[#8C8C8C] bg-[#FBFCFA] p-4 sm:p-5"
              >
                <SharpQrCode
                  value={experienceUrl}
                  label={`${stageCopy.qrLabelPrefix} ${experienceUrl}`}
                  sizePx={320}
                  bgColor="#FBFCFA"
                  fgColor="#20231F"
                  className="h-[min(42vh,320px)] w-[min(42vh,320px)] max-w-full"
                />
              </div>

              <p className="mt-5 break-all text-center text-[1.5rem] font-normal tracking-[-0.01em] text-[#20231F]">
                {displayExperienceUrl}
              </p>
              <p className="mt-1 text-center text-[0.8125rem] text-[#434843]">
                {stageCopy.qrInstruction}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-4">
                <span className="text-[0.8125rem] tabular-nums text-[#20231F]">
                  {participantCount} {stageCopy.phonesConnected}
                </span>
                <button
                  type="button"
                  onClick={() => setShowQrOverlay(false)}
                  className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-deck-ink)] bg-[var(--ft-deck-ink)] px-4 text-[0.8125rem] text-[var(--ft-deck-paper)] transition-opacity duration-150 hover:opacity-85"
                >
                  {stageCopy.hideQr}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* WWDC19 Session 207 Live Haptic Oscilloscope Strip */}
      <section
        aria-label={stageCopy.oscilloscopeAriaLabel}
        className="relative h-[80px] shrink-0 border-t-[length:var(--ft-hairline-width)] border-[#595959] bg-[#191919]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1.5 z-[1] flex items-center gap-2 text-[0.75rem] leading-[1.2] text-[var(--ft-espresso-meta)]"
        >
          <span className="inline-block size-[6px] shrink-0 bg-[var(--ft-accent)]" />
          <span>{stageCopy.oscilloscopeLegend}</span>
        </div>
        <canvas
          ref={scopeCanvasRef}
          role="img"
          aria-label={
            locale === 'de'
              ? `Haptik-Oszilloskop bei ${bpm} BPM mit ${activeTouchCount} aktiven Berührungen`
              : `Haptic oscilloscope at ${bpm} BPM with ${activeTouchCount} active touches`
          }
          className="block h-full w-full"
        />
      </section>

      {/* Stage Host Control Bar */}
      <footer className="shrink-0 border-t-[length:var(--ft-hairline-width)] border-[#595959] bg-[#222222] text-[#FFFFFF]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {/* Host Auth Form (first WS frame only — sole yellow primary CTA on /stage) */}
            {authStatus !== 'authenticated' ? (
              <form onSubmit={handleHostConnect} className="flex max-w-full items-stretch">
                <label htmlFor={tokenInputId} className="sr-only">
                  {stageCopy.hostSecretLabel}
                </label>
                <input
                  id={tokenInputId}
                  type="password"
                  value={hostSecret}
                  aria-invalid={authError ? 'true' : 'false'}
                  aria-describedby={authError ? authErrorId : undefined}
                  onChange={(e) => {
                    setHostSecret(e.target.value);
                    if (authError) {
                      setAuthError(null);
                    }
                  }}
                  placeholder={stageCopy.hostSecretPlaceholder}
                  className="min-h-[48px] w-[152px] min-w-0 rounded-none border-[length:var(--ft-hairline-width)] border-r-0 border-[#595959] bg-[#191919] px-3 text-[0.8125rem] text-[#FFFFFF] placeholder:text-[var(--ft-espresso-meta)] focus:border-[#FFCF22] sm:w-[180px]"
                />
                <button
                  type="submit"
                  disabled={authStatus === 'connecting' || hostSecret.trim().length === 0}
                  className="min-h-[48px] shrink-0 rounded-none border-[length:var(--ft-hairline-width)] border-[#FFCF22] bg-[#FFCF22] px-3.5 text-[0.8125rem] text-[#000000] hover:bg-[#FFDC5E] disabled:border-[#595959] disabled:bg-[#595959] disabled:text-[#E5E5E5]"
                >
                  {authStatus === 'connecting' ? stageCopy.connectingCta : stageCopy.connectCta}
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-[0.75rem] text-[#2CE65C]">{stageCopy.hostAuthenticated}</span>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[#595959] px-3 text-[0.75rem] text-[var(--ft-espresso-meta)] hover:bg-[#2F2F2F]"
                >
                  {stageCopy.disconnectCta}
                </button>
              </div>
            )}

            {/* Phase Selector */}
            <div
              role="radiogroup"
              aria-label={stageCopy.phaseAriaLabel}
              className="inline-flex max-w-full flex-wrap border-[length:var(--ft-hairline-width)] border-[#595959]"
            >
              {PHASE_LIST.map((item, index) => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={phase === item}
                  onClick={() => handleSelectPhase(item)}
                  className={`min-h-[48px] px-3 text-[0.75rem] transition-colors duration-150 ${
                    index > 0 ? 'border-l-[length:var(--ft-hairline-width)] border-[#595959]' : ''
                  } ${
                    phase === item
                      ? 'bg-[var(--ft-espresso-ink)] text-[var(--ft-surface-espresso)]'
                      : 'bg-[#222222] text-[#FFFFFF] hover:bg-[#303030]'
                  }`}
                >
                  {phaseLabels[item]}
                </button>
              ))}
            </div>

            {/* Plate Selector */}
            <label htmlFor={plateSelectId} className="sr-only">
              {stageCopy.activePlateLabel}
            </label>
            <select
              id={plateSelectId}
              value={plateSlug}
              onChange={(e) => handleSelectPlate(e.target.value)}
              className="min-h-[48px] rounded-none border-[length:var(--ft-hairline-width)] border-[#595959] bg-[#191919] px-3 text-[0.8125rem] text-[#FFFFFF]"
            >
              {STAGE_PLATE_PRESETS.map((preset) => (
                <option key={preset.slug} value={preset.slug}>
                  {locale === 'de' ? preset.labelDe : preset.label}
                </option>
              ))}
            </select>

            {/* BPM 72 <-> 150 Toggle */}
            <div
              role="radiogroup"
              aria-label={stageCopy.heartbeatBpmLabel}
              className="inline-flex border-[length:var(--ft-hairline-width)] border-[#595959]"
            >
              {[TACTILE_CONSTANTS.RESTING_BPM, TACTILE_CONSTANTS.SPRINT_BPM].map((val, idx) => (
                <button
                  key={val}
                  type="button"
                  role="radio"
                  aria-checked={bpm === val}
                  onClick={() => handleToggleBpm(val)}
                  className={`min-h-[48px] px-3 text-[0.75rem] tabular-nums ${
                    idx > 0 ? 'border-l-[length:var(--ft-hairline-width)] border-[#595959]' : ''
                  } ${
                    bpm === val
                      ? 'bg-[var(--ft-espresso-ink)] text-[var(--ft-surface-espresso)]'
                      : 'bg-[#222222] text-[var(--ft-espresso-meta)] hover:bg-[#303030]'
                  }`}
                >
                  {val} BPM
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={vectorXray}
              onClick={handleToggleVectorXray}
              className={`min-h-[48px] border-[length:var(--ft-hairline-width)] px-3.5 text-[0.8125rem] transition-colors duration-150 ${
                vectorXray
                  ? 'border-[var(--ft-espresso-ink)] bg-[var(--ft-espresso-ink)] text-[var(--ft-surface-espresso)] hover:opacity-90'
                  : 'border-[#595959] bg-[#191919] text-[#FFFFFF] hover:bg-[#303030]'
              }`}
            >
              {stageCopy.vectorXrayLabel}
            </button>
            <button
              type="button"
              aria-pressed={showQrOverlay}
              onClick={() => setShowQrOverlay((prev) => !prev)}
              className={`min-h-[48px] border-[length:var(--ft-hairline-width)] px-3.5 text-[0.8125rem] transition-colors duration-150 ${
                showQrOverlay
                  ? 'border-[var(--ft-espresso-ink)] bg-[var(--ft-espresso-ink)] text-[var(--ft-surface-espresso)] hover:opacity-90'
                  : 'border-[#595959] bg-[#191919] text-[#FFFFFF] hover:bg-[#303030]'
              }`}
            >
              {showQrOverlay ? stageCopy.hideQr : stageCopy.showQr}
            </button>
            <button
              type="button"
              onClick={() => setControlsCollapsed((prev) => !prev)}
              className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[#595959] bg-[#191919] px-3.5 text-[0.8125rem] text-[var(--ft-espresso-meta)] hover:bg-[#303030]"
            >
              {controlsCollapsed ? stageCopy.narrationExpand : stageCopy.narrationCollapse}
            </button>
          </div>
        </div>

        {authError && (
          <p
            id={authErrorId}
            role="alert"
            className="border-t-[length:var(--ft-hairline-width)] border-[#FF1F17] px-4 py-2 text-[0.8125rem] text-[#FF7A7A]"
          >
            {authError}
          </p>
        )}

        {!controlsCollapsed && (
          <div className="border-t-[length:var(--ft-hairline-width)] border-[#3A3A3A] px-4 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor={narrationInputId} className="sr-only">
                {stageCopy.narrationInputLabel}
              </label>
              <input
                id={narrationInputId}
                type="text"
                maxLength={400}
                value={narrationInput}
                onChange={(e) => setNarrationInput(e.target.value)}
                className="min-h-[48px] min-w-[220px] flex-1 rounded-none border-[length:var(--ft-hairline-width)] border-[#595959] bg-[#191919] px-3 text-[0.8125rem] text-[#FFFFFF]"
              />
              <button
                type="button"
                onClick={() => handleBroadcastNarration()}
                className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[var(--ft-espresso-ink)] bg-[var(--ft-espresso-ink)] px-4 text-[0.8125rem] text-[var(--ft-surface-espresso)] hover:opacity-90"
              >
                {stageCopy.broadcastCta}
              </button>
              {narrationPresets.map((preset, index) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setNarrationInput(preset);
                    handleBroadcastNarration(preset);
                  }}
                  className="min-h-[48px] border-[length:var(--ft-hairline-width)] border-[#595959] bg-[#222222] px-3 text-[0.75rem] tabular-nums text-[var(--ft-espresso-meta)] hover:bg-[#303030]"
                >
                  {stageCopy.cuePrefix} 0{index + 1}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[0.75rem] text-[var(--ft-espresso-meta)]">
              {stageCopy.hotkeyHint}
            </p>
          </div>
        )}
      </footer>
    </div>
  );
}

export default ExperienceStagePage;
