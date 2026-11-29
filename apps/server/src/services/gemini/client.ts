import { GoogleGenAI } from '@google/genai';
import { GEMINI_MODELS } from '@fingertip/shared';
import {
  GEMINI_TIMEOUTS_MS,
  buildRequestOptions,
  isNeonForbiddenError,
  type GeminiLogger,
} from './shared.js';

export interface GeminiTriadServiceOptions {
  readonly apiKey?: string;
  readonly logger?: GeminiLogger;
}

export interface NeonInteractionParams {
  readonly input: Parameters<GoogleGenAI['interactions']['create']>[0]['input'];
  readonly systemInstruction: string;
  readonly thinkingLevel: 'low' | 'medium';
  readonly responseFormatSchema?: Record<string, unknown>;
  readonly previousInteractionId?: string;
  readonly store?: boolean;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface NeonInteractionResult {
  readonly outputText: string;
  readonly interactionId: string;
  readonly modelUsed: string;
}

const V1_DEFAULT_TIMEOUT_MS = 25_000;
const BETA_DEFAULT_TIMEOUT_MS = 6_000;

export class GeminiClientTransport {
  public v1Client: GoogleGenAI | null;
  public betaClient: GoogleGenAI | null;
  public readonly logger?: GeminiLogger;

  constructor(options: GeminiTriadServiceOptions = {}) {
    const key = (options.apiKey ?? process.env['GEMINI_API_KEY'] ?? '').trim();
    this.logger = options.logger;
    if (key.length > 0) {
      this.v1Client = new GoogleGenAI({
        apiKey: key,
        apiVersion: 'v1',
        httpOptions: { timeout: V1_DEFAULT_TIMEOUT_MS },
      });
      this.betaClient = new GoogleGenAI({
        apiKey: key,
        apiVersion: 'v1beta',
        httpOptions: { timeout: BETA_DEFAULT_TIMEOUT_MS },
      });
    } else {
      this.v1Client = null;
      this.betaClient = null;
    }
  }

  async runNeonWithHydrogenFallback(
    params: NeonInteractionParams
  ): Promise<NeonInteractionResult> {
    if (!this.v1Client) {
      throw new Error('Gemini client is not configured');
    }

    const buildRequest = (model: string) => ({
      model,
      input: params.input,
      system_instruction: params.systemInstruction,
      generation_config: {
        thinking_level: params.thinkingLevel,
      },
      ...(params.store !== undefined ? { store: params.store } : {}),
      ...(params.previousInteractionId
        ? { previous_interaction_id: params.previousInteractionId }
        : {}),
      ...(params.responseFormatSchema
        ? {
            response_format: {
              type: 'text' as const,
              mime_type: 'application/json' as const,
              schema: params.responseFormatSchema,
            },
          }
        : {}),
    });

    const requestOptions = buildRequestOptions(
      params.timeoutMs ?? GEMINI_TIMEOUTS_MS.VISION,
      params.signal
    );

    try {
      const interaction = await this.v1Client.interactions.create(
        buildRequest(GEMINI_MODELS.NEON),
        requestOptions
      );
      return {
        outputText: interaction.output_text ?? '',
        interactionId: interaction.id,
        modelUsed: GEMINI_MODELS.NEON,
      };
    } catch (err) {
      if (!isNeonForbiddenError(err)) {
        throw err;
      }
      this.logger?.warn?.(
        { fallbackModel: GEMINI_MODELS.HYDROGEN },
        'gemini-4-neon returned 403; falling back to gemini-4-hydrogen'
      );
      const interaction = await this.v1Client.interactions.create(
        buildRequest(GEMINI_MODELS.HYDROGEN),
        requestOptions
      );
      return {
        outputText: interaction.output_text ?? '',
        interactionId: interaction.id,
        modelUsed: GEMINI_MODELS.HYDROGEN,
      };
    }
  }
}
