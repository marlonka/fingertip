import { describe, expect, it } from 'vitest';
import {
  ESPRESSO_LIMITS,
  GEMINI_MODELS,
  appLocaleSchema,
  audienceClientMessageSchema,
  brailleDocumentSchema,
  captureIdSchema,
  detectImageMagicBytes,
  exploreRequestSchema,
  flowPathSpecSchema,
  httpsUrlSchema,
  imageBase64InputSchema,
  isValidOpenCubicFlowPath,
  lensAnalyzeRequestSchema,
  lensUpgradeRequestSchema,
  liveTokenRequestSchema,
  livingAidSpecSchema,
  plateIdSchema,
  plateSlugSchema,
  publishArtifactRequestSchema,
  stageHostMessageSchema,
} from '../src/index.js';

function makeValidPngBytes(extraPayloadBytes = 8): Uint8Array {
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];
  const bytes = new Uint8Array(header.length + extraPayloadBytes);
  bytes.set(header, 0);
  return bytes;
}

function makeValidJpegBytes(): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
}

function makeValidWebpBytes(): Uint8Array {
  // "RIFF" + 4-byte size + "WEBP" + "VP8 "
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  ]);
}

describe('shared security schemas & validators', () => {
  describe('identifier path-traversal and null-byte rejection', () => {
    const adversarialIdentifiers: ReadonlyArray<readonly [string, string]> = [
      ['dot-dot traversal', '../etc/passwd'],
      ['nested traversal', 'plates/../../secret'],
      ['percent-encoded traversal', '%2e%2e%2fsecret'],
      ['percent-encoded dots', 'heart-%2e%2e'],
      ['embedded null byte', 'human-heart\0.png'],
      ['forward slash', 'human/heart'],
      ['backslash', 'human\\heart'],
      ['SQL quote injection', "heart' OR 1=1--"],
    ];

    it.each(adversarialIdentifiers)(
      'rejects %s across plateSlugSchema, plateIdSchema, and captureIdSchema',
      (_label, badInput) => {
        expect(plateSlugSchema.safeParse(badInput).success).toBe(false);
        expect(plateIdSchema.safeParse(badInput).success).toBe(false);
        expect(captureIdSchema.safeParse(badInput).success).toBe(false);
      }
    );

    it('accepts canonical identifiers and rejects malformed slug casing/bounds', () => {
      expect(plateSlugSchema.safeParse('human-heart').success).toBe(true);
      expect(plateSlugSchema.safeParse('Human-Heart').success).toBe(false);
      expect(plateSlugSchema.safeParse('-leading-dash').success).toBe(false);
      expect(plateSlugSchema.safeParse('ab').success).toBe(false);

      expect(plateIdSchema.safeParse('pl_0123456789abcdef').success).toBe(true);
      expect(plateIdSchema.safeParse('x'.repeat(81)).success).toBe(false);

      expect(captureIdSchema.safeParse('cap_AbCdEf0123456789').success).toBe(true);
      expect(captureIdSchema.safeParse('cap_123').success).toBe(false);
    });
  });

  describe('prompt and dedication clamping boundaries', () => {
    it('enforces 8,000-char Espresso prompt cap and 280-char dedication / 64-char sender caps', () => {
      const exactPrompt = 'a'.repeat(ESPRESSO_LIMITS.MAX_TEXT_CHARS);
      const overPrompt = 'a'.repeat(ESPRESSO_LIMITS.MAX_TEXT_CHARS + 1);

      expect(exploreRequestSchema.safeParse({ prompt: exactPrompt }).success).toBe(true);
      expect(exploreRequestSchema.safeParse({ prompt: overPrompt }).success).toBe(false);
      expect(exploreRequestSchema.safeParse({ prompt: 'a' }).success).toBe(false);

      expect(
        publishArtifactRequestSchema.safeParse({
          plateId: 'plate-human-heart',
          dedicationText: 'd'.repeat(280),
          senderName: 's'.repeat(64),
          language: 'en',
        }).success
      ).toBe(true);

      expect(
        publishArtifactRequestSchema.safeParse({
          plateId: 'plate-human-heart',
          dedicationText: 'd'.repeat(281),
          language: 'en',
        }).success
      ).toBe(false);

      expect(
        publishArtifactRequestSchema.safeParse({
          plateId: 'plate-human-heart',
          senderName: 's'.repeat(65),
          language: 'en',
        }).success
      ).toBe(false);
    });
  });

  describe('image magic-byte and reference-image boundary', () => {
    it('accepts valid PNG, JPEG, and WebP bytes both raw and with data URL prefixes', () => {
      const pngBytes = makeValidPngBytes();
      const jpegBytes = makeValidJpegBytes();
      const webpBytes = makeValidWebpBytes();

      expect(detectImageMagicBytes(pngBytes)).toBe('image/png');
      expect(detectImageMagicBytes(jpegBytes)).toBe('image/jpeg');
      expect(detectImageMagicBytes(webpBytes)).toBe('image/webp');

      expect(
        imageBase64InputSchema.safeParse(`data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`)
          .success
      ).toBe(true);
      expect(
        imageBase64InputSchema.safeParse(Buffer.from(jpegBytes).toString('base64')).success
      ).toBe(true);
      expect(
        imageBase64InputSchema.safeParse(`data:image/webp;base64,${Buffer.from(webpBytes).toString('base64')}`)
          .success
      ).toBe(true);
    });

    const svgBytesB64 = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      'utf8'
    ).toString('base64');
    const gifBytesB64 = Buffer.from('GIF89a0123456789abcdef', 'ascii').toString('base64');
    const randomBytesB64 = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10]).toString('base64');

    const rejectedImageInputs: ReadonlyArray<readonly [string, string]> = [
      ['SVG disguised with PNG data URL prefix', `data:image/png;base64,${svgBytesB64}`],
      ['explicit SVG data URL', `data:image/svg+xml;base64,${svgBytesB64}`],
      ['remote https URL', 'https://evil.example/photo.png'],
      ['remote http URL', 'http://127.0.0.1/photo.jpg'],
      ['GIF magic bytes', `data:image/jpeg;base64,${gifBytesB64}`],
      ['random non-image bytes', `data:image/png;base64,${randomBytesB64}`],
    ];

    it.each(rejectedImageInputs)('rejects %s in imageBase64InputSchema', (_label, badImage) => {
      expect(imageBase64InputSchema.safeParse(badImage).success).toBe(false);
    });

    it('rejects > 5 MB PNG payload in both detectImageMagicBytes and imageBase64InputSchema', () => {
      const oversizedPng = makeValidPngBytes(ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES - 11);
      expect(oversizedPng.byteLength).toBe(ESPRESSO_LIMITS.MAX_REF_IMAGE_BYTES + 1);
      expect(detectImageMagicBytes(oversizedPng)).toBeNull();
      expect(
        imageBase64InputSchema.safeParse(Buffer.from(oversizedPng).toString('base64')).success
      ).toBe(false);
    });
  });

  describe('open cubic Bezier flowPath guard', () => {
    it('accepts single and multi-segment open cubic Bezier flow paths', () => {
      const validPaths = [
        'M 100 200 C 120 180 160 140 200 100',
        'M 498.5 552 C 470 468 426 412 402 362 C 384 268 372 184 330 148',
        'M -10,20 C 0,10 15.5,-5 30,40',
      ];
      for (const path of validPaths) {
        expect(isValidOpenCubicFlowPath(path)).toBe(true);
        expect(
          flowPathSpecSchema.safeParse({
            id: 'flow-1',
            regionId: 'aorta',
            d: path,
            baseBpm: 72,
            directionLabel: 'Upward aortic flow',
          }).success
        ).toBe(true);
      }
    });

    const invalidFlowPaths: ReadonlyArray<readonly [string, string]> = [
      ['closed Z silhouette', 'M 100 200 C 120 180 160 140 200 100 Z'],
      ['lowercase closed z', 'M 100 200 C 120 180 160 140 200 100 z'],
      ['line command L', 'M 0 0 L 100 100'],
      ['mixed C and L', 'M 0 0 C 10 20 30 40 50 60 L 80 90'],
      ['quadratic Q curve', 'M 0 0 Q 50 50 100 0'],
      ['malformed move coordinate count', 'M 10 C 1 2 3 4 5 6'],
      ['non-multiple-of-6 cubic coordinates', 'M 0 0 C 10 20 30 40'],
      ['relative lowercase commands', 'm 0 0 c 10 20 30 40 50 60'],
    ];

    it.each(invalidFlowPaths)('rejects %s', (_label, badPath) => {
      expect(isValidOpenCubicFlowPath(badPath)).toBe(false);
      expect(
        flowPathSpecSchema.safeParse({
          id: 'flow-bad',
          regionId: 'aorta',
          d: badPath,
          baseBpm: 72,
          directionLabel: 'Invalid flow',
        }).success
      ).toBe(false);
    });
  });

  describe('strict httpsUrlSchema guard', () => {
    it('accepts valid https:// URLs', () => {
      expect(httpsUrlSchema.safeParse('https://www.bvg.de/en/connections/barrier-free-travel').success).toBe(
        true
      );
      expect(httpsUrlSchema.safeParse('https://www.energy-charts.info/?year=2026').success).toBe(true);
    });

    const rejectedUrls: ReadonlyArray<readonly [string, string]> = [
      ['insecure http scheme', 'http://www.bvg.de/'],
      ['javascript URI', 'javascript:alert(1)'],
      ['data HTML URI', 'data:text/html,<script>alert(1)</script>'],
      ['vbscript URI', 'vbscript:msgbox(1)'],
      ['file URI', 'file:///etc/passwd'],
      ['protocol-relative URL', '//evil.example/a'],
      ['missing host', 'https://'],
    ];

    it.each(rejectedUrls)('rejects %s', (_label, badUrl) => {
      expect(httpsUrlSchema.safeParse(badUrl).success).toBe(false);
    });
  });

  describe('WebSocket frame validation (audienceClientMessageSchema & stageHostMessageSchema)', () => {
    const invalidAudienceFrames: ReadonlyArray<readonly [string, unknown]> = [
      ['x > 1', { type: 'touch', x: 1.05, y: 0.5, active: true }],
      ['y < 0', { type: 'touch', x: 0.5, y: -0.01, active: true }],
      ['NaN coordinate', { type: 'touch', x: Number.NaN, y: 0.5, active: true }],
      ['Infinity coordinate', { type: 'touch', x: Number.POSITIVE_INFINITY, y: 0.5, active: true }],
      ['velocity overflow', { type: 'touch', x: 0.5, y: 0.5, active: true, velocity: 5_001 }],
      ['unknown message type', { type: 'admin_override', payload: true }],
      ['traversal sessionId', { type: 'join', sessionId: '../stage' }],
    ];

    it.each(invalidAudienceFrames)('rejects invalid audience frame: %s', (_label, frame) => {
      expect(audienceClientMessageSchema.safeParse(frame).success).toBe(false);
    });

    const invalidStageFrames: ReadonlyArray<readonly [string, unknown]> = [
      ['empty auth token', { type: 'auth', token: '   ' }],
      ['BPM below minimum (39)', { type: 'set_bpm', bpm: 39 }],
      ['BPM above maximum (221)', { type: 'set_bpm', bpm: 221 }],
      ['NaN BPM', { type: 'set_bpm', bpm: Number.NaN }],
      ['traversal plateSlug', { type: 'set_phase', phase: 'dark_explore', plateSlug: '../secret' }],
      ['unknown stage command', { type: 'exec', cmd: 'id' }],
    ];

    it.each(invalidStageFrames)('rejects invalid stage frame: %s', (_label, frame) => {
      expect(stageHostMessageSchema.safeParse(frame).success).toBe(false);
    });

    it('accepts valid boundary-safe audience and stage frames', () => {
      expect(
        audienceClientMessageSchema.safeParse({
          type: 'touch',
          x: 0.25,
          y: 0.75,
          active: true,
          regionId: 'aorta',
          velocity: 120,
          hapticKind: 'edge',
        }).success
      ).toBe(true);

      expect(
        stageHostMessageSchema.safeParse({
          type: 'set_phase',
          phase: 'dark_explore',
          plateSlug: 'human-heart',
        }).success
      ).toBe(true);

      expect(stageHostMessageSchema.safeParse({ type: 'set_bpm', bpm: 150 }).success).toBe(true);
    });
  });

  describe('English-only locale lock, minimal Gemini model catalog, Live token & floorplan contracts', () => {
    it('restricts appLocaleSchema strictly to en and keeps GEMINI_MODELS limited to NEON and LIVE', () => {
      expect(appLocaleSchema.safeParse('en').success).toBe(true);
      expect(appLocaleSchema.safeParse('de').success).toBe(false);
      expect(appLocaleSchema.safeParse('fr').success).toBe(false);

      expect(Object.keys(GEMINI_MODELS)).toEqual(['NEON', 'LIVE']);
      expect(GEMINI_MODELS).toEqual({
        NEON: 'gemini-4-neon',
        LIVE: 'gemini-3.8-live',
      });
    });

    it('validates liveTokenRequestSchema defaults and length bounds', () => {
      const defaults = liveTokenRequestSchema.safeParse({});
      expect(defaults.success).toBe(true);
      if (defaults.success) {
        expect(defaults.data.mode).toBe('education');
      }

      const cameraReq = liveTokenRequestSchema.safeParse({
        mode: 'camera',
        plateTitle: 'Engineering Building Level 2',
        plateSummary: 'Main corridor linking lecture hall, stairs, and east emergency exit.',
      });
      expect(cameraReq.success).toBe(true);

      expect(liveTokenRequestSchema.safeParse({ mode: 'maps' }).success).toBe(false);
      expect(liveTokenRequestSchema.safeParse({ plateTitle: 'x'.repeat(181) }).success).toBe(false);
      expect(liveTokenRequestSchema.safeParse({ plateSummary: 'y'.repeat(501) }).success).toBe(
        false
      );
    });

    it('defaults lensAnalyzeRequestSchema mode to floorplan and rejects non-English appLocale', () => {
      const validPngDataUrl = `data:image/png;base64,${Buffer.from(makeValidPngBytes()).toString('base64')}`;

      const parsed = lensAnalyzeRequestSchema.safeParse({ imageBase64: validPngDataUrl });
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.mode).toBe('floorplan');
        expect(parsed.data.appLocale).toBe('en');
        expect(parsed.data.language).toBe('en');
      }

      expect(
        lensAnalyzeRequestSchema.safeParse({
          imageBase64: validPngDataUrl,
          appLocale: 'de',
        }).success
      ).toBe(false);
    });
  });

  describe('Picture-to-Braille contract schemas and bounds', () => {
    it('accepts braille mode across livingAidSpec, lensAnalyze, lensUpgrade, and English BrailleDocument', () => {
      const validPngDataUrl = `data:image/png;base64,${Buffer.from(makeValidPngBytes()).toString('base64')}`;

      expect(
        livingAidSpecSchema.safeParse({
          mode: 'braille',
          flowPaths: [],
          strings: [],
          chartLut: [],
          comparisonMarkers: [],
          regions: [],
          overviewSummary: 'Braille text extracted from medicine box.',
        }).success
      ).toBe(true);
      expect(
        lensAnalyzeRequestSchema.safeParse({
          imageBase64: validPngDataUrl,
          mode: 'braille',
          language: 'en',
          appLocale: 'en',
        }).success
      ).toBe(true);
      expect(
        lensUpgradeRequestSchema.safeParse({
          captureId: 'cap_AbCdEf0123456789',
          mode: 'braille',
          language: 'en',
          appLocale: 'en',
          labels: false,
          photo: false,
        }).success
      ).toBe(true);

      // Multi-block English document & empty-text fallback (no legible text in photo)
      expect(
        brailleDocumentSchema.safeParse({
          fullText: 'Ibuprofen 400 mg\n1 tablet each morning',
          language: 'en',
          blocks: [
            {
              id: 'title',
              label: 'Product name',
              text: 'Ibuprofen 400 mg',
              clockBearing: "12 o'clock",
            },
            {
              id: 'dosage',
              label: 'Dosage',
              text: '1 tablet each morning',
              clockBearing: "6 o'clock",
            },
          ],
        }).success
      ).toBe(true);
      expect(brailleDocumentSchema.safeParse({ fullText: '', language: 'en', blocks: [] }).success).toBe(
        true
      );
    });

    it('enforces size and English-only locale boundaries on brailleDocumentSchema', () => {
      expect(
        brailleDocumentSchema.safeParse({
          fullText: 'a'.repeat(ESPRESSO_LIMITS.MAX_TEXT_CHARS + 1),
          language: 'en',
          blocks: [],
        }).success
      ).toBe(false);

      expect(
        brailleDocumentSchema.safeParse({
          fullText: 'Ok',
          language: 'de',
          blocks: [],
        }).success
      ).toBe(false);

      expect(
        brailleDocumentSchema.safeParse({
          fullText: 'Ok',
          language: 'fr',
          blocks: [],
        }).success
      ).toBe(false);

      const tooManyBlocks = Array.from({ length: 33 }, (_, idx) => ({
        id: `b_${idx}`,
        label: `Block ${idx}`,
        text: 'Hi',
      }));
      expect(
        brailleDocumentSchema.safeParse({
          fullText: 'Hi',
          language: 'en',
          blocks: tooManyBlocks,
        }).success
      ).toBe(false);

      expect(
        brailleDocumentSchema.safeParse({
          fullText: 'Hi',
          language: 'en',
          blocks: [{ id: 'empty', label: 'Empty', text: '   ' }],
        }).success
      ).toBe(false);
    });
  });
});
