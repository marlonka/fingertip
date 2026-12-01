import { GoogleGenAI } from '@google/genai';
import { GEMINI_MODELS } from '@fingertip/shared';
import { GEMINI_TIMEOUTS_MS, buildRequestOptions, type GeminiLogger } from './shared.js';

export interface GeminiTriadServiceOptions {
  readonly apiKey?: string;
  readonly logger?: GeminiLogger;
}

export interface NeonInteractionParams {
  readonly input: Parameters<GoogleGenAI['interactions']['create']>[0]['input'];
  readonly systemInstruction: string;
  readonly responseFormatSchema?: Record<string, unknown>;
  readonly previousInteractionId?: string;
  readonly thinkingLevel?: 'low' | 'medium';
  readonly store?: boolean;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface NeonInteractionResult {
  readonly outputText: string;
  readonly interactionId: string;
  readonly modelUsed: string;
}

export class GeminiClientTransport {
  public v1Client: GoogleGenAI | null;
  public readonly logger?: GeminiLogger;

  constructor(options: GeminiTriadServiceOptions = {}) {
    const key = (options.apiKey ?? process.env['GEMINI_API_KEY'] ?? '').trim();
    this.logger = options.logger;
    this.v1Client = key
      ? new GoogleGenAI({ apiKey: key, apiVersion: 'v1', httpOptions: { timeout: 25_000 } })
      : null;
  }

  /** Executes a `v1` Interactions API call on `gemini-4-neon` with privacy & timeout guards. */
  async runNeon(params: NeonInteractionParams): Promise<NeonInteractionResult> {
    if (!this.v1Client) throw new Error('Gemini client is not configured');

    const interaction = await this.v1Client.interactions.create(
      {
        model: GEMINI_MODELS.NEON,
        input: params.input,
        system_instruction: params.systemInstruction,
        generation_config: { thinking_level: params.thinkingLevel ?? 'medium' },
        ...(params.store !== undefined ? { store: params.store } : {}),
        ...(params.previousInteractionId ? { previous_interaction_id: params.previousInteractionId } : {}),
        ...(params.responseFormatSchema
          ? {
              response_format: {
                type: 'text' as const,
                mime_type: 'application/json' as const,
                schema: params.responseFormatSchema,
              },
            }
          : {}),
      },
      buildRequestOptions(params.timeoutMs ?? GEMINI_TIMEOUTS_MS.VISION, params.signal)
    );

    return {
      outputText: interaction.output_text ?? '',
      interactionId: interaction.id,
      modelUsed: GEMINI_MODELS.NEON,
    };
  }
}
