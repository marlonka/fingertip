import { z } from 'zod';
import {
  TACTILE_CONSTANTS, type AppLocale, type FingerQueryResponse,
  type SemanticRegion, type SvgPoint, type TactilePlate, type VerifiedCitation,
} from '@fingertip/shared';
import type { GeminiClientTransport } from './client.js';
import {
  GEMINI_TIMEOUTS_MS, MAX_CLUSTER_JSON_BYTES, SYSTEM_BOUNDARY_PREAMBLE, safeJsonParse, wrapUntrustedData,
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
    highlightRegionIds: { type: 'array', items: { type: 'string' } },
    bpmOverride: { type: 'number' },
    isolateRegionId: { type: 'string' },
  },
  required: ['answer', 'highlightRegionIds'],
};

function serializeBoundedArray(items: readonly unknown[], maxBytes: number): string {
  const kept = [...items];
  let json = JSON.stringify(kept);
  while (Buffer.byteLength(json, 'utf8') > maxBytes && kept.length > 0) { kept.pop(); json = JSON.stringify(kept); }
  return json;
}

function resolveActiveRegion(plate: TactilePlate, activeRegionId?: string, pointerNorm?: SvgPoint): SemanticRegion | undefined {
  const regions = plate.livingAid.regions;
  const byId = activeRegionId ? regions.find((r) => r.id === activeRegionId) : undefined;
  if (byId || !pointerNorm || !regions.length) return byId;

  const svgX = plate.viewBox.x + pointerNorm.x * plate.viewBox.width;
  const svgY = plate.viewBox.y + pointerNorm.y * plate.viewBox.height;
  let enclosing: { r: SemanticRegion; area: number } | undefined;
  let nearest: { r: SemanticRegion; dist: number } | undefined;

  for (const r of regions) {
    if (r.role === 'non_rendered') continue;
    if (svgX >= r.bbox.minX && svgX <= r.bbox.maxX && svgY >= r.bbox.minY && svgY <= r.bbox.maxY) {
      const area = Math.max(1, (r.bbox.maxX - r.bbox.minX) * (r.bbox.maxY - r.bbox.minY));
      if (!enclosing || area < enclosing.area) enclosing = { r, area };
    }
    const dist = Math.hypot(svgX - r.centroid.x, svgY - r.centroid.y);
    if (!nearest || dist < nearest.dist) nearest = { r, dist };
  }
  return enclosing?.r ?? nearest?.r;
}

export async function answerFingerQuery(transport: GeminiClientTransport, input: FingerQueryInput): Promise<FingerQueryResponse> {
  const active = resolveActiveRegion(input.plate, input.activeRegionId, input.pointerNorm);
  const citations = [...(input.liveCitations ?? []), ...input.plate.citations].slice(0, 6);

  const buildFallback = (): FingerQueryResponse => {
    const q = input.question.toLowerCase();
    const bpmOverride = /\b(sprint|faster|run|150)\b/.test(q)
      ? TACTILE_CONSTANTS.SPRINT_BPM
      : /\b(rest|calm|slower|72)\b/.test(q) ? TACTILE_CONSTANTS.RESTING_BPM : undefined;
    const answer = active
      ? active.description.toLowerCase().startsWith(active.label.toLowerCase())
        ? active.description : `${active.label}. ${active.description}`
      : input.plate.livingAid.overviewSummary;
    return { answer, highlightRegionIds: active ? [active.id] : [], ...(bpmOverride !== undefined ? { bpmOverride } : {}), citations };
  };
  if (!transport.v1Client) return buildFallback();

  const compactRegions = input.plate.livingAid.regions.slice(0, 40).map((r) => ({
    id: r.id, label: r.label, role: r.role, material: r.material,
    clockBearing: r.clockBearing, neighborHint: r.neighborHint, description: r.description.slice(0, 220),
  }));
  const systemInstruction = `${SYSTEM_BOUNDARY_PREAMBLE} You are Fingertip's English-only touch-anchored voice guide. Only reference region IDs present in plate_regions (from this turn or earlier in the same plate session). Return strict JSON.`;

  const attempt = (prevId: string | undefined, includeRegions: boolean) =>
    transport.runNeon({
      input: [
        `Active plate metadata (mode: ${input.plate.livingAid.mode}, language: en).`,
        wrapUntrustedData('plate_anchor', JSON.stringify({ plateId: input.plate.id.slice(0, 80), title: input.plate.title.slice(0, 160) })),
        active
          ? wrapUntrustedData('active_region', JSON.stringify({ id: active.id.slice(0, 120), label: active.label.slice(0, 160), ...(active.clockBearing ? { clockBearing: active.clockBearing.slice(0, 40) } : {}) }))
          : 'User fingertip is exploring the full plate.',
        input.pointerNorm ? `Normalized fingertip coordinate: x=${input.pointerNorm.x.toFixed(2)}, y=${input.pointerNorm.y.toFixed(2)}.` : '',
        'Ear-first English spoken rule: front-load structure name, <=22 words, zero preamble. Sprint/faster cardiac flow -> bpmOverride=150; resting -> 72. Isolate/zoom part -> exact region id from plate_regions in isolateRegionId.',
        includeRegions ? wrapUntrustedData('plate_regions', serializeBoundedArray(compactRegions, MAX_CLUSTER_JSON_BYTES)) : '',
        wrapUntrustedData('user_question', input.question.slice(0, 1_000)),
        input.liveCitations?.length ? wrapUntrustedData('tavily_citations', input.liveCitations.slice(0, 4).map((c) => `${c.title}: ${c.snippet}`).join('\n')) : '',
      ].filter(Boolean).join('\n'),
      systemInstruction,
      ...(prevId ? { previousInteractionId: prevId } : {}),
      responseFormatSchema: FINGER_QUERY_JSON_SCHEMA,
      timeoutMs: GEMINI_TIMEOUTS_MS.VOICE,
      signal: input.signal,
    });

  try {
    const isFollowUp = Boolean(input.previousInteractionId) && input.plateChanged !== true;
    const interaction = await attempt(input.previousInteractionId, !isFollowUp).catch((err: unknown) => {
      if (!input.previousInteractionId || input.signal?.aborted) throw err;
      transport.logger?.warn?.({ reason: err instanceof Error ? err.message : 'finger_query_chain_error' }, 'Stateful finger query failed; retrying statelessly with full plate_regions');
      return attempt(undefined, true);
    });
    const parsed = fingerQueryModelSchema.safeParse(safeJsonParse(interaction.outputText));
    if (!parsed.success) return { ...buildFallback(), interactionId: interaction.interactionId };

    const validIds = new Set(input.plate.livingAid.regions.map((r) => r.id));
    const isolateRegionId = parsed.data.isolateRegionId && validIds.has(parsed.data.isolateRegionId) ? parsed.data.isolateRegionId : undefined;
    return {
      answer: parsed.data.answer,
      highlightRegionIds: parsed.data.highlightRegionIds.filter((id) => validIds.has(id)),
      ...(parsed.data.bpmOverride !== undefined ? { bpmOverride: parsed.data.bpmOverride } : {}),
      ...(isolateRegionId ? { isolateRegionId } : {}),
      citations,
      interactionId: interaction.interactionId,
    };
  } catch (err) {
    transport.logger?.warn?.({ reason: err instanceof Error ? err.message : 'finger_query_error' }, 'gemini-4-neon finger query failed; returning fallback explanation');
    return buildFallback();
  }
}
