import type { Decisions } from '@google/genai';
import type { DecisionGateResult } from '@fingertip/shared';
import { describe, expect, it } from 'vitest';
import { resolveDecisionGateAnswers } from '../src/services/gemini.js';

const TEXT_FALLBACK: DecisionGateResult = {
  lane: 'lane_3b_text_espresso',
  needsTactileSvg: true,
  espressoKind: 'diagram',
  needsLiveWebContext: false,
  userLanguage: 'en',
};

const IMAGE_FALLBACK: DecisionGateResult = {
  lane: 'lane_3a_ref_drawing',
  needsTactileSvg: true,
  espressoKind: 'drawing',
  needsLiveWebContext: false,
  userLanguage: 'en',
  frameQuality: 'good',
};

describe('resolveDecisionGateAnswers (Decisions API confidence & safety escalation)', () => {
  it('fails safe to lane_2_polygons when atomic has_spatial_hazard exceeds 0.50 even if choice picks visual_object_or_art', () => {
    const answers: Record<string, Decisions.Answer> = {
      utility_category: {
        type: 'choice',
        choice: 'visual_object_or_art',
        confidence: 0.88,
        probabilities: { visual_object_or_art: 0.88, spatial_hazard_scene: 0.1, other: 0.02 },
      },
      has_spatial_hazard: { type: 'noul', noul: 0.62, confidence: 0.62 },
      needs_tactile_svg: { type: 'noul', noul: 0.91, confidence: 0.91 },
      espresso_kind: {
        type: 'choice',
        choice: 'drawing',
        confidence: 0.9,
        probabilities: { drawing: 0.9, other: 0.1 },
      },
    };

    const resolved = resolveDecisionGateAnswers({
      answers,
      hasImage: true,
      fallback: IMAGE_FALLBACK,
    });

    expect(resolved.result.lane).toBe('lane_2_polygons');
    expect(resolved.result.espressoKind).toBe('none');
    expect(resolved.escalated).toBe(true);
  });

  it('escalates low-confidence or catch-all "other" camera choices to 1:1 lane_2_polygons instead of redrawing', () => {
    const cases: ReadonlyArray<Record<string, Decisions.Answer>> = [
      {
        utility_category: {
          type: 'choice',
          choice: 'visual_object_or_art',
          confidence: 0.58,
          probabilities: { visual_object_or_art: 0.58, spatial_hazard_scene: 0.22, other: 0.2 },
        },
        has_spatial_hazard: { type: 'noul', noul: 0.2, confidence: 0.8 },
        needs_tactile_svg: { type: 'noul', noul: 0.85, confidence: 0.85 },
      },
      {
        utility_category: {
          type: 'choice',
          choice: 'other',
          confidence: 0.92,
          probabilities: { other: 0.92, visual_object_or_art: 0.08 },
        },
        has_spatial_hazard: { type: 'noul', noul: 0.1, confidence: 0.9 },
        needs_tactile_svg: { type: 'noul', noul: 0.8, confidence: 0.8 },
      },
      {
        utility_category: {
          type: 'choice',
          choice: 'visual_object_or_art',
          confidence: 0.68,
          probabilities: { visual_object_or_art: 0.68, spatial_hazard_scene: 0.32 },
        },
        has_spatial_hazard: { type: 'noul', noul: 0.3, confidence: 0.7 },
        needs_tactile_svg: { type: 'noul', noul: 0.8, confidence: 0.8 },
      },
    ];

    for (const answers of cases) {
      const resolved = resolveDecisionGateAnswers({
        answers,
        hasImage: true,
        fallback: IMAGE_FALLBACK,
      });
      expect(resolved.result.lane).toBe('lane_2_polygons');
      expect(resolved.escalated).toBe(true);
    }
  });

  it('does not drop into voice-only or lock a low-confidence espresso_kind when text utility_category is uncertain or "other"', () => {
    const answers: Record<string, Decisions.Answer> = {
      utility_category: {
        type: 'choice',
        choice: 'pure_text_or_held_object',
        confidence: 0.55,
        probabilities: { pure_text_or_held_object: 0.55, textbook_diagram_chart_map: 0.45 },
      },
      needs_tactile_svg: { type: 'noul', noul: 0.52, confidence: 0.52 },
      espresso_kind: {
        type: 'choice',
        choice: 'other',
        confidence: 0.81,
        probabilities: { other: 0.81, chart: 0.19 },
      },
      user_language: {
        type: 'choice',
        choice: 'de',
        confidence: 0.51,
        probabilities: { de: 0.51, en: 0.49 },
      },
    };

    const resolved = resolveDecisionGateAnswers({
      answers,
      hasImage: false,
      fallback: TEXT_FALLBACK,
    });

    expect(resolved.result.lane).toBe('lane_3b_text_espresso');
    expect(resolved.result.espressoKind).toBe('diagram');
    expect(resolved.result.userLanguage).toBe('en');
    expect(resolved.escalated).toBe(true);
  });

  it('suppresses false-positive camera coaching tips when frame_quality is "other" or low confidence', () => {
    const answers: Record<string, Decisions.Answer> = {
      utility_category: {
        type: 'choice',
        choice: 'visual_object_or_art',
        confidence: 0.94,
        probabilities: { visual_object_or_art: 0.94, other: 0.06 },
      },
      has_spatial_hazard: { type: 'noul', noul: 0.05, confidence: 0.95 },
      needs_tactile_svg: { type: 'noul', noul: 0.95, confidence: 0.95 },
      espresso_kind: {
        type: 'choice',
        choice: 'drawing',
        confidence: 0.92,
        probabilities: { drawing: 0.92, other: 0.08 },
      },
      frame_quality: {
        type: 'choice',
        choice: 'blurry',
        confidence: 0.52,
        probabilities: { blurry: 0.52, good: 0.48 },
      },
    };

    const resolved = resolveDecisionGateAnswers({
      answers,
      hasImage: true,
      fallback: IMAGE_FALLBACK,
    });

    expect(resolved.result.lane).toBe('lane_3a_ref_drawing');
    expect(resolved.result.frameQuality).toBe('good');
    expect(resolved.result.coachingTip).toBeUndefined();
    expect(resolved.escalated).toBe(false);
  });
});
