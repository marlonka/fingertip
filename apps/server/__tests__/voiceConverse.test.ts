import { ESPRESSO_LIMITS } from '@fingertip/shared';
import { describe, expect, it } from 'vitest';
import { sanitizeSvg } from '../src/security/svgSanitizer.js';
import { applyTactileOutlinePromptStyle } from '../src/services/espresso.js';
import { GeminiTriadService } from '../src/services/gemini.js';

interface ParsedSummaryCluster {
  readonly id: string;
  readonly tag?: string;
  readonly b: readonly number[];
  readonly sw?: number;
  readonly closed?: boolean;
  readonly outerHint?: boolean;
  readonly clockPos?: string;
}

interface ParsedClusterSummary {
  readonly elementCount: number;
  readonly clusters: readonly ParsedSummaryCluster[];
}

describe('tactile illustration prompt styling, enriched SVG clusters, and voice companion routing', () => {
  it('enriches SVG clusterSummaryJson with outerHint, stroke-width hierarchy, closed state, and clockPos under 14.8 KB', () => {
    const tactileDiagramSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 640">',
      '  <rect id="canvas_bg" x="0" y="0" width="360" height="640" fill="#FFFFFF"/>',
      '  <g id="illustration_root">',
      '    <path id="heart_outer" fill="none" stroke="#000000" stroke-width="10" d="M 60 120 L 300 120 L 300 540 L 60 540 Z"/>',
      '    <path id="upper_arch" fill="none" stroke="#000000" stroke-width="2.5" d="M 140 60 L 220 110"/>',
      '    <path id="left_chamber" fill="none" stroke="#000000" stroke-width="2.5" d="M 80 260 L 140 260 L 140 360 L 80 360 Z"/>',
      '    <path id="lower_right_valve" fill="none" stroke="#000000" stroke-width="2.5" d="M 250 470 L 290 520"/>',
      '  </g>',
      '</svg>',
    ].join('\n');

    const sanitized = sanitizeSvg(tactileDiagramSvg, { diagramId: 'diag01' });
    expect(Buffer.byteLength(sanitized.clusterSummaryJson, 'utf8')).toBeLessThanOrEqual(14_800);

    const parsed = JSON.parse(sanitized.clusterSummaryJson) as ParsedClusterSummary;
    const byId = new Map(parsed.clusters.map((c) => [c.id, c]));

    // Child paths with distinct IDs inside a wrapper <g> stay distinct clusters for 1:1 region binding
    const outer = byId.get('ft_diag01_heart_outer');
    expect(outer).toBeDefined();
    expect(outer?.outerHint).toBe(true);
    expect(outer?.closed).toBe(true);
    expect(outer?.sw).toBe(10);
    expect(outer?.clockPos).toBe('center');

    // Full-canvas white backdrop rect must NOT steal outerHint
    const bg = byId.get('ft_diag01_canvas_bg');
    expect(bg?.outerHint).toBe(false);

    // Thinner interior structural lines carry accurate stroke-width, closed state, and clockPos
    const upperArch = byId.get('ft_diag01_upper_arch');
    expect(upperArch?.outerHint).toBe(false);
    expect(upperArch?.closed).toBe(false);
    expect(upperArch?.sw).toBe(2.5);
    expect(upperArch?.clockPos).toBe('top');

    const leftChamber = byId.get('ft_diag01_left_chamber');
    expect(leftChamber?.outerHint).toBe(false);
    expect(leftChamber?.closed).toBe(true);
    expect(leftChamber?.clockPos).toBe('left');

    const lowerRight = byId.get('ft_diag01_lower_right_valve');
    expect(lowerRight?.outerHint).toBe(false);
    expect(lowerRight?.clockPos).toBe('lower-right');

    // Dense 2,000-element stress test remains strictly within 14,800-byte summary cap
    const denseShapes = Array.from(
      { length: 2_000 },
      (_, i) =>
        `<rect id="cell_${String(i)}" x="${String((i * 19) % 970)}" y="${String((i * 29) % 970)}" width="14" height="14" stroke="#000000" stroke-width="2" fill="none"/>`
    ).join('');
    const dense = sanitizeSvg(`<svg viewBox="0 0 1000 1000">${denseShapes}</svg>`, {
      diagramId: 'dense1',
    });
    expect(Buffer.byteLength(dense.clusterSummaryJson, 'utf8')).toBeLessThanOrEqual(14_800);
  });

  it('styles Espresso prompts with extra-thick primary contours vs thin interior lines, zero labels by default, and respects max char limit', () => {
    const unlabeled = applyTactileOutlinePromptStyle('labelled cross-section of a volcano');
    expect(unlabeled).toContain('9:16 vertical portrait');
    expect(unlabeled).toContain('thick black outer outline contour');
    expect(unlabeled).toContain('3.5x thicker than interior lines');
    expect(unlabeled).toContain('4 to 7 crisp noticeably thinner black interior structural lines');
    expect(unlabeled).toContain('#FFFFFF');
    expect(unlabeled).toContain('strictly zero text labels');
    expect(unlabeled.toLowerCase()).not.toContain('labelled');

    // Idempotent when already styled
    expect(applyTactileOutlinePromptStyle(unlabeled)).toBe(unlabeled);

    // Explicit labels: true keeps thick-vs-thin hierarchy without injecting zero-label ban
    const labeled = applyTactileOutlinePromptStyle('labelled plant cell diagram', { labels: true });
    expect(labeled).toContain('3.5x thicker than interior lines');
    expect(labeled).toContain('labelled plant cell diagram');
    expect(labeled).not.toContain('strictly zero text labels');

    // Never exceeds Espresso 8,000-char limit even on oversized input
    const oversized = applyTactileOutlinePromptStyle('a'.repeat(ESPRESSO_LIMITS.MAX_TEXT_CHARS + 500));
    expect(oversized.length).toBeLessThanOrEqual(ESPRESSO_LIMITS.MAX_TEXT_CHARS);
  });

  it('binds spatially labeled fallback regions and clock-referenced overviews directly from enriched clusterSummaryJson', async () => {
    const idlessEspressoSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 640">',
      '  <rect x="0" y="0" width="360" height="640" fill="#FFFFFF"/>',
      '  <path fill="none" stroke="#000000" stroke-width="11" d="M 50 90 L 310 90 L 310 560 L 50 560 Z"/>',
      '  <path fill="none" stroke="#000000" stroke-width="2.5" d="M 160 110 L 200 180"/>',
      '  <path fill="none" stroke="#000000" stroke-width="2.5" d="M 240 420 L 295 490"/>',
      '</svg>',
    ].join('\n');

    const sanitized = sanitizeSvg(idlessEspressoSvg, { diagramId: 'volc01' });
    const gemini = new GeminiTriadService({ apiKey: '' });
    const spec = await gemini.bindLivingAidSpec({
      title: 'Volcano Cross-Section',
      prompt: 'cross-section diagram of a volcano',
      kind: 'diagram',
      appLocale: 'en',
      viewBox: sanitized.viewBox,
      clusterSummaryJson: sanitized.clusterSummaryJson,
    });

    expect(spec.regions.length).toBeGreaterThanOrEqual(3);
    expect(spec.regions.some((r) => r.role === 'contour')).toBe(true);
    for (const region of spec.regions) {
      expect(region.clockBearing).toBeTruthy();
      expect(region.neighborHint).toBeTruthy();
      expect(region.label).not.toMatch(/^Region \d+$/);
      expect(region.description).not.toContain('!');
      expect(region.descriptionDe).toBeTruthy();
      expect(region.descriptionDe).not.toContain('!');
      // Coordinates projected back into true 360x640 viewBox space
      expect(region.bbox.maxX).toBeLessThanOrEqual(360);
      expect(region.bbox.maxY).toBeLessThanOrEqual(640);
    }
    expect(spec.overviewSummary).not.toContain('!');
    expect(spec.overviewSummaryDe).not.toContain('!');
    expect(spec.overviewSummary.toLowerCase()).toContain('outer contour');
  });

  it('distinguishes room side-talk, illustration explanations, UI meta-talk, and concrete draw intents in converseVoiceTurn fallback', async () => {
    const gemini = new GeminiTriadService({ apiKey: '' });
    const plateContext = {
      language: 'en' as const,
      plateTitle: 'Human Heart Cross-Section',
      plateSummary:
        'Upright human heart enclosed by a thick outer outline, with the aortic arch curving at 12 o\'clock and ventricles filling the lower half.',
      regions: [
        {
          id: 'aorta_arch',
          label: 'Aortic Arch',
          clockBearing: "12 o'clock",
          description: 'Curved main artery crowning the top of the heart and carrying oxygen-rich blood outward.',
        },
        {
          id: 'left_ventricle',
          label: 'Left Ventricle',
          clockBearing: "5 o'clock",
          description: 'Thick-walled lower right pumping chamber pushing blood up into the aorta.',
        },
      ],
    };

    // 1. Room side-talk & ambient fragments -> ignore_ambient, never draw
    for (const ambient of [
      'Wait Florian, pass me the cable',
      'Hold on guys, one second',
      'Testing one two, mic check',
      'um',
    ]) {
      const res = await gemini.converseVoiceTurn({ ...plateContext, transcript: ambient });
      expect(res.action).toBe('ignore_ambient');
      expect(res.drawPrompt).toBeUndefined();
      expect(res.spokenReply).not.toContain('!');
    }

    // 2. Illustration explanation ("Explain what this looks like") -> rich spatial chat + highlightRegionIds
    const explainAll = await gemini.converseVoiceTurn({
      ...plateContext,
      transcript: 'Explain what this illustration looks like and its parts',
    });
    expect(explainAll.action).toBe('chat');
    expect(explainAll.drawPrompt).toBeUndefined();
    expect(explainAll.highlightRegionIds).toEqual(['aorta_arch', 'left_ventricle']);
    expect(explainAll.spokenReply).toContain("12 o'clock");
    expect(explainAll.spokenReply).not.toContain('!');

    // 3. Finger-anchored question -> explains active region + guides to neighbor by clock direction
    const underFinger = await gemini.converseVoiceTurn({
      ...plateContext,
      activeRegionId: 'left_ventricle',
      transcript: 'What am I feeling right here?',
    });
    expect(underFinger.action).toBe('chat');
    expect(underFinger.highlightRegionIds).toEqual(['left_ventricle']);
    expect(underFinger.spokenReply).toContain('Left Ventricle');
    expect(underFinger.spokenReply).toContain("12 o'clock");

    // 4. Named part lookup without activeRegionId -> highlights exact named region
    const whereAorta = await gemini.converseVoiceTurn({
      ...plateContext,
      transcript: 'Where is the aortic arch?',
    });
    expect(whereAorta.action).toBe('chat');
    expect(whereAorta.highlightRegionIds).toEqual(['aorta_arch']);
    expect(whereAorta.spokenReply).toContain("12 o'clock");

    // 5. UI meta-talk with draw-like verb ("Create a cleaner UI button") -> stays chat, never draws
    const uiTalk = await gemini.converseVoiceTurn({
      ...plateContext,
      transcript: 'Create a cleaner UI button layout',
    });
    expect(uiTalk.action).toBe('chat');
    expect(uiTalk.drawPrompt).toBeUndefined();

    // 6. Concrete visual illustration draw request -> action: 'draw' with clean subject
    const concreteDraw = await gemini.converseVoiceTurn({
      ...plateContext,
      transcript: 'Can you draw a cross-section of a volcano please?',
    });
    expect(concreteDraw.action).toBe('draw');
    expect(concreteDraw.drawSubject?.toLowerCase()).toContain('volcano');
    expect(concreteDraw.drawPrompt?.toLowerCase()).toContain('volcano');
  });
});
