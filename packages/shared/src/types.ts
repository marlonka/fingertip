import type { AppLocale, EspressoLanguage } from './constants.js';

export type PlateKind = 'drawing' | 'diagram' | 'chart' | 'map' | 'scene_polygons' | 'braille';

export type PlateCategory =
  | 'stem'
  | 'landmarks'
  | 'objects'
  | 'maps'
  | 'charts'
  | 'postcard'
  | 'lens'
  | 'floorplan';

export type RoutingLane =
  | 'lane_1_voice'
  | 'lane_2_polygons'
  | 'lane_3a_ref_drawing'
  | 'lane_3b_text_espresso';

export type SemanticRole =
  | 'contour'
  | 'region'
  | 'path'
  | 'poi'
  | 'text'
  | 'hazard_hot'
  | 'hazard_spill'
  | 'touch_button'
  | 'flow'
  | 'non_rendered';

export type SurfaceMaterial =
  | 'smooth'
  | 'paper'
  | 'metal'
  | 'organic'
  | 'water'
  | 'wood'
  | 'stone'
  | 'hazard'
  | 'string';

export interface SvgPoint {
  x: number;
  y: number;
}

export interface SvgBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface SvgViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChartLutPoint {
  x: number;
  y: number;
  value?: number;
  label?: string;
}

export interface SemanticRegion {
  id: string;
  label: string;
  labelDe?: string;
  description: string;
  descriptionDe?: string;
  role: SemanticRole;
  material: SurfaceMaterial;
  bbox: SvgBBox;
  centroid: SvgPoint;
  pathIds: string[];
  neighborHint?: string;
  clockBearing?: string;
  hazardLevel?: 'none' | 'caution' | 'hot';
}

export interface FlowPathSpec {
  id: string;
  regionId: string;
  d: string;
  baseBpm: number;
  directionLabel: string;
  color?: string;
}

export interface StringInstrumentSpec {
  id: string;
  regionId: string;
  noteHz: number;
  label: string;
  d: string;
}

export interface ChartComparisonMarker {
  id: string;
  xNorm: number;
  yNorm: number;
  label: string;
  valueText: string;
  sourceUrl: string;
  sourceTitle: string;
}

export interface LivingAidSpec {
  mode: 'static' | 'cardiac' | 'strings' | 'chart' | 'map' | 'hazard_scene' | 'braille';
  baseBpm?: number;
  sprintBpm?: number;
  flowPaths: FlowPathSpec[];
  strings: StringInstrumentSpec[];
  chartLut: ChartLutPoint[];
  comparisonMarkers: ChartComparisonMarker[];
  regions: SemanticRegion[];
  overviewSummary: string;
  overviewSummaryDe?: string;
}

export interface BrailleTextBlock {
  id: string;
  label: string;
  labelDe?: string;
  text: string;
  clockBearing?: string;
}

export interface BrailleDocument {
  fullText: string;
  language: AppLocale;
  blocks: BrailleTextBlock[];
}

export interface VerifiedCitation {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

export interface TransitAlert {
  station: string;
  line?: string;
  status: 'operational' | 'outage' | 'caution';
  summary: string;
  sourceUrl: string;
  fetchedAt: string;
}

export interface PlateDedication {
  text: string;
  senderName?: string;
  language: AppLocale;
  audioVoiceId?: string;
}

export interface TactilePlate {
  id: string;
  slug: string;
  title: string;
  titleDe?: string;
  prompt: string;
  kind: PlateKind;
  category: PlateCategory;
  language: EspressoLanguage;
  svg: string;
  viewBox: SvgViewBox;
  photoUrl: string | null;
  photoWidth?: number;
  photoHeight?: number;
  livingAid: LivingAidSpec;
  brailleDocument?: BrailleDocument;
  citations: VerifiedCitation[];
  transitAlerts?: TransitAlert[];
  dedication?: PlateDedication;
  isPublic: boolean;
  isSeeded: boolean;
  generationMs: number;
  createdAt: string;
}

export interface PlateSummary {
  id: string;
  slug: string;
  title: string;
  titleDe?: string;
  prompt: string;
  kind: PlateKind;
  category: PlateCategory;
  language: EspressoLanguage;
  hasPhoto: boolean;
  photoUrl: string | null;
  regionCount: number;
  livingMode: LivingAidSpec['mode'];
  overviewSummary: string;
  overviewSummaryDe?: string;
  isSeeded: boolean;
  createdAt: string;
}

export interface DecisionGateResult {
  lane: RoutingLane;
  needsTactileSvg: boolean;
  espressoKind: 'drawing' | 'diagram' | 'chart' | 'map' | 'none';
  needsLiveWebContext: boolean;
  userLanguage: AppLocale;
  frameQuality?: 'good' | 'blurry' | 'too_close' | 'too_dark' | 'off_center';
  coachingTip?: string;
}

export interface ExploreRequest {
  prompt: string;
  language: EspressoLanguage;
  appLocale: AppLocale;
  labels: boolean;
  photo: boolean;
  includeLiveWeb?: boolean;
  previousInteractionId?: string;
}

export type ExploreSseEvent =
  | {
      type: 'stage';
      stage: 'analyze' | 'ground' | 'espresso' | 'sanitize' | 'bind';
      elapsedMs: number;
      detail: string;
    }
  | {
      type: 'decision';
      decision: DecisionGateResult;
    }
  | {
      type: 'tier1_preview';
      svg: string;
      headline: string;
      regions: SemanticRegion[];
    }
  | {
      type: 'citations';
      citations: VerifiedCitation[];
    }
  | {
      type: 'voice_answer';
      text: string;
      brailleOffered: boolean;
      citations: VerifiedCitation[];
    }
  | {
      type: 'plate_ready';
      plate: TactilePlate;
    }
  | {
      type: 'error';
      problem: ProblemDetails;
    }
  | {
      type: 'done';
      elapsedMs: number;
    };

export interface LensAnalyzeRequest {
  imageBase64: string;
  prompt?: string;
  language: EspressoLanguage;
  appLocale: AppLocale;
  mode?: 'auto' | 'polygons' | 'espresso_ref' | 'espresso_diagram' | 'braille' | 'floorplan';
}

export interface LensAnalyzeResponse {
  captureId: string;
  lane: RoutingLane;
  frameQuality: 'good' | 'blurry' | 'too_close' | 'too_dark' | 'off_center';
  coachingTip?: string;
  headline: string;
  plate: TactilePlate;
  canUpgradeToEspresso: boolean;
  suggestedUpgradeMode: 'espresso_ref' | 'espresso_diagram' | 'none';
  hasReadableText?: boolean;
  brailleDocument?: BrailleDocument;
}

export interface LensUpgradeRequest {
  captureId: string;
  mode: 'espresso_ref' | 'espresso_diagram' | 'braille';
  caption?: string;
  language: EspressoLanguage;
  appLocale: AppLocale;
  labels: boolean;
  photo: boolean;
}

export interface MapsPrewalkRequest {
  destination: string;
  origin?: string;
  language: EspressoLanguage;
  appLocale: AppLocale;
  includeLiveAlerts?: boolean;
}

export interface MapsGroundingChunk {
  title: string;
  uri: string;
  placeId?: string;
}

export interface MapsPrewalkResponse {
  safetyNotice: string;
  plate: TactilePlate;
  landmarks: Array<{
    name: string;
    clockBearing: string;
    distanceHint: string;
    note: string;
  }>;
  transitAlerts: TransitAlert[];
  citations: VerifiedCitation[];
  mapsGroundingChunks: MapsGroundingChunk[];
}

export interface FingerQueryRequest {
  plateId: string;
  question: string;
  language: AppLocale;
  activeRegionId?: string;
  pointerNorm?: SvgPoint;
  previousInteractionId?: string;
}

export interface FingerQueryResponse {
  answer: string;
  highlightRegionIds: string[];
  bpmOverride?: number;
  isolateRegionId?: string;
  citations: VerifiedCitation[];
  interactionId?: string;
}

export interface VoiceTokenRequest {
  channel: 'asr' | 'tts';
  language: AppLocale;
}

export interface VoiceTokenResponse {
  token: string;
  wsUrl: string;
  voiceId: string;
  expiresInSeconds: number;
  mode: 'direct' | 'relay';
}

export interface LiveTokenRequest {
  plateTitle?: string;
  plateSummary?: string;
  mode?: 'education' | 'camera';
}

export interface LiveTokenResponse {
  token: string;
  wsUrl: string;
  model: string;
  expiresAt: string;
  newSessionExpiresAt: string;
  voiceName: string;
}

export interface PublishArtifactRequest {
  plateId: string;
  title?: string;
  dedicationText?: string;
  senderName?: string;
  language: AppLocale;
  isPublic?: boolean;
}

export interface PublishArtifactResponse {
  id: string;
  slug: string;
  shareUrl: string;
}

export interface JudgeUnlockRequest {
  passcode: string;
}

export interface JudgeUnlockResponse {
  unlocked: boolean;
  required: boolean;
  expiresAt?: string;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  code?: string;
  retryAfterSeconds?: number;
}

export type ExperiencePhase = 'lobby' | 'dark_explore' | 'reveal_reality' | 'complete';

export type HapticTelemetryKind = 'edge' | 'region' | 'heartbeat' | 'hazard' | 'none';

export type AudienceClientMessage =
  | { type: 'join'; sessionId: string; clientName?: string }
  | { type: 'ready' }
  | {
      type: 'touch';
      x: number;
      y: number;
      active: boolean;
      regionId?: string;
      velocity?: number;
      hapticKind?: HapticTelemetryKind;
    };

export type StageHostMessage =
  | { type: 'auth'; token: string }
  | { type: 'set_phase'; phase: ExperiencePhase; plateSlug?: string }
  | { type: 'set_bpm'; bpm: number }
  | { type: 'broadcast_narration'; text: string; highlightRegionId?: string };

export type AudienceServerMessage =
  | {
      type: 'welcome';
      participantId: string;
      phase: ExperiencePhase;
      plateSlug: string;
      participantCount: number;
      bpm: number;
    }
  | {
      type: 'phase_change';
      phase: ExperiencePhase;
      plateSlug: string;
      serverTimeMs: number;
    }
  | { type: 'bpm_change'; bpm: number }
  | { type: 'narration'; text: string; highlightRegionId?: string }
  | { type: 'count'; participantCount: number; activeTouchCount: number }
  | { type: 'error'; code: string; message: string };

export interface StageHandSample {
  id: string;
  x: number;
  y: number;
  active: boolean;
  regionId?: string;
  velocity: number;
  hapticKind: HapticTelemetryKind;
}

export type StageServerMessage =
  | {
      type: 'auth_ok';
      phase: ExperiencePhase;
      plateSlug: string;
      participantCount: number;
      bpm: number;
    }
  | { type: 'auth_error'; message: string }
  | {
      type: 'constellation_tick';
      serverTimeMs: number;
      phase: ExperiencePhase;
      plateSlug: string;
      bpm: number;
      participantCount: number;
      activeTouchCount: number;
      dominantRegionId?: string;
      hands: StageHandSample[];
    };

export interface HealthzResponse {
  ok: true;
  uptimeSeconds: number;
}

export interface ReadyzResponse {
  ok: boolean;
  db: 'ok' | 'error';
  draining: boolean;
  espressoQueueDepth: number;
  espressoKeyStatus: 'ok' | 'unconfigured' | 'expired' | 'error';
  wsAudienceCount: number;
  wsStageCount: number;
}
