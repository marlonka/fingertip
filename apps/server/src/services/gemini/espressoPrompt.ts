import { z } from 'zod';
import {
  ESPRESSO_LIMITS,
  type AppLocale,
  type EspressoLanguage,
  type PlateKind,
} from '@fingertip/shared';
import { applyTactileOutlinePromptStyle } from '../espresso.js';
import type { GeminiClientTransport } from './client.js';
import {
  GEMINI_TIMEOUTS_MS,
  SYSTEM_BOUNDARY_PREAMBLE,
  detectEspressoKindHeuristic,
  extractDrawableSubject,
  safeJsonParse,
  wrapUntrustedData,
} from './shared.js';

export interface CompileEspressoPromptInput {
  readonly userPrompt?: string;
  readonly language: EspressoLanguage;
  readonly appLocale?: AppLocale;
  readonly labels?: boolean;
  readonly liveContextSnippets?: readonly string[];
  readonly signal?: AbortSignal;
}

export interface CompiledEspressoPrompt {
  readonly prompt: string;
  readonly kind: Exclude<PlateKind, 'braille'>;
  readonly title: string;
}

const compiledPromptSchema = z.object({
  prompt: z.string().trim().min(2).max(ESPRESSO_LIMITS.MAX_TEXT_CHARS),
  kind: z.enum(['drawing', 'diagram', 'chart', 'map']),
  title: z.string().trim().min(1).max(120),
});

const COMPILED_PROMPT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    prompt: { type: 'string' },
    kind: { type: 'string', enum: ['drawing', 'diagram', 'chart', 'map'] },
    title: { type: 'string' },
  },
  required: ['prompt', 'kind', 'title'],
};

function formatSubjectTitle(subject: string, fallbackTitle: string): string {
  const cleaned = subject
    .replace(/^(?:a|an|the)\s+/i, '')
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
 * Surgical F13 Espresso prompt compiler (`gemini-4-neon`, `thinking_level: 'low'`, `store: false`)
 * for raised-line tactile educational illustrations, diagrams, charts, and geographic maps.
 */
export async function compileEspressoPrompt(
  transport: GeminiClientTransport,
  input: CompileEspressoPromptInput
): Promise<CompiledEspressoPrompt> {
  const rawUser = (input.userPrompt ?? '').trim();
  const cleanSubject = extractDrawableSubject(rawUser);
  const wantsLabels = input.labels === true;
  const fallbackKind: Exclude<PlateKind, 'braille'> = detectEspressoKindHeuristic(
    cleanSubject || rawUser || 'tactile silhouette'
  );

  const fallbackPromptText = (() => {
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

  const fallback: CompiledEspressoPrompt = {
    prompt: fallbackPromptText,
    kind: fallbackKind,
    title: formatSubjectTitle(cleanSubject || rawUser, 'Tactile Vector Plate'),
  };

  if (!transport.v1Client) {
    return fallback;
  }

  const instructions: string[] = [
    'Compile a crisp, concise English F13 Espresso single-picture prompt (under 240 characters) for blind tactile fingertip exploration on a tall vertical smartphone screen.',
    'Extract the concrete visual subject in 6 to 24 plain words (e.g. "SpaceX Starship rocket standing vertically upright nose pointing straight up", "the Eiffel Tower standing tall upright", "cross-section diagram of an erupting volcano", "the human heart cross-section").',
    'Always specify upright vertical portrait orientation (top or nose pointing straight up to 12 o\'clock, base at 6 o\'clock) for rockets, towers, buildings, anatomy, plants, and vertical subjects so the drawing fills a tall 9:16 phone screen vertically rather than lying sideways.',
    'Espresso kind rules: prefer "drawing" for physical objects, rockets, vehicles, animals, landmarks, and instruments; "diagram" for scientific, anatomical, biological, physics, or educational cross-sections; "chart" only for explicit data charts; "map" only for geographic maps.',
    'For scientific or anatomical concepts, prefer clean cross-section or canonical view "diagram" framing. For trend or time-series charts, explicitly start with "line chart of ..." and embed verified figures from the live context inline while keeping lines bold and uncluttered.',
  ];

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

  try {
    const { outputText } = await transport.runNeon({
      input: [{ type: 'user_input', content: [{ type: 'text', text: instructions.join('\n') }] }],
      systemInstruction: `${SYSTEM_BOUNDARY_PREAMBLE} Return strict JSON only.`,
      responseFormatSchema: COMPILED_PROMPT_JSON_SCHEMA,
      thinkingLevel: 'low',
      store: false,
      timeoutMs: GEMINI_TIMEOUTS_MS.VISION,
      signal: input.signal,
    });

    const parsed = compiledPromptSchema.safeParse(safeJsonParse(outputText));
    if (!parsed.success) {
      return fallback;
    }

    const styledPrompt = applyTactileOutlinePromptStyle(parsed.data.prompt, {
      labels: wantsLabels,
    });

    return {
      prompt: styledPrompt.slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS),
      kind: parsed.data.kind,
      title: parsed.data.title.slice(0, 120),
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
 * Strictly uses `gemini-4-neon` (`thinking_level: 'medium'`, `store: false`).
 */
export async function rephraseRejectedEspressoPrompt(
  transport: GeminiClientTransport,
  originalPrompt: string,
  options?: { readonly signal?: AbortSignal }
): Promise<string> {
  const baseSubject = extractDrawableSubject(
    originalPrompt
      .split(
        /,\s*(?:clean raised-line tactile|tall upright 9:16 vertical portrait|ultra-simple raised-line tactile|crisp top-down 2D architectural)/i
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
    const { outputText } = await transport.runNeon({
      input: [
        'The vector generator returned 422 unsupported_request because the phrasing did not name a concrete drawable picture.',
        'Rewrite it into one concise concrete English physical object or clear silhouette drawing phrase (e.g. "a sitting cat", "a sailing boat", "a green leaf"). Output ONLY the rewritten concrete subject phrase.',
        wrapUntrustedData('rejected_prompt', baseSubject || originalPrompt.trim().slice(0, 500)),
      ].join('\n'),
      systemInstruction: SYSTEM_BOUNDARY_PREAMBLE,
      store: false,
      timeoutMs: GEMINI_TIMEOUTS_MS.VOICE,
      signal: options?.signal,
    });
    const rewritten = outputText.replace(/\s+/g, ' ').trim();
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
