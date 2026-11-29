import { z } from 'zod';
import {
  ESPRESSO_LIMITS,
  GEMINI_MODELS,
  type AppLocale,
  type DetectedImageMime,
  type EspressoLanguage,
  type PlateKind,
} from '@fingertip/shared';
import { applyTactileOutlinePromptStyle } from '../espresso.js';
import type { GeminiClientTransport } from './client.js';
import { detectEspressoKindHeuristic, extractDrawableSubject } from './decisionGate.js';
import {
  GEMINI_TIMEOUTS_MS,
  SYSTEM_BOUNDARY_PREAMBLE,
  buildRequestOptions,
  safeJsonParse,
  wrapUntrustedData,
} from './shared.js';

export interface CompileEspressoPromptInput {
  readonly userPrompt?: string;
  readonly image?: {
    readonly base64: string;
    readonly mimeType: DetectedImageMime;
  };
  readonly targetMode: 'auto' | 'espresso_ref' | 'espresso_diagram';
  readonly decisionKind?: 'drawing' | 'diagram' | 'chart' | 'map' | 'none';
  readonly language: EspressoLanguage;
  readonly appLocale: AppLocale;
  readonly labels?: boolean;
  readonly liveContextSnippets?: readonly string[];
  readonly signal?: AbortSignal;
}

export interface CompiledEspressoPrompt {
  readonly prompt: string;
  readonly useReferenceImage: boolean;
  readonly kind: Exclude<PlateKind, 'scene_polygons' | 'braille'>;
  readonly title: string;
  readonly titleDe?: string;
}

const compiledPromptSchema = z.object({
  prompt: z.string().trim().min(2).max(ESPRESSO_LIMITS.MAX_TEXT_CHARS),
  kind: z.enum(['drawing', 'diagram', 'chart', 'map']),
  title: z.string().trim().min(1).max(120),
  titleDe: z.string().trim().min(1).max(120).optional(),
});

const COMPILED_PROMPT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    prompt: { type: 'string' },
    kind: { type: 'string', enum: ['drawing', 'diagram', 'chart', 'map'] },
    title: { type: 'string' },
    titleDe: { type: 'string' },
  },
  required: ['prompt', 'kind', 'title'],
};

function formatSubjectTitle(subject: string, fallbackTitle: string): string {
  const cleaned = subject
    .replace(/^(?:a|an|the|einen|einem|einer|eine|ein|der|die|das)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned.length >= 2 ? cleaned : subject.trim();
  if (base.length === 0) {
    return fallbackTitle;
  }
  const capitalized = base.charAt(0).toUpperCase() + base.slice(1);
  return capitalized.slice(0, 80);
}

/**
 * Stage 1b: Surgical F13 Espresso prompt compiler (`gemini-4-neon`, fallback to `gemini-4-hydrogen`).
 * Enforces the critical Espresso Reference-Image routing invariant:
 * - Single object/product/artwork photos -> Lane 3a (`useReferenceImage: true`, Drawing mode + concise caption)
 * - Photographed textbook diagrams/charts/maps & spoken prompts -> Lane 3b (`useReferenceImage: false`, text-only)
 */
export async function compileEspressoPrompt(
  transport: GeminiClientTransport,
  input: CompileEspressoPromptInput
): Promise<CompiledEspressoPrompt> {
  const rawUser = (input.userPrompt ?? '').trim();
  const cleanSubject = extractDrawableSubject(rawUser);
  const wantsLabels = input.labels === true;
  const forceReference = Boolean(input.image) && input.targetMode === 'espresso_ref';
  const forceTextOnly = !input.image || input.targetMode === 'espresso_diagram';

  const fallbackKind: Exclude<PlateKind, 'scene_polygons' | 'braille'> = forceReference
    ? 'drawing'
    : input.decisionKind && input.decisionKind !== 'none'
      ? input.decisionKind
      : detectEspressoKindHeuristic(cleanSubject || rawUser || 'tactile silhouette');

  const fallbackPromptText = (() => {
    if (forceReference) {
      const refSubject =
        cleanSubject.slice(0, 160) ||
        'the photographed subject preserving authentic likeness, pose, facial contours, and key structural details';
      return applyTactileOutlinePromptStyle(refSubject, {
        labels: wantsLabels,
        hasReferenceImage: true,
      });
    }
    const subject = cleanSubject || rawUser;
    if (subject.length > 0) {
      let basePrompt = subject;
      if (
        fallbackKind === 'chart' &&
        !/\b(chart|graph|plot|timeline|flowchart|matrix)\b/i.test(subject)
      ) {
        basePrompt = `line chart of ${subject}`;
      } else if (fallbackKind === 'map' && !/\bmap\b/i.test(subject)) {
        basePrompt = `map of ${subject}`;
      }
      return applyTactileOutlinePromptStyle(basePrompt, { labels: wantsLabels });
    }
    return applyTactileOutlinePromptStyle('minimalist anatomical silhouette', {
      labels: wantsLabels,
    });
  })();

  const fallbackTitle = forceReference
    ? input.appLocale === 'de'
      ? 'Tast-Fotozeichnung'
      : 'Tactile Photo Drawing'
    : 'Tactile Vector Plate';

  const fallback: CompiledEspressoPrompt = {
    prompt: fallbackPromptText,
    useReferenceImage: forceReference,
    kind: fallbackKind,
    title: formatSubjectTitle(cleanSubject || rawUser, fallbackTitle),
  };

  if (!transport.v1Client) {
    return fallback;
  }

  const instructions: string[] = forceReference
    ? [
        'Compile a concise, likeness-preserving F13 Espresso reference-image prompt (under 1,200 characters) optimized for blind tactile fingertip exploration and 2x to 8x pinch-to-zoom inspection.',
        'This request attaches the user photograph as an Espresso reference image (which always returns a drawing of that exact picture).',
        'Write a concise, faithful subject caption (8 to 28 words) capturing the authentic proportions, pose, and recognizable likeness visible in the reference photo:',
        '- When a person or relative is photographed, explicitly name key recognizable portrait and facial cues visible in the photo (such as glasses, smile or expression, eyes, eyebrows, nose bridge, lips, hair contour and style, facial hair, collar, and shoulders).',
        '- When a physical object, animal, or artwork is photographed, name its authentic silhouette, pose or angle, and key structural details.',
        'Mandatory tactile vector line styling for this reference-image drawing:',
        '- Clean raised-line tactile vector drawing on a pure #FFFFFF white background.',
        '- ONE bold, unbroken, extra-thick black outer silhouette contour (~3.5x thicker than interior lines) framing the subject.',
        '- Crisp, clean thinner black interior detail lines preserving facial features and structural details (do NOT artificially cap interior lines to 2 to 4, 4 to 7, or 4 to 8 lines; include fine clean interior contours so blind users can pinch-zoom to feel authentic details).',
        wantsLabels
          ? '- Zero hatching, zero cross-hatching, zero filled shading noise, zero decorative clutter.'
          : '- STRICTLY ZERO text labels, ZERO callout arrows, ZERO leader lines, ZERO legends, ZERO hatching, ZERO cross-hatching, ZERO shading noise, and ZERO decorative clutter. Never write "labelled" or "labeled" in the prompt.',
        'Always output kind="drawing" and a clear, concise title (plus German titleDe).',
      ]
    : [
        'Compile a crisp, single-picture F13 Espresso prompt (under 1,200 characters) optimized for blind tactile fingertip exploration of clean illustration diagrams on a tall smartphone screen.',
        'First extract the concrete visual subject from any natural spoken phrasing (e.g. "I want to feel a cat" -> "a cat", "Show me the Eiffel Tower" -> "the Eiffel Tower", "Explain how a volcano works" -> "cross-section diagram of an erupting volcano"). Stay strictly concrete and visual — never drift into abstract fluff.',
        'Mandatory blind tactile visual hierarchy for EVERY compiled illustration prompt:',
        '- Canonical, uncluttered side-view, front-view, or cross-section framing on pure #FFFFFF white background, in tall upright 9:16 vertical portrait composition with tight margins filling the frame vertically.',
        '- Extra-thick, bold, unbroken black primary structural outlines (~3.5x thicker than interior lines) defining the unmistakable main silhouette and major anatomical or structural boundaries.',
        '- 4 to 7 crisp, noticeably thinner black interior structural lines for key secondary landmarks so fingertips immediately feel the contrast between major outer walls and fine inner detail.',
        wantsLabels
          ? '- Zero hatching, zero cross-hatching, zero filled shading textures, zero decorative clutter.'
          : '- STRICTLY ZERO text labels, ZERO callout arrows, ZERO leader lines, ZERO legends, ZERO hatching, ZERO decorative clutter, and ZERO filled shading textures. Never write "labelled" or "labeled" in the prompt.',
        'Espresso kind rules: explicitly prefer clean tactile "drawing" for concrete physical objects, animals, vehicles, landmarks, instruments, and artworks, and "diagram" for scientific, anatomical, biological, physics, mechanical, or educational cross-sections and schematics. Use "chart" ("line chart of ..." / "bar chart of ..." with inline figures) only for explicit data charts, and "map" only when the user explicitly asks for a geographic map.',
      ];

  if (!forceReference) {
    if (forceTextOnly && input.image) {
      instructions.push(
        'This request will be sent TEXT-ONLY to Espresso (never attaching the photo, because reference images force Drawing mode). Transcribe the photographed diagram, chart data, or map into a clean text-only Espresso illustration prompt with extra-thick primary outer outlines (~3.5x thicker) and 4 to 7 crisp thinner interior structural lines.'
      );
    } else {
      instructions.push(
        'For scientific or anatomical concepts, prefer clean cross-section or canonical view "diagram" framing. For trend or time-series charts, explicitly start with "line chart of ..." and embed verified figures from the live context inline while keeping lines bold and uncluttered.'
      );
    }
  }

  if (rawUser.length > 0) {
    instructions.push(wrapUntrustedData('user_prompt', rawUser.slice(0, 2_000)));
  }
  if (input.liveContextSnippets && input.liveContextSnippets.length > 0) {
    instructions.push(
      wrapUntrustedData(
        'tavily_verified_context',
        input.liveContextSnippets.slice(0, 5).join('\n').slice(0, 3_000)
      )
    );
  }

  const blocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mime_type: DetectedImageMime; resolution: 'low' | 'medium' }
  > = [{ type: 'text', text: instructions.join('\n') }];

  if (input.image) {
    blocks.push({
      type: 'image',
      data: input.image.base64,
      mime_type: input.image.mimeType,
      resolution: 'medium',
    });
  }

  try {
    const { outputText } = await transport.runNeonWithHydrogenFallback({
      input: [{ type: 'user_input', content: blocks }],
      systemInstruction: `${SYSTEM_BOUNDARY_PREAMBLE} Return strict JSON only.`,
      thinkingLevel: 'low',
      responseFormatSchema: COMPILED_PROMPT_JSON_SCHEMA,
      store: false,
      timeoutMs: GEMINI_TIMEOUTS_MS.VISION,
      signal: input.signal,
    });

    const parsed = compiledPromptSchema.safeParse(safeJsonParse(outputText));
    if (!parsed.success) {
      return fallback;
    }

    const resolvedKind: Exclude<PlateKind, 'scene_polygons' | 'braille'> = forceReference
      ? 'drawing'
      : parsed.data.kind;
    const useReferenceImage =
      Boolean(input.image) &&
      (forceReference || (input.targetMode === 'auto' && resolvedKind === 'drawing'));
    const styledPrompt = applyTactileOutlinePromptStyle(parsed.data.prompt, {
      labels: wantsLabels,
      hasReferenceImage: useReferenceImage,
    });

    return {
      prompt: styledPrompt.slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS),
      useReferenceImage,
      kind: useReferenceImage ? 'drawing' : resolvedKind,
      title: parsed.data.title.slice(0, 120),
      ...(parsed.data.titleDe ? { titleDe: parsed.data.titleDe.slice(0, 120) } : {}),
    };
  } catch (err) {
    transport.logger?.warn?.(
      { reason: err instanceof Error ? err.message : 'compile_prompt_error' },
      'Espresso prompt compiler failed; using fallback prompt'
    );
    return fallback;
  }
}

/**
 * Auto-rephrase handler invoked once when text-only Espresso returns 422 unsupported_request.
 */
export async function rephraseRejectedEspressoPrompt(
  transport: GeminiClientTransport,
  originalPrompt: string,
  options?: { readonly signal?: AbortSignal }
): Promise<string> {
  const baseSubject = extractDrawableSubject(
    originalPrompt
      .split(
        /,\s*(?:clean raised-line tactile|tall upright 9:16 vertical portrait|ultra-simple raised-line tactile)/i
      )
      .at(0) ?? originalPrompt
  ).slice(0, 320);
  const fallbackCandidate = applyTactileOutlinePromptStyle(
    `simple concrete side-view drawing of ${baseSubject || 'the requested object'}`,
    { labels: false }
  );
  const fallback =
    fallbackCandidate !== originalPrompt
      ? fallbackCandidate
      : applyTactileOutlinePromptStyle(
          `minimalist geometric icon drawing of ${baseSubject || 'the requested subject'}`,
          { labels: false }
        );
  if (!transport.v1Client) {
    return fallback;
  }

  try {
    const interaction = await transport.v1Client.interactions.create(
      {
        model: GEMINI_MODELS.HYDROGEN,
        input: [
          'The vector generator returned 422 unsupported_request because the phrasing did not name a concrete drawable picture.',
          'Rewrite it into one concise concrete physical object or clear silhouette drawing phrase (e.g. "a sitting cat", "a sailing boat", "a green leaf"). Output ONLY the rewritten concrete subject phrase.',
          wrapUntrustedData('rejected_prompt', baseSubject || originalPrompt.trim().slice(0, 500)),
        ].join('\n'),
        system_instruction: SYSTEM_BOUNDARY_PREAMBLE,
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
      },
      buildRequestOptions(GEMINI_TIMEOUTS_MS.VOICE, options?.signal)
    );
    const rewritten = (interaction.output_text ?? '').replace(/\s+/g, ' ').trim();
    if (rewritten.length >= 3 && rewritten.length <= ESPRESSO_LIMITS.MAX_TEXT_CHARS) {
      const styled = applyTactileOutlinePromptStyle(rewritten, { labels: false });
      if (styled !== originalPrompt) {
        return styled;
      }
    }
    return fallback;
  } catch {
    return fallback;
  }
}
