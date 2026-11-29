import type { GoogleGenAI } from '@google/genai';
import type { FingerQueryResponse, LivingAidSpec } from '@fingertip/shared';
import {
  GeminiClientTransport,
  type GeminiTriadServiceOptions,
} from './gemini/client.js';
import {
  compileEspressoPrompt,
  rephraseRejectedEspressoPrompt,
  type CompileEspressoPromptInput,
  type CompiledEspressoPrompt,
} from './gemini/espressoPrompt.js';
import {
  bindLivingAidSpec,
  sanitizeLivingAidFromModel,
  type BindLivingAidInput,
  type ClusterHint,
} from './gemini/livingAid.js';
import { extractDrawableSubject, inferPlateCategory } from './gemini/shared.js';
import {
  buildPolygonSceneSvg,
  extractTextForBraille,
  segmentScenePolygons,
  type BrailleExtractResult,
  type ExtractTextForBrailleInput,
  type ScenePolygonSegmentResult,
  type SegmentScenePolygonsInput,
} from './gemini/vision.js';
import { answerFingerQuery, type FingerQueryInput } from './gemini/voiceCompanion.js';

export {
  buildPolygonSceneSvg,
  extractDrawableSubject,
  inferPlateCategory,
  sanitizeLivingAidFromModel,
  type BrailleExtractResult,
  type ClusterHint,
  type CompiledEspressoPrompt,
};

export class GeminiTriadService {
  private readonly transport: GeminiClientTransport;

  constructor(options: GeminiTriadServiceOptions = {}) {
    this.transport = new GeminiClientTransport(options);
  }

  // Backwards-compatible internal accessor preserving test stubs that inject v1Client.
  protected get v1Client(): GoogleGenAI | null {
    return this.transport.v1Client;
  }

  protected set v1Client(client: GoogleGenAI | null) {
    this.transport.v1Client = client;
  }

  segmentScenePolygons(params: SegmentScenePolygonsInput): Promise<ScenePolygonSegmentResult> {
    return segmentScenePolygons(this.transport, params);
  }

  extractTextForBraille(params: ExtractTextForBrailleInput): Promise<BrailleExtractResult> {
    return extractTextForBraille(this.transport, params);
  }

  compileEspressoPrompt(input: CompileEspressoPromptInput): Promise<CompiledEspressoPrompt> {
    return compileEspressoPrompt(this.transport, input);
  }

  rephraseRejectedEspressoPrompt(
    originalPrompt: string,
    options?: { readonly signal?: AbortSignal }
  ): Promise<string> {
    return rephraseRejectedEspressoPrompt(this.transport, originalPrompt, options);
  }

  bindLivingAidSpec(input: BindLivingAidInput): Promise<LivingAidSpec> {
    return bindLivingAidSpec(this.transport, input);
  }

  answerFingerQuery(input: FingerQueryInput): Promise<FingerQueryResponse> {
    return answerFingerQuery(this.transport, input);
  }
}
