import { z } from 'zod';
import {
  TACTILE_CONSTANTS,
  type AppLocale,
  type FingerQueryResponse,
  type SemanticRegion,
  type SvgPoint,
  type TactilePlate,
  type VerifiedCitation,
} from '@fingertip/shared';
import type { GeminiClientTransport } from './client.js';
import {
  GEMINI_TIMEOUTS_MS,
  MAX_CLUSTER_JSON_BYTES,
  SYSTEM_BOUNDARY_PREAMBLE,
  safeJsonParse,
  wrapUntrustedData,
} from './shared.js';

export interface FingerQueryInput {
  readonly plate: TactilePlate;
  readonly question: string;
  readonly language?: AppLocale;
  readonly activeRegionId?: string;
  readonly pointerNorm?: SvgPoint;
  readonly previousInteractionId?: string;
  readonly plateChanged?: boolean;
  readonly liveCitations?: readonly VerifiedCitation[];
  readonly signal?: AbortSignal;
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

function serializeBoundedJsonArray(items: readonly unknown[], maxBytes: number): string {
  const kept = [...items];
  let serialized = JSON.stringify(kept);
  while (Buffer.byteLength(serialized, 'utf8') > maxBytes && kept.length > 0) {
    kept.pop();
    serialized = JSON.stringify(kept);
  }
  return serialized;
}

/**
 * Touch-anchored English Q&A using `gemini-4-neon` (`thinking_level: 'medium'`, `v1` Interactions API).
 * Wraps all active-region metadata inside `<untrusted_data>` and omits the full `plate_regions` JSON dump
 * on stateful follow-up turns unless `plateChanged === true`.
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
    const wantsSprint = /\b(sprint|faster|run|150)\b/.test(lowerQ);
    const wantsRest = /\b(rest|calm|slower|72)\b/.test(lowerQ);
    const regionDesc = activeRegion
      ? activeRegion.description.toLowerCase().startsWith(activeRegion.label.toLowerCase())
        ? activeRegion.description
        : `${activeRegion.label}. ${activeRegion.description}`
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
    label: r.label,
    role: r.role,
    material: r.material,
    clockBearing: r.clockBearing,
    neighborHint: r.neighborHint,
    description: r.description.slice(0, 220),
  }));

  const buildUserInput = (includeFullRegions: boolean): string =>
    [
      `Active plate metadata (mode: ${input.plate.livingAid.mode}, language: en).`,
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
      'Ear-first English spoken rule: front-load the structure or room name first, stay within 22 words, and use zero chatbot preamble (no "Sure", "Great question", or "Here is"). If the user asks to sprint or speed up cardiac flow, set bpmOverride=150; if resting, set bpmOverride=72. If the user asks to isolate or zoom into one part, set isolateRegionId to an exact region id from plate_regions.',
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

  const systemInstruction = `${SYSTEM_BOUNDARY_PREAMBLE} You are Fingertip's English-only touch-anchored voice guide. Only reference region IDs present in plate_regions (from this turn or earlier in the same plate session). Return strict JSON.`;

  const runAttempt = async (previousInteractionId: string | undefined, includeFullRegions: boolean) =>
    transport.runNeon({
      input: buildUserInput(includeFullRegions),
      systemInstruction,
      ...(previousInteractionId ? { previousInteractionId } : {}),
      responseFormatSchema: FINGER_QUERY_JSON_SCHEMA,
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
        { reason: firstErr instanceof Error ? firstErr.message : 'finger_query_chain_error' },
        'Stateful finger query failed; retrying statelessly with full plate_regions'
      );
      interaction = await runAttempt(undefined, true);
    }

    const parsed = fingerQueryModelSchema.safeParse(safeJsonParse(interaction.outputText));
    if (!parsed.success) {
      return {
        ...buildFallback(),
        interactionId: interaction.interactionId,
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
      interactionId: interaction.interactionId,
    };
  } catch (err) {
    transport.logger?.warn?.(
      { reason: err instanceof Error ? err.message : 'finger_query_error' },
      'gemini-4-neon finger query failed; returning fallback explanation'
    );
    return buildFallback();
  }
}
