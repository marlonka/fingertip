import { create } from 'zustand';
import {
  TACTILE_CONSTANTS,
  buildSortedChartLut,
  type HapticTelemetryKind,
  type PlateSummary,
  type TactilePlate,
} from '@fingertip/shared';
import { DEFAULT_HUMAN_HEART_PLATE } from './defaultHeartPlate';

export interface WonderTracePoint {
  tMs: number;
  xNorm: number;
  yNorm: number;
  regionId?: string;
  hapticKind: HapticTelemetryKind;
}

export interface PlateState {
  currentPlate: TactilePlate | null;
  commons: PlateSummary[];
  activeRegionId: string | null;
  highlightedRegionIds: string[];
  isolatedRegionId: string | null;
  activeBpm: number;
  traceLog: WonderTracePoint[];
  audioUnlocked: boolean;
  setPlate(p: TactilePlate | null): void;
  setCommons(c: PlateSummary[]): void;
  setActiveRegion(id: string | null): void;
  setHighlightedRegions(ids: string[]): void;
  setIsolatedRegion(id: string | null): void;
  setActiveBpm(bpm: number): void;
  setAudioUnlocked(v: boolean): void;
  getFallbackPlate(slug?: string): TactilePlate;
  getFallbackCommons(): PlateSummary[];
}

const RENEWABLE_RAW_POINTS = [
  { x: 100, y: 420 },
  { x: 160, y: 396 },
  { x: 220, y: 374 },
  { x: 280, y: 342 },
  { x: 340, y: 304 },
  { x: 400, y: 320 },
  { x: 460, y: 274 },
  { x: 520, y: 232 },
  { x: 580, y: 184 },
  { x: 640, y: 146 },
  { x: 700, y: 112 },
];

const RENEWABLE_LUT = buildSortedChartLut(RENEWABLE_RAW_POINTS, 256);

const FALLBACK_HUMAN_HEART: TactilePlate = DEFAULT_HUMAN_HEART_PLATE;

const FALLBACK_ACOUSTIC_GUITAR: TactilePlate = {
  id: 'plate-acoustic-guitar',
  slug: 'acoustic-guitar',
  title: 'Acoustic guitar with six strings',
  titleDe: 'Akustikgitarre mit sechs Saiten',
  prompt: 'Illustrate an acoustic guitar with sound hole, bridge, fretboard and six tuned strings.',
  kind: 'drawing',
  category: 'objects',
  language: 'de',
  viewBox: { x: 0, y: 0, width: 800, height: 800 },
  photoUrl: null,
  svg: [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" role="img" aria-label="Acoustic guitar with sound hole, bridge and six strings">',
    '  <g id="ft_guitar_body" data-region-id="guitar-body">',
    '    <path id="ft_guitar_body_outline" d="M 400 744 C 242 744 176 664 188 570 C 196 508 242 478 248 440 C 254 402 214 374 220 318 C 228 248 292 214 358 214 L 442 214 C 508 214 572 248 580 318 C 586 374 546 402 552 440 C 558 478 604 508 612 570 C 624 664 558 744 400 744 Z" fill="#EFF0ED" stroke="#000000" stroke-width="5" />',
    '    <text x="196" y="700" font-size="20" fill="#000000">Korpus</text>',
    '  </g>',
    '  <g id="ft_guitar_neck" data-region-id="fretboard">',
    '    <rect id="ft_guitar_fretboard" x="358" y="42" width="84" height="304" fill="#D3D9D3" stroke="#000000" stroke-width="4" />',
    '    <line x1="358" y1="96" x2="442" y2="96" stroke="#000000" stroke-width="2.5" />',
    '    <line x1="358" y1="152" x2="442" y2="152" stroke="#000000" stroke-width="2.5" />',
    '    <line x1="358" y1="208" x2="442" y2="208" stroke="#000000" stroke-width="2.5" />',
    '    <line x1="358" y1="264" x2="442" y2="264" stroke="#000000" stroke-width="2.5" />',
    '    <text x="458" y="136" font-size="20" fill="#000000">Griffbrett</text>',
    '  </g>',
    '  <g id="ft_guitar_soundhole" data-region-id="sound-hole">',
    '    <circle id="ft_guitar_hole" cx="400" cy="412" r="76" fill="#20231F" stroke="#000000" stroke-width="5" />',
    '    <circle id="ft_guitar_rosette" cx="400" cy="412" r="90" fill="none" stroke="#000000" stroke-width="2.5" />',
    '    <text x="502" y="418" font-size="20" fill="#000000">Schallloch</text>',
    '  </g>',
    '  <g id="ft_guitar_bridge" data-region-id="bridge">',
    '    <rect id="ft_guitar_bridge_rect" x="298" y="592" width="204" height="44" fill="#20231F" stroke="#000000" stroke-width="4" />',
    '    <text x="518" y="620" font-size="20" fill="#000000">Steg</text>',
    '  </g>',
    '  <g id="ft_guitar_strings" data-region-id="strings">',
    '    <line id="ft_guitar_str_e2" x1="370" y1="44" x2="350" y2="614" stroke="#FFCF22" stroke-width="4" />',
    '    <line id="ft_guitar_str_a2" x1="382" y1="44" x2="370" y2="614" stroke="#000000" stroke-width="3.5" />',
    '    <line id="ft_guitar_str_d3" x1="394" y1="44" x2="390" y2="614" stroke="#000000" stroke-width="3" />',
    '    <line id="ft_guitar_str_g3" x1="406" y1="44" x2="410" y2="614" stroke="#000000" stroke-width="2.5" />',
    '    <line id="ft_guitar_str_b3" x1="418" y1="44" x2="430" y2="614" stroke="#000000" stroke-width="2.2" />',
    '    <line id="ft_guitar_str_e4" x1="430" y1="44" x2="450" y2="614" stroke="#000000" stroke-width="2" />',
    '  </g>',
    '</svg>',
  ].join('\n'),
  livingAid: {
    mode: 'strings',
    flowPaths: [],
    strings: [
      { id: 'str-e2', regionId: 'strings', noteHz: 82.41, label: 'E2 bass string', d: 'M 370 44 L 350 614' },
      { id: 'str-a2', regionId: 'strings', noteHz: 110.0, label: 'A2 string', d: 'M 382 44 L 370 614' },
      { id: 'str-d3', regionId: 'strings', noteHz: 146.83, label: 'D3 string', d: 'M 394 44 L 390 614' },
      { id: 'str-g3', regionId: 'strings', noteHz: 196.0, label: 'G3 string', d: 'M 406 44 L 410 614' },
      { id: 'str-b3', regionId: 'strings', noteHz: 246.94, label: 'B3 string', d: 'M 418 44 L 430 614' },
      { id: 'str-e4', regionId: 'strings', noteHz: 329.63, label: 'E4 treble string', d: 'M 430 44 L 450 614' },
    ],
    chartLut: [],
    comparisonMarkers: [],
    regions: [
      {
        id: 'guitar-body',
        label: 'Resonant wood body',
        labelDe: 'Korpus',
        description: 'Resonant wood body. Figure-eight chamber framing the sound hole and bridge.',
        descriptionDe: 'Korpus. Achtförmiger Holzkörper rund um Schallloch und Steg.',
        role: 'region',
        material: 'wood',
        bbox: { minX: 184, minY: 214, maxX: 616, maxY: 744 },
        centroid: { x: 400, y: 500 },
        pathIds: ['ft_guitar_body_outline'],
        clockBearing: '6 o\'clock',
      },
      {
        id: 'fretboard',
        label: 'Fretboard',
        labelDe: 'Griffbrett',
        description: 'Fretboard. Narrow vertical neck at 12 o\'clock crossed by evenly spaced metal frets.',
        descriptionDe: 'Griffbrett. Schmaler Hals auf 12 Uhr mit quer liegenden Bünden.',
        role: 'region',
        material: 'wood',
        bbox: { minX: 358, minY: 42, maxX: 442, maxY: 346 },
        centroid: { x: 400, y: 186 },
        pathIds: ['ft_guitar_fretboard'],
        clockBearing: '12 o\'clock',
      },
      {
        id: 'sound-hole',
        label: 'Sound hole',
        labelDe: 'Schallloch',
        description: 'Sound hole. Circular acoustic opening in the center beneath the six strings.',
        descriptionDe: 'Schallloch. Runde Öffnung in der Mitte direkt unter den sechs Saiten.',
        role: 'poi',
        material: 'smooth',
        bbox: { minX: 324, minY: 336, maxX: 476, maxY: 488 },
        centroid: { x: 400, y: 412 },
        pathIds: ['ft_guitar_hole', 'ft_guitar_rosette'],
        clockBearing: 'center',
      },
      {
        id: 'bridge',
        label: 'Bridge',
        labelDe: 'Steg',
        description: 'Bridge. Horizontal wooden anchor bar at 6 o\'clock holding all six string ends.',
        descriptionDe: 'Steg. Waagerechter Halter auf 6 Uhr, der alle sechs Saiten verankert.',
        role: 'contour',
        material: 'wood',
        bbox: { minX: 298, minY: 592, maxX: 502, maxY: 636 },
        centroid: { x: 400, y: 614 },
        pathIds: ['ft_guitar_bridge_rect'],
        clockBearing: '6 o\'clock',
      },
      {
        id: 'strings',
        label: 'Six strings',
        labelDe: 'Saiten',
        description: 'Six strings. Sweep horizontally across the center to strum standard E A D G B E tuning.',
        descriptionDe: 'Saiten. Streiche quer über die Mitte, um die sechs Saiten in E A D G H E anzuschlagen.',
        role: 'path',
        material: 'string',
        bbox: { minX: 348, minY: 44, maxX: 452, maxY: 614 },
        centroid: { x: 400, y: 360 },
        pathIds: [
          'ft_guitar_str_e2',
          'ft_guitar_str_a2',
          'ft_guitar_str_d3',
          'ft_guitar_str_g3',
          'ft_guitar_str_b3',
          'ft_guitar_str_e4',
        ],
        clockBearing: 'center',
      },
    ],
    overviewSummary: 'Acoustic guitar illustration with figure-eight body, fretboard, circular sound hole, bridge and six playable strings.',
    overviewSummaryDe: 'Akustikgitarre mit Korpus, Griffbrett, rundem Schallloch, Steg und sechs spielbaren Saiten.',
  },
  citations: [],
  isPublic: true,
  isSeeded: true,
  generationMs: 0,
  createdAt: '2026-11-28T09:05:00.000Z',
};

const FALLBACK_BERLIN_MITTE: TactilePlate = {
  id: 'plate-berlin-mitte',
  slug: 'berlin-mitte',
  title: 'Brandenburg Gate and Pariser Platz',
  titleDe: 'Brandenburger Tor und Pariser Platz',
  prompt: 'Map Brandenburg Gate, Pariser Platz, Unter den Linden and the Spree bend for a pre-walk study.',
  kind: 'map',
  category: 'maps',
  language: 'en',
  viewBox: { x: 0, y: 0, width: 800, height: 600 },
  photoUrl: null,
  svg: [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" role="img" aria-label="Pre-walk cognitive map of Brandenburg Gate and Pariser Platz">',
    '  <rect id="ft_berlin_tiergarten" x="28" y="36" width="232" height="528" fill="#EFF0ED" stroke="#000000" stroke-width="3" />',
    '  <path id="ft_berlin_spree" d="M 30 96 C 210 72 340 124 470 98 C 600 72 688 128 776 104" fill="none" stroke="#62706A" stroke-width="26" />',
    '  <rect id="ft_berlin_ebertstrasse" x="262" y="36" width="52" height="528" fill="#F5F5F5" stroke="#000000" stroke-width="3.5" />',
    '  <rect id="ft_berlin_linden" x="314" y="268" width="458" height="72" fill="#F5F5F5" stroke="#000000" stroke-width="4" />',
    '  <rect id="ft_berlin_gate" x="292" y="254" width="66" height="100" fill="#FFCF22" stroke="#000000" stroke-width="5" />',
    '  <rect id="ft_berlin_pariser_platz" x="366" y="220" width="152" height="168" fill="#F8F9F7" stroke="#000000" stroke-width="4" />',
    '  <circle id="ft_berlin_station" cx="566" cy="304" r="24" fill="#20231F" stroke="#000000" stroke-width="4" />',
    '  <text x="58" y="294" font-size="19" fill="#000000">Tiergarten</text>',
    '  <text x="486" y="76" font-size="18" fill="#000000">Spree River</text>',
    '  <text x="272" y="236" font-size="18" fill="#000000">Brandenburg Gate</text>',
    '  <text x="380" y="310" font-size="18" fill="#000000">Pariser Platz</text>',
    '  <text x="540" y="366" font-size="18" fill="#000000">S+U Brandenburger Tor</text>',
    '</svg>',
  ].join('\n'),
  livingAid: {
    mode: 'map',
    flowPaths: [
      {
        id: 'flow-spree',
        regionId: 'spree-river',
        d: 'M 30 96 C 210 72 340 124 470 98 C 600 72 688 128 776 104',
        baseBpm: 54,
        directionLabel: 'Spree River flowing east to west north of the plaza',
        color: '#62706A',
      },
    ],
    strings: [],
    chartLut: [],
    comparisonMarkers: [],
    regions: [
      {
        id: 'brandenburg-gate',
        label: 'Brandenburg Gate',
        labelDe: 'Brandenburger Tor',
        description: 'Brandenburg Gate. Monumental five-passage sandstone gate centered between Tiergarten and Pariser Platz.',
        descriptionDe: 'Brandenburger Tor. Fünf Durchgänge aus Sandstein zwischen Tiergarten und Pariser Platz.',
        role: 'poi',
        material: 'stone',
        bbox: { minX: 292, minY: 254, maxX: 358, maxY: 354 },
        centroid: { x: 325, y: 304 },
        pathIds: ['ft_berlin_gate'],
        neighborHint: 'Pariser Platz opens immediately to the east at 3 o\'clock.',
        clockBearing: 'center',
      },
      {
        id: 'pariser-platz',
        label: 'Pariser Platz',
        labelDe: 'Pariser Platz',
        description: 'Pariser Platz. Open pedestrian square east of the gate leading straight onto Unter den Linden.',
        descriptionDe: 'Pariser Platz. Offener Fußgängerplatz östlich des Tors mit Übergang zu Unter den Linden.',
        role: 'region',
        material: 'paper',
        bbox: { minX: 366, minY: 220, maxX: 518, maxY: 388 },
        centroid: { x: 442, y: 304 },
        pathIds: ['ft_berlin_pariser_platz'],
        neighborHint: 'Station entrance lies east at 3 o\'clock.',
        clockBearing: '3 o\'clock',
      },
      {
        id: 'station-brandenburger-tor',
        label: 'S+U Brandenburger Tor',
        labelDe: 'S+U Brandenburger Tor',
        description: 'S+U Brandenburger Tor. Step-free elevator access on the south side of Unter den Linden.',
        descriptionDe: 'S+U Brandenburger Tor. Aufzug auf der Südseite von Unter den Linden.',
        role: 'poi',
        material: 'metal',
        bbox: { minX: 542, minY: 280, maxX: 590, maxY: 328 },
        centroid: { x: 566, y: 304 },
        pathIds: ['ft_berlin_station'],
        neighborHint: 'Directly east of Pariser Platz.',
        clockBearing: '3 o\'clock',
      },
      {
        id: 'unter-den-linden',
        label: 'Unter den Linden',
        labelDe: 'Unter den Linden',
        description: 'Unter den Linden. Wide east-west boulevard with central promenade running right from the square.',
        descriptionDe: 'Unter den Linden. Breiter Boulevard mit Mittelpromenade nach Osten.',
        role: 'path',
        material: 'stone',
        bbox: { minX: 314, minY: 268, maxX: 772, maxY: 340 },
        centroid: { x: 640, y: 304 },
        pathIds: ['ft_berlin_linden'],
        clockBearing: '3 o\'clock',
      },
      {
        id: 'ebertstrasse',
        label: 'Ebertstrasse',
        labelDe: 'Ebertstraße',
        description: 'Ebertstrasse. North-south avenue passing immediately west of Brandenburg Gate.',
        descriptionDe: 'Ebertstraße. Nord-Süd-Achse direkt westlich des Brandenburger Tors.',
        role: 'path',
        material: 'stone',
        bbox: { minX: 262, minY: 36, maxX: 314, maxY: 564 },
        centroid: { x: 288, y: 184 },
        pathIds: ['ft_berlin_ebertstrasse'],
        clockBearing: '11 o\'clock',
      },
      {
        id: 'spree-river',
        label: 'Spree River',
        labelDe: 'Spree',
        description: 'Spree River. Flowing waterway along the northern edge at 12 o\'clock.',
        descriptionDe: 'Spree. Flusslauf am nördlichen Rand auf 12 Uhr.',
        role: 'flow',
        material: 'water',
        bbox: { minX: 30, minY: 72, maxX: 776, maxY: 132 },
        centroid: { x: 420, y: 98 },
        pathIds: ['ft_berlin_spree'],
        clockBearing: '12 o\'clock',
      },
      {
        id: 'tiergarten',
        label: 'Tiergarten',
        labelDe: 'Tiergarten',
        description: 'Tiergarten. Large wooded park stretching west of Ebertstrasse at 9 o\'clock.',
        descriptionDe: 'Tiergarten. Weiter Park westlich der Ebertstraße auf 9 Uhr.',
        role: 'region',
        material: 'organic',
        bbox: { minX: 28, minY: 36, maxX: 260, maxY: 564 },
        centroid: { x: 140, y: 310 },
        pathIds: ['ft_berlin_tiergarten'],
        clockBearing: '9 o\'clock',
      },
    ],
    overviewSummary: 'Pre-walk cognitive map of Brandenburg Gate, Pariser Platz, Unter den Linden, Ebertstrasse and the Spree River.',
    overviewSummaryDe: 'Vorab-Tastkarte rund um Brandenburger Tor, Pariser Platz, Unter den Linden, Ebertstraße und die Spree.',
  },
  citations: [
    {
      title: 'BVG step-free station directory',
      url: 'https://www.bvg.de/en/connections/barrier-free-travel',
      snippet: 'Elevator status and barrier-free routing guidance for Berlin U-Bahn and S-Bahn interchanges.',
    },
  ],
  transitAlerts: [
    {
      station: 'S+U Brandenburger Tor',
      line: 'U5 / S1 / S2',
      status: 'operational',
      summary: 'South platform elevator operational. Confirm live status via BVG before departure.',
      sourceUrl: 'https://www.bvg.de/en/connections/barrier-free-travel',
      fetchedAt: '2026-11-28T09:00:00.000Z',
    },
  ],
  isPublic: true,
  isSeeded: true,
  generationMs: 0,
  createdAt: '2026-11-28T09:10:00.000Z',
};

const FALLBACK_RENEWABLE_CHART: TactilePlate = {
  id: 'plate-renewable-chart',
  slug: 'renewable-chart',
  title: 'Germany renewable electricity share 2016 to 2026',
  titleDe: 'Anteil erneuerbarer Energien in Deutschland 2016 bis 2026',
  prompt: 'Plot a line chart of Germany renewable electricity share from 2016 to 2026.',
  kind: 'chart',
  category: 'charts',
  language: 'en',
  viewBox: { x: 0, y: 0, width: 800, height: 560 },
  photoUrl: null,
  svg: [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 560" role="img" aria-label="Line chart of Germany renewable electricity share from 31.6 percent in 2016 to 62.4 percent in 2026">',
    '  <line id="ft_chart_y_axis" x1="100" y1="72" x2="100" y2="468" stroke="#000000" stroke-width="3" />',
    '  <line id="ft_chart_x_axis" x1="100" y1="468" x2="720" y2="468" stroke="#000000" stroke-width="3" />',
    '  <line x1="100" y1="368" x2="720" y2="368" stroke="#8C8C8C" stroke-width="1" />',
    '  <line x1="100" y1="268" x2="720" y2="268" stroke="#8C8C8C" stroke-width="1" />',
    '  <line x1="100" y1="168" x2="720" y2="168" stroke="#8C8C8C" stroke-width="1" />',
    '  <rect id="ft_chart_band_early" x="100" y="72" width="180" height="396" fill="#F5F5F5" fill-opacity="0.35" />',
    '  <rect id="ft_chart_band_mid" x="280" y="72" width="220" height="396" fill="#EFF0ED" fill-opacity="0.35" />',
    '  <rect id="ft_chart_band_peak" x="500" y="72" width="220" height="396" fill="#FFCF22" fill-opacity="0.14" />',
    '  <polyline id="ft_chart_series" points="100,420 160,396 220,374 280,342 340,304 400,320 460,274 520,232 580,184 640,146 700,112" fill="none" stroke="#000000" stroke-width="6" stroke-linejoin="miter" />',
    '  <circle id="ft_chart_pt_start" cx="100" cy="420" r="8" fill="#000000" />',
    '  <circle id="ft_chart_pt_mid" cx="340" cy="304" r="8" fill="#000000" />',
    '  <circle id="ft_chart_pt_end" cx="700" cy="112" r="11" fill="#FFCF22" stroke="#000000" stroke-width="3.5" />',
    '  <text x="48" y="426" font-size="16" fill="#000000">32%</text>',
    '  <text x="48" y="274" font-size="16" fill="#000000">48%</text>',
    '  <text x="48" y="118" font-size="16" fill="#000000">62%</text>',
    '  <text x="86" y="502" font-size="16" fill="#000000">2016</text>',
    '  <text x="322" y="502" font-size="16" fill="#000000">2020</text>',
    '  <text x="678" y="502" font-size="16" fill="#000000">2026</text>',
    '</svg>',
  ].join('\n'),
  livingAid: {
    mode: 'chart',
    flowPaths: [],
    strings: [],
    chartLut: RENEWABLE_LUT,
    comparisonMarkers: [
      {
        id: 'marker-2026-share',
        xNorm: 0.875,
        yNorm: 0.2,
        label: '2026 projection',
        valueText: '62.4 percent',
        sourceUrl: 'https://www.energy-charts.info/',
        sourceTitle: 'Fraunhofer ISE Energy-Charts',
      },
    ],
    regions: [
      {
        id: 'baseline-2016',
        label: '2016 baseline 32 percent',
        labelDe: '2016 Basis 32 Prozent',
        description: '2016 baseline. Renewable electricity starts near 32 percent on the left and rises steadily.',
        descriptionDe: '2016 Basis. Erneuerbarer Strom startet links bei 32 Prozent und steigt kontinuierlich an.',
        role: 'region',
        material: 'paper',
        bbox: { minX: 100, minY: 72, maxX: 280, maxY: 468 },
        centroid: { x: 190, y: 374 },
        pathIds: ['ft_chart_band_early', 'ft_chart_pt_start'],
        clockBearing: '9 o\'clock',
      },
      {
        id: 'mid-2020',
        label: '2020 to 2022 plateau 46 percent',
        labelDe: '2020 bis 2022 rund 46 Prozent',
        description: '2020 to 2022 range. Curve reaches 46 percent with a brief 2021 dip before climbing again.',
        descriptionDe: '2020 bis 2022. Die Kurve erreicht 46 Prozent mit kurzer Delle 2021 vor weiterem Anstieg.',
        role: 'region',
        material: 'paper',
        bbox: { minX: 280, minY: 72, maxX: 500, maxY: 468 },
        centroid: { x: 390, y: 304 },
        pathIds: ['ft_chart_band_mid', 'ft_chart_pt_mid'],
        clockBearing: 'center',
      },
      {
        id: 'peak-2026',
        label: '2026 peak 62.4 percent',
        labelDe: '2026 Hoch 62,4 Prozent',
        description: '2026 peak. Wind and solar expansion lifts the curve to 62.4 percent at the upper right.',
        descriptionDe: '2026 Hoch. Wind- und Solarausbau heben die Kurve rechts oben auf 62,4 Prozent.',
        role: 'poi',
        material: 'metal',
        bbox: { minX: 500, minY: 72, maxX: 720, maxY: 468 },
        centroid: { x: 700, y: 112 },
        pathIds: ['ft_chart_band_peak', 'ft_chart_pt_end', 'ft_chart_series'],
        clockBearing: '2 o\'clock',
      },
    ],
    overviewSummary: 'Line chart rising left to right from 32 percent in 2016 to 62.4 percent in 2026. Slide horizontally to hear pitch climb.',
    overviewSummaryDe: 'Liniendiagramm mit Anstieg von 32 Prozent 2016 auf 62,4 Prozent 2026. Waagerecht streichen lässt den Ton ansteigen.',
  },
  citations: [
    {
      title: 'Fraunhofer ISE Energy-Charts',
      url: 'https://www.energy-charts.info/',
      snippet: 'Public net electricity generation share of renewable sources in Germany.',
      publishedDate: '2026',
    },
  ],
  isPublic: true,
  isSeeded: true,
  generationMs: 0,
  createdAt: '2026-11-28T09:15:00.000Z',
};

const FALLBACK_PLATES: readonly TactilePlate[] = [
  FALLBACK_HUMAN_HEART,
  FALLBACK_ACOUSTIC_GUITAR,
  FALLBACK_BERLIN_MITTE,
  FALLBACK_RENEWABLE_CHART,
];

function toSummary(plate: TactilePlate): PlateSummary {
  return {
    id: plate.id,
    slug: plate.slug,
    title: plate.title,
    titleDe: plate.titleDe,
    prompt: plate.prompt,
    kind: plate.kind,
    category: plate.category,
    language: plate.language,
    hasPhoto: plate.photoUrl !== null,
    photoUrl: plate.photoUrl,
    regionCount: plate.livingAid.regions.length,
    livingMode: plate.livingAid.mode,
    overviewSummary: plate.livingAid.overviewSummary,
    overviewSummaryDe: plate.livingAid.overviewSummaryDe,
    isSeeded: plate.isSeeded,
    createdAt: plate.createdAt,
  };
}

const FALLBACK_COMMONS: PlateSummary[] = FALLBACK_PLATES.map(toSummary);

function clonePlate(plate: TactilePlate): TactilePlate {
  if (typeof structuredClone === 'function') {
    return structuredClone(plate);
  }
  return JSON.parse(JSON.stringify(plate)) as TactilePlate;
}

export const usePlateStore = create<PlateState>((set, get) => ({
  currentPlate: clonePlate(FALLBACK_HUMAN_HEART),
  commons: FALLBACK_COMMONS,
  activeRegionId: null,
  highlightedRegionIds: [],
  isolatedRegionId: null,
  activeBpm: TACTILE_CONSTANTS.RESTING_BPM,
  traceLog: [],
  audioUnlocked: false,

  setPlate(p: TactilePlate | null) {
    set({
      currentPlate: p,
      activeRegionId: null,
      highlightedRegionIds: [],
      isolatedRegionId: null,
      activeBpm: p?.livingAid.baseBpm ?? TACTILE_CONSTANTS.RESTING_BPM,
      traceLog: [],
    });
  },

  setCommons(c: PlateSummary[]) {
    set({ commons: c.length > 0 ? c : FALLBACK_COMMONS });
  },

  setActiveRegion(id: string | null) {
    if (get().activeRegionId !== id) {
      set({ activeRegionId: id });
    }
  },

  setHighlightedRegions(ids: string[]) {
    set({ highlightedRegionIds: ids });
  },

  setIsolatedRegion(id: string | null) {
    if (get().isolatedRegionId !== id) {
      set({ isolatedRegionId: id });
    }
  },

  setActiveBpm(bpm: number) {
    const safe = Number.isFinite(bpm) ? Math.round(Math.min(220, Math.max(40, bpm))) : TACTILE_CONSTANTS.RESTING_BPM;
    if (get().activeBpm !== safe) {
      set({ activeBpm: safe });
    }
  },

  setAudioUnlocked(v: boolean) {
    if (get().audioUnlocked !== v) {
      set({ audioUnlocked: v });
    }
  },

  getFallbackPlate(slug?: string): TactilePlate {
    const key = slug?.trim().toLowerCase();
    if (key) {
      const matched = FALLBACK_PLATES.find(
        (plate) => plate.slug.toLowerCase() === key || plate.id.toLowerCase() === key
      );
      if (matched) {
        return clonePlate(matched);
      }
    }
    return clonePlate(FALLBACK_HUMAN_HEART);
  },

  getFallbackCommons(): PlateSummary[] {
    return FALLBACK_COMMONS.map((item) => ({ ...item }));
  },
}));
