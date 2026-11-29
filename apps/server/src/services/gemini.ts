import type { GoogleGenAI } from '@google/genai';
import type {
  DecisionGateResult,
  FingerQueryResponse,
  LivingAidSpec,
} from '@fingertip/shared';
import {
  GeminiClientTransport,
  type GeminiTriadServiceOptions,
} from './gemini/client.js';
import {
  evaluateDecisionGate,
  extractDrawableSubject,
  inferPlateCategory,
  isExplicitTactileFeelIntent,
  resolveDecisionGateAnswers,
  type DecisionGateInput,
} from './gemini/decisionGate.js';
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
import {
  planPrewalkMap,
  type PrewalkMapPlanInput,
  type PrewalkMapPlanResult,
} from './gemini/maps.js';
import {
  buildPolygonSceneSvg,
  extractTextForBraille,
  segmentScenePolygons,
  type BrailleExtractResult,
  type ExtractTextForBrailleInput,
  type ScenePolygonSegmentResult,
  type SegmentScenePolygonsInput,
} from './gemini/vision.js';
import {
  answerFingerQuery,
  answerVoiceDirect,
  converseVoiceTurn,
  type AnswerVoiceDirectInput,
  type FingerQueryInput,
  type VoiceConverseAction,
  type VoiceConverseInput,
  type VoiceConverseResult,
  type VoiceDirectAnswerResult,
} from './gemini/voiceCompanion.js';

export {
  buildPolygonSceneSvg,
  extractDrawableSubject,
  inferPlateCategory,
  isExplicitTactileFeelIntent,
  resolveDecisionGateAnswers,
  sanitizeLivingAidFromModel,
  type BrailleExtractResult,
  type ClusterHint,
  type CompiledEspressoPrompt,
  type VoiceConverseAction,
};

export class GeminiTriadService {
  private readonly transport: GeminiClientTransport;

  constructor(options: GeminiTriadServiceOptions = {}) {
    this.transport = new GeminiClientTransport(options);
  }

  // Backwards-compatible internal accessors preserving test stubs that inject v1Client/betaClient.
  protected get v1Client(): GoogleGenAI | null {
    return this.transport.v1Client;
  }

  protected set v1Client(client: GoogleGenAI | null) {
    this.transport.v1Client = client;
  }

  protected get betaClient(): GoogleGenAI | null {
    return this.transport.betaClient;
  }

  protected set betaClient(client: GoogleGenAI | null) {
    this.transport.betaClient = client;
  }

  evaluateDecisionGate(input: DecisionGateInput): Promise<DecisionGateResult> {
    return evaluateDecisionGate(this.transport, input);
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

  answerVoiceDirect(params: AnswerVoiceDirectInput): Promise<VoiceDirectAnswerResult> {
    return answerVoiceDirect(this.transport, params);
  }

  answerFingerQuery(input: FingerQueryInput): Promise<FingerQueryResponse> {
    return answerFingerQuery(this.transport, input);
  }

  planPrewalkMap(input: PrewalkMapPlanInput): Promise<PrewalkMapPlanResult> {
    return planPrewalkMap(this.transport, input);
  }

  converseVoiceTurn(input: VoiceConverseInput): Promise<VoiceConverseResult> {
    return converseVoiceTurn(this.transport, input);
  }
}
