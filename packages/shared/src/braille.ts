import { F13_BRAND_SEED } from './brandTokens.js';
import { type AppLocale, TACTILE_CONSTANTS } from './constants.js';
import type { SemanticRegion } from './types.js';

export type BrailleLocale = AppLocale;
export type BrailleCellKind = 'char' | 'space' | 'number_sign' | 'capital_sign';

/**
 * Standard 6-dot Braille bitmask mapping:
 * Dot 1 = 0x01 (col 0, row 0)   Dot 4 = 0x08 (col 1, row 0)
 * Dot 2 = 0x02 (col 0, row 1)   Dot 5 = 0x10 (col 1, row 1)
 * Dot 3 = 0x04 (col 0, row 2)   Dot 6 = 0x20 (col 1, row 2)
 */
const NUMBER_SIGN_MASK = 0b111100; // dots 3-4-5-6
const CAPITAL_SIGN_MASK_EN = 0b100000; // dot 6
const CAPITAL_SIGN_MASK_DE = 0b101000; // dots 4-6 (DIN 32976 Basisschrift)

const BASE_CHAR_ENTRIES: ReadonlyArray<readonly [string, number]> = [
  [' ', 0b000000],
  ['a', 0b000001],
  ['b', 0b000011],
  ['c', 0b001001],
  ['d', 0b011001],
  ['e', 0b010001],
  ['f', 0b001011],
  ['g', 0b011011],
  ['h', 0b010011],
  ['i', 0b001010],
  ['j', 0b011010],
  ['k', 0b000101],
  ['l', 0b000111],
  ['m', 0b001101],
  ['n', 0b011101],
  ['o', 0b010101],
  ['p', 0b001111],
  ['q', 0b011111],
  ['r', 0b010111],
  ['s', 0b001110],
  ['t', 0b011110],
  ['u', 0b100101],
  ['v', 0b100111],
  ['w', 0b111010],
  ['x', 0b101101],
  ['y', 0b111101],
  ['z', 0b110101],
  // German Vollschrift / DIN 32976 umlauts & Eszett
  ['ä', 0b011100], // dots 3-4-5
  ['ö', 0b101010], // dots 2-4-6
  ['ü', 0b110011], // dots 1-2-5-6
  ['ß', 0b101110], // dots 2-3-4-6
  // Shared punctuation
  [',', 0b000010], // dot 2
  [';', 0b000110], // dots 2-3
  [':', 0b010010], // dots 2-5
  ['!', 0b010110], // dots 2-3-5
  ['-', 0b100100], // dots 3-6
  ['/', 0b001100], // dots 3-4
  ['(', 0b110110], // dots 2-3-5-6
  [')', 0b110110], // dots 2-3-5-6
  ['"', 0b100110], // dots 2-3-6
  ["'", 0b000100], // dot 3
  ['+', 0b010110], // dots 2-3-5
  ['=', 0b110110], // dots 2-3-5-6
  ['%', 0b101001], // dots 1-4-6
];

const CHAR_TO_MASK_EN = new Map<string, number>([
  ...BASE_CHAR_ENTRIES,
  ['.', 0b110010], // dots 2-5-6
  ['?', 0b100110], // dots 2-3-6
]);

const CHAR_TO_MASK_DE = new Map<string, number>([
  ...BASE_CHAR_ENTRIES,
  ['.', 0b000100], // dot 3 (DIN 32976 Basisschrift)
  ['?', 0b100010], // dots 2-6 (DIN 32976 Basisschrift)
]);

const TYPOGRAPHY_NORMALIZATION = new Map<string, string>([
  ['„', '"'],
  ['“', '"'],
  ['”', '"'],
  ['«', '"'],
  ['»', '"'],
  ['–', '-'],
  ['—', '-'],
  ['−', '-'],
  ['’', "'"],
  ['‘', "'"],
  ['‚', "'"],
  ['\u00a0', ' '],
]);

const DIGIT_TO_MASK = new Map<string, number>([
  ['1', 0b000001],
  ['2', 0b000011],
  ['3', 0b001001],
  ['4', 0b011001],
  ['5', 0b010001],
  ['6', 0b001011],
  ['7', 0b011011],
  ['8', 0b010011],
  ['9', 0b001010],
  ['0', 0b011010],
]);

const DOT_OFFSETS: ReadonlyArray<{
  readonly dotNum: number;
  readonly bit: number;
  readonly col: 0 | 1;
  readonly row: 0 | 1 | 2;
}> = [
  { dotNum: 1, bit: 0x01, col: 0, row: 0 },
  { dotNum: 2, bit: 0x02, col: 0, row: 1 },
  { dotNum: 3, bit: 0x04, col: 0, row: 2 },
  { dotNum: 4, bit: 0x08, col: 1, row: 0 },
  { dotNum: 5, bit: 0x10, col: 1, row: 1 },
  { dotNum: 6, bit: 0x20, col: 1, row: 2 },
];

const PUNCTUATION_NAMES = new Map<string, { readonly en: string; readonly de: string }>([
  ['.', { en: 'Period', de: 'Punkt' }],
  [',', { en: 'Comma', de: 'Komma' }],
  [';', { en: 'Semicolon', de: 'Semikolon' }],
  [':', { en: 'Colon', de: 'Doppelpunkt' }],
  ['?', { en: 'Question mark', de: 'Fragezeichen' }],
  ['!', { en: 'Exclamation mark', de: 'Ausrufezeichen' }],
  ['-', { en: 'Hyphen', de: 'Bindestrich' }],
  ['/', { en: 'Slash', de: 'Schrägstrich' }],
  ['(', { en: 'Open parenthesis', de: 'Klammer auf' }],
  [')', { en: 'Close parenthesis', de: 'Klammer zu' }],
  ['"', { en: 'Quotation mark', de: 'Anführungszeichen' }],
  ["'", { en: 'Apostrophe', de: 'Apostroph' }],
  ['+', { en: 'Plus', de: 'Plus' }],
  ['=', { en: 'Equals', de: 'Gleich' }],
  ['%', { en: 'Percent', de: 'Prozent' }],
]);

export interface BrailleCell {
  readonly lineIndex: number;
  readonly colIndex: number;
  readonly mask: number;
  readonly unicode: string;
  readonly sourceChar?: string;
  readonly kind?: BrailleCellKind;
}

export interface BrailleDot {
  readonly cxMm: number;
  readonly cyMm: number;
  readonly rMm: number;
}

export interface BrailleLayoutOptions {
  /** Pre-swell printed dot radius in mm. Defaults to DIN 32976 0.60 mm (1.20 mm dia). */
  readonly dotRadiusMm?: number;
  /** Dot-to-dot pitch inside one cell in mm (Marburg-Medium: 2.5 mm). */
  readonly dotPitchMm?: number;
  /** Cell-to-cell horizontal pitch in mm (Marburg-Medium: 6.0 mm). */
  readonly cellPitchMm?: number;
  /** Line-to-line vertical pitch in mm (Marburg-Medium: 10.0 mm). */
  readonly linePitchMm?: number;
  /** Optional origin offset X in mm. */
  readonly originXMm?: number;
  /** Optional origin offset Y in mm. */
  readonly originYMm?: number;
  /** Optional wrap width in cells per line. */
  readonly maxCellsPerLine?: number;
  /** Emit uppercase prefix (dot 6 in EN, dots 4-6 in DE) before capital letters. */
  readonly includeCapitalSign?: boolean;
  /** Braille character/punctuation table locale ('en' | 'de'). Defaults to 'en'. */
  readonly locale?: BrailleLocale;
}

export interface BrailleLayoutResult {
  readonly cells: BrailleCell[];
  readonly dots: BrailleDot[];
  readonly lineCount: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly dotRadiusMm: number;
  readonly dotPitchMm: number;
  readonly cellPitchMm: number;
  readonly linePitchMm: number;
  readonly inkHex: '#000000';
  readonly unicodeText: string;
}

export function maskToUnicodeBraille(mask: number): string {
  return String.fromCodePoint(0x2800 + (mask & 0x3f));
}

export function maskToDotNumbers(mask: number): number[] {
  const clean = mask & 0x3f;
  const dots: number[] = [];
  for (let dotNum = 1; dotNum <= 6; dotNum += 1) {
    if ((clean & (1 << (dotNum - 1))) !== 0) {
      dots.push(dotNum);
    }
  }
  return dots;
}

interface EncodedBrailleToken {
  readonly mask: number;
  readonly sourceChar?: string;
  readonly kind: BrailleCellKind;
}

function normalizeBrailleChar(rawCh: string): string {
  return TYPOGRAPHY_NORMALIZATION.get(rawCh) ?? rawCh;
}

function encodeLineToTokens(
  line: string,
  includeCapitalSign: boolean,
  locale: BrailleLocale
): EncodedBrailleToken[] {
  const tokens: EncodedBrailleToken[] = [];
  const charMap = locale === 'de' ? CHAR_TO_MASK_DE : CHAR_TO_MASK_EN;
  const capitalSignMask = locale === 'de' ? CAPITAL_SIGN_MASK_DE : CAPITAL_SIGN_MASK_EN;
  let inNumberMode = false;

  for (const rawCh of line) {
    const ch = normalizeBrailleChar(rawCh);
    const digitMask = DIGIT_TO_MASK.get(ch);
    if (digitMask !== undefined) {
      if (!inNumberMode) {
        tokens.push({ mask: NUMBER_SIGN_MASK, kind: 'number_sign' });
        inNumberMode = true;
      }
      tokens.push({ mask: digitMask, sourceChar: ch, kind: 'char' });
      continue;
    }

    if (ch === ' ') {
      inNumberMode = false;
      tokens.push({ mask: 0, sourceChar: ' ', kind: 'space' });
      continue;
    }

    inNumberMode = false;
    const lower = ch.toLocaleLowerCase('de-DE');
    const isUpper = ch !== lower && ch !== 'ß' && lower !== 'ß';
    const mapped = charMap.get(lower);
    if (mapped === undefined) {
      continue;
    }
    if (includeCapitalSign && isUpper) {
      tokens.push({ mask: capitalSignMask, kind: 'capital_sign' });
    }
    tokens.push({ mask: mapped, sourceChar: ch, kind: 'char' });
  }

  return tokens;
}

export function compileBrailleCells(
  text: string,
  options: BrailleLayoutOptions = {}
): BrailleLayoutResult {
  const dotRadiusMm = options.dotRadiusMm ?? TACTILE_CONSTANTS.BRAILLE_DOT_PRE_SWELL_RADIUS_MM;
  const dotPitchMm = options.dotPitchMm ?? TACTILE_CONSTANTS.BRAILLE_DOT_PITCH_MM;
  const cellPitchMm = options.cellPitchMm ?? TACTILE_CONSTANTS.BRAILLE_CELL_PITCH_MM;
  const linePitchMm = options.linePitchMm ?? TACTILE_CONSTANTS.BRAILLE_LINE_PITCH_MM;
  const originXMm = options.originXMm ?? 0;
  const originYMm = options.originYMm ?? 0;
  const maxCellsPerLine =
    options.maxCellsPerLine !== undefined && options.maxCellsPerLine > 0
      ? Math.floor(options.maxCellsPerLine)
      : Number.POSITIVE_INFINITY;
  const includeCapitalSign = options.includeCapitalSign ?? false;
  const locale: BrailleLocale = options.locale ?? 'en';

  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  const wrappedLines: EncodedBrailleToken[][] = [];

  for (const rawLine of rawLines) {
    const tokens = encodeLineToTokens(rawLine, includeCapitalSign, locale);
    if (tokens.length === 0) {
      wrappedLines.push([]);
      continue;
    }
    if (tokens.length <= maxCellsPerLine) {
      wrappedLines.push(tokens);
      continue;
    }
    for (let start = 0; start < tokens.length; start += maxCellsPerLine) {
      wrappedLines.push(tokens.slice(start, start + maxCellsPerLine));
    }
  }

  const cells: BrailleCell[] = [];
  const dots: BrailleDot[] = [];
  let maxCols = 0;
  const unicodeLines: string[] = [];

  for (let lineIndex = 0; lineIndex < wrappedLines.length; lineIndex += 1) {
    const lineTokens = wrappedLines.at(lineIndex) ?? [];
    if (lineTokens.length > maxCols) {
      maxCols = lineTokens.length;
    }
    let unicodeLine = '';

    for (let colIndex = 0; colIndex < lineTokens.length; colIndex += 1) {
      const token = lineTokens.at(colIndex);
      const mask = token?.mask ?? 0;
      const unicode = maskToUnicodeBraille(mask);
      unicodeLine += unicode;

      const cell: BrailleCell =
        token?.sourceChar !== undefined
          ? {
              lineIndex,
              colIndex,
              mask,
              unicode,
              sourceChar: token.sourceChar,
              kind: token.kind,
            }
          : {
              lineIndex,
              colIndex,
              mask,
              unicode,
              kind: token?.kind ?? 'space',
            };
      cells.push(cell);

      const cellBaseX = originXMm + colIndex * cellPitchMm + dotRadiusMm;
      const cellBaseY = originYMm + lineIndex * linePitchMm + dotRadiusMm;

      for (const offset of DOT_OFFSETS) {
        if ((mask & offset.bit) !== 0) {
          dots.push({
            cxMm: Number((cellBaseX + offset.col * dotPitchMm).toFixed(3)),
            cyMm: Number((cellBaseY + offset.row * dotPitchMm).toFixed(3)),
            rMm: Number(dotRadiusMm.toFixed(3)),
          });
        }
      }
    }
    unicodeLines.push(unicodeLine);
  }

  const lineCount = wrappedLines.length;
  const widthMm =
    maxCols === 0
      ? 0
      : Number(((maxCols - 1) * cellPitchMm + dotPitchMm + 2 * dotRadiusMm).toFixed(3));
  const heightMm =
    lineCount === 0
      ? 0
      : Number(((lineCount - 1) * linePitchMm + 2 * dotPitchMm + 2 * dotRadiusMm).toFixed(3));

  return {
    cells,
    dots,
    lineCount,
    widthMm,
    heightMm,
    dotRadiusMm,
    dotPitchMm,
    cellPitchMm,
    linePitchMm,
    inkHex: F13_BRAND_SEED.invariants.brailleExportInk,
    unicodeText: unicodeLines.join('\n'),
  };
}

export interface BrailleSvgOptions extends BrailleLayoutOptions {
  readonly id?: string;
  readonly ariaLabel?: string;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Emits a pure-SVG `<g>` containing carbon-black (`#000000`) `<circle>` Braille dots
 * calibrated in millimeters for DIN 32976 / PIAF / ZyFuse swell-paper output.
 */
export function renderBrailleSvgGroup(text: string, options: BrailleSvgOptions = {}): string {
  const layout = compileBrailleCells(text, options);
  const idAttr = options.id ? ` id="${escapeXmlAttr(options.id)}"` : '';
  const labelAttr = options.ariaLabel ? ` aria-label="${escapeXmlAttr(options.ariaLabel)}"` : '';
  const circles = layout.dots
    .map(
      (dot) =>
        `<circle cx="${dot.cxMm}mm" cy="${dot.cyMm}mm" r="${dot.rMm}mm" fill="${layout.inkHex}" />`
    )
    .join('');

  return `<g data-role="braille"${idAttr}${labelAttr}>${circles}</g>`;
}

export interface MacroBrailleSvgOptions {
  readonly cellsPerFrame?: 1 | 2;
  readonly showEmptySockets?: boolean;
  readonly frameLabel?: string;
}

export interface BuildBraillePlateRegionsOptions {
  readonly cellsPerFrame?: 1 | 2;
  readonly locale?: BrailleLocale;
}

interface MacroCellSlotGeometry {
  readonly col0X: number;
  readonly col1X: number;
  readonly rows: readonly [number, number, number];
  readonly dotRadius: number;
  readonly socketRadius: number;
}

const MACRO_ROW_Y: readonly [number, number, number] = [210, 500, 790];

function getMacroFrameSlots(cellsPerFrame: 1 | 2): readonly MacroCellSlotGeometry[] {
  if (cellsPerFrame === 2) {
    const dotRadius = 56;
    const socketRadius = Math.round(dotRadius * 0.72);
    return [
      { col0X: 175, col1X: 375, rows: MACRO_ROW_Y, dotRadius, socketRadius },
      { col0X: 625, col1X: 825, rows: MACRO_ROW_Y, dotRadius, socketRadius },
    ];
  }
  const dotRadius = 76;
  const socketRadius = Math.round(dotRadius * 0.72);
  return [{ col0X: 310, col1X: 690, rows: MACRO_ROW_Y, dotRadius, socketRadius }];
}

/**
 * Emits a strict allowlist-safe `1000x1000` macro Braille plate SVG (`svg`, `g`, `rect`,
 * `line`, `circle` only; zero `<text>` and zero `style=` attributes) calibrated for
 * full-viewport fingertip exploration in 1-cell or 2-cell mode.
 */
export function renderMacroBraillePlateSvg(
  cellsSlice: readonly BrailleCell[],
  options: MacroBrailleSvgOptions = {}
): string {
  const cellsPerFrame: 1 | 2 = options.cellsPerFrame === 2 ? 2 : 1;
  const showEmptySockets = options.showEmptySockets !== false;
  const slots = getMacroFrameSlots(cellsPerFrame);
  const trimmedLabel = options.frameLabel?.trim();
  const labelAttrs = trimmedLabel ? ` role="img" aria-label="${escapeXmlAttr(trimmedLabel)}"` : '';

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000"${labelAttrs}>`,
    '<rect id="braille_bg" x="0" y="0" width="1000" height="1000" fill="#FFFFFF" />',
  ];

  if (cellsPerFrame === 2) {
    parts.push(
      '<line id="braille_divider" data-role="braille-divider" x1="500" y1="90" x2="500" y2="910" stroke="#8C8C8C" stroke-width="2" />'
    );
  }

  const visibleCount = Math.min(cellsSlice.length, slots.length);
  for (let cellIdx = 0; cellIdx < visibleCount; cellIdx += 1) {
    const cell = cellsSlice.at(cellIdx);
    const slot = slots.at(cellIdx);
    if (!cell || !slot) {
      continue;
    }

    const mask = cell.mask & 0x3f;
    const cellNodes: string[] = [];

    for (const offset of DOT_OFFSETS) {
      const cx = offset.col === 0 ? slot.col0X : slot.col1X;
      const cy = slot.rows.at(offset.row) ?? 500;
      const isRaised = (mask & offset.bit) !== 0;

      if (isRaised) {
        cellNodes.push(
          `<circle id="braille_c${cellIdx}_d${offset.dotNum}" data-role="braille-dot" cx="${cx}" cy="${cy}" r="${slot.dotRadius}" fill="#000000" stroke="#000000" stroke-width="6" />`
        );
      } else if (showEmptySockets) {
        cellNodes.push(
          `<circle id="braille_c${cellIdx}_s${offset.dotNum}" data-role="braille-socket" cx="${cx}" cy="${cy}" r="${slot.socketRadius}" fill="none" stroke="#C8C8C8" stroke-width="3" stroke-dasharray="10 10" />`
        );
      }
    }

    parts.push(`<g id="braille_cell_${cellIdx}" data-role="braille-cell">${cellNodes.join('')}</g>`);
  }

  parts.push('</svg>');
  return parts.join('');
}

function describeCellName(
  cell: BrailleCell,
  cellIdx: number
): { readonly en: string; readonly de: string } {
  if (cell.kind === 'capital_sign') {
    return { en: 'Capital sign', de: 'Großbuchstabe' };
  }
  if (cell.kind === 'number_sign') {
    return { en: 'Number sign', de: 'Zahlzeichen' };
  }
  if (cell.kind === 'space' || ((cell.mask & 0x3f) === 0 && (!cell.sourceChar || cell.sourceChar === ' '))) {
    return { en: 'Space', de: 'Leerzeichen' };
  }
  if (cell.sourceChar && cell.sourceChar.length > 0) {
    const punct = PUNCTUATION_NAMES.get(cell.sourceChar);
    if (punct) {
      return punct;
    }
    return { en: cell.sourceChar, de: cell.sourceChar };
  }
  return { en: `Cell ${cellIdx + 1}`, de: `Feld ${cellIdx + 1}` };
}

function formatDotListEn(dotNums: readonly number[]): string {
  if (dotNums.length === 0) {
    return 'blank cell';
  }
  if (dotNums.length === 1) {
    return `dot ${dotNums.at(0)}`;
  }
  return `dots ${dotNums.join(', ')}`;
}

function formatDotListDe(dotNums: readonly number[]): string {
  if (dotNums.length === 0) {
    return 'leeres Feld';
  }
  if (dotNums.length === 1) {
    return `Punkt ${dotNums.at(0)}`;
  }
  return `Punkte ${dotNums.join(', ')}`;
}

/**
 * Builds semantic regions aligned 1:1 with `renderMacroBraillePlateSvg` so touch dwell,
 * double-tap announcement, and screen-reader metadata report exact character + dot indices.
 */
export function buildBraillePlateRegions(
  cellsSlice: readonly BrailleCell[],
  options: BuildBraillePlateRegionsOptions = {}
): SemanticRegion[] {
  const cellsPerFrame: 1 | 2 = options.cellsPerFrame === 2 ? 2 : 1;
  const slots = getMacroFrameSlots(cellsPerFrame);
  const visibleCount = Math.min(cellsSlice.length, slots.length);
  const regions: SemanticRegion[] = [];

  for (let cellIdx = 0; cellIdx < visibleCount; cellIdx += 1) {
    const cell = cellsSlice.at(cellIdx);
    const slot = slots.at(cellIdx);
    if (!cell || !slot) {
      continue;
    }

    const dotNums = maskToDotNumbers(cell.mask);
    const names = describeCellName(cell, cellIdx);
    const dotsEn = formatDotListEn(dotNums);
    const dotsDe = formatDotListDe(dotNums);
    const pathIds = dotNums.map((dotNum) => `braille_c${cellIdx}_d${dotNum}`);
    const minX = slot.col0X - slot.dotRadius;
    const maxX = slot.col1X + slot.dotRadius;
    const minY = slot.rows[0] - slot.dotRadius;
    const maxY = slot.rows[2] + slot.dotRadius;
    const centroidX = Math.round((slot.col0X + slot.col1X) / 2);
    const centroidY = slot.rows[1];

    const description =
      dotNums.length === 0
        ? `Braille cell ${cellIdx + 1}: ${names.en} (${cell.unicode}), no raised dots.`
        : `Braille cell ${cellIdx + 1}: ${names.en} (${cell.unicode}), raised ${dotsEn}.`;
    const descriptionDe =
      dotNums.length === 0
        ? `Braille-Feld ${cellIdx + 1}: ${names.de} (${cell.unicode}), keine erhabenen Punkte.`
        : dotNums.length === 1
          ? `Braille-Feld ${cellIdx + 1}: ${names.de} (${cell.unicode}), erhabener ${dotsDe}.`
          : `Braille-Feld ${cellIdx + 1}: ${names.de} (${cell.unicode}), erhabene ${dotsDe}.`;

    const region: SemanticRegion = {
      id: `braille_cell_${cellIdx}`,
      label: `${names.en} — ${dotsEn}`,
      labelDe: `${names.de} — ${dotsDe}`,
      description,
      descriptionDe,
      role: 'region',
      material: 'paper',
      bbox: { minX, minY, maxX, maxY },
      centroid: { x: centroidX, y: centroidY },
      pathIds,
      ...(cellsPerFrame === 2 ? { clockBearing: cellIdx === 0 ? "9 o'clock" : "3 o'clock" } : {}),
    };
    regions.push(region);
  }

  return regions;
}
