import { z } from 'zod';
import {
  GEMINI_MODELS,
  TACTILE_CONSTANTS,
  type AppLocale,
  type FingerQueryResponse,
  type SemanticRegion,
  type SvgPoint,
  type TactilePlate,
  type VerifiedCitation,
} from '@fingertip/shared';
import { AppError, upstreamError } from '../../lib/errors.js';
import type { GeminiClientTransport } from './client.js';
import { stripVoiceDrawWrappers } from './decisionGate.js';
import { deriveSpatialClockBearing } from './livingAid.js';
import {
  GEMINI_TIMEOUTS_MS,
  MAX_CLUSTER_JSON_BYTES,
  SYSTEM_BOUNDARY_PREAMBLE,
  buildRequestOptions,
  normalizeClockBearingText,
  safeJsonParse,
  wrapUntrustedData,
} from './shared.js';

export interface AnswerVoiceDirectInput {
  readonly prompt: string;
  readonly language: AppLocale;
  readonly liveContextSnippets?: readonly string[];
  readonly signal?: AbortSignal;
}

export interface VoiceDirectAnswerResult {
  readonly text: string;
  readonly brailleOffered: boolean;
}

export interface FingerQueryInput {
  readonly plate: TactilePlate;
  readonly question: string;
  readonly language: AppLocale;
  readonly activeRegionId?: string;
  readonly pointerNorm?: SvgPoint;
  readonly previousInteractionId?: string;
  readonly plateChanged?: boolean;
  readonly liveCitations?: readonly VerifiedCitation[];
  readonly signal?: AbortSignal;
}

export type VoiceConverseAction =
  | 'chat'
  | 'draw'
  | 'describe'
  | 'tour'
  | 'around_me'
  | 'switch_language'
  | 'ignore_ambient';

export interface VoiceConverseInput {
  readonly transcript: string;
  readonly language: AppLocale;
  readonly plateTitle?: string;
  readonly plateSummary?: string;
  readonly regions?: readonly {
    readonly id: string;
    readonly label: string;
    readonly description?: string;
    readonly clockBearing?: string;
  }[];
  readonly activeRegionId?: string;
  readonly pointerNorm?: SvgPoint;
  readonly previousInteractionId?: string;
  readonly plateChanged?: boolean;
  readonly signal?: AbortSignal;
}

export interface VoiceConverseResult {
  readonly action: VoiceConverseAction;
  readonly spokenReply: string;
  readonly drawSubject?: string;
  readonly drawPrompt?: string;
  readonly targetLocale?: AppLocale;
  readonly highlightRegionIds?: string[];
  readonly bpmOverride?: number;
  readonly interactionId?: string;
}

const fingerQueryModelSchema = z.object({
  answer: z.string().trim().min(1).max(1_200),
  highlightRegionIds: z.array(z.string().trim().min(1).max(120)).max(8).default([]),
  bpmOverride: z.number().finite().min(40).max(220).optional(),
  isolateRegionId: z.string().trim().min(1).max(120).optional(),
});

const FINGER_QUERY_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    highlightRegionIds: {
      type: 'array',
      items: { type: 'string' },
    },
    bpmOverride: { type: 'number' },
    isolateRegionId: { type: 'string' },
  },
  required: ['answer', 'highlightRegionIds'],
};

const converseModelSchema = z.object({
  action: z.enum([
    'chat',
    'draw',
    'describe',
    'tour',
    'around_me',
    'switch_language',
    'ignore_ambient',
  ]),
  spokenReply: z.string().trim().min(1).max(520),
  drawSubject: z.string().trim().max(100).optional(),
  drawPrompt: z.string().trim().max(400).optional(),
  targetLocale: z.enum(['en', 'de']).optional(),
  highlightRegionIds: z.array(z.string().trim().max(120)).max(6).optional(),
  bpmOverride: z.number().finite().min(40).max(200).optional(),
});

const VOICE_CONVERSE_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: [
        'chat',
        'draw',
        'describe',
        'tour',
        'around_me',
        'switch_language',
        'ignore_ambient',
      ],
    },
    spokenReply: { type: 'string' },
    drawSubject: { type: 'string' },
    drawPrompt: { type: 'string' },
    targetLocale: { type: 'string', enum: ['en', 'de'] },
    highlightRegionIds: { type: 'array', items: { type: 'string' } },
    bpmOverride: { type: 'number' },
  },
  required: ['action', 'spokenReply'],
};

const AMBIENT_FILLER_WORDS = new Set<string>([
  'uh',
  'um',
  'hmm',
  'hm',
  'yeah',
  'yep',
  'ok',
  'okay',
  'ja',
  'äh',
  'ähm',
  'mhm',
  'genau',
  'so',
  'well',
]);

const AMBIENT_ROOM_PHRASES: readonly string[] = [
  'hey guys',
  'hold on guys',
  'wait florian',
  'wait marlon',
  'hey florian',
  'hey marlon',
  'pass me the',
  'can you pass',
  'wait a second',
  'one second',
  'talking to my',
  'not talking to you',
  'ignore that',
  'never mind',
  'nevermind',
  'mic check',
  'check the mic',
  'testing one two',
  'did you push',
  'let me grab',
  'wart kurz',
  'warte kurz',
  'moment mal',
  'gib mir mal',
  'nicht mit dir',
  'vergiss es',
  'hallo zusammen',
];

const UI_META_KEYWORDS_RE =
  /\b(?:ui|ux|interface|button|app|code|bug|layout|prompt|microphone|mic|settings|menu|taste|knopf|oberfläche)\b/i;

function serializeBoundedJsonArray(items: readonly unknown[], maxBytes: number): string {
  const kept = [...items];
  let serialized = JSON.stringify(kept);
  while (Buffer.byteLength(serialized, 'utf8') > maxBytes && kept.length > 0) {
    kept.pop();
    serialized = JSON.stringify(kept);
  }
  return serialized;
}

function formatClockForLocale(clockBearing: string, language: AppLocale): string {
  const normalized = normalizeClockBearingText(clockBearing);
  return language === 'de' ? normalized.replace(" o'clock", ' Uhr') : normalized;
}

/**
 * Lane 1 (<1s): Concise voice readout + optional Braille offer when pure speech beats SVG.
 * Uses `store: false` since direct voice readouts never chain follow-up turns.
 */
export async function answerVoiceDirect(
  transport: GeminiClientTransport,
  params: AnswerVoiceDirectInput
): Promise<VoiceDirectAnswerResult> {
  const fallbackText =
    params.language === 'de'
      ? 'Ich kann das direkt vorlesen. Soll ich den Inhalt zusätzlich als Braille-Layout bereitstellen?'
      : 'I can read this directly aloud. Would you also like a Braille layout?';

  if (!transport.v1Client) {
    return { text: fallbackText, brailleOffered: true };
  }

  const userInput = [
    params.language === 'de'
      ? 'Antworte auf Deutsch in maximal 22 Wörtern. Nenne zuerst den Kernbegriff oder Strukturnamen, verzichte auf Chatbot-Floskeln (kein "Gerne", "Natürlich" oder "Hier ist") und biete am Ende kurz ein Braille-Layout an.'
      : 'Answer in English in at most 22 words. Front-load the subject or structure name first, use zero chatbot preamble (no "Sure", "Certainly", or "Here is"), and briefly offer a Braille layout at the end.',
    wrapUntrustedData('user_request', params.prompt.slice(0, 2_000)),
    params.liveContextSnippets && params.liveContextSnippets.length > 0
      ? wrapUntrustedData('tavily_context', params.liveContextSnippets.slice(0, 4).join('\n'))
      : '',
  ]
    .filter((s) => s.length > 0)
    .join('\n');

  try {
    const interaction = await transport.v1Client.interactions.create(
      {
        model: GEMINI_MODELS.HYDROGEN,
        input: userInput,
        system_instruction: SYSTEM_BOUNDARY_PREAMBLE,
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
      },
      buildRequestOptions(GEMINI_TIMEOUTS_MS.VOICE, params.signal)
    );
    const text = (interaction.output_text ?? '').trim();
    if (text.length === 0) {
      transport.logger?.error?.(
        { operation: 'answerVoiceDirect' },
        'gemini-4-hydrogen returned empty direct voice answer'
      );
      throw upstreamError(
        502,
        'gemini_voice_empty',
        'Voice answer service returned an empty response. Please try again.'
      );
    }
    return {
      text,
      brailleOffered: true,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    transport.logger?.error?.(
      {
        operation: 'answerVoiceDirect',
        reason: err instanceof Error ? err.message : 'voice_direct_error',
      },
      'gemini-4-hydrogen direct voice answer failed'
    );
    throw upstreamError(
      502,
      'gemini_voice_failed',
      'Voice answer service is temporarily unavailable. Please try again.'
    );
  }
}

/**
 * Stage 2a: Finger-anchored Q&A using `gemini-4-hydrogen` (`v1` Interactions API).
 * Always re-passes `system_instruction` and `generation_config` when `previous_interaction_id`
 * is supplied, wraps all active-region metadata inside `<untrusted_data>`, and omits the full
 * `plate_regions` JSON dump on stateful follow-up turns unless `plateChanged === true`.
 */
export async function answerFingerQuery(
  transport: GeminiClientTransport,
  input: FingerQueryInput
): Promise<FingerQueryResponse> {
  let activeRegion = input.activeRegionId
    ? input.plate.livingAid.regions.find((r) => r.id === input.activeRegionId)
    : undefined;

  if (!activeRegion && input.pointerNorm && input.plate.livingAid.regions.length > 0) {
    const vb = input.plate.viewBox;
    const svgX = vb.x + input.pointerNorm.x * vb.width;
    const svgY = vb.y + input.pointerNorm.y * vb.height;
    let bestEnclosing: { region: SemanticRegion; area: number } | undefined;
    let bestNearest: { region: SemanticRegion; dist: number } | undefined;
    for (const region of input.plate.livingAid.regions) {
      if (region.role === 'non_rendered') {
        continue;
      }
      const inside =
        svgX >= region.bbox.minX &&
        svgX <= region.bbox.maxX &&
        svgY >= region.bbox.minY &&
        svgY <= region.bbox.maxY;
      if (inside) {
        const area = Math.max(
          1,
          (region.bbox.maxX - region.bbox.minX) * (region.bbox.maxY - region.bbox.minY)
        );
        if (!bestEnclosing || area < bestEnclosing.area) {
          bestEnclosing = { region, area };
        }
      }
      const dist = Math.hypot(svgX - region.centroid.x, svgY - region.centroid.y);
      if (!bestNearest || dist < bestNearest.dist) {
        bestNearest = { region, dist };
      }
    }
    activeRegion = bestEnclosing?.region ?? bestNearest?.region;
  }

  const citations = [...(input.liveCitations ?? []), ...input.plate.citations].slice(0, 6);

  const buildFallback = (): FingerQueryResponse => {
    const lowerQ = input.question.toLowerCase();
    const wantsSprint = /\b(sprint|faster|run|schneller|rennen|150)\b/.test(lowerQ);
    const wantsRest = /\b(rest|calm|slower|ruhig|langsamer|72)\b/.test(lowerQ);
    const regionDesc = activeRegion
      ? (() => {
          const label =
            input.language === 'de'
              ? (activeRegion.labelDe ?? activeRegion.label)
              : activeRegion.label;
          const desc =
            input.language === 'de'
              ? (activeRegion.descriptionDe ?? activeRegion.description)
              : activeRegion.description;
          return desc.toLowerCase().startsWith(label.toLowerCase()) ? desc : `${label}. ${desc}`;
        })()
      : input.language === 'de'
        ? (input.plate.livingAid.overviewSummaryDe ?? input.plate.livingAid.overviewSummary)
        : input.plate.livingAid.overviewSummary;

    return {
      answer: regionDesc,
      highlightRegionIds: activeRegion ? [activeRegion.id] : [],
      ...(wantsSprint
        ? { bpmOverride: TACTILE_CONSTANTS.SPRINT_BPM }
        : wantsRest
          ? { bpmOverride: TACTILE_CONSTANTS.RESTING_BPM }
          : {}),
      citations,
    };
  };

  if (!transport.v1Client) {
    return buildFallback();
  }

  const compactRegions = input.plate.livingAid.regions.slice(0, 40).map((r) => ({
    id: r.id,
    label: input.language === 'de' ? (r.labelDe ?? r.label) : r.label,
    role: r.role,
    material: r.material,
    clockBearing: r.clockBearing,
    neighborHint: r.neighborHint,
    description: (
      input.language === 'de' ? (r.descriptionDe ?? r.description) : r.description
    ).slice(0, 220),
  }));

  const buildUserInput = (includeFullRegions: boolean): string =>
    [
      `Active plate metadata (mode: ${input.plate.livingAid.mode}, language: ${input.language}).`,
      wrapUntrustedData(
        'plate_anchor',
        JSON.stringify({
          plateId: input.plate.id.slice(0, 80),
          title: input.plate.title.slice(0, 160),
        })
      ),
      activeRegion
        ? wrapUntrustedData(
            'active_region',
            JSON.stringify({
              id: activeRegion.id.slice(0, 120),
              label: activeRegion.label.slice(0, 160),
              ...(activeRegion.clockBearing
                ? { clockBearing: activeRegion.clockBearing.slice(0, 40) }
                : {}),
            })
          )
        : 'User fingertip is exploring the full plate.',
      input.pointerNorm
        ? `Normalized fingertip coordinate: x=${input.pointerNorm.x.toFixed(2)}, y=${input.pointerNorm.y.toFixed(2)}.`
        : '',
      'Ear-first spoken rule: front-load the structure name first, stay within 22 words, and use zero chatbot preamble (no "Sure", "Great question", or "Here is"). If the user asks to sprint or speed up cardiac flow, set bpmOverride=150; if resting, set bpmOverride=72. If the user asks to isolate or zoom into one part, set isolateRegionId to an exact region id from plate_regions.',
      includeFullRegions
        ? wrapUntrustedData(
            'plate_regions',
            serializeBoundedJsonArray(compactRegions, MAX_CLUSTER_JSON_BYTES)
          )
        : '',
      wrapUntrustedData('user_question', input.question.slice(0, 1_000)),
      input.liveCitations && input.liveCitations.length > 0
        ? wrapUntrustedData(
            'tavily_citations',
            input.liveCitations
              .slice(0, 4)
              .map((c) => `${c.title}: ${c.snippet}`)
              .join('\n')
          )
        : '',
    ]
      .filter((s) => s.length > 0)
      .join('\n');

  const systemInstruction = `${SYSTEM_BOUNDARY_PREAMBLE} You are Fingertip's touch-anchored voice guide. Only reference region IDs present in plate_regions (from this turn or earlier in the same plate session). Return strict JSON.`;
  const requestOptions = buildRequestOptions(GEMINI_TIMEOUTS_MS.VOICE, input.signal);

  const runAttempt = async (previousInteractionId: string | undefined, includeFullRegions: boolean) =>
    transport.v1Client!.interactions.create(
      {
        model: GEMINI_MODELS.HYDROGEN,
        input: buildUserInput(includeFullRegions),
        system_instruction: systemInstruction,
        ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: FINGER_QUERY_JSON_SCHEMA,
        },
      },
      requestOptions
    );

  try {
    const isFollowUpSamePlate = Boolean(input.previousInteractionId) && input.plateChanged !== true;
    let interaction;
    try {
      interaction = await runAttempt(input.previousInteractionId, !isFollowUpSamePlate);
    } catch (firstErr) {
      if (!input.previousInteractionId || input.signal?.aborted) {
        throw firstErr;
      }
      transport.logger?.warn?.(
        { reason: firstErr instanceof Error ? firstErr.message : 'finger_query_chain_error' },
        'Stateful finger query failed; retrying statelessly with full plate_regions'
      );
      interaction = await runAttempt(undefined, true);
    }

    const parsed = fingerQueryModelSchema.safeParse(safeJsonParse(interaction.output_text));
    if (!parsed.success) {
      return {
        ...buildFallback(),
        interactionId: interaction.id,
      };
    }

    const validIds = new Set(input.plate.livingAid.regions.map((r) => r.id));
    const highlightRegionIds = parsed.data.highlightRegionIds.filter((id) => validIds.has(id));
    const isolateRegionId =
      parsed.data.isolateRegionId && validIds.has(parsed.data.isolateRegionId)
        ? parsed.data.isolateRegionId
        : undefined;

    return {
      answer: parsed.data.answer,
      highlightRegionIds,
      ...(parsed.data.bpmOverride !== undefined ? { bpmOverride: parsed.data.bpmOverride } : {}),
      ...(isolateRegionId ? { isolateRegionId } : {}),
      citations,
      interactionId: interaction.id,
    };
  } catch (err) {
    transport.logger?.warn?.(
      { reason: err instanceof Error ? err.message : 'finger_query_error' },
      'gemini-4-hydrogen finger query failed; returning fallback explanation'
    );
    return buildFallback();
  }
}

/**
 * Natural conversational voice companion turn using `gemini-4-neon` (with automatic
 * `gemini-4-hydrogen` 403 fallback and stateful `previous_interaction_id`).
 * Wraps all untrusted client/plate/region strings inside `<untrusted_data>` and avoids
 * re-sending full `plate_regions` JSON on same-plate follow-up turns.
 */
export async function converseVoiceTurn(
  transport: GeminiClientTransport,
  input: VoiceConverseInput
): Promise<VoiceConverseResult> {
  const cleanTranscript = input.transcript.trim().slice(0, 1_000);
  const norm = cleanTranscript
    .toLowerCase()
    .replace(/[.,!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const buildSafeFallback = (): VoiceConverseResult => {
    if (
      norm === 'german' ||
      norm === 'deutsch' ||
      norm.includes('switch to german') ||
      norm.includes('speak german') ||
      norm.includes('auf deutsch') ||
      norm.includes('sprich deutsch')
    ) {
      return {
        action: 'switch_language',
        targetLocale: 'de',
        spokenReply:
          'Sprache auf Deutsch gewechselt. Sag mir einfach, was du als Nächstes ertasten oder erklärt bekommen möchtest.',
      };
    }
    if (
      norm === 'english' ||
      norm === 'englisch' ||
      norm.includes('switch to english') ||
      norm.includes('speak english') ||
      norm.includes('auf englisch') ||
      norm.includes('sprich englisch')
    ) {
      return {
        action: 'switch_language',
        targetLocale: 'en',
        spokenReply:
          'Switched to English. Just tell me what you would like to feel or have explained next.',
      };
    }

    if (
      norm.length === 0 ||
      AMBIENT_FILLER_WORDS.has(norm) ||
      AMBIENT_ROOM_PHRASES.some((phrase) => norm.includes(phrase))
    ) {
      return {
        action: 'ignore_ambient',
        spokenReply:
          input.language === 'de'
            ? 'Ich bleibe ruhig im Hintergrund, bis du mich direkt ansprichst.'
            : 'Staying quiet until you speak to me directly.',
      };
    }

    if (
      norm === 'tour' ||
      norm.includes('guided tour') ||
      norm.includes('guide me') ||
      norm === 'führung' ||
      norm.includes('führ mich')
    ) {
      return {
        action: 'tour',
        spokenReply:
          input.language === 'de'
            ? 'Ich starte eine kurze Führung über das aktuelle Tastbild.'
            : 'Starting a guided tour of the current tactile plate.',
      };
    }
    if (
      norm.includes('around me') ||
      norm.includes('what is around') ||
      norm.includes('um mich') ||
      norm.includes('was ist daneben')
    ) {
      return {
        action: 'around_me',
        spokenReply:
          input.language === 'de'
            ? 'Ich sage dir, was rund um deinen Finger liegt.'
            : 'Here is what sits around your fingertip.',
      };
    }

    const regions = input.regions ?? [];
    const activeRegion = regions.find((r) => r.id === input.activeRegionId);
    const formatNextStep = (currentId: string | undefined): string => {
      const next = regions.find((r) => r.id !== currentId && r.clockBearing);
      if (!next || !next.clockBearing) {
        return '';
      }
      const nextBearing = formatClockForLocale(next.clockBearing, input.language);
      return input.language === 'de'
        ? ` Gleite als Nächstes Richtung ${nextBearing}, um ${next.label} zu ertasten.`
        : ` Next, slide toward ${nextBearing} to feel ${next.label}.`;
    };

    const isPartQuestion =
      cleanTranscript.includes('?') ||
      /\b(where|what|which|explain|tell me about|how does|how is|feeling|touching|parts|wo|was|welch|erklär|erkläre|wie funktioniert|teile|fühle|berühre)\b/i.test(
        norm
      );

    if (isPartQuestion && regions.length > 0) {
      const namedRegion = regions.find((r) => {
        const cleanLabel = r.label
          .toLowerCase()
          .replace(/[^a-z0-9äöüß\s]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleanLabel.length >= 3 && norm.includes(cleanLabel)) {
          return true;
        }
        const tokens = cleanLabel.split(' ').filter((tok) => tok.length >= 4);
        return tokens.length > 0 && tokens.every((tok) => norm.includes(tok));
      });
      if (namedRegion) {
        const where = namedRegion.clockBearing
          ? input.language === 'de'
            ? ` bei ${formatClockForLocale(namedRegion.clockBearing, 'de')}`
            : ` at ${formatClockForLocale(namedRegion.clockBearing, 'en')}`
          : '';
        const detail = namedRegion.description ? ` ${namedRegion.description}` : '';
        const reply = `${namedRegion.label} sits${where}.${detail}${formatNextStep(namedRegion.id)}`;
        const replyDe = `${namedRegion.label} liegt${where}.${detail}${formatNextStep(namedRegion.id)}`;
        return {
          action: 'chat',
          spokenReply: (input.language === 'de' ? replyDe : reply).replace(/!+/g, '.').slice(0, 520),
          highlightRegionIds: [namedRegion.id],
        };
      }
    }

    if (activeRegion && isPartQuestion) {
      const where = activeRegion.clockBearing
        ? input.language === 'de'
          ? ` bei ${formatClockForLocale(activeRegion.clockBearing, 'de')}`
          : ` at ${formatClockForLocale(activeRegion.clockBearing, 'en')}`
        : '';
      const detail = activeRegion.description
        ? ` ${activeRegion.description}`
        : input.language === 'de'
          ? ' Du fühlst hier eine klare Struktur innerhalb der dicken Außenkontur.'
          : ' You are tracing a distinct structure framed inside the thick outer contour.';
      const reply =
        input.language === 'de'
          ? `Unter deinem Finger liegt ${activeRegion.label}${where}.${detail}${formatNextStep(activeRegion.id)}`
          : `Under your finger is ${activeRegion.label}${where}.${detail}${formatNextStep(activeRegion.id)}`;
      return {
        action: 'chat',
        spokenReply: reply.replace(/!+/g, '.').slice(0, 520),
        highlightRegionIds: [activeRegion.id],
      };
    }

    const asksToExplainIllustration =
      norm.includes('explain') ||
      norm.includes('how does this') ||
      norm.includes('what does this look like') ||
      norm.includes('what are the parts') ||
      norm.includes('walk me through') ||
      norm.includes('tell me about this') ||
      norm.includes('erklär') ||
      norm.includes('wie funktioniert') ||
      norm.includes('welche teile');

    if (
      asksToExplainIllustration &&
      (input.plateTitle || input.plateSummary || regions.length > 0)
    ) {
      const featured = regions.slice(0, 3);
      const featuredIds = featured.map((r) => r.id);
      const partsList = featured
        .map((r) =>
          r.clockBearing
            ? `${r.label} (${formatClockForLocale(r.clockBearing, input.language)})`
            : r.label
        )
        .join(', ');
      const lead =
        input.plateSummary?.trim() ||
        (input.language === 'de'
          ? `${input.plateTitle ?? 'Dieses Tastbild'} zeigt eine kräftige Außenkontur mit feineren inneren Strukturdetails.`
          : `${input.plateTitle ?? 'This illustration'} uses a bold thick outer outline with finer interior lines for key parts.`);
      const guide =
        partsList.length > 0
          ? input.language === 'de'
            ? ` Folge zuerst der dicken Außenlinie und ertaste dann ${partsList}.`
            : ` Start along the thick outer contour, then explore ${partsList}.`
          : '';
      return {
        action: 'chat',
        spokenReply: `${lead}${guide}`.replace(/!+/g, '.').slice(0, 520),
        ...(featuredIds.length > 0 ? { highlightRegionIds: featuredIds } : {}),
      };
    }

    if (
      norm === 'describe' ||
      norm === 'describe this' ||
      norm === 'overview' ||
      norm === 'what is this' ||
      norm === 'was ist das' ||
      norm === 'überblick' ||
      norm.startsWith('beschreib')
    ) {
      return {
        action: 'describe',
        spokenReply:
          input.plateSummary ||
          (input.language === 'de'
            ? 'Hier ist der Überblick über das aktuelle Tastbild.'
            : 'Here is an overview of the current tactile plate.'),
      };
    }

    const { subject, matchedDrawPrefix } = stripVoiceDrawWrappers(norm);
    if (
      matchedDrawPrefix &&
      subject.length >= 2 &&
      subject.length <= 80 &&
      !UI_META_KEYWORDS_RE.test(subject)
    ) {
      return {
        action: 'draw',
        drawSubject: subject,
        drawPrompt: subject,
        spokenReply:
          input.language === 'de'
            ? `Sehr gern, ich zeichne ${subject} als klares Tastbild für deine Finger.`
            : `Drawing a clear tactile illustration of ${subject} for your fingertips now.`,
      };
    }

    return {
      action: 'chat',
      spokenReply:
        input.language === 'de'
          ? 'Ich bin ganz Ohr. Frag mich nach dem aktuellen Bild oder nenn ein konkretes Objekt, Tier oder Diagramm zum Ertasten.'
          : 'I am listening. Ask me to explain the current illustration, or name any concrete object, animal, landmark, or diagram to feel.',
    };
  };

  if (!transport.v1Client || cleanTranscript.length === 0) {
    return buildSafeFallback();
  }

  const compactRegions = (input.regions ?? []).slice(0, 16).map((r) => ({
    id: r.id,
    label: r.label,
    clockBearing: r.clockBearing,
    description: r.description?.slice(0, 220),
  }));
  const activeRegion = input.regions?.find((r) => r.id === input.activeRegionId);
  const pointerBearing = input.pointerNorm
    ? deriveSpatialClockBearing(input.pointerNorm.x * 1000, input.pointerNorm.y * 1000)
    : undefined;

  const systemInstruction = [
    SYSTEM_BOUNDARY_PREAMBLE,
    'You are Fingertip, a gifted, warm tactile museum and science guide for a blind or visually impaired person exploring tactile illustration diagrams on their smartphone.',
    'Speak in natural, clear spoken language with zero markdown, zero bullet lists, zero emojis, zero exclamation marks, and zero robotic chatbot filler like "Certainly" or "As an AI".',
    'Always respond in the user language unless action is switch_language (then respond in targetLocale).',
    'CRITICAL INTENT RULES:',
    '1. Choose action="draw" STRICTLY when the user asks to feel, touch, see, or draw a CONCRETE VISUAL subject or illustration diagram (an animal, physical object, anatomy, landmark, building, vehicle, instrument, scientific cross-section, or data chart). Extract a clean visual drawSubject (1-4 words) and a clean visual drawPrompt focused on a clear tactile illustration diagram — NEVER draw room chatter, abstract feelings, or UI/app feedback.',
    '2. Choose action="chat" when the user asks to understand or explain the current illustration ("Explain what this looks like", "Explain the parts", "What am I feeling here?", "How does this work?", "Where is the [part]?") OR for greetings, general dialogue, and UI/app feedback. When explaining the illustration, speak in 2 to 3 warm, vivid spoken sentences (up to ~55 words): anchor on the exact structure under their finger when activeRegionId or pointerNorm is present, explain how it feels (bold thick outer contour versus finer interior lines) and what it does, and guide them by clock direction (e.g. "slide up to 12 o\'clock") to feel the next connected part. Keep non-explanation small talk to 1 to 2 short sentences.',
    '3. Choose action="ignore_ambient" whenever the transcript sounds like room side-talk directed at another person in the room (talking to a teammate or friend, passing hardware/cables, mic checks, incomplete background fragments, or sidebar discussion about testing/fixing the app rather than asking Fingertip). Reply briefly in 1 calm sentence without drawing anything.',
    '4. Choose action="describe" when they ask for a quick overview of what is on screen; action="tour" for a guided tour; action="around_me" for what sits around their finger; action="switch_language" when switching between English (en) and German (de).',
    '5. Whenever you mention, locate, or explain specific parts of the current illustration, ALWAYS include their exact id(s) from plate_regions in highlightRegionIds so the app plays the spatial verification beacon on those exact parts. If they ask to speed up or slow down a heart rate, set bpmOverride (150 for sprint/fast, 72 for resting).',
    'Return strict JSON matching the schema.',
  ].join(' ');

  const buildUserInput = (includeFullRegions: boolean): string =>
    [
      `Active app language: ${input.language}.`,
      input.plateTitle
        ? wrapUntrustedData('current_plate_title', input.plateTitle.slice(0, 160))
        : 'No active plate loaded.',
      includeFullRegions && input.plateSummary
        ? wrapUntrustedData('current_plate_summary', input.plateSummary.slice(0, 480))
        : '',
      activeRegion
        ? wrapUntrustedData(
            'active_region',
            JSON.stringify({
              id: activeRegion.id.slice(0, 120),
              label: activeRegion.label.slice(0, 160),
              ...(activeRegion.clockBearing
                ? { clockBearing: activeRegion.clockBearing.slice(0, 40) }
                : {}),
            })
          )
        : '',
      input.pointerNorm && pointerBearing
        ? `Fingertip position: near ${pointerBearing.en} (x=${input.pointerNorm.x.toFixed(2)}, y=${input.pointerNorm.y.toFixed(2)}).`
        : '',
      includeFullRegions && compactRegions.length > 0
        ? wrapUntrustedData(
            'plate_regions',
            serializeBoundedJsonArray(compactRegions, MAX_CLUSTER_JSON_BYTES)
          )
        : '',
      wrapUntrustedData('spoken_transcript', cleanTranscript),
    ]
      .filter((s) => s.length > 0)
      .join('\n');

  const runAttempt = (previousInteractionId: string | undefined, includeFullRegions: boolean) =>
    transport.runNeonWithHydrogenFallback({
      input: buildUserInput(includeFullRegions),
      systemInstruction,
      thinkingLevel: 'low',
      ...(previousInteractionId ? { previousInteractionId } : {}),
      responseFormatSchema: VOICE_CONVERSE_JSON_SCHEMA,
      timeoutMs: GEMINI_TIMEOUTS_MS.VOICE,
      signal: input.signal,
    });

  try {
    const isFollowUpSamePlate = Boolean(input.previousInteractionId) && input.plateChanged !== true;
    let interaction;
    try {
      interaction = await runAttempt(input.previousInteractionId, !isFollowUpSamePlate);
    } catch (firstErr) {
      if (!input.previousInteractionId || input.signal?.aborted) {
        throw firstErr;
      }
      transport.logger?.warn?.(
        { reason: firstErr instanceof Error ? firstErr.message : 'voice_converse_chain_error' },
        'Stateful voice companion turn failed; retrying statelessly with full plate_regions'
      );
      interaction = await runAttempt(undefined, true);
    }

    const parsed = converseModelSchema.safeParse(safeJsonParse(interaction.outputText));
    if (!parsed.success) {
      return {
        ...buildSafeFallback(),
        interactionId: interaction.interactionId,
      };
    }

    const validRegionIds = new Set((input.regions ?? []).map((r) => r.id));
    const highlightRegionIds = (parsed.data.highlightRegionIds ?? []).filter((id) =>
      validRegionIds.has(id)
    );
    const cleanReply = parsed.data.spokenReply.replace(/!+/g, '.').trim();

    if (parsed.data.action === 'draw') {
      const subject = (parsed.data.drawSubject ?? '').trim();
      const prompt = (parsed.data.drawPrompt ?? subject).trim();
      if (subject.length < 2 || prompt.length < 2) {
        return {
          action: 'chat',
          spokenReply: cleanReply,
          interactionId: interaction.interactionId,
        };
      }
      return {
        action: 'draw',
        spokenReply: cleanReply,
        drawSubject: subject,
        drawPrompt: prompt,
        interactionId: interaction.interactionId,
      };
    }

    if (parsed.data.action === 'switch_language') {
      const targetLocale = parsed.data.targetLocale ?? (input.language === 'en' ? 'de' : 'en');
      return {
        action: 'switch_language',
        targetLocale,
        spokenReply: cleanReply,
        interactionId: interaction.interactionId,
      };
    }

    return {
      action: parsed.data.action,
      spokenReply: cleanReply,
      ...(highlightRegionIds.length > 0 ? { highlightRegionIds } : {}),
      ...(parsed.data.bpmOverride !== undefined ? { bpmOverride: parsed.data.bpmOverride } : {}),
      interactionId: interaction.interactionId,
    };
  } catch (err) {
    transport.logger?.warn?.(
      { reason: err instanceof Error ? err.message : 'voice_converse_error' },
      'gemini-4-neon conversational voice turn failed; using safe dialogue fallback'
    );
    return buildSafeFallback();
  }
}
