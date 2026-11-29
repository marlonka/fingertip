import type { Decisions } from '@google/genai';
import {
  GEMINI_MODELS,
  type AppLocale,
  type DecisionGateResult,
  type DetectedImageMime,
  type PlateKind,
  type RoutingLane,
  type TactilePlate,
} from '@fingertip/shared';
import type { GeminiClientTransport } from './client.js';
import { GEMINI_TIMEOUTS_MS, buildRequestOptions, wrapUntrustedData } from './shared.js';

export interface DecisionGateInput {
  readonly prompt?: string;
  readonly image?: {
    readonly base64: string;
    readonly mimeType: DetectedImageMime;
  };
  readonly fallbackLocale?: AppLocale;
  readonly signal?: AbortSignal;
}

export interface ResolvedDecisionGate {
  readonly result: DecisionGateResult;
  readonly escalated: boolean;
  readonly utilityConfidence?: number;
  readonly hazardProb?: number;
}

export interface StrippedVoiceDrawSubject {
  readonly subject: string;
  readonly matchedDrawPrefix: boolean;
}

const DECISION_ROUTING_CONFIDENCE_THRESHOLD = 0.75;
const DECISION_SECONDARY_CONFIDENCE_THRESHOLD = 0.65;
const DECISION_LIVE_WEB_NOUL_THRESHOLD = 0.65;
const DECISION_LIVE_WEB_CONFIDENCE_FLOOR = 0.55;
const DECISION_HAZARD_ESCALATION_PROB = 0.5;
const DECISION_HAZARD_CHOICE_PROB_FLOOR = 0.3;

const POLITE_LEADIN_PREFIXES: readonly string[] = [
  'please ',
  'bitte ',
  'can you ',
  'could you ',
  'would you ',
  'kannst du mir ',
  'kannst du ',
];

const EXPLICIT_DRAW_ACTION_PREFIXES: readonly string[] = [
  'i want to feel ',
  'i want to touch ',
  'i want to explore ',
  'i want to see ',
  'i want to trace ',
  'i would like to feel ',
  'i would like to touch ',
  'i would like to explore ',
  'i would like to see ',
  'i would like to trace ',
  "i'd like to feel ",
  "i'd like to touch ",
  "i'd like to explore ",
  "i'd like to see ",
  "i'd like to trace ",
  'let me feel ',
  'let me touch ',
  'can i feel ',
  'can i touch ',
  'show me ',
  'draw me ',
  'sketch me ',
  'make me ',
  'create me ',
  'show ',
  'draw ',
  'sketch ',
  'make ',
  'create ',
  'generate ',
  'render ',
  'feel ',
  'trace ',
  'ich möchte gerne ',
  'ich moechte gerne ',
  'ich möchte ',
  'ich moechte ',
  'ich will gerne ',
  'ich will ',
  'lass mich ',
  'zeige mir ',
  'zeig mir ',
  'zeichne mir ',
  'erstelle mir ',
  'zeige ',
  'zeig ',
  'zeichne ',
  'erstelle ',
];

const TACTILE_WRAPPER_PREFIXES: readonly string[] = [
  'a simple tactile outline of ',
  'a simple tactile silhouette of ',
  'a simple tactile drawing of ',
  'a tactile outline of ',
  'a tactile silhouette of ',
  'a tactile drawing of ',
  'a simple outline of ',
  'a simple drawing of ',
  'an outline of ',
  'a silhouette of ',
  'a drawing of ',
  'a picture of ',
  'an image of ',
  'ein einfaches tastbild von ',
  'ein tastbild von ',
  'ein umriss von ',
];

const VOICE_REQUEST_SUFFIXES: readonly string[] = [
  ' please',
  ' bitte',
  ' fühlen',
  ' fuehlen',
  ' ertasten',
  ' sehen',
  ' zeichnen',
];

const PURE_VOICE_RE =
  /\b(?:receipt|quittung|translate this sentence|what time|define the word|spell|read this paragraph|read this receipt|vorlesen)\b/i;

const EXPLICIT_FEEL_OR_DRAW_RES: readonly RegExp[] = [
  /\b(?:i want to|i would like to|i'd like to|let me)\s+(?:feel|touch|trace|explore)\b/i,
  /\b(?:show me|draw me|draw|sketch)\b/i,
  /\btactile\s+(?:outline|silhouette|drawing)\b/i,
  /\b(?:zeige mir|zeig mir|zeichne)\b/i,
];

interface ChoiceDecisionAnswer {
  readonly choice: string;
  readonly confidence: number;
  readonly probabilities: Readonly<Record<string, number>>;
}

interface NoulDecisionAnswer {
  readonly noul: number;
  readonly confidence: number;
}

export function buildCoachingTip(
  quality: NonNullable<DecisionGateResult['frameQuality']>,
  locale: AppLocale
): string | undefined {
  if (quality === 'good') {
    return undefined;
  }
  if (locale === 'de') {
    switch (quality) {
      case 'blurry':
        return 'Halte das Gerät kurz ruhig und tippe erneut für ein schärferes Bild.';
      case 'too_close':
        return 'Gehe etwa fünfzehn Zentimeter weiter zurück, damit alle Ränder im Bild sind.';
      case 'too_dark':
        return 'Es ist etwas dunkel. Drehe die Szene leicht Richtung Licht.';
      case 'off_center':
        return 'Schwenke das Gerät leicht zur Mitte des Motivs.';
    }
  }
  switch (quality) {
    case 'blurry':
      return 'Hold the device steady for a moment and capture again for a sharper edge map.';
    case 'too_close':
      return 'Move about fifteen centimeters back so the full outline fits in frame.';
    case 'too_dark':
      return 'The scene is dim. Angle slightly toward a light source for clearer contours.';
    case 'off_center':
      return 'Pan slightly toward the center of the subject so all boundaries stay visible.';
  }
}

export function detectLanguageHeuristic(text: string, fallback: AppLocale): AppLocale {
  const lower = text.toLowerCase();
  if (
    /[äöüß]/.test(lower) ||
    /\b(zeige|zeig mir|zeichne|erkläre|fühlen|ertasten|ich möchte|ich will|karte|diagramm|gitarre|herz|was ist|was berühre|aufzug|vorlesen|bitte|mit dem finger)\b/.test(
      lower
    )
  ) {
    return 'de';
  }
  if (
    /\b(show|feel|draw|sketch|touch|outline|explain|chart|diagram|map|heart|guitar|what is|what am i touching|read|please)\b/.test(
      lower
    )
  ) {
    return 'en';
  }
  return fallback;
}

/**
 * Linear, ReDoS-safe prefix/suffix stripper shared by `extractDrawableSubject` and
 * `converseVoiceTurn` offline fallback. Handles stacked polite wrappers (e.g. "Can you please draw...")
 * without duplicate prefix entries.
 */
export function stripVoiceDrawWrappers(rawPrompt: string): StrippedVoiceDrawSubject {
  const trimmed = rawPrompt.trim().replace(/[.?!]+$/g, '').trim();
  if (trimmed.length === 0) {
    return { subject: '', matchedDrawPrefix: false };
  }

  let stripped = trimmed.replace(/\s+/g, ' ');
  for (let pass = 0; pass < 2; pass += 1) {
    const lower = stripped.toLowerCase();
    const hit = POLITE_LEADIN_PREFIXES.find((prefix) => lower.startsWith(prefix));
    if (!hit) {
      break;
    }
    stripped = stripped.slice(hit.length).trim();
  }

  let matchedDrawPrefix = false;
  const lowerAfterPolite = stripped.toLowerCase();
  const drawHit = EXPLICIT_DRAW_ACTION_PREFIXES.find((prefix) =>
    lowerAfterPolite.startsWith(prefix)
  );
  if (drawHit) {
    matchedDrawPrefix = true;
    stripped = stripped.slice(drawHit.length).trim();
  }

  const lowerAfterDraw = stripped.toLowerCase();
  const wrapperHit = TACTILE_WRAPPER_PREFIXES.find((prefix) =>
    lowerAfterDraw.startsWith(prefix)
  );
  if (wrapperHit) {
    stripped = stripped.slice(wrapperHit.length).trim();
  }

  for (let pass = 0; pass < 2; pass += 1) {
    const lower = stripped.toLowerCase();
    const suffixHit = VOICE_REQUEST_SUFFIXES.find(
      (suffix) => lower.endsWith(suffix) && stripped.length > suffix.length + 1
    );
    if (!suffixHit) {
      break;
    }
    stripped = stripped.slice(0, stripped.length - suffixHit.length).trim();
  }

  return { subject: stripped, matchedDrawPrefix };
}

/**
 * Strips natural blind-user spoken wrappers ("I want to feel a cat", "Show me the Eiffel Tower",
 * "Draw a sailing boat", "Ich möchte eine Katze fühlen") into a clean visual subject phrase.
 */
export function extractDrawableSubject(rawPrompt: string): string {
  const trimmed = rawPrompt.trim().replace(/[.?!]+$/g, '').trim();
  if (trimmed.length === 0) {
    return '';
  }
  const { subject } = stripVoiceDrawWrappers(trimmed);
  return subject.length >= 2 ? subject : trimmed;
}

export function isExplicitTactileFeelIntent(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (trimmed.length < 2 || PURE_VOICE_RE.test(trimmed)) {
    return false;
  }
  if (EXPLICIT_FEEL_OR_DRAW_RES.some((re) => re.test(trimmed))) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  return (
    (lower.includes('ich möchte') || lower.includes('ich moechte') || lower.includes('ich will')) &&
    (lower.includes('fühlen') || lower.includes('fuehlen') || lower.includes('ertasten'))
  );
}

export function detectEspressoKindHeuristic(
  prompt: string
): Exclude<PlateKind, 'scene_polygons' | 'braille'> {
  const lower = prompt.toLowerCase();
  const isLandmarkObject =
    /\b(tower|gate|tor|fernsehturm|eiffel|cathedral|statue|monument|bridge|palace|castle)\b/.test(
      lower
    );
  if (
    /\b(map|karte|route|walk|neighborhood|pre-?walk|street|station|mitte|river|spree)\b/.test(
      lower
    ) ||
    (!isLandmarkObject && /\b(berlin|alexanderplatz|city)\b/.test(lower))
  ) {
    return 'map';
  }
  if (
    /\b(chart|graph|plot|bar chart|line chart|pie chart|donut|timeline|flowchart|matrix|venn|gantt|trend|growth|statistics|daten|diagramm.*zahlen|verlauf|wachstum)\b/.test(
      lower
    )
  ) {
    return 'chart';
  }
  if (
    /\b(diagram|anatomy|cell|molecule|circuit|volcano|solar system|water cycle|layers of|bohr|dna|spectrum|lens|zelle|molekül|stromkreis|wasserkreislauf|querschnitt|cross-section|labelled|labeled)\b/.test(
      lower
    )
  ) {
    return 'diagram';
  }
  return 'drawing';
}

export function inferPlateCategory(kind: PlateKind, prompt: string): TactilePlate['category'] {
  if (kind === 'scene_polygons' || kind === 'braille') {
    return 'lens';
  }
  if (kind === 'map') {
    return 'maps';
  }
  if (kind === 'chart') {
    return 'charts';
  }
  if (kind === 'diagram') {
    return 'stem';
  }
  const lower = prompt.toLowerCase();
  if (/\b(gate|tower|tor|fernsehturm|cathedral|bridge|monument|berlin)\b/.test(lower)) {
    return 'landmarks';
  }
  return 'objects';
}

export function evaluateDecisionFallback(input: DecisionGateInput): DecisionGateResult {
  const text = (input.prompt ?? '').trim();
  const lower = text.toLowerCase();
  const userLanguage = detectLanguageHeuristic(text, input.fallbackLocale ?? 'en');

  if (input.image) {
    const looksLikeHazardScene =
      /\b(table|desk|stove|induction|hot|coffee|mug|cup|spill|kitchen|tisch|herd|heiß|kaffee|tasse|touchscreen|button)\b/.test(
        lower
      );
    const looksLikeDiagram =
      /\b(diagram|textbook|chart|graph|map|equation|biology|physics|lehrbuch|diagramm|karte|grafik)\b/.test(
        lower
      );
    const looksLikePureText =
      /\b(receipt|letter|bon|quittung|brief|packungsbeilage|beipackzettel|read this text|lies.*vor|braille|blindenschrift)\b/.test(
        lower
      );

    if (looksLikeHazardScene) {
      return {
        lane: 'lane_2_polygons',
        needsTactileSvg: true,
        espressoKind: 'none',
        needsLiveWebContext: false,
        userLanguage,
        frameQuality: 'good',
      };
    }
    if (looksLikePureText) {
      return {
        lane: 'lane_1_voice',
        needsTactileSvg: false,
        espressoKind: 'none',
        needsLiveWebContext: false,
        userLanguage,
        frameQuality: 'good',
      };
    }
    if (text.length === 0) {
      return {
        lane: 'lane_2_polygons',
        needsTactileSvg: true,
        espressoKind: 'none',
        needsLiveWebContext: false,
        userLanguage,
        frameQuality: 'good',
      };
    }
    if (looksLikeDiagram) {
      return {
        lane: 'lane_3b_text_espresso',
        needsTactileSvg: true,
        espressoKind: detectEspressoKindHeuristic(text),
        needsLiveWebContext: false,
        userLanguage,
        frameQuality: 'good',
      };
    }
    return {
      lane: 'lane_3a_ref_drawing',
      needsTactileSvg: true,
      espressoKind: 'drawing',
      needsLiveWebContext: false,
      userLanguage,
      frameQuality: 'good',
    };
  }

  const looksLikePureVoice = PURE_VOICE_RE.test(lower);
  if (looksLikePureVoice) {
    return {
      lane: 'lane_1_voice',
      needsTactileSvg: false,
      espressoKind: 'none',
      needsLiveWebContext: false,
      userLanguage,
    };
  }

  const espressoKind = detectEspressoKindHeuristic(text);
  const needsLiveWebContext =
    espressoKind === 'chart' ||
    espressoKind === 'map' ||
    /\b(2024|2025|2026|current|latest|live|today|growth|renewable|bvg|elevator|aktuell|heute|aufzug)\b/.test(
      lower
    );

  return {
    lane: 'lane_3b_text_espresso',
    needsTactileSvg: true,
    espressoKind,
    needsLiveWebContext,
    userLanguage,
  };
}

function getChoiceDecision(
  answerMap: ReadonlyMap<string, Decisions.Answer>,
  key: string
): ChoiceDecisionAnswer | undefined {
  const answer = answerMap.get(key);
  if (answer?.type !== 'choice') {
    return undefined;
  }
  const confidence = Number.isFinite(answer.confidence) ? answer.confidence : 0;
  return {
    choice: answer.choice,
    confidence,
    probabilities: answer.probabilities ?? {},
  };
}

function getNoulDecision(
  answerMap: ReadonlyMap<string, Decisions.Answer>,
  key: string
): NoulDecisionAnswer | undefined {
  const answer = answerMap.get(key);
  if (answer?.type !== 'noul') {
    return undefined;
  }
  const noul = Number.isFinite(answer.noul) ? answer.noul : 0.5;
  const confidence = Number.isFinite(answer.confidence)
    ? answer.confidence
    : Math.max(noul, 1 - noul);
  return { noul, confidence };
}

/**
 * Pure confidence-gated resolver for `gemini-decision-1` answers.
 * Follows Google DeepMind Decisions API guidelines:
 * - Treats explicit `other` catch-all choices and confidence < 0.75 as escalation triggers.
 * - Enforces Geometry Truth safety on camera inputs whenever `has_spatial_hazard` > 0.50,
 *   `spatial_hazard_scene` probability >= 0.30, or routing certainty is low.
 * - Gates `needs_live_web_context` at `noul >= 0.65 && confidence >= 0.55`.
 */
export function resolveDecisionGateAnswers(params: {
  readonly answers: Record<string, Decisions.Answer> | undefined;
  readonly hasImage: boolean;
  readonly fallback: DecisionGateResult;
}): ResolvedDecisionGate {
  const { answers, hasImage, fallback } = params;
  const answerMap = new Map<string, Decisions.Answer>(answers ? Object.entries(answers) : []);

  const utilityAnswer = getChoiceDecision(answerMap, 'utility_category');
  const needsSvgAnswer = getNoulDecision(answerMap, 'needs_tactile_svg');
  const kindAnswer = getChoiceDecision(answerMap, 'espresso_kind');
  const liveWebAnswer = getNoulDecision(answerMap, 'needs_live_web_context');
  const langAnswer = getChoiceDecision(answerMap, 'user_language');
  const frameAnswer = getChoiceDecision(answerMap, 'frame_quality');
  const hazardAnswer = getNoulDecision(answerMap, 'has_spatial_hazard');

  const userLanguage: AppLocale =
    langAnswer &&
    langAnswer.confidence >= DECISION_SECONDARY_CONFIDENCE_THRESHOLD &&
    (langAnswer.choice === 'de' || langAnswer.choice === 'en')
      ? langAnswer.choice
      : fallback.userLanguage;

  const utilityConfident =
    utilityAnswer !== undefined &&
    utilityAnswer.choice !== 'other' &&
    utilityAnswer.confidence >= DECISION_ROUTING_CONFIDENCE_THRESHOLD;
  const effectiveUtilityCategory = utilityConfident ? utilityAnswer.choice : undefined;

  const needsSvgConfident =
    needsSvgAnswer !== undefined &&
    needsSvgAnswer.confidence >= DECISION_SECONDARY_CONFIDENCE_THRESHOLD;

  const needsTactileSvg =
    needsSvgAnswer !== undefined
      ? needsSvgConfident || utilityConfident
        ? needsSvgAnswer.noul >= 0.45 && effectiveUtilityCategory !== 'pure_text_or_held_object'
        : fallback.needsTactileSvg
      : fallback.needsTactileSvg;

  const needsLiveWebContext =
    liveWebAnswer !== undefined
      ? liveWebAnswer.noul >= DECISION_LIVE_WEB_NOUL_THRESHOLD &&
        liveWebAnswer.confidence >= DECISION_LIVE_WEB_CONFIDENCE_FLOOR
      : fallback.needsLiveWebContext;

  const kindConfident =
    kindAnswer !== undefined &&
    kindAnswer.choice !== 'other' &&
    kindAnswer.confidence >= DECISION_ROUTING_CONFIDENCE_THRESHOLD;

  const espressoKind: DecisionGateResult['espressoKind'] =
    kindConfident &&
    (kindAnswer.choice === 'drawing' ||
      kindAnswer.choice === 'diagram' ||
      kindAnswer.choice === 'chart' ||
      kindAnswer.choice === 'map' ||
      kindAnswer.choice === 'none')
      ? kindAnswer.choice
      : fallback.espressoKind;

  const hazardProb = hazardAnswer?.noul ?? 0;
  const spatialHazardChoiceProb = utilityAnswer?.probabilities['spatial_hazard_scene'] ?? 0;
  const hazardTriggered =
    hasImage &&
    (hazardProb > DECISION_HAZARD_ESCALATION_PROB ||
      spatialHazardChoiceProb >= DECISION_HAZARD_CHOICE_PROB_FLOOR ||
      effectiveUtilityCategory === 'spatial_hazard_scene');

  let lane: RoutingLane;
  let escalated = false;

  if (hasImage) {
    if (hazardTriggered) {
      lane = 'lane_2_polygons';
      escalated =
        hazardProb > DECISION_HAZARD_ESCALATION_PROB ||
        (spatialHazardChoiceProb >= DECISION_HAZARD_CHOICE_PROB_FLOOR &&
          effectiveUtilityCategory !== 'spatial_hazard_scene');
    } else if (!utilityConfident) {
      if (
        needsSvgAnswer !== undefined &&
        needsSvgAnswer.noul < 0.45 &&
        needsSvgAnswer.confidence >= DECISION_ROUTING_CONFIDENCE_THRESHOLD
      ) {
        lane = 'lane_1_voice';
      } else {
        lane = 'lane_2_polygons';
        escalated = true;
      }
    } else if (!needsTactileSvg || effectiveUtilityCategory === 'pure_text_or_held_object') {
      lane = 'lane_1_voice';
    } else if (
      effectiveUtilityCategory === 'visual_object_or_art' ||
      espressoKind === 'drawing'
    ) {
      lane = 'lane_3a_ref_drawing';
    } else {
      lane = 'lane_3b_text_espresso';
    }
  } else if (
    effectiveUtilityCategory === 'pure_text_or_held_object' ||
    (!needsTactileSvg && (needsSvgAnswer?.confidence ?? 1) >= DECISION_ROUTING_CONFIDENCE_THRESHOLD)
  ) {
    lane = 'lane_1_voice';
  } else if (!utilityConfident) {
    if (fallback.lane === 'lane_1_voice' && (needsSvgAnswer?.noul ?? 0) < 0.45) {
      lane = 'lane_1_voice';
    } else {
      lane = 'lane_3b_text_espresso';
      escalated = true;
    }
  } else {
    lane = 'lane_3b_text_espresso';
  }

  const frameQualityConfident =
    frameAnswer !== undefined &&
    frameAnswer.choice !== 'other' &&
    frameAnswer.confidence >= DECISION_SECONDARY_CONFIDENCE_THRESHOLD;

  const frameQuality: DecisionGateResult['frameQuality'] = !hasImage
    ? undefined
    : frameQualityConfident &&
        (frameAnswer.choice === 'good' ||
          frameAnswer.choice === 'blurry' ||
          frameAnswer.choice === 'too_close' ||
          frameAnswer.choice === 'too_dark' ||
          frameAnswer.choice === 'off_center')
      ? frameAnswer.choice
      : 'good';

  const coachingTip = frameQuality ? buildCoachingTip(frameQuality, userLanguage) : undefined;

  return {
    result: {
      lane,
      needsTactileSvg: lane !== 'lane_1_voice',
      espressoKind: lane === 'lane_1_voice' || lane === 'lane_2_polygons' ? 'none' : espressoKind,
      needsLiveWebContext,
      userLanguage,
      ...(frameQuality ? { frameQuality } : {}),
      ...(coachingTip ? { coachingTip } : {}),
    },
    escalated,
    ...(utilityAnswer ? { utilityConfidence: utilityAnswer.confidence } : {}),
    ...(hazardAnswer ? { hazardProb } : {}),
  };
}

/**
 * Stage 0: `gemini-decision-1` (`v1beta` Decisions API, 0 output tokens).
 * Evaluates framing quality, tactile utility taxonomy, routing lane, Espresso kind,
 * live-web necessity, and (when spoken text is present) user language in a single forward pass.
 */
export async function evaluateDecisionGate(
  transport: GeminiClientTransport,
  input: DecisionGateInput
): Promise<DecisionGateResult> {
  const fallback = evaluateDecisionFallback(input);
  if (!transport.betaClient) {
    return fallback;
  }

  const trimmedPrompt = input.prompt?.trim() ?? '';
  const hasSpokenPrompt = trimmedPrompt.length > 0;

  const decisionInput: Array<Decisions.DecisionInputContent> = [];
  if (hasSpokenPrompt) {
    decisionInput.push({
      type: 'text',
      text: wrapUntrustedData('user_request', trimmedPrompt.slice(0, 2_000)),
    });
  } else if (input.image) {
    decisionInput.push({
      type: 'text',
      text: 'Evaluate this camera snapshot taken by a blind or visually impaired user.',
    });
  }

  if (input.image) {
    decisionInput.push({
      type: 'image',
      data: input.image.base64,
      mime_type: input.image.mimeType,
      resolution: 'low',
    });
  }

  const questions: Record<string, Decisions.Question> = {
    utility_category: {
      type: 'choice',
      instructions:
        'Classify the user input into the Fingertip tactile-utility taxonomy. Choose spatial_hazard_scene for tabletops, hot drinks, flat glass stoves, or appliance touchscreens that need 1:1 true geometry without redrawing.',
      criteria: {
        visual_object_or_art:
          'Single physical object, animal, vehicle, product, prototype, landmark, instrument, artwork, or spoken request to feel/draw/show a shape (e.g. "I want to feel a cat", "Show me the Eiffel Tower", "Draw a sailing boat").',
        textbook_diagram_chart_map:
          'Scientific diagram, anatomy cross-section, data chart, timeline, flowchart, or geographic map.',
        spatial_hazard_scene:
          'Personal tabletop, stove, hot beverage, spillable glass, or flat touch appliance panel requiring exact 1:1 layout.',
        text_visual_hybrid:
          'Poster, menu, slide, packaging, or transit sign combining text and visual structure.',
        pure_text_or_held_object:
          'Pure linear prose like a receipt, letter, book page, translation, or quick factual question with no 2D spatial benefit.',
        other: 'Ambiguous, unreadable, or outside these tactile categories.',
      },
    },
    needs_tactile_svg: {
      type: 'noul',
      instructions:
        'Does a 2D tactile vector graphic add clear spatial, geometric, or safety value over a brief spoken answer alone?',
      criteria: {
        true_description:
          'Any spoken request to feel, draw, trace, or see an object, animal, landmark, diagram, chart, or map, or any 2D spatial structure speech alone cannot convey.',
        false_description:
          'Pure linear text, receipt, translation, definition, or brief factual question where voice alone is clearer.',
      },
    },
    espresso_kind: {
      type: 'choice',
      instructions: 'Which F13 Espresso picture kind fits best if a vector plate is generated?',
      criteria: {
        drawing: 'Real physical object, landmark, animal, instrument, or artwork.',
        diagram: 'Textbook science, anatomy, physics, math, or engineering diagram.',
        chart: 'Data chart, plot, graph, timeline, flowchart, or matrix.',
        map: 'City, neighborhood, country, or river map.',
        none: 'No Espresso generation needed (pure voice or 1:1 hazard polygons only).',
        other: 'Ambiguous or does not clearly fit one specific Espresso picture kind.',
      },
    },
    needs_live_web_context: {
      type: 'noul',
      instructions:
        'Would recent real-world statistics, current figures, or Berlin BVG transit elevator alerts materially improve accuracy?',
      criteria: {
        true_description:
          'Depends on recent statistics, current figures, dates/events, or live Berlin BVG transit and elevator status.',
        false_description:
          'Timeless anatomy, science diagram, static object shape, or local tabletop scene that needs no live web lookup.',
      },
    },
  };

  // Only ask `user_language` when the user actually spoke/typed a prompt; otherwise the English
  // system stub for silent camera snapshots would override a German `fallbackLocale` into English.
  if (hasSpokenPrompt) {
    questions['user_language'] = {
      type: 'choice',
      instructions: 'Which app language is the user speaking or requesting?',
      criteria: {
        de: 'German (Deutsch).',
        en: 'English or any other language defaulting to English narration.',
      },
    };
  }

  if (input.image) {
    questions['has_spatial_hazard'] = {
      type: 'noul',
      instructions:
        'Does the photo show a personal tabletop, stove, hot beverage, liquid spill, sharp obstacle, or flat appliance touch panel where exact 1:1 physical position matters for safety?',
      criteria: {
        true_description:
          'Personal tabletop, kitchen surface, hot drink, spill, obstacle, or flat touch buttons needing exact 1:1 geometry.',
        false_description:
          'Single isolated object, artwork, landmark, animal, instrument, or printed textbook diagram with no spatial hazard.',
      },
    };
    questions['frame_quality'] = {
      type: 'choice',
      instructions:
        'Assess the camera framing quality of the attached photograph for blind user coaching.',
      criteria: {
        good: 'Subject is reasonably sharp, lit, and framed.',
        blurry: 'Motion blur or out-of-focus edges.',
        too_close: 'Subject is cropped tightly against edges.',
        too_dark: 'Underexposed or too dark to discern boundaries.',
        off_center: 'Primary subject is mostly pushed to one edge.',
        other: 'Unreadable, occluded, or cannot reliably determine camera framing quality.',
      },
    };
  }

  try {
    const response = await transport.betaClient.decisions.create(
      {
        model: GEMINI_MODELS.DECISION,
        input: decisionInput,
        questions,
      },
      buildRequestOptions(GEMINI_TIMEOUTS_MS.DECISION, input.signal)
    );

    const resolved = resolveDecisionGateAnswers({
      answers: response.answers,
      hasImage: Boolean(input.image),
      fallback,
    });

    if (resolved.escalated) {
      transport.logger?.info?.(
        {
          lane: resolved.result.lane,
          hasImage: Boolean(input.image),
          utilityConfidence: resolved.utilityConfidence,
          hazardProb: resolved.hazardProb,
        },
        'gemini-decision-1 escalated low-certainty or safety-critical routing'
      );
    }

    return resolved.result;
  } catch (err) {
    transport.logger?.warn?.(
      { reason: err instanceof Error ? err.message : 'decisions_error' },
      'gemini-decision-1 failed; using deterministic decision fallback'
    );
    return fallback;
  }
}
