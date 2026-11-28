import { mkdirSync, writeFileSync } from 'node:fs';
import {
  ESPRESSO_LIMITS,
  GRADIUM_CONSTANTS,
  TACTILE_CONSTANTS,
  buildSortedChartLut,
  decodeBase64ToBytes,
  detectImageMagicBytes,
  isValidOpenCubicFlowPath,
  livingAidSpecSchema,
  plateIdSchema,
  plateSlugSchema,
  transitAlertSchema,
  verifiedCitationSchema,
  type ChartComparisonMarker,
  type EspressoLanguage,
  type FlowPathSpec,
  type LivingAidSpec,
  type PlateCategory,
  type PlateKind,
  type PlateSummary,
  type SemanticRegion,
  type StringInstrumentSpec,
  type SvgPoint,
  type TactilePlate,
  type TransitAlert,
  type VerifiedCitation,
} from '@fingertip/shared';
import { sanitizeSvg } from '../apps/server/src/security/svgSanitizer.js';

const PLATES_OUT_DIR_URL = new URL('../apps/web/public/plates/', import.meta.url);
const EXAMPLES_OUT_DIR_URL = new URL('../docs/examples/', import.meta.url);
const SEED_TIMESTAMP = '2026-11-28T12:00:00.000Z';

const STATIC_OUTPUT_URLS = new Map<string, URL>([
  ['plate:human-heart.json', new URL('../apps/web/public/plates/human-heart.json', import.meta.url)],
  ['plate:human-heart.png', new URL('../apps/web/public/plates/human-heart.png', import.meta.url)],
  ['plate:acoustic-guitar.json', new URL('../apps/web/public/plates/acoustic-guitar.json', import.meta.url)],
  ['plate:acoustic-guitar.png', new URL('../apps/web/public/plates/acoustic-guitar.png', import.meta.url)],
  ['plate:berlin-mitte.json', new URL('../apps/web/public/plates/berlin-mitte.json', import.meta.url)],
  ['plate:berlin-mitte.png', new URL('../apps/web/public/plates/berlin-mitte.png', import.meta.url)],
  ['plate:renewable-chart.json', new URL('../apps/web/public/plates/renewable-chart.json', import.meta.url)],
  ['plate:renewable-chart.png', new URL('../apps/web/public/plates/renewable-chart.png', import.meta.url)],
  ['plate:brandenburg-gate.json', new URL('../apps/web/public/plates/brandenburg-gate.json', import.meta.url)],
  ['plate:berlin-tv-tower.json', new URL('../apps/web/public/plates/berlin-tv-tower.json', import.meta.url)],
  ['plate:plant-cell.json', new URL('../apps/web/public/plates/plant-cell.json', import.meta.url)],
  ['plate:solar-system.json', new URL('../apps/web/public/plates/solar-system.json', import.meta.url)],
  ['plate:espresso-machine.json', new URL('../apps/web/public/plates/espresso-machine.json', import.meta.url)],
  ['plate:dna-double-helix.json', new URL('../apps/web/public/plates/dna-double-helix.json', import.meta.url)],
  ['plate:water-cycle.json', new URL('../apps/web/public/plates/water-cycle.json', import.meta.url)],
  ['plate:germany-map.json', new URL('../apps/web/public/plates/germany-map.json', import.meta.url)],
  ['plate:manifest.json', new URL('../apps/web/public/plates/manifest.json', import.meta.url)],
  ['example:human-heart.svg', new URL('../docs/examples/human-heart.svg', import.meta.url)],
  ['example:acoustic-guitar.svg', new URL('../docs/examples/acoustic-guitar.svg', import.meta.url)],
  ['example:berlin-mitte.svg', new URL('../docs/examples/berlin-mitte.svg', import.meta.url)],
  ['example:renewable-chart.svg', new URL('../docs/examples/renewable-chart.svg', import.meta.url)],
]);

const HERO_SLUGS = new Set<string>([
  'human-heart',
  'acoustic-guitar',
  'berlin-mitte',
  'renewable-chart',
]);

const PLACEHOLDER_RE = /^(?:replace[_-]with[_-]|your[_-]|changeme|example[_-])/i;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

interface SeedPlateSpec {
  readonly slug: string;
  readonly title: string;
  readonly titleDe: string;
  readonly prompt: string;
  readonly espressoLivePrompt: string;
  readonly kind: PlateKind;
  readonly category: PlateCategory;
  readonly language: EspressoLanguage;
  readonly liveLabels?: boolean;
  readonly livePhoto?: boolean;
  readonly rawSvg: string;
  readonly mode: LivingAidSpec['mode'];
  readonly baseBpm?: number;
  readonly sprintBpm?: number;
  readonly flowPaths: readonly FlowPathSpec[];
  readonly strings: readonly StringInstrumentSpec[];
  readonly chartRawPoints?: readonly SvgPoint[];
  readonly comparisonMarkers: readonly ChartComparisonMarker[];
  readonly regions: readonly SemanticRegion[];
  readonly overviewSummary: string;
  readonly overviewSummaryDe: string;
  readonly citations: readonly VerifiedCitation[];
  readonly transitAlerts?: readonly TransitAlert[];
}

function getEnvValue(name: string): string | undefined {
  const entries = new Map<string, string>();
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') {
      entries.set(k, v);
    }
  }
  const raw = entries.get(name)?.trim();
  if (!raw || raw.length === 0 || PLACEHOLDER_RE.test(raw)) {
    return undefined;
  }
  return raw;
}

function computeDiagramIdPrefix(slug: string): string {
  const diagramId = slug.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16);
  return `ft_${diagramId}_`;
}

function writeSafeOutput(kind: 'plate' | 'example', fileName: string, data: string | Uint8Array): void {
  const targetUrl = STATIC_OUTPUT_URLS.get(`${kind}:${fileName}`);
  if (!targetUrl) {
    throw new Error(`Refused to write unlisted seed output: ${kind}:${fileName}`);
  }
  const dirUrl = kind === 'plate' ? PLATES_OUT_DIR_URL : EXAMPLES_OUT_DIR_URL;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time static URL allowlist.
  mkdirSync(dirUrl, { recursive: true });
  if (typeof data === 'string') {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time static URL allowlist.
    writeFileSync(targetUrl, data, 'utf8');
  } else {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Closed compile-time static URL allowlist.
    writeFileSync(targetUrl, data);
  }
}

function assertCalmF13Copy(text: string, fieldName: string): void {
  if (EMOJI_RE.test(text)) {
    throw new Error(`F13 Brand CI violation: emoji detected in ${fieldName}`);
  }
  if (text.includes('!')) {
    throw new Error(`F13 Brand CI violation: exclamation mark detected in ${fieldName}`);
  }
}

function buildSeedPlateSpecs(): readonly SeedPlateSpec[] {
  return [
    // 1. HERO: Human Heart (Cardiac Living Aid, 72 <-> 150 BPM, 3 open cubic flowPaths)
    {
      slug: 'human-heart',
      title: 'Human heart in frontal section',
      titleDe: 'Menschliches Herz im Frontalschnitt',
      prompt: 'the human heart, labelled',
      espressoLivePrompt: 'the human heart, labelled',
      kind: 'diagram',
      category: 'stem',
      language: 'en',
      liveLabels: true,
      livePhoto: true,
      mode: 'cardiac',
      baseBpm: TACTILE_CONSTANTS.RESTING_BPM,
      sprintBpm: TACTILE_CONSTANTS.SPRINT_BPM,
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800" role="img" aria-label="Human heart in frontal section with chambers, valves, aorta, pulmonary artery and vena cava">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="800" fill="#FFFFFF" />',
        '  <g id="silhouette">',
        '    <path id="outer_wall" d="M 400 716 C 254 652 146 540 156 392 C 164 286 246 226 334 236 C 368 240 390 254 404 268 C 428 242 466 226 518 232 C 606 242 658 320 644 430 C 628 554 528 658 400 716 Z" fill="#F5F5F5" stroke="#000000" stroke-width="5" />',
        '  </g>',
        '  <g id="vena_cava_group">',
        '    <path id="vena_cava_path" d="M 184 114 L 246 114 L 246 292 L 184 292 Z" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
        '    <path id="inferior_vena_cava" d="M 192 598 L 246 598 L 246 724 L 192 724 Z" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_vena_cava" x="62" y="164" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Vena Cava</text>',
        '  </g>',
        '  <g id="aorta_group">',
        '    <path id="aorta_arch" d="M 400 314 C 394 226 380 158 340 132 C 296 102 254 134 252 198 L 298 198 C 302 168 320 164 336 184 C 354 206 356 262 356 322 Z" fill="#E7B742" fill-opacity="0.32" stroke="#000000" stroke-width="4.5" />',
        '    <path id="aorta_branches" d="M 284 124 L 278 70 M 316 118 L 318 64 M 348 130 L 364 78" fill="none" stroke="#000000" stroke-width="4" stroke-linecap="square" />',
        '    <text id="lbl_aorta" x="386" y="106" font-family="Saans, Inter, sans-serif" font-size="22" fill="#000000">Aorta</text>',
        '  </g>',
        '  <g id="pulmonary_group">',
        '    <path id="pulmonary_trunk" d="M 358 360 C 376 286 432 230 526 218 L 604 208 L 604 250 L 520 262 C 458 272 414 316 400 374 Z" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_pulmonary" x="518" y="186" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Pulmonary Artery</text>',
        '  </g>',
        '  <g id="right_atrium_group">',
        '    <path id="ra_chamber" d="M 190 368 C 190 296 248 256 318 268 C 344 274 352 320 342 384 C 324 410 244 422 198 402 Z" fill="#EFF0ED" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_right_atrium" x="196" y="346" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Right Atrium</text>',
        '  </g>',
        '  <g id="left_atrium_group">',
        '    <path id="la_chamber" d="M 454 278 C 524 268 594 294 606 364 C 594 402 528 416 456 392 C 440 356 438 308 454 278 Z" fill="#EFF0ED" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_left_atrium" x="466" y="348" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Left Atrium</text>',
        '  </g>',
        '  <g id="right_ventricle_group">',
        '    <path id="rv_chamber" d="M 206 426 C 244 432 332 426 376 446 C 382 528 386 604 384 662 C 294 620 218 536 206 426 Z" fill="#D3D9D3" fill-opacity="0.65" stroke="#000000" stroke-width="4.5" />',
        '    <text id="lbl_right_ventricle" x="218" y="544" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Right Ventricle</text>',
        '  </g>',
        '  <g id="left_ventricle_group">',
        '    <path id="lv_chamber" d="M 426 440 C 482 426 566 420 600 426 C 584 548 504 636 416 668 C 414 602 418 520 426 440 Z" fill="#F8F9F7" stroke="#000000" stroke-width="5" />',
        '    <text id="lbl_left_ventricle" x="444" y="544" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Left Ventricle</text>',
        '  </g>',
        '  <g id="septum_group">',
        '    <path id="septum_wall" d="M 384 426 L 418 426 L 414 674 L 386 674 Z" fill="#20231F" stroke="#000000" stroke-width="3" />',
        '    <text id="lbl_septum" x="366" y="756" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Septum</text>',
        '  </g>',
        '  <g id="aortic_valve_group">',
        '    <circle id="valve_node" cx="402" cy="396" r="24" fill="#FFCF22" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_aortic_valve" x="348" y="388" font-family="Saans, Inter, sans-serif" font-size="17" fill="#000000">Aortic Valve</text>',
        '  </g>',
        '</svg>',
      ].join('\n'),
      flowPaths: [
        {
          id: 'flow-aorta',
          regionId: 'aorta',
          d: 'M 498 552 C 470 468 426 412 402 362 C 384 268 372 184 330 148 C 296 124 272 152 274 202',
          baseBpm: 72,
          directionLabel: 'Oxygen-rich blood from left ventricle upward through the aortic arch',
          color: '#FFCF22',
        },
        {
          id: 'flow-pulmonary',
          regionId: 'pulmonary-artery',
          d: 'M 304 548 C 328 476 356 402 384 342 C 414 278 468 242 586 228',
          baseBpm: 72,
          directionLabel: 'Blood from right ventricle ascending into the pulmonary artery',
          color: '#62706A',
        },
        {
          id: 'flow-vena-cava',
          regionId: 'vena-cava',
          d: 'M 216 126 C 216 202 224 268 256 322 C 276 376 290 452 308 548',
          baseBpm: 72,
          directionLabel: 'Venous blood entering from vena cava through right atrium into right ventricle',
          color: '#20231F',
        },
      ],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'aorta',
          label: 'Aorta',
          labelDe: 'Aorta',
          description: 'Aorta. Main arch at 11 o clock carrying oxygen-rich blood from the left ventricle to the body.',
          descriptionDe: 'Aorta. Hauptbogen auf 11 Uhr, leitet sauerstoffreiches Blut aus der linken Herzkammer in den Körper.',
          role: 'flow',
          material: 'organic',
          bbox: { minX: 252, minY: 64, maxX: 400, maxY: 322 },
          centroid: { x: 332, y: 184 },
          pathIds: ['aorta_arch', 'aorta_branches'],
          neighborHint: 'Directly above the aortic valve and left ventricle.',
          clockBearing: '11 o clock',
        },
        {
          id: 'pulmonary-artery',
          label: 'Pulmonary Artery',
          labelDe: 'Lungenarterie',
          description: 'Pulmonary Artery. Branches right at 1 o clock carrying blood from the right ventricle toward the lungs.',
          descriptionDe: 'Lungenarterie. Zweigt auf 1 Uhr nach rechts von der rechten Kammer zur Lunge ab.',
          role: 'flow',
          material: 'water',
          bbox: { minX: 358, minY: 208, maxX: 604, maxY: 374 },
          centroid: { x: 478, y: 278 },
          pathIds: ['pulmonary_trunk'],
          neighborHint: 'Crosses right above the aortic valve.',
          clockBearing: '1 o clock',
        },
        {
          id: 'vena-cava',
          label: 'Vena Cava',
          labelDe: 'Hohlvene',
          description: 'Vena Cava. Vertical venous trunk along the upper left edge delivering deoxygenated blood to the right atrium.',
          descriptionDe: 'Hohlvene. Senkrechter Gefäßstamm links oben, führt sauerstoffarmes Blut in den rechten Vorhof.',
          role: 'flow',
          material: 'water',
          bbox: { minX: 184, minY: 114, maxX: 246, maxY: 292 },
          centroid: { x: 215, y: 203 },
          pathIds: ['vena_cava_path', 'inferior_vena_cava'],
          neighborHint: 'Enters directly above the right atrium at 10 o clock.',
          clockBearing: '10 o clock',
        },
        {
          id: 'right-atrium',
          label: 'Right Atrium',
          labelDe: 'Rechter Vorhof',
          description: 'Right Atrium. Upper left chamber receiving venous blood from the superior and inferior vena cava.',
          descriptionDe: 'Rechter Vorhof. Obere linke Kammer, empfängt venöses Blut aus der Hohlvene.',
          role: 'region',
          material: 'organic',
          bbox: { minX: 190, minY: 264, maxX: 350, maxY: 416 },
          centroid: { x: 270, y: 342 },
          pathIds: ['ra_chamber'],
          neighborHint: 'Directly above the right ventricle.',
          clockBearing: '9 o clock',
        },
        {
          id: 'left-atrium',
          label: 'Left Atrium',
          labelDe: 'Linker Vorhof',
          description: 'Left Atrium. Upper right chamber receiving fresh oxygenated blood returning from the lungs.',
          descriptionDe: 'Linker Vorhof. Obere rechte Kammer, nimmt sauerstoffreiches Blut aus der Lunge auf.',
          role: 'region',
          material: 'organic',
          bbox: { minX: 444, minY: 274, maxX: 606, maxY: 406 },
          centroid: { x: 526, y: 340 },
          pathIds: ['la_chamber'],
          neighborHint: 'Directly above the left ventricle.',
          clockBearing: '2 o clock',
        },
        {
          id: 'right-ventricle',
          label: 'Right Ventricle',
          labelDe: 'Rechte Herzkammer',
          description: 'Right Ventricle. Lower left chamber pumping blood upward into the pulmonary artery.',
          descriptionDe: 'Rechte Herzkammer. Untere linke Kammer, pumpt Blut nach oben in die Lungenarterie.',
          role: 'region',
          material: 'organic',
          bbox: { minX: 206, minY: 426, maxX: 386, maxY: 662 },
          centroid: { x: 300, y: 534 },
          pathIds: ['rv_chamber'],
          neighborHint: 'Left of the central septum wall.',
          clockBearing: '7 o clock',
        },
        {
          id: 'left-ventricle',
          label: 'Left Ventricle',
          labelDe: 'Linke Herzkammer',
          description: 'Left Ventricle. Thick-walled lower right chamber driving blood through the aortic valve into the aorta.',
          descriptionDe: 'Linke Herzkammer. Starkwandige untere rechte Kammer, treibt Blut durch die Aortenklappe in die Aorta.',
          role: 'region',
          material: 'organic',
          bbox: { minX: 416, minY: 424, maxX: 600, maxY: 668 },
          centroid: { x: 506, y: 536 },
          pathIds: ['lv_chamber'],
          neighborHint: 'Right of the septum and below the aortic valve.',
          clockBearing: '5 o clock',
        },
        {
          id: 'septum',
          label: 'Septum',
          labelDe: 'Herzscheidewand',
          description: 'Septum. Firm muscular ridge dividing the right and left ventricles vertically down the center.',
          descriptionDe: 'Herzscheidewand. Feste Muskelwand senkrecht zwischen rechter und linker Herzkammer.',
          role: 'contour',
          material: 'stone',
          bbox: { minX: 384, minY: 426, maxX: 418, maxY: 674 },
          centroid: { x: 401, y: 550 },
          pathIds: ['septum_wall'],
          neighborHint: 'Central vertical dividing wall between both ventricles.',
          clockBearing: '6 o clock',
        },
        {
          id: 'aortic-valve',
          label: 'Aortic Valve',
          labelDe: 'Aortenklappe',
          description: 'Aortic Valve. Central one-way gate opening from the left ventricle into the ascending aorta.',
          descriptionDe: 'Aortenklappe. Zentrales Einwegventil zwischen linker Herzkammer und Aorta.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 378, minY: 372, maxX: 426, maxY: 420 },
          centroid: { x: 402, y: 396 },
          pathIds: ['valve_node'],
          neighborHint: 'Center junction below the aortic arch.',
          clockBearing: '12 o clock',
        },
      ],
      overviewSummary:
        'Human heart in frontal section with four chambers, vena cava, pulmonary artery, aortic valve, septum and active 72 to 150 BPM circulation flow.',
      overviewSummaryDe:
        'Menschliches Herz im Frontalschnitt mit vier Kammern, Hohlvene, Lungenarterie, Aortenklappe, Scheidewand und aktivem Blutfluss zwischen 72 und 150 BPM.',
      citations: [],
    },

    // 2. HERO: Acoustic Guitar (DE labels, 6 Karplus-Strong strings E2..E4)
    {
      slug: 'acoustic-guitar',
      title: 'Acoustic guitar with six strings',
      titleDe: 'Akustikgitarre mit sechs Saiten',
      prompt: 'an acoustic guitar',
      espressoLivePrompt: 'an acoustic guitar',
      kind: 'drawing',
      category: 'objects',
      language: 'de',
      liveLabels: true,
      livePhoto: true,
      mode: 'strings',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800" role="img" aria-label="Akustikgitarre mit Kopfplatte, Hals, Schallloch, Korpus, Steg und sechs Saiten">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="800" fill="#FFFFFF" />',
        '  <g id="body_group">',
        '    <path id="body_outline" d="M 400 756 C 242 756 176 676 188 584 C 196 522 242 492 248 454 C 254 416 214 388 220 332 C 228 262 292 232 358 232 L 442 232 C 508 232 572 262 580 332 C 586 388 546 416 552 454 C 558 492 604 522 612 584 C 624 676 558 756 400 756 Z" fill="#EFF0ED" stroke="#000000" stroke-width="5" />',
        '    <text id="lbl_korpus" x="150" y="726" font-family="Saans, Inter, sans-serif" font-size="22" fill="#000000">Korpus</text>',
        '  </g>',
        '  <g id="headstock_group">',
        '    <polygon id="headstock_shape" points="354,28 446,28 434,110 366,110" fill="#20231F" stroke="#000000" stroke-width="4" />',
        '    <circle id="tuner_l1" cx="344" cy="48" r="7" fill="#FFCF22" stroke="#000000" stroke-width="2.5" />',
        '    <circle id="tuner_l2" cx="348" cy="70" r="7" fill="#FFCF22" stroke="#000000" stroke-width="2.5" />',
        '    <circle id="tuner_l3" cx="352" cy="92" r="7" fill="#FFCF22" stroke="#000000" stroke-width="2.5" />',
        '    <circle id="tuner_r1" cx="456" cy="48" r="7" fill="#FFCF22" stroke="#000000" stroke-width="2.5" />',
        '    <circle id="tuner_r2" cx="452" cy="70" r="7" fill="#FFCF22" stroke="#000000" stroke-width="2.5" />',
        '    <circle id="tuner_r3" cx="448" cy="92" r="7" fill="#FFCF22" stroke="#000000" stroke-width="2.5" />',
        '    <text id="lbl_kopfplatte" x="480" y="74" font-family="Saans, Inter, sans-serif" font-size="21" fill="#000000">Kopfplatte</text>',
        '  </g>',
        '  <g id="neck_group">',
        '    <rect id="neck_board" x="366" y="110" width="68" height="258" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
        '    <line id="fret_1" x1="366" y1="154" x2="434" y2="154" stroke="#000000" stroke-width="2.5" />',
        '    <line id="fret_2" x1="366" y1="198" x2="434" y2="198" stroke="#000000" stroke-width="2.5" />',
        '    <line id="fret_3" x1="366" y1="242" x2="434" y2="242" stroke="#000000" stroke-width="2.5" />',
        '    <line id="fret_4" x1="366" y1="286" x2="434" y2="286" stroke="#000000" stroke-width="2.5" />',
        '    <line id="fret_5" x1="366" y1="330" x2="434" y2="330" stroke="#000000" stroke-width="2.5" />',
        '    <text id="lbl_hals" x="464" y="196" font-family="Saans, Inter, sans-serif" font-size="21" fill="#000000">Hals</text>',
        '  </g>',
        '  <g id="soundhole_group">',
        '    <circle id="soundhole_inner" cx="400" cy="430" r="74" fill="#20231F" stroke="#000000" stroke-width="5" />',
        '    <circle id="soundhole_rosette" cx="400" cy="430" r="88" fill="none" stroke="#000000" stroke-width="2.5" />',
        '    <text id="lbl_schallloch" x="506" y="436" font-family="Saans, Inter, sans-serif" font-size="21" fill="#000000">Schallloch</text>',
        '  </g>',
        '  <g id="bridge_group">',
        '    <rect id="bridge_rect" x="302" y="608" width="196" height="44" fill="#20231F" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_steg" x="520" y="636" font-family="Saans, Inter, sans-serif" font-size="21" fill="#000000">Steg</text>',
        '  </g>',
        '  <g id="strings_group">',
        '    <line id="str_e2" x1="374" y1="110" x2="352" y2="630" stroke="#FFCF22" stroke-width="4" />',
        '    <line id="str_a2" x1="384" y1="110" x2="371" y2="630" stroke="#000000" stroke-width="3.5" />',
        '    <line id="str_d3" x1="394" y1="110" x2="390" y2="630" stroke="#000000" stroke-width="3" />',
        '    <line id="str_g3" x1="406" y1="110" x2="410" y2="630" stroke="#000000" stroke-width="2.6" />',
        '    <line id="str_b3" x1="416" y1="110" x2="429" y2="630" stroke="#000000" stroke-width="2.2" />',
        '    <line id="str_e4" x1="426" y1="110" x2="448" y2="630" stroke="#000000" stroke-width="2" />',
        '    <text id="lbl_saiten" x="234" y="544" font-family="Saans, Inter, sans-serif" font-size="21" fill="#000000">Saiten</text>',
        '  </g>',
        '</svg>',
      ].join('\n'),
      flowPaths: [],
      strings: [
        { id: 'str-e2', regionId: 'saiten', noteHz: 82.41, label: 'E2 (82.41 Hz)', d: 'M 374 110 L 352 630' },
        { id: 'str-a2', regionId: 'saiten', noteHz: 110, label: 'A2 (110 Hz)', d: 'M 384 110 L 371 630' },
        { id: 'str-d3', regionId: 'saiten', noteHz: 146.83, label: 'D3 (146.83 Hz)', d: 'M 394 110 L 390 630' },
        { id: 'str-g3', regionId: 'saiten', noteHz: 196, label: 'G3 (196 Hz)', d: 'M 406 110 L 410 630' },
        { id: 'str-b3', regionId: 'saiten', noteHz: 246.94, label: 'B3 (246.94 Hz)', d: 'M 416 110 L 429 630' },
        { id: 'str-e4', regionId: 'saiten', noteHz: 329.63, label: 'E4 (329.63 Hz)', d: 'M 426 110 L 448 630' },
      ],
      comparisonMarkers: [],
      regions: [
        {
          id: 'kopfplatte',
          label: 'Headstock',
          labelDe: 'Kopfplatte',
          description: 'Headstock at 12 o clock holding three tuning pegs on each side.',
          descriptionDe: 'Kopfplatte auf 12 Uhr mit drei Stimmwirbeln links und rechts.',
          role: 'poi',
          material: 'wood',
          bbox: { minX: 337, minY: 28, maxX: 463, maxY: 110 },
          centroid: { x: 400, y: 69 },
          pathIds: ['headstock_shape', 'tuner_l1', 'tuner_l2', 'tuner_l3', 'tuner_r1', 'tuner_r2', 'tuner_r3'],
          clockBearing: '12 o clock',
        },
        {
          id: 'hals',
          label: 'Neck and Fretboard',
          labelDe: 'Hals',
          description: 'Narrow wooden neck below the headstock crossed by raised metal frets.',
          descriptionDe: 'Schmaler Holzhals unter der Kopfplatte mit fühlbaren Metallbünden.',
          role: 'region',
          material: 'wood',
          bbox: { minX: 366, minY: 110, maxX: 434, maxY: 368 },
          centroid: { x: 400, y: 238 },
          pathIds: ['neck_board', 'fret_1', 'fret_2', 'fret_3', 'fret_4', 'fret_5'],
          clockBearing: '12 o clock',
        },
        {
          id: 'schallloch',
          label: 'Sound Hole',
          labelDe: 'Schallloch',
          description: 'Circular acoustic resonance opening centered directly beneath the six strings.',
          descriptionDe: 'Runde Resonanzöffnung in der Mitte direkt unter den sechs Saiten.',
          role: 'poi',
          material: 'smooth',
          bbox: { minX: 312, minY: 342, maxX: 488, maxY: 518 },
          centroid: { x: 400, y: 430 },
          pathIds: ['soundhole_inner', 'soundhole_rosette'],
          clockBearing: 'center',
        },
        {
          id: 'saiten',
          label: 'Six Tuned Strings',
          labelDe: 'Saiten',
          description: 'Six acoustic strings tuned E2, A2, D3, G3, B3, E4. Sweep horizontally to strum.',
          descriptionDe: 'Sechs gestimmte Saiten von E2 bis E4. Streiche waagerecht über die Mitte zum Anschlagen.',
          role: 'path',
          material: 'string',
          bbox: { minX: 350, minY: 110, maxX: 450, maxY: 630 },
          centroid: { x: 400, y: 400 },
          pathIds: ['str_e2', 'str_a2', 'str_d3', 'str_g3', 'str_b3', 'str_e4'],
          clockBearing: 'center',
        },
        {
          id: 'steg',
          label: 'Bridge',
          labelDe: 'Steg',
          description: 'Horizontal hardwood bridge anchoring all six strings at 6 o clock.',
          descriptionDe: 'Waagerechter Holzsteg auf 6 Uhr, der alle sechs Saiten auf der Decke verankert.',
          role: 'contour',
          material: 'wood',
          bbox: { minX: 302, minY: 608, maxX: 498, maxY: 652 },
          centroid: { x: 400, y: 630 },
          pathIds: ['bridge_rect'],
          clockBearing: '6 o clock',
        },
        {
          id: 'korpus',
          label: 'Resonant Body',
          labelDe: 'Korpus',
          description: 'Figure-eight wooden soundboard framing the sound hole and bridge.',
          descriptionDe: 'Achtförmiger Resonanzkörper rund um Schallloch und Steg.',
          role: 'region',
          material: 'wood',
          bbox: { minX: 184, minY: 232, maxX: 616, maxY: 756 },
          centroid: { x: 400, y: 520 },
          pathIds: ['body_outline'],
          clockBearing: '6 o clock',
        },
      ],
      overviewSummary:
        'Acoustic guitar with German labels for Korpus, Hals, Kopfplatte, Schallloch, Steg and six playable Karplus-Strong strings.',
      overviewSummaryDe:
        'Akustikgitarre mit deutschen Beschriftungen für Korpus, Hals, Kopfplatte, Schallloch, Steg und sechs spielbaren Saiten in Standardstimmung.',
      citations: [],
    },

    // 3. HERO: Berlin Mitte Pre-Walk Cognitive Map (Spree, Brandenburg Gate, Reichstag, Museum Island, Alexanderplatz)
    {
      slug: 'berlin-mitte',
      title: 'Berlin Mitte pre-walk cognitive map',
      titleDe: 'Berlin-Mitte Vorab-Orientierungskarte',
      prompt: 'map of Berlin with the Brandenburg Gate, Reichstag, Museum Island, Alexanderplatz and the Spree River marked',
      espressoLivePrompt:
        'map of Berlin with the Brandenburg Gate, Reichstag, Museum Island, Alexanderplatz and the Spree River marked',
      kind: 'map',
      category: 'maps',
      language: 'en',
      liveLabels: false,
      livePhoto: false,
      mode: 'map',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600" role="img" aria-label="Pre-walk cognitive map of Berlin Mitte showing Spree River, Reichstag, Brandenburg Gate, Museum Island and Alexanderplatz">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="600" fill="#FFFFFF" />',
        '  <rect id="tiergarten_park" x="24" y="210" width="166" height="352" fill="#EFF0ED" stroke="#000000" stroke-width="3" />',
        '  <path id="spree_river" d="M 28 190 C 148 164 244 218 358 176 C 464 138 526 240 606 274 C 668 302 722 332 776 356" fill="none" stroke="#62706A" stroke-width="24" stroke-linecap="square" />',
        '  <rect id="unter_den_linden" x="190" y="340" width="388" height="44" fill="#F5F5F5" stroke="#000000" stroke-width="3.5" />',
        '  <rect id="reichstag_box" x="194" y="176" width="96" height="72" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
        '  <rect id="brandenburg_gate" x="192" y="324" width="66" height="76" fill="#FFCF22" stroke="#000000" stroke-width="5" />',
        '  <polygon id="museum_island" points="456,164 548,184 566,274 474,296 446,232" fill="#EFF0ED" stroke="#000000" stroke-width="4.5" />',
        '  <circle id="alexanderplatz_hub" cx="696" cy="216" r="40" fill="#20231F" stroke="#000000" stroke-width="4.5" />',
        '  <circle id="station_btor" cx="318" cy="362" r="16" fill="#20231F" stroke="#000000" stroke-width="3" />',
        '  <text id="lbl_spree" x="308" y="138" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Spree River</text>',
        '  <text id="lbl_reichstag" x="194" y="160" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Reichstag</text>',
        '  <text id="lbl_gate" x="128" y="428" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Brandenburg Gate</text>',
        '  <text id="lbl_museum_island" x="436" y="324" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Museum Island</text>',
        '  <text id="lbl_alexanderplatz" x="614" y="156" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Alexanderplatz</text>',
        '  <text id="lbl_linden" x="348" y="408" font-family="Saans, Inter, sans-serif" font-size="17" fill="#000000">Unter den Linden</text>',
        '</svg>',
      ].join('\n'),
      flowPaths: [
        {
          id: 'flow-spree',
          regionId: 'spree-river',
          d: 'M 776 356 C 708 326 632 288 552 240 C 482 198 424 150 358 176 C 244 218 148 164 28 190',
          baseBpm: 54,
          directionLabel: 'Spree River curving northwest past Museum Island and Reichstag',
          color: '#62706A',
        },
      ],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'brandenburg-gate',
          label: 'Brandenburg Gate',
          labelDe: 'Brandenburger Tor',
          description: 'Brandenburg Gate. West anchor of Unter den Linden at 8 o clock with five pedestrian passages.',
          descriptionDe: 'Brandenburger Tor. Westlicher Anker von Unter den Linden auf 8 Uhr mit fünf Durchgängen.',
          role: 'poi',
          material: 'stone',
          bbox: { minX: 192, minY: 324, maxX: 258, maxY: 400 },
          centroid: { x: 225, y: 362 },
          pathIds: ['brandenburg_gate'],
          neighborHint: 'Reichstag lies north at 12 o clock; Unter den Linden runs east at 3 o clock.',
          clockBearing: '8 o clock',
        },
        {
          id: 'reichstag',
          label: 'Reichstag',
          labelDe: 'Reichstagsgebäude',
          description: 'Reichstag. Parliament building north of Brandenburg Gate overlooking the Spree bend.',
          descriptionDe: 'Reichstagsgebäude nördlich des Brandenburger Tors direkt am Spreebogen.',
          role: 'poi',
          material: 'stone',
          bbox: { minX: 194, minY: 176, maxX: 290, maxY: 248 },
          centroid: { x: 242, y: 212 },
          pathIds: ['reichstag_box'],
          neighborHint: 'Directly north of Brandenburg Gate and south of the Spree bend.',
          clockBearing: '11 o clock',
        },
        {
          id: 'spree-river',
          label: 'Spree River',
          labelDe: 'Spree',
          description: 'Spree River. Continuous water corridor crossing north of Unter den Linden and wrapping Museum Island.',
          descriptionDe: 'Spree. Durchgängiger Flusslauf nördlich von Unter den Linden rund um die Museumsinsel.',
          role: 'flow',
          material: 'water',
          bbox: { minX: 28, minY: 152, maxX: 776, maxY: 368 },
          centroid: { x: 400, y: 218 },
          pathIds: ['spree_river'],
          neighborHint: 'Guides orientation east-west across all of Mitte.',
          clockBearing: '12 o clock',
        },
        {
          id: 'museum-island',
          label: 'Museum Island',
          labelDe: 'Museumsinsel',
          description: 'Museum Island. Elongated island between Spree channels east of Unter den Linden midpoint.',
          descriptionDe: 'Museumsinsel. Langgestreckte Insel zwischen den Spreearmen östlich von Unter den Linden.',
          role: 'region',
          material: 'stone',
          bbox: { minX: 446, minY: 164, maxX: 566, maxY: 296 },
          centroid: { x: 506, y: 230 },
          pathIds: ['museum_island'],
          neighborHint: 'Alexanderplatz lies northeast at 2 o clock across the Spree.',
          clockBearing: '1 o clock',
        },
        {
          id: 'alexanderplatz',
          label: 'Alexanderplatz',
          labelDe: 'Alexanderplatz',
          description: 'Alexanderplatz. Major eastern transit hub connecting U2, U5, U8 and S-Bahn lines.',
          descriptionDe: 'Alexanderplatz. Großer östlicher Verkehrsknoten für U2, U5, U8 und S-Bahn.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 656, minY: 176, maxX: 736, maxY: 256 },
          centroid: { x: 696, y: 216 },
          pathIds: ['alexanderplatz_hub'],
          neighborHint: 'Eastern terminus of the Mitte corridor at 2 o clock.',
          clockBearing: '2 o clock',
        },
        {
          id: 'unter-den-linden',
          label: 'Unter den Linden',
          labelDe: 'Unter den Linden',
          description: 'Unter den Linden. Straight east-west boulevard linking Brandenburg Gate toward Museum Island.',
          descriptionDe: 'Unter den Linden. Gerade Ost-West-Achse vom Brandenburger Tor Richtung Museumsinsel.',
          role: 'path',
          material: 'paper',
          bbox: { minX: 190, minY: 340, maxX: 578, maxY: 384 },
          centroid: { x: 384, y: 362 },
          pathIds: ['unter_den_linden', 'station_btor'],
          clockBearing: '6 o clock',
        },
      ],
      overviewSummary:
        'Pre-walk cognitive study map of Berlin Mitte linking Brandenburg Gate, Reichstag, the Spree River, Museum Island and Alexanderplatz. Not for live street crossing.',
      overviewSummaryDe:
        'Vorab-Orientierungskarte für Berlin-Mitte mit Brandenburger Tor, Reichstag, Spree, Museumsinsel und Alexanderplatz. Nicht für die Live-Straßenquerung.',
      citations: [
        {
          title: 'BVG Barrier-Free Travel and Elevator Status',
          url: 'https://www.bvg.de/en/connections/barrier-free-travel',
          snippet: 'Official Berlin U-Bahn step-free routing and live elevator status portal.',
        },
        {
          title: 'S-Bahn Berlin Aufzug- und Fahrtreppenstatus',
          url: 'https://sbahn.berlin/fahren/barrierefrei-unterwegs/',
          snippet: 'Real-time elevator availability across central Berlin S-Bahn interchanges.',
        },
      ],
      transitAlerts: [
        {
          station: 'S+U Brandenburger Tor',
          line: 'U5 / S1 / S2',
          status: 'operational',
          summary: 'South platform elevator operational. Confirm live status on BVG before departure.',
          sourceUrl: 'https://www.bvg.de/en/connections/barrier-free-travel',
          fetchedAt: SEED_TIMESTAMP,
        },
        {
          station: 'S+U Alexanderplatz',
          line: 'U2 / U5 / U8',
          status: 'caution',
          summary: 'U2 transfer mezzanine elevator under periodic inspection; use U5 main hall lift as backup.',
          sourceUrl: 'https://www.bvg.de/en/connections/barrier-free-travel',
          fetchedAt: SEED_TIMESTAMP,
        },
      ],
    },

    // 4. HERO: Berlin & Germany Renewable Energy Line Chart (256-pt sorted chartLut + comparisonMarkers)
    {
      slug: 'renewable-chart',
      title: 'Berlin renewable energy growth 2016 to 2026',
      titleDe: 'Ausbau erneuerbarer Energien in Berlin 2016 bis 2026',
      prompt:
        'line chart of Berlin solar and renewable electricity share growth: 2016 32%, 2018 38%, 2020 46%, 2022 49%, 2024 58%, 2026 63%',
      espressoLivePrompt:
        'line chart of Berlin renewable electricity share growth: 2016 32%, 2018 38%, 2020 46%, 2022 49%, 2024 58%, 2026 63%',
      kind: 'chart',
      category: 'charts',
      language: 'en',
      liveLabels: false,
      livePhoto: false,
      mode: 'chart',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="560" viewBox="0 0 800 560" role="img" aria-label="Line chart of renewable electricity share rising from 31.6 percent in 2016 to 62.4 percent in 2026">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="560" fill="#FFFFFF" />',
        '  <rect id="band_early" x="100" y="72" width="180" height="396" fill="#F5F5F5" fill-opacity="0.45" />',
        '  <rect id="band_mid" x="280" y="72" width="220" height="396" fill="#EFF0ED" fill-opacity="0.45" />',
        '  <rect id="band_peak" x="500" y="72" width="220" height="396" fill="#FFCF22" fill-opacity="0.16" />',
        '  <line id="grid_30" x1="100" y1="368" x2="720" y2="368" stroke="#8C8C8C" stroke-width="1" />',
        '  <line id="grid_45" x1="100" y1="268" x2="720" y2="268" stroke="#8C8C8C" stroke-width="1" />',
        '  <line id="grid_60" x1="100" y1="168" x2="720" y2="168" stroke="#8C8C8C" stroke-width="1" />',
        '  <line id="y_axis" x1="100" y1="72" x2="100" y2="468" stroke="#000000" stroke-width="3.5" />',
        '  <line id="x_axis" x1="100" y1="468" x2="720" y2="468" stroke="#000000" stroke-width="3.5" />',
        '  <polyline id="series_curve" points="100,420 160,396 220,374 280,342 340,304 400,318 460,274 520,232 580,184 640,146 700,112" fill="none" stroke="#000000" stroke-width="6" stroke-linejoin="miter" />',
        '  <circle id="pt_2016" cx="100" cy="420" r="8" fill="#000000" />',
        '  <circle id="pt_2020" cx="340" cy="304" r="8" fill="#000000" />',
        '  <circle id="pt_2024" cx="580" cy="184" r="9" fill="#20231F" />',
        '  <circle id="pt_2026" cx="700" cy="112" r="11" fill="#FFCF22" stroke="#000000" stroke-width="3.5" />',
        '  <text id="lbl_title" x="100" y="44" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Renewable Electricity Share (%)</text>',
        '  <text id="lbl_y32" x="44" y="426" font-family="Saans, Inter, sans-serif" font-size="16" fill="#000000">32%</text>',
        '  <text id="lbl_y48" x="44" y="274" font-family="Saans, Inter, sans-serif" font-size="16" fill="#000000">48%</text>',
        '  <text id="lbl_y62" x="44" y="118" font-family="Saans, Inter, sans-serif" font-size="16" fill="#000000">62%</text>',
        '  <text id="lbl_2016" x="84" y="502" font-family="Saans, Inter, sans-serif" font-size="16" fill="#000000">2016</text>',
        '  <text id="lbl_2020" x="322" y="502" font-family="Saans, Inter, sans-serif" font-size="16" fill="#000000">2020</text>',
        '  <text id="lbl_2024" x="562" y="502" font-family="Saans, Inter, sans-serif" font-size="16" fill="#000000">2024</text>',
        '  <text id="lbl_2026" x="680" y="502" font-family="Saans, Inter, sans-serif" font-size="16" fill="#000000">2026</text>',
        '</svg>',
      ].join('\n'),
      flowPaths: [],
      strings: [],
      chartRawPoints: [
        { x: 100, y: 420 },
        { x: 160, y: 396 },
        { x: 220, y: 374 },
        { x: 280, y: 342 },
        { x: 340, y: 304 },
        { x: 400, y: 318 },
        { x: 460, y: 274 },
        { x: 520, y: 232 },
        { x: 580, y: 184 },
        { x: 640, y: 146 },
        { x: 700, y: 112 },
      ],
      comparisonMarkers: [
        {
          id: 'marker-2024-verified',
          xNorm: 0.725,
          yNorm: 0.329,
          label: '2024 German grid milestone',
          valueText: '59.0 percent',
          sourceUrl: 'https://www.energy-charts.info/',
          sourceTitle: 'Fraunhofer ISE Energy-Charts',
        },
        {
          id: 'marker-2026-target',
          xNorm: 0.875,
          yNorm: 0.2,
          label: '2026 Berlin Solar Masterplan track',
          valueText: '62.4 percent',
          sourceUrl: 'https://www.berlin.de/sen/wirtschaft/energie/solarcity/',
          sourceTitle: 'Berlin Masterplan Solarcity',
        },
      ],
      regions: [
        {
          id: 'baseline-2016',
          label: '2016 Baseline 32 Percent',
          labelDe: '2016 Basis 32 Prozent',
          description: 'Left third of the chart showing renewable share starting near 32 percent in 2016.',
          descriptionDe: 'Linkes Drittel mit Startwert rund 32 Prozent erneuerbarem Strom im Jahr 2016.',
          role: 'region',
          material: 'paper',
          bbox: { minX: 100, minY: 72, maxX: 280, maxY: 468 },
          centroid: { x: 190, y: 374 },
          pathIds: ['band_early', 'pt_2016'],
          clockBearing: '9 o clock',
        },
        {
          id: 'mid-2020',
          label: '2020 to 2022 Transition',
          labelDe: '2020 bis 2022 Übergang',
          description: 'Middle band reaching 46 percent in 2020 with a brief dip in 2021 before resuming growth.',
          descriptionDe: 'Mittlerer Bereich mit 46 Prozent im Jahr 2020 und kurzer Delle 2021 vor neuem Anstieg.',
          role: 'region',
          material: 'paper',
          bbox: { minX: 280, minY: 72, maxX: 500, maxY: 468 },
          centroid: { x: 390, y: 304 },
          pathIds: ['band_mid', 'pt_2020'],
          clockBearing: 'center',
        },
        {
          id: 'peak-2026',
          label: '2024 to 2026 Acceleration Peak',
          labelDe: '2024 bis 2026 Spitzenwert',
          description: 'Right band where rapid Berlin rooftop solar and wind additions lift the curve to 62.4 percent.',
          descriptionDe: 'Rechter Bereich mit starkem Solar- und Windausbau bis auf 62,4 Prozent.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 500, minY: 72, maxX: 720, maxY: 468 },
          centroid: { x: 700, y: 112 },
          pathIds: ['band_peak', 'pt_2024', 'pt_2026', 'series_curve'],
          clockBearing: '2 o clock',
        },
      ],
      overviewSummary:
        'Line chart of renewable electricity growth rising left to right from 32 percent in 2016 to 62.4 percent in 2026. Sweep horizontally for continuous pitch sonification.',
      overviewSummaryDe:
        'Liniendiagramm des Wachstums erneuerbarer Energien von 32 Prozent 2016 auf 62,4 Prozent 2026. Waagerechtes Streichen erzeugt eine kontinuierliche Tonhöhenkurve.',
      citations: [
        {
          title: 'Fraunhofer ISE Energy-Charts',
          url: 'https://www.energy-charts.info/',
          snippet: 'Public net electricity generation share of renewable sources across Germany.',
          publishedDate: '2026',
        },
        {
          title: 'Berlin Masterplan Solarcity',
          url: 'https://www.berlin.de/sen/wirtschaft/energie/solarcity/',
          snippet: 'Berlin municipal solar expansion milestones and rooftop generation tracking.',
          publishedDate: '2026',
        },
      ],
    },

    // 5. Brandenburg Gate
    {
      slug: 'brandenburg-gate',
      title: 'Brandenburg Gate front elevation',
      titleDe: 'Brandenburger Tor Frontansicht',
      prompt: 'the Brandenburg Gate',
      espressoLivePrompt: 'the Brandenburg Gate',
      kind: 'drawing',
      category: 'landmarks',
      language: 'en',
      mode: 'static',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600" role="img" aria-label="Architectural front elevation of the Brandenburg Gate with Quadriga, attic, six Doric columns and side pavilions">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="600" fill="#FFFFFF" />',
        '  <g id="quadriga_group">',
        '    <path id="quadriga_crown" d="M 326 168 L 352 104 L 400 84 L 448 104 L 474 168 Z" fill="#FFCF22" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_quadriga" x="356" y="68" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Quadriga</text>',
        '  </g>',
        '  <g id="attic_group">',
        '    <rect id="attic_block" x="274" y="168" width="252" height="58" fill="#EFF0ED" stroke="#000000" stroke-width="4" />',
        '    <rect id="entablature_bar" x="150" y="226" width="500" height="46" fill="#D3D9D3" stroke="#000000" stroke-width="4.5" />',
        '    <text id="lbl_entablature" x="336" y="255" font-family="Saans, Inter, sans-serif" font-size="18" fill="#000000">Entablature</text>',
        '  </g>',
        '  <g id="columns_group">',
        '    <rect id="col_1" x="176" y="272" width="32" height="236" fill="#F8F9F7" stroke="#000000" stroke-width="4" />',
        '    <rect id="col_2" x="256" y="272" width="32" height="236" fill="#F8F9F7" stroke="#000000" stroke-width="4" />',
        '    <rect id="col_3" x="336" y="272" width="32" height="236" fill="#F8F9F7" stroke="#000000" stroke-width="4" />',
        '    <rect id="col_4" x="432" y="272" width="32" height="236" fill="#F8F9F7" stroke="#000000" stroke-width="4" />',
        '    <rect id="col_5" x="512" y="272" width="32" height="236" fill="#F8F9F7" stroke="#000000" stroke-width="4" />',
        '    <rect id="col_6" x="592" y="272" width="32" height="236" fill="#F8F9F7" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_columns" x="334" y="544" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Six Doric Columns</text>',
        '  </g>',
        '  <g id="pavilions_group">',
        '    <rect id="pavilion_west" x="56" y="346" width="94" height="162" fill="#EFF0ED" stroke="#000000" stroke-width="3.5" />',
        '    <rect id="pavilion_east" x="650" y="346" width="94" height="162" fill="#EFF0ED" stroke="#000000" stroke-width="3.5" />',
        '    <line id="plinth_base" x1="40" y1="508" x2="760" y2="508" stroke="#000000" stroke-width="5" />',
        '  </g>',
        '</svg>',
      ].join('\n'),
      flowPaths: [],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'quadriga',
          label: 'Quadriga',
          labelDe: 'Quadriga',
          description: 'Bronze four-horse chariot statue crowning the exact center at 12 o clock.',
          descriptionDe: 'Bronzeskulptur des Viergespanns exakt in der oberen Mitte auf 12 Uhr.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 326, minY: 84, maxX: 474, maxY: 168 },
          centroid: { x: 400, y: 126 },
          pathIds: ['quadriga_crown'],
          clockBearing: '12 o clock',
        },
        {
          id: 'entablature',
          label: 'Attic and Entablature',
          labelDe: 'Attika und Gebälk',
          description: 'Wide horizontal sandstone beam spanning all six columns.',
          descriptionDe: 'Breiter waagerechter Sandsteinbalken über allen sechs Säulen.',
          role: 'contour',
          material: 'stone',
          bbox: { minX: 150, minY: 168, maxX: 650, maxY: 272 },
          centroid: { x: 400, y: 226 },
          pathIds: ['attic_block', 'entablature_bar'],
          clockBearing: '12 o clock',
        },
        {
          id: 'doric-columns',
          label: 'Six Doric Columns',
          labelDe: 'Sechs dorische Säulen',
          description: 'Six vertical sandstone columns framing five passages, with the center passage slightly wider.',
          descriptionDe: 'Sechs senkrechte Säulen mit fünf Durchgängen, der mittlere Durchgang ist etwas breiter.',
          role: 'region',
          material: 'stone',
          bbox: { minX: 176, minY: 272, maxX: 624, maxY: 508 },
          centroid: { x: 400, y: 390 },
          pathIds: ['col_1', 'col_2', 'col_3', 'col_4', 'col_5', 'col_6'],
          clockBearing: 'center',
        },
        {
          id: 'side-pavilions',
          label: 'Side Pavilions',
          labelDe: 'Torhäuser',
          description: 'Symmetrical lower guard houses flanking the left and right ends of the gate.',
          descriptionDe: 'Symmetrische niedrigere Torhäuser am linken und rechten Rand.',
          role: 'region',
          material: 'stone',
          bbox: { minX: 56, minY: 346, maxX: 744, maxY: 508 },
          centroid: { x: 103, y: 427 },
          pathIds: ['pavilion_west', 'pavilion_east'],
          clockBearing: '9 o clock',
        },
      ],
      overviewSummary:
        'Symmetrical neoclassical elevation of the Brandenburg Gate with central bronze Quadriga, broad sandstone entablature, six vertical Doric columns and flanking pavilions.',
      overviewSummaryDe:
        'Symmetrische Frontansicht des Brandenburger Tors mit Quadriga, breitem Gebälk, sechs dorischen Säulen und seitlichen Torhäusern.',
      citations: [],
    },

    // 6. Berlin TV Tower
    {
      slug: 'berlin-tv-tower',
      title: 'Berlin TV Tower elevation',
      titleDe: 'Berliner Fernsehturm Aufriss',
      prompt: 'the Berlin TV Tower',
      espressoLivePrompt: 'the Berlin TV Tower',
      kind: 'drawing',
      category: 'landmarks',
      language: 'de',
      mode: 'static',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800" role="img" aria-label="Berliner Fernsehturm mit Antennenspitze, Stahlkugel, Betonschaft und Sockelbau">',
        '  <rect id="canvas_bg" x="0" y="0" width="600" height="800" fill="#FFFFFF" />',
        '  <g id="antenna_group">',
        '    <polygon id="antenna_spire" points="296,36 304,36 312,216 288,216" fill="#20231F" stroke="#000000" stroke-width="3.5" />',
        '    <text id="lbl_antenne" x="342" y="112" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Antennenspitze</text>',
        '  </g>',
        '  <g id="sphere_group">',
        '    <circle id="tower_sphere" cx="300" cy="288" r="76" fill="#FFCF22" fill-opacity="0.34" stroke="#000000" stroke-width="5" />',
        '    <line id="sphere_band" x1="226" y1="288" x2="374" y2="288" stroke="#000000" stroke-width="4" />',
        '    <text id="lbl_kugel" x="394" y="294" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Stahlkugel</text>',
        '  </g>',
        '  <g id="shaft_group">',
        '    <polygon id="concrete_shaft" points="280,364 320,364 338,676 262,676" fill="#EFF0ED" stroke="#000000" stroke-width="4.5" />',
        '    <text id="lbl_schaft" x="366" y="520" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Betonschaft</text>',
        '  </g>',
        '  <g id="pavilion_group">',
        '    <polygon id="base_pavilion" points="168,676 432,676 462,742 138,742" fill="#D3D9D3" stroke="#000000" stroke-width="4.5" />',
        '    <text id="lbl_sockel" x="360" y="778" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Sockelbau</text>',
        '  </g>',
        '</svg>',
      ].join('\n'),
      flowPaths: [],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'antennenspitze',
          label: 'Antenna Spire',
          labelDe: 'Antennenspitze',
          description: 'Slender 118-meter broadcast spire rising vertically from the top of the sphere.',
          descriptionDe: 'Schlanke 118 Meter hohe Antennenspitze über der Kugel bis auf 368 Meter Gesamthöhe.',
          role: 'path',
          material: 'metal',
          bbox: { minX: 288, minY: 36, maxX: 312, maxY: 216 },
          centroid: { x: 300, y: 126 },
          pathIds: ['antenna_spire'],
          clockBearing: '12 o clock',
        },
        {
          id: 'stahlkugel',
          label: 'Observation Sphere',
          labelDe: 'Stahlkugel',
          description: 'Faceted stainless-steel sphere housing the observation deck at 203 meters and rotating cafe.',
          descriptionDe: 'Facettierte Edelstahlkugel mit Aussichtsetage auf 203 Metern und Drehrestaurant.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 224, minY: 212, maxX: 376, maxY: 364 },
          centroid: { x: 300, y: 288 },
          pathIds: ['tower_sphere', 'sphere_band'],
          clockBearing: '12 o clock',
        },
        {
          id: 'betonschaft',
          label: 'Tapered Concrete Shaft',
          labelDe: 'Betonschaft',
          description: 'Tall vertical reinforced concrete shaft widening smoothly toward the base.',
          descriptionDe: 'Hoher, nach unten leicht breiter werdender Betonschaft mit Aufzügen im Kern.',
          role: 'region',
          material: 'stone',
          bbox: { minX: 262, minY: 364, maxX: 338, maxY: 676 },
          centroid: { x: 300, y: 520 },
          pathIds: ['concrete_shaft'],
          clockBearing: '6 o clock',
        },
        {
          id: 'sockelbau',
          label: 'Entrance Pavilion',
          labelDe: 'Sockelbau',
          description: 'Folded-roof ground pavilion anchoring the tower at Alexanderplatz.',
          descriptionDe: 'Eingangspavillon mit gefaltetem Dach am Fuß des Turms am Alexanderplatz.',
          role: 'region',
          material: 'stone',
          bbox: { minX: 138, minY: 676, maxX: 462, maxY: 742 },
          centroid: { x: 300, y: 709 },
          pathIds: ['base_pavilion'],
          clockBearing: '6 o clock',
        },
      ],
      overviewSummary:
        'Vertical elevation of the 368-meter Berlin TV Tower from flared ground pavilion up the tapered concrete shaft to the steel sphere and broadcast antenna.',
      overviewSummaryDe:
        'Aufriss des 368 Meter hohen Berliner Fernsehturms vom Sockelbau über den Betonschaft zur Stahlkugel und Antennenspitze.',
      citations: [],
    },

    // 7. Plant Cell
    {
      slug: 'plant-cell',
      title: 'Labelled plant cell cross-section',
      titleDe: 'Pflanzenzelle im Querschnitt',
      prompt: 'a labelled plant cell',
      espressoLivePrompt: 'a labelled plant cell',
      kind: 'diagram',
      category: 'stem',
      language: 'en',
      mode: 'static',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="640" viewBox="0 0 800 640" role="img" aria-label="Labelled plant cell cross-section with cell wall, vacuole, nucleus, chloroplasts and mitochondrion">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="640" fill="#FFFFFF" />',
        '  <polygon id="cell_wall" points="160,64 640,64 720,176 720,464 640,576 160,576 80,464 80,176" fill="#EFF0ED" stroke="#000000" stroke-width="8" />',
        '  <polygon id="cell_membrane" points="178,86 622,86 694,186 694,454 622,554 178,554 106,454 106,186" fill="#F8F9F7" stroke="#000000" stroke-width="3" />',
        '  <path id="central_vacuole" d="M 224 224 C 246 158 468 156 508 230 C 542 292 522 454 440 480 C 334 514 198 464 206 336 C 210 278 214 252 224 224 Z" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
        '  <circle id="nucleus_outer" cx="586" cy="236" r="68" fill="#FFCF22" fill-opacity="0.38" stroke="#000000" stroke-width="4.5" />',
        '  <circle id="nucleolus_core" cx="586" cy="236" r="22" fill="#20231F" />',
        '  <ellipse id="chloroplast_1" cx="220" cy="146" rx="44" ry="22" fill="#62706A" stroke="#000000" stroke-width="3.5" />',
        '  <ellipse id="chloroplast_2" cx="584" cy="434" rx="46" ry="22" fill="#62706A" stroke="#000000" stroke-width="3.5" />',
        '  <ellipse id="mitochondrion" cx="356" cy="128" rx="46" ry="20" fill="#E7B742" fill-opacity="0.45" stroke="#000000" stroke-width="3.5" />',
        '  <text id="lbl_wall" x="116" y="48" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Cell Wall</text>',
        '  <text id="lbl_vacuole" x="284" y="346" font-family="Saans, Inter, sans-serif" font-size="21" fill="#000000">Central Vacuole</text>',
        '  <text id="lbl_nucleus" x="546" y="328" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Nucleus</text>',
        '  <text id="lbl_chloroplast" x="518" y="484" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Chloroplast</text>',
        '  <text id="lbl_mito" x="304" y="164" font-family="Saans, Inter, sans-serif" font-size="18" fill="#000000">Mitochondrion</text>',
        '</svg>',
      ].join('\n'),
      flowPaths: [],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'cell-wall',
          label: 'Cell Wall',
          labelDe: 'Zellwand',
          description: 'Rigid octagonal outer cellulose boundary giving the plant cell structural shape.',
          descriptionDe: 'Starre achteckige Zellulosewand, die der Pflanzenzelle ihre feste Form gibt.',
          role: 'contour',
          material: 'wood',
          bbox: { minX: 80, minY: 64, maxX: 720, maxY: 576 },
          centroid: { x: 400, y: 320 },
          pathIds: ['cell_wall', 'cell_membrane'],
          clockBearing: 'perimeter',
        },
        {
          id: 'central-vacuole',
          label: 'Central Vacuole',
          labelDe: 'Zentralvakuole',
          description: 'Large fluid-filled sac occupying the center-left, maintaining internal water pressure.',
          descriptionDe: 'Großer flüssigkeitsgefüllter Raum links in der Mitte für den Zelldruck.',
          role: 'region',
          material: 'water',
          bbox: { minX: 206, minY: 158, maxX: 526, maxY: 492 },
          centroid: { x: 360, y: 332 },
          pathIds: ['central_vacuole'],
          clockBearing: 'center',
        },
        {
          id: 'nucleus',
          label: 'Nucleus',
          labelDe: 'Zellkern',
          description: 'Dense circular control center at 2 o clock holding genetic DNA and inner nucleolus.',
          descriptionDe: 'Runder Zellkern auf 2 Uhr mit Erbgut und dunklem Kernkörperchen.',
          role: 'poi',
          material: 'organic',
          bbox: { minX: 518, minY: 168, maxX: 654, maxY: 304 },
          centroid: { x: 586, y: 236 },
          pathIds: ['nucleus_outer', 'nucleolus_core'],
          clockBearing: '2 o clock',
        },
        {
          id: 'chloroplasts',
          label: 'Chloroplasts',
          labelDe: 'Chloroplasten',
          description: 'Oval photosynthetic organelles converting sunlight into chemical energy.',
          descriptionDe: 'Ovale Organellen für die Photosynthese am oberen linken und unteren rechten Rand.',
          role: 'poi',
          material: 'organic',
          bbox: { minX: 176, minY: 124, maxX: 630, maxY: 456 },
          centroid: { x: 584, y: 434 },
          pathIds: ['chloroplast_1', 'chloroplast_2'],
          clockBearing: '5 o clock',
        },
        {
          id: 'mitochondrion',
          label: 'Mitochondrion',
          labelDe: 'Mitochondrium',
          description: 'Bean-shaped powerhouse organelle at 12 o clock driving cellular respiration.',
          descriptionDe: 'Bohnenförmiges Kraftwerk auf 12 Uhr für die Zellatmung.',
          role: 'poi',
          material: 'organic',
          bbox: { minX: 310, minY: 108, maxX: 402, maxY: 148 },
          centroid: { x: 356, y: 128 },
          pathIds: ['mitochondrion'],
          clockBearing: '12 o clock',
        },
      ],
      overviewSummary:
        'Cross-section of a plant cell framed by a thick octagonal cell wall, enclosing a large central vacuole, circular nucleus at 2 o clock, chloroplasts and mitochondrion.',
      overviewSummaryDe:
        'Querschnitt einer Pflanzenzelle mit fester achteckiger Zellwand, großer Zentralvakuole, Zellkern auf 2 Uhr, Chloroplasten und Mitochondrium.',
      citations: [],
    },

    // 8. Solar System
    {
      slug: 'solar-system',
      title: 'Solar system orbital map',
      titleDe: 'Sonnensystem Bahnkarte',
      prompt: 'the solar system',
      espressoLivePrompt: 'the solar system',
      kind: 'diagram',
      category: 'stem',
      language: 'en',
      mode: 'static',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="540" viewBox="0 0 800 540" role="img" aria-label="Solar system diagram showing the Sun on the left and eight planetary orbits extending right">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="540" fill="#FFFFFF" />',
        '  <circle id="sun_disc" cx="62" cy="270" r="88" fill="#FFCF22" stroke="#000000" stroke-width="5" />',
        '  <path id="orbit_earth" d="M 274 52 A 240 240 0 0 1 274 488" fill="none" stroke="#8C8C8C" stroke-width="2" />',
        '  <path id="orbit_jupiter" d="M 448 30 A 410 410 0 0 1 448 510" fill="none" stroke="#8C8C8C" stroke-width="2" />',
        '  <path id="orbit_saturn" d="M 566 24 A 520 520 0 0 1 566 516" fill="none" stroke="#8C8C8C" stroke-width="2" />',
        '  <path id="orbit_neptune" d="M 730 24 A 690 690 0 0 1 730 516" fill="none" stroke="#8C8C8C" stroke-width="2" />',
        '  <circle id="planet_mercury" cx="196" cy="270" r="9" fill="#20231F" />',
        '  <circle id="planet_venus" cx="236" cy="270" r="14" fill="#EFF0ED" stroke="#000000" stroke-width="3" />',
        '  <circle id="planet_earth" cx="288" cy="270" r="16" fill="#62706A" stroke="#000000" stroke-width="3.5" />',
        '  <circle id="planet_mars" cx="338" cy="270" r="12" fill="#E7B742" stroke="#000000" stroke-width="3" />',
        '  <circle id="planet_jupiter" cx="462" cy="270" r="42" fill="#EFF0ED" stroke="#000000" stroke-width="4.5" />',
        '  <ellipse id="saturn_ring" cx="582" cy="270" rx="54" ry="15" fill="none" stroke="#000000" stroke-width="3.5" />',
        '  <circle id="planet_saturn" cx="582" cy="270" r="32" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
        '  <circle id="planet_uranus" cx="672" cy="270" r="20" fill="#EFF0ED" stroke="#000000" stroke-width="3.5" />',
        '  <circle id="planet_neptune" cx="742" cy="270" r="20" fill="#20231F" stroke="#000000" stroke-width="3.5" />',
        '  <text id="lbl_sun" x="48" y="400" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">Sun</text>',
        '  <text id="lbl_earth" x="262" y="320" font-family="Saans, Inter, sans-serif" font-size="18" fill="#000000">Earth</text>',
        '  <text id="lbl_jupiter" x="428" y="346" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Jupiter</text>',
        '  <text id="lbl_saturn" x="550" y="346" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Saturn</text>',
        '  <text id="lbl_neptune" x="700" y="324" font-family="Saans, Inter, sans-serif" font-size="18" fill="#000000">Neptune</text>',
        '</svg>',
      ].join('\n'),
      flowPaths: [],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'sun',
          label: 'Sun',
          labelDe: 'Sonne',
          description: 'Central star anchoring the left edge at 9 o clock, vastly larger than all planets.',
          descriptionDe: 'Zentralstern am linken Rand auf 9 Uhr, weitaus größer als alle Planeten.',
          role: 'poi',
          material: 'hazard',
          bbox: { minX: 0, minY: 182, maxX: 150, maxY: 358 },
          centroid: { x: 75, y: 270 },
          pathIds: ['sun_disc'],
          clockBearing: '9 o clock',
        },
        {
          id: 'inner-planets',
          label: 'Inner Rocky Planets',
          labelDe: 'Innere Gesteinsplaneten',
          description: 'Compact cluster of Mercury, Venus, Earth and Mars orbiting closest to the Sun.',
          descriptionDe: 'Kompakte Gruppe aus Merkur, Venus, Erde und Mars nahe der Sonne.',
          role: 'region',
          material: 'stone',
          bbox: { minX: 186, minY: 254, maxX: 350, maxY: 286 },
          centroid: { x: 288, y: 270 },
          pathIds: ['planet_mercury', 'planet_venus', 'planet_earth', 'planet_mars', 'orbit_earth'],
          clockBearing: '9 o clock',
        },
        {
          id: 'jupiter',
          label: 'Jupiter',
          labelDe: 'Jupiter',
          description: 'Largest planet in the solar system positioned right of center.',
          descriptionDe: 'Größter Gasplanet des Sonnensystems rechts der Mitte.',
          role: 'poi',
          material: 'smooth',
          bbox: { minX: 420, minY: 228, maxX: 504, maxY: 312 },
          centroid: { x: 462, y: 270 },
          pathIds: ['planet_jupiter', 'orbit_jupiter'],
          clockBearing: '3 o clock',
        },
        {
          id: 'saturn',
          label: 'Saturn with Rings',
          labelDe: 'Saturn mit Ringen',
          description: 'Second largest gas giant distinguished by a wide horizontal ring ellipse.',
          descriptionDe: 'Zweitgrößter Gasplanet mit markanter waagerechter Ringellipse.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 528, minY: 238, maxX: 636, maxY: 302 },
          centroid: { x: 582, y: 270 },
          pathIds: ['planet_saturn', 'saturn_ring', 'orbit_saturn'],
          clockBearing: '3 o clock',
        },
        {
          id: 'ice-giants',
          label: 'Uranus and Neptune',
          labelDe: 'Uranus und Neptun',
          description: 'Outer ice giants positioned near the far right edge at 3 o clock.',
          descriptionDe: 'Äußere Eisriesen am rechten Rand auf 3 Uhr.',
          role: 'region',
          material: 'water',
          bbox: { minX: 652, minY: 250, maxX: 762, maxY: 290 },
          centroid: { x: 707, y: 270 },
          pathIds: ['planet_uranus', 'planet_neptune', 'orbit_neptune'],
          clockBearing: '3 o clock',
        },
      ],
      overviewSummary:
        'Left-to-right orbital diagram of the solar system from the Sun through Mercury, Venus, Earth and Mars to Jupiter, ringed Saturn, Uranus and Neptune.',
      overviewSummaryDe:
        'Bahnkarte des Sonnensystems von links nach rechts: Sonne, vier innere Gesteinsplaneten, Jupiter, Saturn mit Ringen sowie Uranus und Neptun.',
      citations: [],
    },

    // 9. Espresso Machine
    {
      slug: 'espresso-machine',
      title: 'Espresso machine anatomy',
      titleDe: 'Espressomaschine Aufbau',
      prompt: 'an espresso machine',
      espressoLivePrompt: 'an espresso machine',
      kind: 'drawing',
      category: 'objects',
      language: 'en',
      mode: 'static',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="720" viewBox="0 0 800 720" role="img" aria-label="Labelled espresso machine showing cup warmer, pressure gauge, group head, portafilter, steam wand and drip tray">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="720" fill="#FFFFFF" />',
        '  <rect id="machine_chassis" x="180" y="136" width="440" height="464" fill="#EFF0ED" stroke="#000000" stroke-width="5" />',
        '  <rect id="cup_warmer" x="196" y="102" width="408" height="34" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
        '  <circle id="pressure_gauge" cx="276" cy="224" r="40" fill="#FFFFFF" stroke="#000000" stroke-width="4" />',
        '  <line id="gauge_needle" x1="276" y1="224" x2="300" y2="202" stroke="#000000" stroke-width="3.5" />',
        '  <rect id="group_head" x="358" y="256" width="124" height="74" fill="#20231F" stroke="#000000" stroke-width="4" />',
        '  <rect id="portafilter_basket" x="372" y="330" width="96" height="42" fill="#FFCF22" stroke="#000000" stroke-width="4" />',
        '  <rect id="portafilter_handle" x="468" y="340" width="214" height="24" fill="#20231F" stroke="#000000" stroke-width="3.5" />',
        '  <path id="steam_wand" d="M 248 290 L 210 382 L 222 478" fill="none" stroke="#000000" stroke-width="8" stroke-linecap="square" />',
        '  <rect id="espresso_cup" x="382" y="458" width="76" height="72" fill="#FFFFFF" stroke="#000000" stroke-width="4" />',
        '  <rect id="drip_tray" x="164" y="532" width="472" height="74" fill="#D3D9D3" stroke="#000000" stroke-width="5" />',
        '  <text id="lbl_warmer" x="328" y="84" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Cup Warmer</text>',
        '  <text id="lbl_gauge" x="46" y="230" font-family="Saans, Inter, sans-serif" font-size="18" fill="#000000">Pressure Gauge</text>',
        '  <text id="lbl_portafilter" x="536" y="320" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Portafilter</text>',
        '  <text id="lbl_steam" x="52" y="434" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Steam Wand</text>',
        '  <text id="lbl_tray" x="348" y="648" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Drip Tray</text>',
        '</svg>',
      ].join('\n'),
      flowPaths: [],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'cup-warmer',
          label: 'Cup Warmer',
          labelDe: 'Tassenwärmer',
          description: 'Flat heated tray along the top deck at 12 o clock.',
          descriptionDe: 'Flache beheizte Ablage oben auf 12 Uhr zum Vorwärmen der Tassen.',
          role: 'region',
          material: 'metal',
          bbox: { minX: 196, minY: 102, maxX: 604, maxY: 136 },
          centroid: { x: 400, y: 119 },
          pathIds: ['cup_warmer'],
          clockBearing: '12 o clock',
        },
        {
          id: 'pressure-gauge',
          label: 'Pressure Gauge',
          labelDe: 'Manometer',
          description: 'Circular nine-bar pressure dial on the upper left front face.',
          descriptionDe: 'Rundes 9-Bar-Manometer oben links an der Vorderseite.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 236, minY: 184, maxX: 316, maxY: 264 },
          centroid: { x: 276, y: 224 },
          pathIds: ['pressure_gauge', 'gauge_needle'],
          clockBearing: '10 o clock',
        },
        {
          id: 'portafilter',
          label: 'Group Head and Portafilter',
          labelDe: 'Brühgruppe und Siebträger',
          description: 'Central extraction head with locked filter basket and long handle extending right at 3 o clock.',
          descriptionDe: 'Zentrale Brühgruppe mit Siebträger und langem Griff nach rechts auf 3 Uhr.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 358, minY: 256, maxX: 682, maxY: 372 },
          centroid: { x: 486, y: 332 },
          pathIds: ['group_head', 'portafilter_basket', 'portafilter_handle'],
          clockBearing: '3 o clock',
        },
        {
          id: 'steam-wand',
          label: 'Steam Wand',
          labelDe: 'Dampflanze',
          description: 'Angled stainless steel steam pipe descending along the left side. Hot surface in real use.',
          descriptionDe: 'Abgewinkelte Dampflanze an der linken Seite. Im Betrieb sehr heiß.',
          role: 'hazard_hot',
          material: 'hazard',
          bbox: { minX: 204, minY: 290, maxX: 256, maxY: 482 },
          centroid: { x: 226, y: 384 },
          pathIds: ['steam_wand'],
          clockBearing: '8 o clock',
          hazardLevel: 'hot',
        },
        {
          id: 'drip-tray',
          label: 'Drip Tray and Cup',
          labelDe: 'Abtropfschale und Tasse',
          description: 'Wide base grille supporting the espresso cup directly below the group head.',
          descriptionDe: 'Breite Abtropfschale mit Espressotasse direkt unter dem Siebträger.',
          role: 'region',
          material: 'metal',
          bbox: { minX: 164, minY: 458, maxX: 636, maxY: 606 },
          centroid: { x: 400, y: 556 },
          pathIds: ['drip_tray', 'espresso_cup'],
          clockBearing: '6 o clock',
        },
      ],
      overviewSummary:
        'Front diagram of an espresso machine with heated cup deck, pressure gauge, angled hot steam wand on the left, central group head with right-extending portafilter and wide drip tray.',
      overviewSummaryDe:
        'Frontansicht einer Espressomaschine mit Tassenwärmer, Manometer, heißer Dampflanze links, Brühgruppe mit Siebträger nach rechts und Abtropfschale.',
      citations: [],
    },

    // 10. DNA Double Helix
    {
      slug: 'dna-double-helix',
      title: 'DNA double helix structure',
      titleDe: 'DNA-Doppelhelix Struktur',
      prompt: 'the DNA double helix, labelled',
      espressoLivePrompt: 'the DNA double helix, labelled',
      kind: 'diagram',
      category: 'stem',
      language: 'en',
      mode: 'static',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="700" viewBox="0 0 800 700" role="img" aria-label="DNA double helix showing two twisted sugar-phosphate backbones linked by A-T and C-G base pairs">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="700" fill="#FFFFFF" />',
        '  <line id="rung_1" x1="274" y1="116" x2="526" y2="116" stroke="#62706A" stroke-width="10" />',
        '  <line id="rung_2" x1="336" y1="186" x2="464" y2="186" stroke="#E7B742" stroke-width="10" />',
        '  <line id="rung_3" x1="336" y1="304" x2="464" y2="304" stroke="#62706A" stroke-width="10" />',
        '  <line id="rung_4" x1="274" y1="374" x2="526" y2="374" stroke="#E7B742" stroke-width="10" />',
        '  <line id="rung_5" x1="274" y1="454" x2="526" y2="454" stroke="#62706A" stroke-width="10" />',
        '  <line id="rung_6" x1="336" y1="534" x2="464" y2="534" stroke="#E7B742" stroke-width="10" />',
        '  <path id="strand_a" d="M 244 64 C 244 184 556 226 556 350 C 556 474 244 516 244 636" fill="none" stroke="#000000" stroke-width="14" stroke-linecap="square" />',
        '  <path id="strand_b" d="M 556 64 C 556 184 244 226 244 350 C 244 474 556 516 556 636" fill="none" stroke="#FFCF22" stroke-width="12" stroke-linecap="square" />',
        '  <text id="lbl_backbone" x="48" y="138" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Sugar-Phosphate Backbone</text>',
        '  <text id="lbl_at" x="576" y="122" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">A-T Base Pair</text>',
        '  <text id="lbl_cg" x="576" y="380" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">C-G Base Pair</text>',
        '  <text id="lbl_major" x="58" y="356" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Major Groove</text>',
        '</svg>',
      ].join('\n'),
      flowPaths: [],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'backbone-a',
          label: 'Primary Sugar-Phosphate Backbone',
          labelDe: 'Zucker-Phosphat-Rückgrat',
          description: 'Continuous outer rail weaving S-shaped from top left through center to bottom left.',
          descriptionDe: 'Durchgängiger Außenstrang in S-Form von oben links nach unten links.',
          role: 'path',
          material: 'stone',
          bbox: { minX: 236, minY: 64, maxX: 564, maxY: 636 },
          centroid: { x: 400, y: 350 },
          pathIds: ['strand_a'],
          clockBearing: '9 o clock',
        },
        {
          id: 'backbone-b',
          label: 'Complementary Backbone',
          labelDe: 'Gegenstrang',
          description: 'Antiparallel rail crossing symmetrically opposite the primary strand.',
          descriptionDe: 'Gegenläufiger Strang symmetrisch zum Hauptstrang.',
          role: 'path',
          material: 'metal',
          bbox: { minX: 236, minY: 64, maxX: 564, maxY: 636 },
          centroid: { x: 400, y: 350 },
          pathIds: ['strand_b'],
          clockBearing: '3 o clock',
        },
        {
          id: 'base-pairs',
          label: 'Base Pair Rungs',
          labelDe: 'Basenpaare A-T und C-G',
          description: 'Horizontal hydrogen-bonded rungs linking Adenine with Thymine and Cytosine with Guanine.',
          descriptionDe: 'Waagerechte Sprossen aus Adenin-Thymin und Cytosin-Guanin zwischen beiden Strängen.',
          role: 'region',
          material: 'organic',
          bbox: { minX: 274, minY: 110, maxX: 526, maxY: 540 },
          centroid: { x: 400, y: 330 },
          pathIds: ['rung_1', 'rung_2', 'rung_3', 'rung_4', 'rung_5', 'rung_6'],
          clockBearing: 'center',
        },
      ],
      overviewSummary:
        'Vertical DNA double helix with two antiparallel twisted backbones connected across the center by horizontal A-T and C-G base-pair rungs.',
      overviewSummaryDe:
        'Senkrechte DNA-Doppelhelix aus zwei gegenläufig gewundenen Rückgratsträngen und waagerechten Basenpaar-Sprossen.',
      citations: [],
    },

    // 11. Water Cycle
    {
      slug: 'water-cycle',
      title: 'The water cycle',
      titleDe: 'Der Wasserkreislauf',
      prompt: 'the water cycle',
      espressoLivePrompt: 'the water cycle',
      kind: 'diagram',
      category: 'stem',
      language: 'en',
      mode: 'static',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600" role="img" aria-label="Textbook diagram of the water cycle with sun, evaporation, condensation cloud, precipitation over mountains, runoff and ocean">',
        '  <rect id="canvas_bg" x="0" y="0" width="800" height="600" fill="#FFFFFF" />',
        '  <circle id="sun_orb" cx="122" cy="112" r="54" fill="#FFCF22" stroke="#000000" stroke-width="4" />',
        '  <path id="cloud_bank" d="M 380 158 C 352 158 340 120 374 106 C 384 68 446 60 474 90 C 508 64 574 78 584 114 C 622 120 620 162 586 164 Z" fill="#EFF0ED" stroke="#000000" stroke-width="4" />',
        '  <polygon id="mountain_ridge" points="452,438 584,234 746,438" fill="#D3D9D3" stroke="#000000" stroke-width="4.5" />',
        '  <rect id="ocean_basin" x="34" y="438" width="438" height="124" fill="#62706A" fill-opacity="0.32" stroke="#000000" stroke-width="4.5" />',
        '  <path id="evaporation_path" d="M 196 420 C 196 340 232 276 294 214" fill="none" stroke="#000000" stroke-width="4" stroke-dasharray="10 8" />',
        '  <path id="rain_lines" d="M 484 182 L 474 238 M 526 182 L 516 238 M 568 182 L 558 238" fill="none" stroke="#000000" stroke-width="4" />',
        '  <path id="runoff_stream" d="M 556 306 C 514 358 486 400 444 438" fill="none" stroke="#000000" stroke-width="6" />',
        '  <text id="lbl_sun" x="98" y="192" font-family="Saans, Inter, sans-serif" font-size="18" fill="#000000">Sun</text>',
        '  <text id="lbl_evap" x="122" y="318" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Evaporation</text>',
        '  <text id="lbl_cond" x="424" y="132" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Condensation</text>',
        '  <text id="lbl_precip" x="598" y="210" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Precipitation</text>',
        '  <text id="lbl_runoff" x="546" y="408" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Runoff</text>',
        '  <text id="lbl_ocean" x="196" y="508" font-family="Saans, Inter, sans-serif" font-size="21" fill="#000000">Ocean Collection</text>',
        '</svg>',
      ].join('\n'),
      flowPaths: [
        {
          id: 'flow-evap-loop',
          regionId: 'evaporation',
          d: 'M 196 420 C 196 340 232 276 294 214 C 344 166 392 146 462 132',
          baseBpm: 60,
          directionLabel: 'Water vapor rising from warm ocean up into cooling clouds',
          color: '#FFCF22',
        },
        {
          id: 'flow-runoff-return',
          regionId: 'runoff',
          d: 'M 556 306 C 514 358 486 400 444 438',
          baseBpm: 60,
          directionLabel: 'Mountain rainfall flowing back into the ocean basin',
          color: '#62706A',
        },
      ],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'sun',
          label: 'Sun',
          labelDe: 'Sonne',
          description: 'Solar heat source at 10 o clock warming surface water to drive evaporation.',
          descriptionDe: 'Sonne auf 10 Uhr als Wärmequelle für die Verdunstung.',
          role: 'poi',
          material: 'hazard',
          bbox: { minX: 68, minY: 58, maxX: 176, maxY: 166 },
          centroid: { x: 122, y: 112 },
          pathIds: ['sun_orb'],
          clockBearing: '10 o clock',
        },
        {
          id: 'evaporation',
          label: 'Evaporation',
          labelDe: 'Verdunstung',
          description: 'Rising vapor trajectory curving upward and right from the ocean surface.',
          descriptionDe: 'Aufsteigender Wasserdampf vom Meer Richtung Wolken.',
          role: 'flow',
          material: 'water',
          bbox: { minX: 188, minY: 214, maxX: 300, maxY: 420 },
          centroid: { x: 240, y: 318 },
          pathIds: ['evaporation_path'],
          clockBearing: '9 o clock',
        },
        {
          id: 'condensation',
          label: 'Condensation Cloud',
          labelDe: 'Kondensation',
          description: 'Cloud formation at 1 o clock where cooling vapor condenses into droplets.',
          descriptionDe: 'Wolkenbildung auf 1 Uhr durch Abkühlung des Wasserdampfs.',
          role: 'region',
          material: 'smooth',
          bbox: { minX: 348, minY: 70, maxX: 616, maxY: 164 },
          centroid: { x: 482, y: 118 },
          pathIds: ['cloud_bank'],
          clockBearing: '1 o clock',
        },
        {
          id: 'runoff',
          label: 'Mountain Precipitation and Runoff',
          labelDe: 'Niederschlag und Abfluss',
          description: 'Rainfall descending onto the eastern mountain peak and streaming back down to the sea.',
          descriptionDe: 'Regen über dem Gebirge und Rückfluss ins Meer.',
          role: 'flow',
          material: 'stone',
          bbox: { minX: 444, minY: 182, maxX: 746, maxY: 438 },
          centroid: { x: 584, y: 330 },
          pathIds: ['rain_lines', 'mountain_ridge', 'runoff_stream'],
          clockBearing: '4 o clock',
        },
        {
          id: 'ocean',
          label: 'Ocean Collection',
          labelDe: 'Meeresspeicher',
          description: 'Wide lower-left water reservoir collecting runoff and restarting the cycle.',
          descriptionDe: 'Großer Meeresspeicher unten links als Ausgangs- und Endpunkt.',
          role: 'region',
          material: 'water',
          bbox: { minX: 34, minY: 438, maxX: 472, maxY: 562 },
          centroid: { x: 253, y: 500 },
          pathIds: ['ocean_basin'],
          clockBearing: '7 o clock',
        },
      ],
      overviewSummary:
        'Clockwise hydrologic cycle starting from the lower-left ocean through solar evaporation, cloud condensation at the top, mountain precipitation and surface runoff.',
      overviewSummaryDe:
        'Wasserkreislauf im Uhrzeigersinn vom Meer unten links über Verdunstung, Wolkenbildung oben und Niederschlag am Gebirge zurück ins Meer.',
      citations: [],
    },

    // 12. Germany Map
    {
      slug: 'germany-map',
      title: 'Map of Germany with major cities',
      titleDe: 'Deutschlandkarte mit Großstädten',
      prompt: 'map of Germany with Berlin, Hamburg and Munich marked',
      espressoLivePrompt: 'map of Germany with Berlin, Hamburg and Munich marked',
      kind: 'map',
      category: 'maps',
      language: 'de',
      mode: 'map',
      rawSvg: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800" viewBox="0 0 640 800" role="img" aria-label="Tastkarte von Deutschland mit Berlin, Hamburg, Köln, Frankfurt, Dresden und München">',
        '  <rect id="canvas_bg" x="0" y="0" width="640" height="800" fill="#FFFFFF" />',
        '  <polygon id="germany_outline" points="282,62 368,94 474,126 520,256 544,394 460,466 518,622 462,724 318,738 194,704 166,574 114,458 136,288 214,158" fill="#EFF0ED" stroke="#000000" stroke-width="5" />',
        '  <path id="rhine_river" d="M 196 686 C 188 584 202 496 154 398 C 142 356 138 320 132 288" fill="none" stroke="#62706A" stroke-width="8" />',
        '  <path id="elbe_river" d="M 508 424 C 440 342 366 254 272 150" fill="none" stroke="#62706A" stroke-width="8" />',
        '  <circle id="city_berlin" cx="458" cy="264" r="16" fill="#FFCF22" stroke="#000000" stroke-width="4" />',
        '  <circle id="city_hamburg" cx="294" cy="162" r="13" fill="#20231F" stroke="#000000" stroke-width="3" />',
        '  <circle id="city_koeln" cx="164" cy="410" r="12" fill="#20231F" stroke="#000000" stroke-width="3" />',
        '  <circle id="city_frankfurt" cx="256" cy="488" r="12" fill="#20231F" stroke="#000000" stroke-width="3" />',
        '  <circle id="city_dresden" cx="476" cy="402" r="12" fill="#20231F" stroke="#000000" stroke-width="3" />',
        '  <circle id="city_muenchen" cx="410" cy="654" r="14" fill="#20231F" stroke="#000000" stroke-width="3.5" />',
        '  <text id="lbl_berlin" x="484" y="270" font-family="Saans, Inter, sans-serif" font-size="21" fill="#000000">Berlin</text>',
        '  <text id="lbl_hamburg" x="316" y="168" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Hamburg</text>',
        '  <text id="lbl_koeln" x="98" y="416" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Köln</text>',
        '  <text id="lbl_frankfurt" x="278" y="494" font-family="Saans, Inter, sans-serif" font-size="19" fill="#000000">Frankfurt</text>',
        '  <text id="lbl_dresden" x="496" y="408" font-family="Saans, Inter, sans-serif" font-size="18" fill="#000000">Dresden</text>',
        '  <text id="lbl_muenchen" x="358" y="694" font-family="Saans, Inter, sans-serif" font-size="20" fill="#000000">München</text>',
        '</svg>',
      ].join('\n'),
      flowPaths: [
        {
          id: 'flow-rhine',
          regionId: 'rhine',
          d: 'M 196 686 C 188 584 202 496 154 398 C 142 356 138 320 132 288',
          baseBpm: 56,
          directionLabel: 'Rhine river flowing north along the western corridor past Cologne',
          color: '#62706A',
        },
      ],
      strings: [],
      comparisonMarkers: [],
      regions: [
        {
          id: 'berlin',
          label: 'Berlin',
          labelDe: 'Berlin',
          description: 'Federal capital in the northeast at 2 o clock, highlighted as the primary anchor.',
          descriptionDe: 'Bundeshauptstadt im Nordosten auf 2 Uhr, hervorgehoben als zentraler Ankerpunkt.',
          role: 'poi',
          material: 'metal',
          bbox: { minX: 442, minY: 248, maxX: 474, maxY: 280 },
          centroid: { x: 458, y: 264 },
          pathIds: ['city_berlin'],
          clockBearing: '2 o clock',
        },
        {
          id: 'hamburg',
          label: 'Hamburg',
          labelDe: 'Hamburg',
          description: 'Northern port metropolis along the lower Elbe at 11 o clock.',
          descriptionDe: 'Nördliche Hafenstadt an der Elbe auf 11 Uhr.',
          role: 'poi',
          material: 'water',
          bbox: { minX: 281, minY: 149, maxX: 307, maxY: 175 },
          centroid: { x: 294, y: 162 },
          pathIds: ['city_hamburg', 'elbe_river'],
          clockBearing: '11 o clock',
        },
        {
          id: 'rhine',
          label: 'Cologne and Rhine Corridor',
          labelDe: 'Köln und Rheinschiene',
          description: 'Western river corridor running south-to-north past Frankfurt and Cologne at 9 o clock.',
          descriptionDe: 'Westlicher Flusskorridor entlang des Rheins vorbei an Frankfurt und Köln auf 9 Uhr.',
          role: 'flow',
          material: 'water',
          bbox: { minX: 128, minY: 288, maxX: 268, maxY: 686 },
          centroid: { x: 184, y: 450 },
          pathIds: ['rhine_river', 'city_koeln', 'city_frankfurt'],
          clockBearing: '9 o clock',
        },
        {
          id: 'muenchen',
          label: 'Munich',
          labelDe: 'München',
          description: 'Southern Bavarian capital near the Alpine rim at 5 o clock.',
          descriptionDe: 'Südliche Landeshauptstadt in Bayern nahe dem Alpenrand auf 5 Uhr.',
          role: 'poi',
          material: 'stone',
          bbox: { minX: 396, minY: 640, maxX: 424, maxY: 668 },
          centroid: { x: 410, y: 654 },
          pathIds: ['city_muenchen'],
          clockBearing: '5 o clock',
        },
      ],
      overviewSummary:
        'Tactile orientation map of Germany marking Berlin in the northeast, Hamburg on the Elbe, Cologne and Frankfurt along the Rhine, Dresden and Munich in the south.',
      overviewSummaryDe:
        'Tastkarte von Deutschland mit Berlin im Nordosten, Hamburg an der Elbe, Köln und Frankfurt am Rhein, Dresden sowie München im Süden.',
      citations: [
        {
          title: 'BKG Geodatenzentrum Germany Overview',
          url: 'https://www.bkg.bund.de/EN/Home/home.html',
          snippet: 'Federal Agency for Cartography and Geodesy reference geography for Germany.',
        },
      ],
    },
  ];
}

async function runLiveEspressoForHero(spec: SeedPlateSpec): Promise<{
  svg: string;
  photoBytes: Uint8Array | null;
  photoWidth?: number;
  photoHeight?: number;
  generationMs: number;
} | null> {
  const baseUrl = getEnvValue('ESPRESSO_BASE_URL')?.replace(/\/+$/, '');
  const apiKey = getEnvValue('ESPRESSO_API_KEY');
  if (!baseUrl || !apiKey) {
    return null;
  }

  const startedAtMs = Date.now();
  const payload: Record<string, unknown> = {
    model: ESPRESSO_LIMITS.MODEL,
    messages: [{ role: 'user', content: spec.espressoLivePrompt }],
  };
  if (spec.liveLabels !== undefined) {
    payload['labels'] = spec.liveLabels;
  }
  if (spec.language) {
    payload['language'] = spec.language;
  }
  if (spec.livePhoto !== undefined) {
    payload['photo'] = spec.livePhoto;
  }

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(ESPRESSO_LIMITS.TIMEOUT_MS),
    });

    if (!response.ok) {
      console.warn(`[live] Espresso returned HTTP ${String(response.status)} for ${spec.slug}; keeping offline plate.`);
      return null;
    }

    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      generated_image?: {
        svg?: string;
        image?: { width?: number; height?: number; b64_json?: string };
      };
    };

    const rawSvg = body.choices?.at(0)?.message?.content ?? body.generated_image?.svg ?? '';
    if (rawSvg.trim().length === 0) {
      return null;
    }

    let photoBytes: Uint8Array | null = null;
    let photoWidth: number | undefined;
    let photoHeight: number | undefined;

    const genImage = body.generated_image?.image;
    if (genImage?.b64_json) {
      const decoded = decodeBase64ToBytes(genImage.b64_json);
      if (decoded && detectImageMagicBytes(decoded) === 'image/png') {
        photoBytes = decoded;
        photoWidth = typeof genImage.width === 'number' ? genImage.width : undefined;
        photoHeight = typeof genImage.height === 'number' ? genImage.height : undefined;
      }
    }

    return {
      svg: rawSvg,
      photoBytes,
      ...(photoWidth !== undefined ? { photoWidth } : {}),
      ...(photoHeight !== undefined ? { photoHeight } : {}),
      generationMs: Date.now() - startedAtMs,
    };
  } catch (err) {
    console.warn(
      `[live] Espresso request failed for ${spec.slug} (${err instanceof Error ? err.message : 'unknown error'}); keeping offline plate.`
    );
    return null;
  }
}

function buildAndValidatePlate(
  spec: SeedPlateSpec,
  liveOverride: {
    svg: string;
    photoUrl: string | null;
    photoWidth?: number;
    photoHeight?: number;
    generationMs: number;
  } | null
): TactilePlate {
  const validSlug = plateSlugSchema.parse(spec.slug);
  const plateId = plateIdSchema.parse(`plate-${validSlug}`);
  const idPrefix = computeDiagramIdPrefix(validSlug);

  assertCalmF13Copy(spec.title, `${validSlug}.title`);
  assertCalmF13Copy(spec.titleDe, `${validSlug}.titleDe`);
  assertCalmF13Copy(spec.overviewSummary, `${validSlug}.overviewSummary`);
  assertCalmF13Copy(spec.overviewSummaryDe, `${validSlug}.overviewSummaryDe`);

  const rawSvg = liveOverride ? liveOverride.svg : spec.rawSvg;
  const sanitized = sanitizeSvg(rawSvg, { diagramId: validSlug });

  if (!liveOverride && sanitized.strippedElements.length > 0) {
    throw new Error(
      `Plate ${validSlug} had stripped elements during sanitization: ${sanitized.strippedElements.join(', ')}`
    );
  }
  if (!liveOverride && sanitized.strippedAttributes > 0) {
    throw new Error(
      `Plate ${validSlug} had ${String(sanitized.strippedAttributes)} stripped attributes during sanitization.`
    );
  }

  for (const fp of spec.flowPaths) {
    if (!isValidOpenCubicFlowPath(fp.d)) {
      throw new Error(`Plate ${validSlug} flowPath "${fp.id}" failed open-cubic Bezier validation.`);
    }
  }

  const chartLut = spec.chartRawPoints ? buildSortedChartLut(spec.chartRawPoints, 256) : [];
  if (validSlug === 'renewable-chart') {
    if (chartLut.length !== 256) {
      throw new Error(`Expected 256 chartLut points for renewable-chart, got ${String(chartLut.length)}.`);
    }
    for (let i = 1; i < chartLut.length; i += 1) {
      if ((chartLut.at(i)?.x ?? 0) < (chartLut.at(i - 1)?.x ?? 0)) {
        throw new Error('renewable-chart chartLut is not sorted ascending by x.');
      }
    }
  }

  const mappedRegions: SemanticRegion[] = spec.regions.map((region) => {
    assertCalmF13Copy(region.label, `${validSlug}.region.${region.id}.label`);
    assertCalmF13Copy(region.description, `${validSlug}.region.${region.id}.description`);
    return {
      ...region,
      pathIds: region.pathIds.map((rawId) =>
        rawId.startsWith(idPrefix) ? rawId : `${idPrefix}${rawId}`
      ),
    };
  });

  const validatedLivingAid = livingAidSpecSchema.parse({
    mode: spec.mode,
    ...(spec.baseBpm !== undefined ? { baseBpm: spec.baseBpm } : {}),
    ...(spec.sprintBpm !== undefined ? { sprintBpm: spec.sprintBpm } : {}),
    flowPaths: [...spec.flowPaths],
    strings: [...spec.strings],
    chartLut,
    comparisonMarkers: [...spec.comparisonMarkers],
    regions: mappedRegions,
    overviewSummary: spec.overviewSummary,
    overviewSummaryDe: spec.overviewSummaryDe,
  });

  const validatedCitations = spec.citations.map((c) => verifiedCitationSchema.parse(c));
  const validatedAlerts = spec.transitAlerts?.map((a) => transitAlertSchema.parse(a));

  return {
    id: plateId,
    slug: validSlug,
    title: spec.title,
    titleDe: spec.titleDe,
    prompt: spec.prompt,
    kind: spec.kind,
    category: spec.category,
    language: spec.language,
    svg: sanitized.svg,
    viewBox: sanitized.viewBox,
    photoUrl: liveOverride ? liveOverride.photoUrl : null,
    ...(liveOverride?.photoWidth !== undefined ? { photoWidth: liveOverride.photoWidth } : {}),
    ...(liveOverride?.photoHeight !== undefined ? { photoHeight: liveOverride.photoHeight } : {}),
    livingAid: validatedLivingAid,
    citations: validatedCitations,
    ...(validatedAlerts ? { transitAlerts: validatedAlerts } : {}),
    isPublic: true,
    isSeeded: true,
    generationMs: liveOverride ? liveOverride.generationMs : 0,
    createdAt: SEED_TIMESTAMP,
  };
}

function toPlateSummary(plate: TactilePlate): PlateSummary {
  return {
    id: plate.id,
    slug: plate.slug,
    title: plate.title,
    ...(plate.titleDe ? { titleDe: plate.titleDe } : {}),
    prompt: plate.prompt,
    kind: plate.kind,
    category: plate.category,
    language: plate.language,
    hasPhoto: plate.photoUrl !== null,
    photoUrl: plate.photoUrl,
    regionCount: plate.livingAid.regions.length,
    livingMode: plate.livingAid.mode,
    overviewSummary: plate.livingAid.overviewSummary,
    ...(plate.livingAid.overviewSummaryDe ? { overviewSummaryDe: plate.livingAid.overviewSummaryDe } : {}),
    isSeeded: plate.isSeeded,
    createdAt: plate.createdAt,
  };
}

async function runSmokeProbe(): Promise<void> {
  console.log('=== Fingertip Stage-0 Partner & Security Smoke Probe ===');

  // 1. saxes <style> + <marker> + <script> verification
  const probeSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">',
    '  <defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6 Z" fill="#000000"/></marker></defs>',
    '  <style>.contour { stroke: #000000; stroke-width: 3; fill: #EFF0ED; } @import url("https://evil.example/a.css");</style>',
    '  <script>alert(1)</script>',
    '  <path id="curve" class="contour" d="M 10 100 C 60 20 140 180 190 100" marker-end="url(#arrow)" />',
    '</svg>',
  ].join('\n');

  const withMarkers = sanitizeSvg(probeSvg, { diagramId: 'smoke', allowInternalMarkers: true });
  const withoutMarkers = sanitizeSvg(probeSvg, { diagramId: 'smoke', allowInternalMarkers: false });

  const styleInlinedAndStripped =
    !withMarkers.svg.includes('<style') &&
    !withMarkers.svg.includes('<script') &&
    withMarkers.svg.includes('stroke="#000000"') &&
    withMarkers.svg.includes('fill="#EFF0ED"');
  const markerHandled =
    withMarkers.svg.includes('<marker') &&
    withMarkers.svg.includes('marker-end="url(#ft_smoke_arrow)"') &&
    !withoutMarkers.svg.includes('<marker');

  console.log(
    `[saxes] style_inline_and_strip=${String(styleInlinedAndStripped)} marker_policy_ok=${String(markerHandled)} stripped=${JSON.stringify(withMarkers.strippedElements)}`
  );
  if (!styleInlinedAndStripped || !markerHandled) {
    throw new Error('saxes sanitizer smoke check failed.');
  }

  // 2. F13 Espresso GET $ESPRESSO_BASE_URL/models (never print URL or key)
  const espressoBaseUrl = getEnvValue('ESPRESSO_BASE_URL')?.replace(/\/+$/, '');
  const espressoKey = getEnvValue('ESPRESSO_API_KEY');
  if (!espressoBaseUrl || !espressoKey) {
    console.log('[espresso] status=unconfigured (ESPRESSO_BASE_URL or ESPRESSO_API_KEY absent)');
  } else {
    try {
      const res = await fetch(`${espressoBaseUrl}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${espressoKey}`,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(12_000),
      });
      let hasEspressoModel = false;
      if (res.ok) {
        const body = (await res.json()) as { data?: Array<{ id?: string }> };
        hasEspressoModel = Boolean(body.data?.some((m) => m.id === ESPRESSO_LIMITS.MODEL));
      }
      console.log(
        `[espresso] status=${res.ok ? 'ok' : 'error'} http=${String(res.status)} espresso_model_listed=${String(hasEspressoModel)}`
      );
    } catch (err) {
      console.log(
        `[espresso] status=unreachable detail=${err instanceof Error ? err.name : 'error'}`
      );
    }
  }

  // 3. Gradium GET https://api.gradium.ai/api/usages/credits (never print key)
  const gradiumKey = getEnvValue('GRADIUM_API_KEY');
  if (!gradiumKey) {
    console.log('[gradium] status=unconfigured (GRADIUM_API_KEY absent)');
  } else {
    try {
      const res = await fetch(`${GRADIUM_CONSTANTS.API_BASE}/usages/credits`, {
        method: 'GET',
        headers: {
          'x-api-key': gradiumKey,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      let summary = '';
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const keys = Object.keys(data).filter(
          (k) => !k.toLowerCase().includes('key') && !k.toLowerCase().includes('token')
        );
        summary = ` fields=[${keys.slice(0, 6).join(',')}]`;
      }
      console.log(`[gradium] status=${res.ok ? 'ok' : 'error'} http=${String(res.status)}${summary}`);
    } catch (err) {
      console.log(
        `[gradium] status=unreachable detail=${err instanceof Error ? err.name : 'error'}`
      );
    }
  }

  // 4. Tavily & Gemini key presence (zero secret output)
  const tavilyConfigured = Boolean(getEnvValue('TAVILY_API_KEY'));
  const geminiConfigured = Boolean(getEnvValue('GEMINI_API_KEY'));
  const stageSecretConfigured = Boolean(getEnvValue('STAGE_HOST_SECRET'));
  console.log(`[tavily] configured=${String(tavilyConfigured)}`);
  console.log(`[gemini] configured=${String(geminiConfigured)}`);
  console.log(`[stage_host_secret] configured=${String(stageSecretConfigured)}`);
}

async function generateOfflineVault(useLiveHeroEspresso: boolean): Promise<void> {
  const specs = buildSeedPlateSpecs();
  const plates: TactilePlate[] = [];

  for (const spec of specs) {
    let liveOverride: {
      svg: string;
      photoUrl: string | null;
      photoWidth?: number;
      photoHeight?: number;
      generationMs: number;
    } | null = null;

    if (useLiveHeroEspresso && HERO_SLUGS.has(spec.slug)) {
      const liveResult = await runLiveEspressoForHero(spec);
      if (liveResult) {
        let photoUrl: string | null = null;
        if (liveResult.photoBytes) {
          writeSafeOutput('plate', `${spec.slug}.png`, liveResult.photoBytes);
          photoUrl = `/plates/${spec.slug}.png`;
        }
        liveOverride = {
          svg: liveResult.svg,
          photoUrl,
          ...(liveResult.photoWidth !== undefined ? { photoWidth: liveResult.photoWidth } : {}),
          ...(liveResult.photoHeight !== undefined ? { photoHeight: liveResult.photoHeight } : {}),
          generationMs: liveResult.generationMs,
        };
      }
      // Respect Espresso <= 2 req/s spacing when running live hero calls
      await new Promise((r) => setTimeout(r, ESPRESSO_LIMITS.MIN_QUEUE_SPACING_MS));
    }

    const plate = buildAndValidatePlate(spec, liveOverride);
    plates.push(plate);

    writeSafeOutput('plate', `${plate.slug}.json`, `${JSON.stringify(plate, null, 2)}\n`);

    if (HERO_SLUGS.has(plate.slug)) {
      writeSafeOutput('example', `${plate.slug}.svg`, `${plate.svg}\n`);
    }
  }

  const manifest: PlateSummary[] = plates.map(toPlateSummary);
  writeSafeOutput('plate', 'manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);

  console.log(
    `Seeded ${String(plates.length)} sanitized tactile plates into apps/web/public/plates/ (+ manifest.json) and ${String(HERO_SLUGS.size)} hero SVGs into docs/examples/.`
  );
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const runSmoke = args.has('--smoke');
  const runLive = args.has('--live');
  const writePlates = !runSmoke || args.has('--write') || runLive;

  if (runSmoke) {
    await runSmokeProbe();
  }
  if (writePlates) {
    await generateOfflineVault(runLive);
  }
}

void main().catch((err: unknown) => {
  console.error('seedPlates failed:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
