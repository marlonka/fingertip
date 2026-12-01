import { z } from 'zod';
import { ESPRESSO_LIMITS, type AppLocale, type EspressoLanguage, type PlateKind } from '@fingertip/shared';
import { applyTactileOutlinePromptStyle } from '../espresso.js';
import type { GeminiClientTransport } from './client.js';
import {
  GEMINI_TIMEOUTS_MS, SYSTEM_BOUNDARY_PREAMBLE, detectEspressoKindHeuristic,
  extractDrawableSubject, safeJsonParse, wrapUntrustedData,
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

const KINDS = ['drawing', 'diagram', 'chart', 'map'] as const;
const compiledPromptSchema = z.object({
  prompt: z.string().trim().min(2).max(ESPRESSO_LIMITS.MAX_TEXT_CHARS),
  kind: z.enum(KINDS),
  title: z.string().trim().min(1).max(120),
});
const COMPILED_PROMPT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: { prompt: { type: 'string' }, kind: { type: 'string', enum: [...KINDS] }, title: { type: 'string' } },
  required: ['prompt', 'kind', 'title'],
};
const COMPILE_INSTRUCTIONS =
  'Compile a crisp English F13 Espresso single-picture prompt (under 240 chars) for blind tactile exploration on a tall vertical smartphone screen.\n' +
  'Extract the concrete visual subject in 6-24 plain words and specify upright vertical portrait orientation (top at 12 o\'clock, base at 6 o\'clock) for vertical subjects.\n' +
  'Kind rules: "drawing" for physical objects/animals/landmarks/instruments; "diagram" for scientific/anatomical cross-sections; "chart" only for explicit data charts (start with "line chart of ..." and embed verified figures); "map" only for geographic maps.';

function formatSubjectTitle(subject: string, fallback: string): string {
  const cleaned = subject.replace(/^(?:a|an|the)\s+/i, '').replace(/\s+/g, ' ').trim();
  const base = cleaned.length >= 2 ? cleaned : subject.trim();
  return base ? (base.charAt(0).toUpperCase() + base.slice(1)).slice(0, 80) : fallback;
}

export async function compileEspressoPrompt(
  transport: GeminiClientTransport,
  input: CompileEspressoPromptInput
): Promise<CompiledEspressoPrompt> {
  const rawUser = (input.userPrompt ?? '').trim();
  const subject = extractDrawableSubject(rawUser) || rawUser;
  const labels = input.labels === true;
  const kind = detectEspressoKindHeuristic(subject || 'tactile silhouette');

  const basePrompt = !subject
    ? 'minimalist anatomical silhouette'
    : kind === 'chart' && !/\b(chart|graph|plot|timeline|flowchart|matrix)\b/i.test(subject)
      ? `line chart of ${subject}`
      : kind === 'map' && !/\bmap\b/i.test(subject)
        ? `map of ${subject}`
        : subject;

  const fallback: CompiledEspressoPrompt = {
    prompt: applyTactileOutlinePromptStyle(basePrompt, { labels }),
    kind,
    title: formatSubjectTitle(subject, 'Tactile Vector Plate'),
  };
  if (!transport.v1Client) return fallback;

  const lines = [
    COMPILE_INSTRUCTIONS,
    rawUser ? wrapUntrustedData('user_prompt', rawUser.slice(0, 2_000)) : '',
    input.liveContextSnippets?.length
      ? wrapUntrustedData('tavily_verified_context', input.liveContextSnippets.slice(0, 5).join('\n').slice(0, 3_000))
      : '',
  ].filter(Boolean);

  try {
    const { outputText } = await transport.runNeon({
      input: [{ type: 'user_input', content: [{ type: 'text', text: lines.join('\n') }] }],
      systemInstruction: `${SYSTEM_BOUNDARY_PREAMBLE} Return strict JSON only.`,
      responseFormatSchema: COMPILED_PROMPT_JSON_SCHEMA,
      thinkingLevel: 'low',
      store: false,
      timeoutMs: GEMINI_TIMEOUTS_MS.VISION,
      signal: input.signal,
    });
    const parsed = compiledPromptSchema.safeParse(safeJsonParse(outputText));
    if (!parsed.success) return fallback;
    return {
      prompt: applyTactileOutlinePromptStyle(parsed.data.prompt, { labels }).slice(0, ESPRESSO_LIMITS.MAX_TEXT_CHARS),
      kind: parsed.data.kind,
      title: parsed.data.title.slice(0, 120),
    };
  } catch (err) {
    transport.logger?.warn?.({ reason: err instanceof Error ? err.message : 'compile_prompt_error' }, 'Espresso prompt compiler failed; using fallback prompt');
    return fallback;
  }
}

export async function rephraseRejectedEspressoPrompt(
  transport: GeminiClientTransport,
  originalPrompt: string,
  options?: { readonly signal?: AbortSignal }
): Promise<string> {
  const baseSubject = extractDrawableSubject(
    originalPrompt.split(/,\s*(?:clean raised-line tactile|tall upright 9:16 vertical portrait|ultra-simple raised-line tactile|crisp top-down 2D architectural)/i).at(0) ?? originalPrompt
  ).slice(0, 320);

  const candidate = applyTactileOutlinePromptStyle(`simple concrete side-view drawing of ${baseSubject || 'the requested object'}`, { labels: false });
  const fallback = candidate !== originalPrompt
    ? candidate
    : applyTactileOutlinePromptStyle(`minimalist geometric icon drawing of ${baseSubject || 'the requested subject'}`, { labels: false });
  if (!transport.v1Client) return fallback;

  try {
    const { outputText } = await transport.runNeon({
      input: [
        'The vector generator returned 422 unsupported_request because the phrasing did not name a concrete drawable picture.',
        'Rewrite it into one concise concrete English physical object or clear silhouette drawing phrase. Output ONLY the rewritten concrete subject phrase.',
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
      if (styled !== originalPrompt) return styled;
    }
    return fallback;
  } catch {
    return fallback;
  }
}
