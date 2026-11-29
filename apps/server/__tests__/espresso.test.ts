import { describe, expect, it } from 'vitest';
import { ESPRESSO_LIMITS, type LivingAidSpec } from '@fingertip/shared';
import { SafeHttpClient } from '../src/lib/httpClient.js';
import {
  EspressoService,
  TACTILE_FLOORPLAN_DIRECTIVE,
  applyTactileOutlinePromptStyle,
} from '../src/services/espresso.js';
import {
  GeminiTriadService,
  extractDrawableSubject,
  sanitizeLivingAidFromModel,
} from '../src/services/gemini.js';

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(VALID_PNG_BYTES).toString('base64')}`;
const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect id="wall" x="10" y="10" width="180" height="180" fill="none" stroke="#000000" stroke-width="6"/></svg>';

describe('Espresso prompt styling, floorplan directive, and wire contracts', () => {
  it('applies default educational silhouette styling, enforces zero-label floorplan styling, and respects max char limit', () => {
    const unlabeled = applyTactileOutlinePromptStyle('labelled cross-section of a volcano');
    expect(unlabeled).toContain('9:16 vertical portrait');
    expect(unlabeled).toContain('3.5x thicker than interior lines');
    expect(unlabeled).toContain('4 to 7 crisp noticeably thinner black interior structural lines');
    expect(unlabeled).toContain('strictly zero text labels');
    expect(unlabeled.toLowerCase()).not.toContain('labelled');
    expect(applyTactileOutlinePromptStyle(unlabeled)).toBe(unlabeled);

    // Floorplan mode enforces architectural raised-line perimeter + strictly zero text/legend boxes even if labels: true is passed
    const floorplan = applyTactileOutlinePromptStyle('labeled campus level 2 map', {
      labels: true,
      hasReferenceImage: true,
      styleMode: 'floorplan',
    });
    expect(floorplan).toContain(TACTILE_FLOORPLAN_DIRECTIVE);
    expect(floorplan).toContain('exterior building perimeter walls');
    expect(floorplan).toContain('zero legend text boxes');
    expect(floorplan).toContain('zero room numbers');
    expect(floorplan.toLowerCase()).not.toContain('labeled');
    expect(
      applyTactileOutlinePromptStyle(floorplan, { hasReferenceImage: true, styleMode: 'floorplan' })
    ).toBe(floorplan);

    // Empty prompt with styleMode='floorplan' still emits the architectural directive
    expect(applyTactileOutlinePromptStyle('   ', { styleMode: 'floorplan' })).toBe(
      TACTILE_FLOORPLAN_DIRECTIVE
    );

    // Oversized input stays within Espresso 8,000-char hard limit
    const oversized = applyTactileOutlinePromptStyle('a'.repeat(ESPRESSO_LIMITS.MAX_TEXT_CHARS + 500));
    expect(oversized.length).toBeLessThanOrEqual(ESPRESSO_LIMITS.MAX_TEXT_CHARS);
  });

  it('sends floorplan directive with labels=false on wire and keeps default vs floorplan single-flight digests distinct', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchStub: typeof fetch = async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          model: 'espresso',
          choices: [{ message: { content: SAMPLE_SVG } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const espressoSvc = new EspressoService({
      baseUrl: 'https://espresso.example/v1',
      apiKey: 'test-key',
      httpClient: new SafeHttpClient({
        allowedHosts: ['espresso.example'],
        fetchImpl: fetchStub,
      }),
    });

    await Promise.all([
      espressoSvc.generate({
        prompt: 'main hall layout',
        labels: true,
        styleMode: 'floorplan',
        referenceImage: { bytes: VALID_PNG_BYTES, mimeType: 'image/png' },
      }),
      espressoSvc.generate({
        prompt: 'main hall layout',
        labels: false,
        styleMode: 'default',
        referenceImage: { bytes: VALID_PNG_BYTES, mimeType: 'image/png' },
      }),
    ]);

    expect(capturedBodies).toHaveLength(2);
    const floorplanBody = capturedBodies.find((b) => {
      const msg = (
        b['messages'] as Array<{ content: Array<{ type: string; text?: string; image_url?: { url: string } }> }>
      ).at(0);
      return msg?.content.at(0)?.text?.includes('exterior building perimeter walls');
    });
    expect(floorplanBody).toBeDefined();
    expect(floorplanBody?.['labels']).toBe(false);
    const fpContent = (
      floorplanBody?.['messages'] as Array<{
        content: Array<{ type: string; text?: string; image_url?: { url: string } }>;
      }>
    ).at(0)?.content;
    expect(fpContent?.at(1)).toEqual({
      type: 'image_url',
      image_url: { url: VALID_PNG_DATA_URL },
    });
  });

  it('strips natural English spoken wrappers into clean visual subjects in compileEspressoPrompt', async () => {
    const gemini = new GeminiTriadService({ apiKey: '' });
    const cases = [
      ['I want to feel a cat', 'a cat', 'Cat', 'drawing'],
      ['Show me the Eiffel Tower', 'the Eiffel Tower', 'Eiffel Tower', 'drawing'],
      ['Draw a sailing boat', 'a sailing boat', 'Sailing boat', 'drawing'],
    ] as const;

    for (const [spoken, expectedSubject, expectedTitle, expectedKind] of cases) {
      expect(extractDrawableSubject(spoken)).toBe(expectedSubject);
      const compiled = await gemini.compileEspressoPrompt({
        userPrompt: spoken,
        targetMode: 'auto',
        language: 'en',
        appLocale: 'en',
      });
      expect(compiled.kind).toBe(expectedKind);
      expect(compiled.title).toBe(expectedTitle);
      expect(compiled.prompt).toContain('strictly zero text labels');
    }
  });
});

describe('sanitizeLivingAidFromModel ([0..1000] -> SVG viewBox projection)', () => {
  const HEART_FALLBACK: LivingAidSpec = {
    mode: 'cardiac',
    baseBpm: 72,
    sprintBpm: 150,
    flowPaths: [
      {
        id: 'fallback_flow',
        regionId: 'aorta',
        d: 'M -29 71 C -10 -61 41 -187 80 -242',
        baseBpm: 72,
        directionLabel: 'Fallback flow in viewBox space',
      },
    ],
    strings: [],
    chartLut: [],
    comparisonMarkers: [],
    regions: [
      {
        id: 'fallback_region',
        label: 'Heart',
        description: 'Fallback region.',
        role: 'region',
        material: 'organic',
        bbox: { minX: -317, minY: -338, maxX: 323, maxY: 264 },
        centroid: { x: 3, y: -37 },
        pathIds: ['fallback_region'],
      },
    ],
    overviewSummary: 'Human heart cross-section.',
  };

  it('projects [0..1000] normalized regions, flowPaths, and strings into negative/offset viewBoxes without double-projecting viewBox fallbacks', () => {
    const heartVb = { x: -317, y: -338, width: 640, height: 602 };
    const modelHeart = sanitizeLivingAidFromModel(
      {
        mode: 'cardiac',
        overviewSummary: 'Human heart cross-section.',
        regions: [
          {
            id: 'aorta',
            label: 'Aorta',
            description: 'Main arterial arch.',
            role: 'path',
            material: 'organic',
            bbox: { minX: 416, minY: 37, maxX: 677, maxY: 388 },
            centroid: { x: 546, y: 150 },
            pathIds: ['p1'],
          },
        ],
        flowPaths: [],
      },
      HEART_FALLBACK,
      heartVb
    );

    const aorta = modelHeart.regions.at(0);
    expect(aorta?.bbox.minX).toBeCloseTo(-50.76, 1);
    expect(aorta?.bbox.minY).toBeCloseTo(-315.73, 1);
    expect(aorta?.bbox.maxX).toBeCloseTo(116.28, 1);
    expect(aorta?.centroid.x).toBeCloseTo(32.44, 1);
    expect(aorta?.centroid.y).toBeCloseTo(-247.7, 1);
    expect(modelHeart.flowPaths.at(0)?.d).toBe('M -29 71 C -10 -61 41 -187 80 -242');

    // Already viewBox-space negative coordinates remain untouched
    const alreadyViewBox = sanitizeLivingAidFromModel(
      {
        mode: 'cardiac',
        overviewSummary: 'Human heart cross-section.',
        regions: [
          {
            id: 'aorta',
            label: 'Aorta',
            description: 'Main arterial arch.',
            role: 'path',
            material: 'organic',
            bbox: { minX: -50, minY: -315, maxX: 116, maxY: -104 },
            centroid: { x: 32, y: -248 },
            pathIds: ['p1'],
          },
        ],
      },
      HEART_FALLBACK,
      heartVb
    );
    expect(alreadyViewBox.regions.at(0)?.bbox).toEqual({
      minX: -50,
      minY: -315,
      maxX: 116,
      maxY: -104,
    });
  });
});
