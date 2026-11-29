import { z } from 'zod';
import {
  ESPRESSO_LIMITS,
  GEMINI_MODELS,
  httpsUrlSchema,
  type AppLocale,
  type MapsGroundingChunk,
} from '@fingertip/shared';
import type { GeminiClientTransport } from './client.js';
import {
  GEMINI_TIMEOUTS_MS,
  SYSTEM_BOUNDARY_PREAMBLE,
  buildRequestOptions,
  normalizeClockBearingText,
  safeJsonParse,
  wrapUntrustedData,
} from './shared.js';

const BERLIN_DEFAULT_LATITUDE = 52.520008;
const BERLIN_DEFAULT_LONGITUDE = 13.404954;

export interface PrewalkMapPlanInput {
  readonly destination: string;
  readonly origin?: string;
  readonly appLocale: AppLocale;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly signal?: AbortSignal;
}

export interface PrewalkLandmark {
  readonly name: string;
  readonly clockBearing: string;
  readonly distanceHint: string;
  readonly note: string;
}

export interface PrewalkMapPlanResult {
  readonly espressoPrompt: string;
  readonly title: string;
  readonly overviewSummary: string;
  readonly overviewSummaryDe: string;
  readonly landmarks: PrewalkLandmark[];
  readonly mapsGroundingChunks: MapsGroundingChunk[];
}

const prewalkPlanModelSchema = z.object({
  title: z.string().trim().min(1).max(120),
  espressoPrompt: z.string().trim().min(4).max(800),
  overviewSummary: z.string().trim().min(1).max(800),
  overviewSummaryDe: z.string().trim().min(1).max(800).optional(),
  landmarks: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        clockBearing: z.string().trim().min(1).max(40),
        distanceHint: z.string().trim().min(1).max(80),
        note: z.string().trim().min(1).max(260),
      })
    )
    .max(12)
    .default([]),
});

const PREWALK_PLAN_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    espressoPrompt: { type: 'string' },
    overviewSummary: { type: 'string' },
    overviewSummaryDe: { type: 'string' },
    landmarks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          clockBearing: { type: 'string' },
          distanceHint: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['name', 'clockBearing', 'distanceHint', 'note'],
      },
    },
  },
  required: ['title', 'espressoPrompt', 'overviewSummary', 'landmarks'],
};

export function extractMapsGroundingChunks(steps: unknown): MapsGroundingChunk[] {
  if (!Array.isArray(steps)) {
    return [];
  }
  const byUri = new Map<string, MapsGroundingChunk>();

  const addChunk = (titleRaw: unknown, uriRaw: unknown, placeIdRaw: unknown): void => {
    if (typeof uriRaw !== 'string') {
      return;
    }
    const validUri = httpsUrlSchema.safeParse(uriRaw.trim());
    if (!validUri.success) {
      return;
    }
    const title =
      typeof titleRaw === 'string' && titleRaw.trim().length > 0
        ? titleRaw.trim().slice(0, 140)
        : 'Google Maps Place';
    const placeId =
      typeof placeIdRaw === 'string' && placeIdRaw.trim().length > 0
        ? placeIdRaw.trim().slice(0, 140)
        : undefined;
    if (!byUri.has(validUri.data)) {
      byUri.set(validUri.data, {
        title,
        uri: validUri.data,
        ...(placeId ? { placeId } : {}),
      });
    }
  };

  for (const step of steps) {
    if (typeof step !== 'object' || step === null) {
      continue;
    }
    const stepObj = step as Record<string, unknown>;
    if (stepObj['type'] === 'google_maps_result' && Array.isArray(stepObj['result'])) {
      for (const entry of stepObj['result']) {
        if (typeof entry !== 'object' || entry === null) {
          continue;
        }
        const places = (entry as Record<string, unknown>)['places'];
        if (!Array.isArray(places)) {
          continue;
        }
        for (const place of places) {
          if (typeof place !== 'object' || place === null) {
            continue;
          }
          const placeObj = place as Record<string, unknown>;
          addChunk(placeObj['name'], placeObj['url'], placeObj['place_id']);
        }
      }
    }

    if (stepObj['type'] === 'model_output' && Array.isArray(stepObj['content'])) {
      for (const block of stepObj['content']) {
        if (typeof block !== 'object' || block === null) {
          continue;
        }
        const annotations = (block as Record<string, unknown>)['annotations'];
        if (!Array.isArray(annotations)) {
          continue;
        }
        for (const annotation of annotations) {
          if (typeof annotation !== 'object' || annotation === null) {
            continue;
          }
          const annObj = annotation as Record<string, unknown>;
          if (annObj['type'] === 'place_citation') {
            addChunk(annObj['name'], annObj['url'], annObj['place_id']);
          }
        }
      }
    }
  }

  return Array.from(byUri.values()).slice(0, 12);
}

/**
 * Stage 2b: Pre-walk Berlin cognitive map planning via `gemini-4-hydrogen` native `google_maps` grounding.
 * Pairs native `response_format` JSON schema enforcement with `safeJsonParse` resilience,
 * extracts validated `place_citation` / `google_maps_result` chunks, and preserves untranslated
 * "Google Maps" source attribution requirements.
 */
export async function planPrewalkMap(
  transport: GeminiClientTransport,
  input: PrewalkMapPlanInput
): Promise<PrewalkMapPlanResult> {
  const cleanDest = input.destination.trim();
  const cleanOrigin = input.origin?.trim();

  const fallback: PrewalkMapPlanResult = {
    title: `Pre-walk map: ${cleanDest}`.slice(0, 120),
    espressoPrompt: cleanOrigin
      ? `map of Berlin showing ${cleanOrigin} and ${cleanDest} with major streets, transit stations, and the Spree River marked`
      : `map of Berlin with ${cleanDest}, nearby streets, transit stations, and major landmarks marked`,
    overviewSummary: `Pre-walk cognitive layout around ${cleanDest}. Trace main corridors first, then locate clock-face landmarks.`,
    overviewSummaryDe: `Vorab-Orientierungskarte rund um ${cleanDest}. Ertaste zuerst die Hauptachsen und anschließend die Orientierungspunkte nach Uhrzeit.`,
    landmarks: [
      {
        name: cleanDest,
        clockBearing: "12 o'clock",
        distanceHint: 'central anchor',
        note: 'Primary destination anchor for pre-walk mental mapping.',
      },
    ],
    mapsGroundingChunks: [],
  };

  if (!transport.v1Client) {
    return fallback;
  }

  const userInput = [
    'Prepare a calm, structured pre-walk cognitive orientation plan for a blind or visually impaired explorer studying the area before walking.',
    'Never provide live street-crossing commands. Focus on spatial layout, major intersecting avenues, rivers/plazas, and 4 to 6 key landmarks with clock-face bearings (e.g. "12 o\'clock", "3 o\'clock", "6 o\'clock", "9 o\'clock").',
    'Also produce an espressoPrompt starting with "map of ..." naming the area and key landmarks/river to mark.',
    'Return a JSON object conforming to the schema.',
    wrapUntrustedData('destination', cleanDest),
    cleanOrigin ? wrapUntrustedData('origin', cleanOrigin) : '',
  ]
    .filter((s) => s.length > 0)
    .join('\n');

  try {
    const interaction = await transport.v1Client.interactions.create(
      {
        model: GEMINI_MODELS.HYDROGEN,
        input: userInput,
        system_instruction: `${SYSTEM_BOUNDARY_PREAMBLE} Ground places using the google_maps tool. Keep the brand string "Google Maps" untranslated whenever referenced. Return strict JSON.`,
        tools: [
          {
            type: 'google_maps',
            latitude: input.latitude ?? BERLIN_DEFAULT_LATITUDE,
            longitude: input.longitude ?? BERLIN_DEFAULT_LONGITUDE,
          },
        ],
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: PREWALK_PLAN_JSON_SCHEMA,
        },
      },
      buildRequestOptions(GEMINI_TIMEOUTS_MS.MAPS, input.signal)
    );

    const mapsGroundingChunks = extractMapsGroundingChunks(interaction.steps);
    const parsed = prewalkPlanModelSchema.safeParse(safeJsonParse(interaction.output_text));

    if (!parsed.success) {
      return {
        ...fallback,
        mapsGroundingChunks,
      };
    }

    const espressoPrompt = parsed.data.espressoPrompt.toLowerCase().includes('map')
      ? parsed.data.espressoPrompt
      : `map of ${parsed.data.espressoPrompt}`;

    const landmarks: PrewalkLandmark[] = parsed.data.landmarks.map((landmark) => ({
      ...landmark,
      clockBearing: normalizeClockBearingText(landmark.clockBearing),
    }));

    return {
      title: parsed.data.title.slice(0, 120),
      espressoPrompt: espressoPrompt.slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS),
      overviewSummary: parsed.data.overviewSummary,
      overviewSummaryDe: parsed.data.overviewSummaryDe ?? parsed.data.overviewSummary,
      landmarks: landmarks.length > 0 ? landmarks : fallback.landmarks,
      mapsGroundingChunks,
    };
  } catch (err) {
    transport.logger?.warn?.(
      { reason: err instanceof Error ? err.message : 'prewalk_maps_error' },
      'gemini-4-hydrogen google_maps grounding failed; using fallback map plan'
    );
    return fallback;
  }
}
